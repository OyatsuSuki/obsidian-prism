(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./vial-shader.js"), require("./vial-2d.js"));
  } else {
    root.__agVialCore = factory(root.__agVialShader, root.__agVial2d);
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function (S, R2D) {
  "use strict";
  const {
    WAVE_NODES, TUBE_X, TUBE_IN_R, LIP_Y, HEM_Y,
    MAX_FRAME_DT, SETTLE_MIN_AGE_SEC, RC_OUT, RC_IN,
    clampFillVal, createWaterVialPhysics, VERT_SRC, FRAG_SRC,
  } = S;
  const { drawScaleMarks, createFallback2DRenderer } = R2D;

  function compileProgram(gl, vSrc, fSrc) {
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh) || 'shader error';
        gl.deleteShader(sh);
        throw new Error(log);
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'link error');
    }
    return prog;
  }

  const VIAL_STATES = Object.freeze({
    INIT: 'INIT',
    WEBGL_ACTIVE: 'WEBGL_ACTIVE',
    WEBGL_SETTLED: 'WEBGL_SETTLED',
    CONTEXT_LOST: 'CONTEXT_LOST',
    FALLBACK_2D: 'FALLBACK_2D',
    DISPOSED: 'DISPOSED',
  });
  const VIAL_TRANSITIONS = Object.freeze({
    INIT: Object.freeze(['WEBGL_ACTIVE', 'FALLBACK_2D', 'DISPOSED']),
    WEBGL_ACTIVE: Object.freeze(['WEBGL_SETTLED', 'CONTEXT_LOST', 'FALLBACK_2D', 'DISPOSED']),
    WEBGL_SETTLED: Object.freeze(['WEBGL_ACTIVE', 'CONTEXT_LOST', 'FALLBACK_2D', 'DISPOSED']),
    CONTEXT_LOST: Object.freeze(['FALLBACK_2D', 'WEBGL_ACTIVE', 'DISPOSED']),
    FALLBACK_2D: Object.freeze(['WEBGL_ACTIVE', 'DISPOSED']),
    DISPOSED: Object.freeze([]),
  });

  /**
   * 挂载 1:1 物理反重力 512K 光学水试管渲染器到指定 <canvas>
   */
  function mountPhysicalWaterVial(canvas, options = {}) {
    const cssW = 96;
    const cssH = 220;
    const reduceMotion = Boolean(options.reduceMotion);
    let fsmState = VIAL_STATES.INIT, fsmPrev = VIAL_STATES.INIT, fsmReason = 'init', fsmUpdatedAt = 0;
    const transitionVial = (next, reason = '') => {
      if (fsmState === next) { fsmReason = reason || fsmReason; return true; }
      const allowed = VIAL_TRANSITIONS[fsmState];
      if (!allowed || !allowed.includes(next)) return false;
      fsmPrev = fsmState; fsmState = next; fsmReason = String(reason || ''); fsmUpdatedAt = Date.now();
      return true;
    };
    const isDisposed = () => fsmState === VIAL_STATES.DISPOSED;
    let ctx2d = null;
    let manualFill = clampFillVal(options.fill ?? 0.46);
    let useManualFill = false;
    let manualDark = options.isDark !== undefined ? Boolean(options.isDark) : true;
    let manualStreaming = options.streaming !== undefined ? Boolean(options.streaming) : false;

    const phys = createWaterVialPhysics({
      fill: manualFill,
      streaming: manualStreaming,
    });

    const userGetState = typeof options.getState === 'function' ? options.getState : null;
    const readExternalState = () =>
      userGetState
        ? userGetState()
        : {
            isDark: manualDark,
            camp: 'gemini',
            critical: manualFill >= 0.85,
            fill: manualFill,
            maxTokens: Number(options.maxTokens) > 0 ? Number(options.maxTokens) : 512000,
            hoveredSlice: -1,
            streaming: manualStreaming,
          };

    let lastExtFill = clampFillVal(readExternalState().fill ?? manualFill);
    const resolveEffectiveState = () => {
      const raw = readExternalState() || {};
      const extFill = clampFillVal(raw.fill ?? manualFill);
      if (Math.abs(extFill - lastExtFill) > 1e-6) {
        lastExtFill = extFill;
        useManualFill = false;
      }
      const effFill = useManualFill ? manualFill : extFill;
      const docEl = typeof document !== 'undefined' ? document.documentElement : null;
      const rawTone = raw.accentTone || docEl?.getAttribute?.('data-ag-cs-accent') || 'follow';
      const rawPal = raw.palette || docEl?.getAttribute?.('data-ag-cs-palette') || 'obsidian';
      const effTone =
        rawTone === 'iris' || rawTone === 'amber' || rawTone === 'mono' || rawTone === 'cobalt'
          ? rawTone
          : rawPal === 'warm'
            ? 'amber'
            : 'cobalt';
      return {
        isDark: raw.isDark !== undefined ? Boolean(raw.isDark) : manualDark,
        lightPreset: raw.lightPreset || 'crystal',
        accentTone: effTone,
        camp: raw.camp === 'claude' ? 'claude' : 'gemini',
        critical: raw.critical !== undefined ? Boolean(raw.critical) : effFill >= 0.85,
        fill: effFill,
        maxTokens: Number(raw.maxTokens) > 0 ? Number(raw.maxTokens) : 512000,
        hoveredSlice: typeof raw.hoveredSlice === 'number' ? raw.hoveredSlice : -1,
        streaming: raw.streaming !== undefined ? Boolean(raw.streaming) : manualStreaming,
        ratios: Array.isArray(raw.ratios) ? raw.ratios : [0.08, 0.27, 0.12],
      };
    };

    let glState = null, glContextLost = false, lastScaleSig = '';
    let scaleCanvas = null, scaleCtx = null;
    const glCanvas = canvas;
    let fbCanvas = null;
    let ptrToggle = null;
    const readVialPerf = () => {
      const rw = typeof globalThis !== 'undefined' && globalThis.__agPrismRippleWorker;
      if (rw && typeof rw.getPerfMode === 'function') return rw.getPerfMode();
      const h = typeof document !== 'undefined' && document.documentElement;
      const raw = (h && ((h.dataset && h.dataset.agCsPerfMode) || (h.getAttribute && h.getAttribute('data-ag-cs-perf-mode')))) || '';
      const v = String(raw).trim().toLowerCase();
      return v === 'performance' || v === 'quality' || v === 'balanced' ? v : 'balanced';
    };
    const glOpts = () => ({ alpha: true, antialias: readVialPerf() === 'quality', premultipliedAlpha: true, preserveDrawingBuffer: false });

    const makeTex = (gl, unit, filter) => {
      if (typeof gl.createTexture !== 'function') return null;
      const tex = gl.createTexture();
      gl.activeTexture?.((gl.TEXTURE0 || 0x84c0) + unit);
      gl.bindTexture?.(gl.TEXTURE_2D || 0x0de1, tex);
      gl.texParameteri?.(gl.TEXTURE_2D || 0x0de1, gl.TEXTURE_MIN_FILTER || 0x2801, filter);
      gl.texParameteri?.(gl.TEXTURE_2D || 0x0de1, gl.TEXTURE_MAG_FILTER || 0x2800, filter);
      gl.texParameteri?.(gl.TEXTURE_2D || 0x0de1, gl.TEXTURE_WRAP_S || 0x2802, gl.CLAMP_TO_EDGE || 0x812f);
      gl.texParameteri?.(gl.TEXTURE_2D || 0x0de1, gl.TEXTURE_WRAP_T || 0x2803, gl.CLAMP_TO_EDGE || 0x812f);
      return tex;
    };

    const buildGlState = (gl) => {
      const prog = compileProgram(gl, VERT_SRC, FRAG_SRC);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const locPos = gl.getAttribLocation(prog, 'a_pos');
      gl.enableVertexAttribArray(locPos);
      gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);
      gl.useProgram(prog);
      const waveTex = makeTex(gl, 0, gl.NEAREST || 0x2600);
      const scaleTex = makeTex(gl, 1, gl.LINEAR || 0x2601);
      if (waveTex && typeof gl.texImage2D === 'function') {
        gl.activeTexture?.(gl.TEXTURE0 || 0x84c0);
        gl.bindTexture?.(gl.TEXTURE_2D || 0x0de1, waveTex);
        gl.texImage2D(gl.TEXTURE_2D || 0x0de1, 0, gl.RGBA || 0x1908, WAVE_NODES, 1, 0, gl.RGBA || 0x1908, gl.UNSIGNED_BYTE || 0x1401, new Uint8Array(WAVE_NODES * 4));
      }
      if (scaleTex && typeof gl.texImage2D === 'function') {
        gl.activeTexture?.((gl.TEXTURE0 || 0x84c0) + 1);
        gl.bindTexture?.(gl.TEXTURE_2D || 0x0de1, scaleTex);
        gl.texImage2D(gl.TEXTURE_2D || 0x0de1, 0, gl.RGBA || 0x1908, 1, 1, 0, gl.RGBA || 0x1908, gl.UNSIGNED_BYTE || 0x1401, new Uint8Array(4));
      }
      const ul = (n) => gl.getUniformLocation(prog, n);
      const uWaveTex = ul('u_waveTex'), uScaleTex = ul('u_scaleTex');
      if (uWaveTex != null && typeof gl.uniform1i === 'function') gl.uniform1i(uWaveTex, 0);
      if (uScaleTex != null && typeof gl.uniform1i === 'function') gl.uniform1i(uScaleTex, 1);
      return {
        gl, prog, buf, waveTex, scaleTex,
        u: {
          res: ul('u_res'), time: ul('u_time'), dark: ul('u_dark'), fill: ul('u_fill'), tilt: ul('u_tilt'),
          tiltTrig: ul('u_tiltTrig'), tint: ul('u_tint'), camp: ul('u_camp'), accent: ul('u_accent'),
          critical: ul('u_critical'), pendant: ul('u_pendant'), wetL: ul('u_wetL'), wetR: ul('u_wetR'),
          hoverSlice: ul('u_hoverSlice'), drops: ul('u_drops[0]'), bubbles: ul('u_bubbles[0]'),
          bubShape: ul('u_bubShape[0]'), ratios: ul('u_ratios'),
        },
      };
    };

    const swapCanvasFor2D = () => {
      const docRef = canvas?.ownerDocument || (typeof document !== 'undefined' ? document : null), par = canvas?.parentNode;
      if (!docRef?.createElement || !par?.replaceChild) return null;
      try {
        const cv = docRef.createElement('canvas'), c2 = cv?.getContext?.('2d');
        if (!c2) return null;
        cv.width = canvas.width || 0; cv.height = canvas.height || 0;
        if (typeof canvas.className === 'string') cv.className = canvas.className;
        if (canvas.style && cv.style && typeof canvas.style.cssText === 'string') cv.style.cssText = canvas.style.cssText;
        ptrToggle?.(canvas, false); par.replaceChild(cv, canvas);
        fbCanvas = canvas = cv; cachedCanvasRect = null; cachedCanvasRectAt = 0; ptrToggle?.(canvas, true);
        return c2;
      } catch { return null; }
    };
    const restoreGlCanvas = () => {
      if (!fbCanvas || !glCanvas) return;
      try { ptrToggle?.(fbCanvas, false); fbCanvas.parentNode?.replaceChild?.(glCanvas, fbCanvas); fbCanvas.width = fbCanvas.height = 0; } catch {}
      fbCanvas = ctx2d = null; canvas = glCanvas; cachedCanvasRect = null; cachedCanvasRectAt = 0; ptrToggle?.(canvas, true);
    };
    const ensure2dFallback = () => {
      if (!ctx2d && canvas?.getContext) {
        try { ctx2d = canvas.getContext('2d'); } catch { ctx2d = null; }
        if (!ctx2d && glContextLost) ctx2d = swapCanvasFor2D();
      }
      return ctx2d;
    };

    const onGlLost = (ev) => {
      if (isDisposed()) return;
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      glContextLost = true; glState = null; dirtyRender = true; lastScaleSig = '';
      transitionVial(VIAL_STATES.CONTEXT_LOST, 'webglcontextlost');
      if (ensure2dFallback()) transitionVial(VIAL_STATES.FALLBACK_2D, 'contextlost-2d');
      if (typeof options.onWake === 'function') { try { options.onWake(); } catch {} }
    };

    const onGlRestored = () => {
      if (isDisposed() || !glCanvas) return;
      try {
        const gl = glCanvas.getContext('webgl2', glOpts());
        if (gl) {
          restoreGlCanvas();
          glState = buildGlState(gl); glContextLost = false; dirtyRender = true; lastScaleSig = '';
          transitionVial(VIAL_STATES.WEBGL_ACTIVE, 'webglcontextrestored');
          if (typeof options.onWake === 'function') { try { options.onWake(); } catch {} }
        }
      } catch { glState = null; }
    };

    if (canvas && typeof canvas.getContext === 'function') {
      try {
        const gl = canvas.getContext('webgl2', glOpts());
        if (gl) {
          glState = buildGlState(gl);
          transitionVial(VIAL_STATES.WEBGL_ACTIVE, 'webgl2-ready');
          if (typeof canvas.addEventListener === 'function') {
            canvas.addEventListener('webglcontextlost', onGlLost);
            canvas.addEventListener('webglcontextrestored', onGlRestored);
          }
          const docRef = canvas.ownerDocument || (typeof document !== 'undefined' ? document : null);
          if (docRef && typeof docRef.createElement === 'function') {
            scaleCanvas = docRef.createElement('canvas');
            scaleCtx = scaleCanvas && typeof scaleCanvas.getContext === 'function' ? scaleCanvas.getContext('2d') : null;
          }
        }
      } catch (err) {
        if (typeof console !== 'undefined') console.warn('[vial-core] WebGL2 不可用，降级 2D：', err && err.message);
        glState = null;
      }
      if (!glState) {
        ensure2dFallback();
        transitionVial(VIAL_STATES.FALLBACK_2D, 'webgl2-unavailable');
      }
    }

    const getRendererMode = () => (glState && !glContextLost && fsmState !== VIAL_STATES.DISPOSED ? 'webgl2' : '2d');
    let lastPointer = null;
    let elapsedTime = 0;
    let settleClock = 0;
    let dirtyRender = false;
    let renderedSig = '';

    const TINT_HORIZON = new Float32Array([0.192, 0.525, 1.0]);
    const TINT_ASTRAL = new Float32Array([0.325, 0.515, 0.98]);
    const TINT_CRITICAL = new Float32Array([0.96, 0.62, 0.07]);
    const dropArr = new Float32Array(16);
    const bubArr = new Float32Array(32);
    const bubShapeArr = new Float32Array(16);
    const waveTexBuf = new Uint8Array(WAVE_NODES * 4);
    const snapBuf = {};

    const buildVisualSig = (st) =>
      `${st.isDark ? 1 : 0}|${st.lightPreset}|${st.camp}|${st.critical ? 1 : 0}|${st.hoveredSlice}|${st.maxTokens}|${st.fill.toFixed(4)}|${st.accentTone}`;

    const notifyWake = () => {
      if (isDisposed()) return;
      dirtyRender = true;
      if (fsmState === VIAL_STATES.WEBGL_SETTLED) transitionVial(VIAL_STATES.WEBGL_ACTIVE, 'wake');
      if (typeof options.onWake === 'function') {
        try {
          options.onWake();
        } catch {}
      }
    };

    let cachedCanvasRect = null;
    let cachedCanvasRectAt = 0;
    const readCanvasRect = (force = false) => {
      const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      if (!force && cachedCanvasRect && now - cachedCanvasRectAt < 250) {
        return cachedCanvasRect;
      }
      cachedCanvasRect = canvas.getBoundingClientRect();
      cachedCanvasRectAt = now;
      return cachedCanvasRect;
    };

    const onPointerMove = (evt) => {
      const rect = readCanvasRect(false);
      if (!rect || !rect.width || !rect.height) return;
      const rx = evt.clientX - rect.left;
      const ry = evt.clientY - rect.top;
      if (lastPointer) {
        const vx = Math.max(-24, Math.min(24, evt.clientX - lastPointer.cx));
        const vy = Math.max(-24, Math.min(24, evt.clientY - lastPointer.cy));
        const normX = (rx - TUBE_X) / TUBE_IN_R;
        const normY = (ry - (LIP_Y + 8)) / (HEM_Y - LIP_Y + 6);
        phys.injectFingerPoke(normX, normY, vx, vy);
        notifyWake();
      }
      lastPointer = { x: rx, y: ry, cx: evt.clientX, cy: evt.clientY };
    };
    const onPointerDown = (evt) => {
      const rect = readCanvasRect(true);
      if (!rect || !rect.width || !rect.height) return;
      const rx = evt.clientX - rect.left;
      const ry = evt.clientY - rect.top;
      const normX = (rx - TUBE_X) / TUBE_IN_R;
      const normY = (ry - (LIP_Y + 8)) / (HEM_Y - LIP_Y + 6);
      phys.injectFingerPoke(normX, normY, (Math.random() - 0.5) * 8, -4);
      phys.injectSlosh(normX >= 0 ? 1.25 : -1.25);
      notifyWake();
    };
    const onPointerLeave = () => {
      lastPointer = null;
      cachedCanvasRect = null;
      cachedCanvasRectAt = 0;
    };

    ptrToggle = (el, on) => {
      const m = on ? 'addEventListener' : 'removeEventListener';
      if (!el || typeof el[m] !== 'function') return;
      el[m]('pointermove', onPointerMove);
      el[m]('pointerdown', onPointerDown);
      el[m]('pointerleave', onPointerLeave);
    };
    ptrToggle(canvas, true);

    const drawFallback2D = createFallback2DRenderer(phys, snapBuf);

    const stepInternal = (dtSec, isInitBoot) => {
      if (isDisposed() || (!glState && !ctx2d)) return;
      const dt = Math.max(0.001, Math.min(MAX_FRAME_DT, Number(dtSec || 0.016)));
      const st = resolveEffectiveState();
      phys.setStreaming(Boolean(st.streaming));
      if (reduceMotion) {
        phys.snapFillNow(st.fill);
      } else {
        phys.setTargetFill(st.fill);
        if (!isInitBoot) {
          elapsedTime += dt;
          settleClock += dt;
          phys.step(dt);
        }
      }

      const pm = readVialPerf();
      const maxDpr = pm === 'performance' ? 1 : pm === 'quality' ? 2 : 1.5;
      const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, maxDpr);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        lastScaleSig = '';
      }

      const snap = phys.readSnapshotInto(snapBuf);

      const glAlive =
        Boolean(glState && !glContextLost) &&
        (typeof glState.gl.isContextLost !== 'function' || !glState.gl.isContextLost());
      if (glState && !glAlive) {
        glContextLost = true;
        glState = null;
        lastScaleSig = '';
        transitionVial(VIAL_STATES.CONTEXT_LOST, 'gl-context-lost');
        if (ensure2dFallback()) transitionVial(VIAL_STATES.FALLBACK_2D, 'contextlost-2d');
      }

      if (glAlive && glState) {
        const { gl, prog, u, waveTex, scaleTex } = glState;
        gl.viewport(0, 0, targetW, targetH);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(prog);

        const tintVec = st.critical ? TINT_CRITICAL : st.camp === 'claude' ? TINT_ASTRAL : TINT_HORIZON;
        dropArr.fill(0);
        for (let i = 0; i < Math.min(4, phys.fallingDrops.length); i++) {
          const d = phys.fallingDrops[i];
          dropArr[i * 4] = d.x; dropArr[i * 4 + 1] = d.y; dropArr[i * 4 + 2] = d.r; dropArr[i * 4 + 3] = 1.0;
        }
        bubArr.fill(0);
        for (let i = 0; i < Math.min(8, phys.bubbles.length); i++) {
          const b = phys.bubbles[i];
          bubArr[i * 4] = b.x; bubArr[i * 4 + 1] = b.y; bubArr[i * 4 + 2] = b.r; bubArr[i * 4 + 3] = b.alpha;
          bubShapeArr[i * 2] = b.aspect || 1.0; bubShapeArr[i * 2 + 1] = 0;
        }
        for (let j = 0; j < WAVE_NODES; j++) {
          const norm = Math.max(0, Math.min(1, (phys.waveH[j] + 16) * (1 / 32)));
          const q = (norm * 65535 + 0.5) | 0;
          const o = j << 2;
          waveTexBuf[o] = (q >> 8) & 255;
          waveTexBuf[o + 1] = q & 255;
          waveTexBuf[o + 2] = 0;
          waveTexBuf[o + 3] = 255;
        }
        if (waveTex) {
          gl.activeTexture?.(gl.TEXTURE0 || 0x84c0);
          gl.bindTexture?.(gl.TEXTURE_2D || 0x0de1, waveTex);
          if (typeof gl.texSubImage2D === 'function') {
            gl.texSubImage2D(gl.TEXTURE_2D || 0x0de1, 0, 0, 0, WAVE_NODES, 1, gl.RGBA || 0x1908, gl.UNSIGNED_BYTE || 0x1401, waveTexBuf);
          } else if (typeof gl.texImage2D === 'function') {
            gl.texImage2D(gl.TEXTURE_2D || 0x0de1, 0, gl.RGBA || 0x1908, WAVE_NODES, 1, 0, gl.RGBA || 0x1908, gl.UNSIGNED_BYTE || 0x1401, waveTexBuf);
          }
        }
        const sSig = `${st.isDark ? 1 : 0}|${st.accentTone}|${st.critical ? 1 : 0}|${st.maxTokens}|${snap.fill >= 0.238 ? 1 : 0}${snap.fill >= 0.488 ? 1 : 0}${snap.fill >= 0.738 ? 1 : 0}|${targetW}x${targetH}`;
        if (sSig !== lastScaleSig && scaleTex && scaleCanvas && scaleCtx) {
          if (scaleCanvas.width !== targetW || scaleCanvas.height !== targetH) {
            scaleCanvas.width = targetW;
            scaleCanvas.height = targetH;
          }
          scaleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
          scaleCtx.clearRect(0, 0, cssW, cssH);
          drawScaleMarks(scaleCtx, st, snap.fill);
          gl.activeTexture?.((gl.TEXTURE0 || 0x84c0) + 1);
          gl.bindTexture?.(gl.TEXTURE_2D || 0x0de1, scaleTex);
          gl.pixelStorei?.(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL || 0x9241, true);
          gl.texImage2D?.(gl.TEXTURE_2D || 0x0de1, 0, gl.RGBA || 0x1908, gl.RGBA || 0x1908, gl.UNSIGNED_BYTE || 0x1401, scaleCanvas);
          gl.pixelStorei?.(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL || 0x9241, false);
          lastScaleSig = sSig;
        }

        gl.uniform2f(u.res, targetW, targetH);
        gl.uniform1f(u.time, elapsedTime);
        gl.uniform1f(u.dark, st.isDark ? 1.0 : 0.0);
        gl.uniform1f(u.fill, snap.fill);
        gl.uniform1f(u.tilt, snap.tiltAngle);
        if (u.tiltTrig != null) gl.uniform3f(u.tiltTrig, Math.cos(snap.tiltAngle), Math.sin(snap.tiltAngle), Math.tan(snap.tiltAngle));
        gl.uniform3fv(u.tint, tintVec);
        gl.uniform1f(u.camp, st.camp === 'claude' ? 1.0 : 0.0);
        const accentNum = st.accentTone === 'mono' ? 3.0 : st.accentTone === 'amber' ? 2.0 : st.accentTone === 'iris' ? 1.0 : 0.0;
        if (u.accent !== null && u.accent !== undefined) gl.uniform1f(u.accent, accentNum);
        gl.uniform1f(u.critical, st.critical ? 1.0 : 0.0);
        gl.uniform1f(u.pendant, snap.streaming ? snap.pendantSize : 0.0);
        const rt = st.ratios;
        gl.uniform3f(u.ratios, Number(rt[0]) || 0, Number(rt[1]) || 0, Number(rt[2]) || 0);
        gl.uniform1f(u.wetL, snap.wetLeft);
        gl.uniform1f(u.wetR, snap.wetRight);
        gl.uniform1f(u.hoverSlice, st.hoveredSlice);
        gl.uniform4fv(u.drops, dropArr);
        gl.uniform4fv(u.bubbles, bubArr);
        gl.uniform2fv(u.bubShape, bubShapeArr);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        lastScaleSig = '';
        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx2d.clearRect(0, 0, cssW, cssH);
        drawFallback2D(ctx2d, st);
        drawScaleMarks(ctx2d, st, snap.fill);
      }

      renderedSig = buildVisualSig(st);
      dirtyRender = false;
    };

    const step = (dtSec) => stepInternal(dtSec, false);

    const isSettled = () => {
      if (isDisposed()) return true;
      if (dirtyRender) return false;
      const st = resolveEffectiveState();
      if (buildVisualSig(st) !== renderedSig) return false;
      if (reduceMotion) {
        if (fsmState === VIAL_STATES.WEBGL_ACTIVE) transitionVial(VIAL_STATES.WEBGL_SETTLED, 'reduced-motion');
        return true;
      }
      if (st.streaming) return false;
      if (settleClock < SETTLE_MIN_AGE_SEC) return false;
      const snap = phys.readSnapshotInto(snapBuf);
      if (Math.abs(st.fill - snap.fill) >= 0.001) return false;
      const settled = phys.isSettled();
      if (settled && fsmState === VIAL_STATES.WEBGL_ACTIVE) transitionVial(VIAL_STATES.WEBGL_SETTLED, 'settled');
      return settled;
    };

    const getFsmState = () => ({ state: fsmState, prev: fsmPrev, reason: fsmReason, updatedAt: fsmUpdatedAt });

    stepInternal(0.016, true);

    return {
      step,
      isSettled,
      getFsmState,
      setLevel(nextFill) {
        if (isDisposed()) return;
        manualFill = clampFillVal(nextFill);
        useManualFill = true;
        phys.setTargetFill(manualFill);
        notifyWake();
      },
      agitate(strength = 1.6) {
        if (isDisposed()) return;
        phys.injectSlosh(strength);
        notifyWake();
      },
      impulse(strength = 1.6) {
        if (isDisposed()) return;
        phys.injectSlosh(strength);
        notifyWake();
      },
      tilt(angleOrImpulse = 0.18) {
        if (isDisposed()) return;
        phys.injectTilt(angleOrImpulse);
        notifyWake();
      },
      setTheme(isDark) {
        if (isDisposed()) return;
        manualDark = Boolean(isDark);
        notifyWake();
      },
      wake() {
        notifyWake();
      },
      spawnDroplet() {
        if (isDisposed()) return;
        phys.spawnDropletNow();
        notifyWake();
      },
      getDebugState() {
        return {
          rendererMode: getRendererMode(),
          fsmState,
          fsmReason,
          zeroCopy: Boolean(glState && !glContextLost && !isDisposed()),
          singleCanvas: true,
          settled: isSettled(),
          settleClock: Number(settleClock.toFixed(3)),
          ...phys.getSnapshot(),
        };
      },
      dispose() {
        if (isDisposed()) return;
        transitionVial(VIAL_STATES.DISPOSED, 'dispose');
        if (ptrToggle) {
          ptrToggle(canvas, false);
          if (glCanvas && glCanvas !== canvas) ptrToggle(glCanvas, false);
        }
        if (glCanvas && glCanvas.removeEventListener) {
          glCanvas.removeEventListener('webglcontextlost', onGlLost);
          glCanvas.removeEventListener('webglcontextrestored', onGlRestored);
        }
        if (fbCanvas) {
          try { fbCanvas.width = fbCanvas.height = 0; } catch {}
          fbCanvas = null;
        }
        if (glState) {
          const { gl, prog, buf, waveTex, scaleTex } = glState;
          try {
            if (waveTex) gl.deleteTexture?.(waveTex);
            if (scaleTex) gl.deleteTexture?.(scaleTex);
            gl.deleteProgram(prog);
            gl.deleteBuffer(buf);
            const ext = gl.getExtension('WEBGL_lose_context');
            if (ext) ext.loseContext();
          } catch {}
          glState = null;
        }
        if (scaleCanvas) {
          try { scaleCanvas.width = scaleCanvas.height = 0; } catch {}
          scaleCanvas = scaleCtx = null;
        }
        ctx2d = null;
      },
    };
  }

  return {
    WAVE_NODES,
    RC_OUT,
    RC_IN,
    SETTLE_MIN_AGE_SEC,
    VIAL_STATES,
    VIAL_TRANSITIONS,
    createWaterVialPhysics,
    mountPhysicalWaterVial,
  };
});
