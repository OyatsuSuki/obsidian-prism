(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.__agVialShader = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function () {
  "use strict";

  const WAVE_NODES = 24, TUBE_X = 34, TUBE_OUT_R = 21.6, TUBE_IN_R = 19.6, LIP_Y = 18.5;
  const TOP_OUT = 18.5, TOP_IN = 20.5, RC_TOP_OUT = 14.5, RC_TOP_IN = 12.5, HEM_Y = 175.0;
  const FLOOR_OUT = 198.0, FLOOR_IN = 195.0, RC_OUT = 14.5, RC_IN = 12.5;
  const FIXED_DT = 1 / 120, MAX_FRAME_DT = 0.05, MAX_SUBSTEPS = 8, GRAVITY = 460.0, SETTLE_MIN_AGE_SEC = 1.1;

  const clampFillVal = (v) => Math.max(0.06, Math.min(0.95, Number.isFinite(+v) ? +v : 0.46));

  function createWaterVialPhysics(initialOptions = {}) {
    const waveH = new Float32Array(WAVE_NODES), waveV = new Float32Array(WAVE_NODES);
    let fill = clampFillVal(initialOptions.fill ?? 0.46), targetFill = fill, streaming = initialOptions.streaming !== false;
    let tiltAngle = 0, tiltVel = 0, wetLeft = 0, wetRight = 0;
    let pendantProgress = 0, dropCooldown = 0, streamClock = 0, dustCooldown = 0.42, accumulator = 0, tiltAcc = 0;
    const fallingDrops = [], bubbles = [], dropPool = [], bubblePool = [];

    const getSurfaceYNormalized = () => 1 - fill;

    const getSurfacePixelY = () => (HEM_Y + 14) - fill * ((HEM_Y + 14) - (LIP_Y + 8));
    const sampleWaveAt = (nx) => {
      const t = Math.max(0, Math.min(1, (nx + 1) * 0.5)) * (WAVE_NODES - 1), i0 = Math.min(WAVE_NODES - 2, Math.floor(t)), f = t - i0;
      return waveH[i0] * (1 - f) + waveH[i0 + 1] * f;
    };
    const localSurfaceY = (xPx) => getSurfacePixelY() + Math.tan(tiltAngle) * xPx + sampleWaveAt(xPx / TUBE_IN_R);
    const boreHalfWidthAt = (yPx) => {
      if (yPx <= TOP_IN || yPx >= FLOOR_IN) return 0;
      const cyTop = TOP_IN + RC_TOP_IN;
      if (yPx < cyTop) { const dt = cyTop - yPx; return TUBE_IN_R - RC_TOP_IN + Math.sqrt(Math.max(0, RC_TOP_IN * RC_TOP_IN - dt * dt)); }
      const db = yPx - (FLOOR_IN - RC_IN);
      return db <= 0 ? TUBE_IN_R : db >= RC_IN ? TUBE_IN_R - RC_IN : TUBE_IN_R - RC_IN + Math.sqrt(Math.max(0, RC_IN * RC_IN - db * db));
    };
    const spawnSplashBubbles = (normX, count, gentle = false) => {
      const surfY = getSurfacePixelY();
      for (let i = 0; i < count; i++) {
        if (bubbles.length >= 10) bubblePool.push(bubbles.shift());
        const b = bubblePool.pop() || {}, jx = (Math.random() - 0.5) * 8.0;
        b.y = gentle ? Math.min(HEM_Y + 10, Math.max(surfY + 14, FLOOR_IN - 12 - Math.random() * 18)) : Math.min(HEM_Y + 11, surfY + 5 + Math.random() * 14);
        b.r = gentle ? 0.95 + Math.random() * 0.65 : 1.3 + Math.random() * 1.45;
        const maxX = Math.max(2, boreHalfWidthAt(b.y) - b.r - 1.2);
        b.x = Math.max(-maxX, Math.min(maxX, normX * (TUBE_IN_R - 4) + jx));
        b.vx = (Math.random() - 0.5) * (gentle ? 3.5 : 9.0); b.vy = gentle ? -(14 + Math.random() * 9) : -(22 + Math.random() * 24);
        b.phase = Math.random() * Math.PI * 2; b.aspect = 1.0; b.alpha = gentle ? 0.72 : 0.92; b.gentle = gentle;
        bubbles.push(b);
      }
    };
    const injectWaveRange = (cN, wN, aV) => {
      const idxF = Math.max(0, Math.min(WAVE_NODES - 1, ((cN + 1) * 0.5) * (WAVE_NODES - 1)));
      for (let i = 0; i < WAVE_NODES; i++) {
        const d = Math.abs(i - idxF);
        if (d <= wN) waveV[i] = Math.max(-65, Math.min(65, waveV[i] + aV * 0.5 * (1 + Math.cos((d / Math.max(1, wN)) * Math.PI))));
      }
    };
    const injectSlosh = (impulse = 1.6) => {
      const s = Math.max(-3.8, Math.min(3.8, Number(impulse) || 0));
      tiltVel += s * 1.85;
      for (let i = 0; i < WAVE_NODES; i++) { const nm = (i / (WAVE_NODES - 1)) * 2 - 1; waveV[i] += nm * s * 18.0 + Math.sin(nm * 4.2) * Math.abs(s) * 4.2; }
      if (Math.abs(s) > 0.85) spawnSplashBubbles(s > 0 ? 0.25 : -0.25, 2, false);
    };

    const injectTilt = (angleOrImpulse = 0.18) => {
      const s = Math.max(-1.6, Math.min(1.6, Number(angleOrImpulse) || 0));
      tiltAngle = Math.max(-0.48, Math.min(0.48, tiltAngle + s * 0.45)); tiltVel += s * 2.2;
      for (let i = 0; i < WAVE_NODES; i++) waveV[i] += ((i / (WAVE_NODES - 1)) * 2 - 1) * s * 12.0;
    };
    const injectFingerPoke = (normX = 0, normY = 0.5, vx = 0, vy = 0) => {
      const nx = Math.max(-1, Math.min(1, normX)), pushX = Math.max(-2.6, Math.min(2.6, vx * 0.14));
      if (Math.abs(normY - getSurfaceYNormalized()) < 0.22) {
        injectWaveRange(nx, 4.5, -24 + vy * 1.4); tiltVel += pushX * 0.62;
        if (nx < -0.35) wetLeft = Math.min(0.42, wetLeft + 0.16);
        if (nx > 0.35) wetRight = Math.min(0.42, wetRight + 0.16);
        spawnSplashBubbles(nx * 0.7, 2, false);
      } else { injectWaveRange(nx, 3.2, -11.5); tiltVel += (pushX !== 0 ? pushX : nx * 0.4) * 0.44; }
    };
    const spawnDropletNow = () => {
      if (fallingDrops.length >= 4) return;
      pendantProgress = 0; dropCooldown = 0.72;
      const d = dropPool.pop() || {};
      d.x = (Math.random() - 0.5) * 1.8; d.y = LIP_Y + 5.0; d.vx = 0; d.vy = 38.0; d.r = 2.55;
      fallingDrops.push(d);
    };
    const computeEnergy = () => { let e = 0; for (let i = 0; i < WAVE_NODES; i++) e += Math.abs(waveH[i]) + Math.abs(waveV[i]) * 0.05; return e; };

    const subStep = (dt) => {
      const diffFill = targetFill - fill;
      if (Math.abs(diffFill) < 0.00018) {
        fill = targetFill;
      } else {
        fill += diffFill * Math.min(1, dt * 6.0);
      }

      // 1. 精密水平仪高阻尼重力摆
      const omegaT = 7.2;
      const zetaT = 0.40;
      let streamTorque = 0;
      if (streaming) {
        streamClock += dt;
        streamTorque = Math.sin(streamClock * 1.55) * 0.22 + Math.sin(streamClock * 2.7 + 1.1) * 0.09;
      }
      const accT = -2 * zetaT * omegaT * tiltVel - omegaT * omegaT * tiltAngle + streamTorque;
      tiltAcc = accT;
      tiltVel += accT * dt;
      tiltAngle = Math.max(-0.48, Math.min(0.48, tiltAngle + tiltVel * dt));
      if (!streaming && Math.abs(tiltAngle) < 0.00035 && Math.abs(tiltVel) < 0.0012) {
        tiltAngle = 0;
        tiltVel = 0;
        tiltAcc = 0;
      }
      const sinT = Math.sin(tiltAngle);
      const cosT = Math.cos(tiltAngle);

      if (tiltAngle < -0.11) wetLeft = Math.max(wetLeft, Math.min(0.42, (-tiltAngle - 0.08) * 1.15));
      if (tiltAngle > 0.11) wetRight = Math.max(wetRight, Math.min(0.42, (tiltAngle - 0.08) * 1.15));

      // 2. 24 节点 1D 阻尼浅水波
      const c2 = 380.0;
      const damp = 2.65;
      const restore = 26.0;
      const tiltPump = -tiltAcc * 0.30;
      for (let i = 0; i < WAVE_NODES; i++) {
        const hL = i > 0 ? waveH[i - 1] : waveH[0];
        const hR = i < WAVE_NODES - 1 ? waveH[i + 1] : waveH[WAVE_NODES - 1];
        const lap = hL + hR - 2 * waveH[i];
        const norm = (i / (WAVE_NODES - 1)) * 2 - 1;
        const acc = c2 * lap - damp * waveV[i] - restore * waveH[i] + tiltPump * norm;
        waveV[i] += acc * dt;
      }
      let sumH = 0;
      for (let i = 0; i < WAVE_NODES; i++) {
        waveH[i] = Math.max(-10, Math.min(10, waveH[i] + waveV[i] * dt));
        sumH += waveH[i];
      }
      const meanFix = (sumH / WAVE_NODES) * 0.025;
      let restEnergy = 0;
      for (let i = 0; i < WAVE_NODES; i++) {
        waveH[i] -= meanFix;
        restEnergy += Math.abs(waveH[i]) + Math.abs(waveV[i]) * 0.05;
      }
      if (!streaming && tiltAngle === 0 && tiltVel === 0 && restEnergy < 0.05) {
        waveH.fill(0);
        waveV.fill(0);
      }

      const runL = -waveH[0] - 1.2;
      const runR = -waveH[WAVE_NODES - 1] - 1.2;
      if (runL > 0) wetLeft = Math.max(wetLeft, Math.min(0.42, runL * 0.035));
      if (runR > 0) wetRight = Math.max(wetRight, Math.min(0.42, runR * 0.035));
      wetLeft = Math.max(0, wetLeft - dt * 0.14);
      wetRight = Math.max(0, wetRight - dt * 0.14);

      // 3. 流式微粒与下坠液滴/微泡物理
      pendantProgress = Math.max(0, pendantProgress - dt * 2.0);
      if (dropCooldown > 0) dropCooldown = Math.max(0, dropCooldown - dt);
      if (streaming && fill > 0.14 && !fallingDrops.length) {
        dustCooldown -= dt;
        if (dustCooldown <= 0 && bubbles.length < 4) { dustCooldown = 0.62 + Math.random() * 0.45; spawnSplashBubbles((Math.random() - 0.5) * 1.1, 1, true); }
      }
      for (let i = fallingDrops.length - 1; i >= 0; i--) {
        const d = fallingDrops[i];
        d.vx += -GRAVITY * sinT * dt; d.vy += GRAVITY * cosT * dt; d.x += d.vx * dt; d.y += d.vy * dt;
        const limD = Math.max(0, boreHalfWidthAt(d.y) - d.r - 0.6);
        if (d.x < -limD) { d.x = -limD; d.vx = Math.abs(d.vx) * 0.12; wetLeft = Math.max(wetLeft, 0.12); }
        else if (d.x > limD) { d.x = limD; d.vx = -Math.abs(d.vx) * 0.12; wetRight = Math.max(wetRight, 0.12); }
        if (d.y >= localSurfaceY(d.x) - 1.5) {
          const nx = d.x / TUBE_IN_R; injectWaveRange(nx, 4.2, -32.0); spawnSplashBubbles(nx, 3, false);
          dropPool.push(d); fallingDrops.splice(i, 1);
        }
      }
      for (let i = bubbles.length - 1; i >= 0; i--) {
        const b = bubbles[i];
        b.phase += dt * (b.gentle ? 3.8 : 5.8 + 2.0 / b.r);
        const rise = b.gentle ? 16 + b.r * 5 : 25 + b.r * 8, relax = Math.min(1, dt * 3.0);
        b.vx += (sinT * rise - b.vx) * relax; b.vy += (-cosT * rise - b.vy) * relax;
        const wob = Math.sin(b.phase) * (b.gentle ? 3.2 : 5.6 + b.r * 2.2);
        b.x += (b.vx + cosT * wob) * dt; b.y += (b.vy + sinT * wob) * dt;
        b.aspect = 1 + (b.gentle ? 0.10 : 0.18) * Math.sin(b.phase * 2 + 0.6);
        const limB = Math.max(0, boreHalfWidthAt(b.y) - b.r - 1.0);
        b.x = Math.max(-limB, Math.min(limB, b.x)); b.y = Math.min(HEM_Y + 11, b.y);
        if (b.y <= localSurfaceY(b.x) + 2.5) { injectWaveRange(b.x / TUBE_IN_R, 2.0, b.gentle ? -0.6 : -4.4); bubblePool.push(b); bubbles.splice(i, 1); }
      }
    };

    const step = (dtRaw) => {
      accumulator += Math.max(0.001, Math.min(MAX_FRAME_DT, Number(dtRaw || 0.016)));
      let n = 0;
      while (accumulator >= FIXED_DT && n < MAX_SUBSTEPS) { subStep(FIXED_DT); accumulator -= FIXED_DT; n++; }
      if (n >= MAX_SUBSTEPS) accumulator = 0;
    };
    const isSettled = () => !streaming && !fallingDrops.length && !bubbles.length && Math.abs(targetFill - fill) < 0.001 && Math.abs(tiltAngle) < 0.005 && Math.abs(tiltVel) < 0.015 && computeEnergy() < 0.24 && wetLeft < 0.06 && wetRight < 0.06;
    const readSnapshotInto = (out) => Object.assign(out, { fill, targetFill, fillError: Math.abs(targetFill - fill), tiltAngle, tiltVel, waveEnergy: computeEnergy(), pendantSize: pendantProgress, fallingCount: fallingDrops.length, bubbleCount: bubbles.length, wetLeft, wetRight, streaming });
    const getSnapshot = () => { const s = readSnapshotInto({}); s.waveEnergy = Number(s.waveEnergy.toFixed(3)); return s; };
    return {
      waveH, fallingDrops, bubbles, readSnapshotInto,
      setTargetFill(next) { targetFill = clampFillVal(next ?? 0.46); },
      snapFillNow(next) { targetFill = fill = clampFillVal(next ?? targetFill); },
      setStreaming(on) { streaming = Boolean(on); },
      injectSlosh, injectTilt, injectFingerPoke, spawnDropletNow, getSurfacePixelY, isSettled, step, getSnapshot,
    };
  }

  // ── WebGL2 Antigravity Prism 512K 光学水试管 Shader（深空电离 + 白昼高硼硅晴空蓝实验室玻璃） ──
  const VERT_SRC = `#version 300 es
    precision highp float;
    in vec2 a_pos;
    out highp vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const FRAG_SRC = `#version 300 es
    precision mediump float;
    in highp vec2 v_uv;
    out vec4 outColor;

    uniform highp vec2 u_res;
    uniform highp float u_time;
    uniform float u_dark;
    uniform float u_fill;
    uniform float u_tilt;
    uniform vec3 u_tiltTrig;
    uniform vec3 u_tint;
    uniform float u_camp;
    uniform float u_accent;
    uniform float u_critical;
    uniform float u_pendant;
    uniform float u_wetL;
    uniform float u_wetR;
    uniform float u_hoverSlice;
    uniform sampler2D u_waveTex;
    uniform sampler2D u_scaleTex;
    uniform vec4 u_drops[4];
    uniform vec4 u_bubbles[8];
    uniform vec2 u_bubShape[8];
    uniform vec3 u_ratios;

    const highp float CX = 34.0;
    const highp float R_OUT = 21.6;
    const highp float R_IN = 19.6;
    const highp float TOP_OUT = 18.5;
    const highp float TOP_IN = 20.5;
    const highp float LIP_Y = 18.5;
    const highp float HEM_Y = 175.0;
    const highp float FLOOR_OUT = 198.0;
    const highp float FLOOR_IN = 195.0;
    const highp float RC_OUT = 14.5;
    const highp float RC_IN = 12.5;
    const highp float H_BOX_OUT = 89.75;
    const highp float Y_MID_OUT = 108.25;
    const highp float H_BOX_IN = 87.25;
    const highp float Y_MID_IN = 107.75;

    const vec3 ION_DEEP = vec3(0.059, 0.090, 0.227);
    const vec3 ION_SYS = vec3(0.106, 0.286, 0.698);
    const vec3 ION_CONV = vec3(0.192, 0.525, 1.000);
    const vec3 ION_TOOL = vec3(0.361, 0.776, 0.988);
    const vec3 ION_HAZE = vec3(0.690, 0.875, 1.000);

    const vec3 DAY_AIR = vec3(0.880, 0.920, 0.980);
    const vec3 DAY_RIM_REF = vec3(0.118, 0.251, 0.686);
    const vec3 DAY_ROYAL = vec3(0.114, 0.306, 0.847);
    const vec3 DAY_COBALT = vec3(0.145, 0.388, 0.922);
    const vec3 DAY_SKY = vec3(0.008, 0.518, 0.780);
    const vec3 DAY_CROWN = vec3(0.055, 0.600, 0.885);
    const vec3 DAY_MENISCUS = vec3(0.016, 0.275, 0.635);
    const vec3 DAY_VIOLET = vec3(0.486, 0.227, 0.929);
    const vec3 DAY_AMBER_RED = vec3(0.918, 0.345, 0.047);

    // 阵营色偏参考常量 & 深色临界态琥珀熔金色阶
    const vec3 CLD_CONV = vec3(0.820, 0.490, 0.280);
    const vec3 CAMP_INDIGO = vec3(0.165, 0.275, 0.725);
    const vec3 CAMP_ASTRAL = vec3(0.395, 0.545, 0.980);
    const vec3 CRIT_DEEP = vec3(0.360, 0.145, 0.035);
    const vec3 CRIT_SYS = vec3(0.740, 0.330, 0.075);
    const vec3 CRIT_CONV = vec3(0.945, 0.600, 0.070);
    const vec3 CRIT_TOOL = vec3(0.995, 0.835, 0.310);

    void layerOver(inout vec3 col, inout float alpha, vec3 srcCol, float srcA) {
      float a = clamp(srcA, 0.0, 1.0);
      if (a <= 1e-4) return;
      float outA = a + alpha * (1.0 - a);
      col = (srcCol * a + col * alpha * (1.0 - a)) / max(outA, 1e-4);
      alpha = outA;
    }

    highp float roundedBoxSdf(highp vec2 p, highp vec2 halfExt, highp float r) {
      highp vec2 d = abs(p) - (halfExt - vec2(r));
      return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
    }

    float waveAt(int idx) {
      vec2 rg = texelFetch(u_waveTex, ivec2(idx, 0), 0).rg;
      return (rg.r * 65280.0 + rg.g * 255.0) * (32.0 / 65535.0) - 16.0;
    }

    float sampleWave(float uNorm) {
      float t = clamp((uNorm + 1.0) * 0.5, 0.0, 1.0) * 23.0;
      int i1 = int(clamp(floor(t), 0.0, 22.0));
      float f = t - float(i1);
      float f2 = f * f;
      float p0 = waveAt(max(i1 - 1, 0));
      float p1 = waveAt(i1);
      float p2 = waveAt(i1 + 1);
      float p3 = waveAt(min(i1 + 2, 23));
      return 0.5 * (2.0 * p1 + (-p0 + p2) * f + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * f2 * f);
    }

    float fastAsin(float x) {
      float a = abs(x);
      float r = 1.5707963 - sqrt(max(0.0, 1.0 - a)) * (1.5707288 + a * (-0.2121144 + a * (0.0742610 - 0.0187293 * a)));
      return x < 0.0 ? -r : r;
    }

    float hash12(highp vec2 p) {
      highp vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    float vNoise(highp vec2 p) {
      highp vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
                 mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
    }

    float fbm3(highp vec2 p) {
      float v = 0.0;
      float a = 0.5;
      for (int i = 0; i < 3; i++) {
        v += a * vNoise(p);
        p = p * 2.04 + vec2(11.3, 7.9);
        a *= 0.5;
      }
      return v;
    }

    highp float capsuleHalfWidth(highp float yPx, highp float topY, highp float botY, highp float rSide, highp float rc) {
      if (yPx < topY || yPx > botY) return 0.0;
      highp float cyT = topY + rc;
      if (yPx < cyT) {
        highp float dt = cyT - yPx;
        return rSide - rc + sqrt(max(0.0, rc * rc - dt * dt));
      }
      highp float cyB = botY - rc;
      if (yPx > cyB) {
        highp float db = yPx - cyB;
        return rSide - rc + sqrt(max(0.0, rc * rc - db * db));
      }
      return rSide;
    }

    vec3 evalHorizonSpectrum(float hFrac) {
      float h = clamp(hFrac, 0.0, 1.0);
      if (u_dark > 0.5) {
        vec3 crit = mix(CRIT_DEEP, CRIT_SYS, smoothstep(0.0, 0.36, h));
        crit = mix(crit, CRIT_CONV, smoothstep(0.30, 0.76, h));
        crit = mix(crit, CRIT_TOOL, smoothstep(0.68, 1.00, h));
        if (u_accent > 2.5) {
          vec3 monoSea = mix(vec3(0.110, 0.115, 0.128), vec3(0.310, 0.320, 0.345), smoothstep(0.0, 0.40, h));
          monoSea = mix(monoSea, vec3(0.580, 0.595, 0.625), smoothstep(0.34, 0.78, h));
          monoSea = mix(monoSea, vec3(0.865, 0.875, 0.895), smoothstep(0.70, 1.00, h));
          return mix(monoSea, crit, u_critical);
        }
        if (u_accent > 1.5) {
          vec3 ambSea = mix(vec3(0.215, 0.095, 0.025), vec3(0.580, 0.270, 0.055), smoothstep(0.0, 0.40, h));
          ambSea = mix(ambSea, vec3(0.851, 0.467, 0.024), smoothstep(0.34, 0.78, h));
          ambSea = mix(ambSea, vec3(0.984, 0.749, 0.141), smoothstep(0.70, 1.00, h));
          return mix(ambSea, crit, u_critical);
        }
        if (u_accent > 0.5) {
          vec3 irisSea = mix(vec3(0.110, 0.055, 0.255), vec3(0.310, 0.165, 0.720), smoothstep(0.0, 0.40, h));
          irisSea = mix(irisSea, vec3(0.545, 0.361, 0.965), smoothstep(0.34, 0.78, h));
          irisSea = mix(irisSea, vec3(0.768, 0.620, 0.992), smoothstep(0.70, 1.00, h));
          return mix(irisSea, crit, u_critical);
        }
        vec3 sea = mix(ION_DEEP, ION_SYS, smoothstep(0.0, 0.38, h));
        sea = mix(sea, ION_CONV, smoothstep(0.30, 0.78, h));
        sea = mix(sea, ION_TOOL, smoothstep(0.68, 1.00, h));
        vec3 darkCamp = mix(CAMP_INDIGO, CAMP_ASTRAL, smoothstep(0.22, 0.96, h));
        return mix(mix(sea, darkCamp, u_camp * 0.22), crit, u_critical);
      }

      vec3 dayCrit = mix(DAY_VIOLET * 0.86, DAY_VIOLET, smoothstep(0.0, 0.34, h));
      dayCrit = mix(dayCrit, DAY_AMBER_RED, smoothstep(0.28, 0.80, h));
      dayCrit = mix(dayCrit, vec3(0.960, 0.560, 0.065), smoothstep(0.76, 1.00, h));
      if (u_accent > 2.5) {
        vec3 dayMono = mix(vec3(0.153, 0.153, 0.165), vec3(0.322, 0.322, 0.357), smoothstep(0.0, 0.50, h));
        return mix(mix(dayMono, vec3(0.455, 0.455, 0.490), smoothstep(0.45, 1.00, h)), dayCrit, u_critical);
      }
      if (u_accent > 1.5) {
        vec3 dayAmb = mix(vec3(0.706, 0.325, 0.035), vec3(0.851, 0.467, 0.024), smoothstep(0.0, 0.50, h));
        return mix(mix(dayAmb, vec3(0.961, 0.620, 0.043), smoothstep(0.45, 1.00, h)), dayCrit, u_critical);
      }
      if (u_accent > 0.5) {
        vec3 dayIris = mix(vec3(0.357, 0.129, 0.714), vec3(0.486, 0.227, 0.929), smoothstep(0.0, 0.50, h));
        return mix(mix(dayIris, vec3(0.659, 0.333, 0.969), smoothstep(0.45, 1.00, h)), dayCrit, u_critical);
      }
      vec3 daySea = mix(DAY_ROYAL, DAY_COBALT, smoothstep(0.0, 0.48, h));
      daySea = mix(daySea, DAY_SKY, smoothstep(0.42, 0.88, h));
      daySea = mix(daySea, DAY_CROWN, smoothstep(0.82, 1.00, h));
      daySea = mix(daySea, mix(DAY_VIOLET, CLD_CONV, 0.32 * h), u_camp * 0.20);
      float warnShift = smoothstep(0.68, 0.85, u_fill);
      daySea = mix(daySea, mix(DAY_ROYAL, DAY_VIOLET, smoothstep(0.10, 0.78, h)), warnShift * 0.68);
      return mix(daySea, dayCrit, u_critical);
    }

    void drawIonDroplet(inout vec3 col, inout float alpha, highp vec2 px, highp vec2 center, float rad, vec3 dropCol, float darkMode) {
      vec2 p = px - center;
      float rLim = rad * 2.2 + 2.0;
      if (dot(p, p) > rLim * rLim) return;
      vec2 q = vec2(p.x * 1.15, (p.y + 0.35 * rad) * 0.68);
      float rn = length(q) / max(0.7, rad);
      float halo = exp(-rn * rn * 2.4);
      float coreDist = length(vec2(p.x * 1.05, p.y * 0.92)) / max(0.6, rad);
      float core = 1.0 - smoothstep(0.35, 0.88, coreDist);
      vec3 bodyTint = darkMode > 0.5 ? mix(dropCol, ION_HAZE, 0.45) : mix(DAY_ROYAL, DAY_SKY, 0.55);
      layerOver(col, alpha, bodyTint, halo * mix(0.68, 0.62, darkMode));
      if (darkMode <= 0.5) {
        float rim = (1.0 - smoothstep(0.62, 1.02, coreDist)) * smoothstep(0.32, 0.68, coreDist);
        layerOver(col, alpha, DAY_MENISCUS, rim * 0.82);
      }
      layerOver(col, alpha, mix(vec3(0.96, 0.99, 1.0), dropCol, 0.28), core * 0.92);
    }

    void main() {
      highp vec2 scaleUv = vec2(v_uv.x, 1.0 - v_uv.y);
      highp vec2 px = vec2(v_uv.x * 96.0, scaleUv.y * 220.0);
      highp float dx = px.x - CX;

      // 1. 一体封闭式修长圆角高硼硅/暗曜石纯透晶舱精确 SDF
      highp float sdfOut = roundedBoxSdf(vec2(dx, px.y - Y_MID_OUT), vec2(R_OUT, H_BOX_OUT), RC_OUT);
      highp float distOut = -sdfOut;
      if (distOut <= -0.8) {
        outColor = texture(u_scaleTex, scaleUv);
        return;
      }

      highp float sdfIn = roundedBoxSdf(vec2(dx, px.y - Y_MID_IN), vec2(R_IN, H_BOX_IN), RC_IN);
      highp float distIn = -sdfIn;
      highp float rOutAtY = capsuleHalfWidth(px.y, TOP_OUT, FLOOR_OUT, R_OUT, RC_OUT);
      highp float rInAtY = capsuleHalfWidth(px.y, TOP_IN, FLOOR_IN, R_IN, RC_IN);
      bool inInnerBore = distIn > -0.6;

      vec3 col = vec3(0.0);
      float alpha = 0.0;

      // 2. 实时 3D 液位与电离激光弯月面坐标
      highp float topChamber = LIP_Y + 8.0;
      highp float botChamber = HEM_Y + 14.0;
      highp float baseSurfY = botChamber - u_fill * (botChamber - topChamber);
      float uIn = (rInAtY > 0.5) ? clamp(dx / rInAtY, -1.0, 1.0) : clamp(dx / R_IN, -1.0, 1.0);
      float au = abs(uIn);
      float slopeTilt = u_tiltTrig.z * dx;
      float waveDisp = sampleWave(uIn);
      float capillary = -1.55 * (au * au * au);

      highp float surfCenterY = baseSurfY + slopeTilt + waveDisp + capillary;
      float perspAmp = (rInAtY > 0.0) ? (0.205 * rInAtY * sqrt(max(0.0, 1.0 - uIn * uIn))) : 0.0;
      highp float surfBackY = surfCenterY - perspAmp;
      highp float surfFrontY = surfCenterY + perspAmp;

      float sumR = max(1e-3, u_ratios.x + u_ratios.y + u_ratios.z);
      float colH = max(12.0, FLOOR_IN - baseSurfY);
      float hFrac = clamp((FLOOR_IN - (px.y - slopeTilt * 0.72 - waveDisp * 0.45)) / colH, 0.0, 1.0);
      vec3 ionBase = evalHorizonSpectrum(hFrac);
      vec3 surfTint = evalHorizonSpectrum(0.96);

      // 3. 玻璃舱空气底衬与白昼高硼硅深蓝折射侧壁
      float bodyAA = smoothstep(-0.55, 0.45, distOut);
      float uOut = clamp(dx / max(1.0, rOutAtY), -1.0, 1.0);
      float auOut = abs(uOut), auOut2 = auOut * auOut, auOutS = sqrt(auOut);
      float lensCurve = auOut2 * auOutS;
      vec3 airBackCol = u_dark > 0.5 ? vec3(0.045, 0.068, 0.125) : DAY_AIR;
      float airBackA = u_dark > 0.5
        ? 0.11 * (0.30 + 0.70 * (auOut2 * auOut * auOutS))
        : mix(0.26, 0.42, lensCurve);
      layerOver(col, alpha, airBackCol, airBackA * bodyAA);

      if (u_dark <= 0.5) {
        float wallBand = smoothstep(3.4, 0.8, distOut) * bodyAA;
        float sideRefract = smoothstep(0.66, 0.98, auOut) * bodyAA;
        float capArc = (smoothstep(TOP_OUT + 6.5, TOP_OUT + 1.2, px.y) + smoothstep(FLOOR_OUT - 7.5, FLOOR_OUT - 1.2, px.y)) * bodyAA;
        float refractMask = clamp(max(wallBand * 0.85, sideRefract * 0.92) + capArc * 0.42, 0.0, 1.0);
        layerOver(col, alpha, DAY_RIM_REF, refractMask * 0.28);
      }

      if (px.y < TOP_OUT + RC_OUT) {
        float dDy = (px.y - (TOP_OUT + 2.8)) / 2.2, dDx = (dx + 5.0) / 10.5;
        float domeGlow = exp(-dDy * dDy - dDx * dDx) * bodyAA;
        vec3 domeCol = u_dark > 0.5 ? mix(ION_HAZE, vec3(1.0), 0.5) : mix(DAY_COBALT, DAY_SKY, 0.45);
        layerOver(col, alpha, domeCol, domeGlow * mix(0.26, 0.32, u_dark));
      }

      // 4. 连续电离能量柱 + 微米星尘缓升
      if (inInnerBore && px.y >= surfBackY - 0.6) {
        float boreMask = smoothstep(-0.45, 0.55, distIn) * smoothstep(-0.5, 0.5, px.y - surfBackY);
        float depthPx = max(0.0, px.y - surfCenterY);
        float nz = sqrt(max(0.0, 1.0 - uIn * uIn));

        highp vec2 flowUv = vec2(dx / 25.0, (px.y + u_time * 10.5) / 38.0);
        float plasma = fbm3(flowUv + vec2(sin(u_time * 0.38) * 0.22, 0.0));
        float field = smoothstep(0.18, 0.84, plasma) * (0.42 + 0.58 * nz);

        vec3 ionBody;
        if (u_dark > 0.5) {
          vec3 darkEdgeTint = mix(ION_DEEP * 0.84, CRIT_DEEP, u_critical);
          vec3 deepBody = mix(darkEdgeTint, ionBase, 0.28 + 0.66 * nz);
          ionBody = deepBody * (0.72 + 0.26 * nz) * (0.88 + 0.18 * field);
          float horizonCrown = exp(-depthPx / 7.5) * (0.35 + 0.65 * nz);
          ionBody += surfTint * horizonCrown * 0.15;
          float subRim = smoothstep(2.4, 0.35, distIn) * smoothstep(-0.2, 0.5, distIn);
          ionBody = mix(ionBody, mix(surfTint, ION_HAZE, 0.30), subRim * 0.38);
          float bx = dx / 11.0, by = (px.y - (FLOOR_IN - 3.0)) / 3.6;
          ionBody += mix(ION_CONV, CRIT_CONV, u_critical) * exp(-bx * bx - by * by) * 0.16;
        } else {
          vec3 lightEdge = mix(DAY_ROYAL * 0.72, DAY_VIOLET * 0.68, u_critical);
          vec3 richBody = mix(lightEdge, ionBase, 0.32 + 0.68 * nz);
          ionBody = richBody * (0.88 + 0.16 * nz) * (0.92 + 0.14 * field);
          float horizonCrown = exp(-depthPx / 8.5) * (0.40 + 0.60 * nz);
          ionBody = mix(ionBody, mix(surfTint, vec3(0.75, 0.92, 1.0), 0.36), horizonCrown * 0.28);
          float subRim = smoothstep(2.6, 0.35, distIn) * smoothstep(-0.2, 0.5, distIn);
          ionBody = mix(ionBody, mix(DAY_RIM_REF, DAY_MENISCUS, 0.45), subRim * 0.42);
          float bx = dx / 11.5, by = (px.y - (FLOOR_IN - 3.2)) / 3.8;
          ionBody += mix(DAY_COBALT, DAY_AMBER_RED, u_critical) * exp(-bx * bx - by * by) * 0.18;
        }

        layerOver(col, alpha, clamp(ionBody, 0.0, 1.0), boreMask * mix(0.93, 0.91, u_dark));

        // 4b. 失重微米星尘半调点阵（fastAsin 替代 asin）
        if (depthPx > 1.8) {
          float arcX = fastAsin(clamp(uIn, -0.96, 0.96)) * R_IN;
          float waveSyncY = slopeTilt * 0.85 + waveDisp * 0.75;
          highp float pTime = px.y - waveSyncY + u_time * 6.2;
          highp vec2 stardustUv = vec2(arcX / 6.0, pTime / 6.0);
          highp vec2 cellId = floor(stardustUv);
          vec2 cellF = fract(stardustUv) - 0.5;
          float rnd = hash12(cellId + vec2(3.7, 9.1));
          vec2 starOff = cellF - vec2((rnd - 0.5) * 0.28, sin(rnd * 6.283 + u_time * 1.2) * 0.12);
          float dotRad = mix(0.09, 0.20, smoothstep(0.18, 0.95, rnd));
          float dotMask = (1.0 - smoothstep(dotRad - 0.07, dotRad + 0.03, length(starOff)));
          float upperBoost = 0.32 + 0.68 * exp(-depthPx / 54.0);
          float twinkle = 0.65 + 0.35 * sin(u_time * 2.1 + rnd * 12.566);
          float stardustVis = dotMask * step(0.36, rnd) * upperBoost * twinkle * nz * smoothstep(0.6, 2.5, distIn) * boreMask;
          vec3 baseStar = u_dark > 0.5 ? mix(ION_TOOL, ION_HAZE, 0.62) : vec3(0.92, 0.98, 1.0);
          vec3 starCol = mix(mix(baseStar, vec3(0.68, 0.75, 1.0), u_camp * 0.42), CRIT_TOOL, u_critical);
          layerOver(col, alpha, min(starCol * 1.22, 1.0), stardustVis * mix(0.62, 0.70, u_dark));
        }

        // 4c. 缓升 3D 星尘微粒与晶莹气泡描边（u_tiltTrig 提至循环外，0 cos/sin）
        if (px.y >= surfCenterY + 1.0) {
          float ca = u_tiltTrig.x, sa = u_tiltTrig.y;
          for (int i = 0; i < 8; i++) {
            vec4 b = u_bubbles[i];
            if (b.w <= 0.0) continue;
            float bRad = b.z, bLim = bRad * 2.2 + 1.4;
            vec2 bp0 = px - vec2(CX + b.x, b.y);
            if (dot(bp0, bp0) > bLim * bLim) continue;
            vec2 bpr = vec2(ca * bp0.x + sa * bp0.y, -sa * bp0.x + ca * bp0.y);
            float asp = max(0.65, u_bubShape[i].x);
            vec2 bp = vec2(bpr.x / asp, bpr.y * asp);
            float bd = length(bp) / max(0.6, bRad);
            float halo = exp(-bd * bd * 1.55) * b.w * boreMask;
            float sparkCore = (1.0 - smoothstep(0.22, 0.76, bd)) * b.w * boreMask;
            layerOver(col, alpha, mix(surfTint, ION_HAZE, 0.45), halo * 0.40);
            if (u_dark <= 0.5) {
              float bubRim = (1.0 - smoothstep(0.72, 1.08, bd)) * smoothstep(0.42, 0.76, bd) * b.w * boreMask;
              layerOver(col, alpha, mix(DAY_MENISCUS, DAY_VIOLET, u_critical), bubRim * 0.85);
            }
            layerOver(col, alpha, vec3(0.95, 0.99, 1.0), sparkCore * 0.88);
          }
        }
      }

      // 5. 3D 折光椭圆液面 + 高对比度弯月面刀锋（复用单次 wL/wR 斜率与曲率差）
      if (inInnerBore) {
        float boreMask = smoothstep(-0.35, 0.55, distIn);
        float dFront = abs(px.y - surfFrontY);
        bool inDisc = px.y >= surfBackY - 0.5 && px.y <= surfFrontY + 0.5;
        bool needSlope = inDisc || (u_dark > 0.5 && dFront < 5.0);
        float wSlopeAbs = 0.0, wCurvAbs = 0.0;
        if (needSlope) {
          float wR = sampleWave(min(1.0, uIn + 0.06));
          float wL = sampleWave(max(-1.0, uIn - 0.06));
          wSlopeAbs = abs(wR - wL);
          wCurvAbs = abs(wL + wR - 2.0 * waveDisp);
        }

        if (inDisc) {
          float discV = clamp((px.y - surfBackY) / max(0.8, surfFrontY - surfBackY), 0.0, 1.0);
          float excite = smoothstep(0.08, 0.40, wSlopeAbs + wCurvAbs * 0.5 + abs(u_tilt) * 0.6);
          vec3 discCol = u_dark > 0.5
            ? mix(surfTint * 0.78, mix(surfTint, ION_HAZE, 0.42), 0.32 + 0.68 * discV)
            : mix(mix(DAY_ROYAL, DAY_SKY, 0.58), mix(DAY_SKY, vec3(0.76, 0.93, 1.0), 0.52), 0.28 + 0.72 * discV);
          discCol = mix(discCol, vec3(0.90, 0.96, 1.0), excite * 0.28);
          float discMask = smoothstep(-0.45, 0.45, px.y - surfBackY) * smoothstep(-0.45, 0.45, surfFrontY - px.y) * boreMask;
          layerOver(col, alpha, discCol, discMask * mix(0.68, 0.54, u_dark));
        }

        float dBack = abs(px.y - surfBackY);
        float backArc = (1.0 - smoothstep(0.18, 0.82, dBack)) * boreMask;
        vec3 backCol = u_dark > 0.5 ? mix(surfTint, ION_HAZE, 0.55) : mix(DAY_MENISCUS, DAY_SKY, 0.45);
        layerOver(col, alpha, backCol, backArc * mix(0.64, 0.50, u_dark));

        float dUnder = abs(px.y - (surfFrontY + 1.2));
        float underShadow = (1.0 - smoothstep(0.2, 0.92, dUnder)) * boreMask * step(px.y, FLOOR_IN - 0.5);
        layerOver(col, alpha, u_dark > 0.5 ? ION_DEEP : DAY_ROYAL * 0.58, underShadow * mix(0.52, 0.46, u_dark));

        float dfS = dFront / 2.1;
        float laserHalo = exp(-dfS * dfS) * boreMask;
        float laserBlade = (1.0 - smoothstep(0.32, 0.95, dFront)) * boreMask;
        if (u_dark > 0.5) {
          float prismShift = smoothstep(0.05, 0.32, wSlopeAbs + abs(u_tilt) * 0.7);
          vec3 baseBladeCol = mix(mix(ION_TOOL, ION_HAZE, 0.68), vec3(0.74, 0.82, 1.0), u_camp * 0.24);
          vec3 prismBladeCol = mix(ION_CONV, mix(CAMP_ASTRAL, ION_TOOL, 0.5 + 0.5 * uIn), clamp((uIn + 1.0) * 0.5, 0.0, 1.0));
          vec3 laserCol = mix(baseBladeCol, prismBladeCol, prismShift * (1.0 - u_critical) * 0.58);
          if (u_critical > 0.5) laserCol = mix(CRIT_TOOL, vec3(1.0, 0.97, 0.86), 0.48);
          layerOver(col, alpha, laserCol, laserHalo * 0.36);
          layerOver(col, alpha, mix(laserCol, vec3(0.97, 0.99, 1.0), 0.44), laserBlade * 0.92);
        } else {
          vec3 dayBlade = u_critical > 0.5 ? mix(vec3(0.76, 0.25, 0.04), DAY_AMBER_RED, 0.5) : DAY_MENISCUS;
          layerOver(col, alpha, dayBlade, laserHalo * 0.38);
          layerOver(col, alpha, dayBlade, laserBlade * 0.95);
          float specLine = (1.0 - smoothstep(0.15, 0.58, abs(px.y - (surfFrontY - 0.55)))) * boreMask * (1.0 - 0.45 * au);
          layerOver(col, alpha, vec3(0.94, 0.99, 1.0), specLine * 0.72);
        }
      }

      // 6. 空气段内壁残留电离润湿细丝 & 显式下落光滴
      if (inInnerBore && px.y < surfCenterY) {
        float wetSpan = 54.0;
        vec3 wetCol = u_dark > 0.5 ? mix(surfTint, ION_HAZE, 0.48) : mix(DAY_COBALT, DAY_SKY, 0.5);
        if (dx < 0.0 && u_wetL > 0.01 && px.y > surfCenterY - u_wetL * wetSpan) {
          float wRatio = 1.0 - clamp((surfCenterY - px.y) / (u_wetL * wetSpan), 0.0, 1.0);
          float wallMask = smoothstep(2.0, 0.3, distIn) * smoothstep(-0.2, 0.3, distIn);
          layerOver(col, alpha, wetCol, wallMask * wRatio * 0.56);
        }
        if (dx > 0.0 && u_wetR > 0.01 && px.y > surfCenterY - u_wetR * wetSpan) {
          float wRatio = 1.0 - clamp((surfCenterY - px.y) / (u_wetR * wetSpan), 0.0, 1.0);
          float wallMask = smoothstep(2.0, 0.3, distIn) * smoothstep(-0.2, 0.3, distIn);
          layerOver(col, alpha, wetCol, wallMask * wRatio * 0.56);
        }
      }

      for (int i = 0; i < 4; i++) {
        vec4 dr = u_drops[i];
        if (dr.w <= 0.0) continue;
        drawIonDroplet(col, alpha, px, vec2(CX + dr.x, dr.y), dr.z, surfTint, u_dark);
      }

      // 7. 垂直玻璃折射丝
      if (px.y > TOP_OUT + 9.0 && px.y < FLOOR_OUT - 9.0) {
        bool submerged = px.y >= surfCenterY;
        float fineAxisX = CX - R_OUT * 0.72 + (submerged ? 1.0 : 0.0);
        float fineThread = (1.0 - smoothstep(0.18, 0.85, abs(px.x - fineAxisX)))
          * smoothstep(TOP_OUT + 9.0, TOP_OUT + 22.0, px.y)
          * (1.0 - smoothstep(FLOOR_OUT - 22.0, FLOOR_OUT - 9.0, px.y))
          * smoothstep(0.8, 1.8, distOut);
        vec3 threadCol = u_dark > 0.5
          ? vec3(0.78, 0.89, 1.0)
          : (submerged ? vec3(0.95, 0.99, 1.0) : mix(DAY_RIM_REF, DAY_COBALT, 0.42));
        layerOver(col, alpha, threadCol, fineThread * (u_dark > 0.5 ? 0.32 : (submerged ? 0.56 : 0.34)));
      }

      if (u_hoverSlice >= -0.5) {
        float midFrac = u_hoverSlice < 0.5
          ? (u_ratios.x * 0.5) / sumR
          : (u_hoverSlice < 1.5 ? (u_ratios.x + u_ratios.y * 0.5) / sumR : (u_ratios.x + u_ratios.y + u_ratios.z * 0.5) / sumR);
        float sliceY = FLOOR_IN - colH * midFrac;
        float sDist = abs(px.y - (sliceY + 0.14 * max(0.0, rOutAtY - abs(dx))));
        float hRing = (1.0 - smoothstep(0.25, 1.15, sDist)) * bodyAA;
        layerOver(col, alpha, u_dark > 0.5 ? ION_HAZE : vec3(1.0), hRing * 0.84);
      }

      float rimMask = smoothstep(1.65, 0.95, distOut) * smoothstep(-0.35, 0.35, distOut);
      float prismGrad = 0.5 + 0.5 * sin(px.y * 0.032 - u_time * 0.40 + dx * 0.04);
      vec3 darkRimLeft = mix(vec3(0.72, 0.85, 0.98), mix(vec3(0.22, 0.48, 0.92), vec3(0.48, 0.56, 0.92), prismGrad), 0.30);
      vec3 lightRim = mix(DAY_RIM_REF, vec3(0.118, 0.161, 0.231), 0.52 + 0.25 * smoothstep(-0.6, 0.7, uOut));
      vec3 rimCol = u_dark > 0.5 ? mix(darkRimLeft, vec3(0.20, 0.30, 0.46), smoothstep(-0.6, 0.7, uOut)) : lightRim;
      layerOver(col, alpha, rimCol, rimMask * mix(0.82, 0.84, u_dark));

      // 8. Mono 钛银单色纯化 + 抖动 + 刻度小纹理 premultiplied alpha 混合叠加
      if (u_accent > 2.5 && u_critical < 0.5) {
        float monoLum = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, vec3(monoLum * 0.99, monoLum, monoLum * 1.01), 0.94);
      } else if (u_accent > 0.5 && u_dark <= 0.5 && u_critical < 0.5) {
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        vec3 toneTint = u_accent > 1.5 ? vec3(lum * 1.24, lum * 0.88, lum * 0.52) : vec3(lum * 0.96, lum * 0.78, lum * 1.28);
        col = mix(col, clamp(toneTint, 0.0, 1.0), 0.24 * (1.0 - step(surfBackY, px.y)));
      }
      float n1 = hash12(gl_FragCoord.xy + fract(u_time * 7.0) * 31.0);
      float n2 = hash12(gl_FragCoord.xy + vec2(17.31, 41.7));
      float dither = (n1 + n2 - 1.0) / 255.0;
      vec3 vCol = clamp(col + vec3(dither), 0.0, 1.0);
      float vA = clamp(alpha + dither * step(0.01, alpha), 0.0, 1.0);
      vec4 sc = texture(u_scaleTex, scaleUv);
      vec3 pmRgb = sc.rgb + vCol * vA * (1.0 - sc.a);
      float pmA = sc.a + vA * (1.0 - sc.a);
      outColor = clamp(vec4(pmRgb, pmA), 0.0, 1.0);
    }
  `;

  return {
    WAVE_NODES, TUBE_X, TUBE_OUT_R, TUBE_IN_R, LIP_Y,
    TOP_OUT, TOP_IN, RC_TOP_OUT, RC_TOP_IN, HEM_Y,
    FLOOR_OUT, FLOOR_IN, RC_OUT, RC_IN,
    FIXED_DT, MAX_FRAME_DT, MAX_SUBSTEPS, GRAVITY, SETTLE_MIN_AGE_SEC,
    clampFillVal,
    createWaterVialPhysics,
    VERT_SRC,
    FRAG_SRC,
  };
});
