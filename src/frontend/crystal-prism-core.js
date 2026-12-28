(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.__agCrystalPrismCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';
  const M = Math;

  const PROXIMITY_RADIUS_PX = 105, PROXIMITY_ATTACK_SEC = 0.045, PROXIMITY_RELEASE_SEC = 0.28, WAKE_DURATION_SEC = 0.7;

  const clamp = (v, lo, hi) => M.min(hi, M.max(lo, v));

  const ACCENT_MAP = { mono: 5, monochrome: 5, amber: 4, iris: 3, cobalt: 2, warm: 1, claude: 1, alabaster: 1 };
  function resolveCrystalAccentCode(raw) {
    return ACCENT_MAP[String(raw || '').trim().toLowerCase()] || 0;
  }

  const GL_SPECTRA = [
    [[0.298, 0.553, 0.965], [0.608, 0.447, 0.796], [0.851, 0.396, 0.439], [0.949, 0.722, 0.294]],
    [[0.761, 0.349, 0.204], [0.851, 0.467, 0.341], [0.898, 0.576, 0.467], [0.965, 0.741, 0.376]],
    [[0.114, 0.306, 0.847], [0.192, 0.525, 1.0], [0.361, 0.776, 0.988], [0.549, 0.878, 1.0]],
    [[0.427, 0.157, 0.851], [0.545, 0.361, 0.965], [0.647, 0.541, 0.973], [0.867, 0.839, 0.996]],
    [[0.706, 0.325, 0.035], [0.851, 0.467, 0.024], [0.949, 0.722, 0.294], [0.992, 0.902, 0.541]],
    [[0.76, 0.8, 0.865], [0.8317, 0.8617, 0.9133], [0.9033, 0.9233, 0.9617], [0.975, 0.985, 1.01]],
    [[0.28, 0.32, 0.40], [0.42, 0.46, 0.54], [0.35, 0.39, 0.47], [0.20, 0.23, 0.30]],
  ];
  const WHITE = [1, 1, 1];
  const lum = c => 0.30 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  const mix3 = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
  const scale3 = (c, f, cap = 1) => c.map(v => M.min(cap, v * f));
  const laneInk = (c, dark) => dark
    ? mix3(c, WHITE, M.max(0.12, (0.80 - lum(c)) / (1 - lum(c))))
    : scale3(c, M.min(0.68, 0.27 / lum(c)));
  const bodyTone = (c, dark, e) => dark
    ? scale3(c, (0.30 + 0.05 * e) / lum(c), 0.80)
    : mix3(WHITE, c, M.min(0.75, (0.20 + 0.05 * e) / (1 - lum(c))));
  const rgb = c => 'rgb(' + c.map(v => M.round(v * 255)).join(',') + ')';

  // 织线墨色只随主题变化。底色随档位变化，光谱 t=.36 落在第二、三色之间。
  function loomPalette(code, dark) {
    const sp = GL_SPECTRA[!dark && code === 5 ? 6 : code];
    const ink = sp.map(c => laneInk(c, dark));
    return { ink, strokes: ink.map(rgb), start: sp[0], end: mix3(sp[1], sp[2], 0.08) };
  }

  // 计算鼠标局部坐标到圆角胶囊轨道的近场权重 (0..1)
  function computeProximityFactor(localX, localY, width, height, radius = PROXIMITY_RADIUS_PX) {
    if (!Number.isFinite(localX) || !Number.isFinite(localY) || localX < -2000 || localY < -2000) return 0;
    const w = M.max(2, Number(width) || 0), h = M.max(2, Number(height) || 0), r = M.max(1, Number(radius) || PROXIMITY_RADIUS_PX);
    const capR = M.min(w, h) * 0.5, cx = localX - w * 0.5, cy = localY - h * 0.5;
    const dx = M.max(0, M.abs(cx) - M.max(0, w * 0.5 - capR)), dist = M.hypot(dx, M.abs(cy)) - capR;
    if (dist <= 0) return 1;
    if (dist >= r) return 0;
    const u = 1 - dist / r;
    return u * u * (3 - 2 * u);
  }

  // Auto 织线关节（着色器与 2D 降级共用）
  const GLINT_ANCHORS = [
    { u: 0.17, v: 0.275, freq: 0.2718282, phase: 0.15, wobFreq: 0.0713, wobAmp: 0.55, wobPhase: 0.4, scale: 1.0 },
    { u: 0.41, v: 0.35, freq: 0.3819660, phase: 1.72, wobFreq: 0.0527, wobAmp: 0.62, wobPhase: 2.1, scale: 0.92 },
    { u: 0.63, v: 0.50, freq: 0.2236068, phase: 3.29, wobFreq: 0.0891, wobAmp: 0.48, wobPhase: 4.3, scale: 1.05 },
    { u: 0.83, v: 0.725, freq: 0.3141593, phase: 4.86, wobFreq: 0.0618, wobAmp: 0.58, wobPhase: 5.6, scale: 0.88 },
  ];
  const smooth = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  // 与片段着色器 laneCount / laneY 一致，单位为 CSS px，y 轴朝上。
  function laneCountAt(x, w, levels = 4) {
    const s = clamp((x - 14) / M.max(1, w - 28), 0, 1) * clamp(levels - 1, 1, 3);
    return M.min(4, 1 + M.floor(s) + smooth(0.04, 0.42, s % 1));
  }
  const SWITCH_B = [1, 0, 3, 2], SWITCH_C = [2, 0, 3, 1];
  // 窄轨道给汇流留出 12px，织线、2D 关节与 WebGL 共用收紧后的坐标。
  const jointX = (i, w, endX) => {
    const x = GLINT_ANCHORS[i].u * w;
    return i === 0 ? M.max(10, x) : i === 3 ? M.min(x, endX - 12) : x;
  };
  function laneOffsetAt(i, x, w, endX, auto = false, levels = 4, tension = 0) {
    if (auto) {
      let rank = i + (SWITCH_B[i] - i) * smooth(-16, 16, x - jointX(1, w, endX));
      rank += (SWITCH_C[i] - rank) * smooth(-16, 16, x - jointX(2, w, endX));
      const splitEnd = jointX(0, w, endX), mergeStart = jointX(3, w, endX);
      return (1.5 - rank) * 4.2 * smooth(9, splitEnd, x) * (1 - smooth(mergeStart, endX, x));
    }
    const n = laneCountAt(x, w, levels);
    return ((n - 1) * 0.5 - M.min(i, n - 1)) * 4.2 * (1 - 0.86 * smooth(endX - 24 - 20 * tension, endX - 9, x));
  }

  const REDUCED_GLINT_INTENSITY = [0, 0.42, 0.24, 0], TWO_PI = M.PI * 2;

  // 单路星芒强度（纯函数、零分配）
  function glintIntensityAt(a, t) {
    const wob = a.wobAmp * M.sin(t * TWO_PI * a.wobFreq + a.wobPhase);
    const wave = M.sin(t * TWO_PI * a.freq + a.phase + wob);
    return wave > 0 ? M.pow(wave, 16) : 0;
  }

  /**
   * 零分配版本：把 4 路星芒强度写入调用方提供的定长缓冲（渲染循环每帧复用）。
   */
  function fillGlintIntensities(timeSec, reduceMotion, out) {
    if (reduceMotion) {
      for (let i = 0; i < 4; i++) out[i] = REDUCED_GLINT_INTENSITY[i];
      return out;
    }
    const t = M.max(0, Number(timeSec) || 0);
    for (let i = 0; i < 4; i++) out[i] = glintIntensityAt(GLINT_ANCHORS[i], t);
    return out;
  }

  /**
   * 评估 4 路异步晶体顶点星芒微闪（避免整条跑马灯式扫描）。
   * 对外导出版本每次返回全新数组（语义安全，便于测试 deepEqual 比较）；渲染循环使用 fillGlintIntensities。
   */
  function evaluateDeterministicGlints(timeSec, reduceMotion = false) {
    const t = M.max(0, Number(timeSec) || 0);
    return GLINT_ANCHORS.map((a, idx) => ({
      u: a.u,
      v: a.v,
      scale: a.scale,
      intensity: reduceMotion ? REDUCED_GLINT_INTENSITY[idx] : glintIntensityAt(a, t),
    }));
  }

  function createShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const err = gl.getShaderInfoLog(sh) || 'shader compile error';
      gl.deleteShader(sh);
      throw new Error(err);
    }
    return sh;
  }

  const VS_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  const FS_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform vec2 u_res;         // CSS 像素尺寸
