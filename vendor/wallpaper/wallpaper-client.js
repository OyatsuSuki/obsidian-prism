// Obsidian Prism Channel 7 Wallpaper Client Runtime
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  const WALLPAPER_ROOT_ID = 'ag-prism-wallpaper-root';
  const WALLPAPER_STYLE_ID = 'ag-prism-wallpaper-css';
  const WALLPAPER_HTML_ATTR = 'data-ag-prism-wallpaper';
  const WALLPAPER_HOLE_ATTR = 'data-ag-prism-wallpaper-hole';
  const DEFAULT_RPC_TIMEOUT_MS = 10000;
  const PICK_RPC_TIMEOUT_MS = 125000;
  const NO_TR_ATTRS = [['translate', 'no'], ['data-no-translate', 'true'], ['data-ag-localization-skip', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1'], ['data-ag-no-i18n', '']];

  const wpFsmMod = (typeof module === 'object' && module.exports)
    ? require('./wallpaper-fsm.js')
    : (G.__agPrismWallpaperFsm || (typeof window !== 'undefined' ? window.__agPrismWallpaperFsm : null));
  const { WALLPAPER_STATES, WALLPAPER_TRANSITIONS, createWallpaperFsm, WALLPAPER_CSS } = wpFsmMod;

  const CSS_VARS = [
    '--ag-prism-wp-opacity',
    '--ag-prism-wp-blur',
    '--ag-prism-wp-filter',
    '--ag-prism-wp-blur-pad',
    '--ag-prism-wp-dim',
    '--ag-prism-wp-fit',
  ];

  const CONV_SCRIM_VAR = '--ag-prism-wp-conv-scrim';
  const normConvOverlay = (v, fb) => (v === null || v === '' ? null : v === undefined ? fb : clampNum(v, 0, 1, fb));

  function markNoTrOwned(el) {
    if (el && typeof el.setAttribute === 'function') {
      for (let i = 0; i < NO_TR_ATTRS.length; i++) el.setAttribute(NO_TR_ATTRS[i][0], NO_TR_ATTRS[i][1]);
      el.setAttribute('data-ag-owned', '1');
    }
    return el;
  }

  function clampNum(val, min, max, fallback) {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  }

  function decodeBase64ToBytes(b64, win) {
    const s = String(b64 || '').trim();
    if (!s) return new Uint8Array(0);
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(s, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    const atobFn = (win && typeof win.atob === 'function' && win.atob) || (typeof atob === 'function' ? atob : null);
    if (!atobFn) return new Uint8Array(0);
    const bin = atobFn(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) & 0xff;
    }
    return out;
  }

  function releaseVideoElement(v) {
    if (!v) return;
    try { v.pause?.(); } catch {}
    try { v.removeAttribute?.('src'); } catch {}
    try { v.src = ''; } catch {}
    try { v.load?.(); } catch {}
  }

  function createWallpaperBridge(win) {
    const pending = new Map();
    win.__agPrismWallpaperSeq ||= 0;
    let disposed = false;
    function resolve(id, resp) {
      const n = Number(id), entry = pending.get(n);
      if (!entry) return false;
      pending.delete(n);
      if (entry.timer) try { clearTimeout(entry.timer); } catch {}
      entry.resolve(resp && typeof resp === 'object' ? resp : { ok: false, error: 'invalid-response' });
      return true;
    }
    const isOnline = () => !disposed && typeof win.__agPrismWallpaperCall === 'function';
    function call(action, payload = {}) {
      if (disposed) return Promise.resolve({ ok: false, offline: true, code: 'bridge-disposed', error: 'Wallpaper bridge disposed' });
      const rawFn = typeof win.__agPrismWallpaperCall === 'function' ? win.__agPrismWallpaperCall : null;
      if (!rawFn) return Promise.resolve({ ok: false, offline: true, code: 'bridge-offline', error: 'Wallpaper daemon bridge offline' });
      const id = ++win.__agPrismWallpaperSeq, timeoutMs = action === 'pick-media' ? PICK_RPC_TIMEOUT_MS : DEFAULT_RPC_TIMEOUT_MS;
      return new Promise((res) => {
        const timer = setTimeout(() => { if (pending.delete(id)) res({ ok: false, timeout: true, code: 'rpc-timeout', error: 'Wallpaper request timed out' }); }, timeoutMs);
        pending.set(id, { resolve: res, timer });
        try {
          const ret = rawFn(JSON.stringify({ id, action, payload: payload || {} }));
          if (ret && typeof ret.then === 'function') ret.then((v) => resolve(id, v), (e) => resolve(id, { ok: false, code: 'rpc-error', error: String(e?.message || e) }));
        } catch (e) { resolve(id, { ok: false, code: 'rpc-error', error: String(e?.message || e) }); }
      });
    }
    function dispose() {
      disposed = true;
      for (const id of pending.keys()) resolve(id, { ok: false, offline: true, code: 'bridge-disposed' });
      if (win.__agPrismWallpaperBridge === bridge) delete win.__agPrismWallpaperBridge;
      if (win.__agPrismWallpaperResolve === resolve) delete win.__agPrismWallpaperResolve;
    }
    const bridge = {
      call, resolve, isOnline, dispose,
      getConfig: () => call('get-config', {}), saveConfig: (p) => call('save-config', p || {}),
      pickMedia: (o) => call('pick-media', o || {}), clearMedia: () => call('clear-media', {}),
      getMediaBlob: (o) => call('get-media-blob', o || {}), status: () => call('status', {}),
    };
    try { win.__agPrismWallpaperBridge = bridge; win.__agPrismWallpaperResolve = resolve; } catch {}
    return bridge;
  }

  function createWallpaperClient(opts = {}) {
    const win = opts.window || (typeof window !== 'undefined' ? window : G);
    const doc = opts.document || (win && win.document) || (typeof document !== 'undefined' ? document : null);
    if (!win || !doc) return null;

    const bridge = opts.bridge || createWallpaperBridge(win);
    const subscribers = new Set();

    let state = { version: 1, enabled: false, mediaPath: '', mediaType: '', mediaUrl: '', opacity: 0.28, blurPx: 4, dimOverlay: 0.45, convOverlay: null, fit: 'cover', pauseOnBlur: true, rev: 0, serverRunning: false, mediaError: '' };

    let rootEl = null, dimEl = null, mediaEl = null, mediaTag = '', activeSrc = '', activeObjectUrl = '';
    const syncFsmAttr = (st) => { if (rootEl && typeof rootEl.setAttribute === 'function') rootEl.setAttribute('data-fsm-state', st || fsm.getState()); };
    const fsm = createWallpaperFsm(syncFsmAttr);
    const isDisposed = fsm.isDisposed;
    const transitionWp = fsm.transition;
    const derivedRenderMode = () => fsm.renderMode(Boolean(activeObjectUrl));

    let winBlurred = false;
    try {
      if (typeof doc.hasFocus === 'function' && doc.hasFocus() === false) {
        winBlurred = true;
      }
    } catch {}
    let lastError = '', blobFallbackTriedRev = -1;
    let htmlObserver = null, bodyObserver = null, listenersBound = false, adoptedSheet = null;

    function notifySubscribers() {
      const snap = getState();
      for (const fn of subscribers) { try { fn(snap); } catch {} }
    }

    function revokeActiveObjectUrl() {
      if (!activeObjectUrl) return;
      const toRevoke = activeObjectUrl;
      activeObjectUrl = '';
      try {
        const urlApi = win.URL || (typeof URL !== 'undefined' ? URL : null);
        if (urlApi && typeof urlApi.revokeObjectURL === 'function') urlApi.revokeObjectURL(toRevoke);
      } catch {}
    }

    function ensureStyleTag() {
      if (isDisposed()) return null;
      const SheetCtor = win.CSSStyleSheet || (typeof CSSStyleSheet === 'function' ? CSSStyleSheet : null);
      if (SheetCtor && typeof SheetCtor.prototype?.replaceSync === 'function' && doc.adoptedStyleSheets && typeof doc.adoptedStyleSheets[Symbol.iterator] === 'function') {
        try {
          if (!adoptedSheet) { adoptedSheet = new SheetCtor(); adoptedSheet.replaceSync(WALLPAPER_CSS); }
          const cur = Array.from(doc.adoptedStyleSheets);
          if (!cur.includes(adoptedSheet)) doc.adoptedStyleSheets = cur.concat(adoptedSheet);
          doc.getElementById?.(WALLPAPER_STYLE_ID)?.remove?.();
          return adoptedSheet;
        } catch {}
      }
      if (!doc.head) return null;
      let st = doc.getElementById ? doc.getElementById(WALLPAPER_STYLE_ID) : null;
      if (!st) {
        st = doc.createElement('style');
        st.id = WALLPAPER_STYLE_ID;
        markNoTrOwned(st);
        st.textContent = WALLPAPER_CSS;
        doc.head.appendChild(st);
      } else if (st.textContent !== WALLPAPER_CSS) st.textContent = WALLPAPER_CSS;
      return st;
    }

    function isBrowserHoleActive() {
      const body = doc.body;
      if (!body || typeof body.getAttribute !== 'function') return false;
      return (
        body.getAttribute('data-has-browser-hole') === 'true' ||
        body.getAttribute('data-has-drawer-browser-hole') === 'true'
      );
    }

    function syncHoleAvoidance() {
      if (isDisposed()) return false;
      const hole = isBrowserHoleActive();
      const html = doc.documentElement;
      if (html) {
        if (hole) html.setAttribute(WALLPAPER_HOLE_ATTR, '1');
        else html.removeAttribute(WALLPAPER_HOLE_ATTR);
      }
      if (rootEl) {
        rootEl.hidden = hole;
        if (hole) {
          rootEl.setAttribute('data-hole-hidden', '1');
          if (rootEl.style) rootEl.style.display = 'none';
        } else {
          rootEl.removeAttribute('data-hole-hidden');
          if (rootEl.style) rootEl.style.display = '';
        }
      }
      return hole;
    }

    function shouldPauseVideo() {
      if (isDisposed() || !state.enabled || state.mediaType !== 'video') return true;
      if (isBrowserHoleActive()) return true;
      if (doc.hidden === true) return true;
      const html = doc.documentElement;
      if (html && typeof html.getAttribute === 'function') {
        if (html.getAttribute('data-ag-prism-mode') === 'chat') return true;
        if (html.getAttribute('data-ag-cs-motion') === 'off') return true;
        if (html.getAttribute('data-ag-pp-open') === '1') {
          const pm = String(html.dataset?.agCsPerfMode || html.getAttribute('data-ag-cs-perf-mode') || '').trim().toLowerCase();
          if (pm === 'performance' || pm === 'eco') return true;
        }
        if (state.pauseOnBlur !== false && html.getAttribute('data-ag-cs-win-blur') === '1') return true;
      }
      if (state.pauseOnBlur !== false && winBlurred) return true;
      return false;
    }

    function syncVideoPlayback() {
      if (isDisposed()) return;
      const curSt = fsm.getState();
      if (!mediaEl || mediaTag !== 'VIDEO') {
        if (curSt === WALLPAPER_STATES.PAUSED) transitionWp(activeObjectUrl ? WALLPAPER_STATES.BLOB_ACTIVE : WALLPAPER_STATES.HTTP_ACTIVE, 'non-video');
        return;
      }
      if (shouldPauseVideo()) {
        if (curSt !== WALLPAPER_STATES.ERROR && curSt !== WALLPAPER_STATES.IDLE) transitionWp(WALLPAPER_STATES.PAUSED, 'video-rule-pause');
        try {
          if (typeof mediaEl.pause === 'function') mediaEl.pause();
        } catch {}
        return;
      }
      if (curSt === WALLPAPER_STATES.PAUSED) transitionWp(activeObjectUrl ? WALLPAPER_STATES.BLOB_ACTIVE : WALLPAPER_STATES.HTTP_ACTIVE, 'video-rule-play');
      try {
        if (typeof mediaEl.play === 'function') {
          const p = mediaEl.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch {}
    }

    function applyCssVars() {
      if (!rootEl?.style?.setProperty) return;
      const b = clampNum(state.blurPx, 0, 24, 4);
      const vals = [
        String(clampNum(state.opacity, 0.05, 0.85, 0.28)),
        `${b}px`,
        b > 0 ? `blur(${b}px)` : 'none',
        `${b > 0 ? Math.min(48, Math.ceil(b * 2)) : 0}px`,
        String(clampNum(state.dimOverlay, 0, 0.85, 0.45)),
        state.fit === 'contain' ? 'contain' : 'cover',
      ];
      for (let i = 0; i < CSS_VARS.length; i++) {
        rootEl.style.setProperty(CSS_VARS[i], vals[i]);
        if (i === 4) dimEl?.style?.setProperty?.(CSS_VARS[i], vals[i]);
        else mediaEl?.style?.setProperty?.(CSS_VARS[i], vals[i]);
      }
      if (state.convOverlay !== null && Number.isFinite(Number(state.convOverlay))) {
        doc.body?.style?.setProperty?.(CONV_SCRIM_VAR, `${Math.round(clampNum(state.convOverlay, 0, 1, 0.52) * 100)}%`);
      } else {
        doc.body?.style?.removeProperty?.(CONV_SCRIM_VAR);
      }
    }

    function clearCssVars() {
      for (const t of [rootEl, mediaEl, dimEl, doc.documentElement]) {
        if (!t?.style?.removeProperty) continue;
        for (let i = 0; i < CSS_VARS.length; i++) t.style.removeProperty(CSS_VARS[i]);
      }
      doc.body?.style?.removeProperty?.(CONV_SCRIM_VAR);
      doc.documentElement?.style?.removeProperty?.(CONV_SCRIM_VAR);
    }

    function unmountMediaNode() {
      if (mediaEl) {
        if (mediaTag === 'VIDEO') releaseVideoElement(mediaEl);
        try { mediaEl.remove?.(); } catch {}
      }
      mediaEl = null; mediaTag = ''; activeSrc = ''; revokeActiveObjectUrl();
    }

    function unmountRootLayer() {
      unmountMediaNode();
      try { rootEl?.remove?.(); } catch {}
      rootEl = null; dimEl = null;
      const html = doc.documentElement;
      if (html) { html.removeAttribute(WALLPAPER_HTML_ATTR); html.removeAttribute(WALLPAPER_HOLE_ATTR); }
      clearCssVars();
    }

    function ensureRootLayer() {
      if (isDisposed() || !doc.body) return null;
      if (rootEl && rootEl.parentElement === doc.body) { syncFsmAttr(); return rootEl; }
      doc.getElementById?.(WALLPAPER_ROOT_ID)?.remove?.();
      const el = doc.createElement('div');
      el.id = WALLPAPER_ROOT_ID; markNoTrOwned(el);
      el.setAttribute('aria-hidden', 'true'); el.setAttribute('data-ag-prism-layer', 'wallpaper');
      const dim = doc.createElement('div');
      dim.className = 'ag-prism-wp-dim'; markNoTrOwned(dim); el.appendChild(dim);
      if (doc.body.firstChild && typeof doc.body.insertBefore === 'function') doc.body.insertBefore(el, doc.body.firstChild);
      else doc.body.appendChild(el);
      rootEl = el; dimEl = dim;
      syncFsmAttr();
      return rootEl;
    }

    async function tryImageBlobFallback(targetImg, targetRev, targetGen) {
      if (isDisposed() || fsm.getState() === WALLPAPER_STATES.FALLBACK_FETCHING || blobFallbackTriedRev === targetRev || !state.enabled || state.mediaType !== 'image' || targetGen !== fsm.getGen()) return;
      blobFallbackTriedRev = targetRev;
      transitionWp(WALLPAPER_STATES.FALLBACK_FETCHING, 'image-error-fallback');
      try {
        const res = await bridge.getMediaBlob({ rev: targetRev });
        if (isDisposed() || targetGen !== fsm.getGen() || !state.enabled || state.rev !== targetRev || targetImg !== mediaEl) return;
        if (!res || !res.ok || !res.base64 || !res.mimeType) { transitionWp(WALLPAPER_STATES.ERROR, 'blob-rpc-failed'); lastError = (res && (res.code || res.error)) || 'csp-blocked'; notifySubscribers(); return; }
        const bytes = decodeBase64ToBytes(res.base64, win);
        const BlobCtor = win.Blob || (typeof Blob !== 'undefined' ? Blob : null);
        const urlApi = win.URL || (typeof URL !== 'undefined' ? URL : null);
        if (!BlobCtor || !urlApi || typeof urlApi.createObjectURL !== 'function' || bytes.length === 0) { transitionWp(WALLPAPER_STATES.ERROR, 'blob-api-unavailable'); lastError = 'blob-api-unavailable'; notifySubscribers(); return; }
        const nextUrl = urlApi.createObjectURL(new BlobCtor([bytes], { type: res.mimeType }));
        revokeActiveObjectUrl();
        activeObjectUrl = activeSrc = nextUrl; lastError = '';
        transitionWp(WALLPAPER_STATES.BLOB_ACTIVE, 'blob-ready');
        targetImg.setAttribute('data-render-mode', 'blob-fallback'); targetImg.src = nextUrl;
        notifySubscribers();
      } catch {
        if (!isDisposed() && targetGen === fsm.getGen()) { transitionWp(WALLPAPER_STATES.ERROR, 'blob-exception'); lastError = 'csp-fallback-failed'; notifySubscribers(); }
      }
    }

    function renderMedia() {
      if (isDisposed()) return;
      ensureStyleTag();
      const hasActiveMedia = Boolean(state.enabled && (state.mediaUrl || activeObjectUrl) && (state.mediaType === 'image' || state.mediaType === 'video'));
      if (!hasActiveMedia) {
        fsm.nextGen();
        unmountRootLayer(); transitionWp(WALLPAPER_STATES.IDLE, state.enabled ? 'no-media' : 'disabled');
        if (!state.enabled) lastError = ''; else if (state.mediaError) lastError = state.mediaError;
        notifySubscribers(); return;
      }
      const layer = ensureRootLayer();
      if (!layer) return;
      doc.documentElement?.setAttribute?.(WALLPAPER_HTML_ATTR, 'on');
      const wantTag = state.mediaType === 'video' ? 'VIDEO' : 'IMG', targetUrl = state.mediaUrl || '';
      const isBlobMode = fsm.getState() === WALLPAPER_STATES.BLOB_ACTIVE;
      const needRebuild = !mediaEl || mediaTag !== wantTag || (!isBlobMode && activeSrc !== targetUrl) || (isBlobMode && state.rev !== blobFallbackTriedRev && targetUrl && targetUrl !== activeSrc);
      if (needRebuild) {
        const myGen = fsm.nextGen();
        unmountMediaNode();
        if (state.rev !== blobFallbackTriedRev) blobFallbackTriedRev = -1;
        const el = doc.createElement(wantTag.toLowerCase());
        el.className = 'ag-prism-wp-media'; markNoTrOwned(el);
        el.setAttribute('aria-hidden', 'true'); el.setAttribute('draggable', 'false');
        if (wantTag === 'VIDEO') {
          el.muted = el.loop = el.playsInline = true;
          for (const [k, v] of [['muted', ''], ['loop', ''], ['playsinline', ''], ['preload', 'metadata'], ['tabindex', '-1']]) el.setAttribute(k, v);
          el.addEventListener('error', () => { if (!isDisposed() && myGen === fsm.getGen() && el === mediaEl) { transitionWp(WALLPAPER_STATES.ERROR, 'video-error'); lastError = 'video-stream-blocked'; notifySubscribers(); } });
          el.src = targetUrl;
        } else {
          el.setAttribute('alt', ''); el.setAttribute('decoding', 'async');
          const curRev = state.rev;
          el.addEventListener('error', () => {
            if (isDisposed() || myGen !== fsm.getGen() || el !== mediaEl) return;
            if (activeObjectUrl && el.src === activeObjectUrl) { transitionWp(WALLPAPER_STATES.ERROR, 'blob-decode-error'); lastError = 'image-decode-failed'; notifySubscribers(); return; }
            void tryImageBlobFallback(el, curRev, myGen);
          });
          el.src = targetUrl;
        }
        if (dimEl && typeof layer.insertBefore === 'function') layer.insertBefore(el, dimEl); else layer.appendChild(el);
        mediaEl = el; mediaTag = wantTag; activeSrc = targetUrl; lastError = '';
        transitionWp(WALLPAPER_STATES.HTTP_ACTIVE, 'mount-http');
      }
      applyCssVars(); syncHoleAvoidance(); syncVideoPlayback(); notifySubscribers();
    }

    const onVisibilityChange = () => { if (!isDisposed()) syncVideoPlayback(); };
    const onWindowBlur = () => { if (!isDisposed()) { winBlurred = true; syncVideoPlayback(); } };
    const onWindowFocus = () => { if (!isDisposed()) { winBlurred = false; syncVideoPlayback(); } };
    const onDocPointerDown = () => { if (!isDisposed() && winBlurred) { winBlurred = false; syncVideoPlayback(); } };

    function bindObserversAndListeners() {
      if (isDisposed() || listenersBound) return;
      listenersBound = true;
      try { doc.addEventListener?.('visibilitychange', onVisibilityChange); doc.addEventListener?.('pointerdown', onDocPointerDown, { passive: true }); } catch {}
      try { win.addEventListener?.('blur', onWindowBlur); win.addEventListener?.('focus', onWindowFocus); } catch {}
      const MO = win.MutationObserver || (typeof MutationObserver === 'function' ? MutationObserver : null);
      if (typeof MO === 'function') {
        if (doc.documentElement) {
          htmlObserver = new MO((records) => {
            if (isDisposed()) return;
            for (let i = 0; i < records.length; i++) {
              if (records[i]?.attributeName === 'data-ag-cs-win-blur') winBlurred = doc.documentElement.getAttribute('data-ag-cs-win-blur') === '1';
            }
            syncVideoPlayback();
          });
          try { htmlObserver.observe(doc.documentElement, { attributes: true, attributeFilter: ['data-ag-cs-win-blur', 'data-ag-prism-mode', 'data-ag-cs-motion', 'data-ag-cs-theme', 'data-ag-pp-open', 'data-ag-cs-perf-mode'] }); } catch {}
        }
        if (doc.body) {
          bodyObserver = new MO(() => { if (!isDisposed()) { syncHoleAvoidance(); syncVideoPlayback(); } });
          try { bodyObserver.observe(doc.body, { attributes: true, attributeFilter: ['data-has-browser-hole', 'data-has-drawer-browser-hole'] }); } catch {}
        }
      }
    }

    function applyConfig(nextCfg) {
      if (isDisposed() || !nextCfg || typeof nextCfg !== 'object') return getState();
      if (bridge.isOnline() && lastError === 'bridge-offline') {
        lastError = '';
      }
      const prevRev = state.rev;
      const prevUrl = state.mediaUrl;
      state = {
        ...state,
        ...nextCfg,
        version: 1,
        enabled: Boolean(nextCfg.enabled),
        mediaPath: typeof nextCfg.mediaPath === 'string' ? nextCfg.mediaPath : state.mediaPath,
        mediaType:
          nextCfg.mediaType === 'image' || nextCfg.mediaType === 'video' || nextCfg.mediaType === ''
            ? nextCfg.mediaType
            : state.mediaType,
        mediaUrl: typeof nextCfg.mediaUrl === 'string' ? nextCfg.mediaUrl : state.mediaUrl,
        opacity: clampNum(nextCfg.opacity, 0.05, 0.85, state.opacity),
        blurPx: clampNum(nextCfg.blurPx, 0, 24, state.blurPx),
        dimOverlay: clampNum(nextCfg.dimOverlay, 0, 0.85, state.dimOverlay),
        convOverlay: normConvOverlay(nextCfg.convOverlay, state.convOverlay),
        fit: nextCfg.fit === 'contain' ? 'contain' : 'cover',
        pauseOnBlur: nextCfg.pauseOnBlur === undefined ? state.pauseOnBlur : Boolean(nextCfg.pauseOnBlur),
        rev: Number.isFinite(Number(nextCfg.rev)) ? Number(nextCfg.rev) : state.rev,
        serverRunning: Boolean(nextCfg.serverRunning),
        mediaError: typeof nextCfg.mediaError === 'string' ? nextCfg.mediaError : '',
      };
      if (state.rev !== prevRev || state.mediaUrl !== prevUrl) {
        blobFallbackTriedRev = -1;
        const stNow = fsm.getState();
        if (stNow === WALLPAPER_STATES.BLOB_ACTIVE || stNow === WALLPAPER_STATES.FALLBACK_FETCHING) {
          revokeActiveObjectUrl();
          transitionWp(WALLPAPER_STATES.IDLE, 'rev-changed');
        }
      }
      renderMedia();
      return getState();
    }

    function previewVisualVars(patch = {}) {
      if (isDisposed() || !patch || typeof patch !== 'object') return;
      if (patch.opacity !== undefined) state.opacity = clampNum(patch.opacity, 0.05, 0.85, state.opacity);
      if (patch.blurPx !== undefined) state.blurPx = clampNum(patch.blurPx, 0, 24, state.blurPx);
      if (patch.dimOverlay !== undefined) state.dimOverlay = clampNum(patch.dimOverlay, 0, 0.85, state.dimOverlay);
      if ('convOverlay' in patch) state.convOverlay = normConvOverlay(patch.convOverlay, state.convOverlay);
      if (patch.fit === 'cover' || patch.fit === 'contain') state.fit = patch.fit;
      if (state.enabled) applyCssVars();
    }

    async function refresh() {
      if (isDisposed()) return { ok: false, destroyed: true };
      const res = await bridge.getConfig();
      if (isDisposed()) return { ok: false, destroyed: true };
      if (res && res.ok) {
        if (lastError === 'bridge-offline') lastError = '';
        if (res.config) {
          applyConfig(res.config);
        } else {
          notifySubscribers();
        }
      } else if (res && res.offline) {
        lastError = 'bridge-offline';
        notifySubscribers();
      }
      return res;
    }

    function sync(bootCfg) {
      if (isDisposed()) return;
      ensureStyleTag();
      bindObserversAndListeners();
      if (bootCfg && typeof bootCfg === 'object' && Object.prototype.hasOwnProperty.call(bootCfg, 'mediaPath')) {
        applyConfig(bootCfg);
      } else {
        syncHoleAvoidance();
        syncVideoPlayback();
      }
      if (bridge.isOnline()) {
        void refresh();
      }
    }

    function getFsmState() {
      return fsm.snapshot();
    }

    function getState() {
      const f = fsm.snapshot();
      return {
        ...state,
        renderMode: derivedRenderMode(),
        fsmState: f.state,
        fsmReason: f.reason,
        lastError,
        holeHidden: isBrowserHoleActive(),
        videoPaused: f.state === WALLPAPER_STATES.PAUSED,
        hasObjectUrl: Boolean(activeObjectUrl),
        bridgeOnline: bridge.isOnline(),
      };
    }

    function getDebugState() {
      const f = fsm.snapshot();
      return {
        destroyed: isDisposed(),
        fsmState: f.state,
        fsmPrev: f.prev,
        fsmReason: f.reason,
        mediaGen: f.mediaGen,
        renderMode: derivedRenderMode(),
        lastError,
        mediaTag,
        hasRoot: Boolean(rootEl && rootEl.parentElement),
        hasStyle: Boolean(adoptedSheet || (doc.getElementById && doc.getElementById(WALLPAPER_STYLE_ID))),
        holeHidden: isBrowserHoleActive(),
        videoPaused: f.state === WALLPAPER_STATES.PAUSED,
        hasObjectUrl: Boolean(activeObjectUrl),
        activeObjectUrl,
        listenersBound,
      };
    }

    function subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    }

    function destroy() {
      if (isDisposed()) return;
      fsm.nextGen();
      transitionWp(WALLPAPER_STATES.DISPOSED, 'destroy');
      subscribers.clear();
      try { htmlObserver?.disconnect?.(); } catch {}
      htmlObserver = null;
      try { bodyObserver?.disconnect?.(); } catch {}
      bodyObserver = null;
      if (listenersBound) {
        listenersBound = false;
        try { doc.removeEventListener?.('visibilitychange', onVisibilityChange); doc.removeEventListener?.('pointerdown', onDocPointerDown); } catch {}
        try { win.removeEventListener?.('blur', onWindowBlur); win.removeEventListener?.('focus', onWindowFocus); } catch {}
      }
      unmountRootLayer();
      try {
        const orphanRoot = doc.getElementById ? doc.getElementById(WALLPAPER_ROOT_ID) : null;
        if (orphanRoot) {
          const orphanVids = orphanRoot.querySelectorAll ? orphanRoot.querySelectorAll('video') : [];
          for (let i = 0; i < orphanVids.length; i++) releaseVideoElement(orphanVids[i]);
          orphanRoot.remove?.();
        }
      } catch {}
      if (adoptedSheet && doc.adoptedStyleSheets && typeof doc.adoptedStyleSheets[Symbol.iterator] === 'function') {
        try { doc.adoptedStyleSheets = Array.from(doc.adoptedStyleSheets).filter((s) => s !== adoptedSheet); } catch {}
      }
      adoptedSheet = null;
      try { doc.getElementById?.(WALLPAPER_STYLE_ID)?.remove?.(); } catch {}
      bridge.dispose();
    }

    ensureStyleTag();
    bindObserversAndListeners();

    return {
      sync,
      refresh,
      applyConfig,
      previewVisualVars,
      syncHoleAvoidance,
      syncVideoPlayback,
      shouldPauseVideo,
      getState,
      getFsmState,
      getDebugState,
      subscribe,
      bridge,
      destroy,
    };
  }

  const exported = {
    WALLPAPER_ROOT_ID,
    WALLPAPER_STYLE_ID,
    WALLPAPER_HTML_ATTR,
    WALLPAPER_CSS,
    WALLPAPER_STATES,
    WALLPAPER_TRANSITIONS,
    createWallpaperBridge,
    createWallpaperClient,
    releaseVideoElement,
  };

  G.__agPrismWallpaperFactory = createWallpaperClient;
  if (typeof window !== 'undefined') {
    window.__agPrismWallpaperFactory = createWallpaperClient;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