uniform float u_dpr;
uniform float u_time;       // CPU 积分后的脉冲相位时间（改速度不跳相位）
uniform float u_dark;
uniform vec2 u_pointer;     // 相对中心的 CSS 坐标（y 轴朝上），远距为 (-9999,-9999)
uniform float u_proximity;
uniform float u_reduce;     // 0/1 = Auto 锁定；2..3 = 可调 + fill；4..5 = 可调 + fill（静态）
uniform vec4 u_glints;
uniform vec4 u_glintU;      // Auto 四个关节：扇出完成 / 换轨一 / 换轨二 / 汇流起点
uniform vec4 u_glintV;
uniform vec2 u_wake;
uniform float u_accent;
uniform float u_ambient;
uniform vec3 u_flow;        // x 档位数，y 拖拽张力 0..1，z 派发脉冲与关节微闪强度
uniform vec3 u_sp0;         // 四条织线的等亮度墨色（CPU 已按主题换算）
uniform vec3 u_sp1;
uniform vec3 u_sp2;
uniform vec3 u_sp3;
uniform vec3 u_bd0;         // 填充底色左右停点
uniform vec3 u_bd1;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float sdCap(vec2 p, vec2 hs, float r) {
  vec2 q = abs(p) - (hs - vec2(r));
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float etchedLockMask(vec2 q, float halfStroke, float aa) {
  float dBody = abs(sdCap(q - vec2(0.0, -2.65), vec2(3.6, 2.45), 1.2)) - halfStroke;
  vec2 qs = q - vec2(0.0, 1.5);
  float dSh = (qs.y >= 0.0 ? abs(length(qs) - 2.25) : length(vec2(abs(qs.x) - 2.25, max(0.0, -0.2 - q.y)))) - halfStroke;
  float dKey = length(q - vec2(0.0, -2.55)) - 0.75;
  return 1.0 - smoothstep(-aa, aa, min(min(dBody, dSh), dKey));
}

const float GAP = 4.2;

// 局部并行度：每越过一个档位刻度多分出一条织线（1..4）
float laneCount(float x, float w) {
  float s = clamp((x - 14.0) / max(1.0, w - 28.0), 0.0, 1.0) * clamp(u_flow.x - 1.0, 1.0, 3.0);
  return min(4.0, 1.0 + floor(s) + smoothstep(0.04, 0.42, fract(s)));
}

// 第 i 条织线在 x 处的纵向位置（CSS px，y 轴朝上）
float laneY(int i, float x, float w, float endX, bool isAuto) {
  float y;
  if (isAuto) {
    const vec4 pA = vec4(0.0, 1.0, 2.0, 3.0);
    const vec4 pB = vec4(1.0, 0.0, 3.0, 2.0);
    const vec4 pC = vec4(2.0, 0.0, 3.0, 1.0);
    float r = mix(pA[i], pB[i], smoothstep(-16.0, 16.0, x - u_glintU.y * w));
    r = mix(r, pC[i], smoothstep(-16.0, 16.0, x - u_glintU.z * w));
    // 与 2D 共用相同的分叉、汇合范围，避免窄轨道上 smoothstep 的两端重合或倒置。
    float splitEnd = u_glintU.x * w;
    float mergeStart = u_glintU.w * w;
    y = (1.5 - r) * GAP * smoothstep(9.0, splitEnd, x) * (1.0 - smoothstep(mergeStart, endX, x));
  } else {
    float n = laneCount(x, w);
    y = ((n - 1.0) * 0.5 - min(float(i), n - 1.0)) * GAP;
    y *= 1.0 - 0.86 * smoothstep(endX - mix(24.0, 44.0, u_flow.y), endX - 9.0, x);
  }
  float q = (x - u_pointer.x - w * 0.5) / 22.0;
  return y + u_proximity * 1.5 * exp(-q * q) * clamp((y - u_pointer.y) / 5.0, -1.0, 1.0);
}

void main() {
  vec2 cr = max(u_res, vec2(4.0));
  vec2 px = (vUv - 0.5) * cr;
  vec2 hs = cr * 0.5;
  float dpr = max(1.0, u_dpr);
  bool dark = u_dark > 0.5;
  float sdf = sdCap(px, hs, min(hs.x, hs.y));
  float edgeAa = max(0.65, 0.95 / dpr);
  float cap = 1.0 - smoothstep(-edgeAa, edgeAa, sdf + 0.35 / dpr);
  if (cap < 0.002) {
    fragColor = vec4(0.0);
    return;
  }

  bool isAuto = u_reduce < 1.5;
  float x = px.x + hs.x;
  float yN = clamp(px.y / hs.y, -1.0, 1.0);
  float fX = isAuto ? cr.x : clamp(u_reduce - (u_reduce > 3.5 ? 4.0 : 2.0), 0.0, 1.0) * cr.x;
  float on = isAuto ? 1.0 : 1.0 - smoothstep(-0.6, 0.6, x - fX);
  float endX = isAuto ? cr.x - 25.0 : fX;

  // 1. 墨底：低彩、等亮度，四色只留给织线
  vec3 body = mix(u_bd0, u_bd1, x / cr.x) * (1.0 + (dark ? 0.10 : 0.035) * yN);
  vec3 col = body;

  // 2. 织线与派发脉冲：倒序绘制，未分叉的主干归第 0 条；先描底色缝再落线，交叉处自然上下穿
  float aa = max(0.5, 0.75 / dpr);
  float live = smoothstep(8.0, 12.0, x) * (1.0 - smoothstep(endX - 3.0, endX + 3.0, x));
  float halo = dark && u_accent < 4.5 ? 0.18 * u_ambient : 0.0;
  for (int k = 0; k < 4; k++) {
    int i = 3 - k;
    float y0 = laneY(i, x, cr.x, endX, isAuto);
    float sl = laneY(i, x + 1.0, cr.x, endX, isAuto) - y0;
    float d = abs(px.y - y0) * inversesqrt(1.0 + sl * sl);
    vec3 ink = i == 0 ? u_sp0 : (i == 1 ? u_sp1 : (i == 2 ? u_sp2 : u_sp3));
    col = mix(col, body, (1.0 - smoothstep(1.7 - aa, 1.7 + aa, d)) * 0.85 * live);
    col += ink * exp(-d * d / 6.0) * halo * live;
    col = mix(col, ink, (1.0 - smoothstep(0.8 - aa, 0.8 + aa, d)) * 0.96 * live);
    // 动效设置控制脉冲，氛围光只影响织线和汇点周围的光晕。
    float f = float(i);
    float b = x - mix(12.0, endX, fract(u_time * (0.19 + 0.045 * mod(f * 2.0 + 1.0, 4.0)) + f * 0.27 + 0.12));
    float pu = exp(-b * b / 7.0) + (b < 0.0 ? 0.5 * exp(b / 16.0) : 0.0);
    col = mix(col, dark ? vec3(1.0) : ink * 0.45, clamp(pu * (1.0 - smoothstep(0.9, 2.3, d)) * 0.92, 0.0, 1.0) * u_flow.z * live);
  }

  // 3. 可调态汇点光晕 / Auto 态结构关节
  if (!isAuto) {
    vec2 q = vec2(x - fX, px.y);
    if (dark) col += mix(u_sp1, vec3(1.0), 0.4) * exp(-dot(q, q) / 210.0) * 0.26 * u_ambient;
  } else {
    for (int i = 0; i < 4; i++) {
      float d = length(px - vec2((u_glintU[i] - 0.5) * cr.x, (0.5 - u_glintV[i]) * cr.y));
      col = mix(col, dark ? vec3(1.0) : vec3(0.12, 0.15, 0.24), (1.0 - smoothstep(1.7 - aa, 1.7 + aa, d)) * (0.62 + 0.38 * u_glints[i] * u_flow.z));
      if (dark) col += vec3(0.80, 0.88, 1.0) * exp(-d * d / 14.0) * u_glints[i] * 0.45 * u_ambient;
    }
  }

  // 4. 唤醒点名扫光 + 上缘细高光
  if (u_wake.y > 0.001) {
    float b = x - u_wake.x * cr.x;
    col += (dark ? vec3(0.26, 0.30, 0.40) : vec3(0.15)) * exp(-b * b / 160.0) * u_wake.y;
  }
  float rimD = max(0.0, -sdf);
  col += (dark ? 0.12 : 0.30) * smoothstep(0.6, 1.2, rimD) * (1.0 - smoothstep(1.2, 2.2, rimD)) * max(0.0, yN);

  // 5. 蚀刻锁（仅 Auto）
  vec2 lC = vec2(hs.x - 15.5, 0.0);
  if (isAuto && abs(px.x - lC.x) < 6.5 && abs(px.y) < 7.2) {
    float eM = etchedLockMask(px - lC, 0.55, max(0.35, 0.68 / dpr));
    col = mix(col, dark ? vec3(0.95, 0.97, 1.0) : vec3(0.12, 0.15, 0.24), eM * (0.82 + 0.18 * u_proximity));
  }

  // 6. 未填充段只画一根中心导轨；槽体由 CSS 负责，天然适配任意宿主色板
  float gX = isAuto ? 0.0 : smoothstep(fX + 15.0, fX + 21.0, x) * (1.0 - smoothstep(cr.x - 14.0, cr.x - 10.0, x));
  float gA = (1.0 - smoothstep(0.5 - aa * 0.5, 0.5 + aa * 0.5, abs(px.y))) * gX * 0.22 * (1.0 - on);
  vec3 gC = dark ? vec3(0.84, 0.88, 1.0) : vec3(0.20, 0.26, 0.40);
  col += (hash21(gl_FragCoord.xy + vec2(17.0, 59.0)) - 0.5) * (2.0 / 255.0);
  fragColor = vec4((clamp(col, 0.0, 1.0) * on + gC * gA) * cap, (on + gA) * cap);
}`;

  /**
   * 胶囊内壁激光微蚀刻锁印记（磨砂半透明，无任何背景圆球，直接镂刻于右侧晶体内）
   */
  function drawLaserEtchedLock(ctx, cssW, cssH, isDark, proximityFactor) {
    const cx = cssW - 15.5;
    const cy = cssH * 0.5;
    const boost = proximityFactor * 0.28;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawLockPath = (ox, oy) => {
      ctx.beginPath();
      // 锁环拱门
      ctx.arc(cx + ox, cy - 1.5 + oy, 2.25, M.PI, 0, false);
      ctx.lineTo(cx + 2.25 + ox, cy + 0.2 + oy);
      ctx.moveTo(cx - 2.25 + ox, cy - 1.5 + oy);
      ctx.lineTo(cx - 2.25 + ox, cy + 0.2 + oy);
      // 锁体细框
      ctx.roundRect(cx - 3.6 + ox, cy + 0.2 + oy, 7.2, 4.9, 1.2);
      ctx.stroke();
      // 微缩锁芯刻痕
      ctx.beginPath();
      ctx.arc(cx + ox, cy + 2.55 + oy, 0.75, 0, M.PI * 2);
      ctx.fill();
    };

    // 内壁微暗折射投影层
    ctx.strokeStyle = isDark ? 'rgba(6, 8, 16, 0.56)' : 'rgba(24, 34, 58, 0.20)';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1.25;
    drawLockPath(0.6, 0.8);

    // 激光磨砂银白刻蚀主线
    ctx.strokeStyle = isDark
      ? `rgba(238, 245, 255, ${(0.54 + boost).toFixed(3)})`
      : `rgba(38, 48, 72, ${(0.50 + boost * 0.8).toFixed(3)})`;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = 1.05;
    drawLockPath(0, 0);

    ctx.restore();
  }

  const GC = new WeakMap();
  const addSt = (g, s) => { for (let i = 0; i < s.length; i += 2) g.addColorStop(s[i], s[i + 1]); return g; };
  const cGrad = (ctx, slot, k, fn) => {
    let c = GC.get(ctx);
    if (!c) GC.set(ctx, (c = Object.create(null)));
    const h = c[slot];
    return h && h.k === k ? h.g : (c[slot] = { k, g: fn() }).g;
  };

  function drawFallback2D(ctx, { geometry, animation, appearance }) {
    const { w, h, px, py, fill, levels } = geometry;
    const { proximity, glints, wakeU, wakeAmp, pulseGain, tension, time } = animation;
    const { dark, accent, ambient, colors } = appearance;
    const r = h * 0.5, auto = fill < 0, endX = auto ? w - 25 : w * fill;
    const key = h + '|' + dark;
    const body = cGrad(ctx, 's', colors.bodyKey, () => addSt(ctx.createLinearGradient(0, 0, w, 0), colors.bodyStops));
    const shade = cGrad(ctx, 'b', key, () => addSt(ctx.createLinearGradient(0, 0, 0, h),
      dark ? [0, '#ffffff0e', 0.5, '#ffffff00', 1, '#00000019'] : [0, '#ffffff19', 0.5, '#ffffff00', 1, '#00000009']));
    const rim = cGrad(ctx, 'g', key, () => addSt(ctx.createLinearGradient(0, 0, 0, 2.2), [0, '#fff0', 0.55, dark ? '#ffffff20' : '#ffffff4d', 1, '#fff0']));
    const dot = (x, y, radius, color, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TWO_PI);
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.clip();
    if (!auto) {
      ctx.fillStyle = dark ? '#d6e0ff38' : '#33426638';
      ctx.fillRect(endX + 18, r - 0.5, M.max(0, w - 30 - endX), 1);
      ctx.beginPath();
      ctx.roundRect(0, 0, endX, h, 0);
      ctx.clip();
    }
    for (const layer of [body, shade, rim]) {
      ctx.fillStyle = layer;
      ctx.fillRect(0, 0, w, h);
    }

    // 倒序描线，先以底色留出交叉处的间隙，再绘制织线与脉冲。
    ctx.lineCap = ctx.lineJoin = 'round';
    for (let i = 3; i >= 0; i--) {
      const yAt = x => {
        const y = laneOffsetAt(i, x, w, endX, auto, levels, tension);
        const q = (x - px) / 22;
        return r - y - proximity * 1.5 * M.exp(-q * q) * clamp((y + py - r) / 5, -1, 1);
      };
      const trace = (from, to) => {
        ctx.beginPath();
        ctx.moveTo(from, yAt(from));
        for (let x = from + 4; x < to; x += 4) ctx.lineTo(x, yAt(x));
        ctx.lineTo(to, yAt(to));
      };
      trace(10, endX);
      ctx.strokeStyle = body;
      ctx.lineWidth = 3.4;
      ctx.stroke();
      ctx.strokeStyle = colors.strokes[i];
      ctx.lineWidth = 1.6;
      ctx.stroke();
      if (!pulseGain) continue;
      const phase = (time * (0.19 + 0.045 * ((i * 2 + 1) % 4)) + i * 0.27 + 0.12) % 1;
      const x = 12 + (endX - 12) * phase, color = dark ? '#fff' : '#141b30';
      trace(M.max(10, x - 14), x);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.35 * pulseGain;
      ctx.stroke();
      dot(x, yAt(x), 1.9, color, 0.92 * pulseGain);
    }
    if (auto) GLINT_ANCHORS.forEach(({ v }, i) => dot(jointX(i, w, endX), v * h, 1.7, dark ? '#fff' : '#1f263d', 0.62 + 0.38 * glints[i] * pulseGain));
    if (typeof ctx.translate === 'function') {
      if (dark && accent !== 5 && proximity * ambient > 0.001) {
        ctx.save();
        ctx.translate(px, py);
        ctx.globalAlpha = 0.18 * proximity * ambient;
        ctx.fillStyle = cGrad(ctx, 'p', 1, () => addSt(ctx.createRadialGradient(0, 0, 0, 0, 0, 32), [0, '#fff', 1, '#fff0']));
        ctx.fillRect(-32, -32, 64, 64);
        ctx.restore();
      }
      if (wakeAmp > 0.001) {
        ctx.translate(wakeU * w, 0);
        ctx.globalAlpha = (dark ? 0.4 : 0.15) * wakeAmp;
        ctx.fillStyle = cGrad(ctx, 'w', 1, () => addSt(ctx.createLinearGradient(-24, 0, 24, 0), [0, '#fff0', 0.5, '#fff', 1, '#fff0']));
        ctx.fillRect(-24, 0, 48, h);
      }
    }
    ctx.restore();
  }

  function mountCrystalPrismBar(canvas, options = {}) {
    if (!canvas || !canvas.getContext) return null;

    const getState = typeof options.getState === 'function' ? options.getState : () => ({ isDark: true, prismStrength: 1 });
    let reduceMotion = Boolean(options.reduceMotion);
    const force2D = Boolean(options.force2D);

    let pointerClientX = -9999, pointerClientY = -9999, pointerLocalX = -9999, pointerLocalY = -9999;
    let rectAge = 0, currentProximity = 0, targetProximity = 0, elapsedTime = 0.25, lastCssW = 0, lastCssH = 0, wakeT = -1;
    let hasDrawnFrame = false, lastDrawW = -1, lastDrawH = -1, lastDrawDpr = -1, lastDrawDark = null;
    let lastDrawStrength = -1, lastDrawAccent = -1, lastDrawAmbient = -1, lastDrawReduce = null, lastDrawHideLock = null;
    let lastDrawFillRatio = -1, fillSettleSec = 0, tension = 0, lastTension = 0, lastLevels = 0;
    let flowTime = 0, flowAccumSec = 0, flowActive = false, wasProximityActive = false;
    let wasWaking = false, drawCount = 0, skippedCount = 0, colors = null, lastEffort = -1;
    const glintBuf = new Float32Array(4);

    let cachedW = 0, cachedH = 0, cachedL = 0, cachedT = 0, hasRect = false, resizeObserver = null;
    const seedSizeFromRect = () => {
      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
      cachedW = rect ? rect.width : canvas.width || 0;
      cachedH = rect ? rect.height : canvas.height || 0;
      if (rect && rect.width >= 10) { cachedL = rect.left; cachedT = rect.top; hasRect = true; rectAge = 0; }
      return rect;
    };
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver((entries) => {
        let resized = false;
        for (const entry of entries) {
          if (!entry.target || entry.target === canvas) {
            const box = entry.contentRect;
            if (cachedW !== box.width || cachedH !== box.height) resized = true;
            cachedW = box.width;
            cachedH = box.height;
          }
        }
        hasRect = false;
        rectAge = 999;
        // 入场缩放会影响首帧的 rect，静态状态也要按真实尺寸补绘。
        if (resized) { hasDrawnFrame = false; step(0.016); }
      });
      const obs = new Set([canvas]);
      const addObs = (el) => { if (el) obs.add(el); };
      addObs(canvas.parentElement);
      try {
        if (typeof canvas.closest === 'function') {
          addObs(canvas.closest('[data-tiling-pane]'));
          addObs(canvas.closest('[data-testid="conversation-view"]'));
        }
        if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
          document.querySelectorAll('[data-testid="sidebar-split"]>div:first-child,[data-testid="aux-pane-split"],.agy-sheet').forEach(addObs);
        }
      } catch {}
      for (const el of obs) {
        try { resizeObserver.observe(el); } catch {}
      }
    }
    seedSizeFromRect();

    let rendererMode = '2d';
    let glState = null;
    let ctx2d = null;

    const initWebGL2 = (gl) => {
      const vs = createShader(gl, gl.VERTEX_SHADER, VS_SRC);
      const fs = createShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        const info = gl.getProgramInfoLog(prog) || 'program link error';
        gl.deleteProgram(prog);
        throw new Error(info);
      }
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const ul = (name) => gl.getUniformLocation(prog, name);
      return {
        gl, prog, buf,
        u: {
          res: ul('u_res'), dpr: ul('u_dpr'), time: ul('u_time'), dark: ul('u_dark'),
          pointer: ul('u_pointer'), proximity: ul('u_proximity'), reduce: ul('u_reduce'),
          glints: ul('u_glints'), glintU: ul('u_glintU'), glintV: ul('u_glintV'),
          wake: ul('u_wake'), accent: ul('u_accent'), ambient: ul('u_ambient'),
          flow: ul('u_flow'), bd0: ul('u_bd0'), bd1: ul('u_bd1'),
          sp: [ul('u_sp0'), ul('u_sp1'), ul('u_sp2'), ul('u_sp3')],
        },
      };
    };

    const readPerfMode = () => {
      const rw = typeof globalThis !== 'undefined' && globalThis.__agPrismRippleWorker;
      if (rw && typeof rw.getPerfMode === 'function') return rw.getPerfMode();
      const h = typeof document !== 'undefined' && document.documentElement;
      const raw = (h && ((h.dataset && h.dataset.agCsPerfMode) || (h.getAttribute && h.getAttribute('data-ag-cs-perf-mode')))) || '';
      const v = String(raw).trim().toLowerCase();
      return v === 'performance' || v === 'quality' || v === 'balanced' ? v : 'balanced';
    };
    if (!force2D) {
      try {
        const pm = readPerfMode();
        const gl = canvas.getContext('webgl2', {
          alpha: true, antialias: pm === 'quality', premultipliedAlpha: true, preserveDrawingBuffer: false,
          powerPreference: pm === 'performance' ? 'low-power' : 'default',
        });
        if (gl) { glState = initWebGL2(gl); rendererMode = 'webgl2'; }
      } catch { glState = null; }
    }

    if (!glState) {
      ctx2d = canvas.getContext('2d');
      if (!ctx2d) return null;
      rendererMode = '2d';
    }

    // 每个 2D 实例复用同一组绘制参数。
    const frame2D = ctx2d && { geometry: {}, animation: { glints: glintBuf }, appearance: {} };

    const onContextLost = (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
    };
    const onContextRestored = () => {
      if (glState && glState.gl) {
        try {
          glState = initWebGL2(glState.gl);
          hasDrawnFrame = false;
        } catch {}
      }
    };
    if (rendererMode === 'webgl2' && typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', onContextLost);
      canvas.addEventListener('webglcontextrestored', onContextRestored);
    }

    const readPrismStrength = (st) => clamp(Number(st.prismStrength ?? 1), 0, 1);

    // 指针事件时优先复用缓存 rect，避免高频 pointermove 反复触发同步回流
    const syncPointerFromRect = (force = false) => {
      if (pointerClientX < -2000 || pointerClientY < -2000) { pointerLocalX = pointerLocalY = -9999; return; }
      if (!force && hasRect && rectAge < 0.35) { pointerLocalX = pointerClientX - cachedL; pointerLocalY = pointerClientY - cachedT; return; }
      rectAge = 0;
      const rect = typeof canvas.getBoundingClientRect === 'function' ? canvas.getBoundingClientRect() : null;
      if (!rect || rect.width < 10) { hasRect = false; pointerLocalX = pointerLocalY = -9999; return; }
      if (!resizeObserver) { cachedW = rect.width; cachedH = rect.height; }
      cachedL = rect.left; cachedT = rect.top; hasRect = true;
      pointerLocalX = pointerClientX - cachedL; pointerLocalY = pointerClientY - cachedT;
    };

    const step = (dtSec = 0.016) => {
      const dt = clamp(Number(dtSec) || 0.016, 0.001, 0.08);
      if (!reduceMotion) elapsedTime += dt;

      // 无 ResizeObserver 环境才逐帧读取 rect
      if (!resizeObserver) seedSizeFromRect();
      if (cachedW < 12 || cachedH < 10) return false;

      // 指针静止但页面滚动 / 重排时，低频校准局部坐标
      if (pointerClientX > -2000) {
        rectAge += dt;
        if (rectAge > 0.35) syncPointerFromRect(true);
      }

      const st = getState(cachedW) || {};
      if (st.reduceMotion !== undefined) reduceMotion = Boolean(st.reduceMotion);
      const isDark = st.isDark !== false;
      const hideLock = Boolean(st.hideLock);
      const fillRatio = hideLock ? clamp(Number(st.fillRatio ?? 1), 0, 1) : -1;
      const levels = M.max(2, Number(st.levels) || 4);
      const delta = M.abs(fillRatio - lastDrawFillRatio);
      const fillChanged = delta > 0.000001;
      const ambientVal = clamp(Number(st.ambientIntensity ?? 1), 0, 1);
      const flowGain = clamp(Number(st.flowGain ?? 1), 0, 1);
      const effort = hideLock ? clamp((fillRatio * cachedW - 14) / M.max(1, cachedW - 28), 0, 1) : 1;
      const dragging = hideLock && hasDrawnFrame && lastDrawHideLock && fillChanged;
      fillSettleSec = dragging && !reduceMotion ? 0.24 : M.max(0, fillSettleSec - dt);
      const target = dragging ? clamp(delta / dt * 0.35, 0, 1) : 0;
      if (reduceMotion || fillSettleSec < 1e-6 || !hideLock) {
        tension = fillSettleSec = 0;
      } else {
        tension += (target - tension) * (1 - M.exp(-dt / (target > tension ? 0.06 : 0.18)));
      }
      const wasFlowActive = flowActive;
      flowActive = !reduceMotion && flowGain > 0;
      const pulseGain = flowActive ? 1 : 0;
      if (flowActive) {
        flowTime += dt * flowGain * (0.7 + 0.5 * effort);
        flowAccumSec += dt;
      } else flowAccumSec = 0;
      const prismStrengthVal = readPrismStrength(st);
      const accentCode = resolveCrystalAccentCode(st.accentTone ?? st.spectrum ?? 'default');
      const cssW = M.round(cachedW * 10) / 10;
      const cssH = M.round(cachedH * 10) / 10;
      lastCssW = cssW;
      lastCssH = cssH;

      targetProximity =
        !reduceMotion && pointerLocalX > -2000
          ? computeProximityFactor(pointerLocalX, pointerLocalY, cssW, cssH, PROXIMITY_RADIUS_PX) * prismStrengthVal
          : 0;
      // 非对称指数平滑：attack ≈45ms / release ≈280ms（按真实 dt；关闭动效时立即收敛）
      if (reduceMotion) {
        currentProximity = 0;
      } else {
        const tau = targetProximity > currentProximity ? PROXIMITY_ATTACK_SEC : PROXIMITY_RELEASE_SEC;
        currentProximity += (targetProximity - currentProximity) * (1 - M.exp(-dt / tau));
        if (M.abs(targetProximity - currentProximity) < 0.001) currentProximity = targetProximity;
      }

      const performanceMode = readPerfMode() === 'performance';
      const maxDpr = performanceMode ? 1.0 : 1.5;
      const dpr = M.min(maxDpr, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      const targetW = M.max(4, M.round(cssW * dpr));
      const targetH = M.max(4, M.round(cssH * dpr));

      fillGlintIntensities(elapsedTime, !flowActive, glintBuf);

      // 光学唤醒：扫光位置（u 空间）与包络，星芒随扫光依次点亮
      let wakeU = 0;
      let wakeAmp = 0;
      if (wakeT >= 0) {
        if (!flowActive) {
          wakeT = -1;
        } else {
          wakeT += dt;
          const p = wakeT / WAKE_DURATION_SEC;
          if (p >= 1) {
            wakeT = -1;
          } else {
            const eased = p < 0.5 ? 2 * p * p : 1 - M.pow(-2 * p + 2, 2) / 2;
            wakeU = -0.1 + 1.2 * eased;
            wakeAmp = M.pow(M.sin(M.PI * p), 0.6) * (0.65 + 0.35 * ambientVal);
            for (let i = 0; i < 4; i++) {
              const d = wakeU - GLINT_ANCHORS[i].u;
              const boost = M.exp(-(d * d) / 0.006) * 0.95;
              if (boost > glintBuf[i]) glintBuf[i] = boost;
            }
          }
        }
      }

      const proximityActive = currentProximity > 0.001;
      const flowInterval = performanceMode ? 0.050 : 0.036;
      const flowDirty = flowActive && flowAccumSec >= flowInterval;
      const wakingNow = wakeT >= 0 && wakeAmp > 0.001;
      const paramsChanged = !hasDrawnFrame || canvas.width !== targetW || canvas.height !== targetH ||
        cssW !== lastDrawW || cssH !== lastDrawH || dpr !== lastDrawDpr || isDark !== lastDrawDark ||
        accentCode !== lastDrawAccent || reduceMotion !== lastDrawReduce || hideLock !== lastDrawHideLock ||
        flowActive !== wasFlowActive || fillChanged || levels !== lastLevels || tension !== lastTension ||
        M.abs(ambientVal - lastDrawAmbient) > 0.002 || M.abs(prismStrengthVal - lastDrawStrength) > 0.002;
      const needsRender = paramsChanged || proximityActive || wasProximityActive || flowDirty || wakingNow || wasWaking;
      if (!needsRender) { skippedCount += 1; return false; }
      if (canvas.width !== targetW || canvas.height !== targetH) { canvas.width = targetW; canvas.height = targetH; }

      // 2D 渐变按 1/8 档距复用，WebGL 直接使用连续的底色。
      const tone = ctx2d ? M.round(effort * 8) / 8 : effort;
      if (!colors || accentCode !== lastDrawAccent || isDark !== lastDrawDark) colors = loomPalette(accentCode, isDark);
      if (!colors.left || tone !== lastEffort || cssW !== lastDrawW || cssH !== lastDrawH) {
        colors.left = bodyTone(colors.start, isDark, tone);
        colors.right = bodyTone(colors.end, isDark, tone);
        if (ctx2d) {
          colors.bodyStops = [0, rgb(colors.left), 1, rgb(colors.right)];
          colors.bodyKey = cssW + '|' + cssH + '|' + colors.bodyStops.join('|');
        }
        lastEffort = tone;
      }
      if (glState) {
        const { gl, prog, u } = glState;
        gl.viewport(0, 0, targetW, targetH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(prog);

        gl.uniform2f(u.res, cssW, cssH);
        gl.uniform1f(u.dpr, dpr);
        gl.uniform1f(u.time, flowTime);
        gl.uniform3f(u.flow, levels, tension, pulseGain);
        gl.uniform1f(u.dark, isDark ? 1.0 : 0.0);
        // 着色器坐标系 y 轴朝上，这里翻转指针 y
        if (pointerLocalX > -2000) {
          gl.uniform2f(u.pointer, pointerLocalX - cssW * 0.5, cssH * 0.5 - pointerLocalY);
        } else {
          gl.uniform2f(u.pointer, -9999, -9999);
        }
        gl.uniform1f(u.proximity, currentProximity);
        gl.uniform1f(u.reduce, hideLock ? (reduceMotion ? 4.0 : 2.0) + fillRatio : (reduceMotion ? 1.0 : 0.0));
        gl.uniform4f(u.glints, glintBuf[0], glintBuf[1], glintBuf[2], glintBuf[3]);
        const jEnd = cssW - 25;
        gl.uniform4f(u.glintU, jointX(0, cssW, jEnd) / cssW, jointX(1, cssW, jEnd) / cssW, jointX(2, cssW, jEnd) / cssW, jointX(3, cssW, jEnd) / cssW);
        gl.uniform4f(u.glintV, GLINT_ANCHORS[0].v, GLINT_ANCHORS[1].v, GLINT_ANCHORS[2].v, GLINT_ANCHORS[3].v);
        gl.uniform2f(u.wake, wakeU, wakeAmp);
        gl.uniform1f(u.accent, accentCode);
        gl.uniform1f(u.ambient, ambientVal);
        if (typeof gl.uniform3f === 'function') {
          for (let i = 0; i < 4; i++) gl.uniform3f(u.sp[i], ...colors.ink[i]);
          gl.uniform3f(u.bd0, ...colors.left);
          gl.uniform3f(u.bd1, ...colors.right);
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx2d.clearRect(0, 0, cssW, cssH);
        const { geometry, animation, appearance } = frame2D;
        geometry.w = cssW;
        geometry.h = cssH;
        geometry.px = pointerLocalX;
        geometry.py = pointerLocalY;
        geometry.fill = fillRatio;
        geometry.levels = levels;
        animation.proximity = currentProximity;
        animation.wakeU = wakeU;
        animation.wakeAmp = wakeAmp;
        animation.pulseGain = pulseGain;
        animation.tension = tension;
        animation.time = flowTime;
        appearance.dark = isDark;
        appearance.accent = accentCode;
        appearance.ambient = ambientVal;
        appearance.colors = colors;
        drawFallback2D(ctx2d, frame2D);
        if (!hideLock) drawLaserEtchedLock(ctx2d, cssW, cssH, isDark, currentProximity);
      }

      hasDrawnFrame = true; lastDrawW = cssW; lastDrawH = cssH; lastDrawDpr = dpr; lastDrawDark = isDark;
      lastDrawStrength = prismStrengthVal; lastDrawAccent = accentCode; lastDrawAmbient = ambientVal;
      lastDrawReduce = reduceMotion; lastDrawHideLock = hideLock; lastDrawFillRatio = fillRatio;
      lastLevels = levels; lastTension = tension;
      wasProximityActive = proximityActive; wasWaking = wakingNow;
      if (flowDirty) flowAccumSec %= flowInterval;
      drawCount += 1;
      return true;
    };

    const isIdle = () => hasDrawnFrame && wakeT < 0 && fillSettleSec === 0 &&
      currentProximity <= 0.001 && targetProximity <= 0.001 && !flowActive;

    return {
      step, isIdle,
      isMotionHot: () => wakeT >= 0 || fillSettleSec > 0 || currentProximity > 0.001 || targetProximity > 0.001 || wasProximityActive || wasWaking,
      setReduceMotion(flag) {
        const next = Boolean(flag);
        if (reduceMotion !== next) {
          reduceMotion = next;
          if (next) { wakeT = -1; currentProximity = 0; targetProximity = 0; }
          hasDrawnFrame = false;
        }
      },
      invalidate() { hasDrawnFrame = false; },
      setPointerClient(clientX, clientY) {
        pointerClientX = Number.isFinite(clientX) ? clientX : -9999;
        pointerClientY = Number.isFinite(clientY) ? clientY : -9999;
        // 仅更新目标位置；近场光强由 step 中的非对称指数平滑逼近，不再瞬时覆盖
        syncPointerFromRect();
        if (!reduceMotion && lastDrawStrength > 0) {
          targetProximity = computeProximityFactor(pointerLocalX, pointerLocalY, cachedW, cachedH) * lastDrawStrength;
        }
      },
      /** 光学唤醒：播放一次约 700ms 自左向右的冷白扫光，星芒依次点亮；reduceMotion 时为空操作 */
      wake() { if (!reduceMotion) wakeT = 0; },
      getDebugState() {
        let active = 0;
        for (let i = 0; i < 4; i++) if (glintBuf[i] > 0.05) active++;
        return {
          rendererMode,
          zeroCopy: rendererMode === 'webgl2',
          width: lastCssW,
          height: lastCssH,
          proximityFactor: M.round(currentProximity * 1000) / 1000,
          dispersionActive: currentProximity > 0.05 && lastDrawAccent !== 5,
          accentCode: lastDrawAccent >= 0 ? lastDrawAccent : 0,
          ambientIntensity: lastDrawAmbient >= 0 ? lastDrawAmbient : 1,
          reduceMotion,
          activeGlints: active,
          waking: wakeT >= 0,
          idle: isIdle(),
          drawCount,
          skippedCount,
        };
      },
      dispose() {
        if (resizeObserver) { try { resizeObserver.disconnect(); } catch {} resizeObserver = null; }
        if (typeof canvas.removeEventListener === 'function') {
          canvas.removeEventListener('webglcontextlost', onContextLost);
          canvas.removeEventListener('webglcontextrestored', onContextRestored);
        }
        if (glState) {
          const { gl, prog, buf } = glState;
          try {
            gl.deleteProgram(prog); gl.deleteBuffer(buf);
            const ext = gl.getExtension('WEBGL_lose_context');
            if (ext) ext.loseContext();
          } catch {}
          glState = null;
        }
        ctx2d = null;
      },
    };
  }

  return {
    PROXIMITY_RADIUS_PX,
    laneCountAt, laneOffsetAt,
    resolveCrystalAccentCode,
    computeProximityFactor,
    evaluateDeterministicGlints,
    mountCrystalPrismBar,
  };
});
