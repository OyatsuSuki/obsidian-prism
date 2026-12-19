// Obsidian Prism Channel 7 Companion: Wallpaper Explicit FSM & Style Sheet
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  const WALLPAPER_STATES = Object.freeze({
    IDLE: 'IDLE',
    HTTP_ACTIVE: 'HTTP_ACTIVE',
    FALLBACK_FETCHING: 'FALLBACK_FETCHING',
    BLOB_ACTIVE: 'BLOB_ACTIVE',
    PAUSED: 'PAUSED',
    ERROR: 'ERROR',
    DISPOSED: 'DISPOSED',
  });

  const WALLPAPER_TRANSITIONS = Object.freeze({
    IDLE: Object.freeze(['HTTP_ACTIVE', 'PAUSED', 'ERROR', 'DISPOSED']),
    HTTP_ACTIVE: Object.freeze(['IDLE', 'HTTP_ACTIVE', 'FALLBACK_FETCHING', 'PAUSED', 'ERROR', 'DISPOSED']),
    FALLBACK_FETCHING: Object.freeze(['IDLE', 'HTTP_ACTIVE', 'BLOB_ACTIVE', 'ERROR', 'DISPOSED']),
    BLOB_ACTIVE: Object.freeze(['IDLE', 'HTTP_ACTIVE', 'PAUSED', 'ERROR', 'DISPOSED']),
    PAUSED: Object.freeze(['IDLE', 'HTTP_ACTIVE', 'BLOB_ACTIVE', 'ERROR', 'DISPOSED']),
    ERROR: Object.freeze(['IDLE', 'HTTP_ACTIVE', 'FALLBACK_FETCHING', 'DISPOSED']),
    DISPOSED: Object.freeze([]),
  });

  const FSM_TO_RENDER_MODE = Object.freeze({
    IDLE: 'idle',
    HTTP_ACTIVE: 'http',
    FALLBACK_FETCHING: 'http',
    BLOB_ACTIVE: 'blob-fallback',
    PAUSED: 'http',
    ERROR: 'error',
    DISPOSED: 'idle',
  });

  function createWallpaperFsm(onChange) {
    let state = WALLPAPER_STATES.IDLE;
    let prev = WALLPAPER_STATES.IDLE;
    let reason = 'init';
    let updatedAt = 0;
    let mediaGen = 0;
    const transition = (next, nextReason = '') => {
      if (state === next) {
        if (nextReason) reason = String(nextReason);
        onChange?.(state);
        return true;
      }
      const allowed = WALLPAPER_TRANSITIONS[state];
      if (!allowed || !allowed.includes(next)) return false;
      prev = state;
      state = next;
      reason = String(nextReason || '');
      updatedAt = Date.now();
      onChange?.(state);
      return true;
    };
    return {
      transition,
      nextGen: () => ++mediaGen,
      getGen: () => mediaGen,
      getState: () => state,
      isDisposed: () => state === WALLPAPER_STATES.DISPOSED,
      renderMode: (hasObjectUrl) => (hasObjectUrl && state === WALLPAPER_STATES.PAUSED ? 'blob-fallback' : FSM_TO_RENDER_MODE[state] || 'idle'),
      snapshot: () => ({ state, prev, reason, updatedAt, mediaGen }),
    };
  }

  const WALLPAPER_CSS = [
    '@property --ag-prism-wp-opacity{syntax:"<number>";inherits:false;initial-value:0.28}',
    '@property --ag-prism-wp-blur{syntax:"<length>";inherits:false;initial-value:4px}',
    '@property --ag-prism-wp-filter{syntax:"*";inherits:false;initial-value:blur(4px)}',
    '@property --ag-prism-wp-blur-pad{syntax:"<length>";inherits:false;initial-value:0px}',
    '@property --ag-prism-wp-dim{syntax:"<number>";inherits:false;initial-value:0.45}',
    '@property --ag-prism-wp-fit{syntax:"cover | contain";inherits:false;initial-value:cover}',
    '#ag-prism-wallpaper-root{position:fixed;inset:0;z-index:-1;background:var(--body-background,var(--background,#0B0B0E));pointer-events:none;overflow:hidden;contain:strict;opacity:0;visibility:hidden;transition:opacity 180ms ease;}',
    'html[data-ag-prism-wallpaper="on"] #ag-prism-wallpaper-root{opacity:1;visibility:visible;}',
    'html[data-ag-prism-wallpaper="on"][data-ag-cs-motion="off"] #ag-prism-wallpaper-root{transition:none !important;}',
    '#ag-prism-wallpaper-root .ag-prism-wp-media{position:absolute;inset:calc(-1 * var(--ag-prism-wp-blur-pad,0px));width:calc(100% + 2 * var(--ag-prism-wp-blur-pad,0px));height:calc(100% + 2 * var(--ag-prism-wp-blur-pad,0px));object-fit:var(--ag-prism-wp-fit,cover);object-position:center;opacity:var(--ag-prism-wp-opacity,0.28);filter:var(--ag-prism-wp-filter,blur(4px));transform:translateZ(0);pointer-events:none;user-select:none;display:block;}',
    '#ag-prism-wallpaper-root .ag-prism-wp-dim{position:absolute;inset:0;pointer-events:none;background:rgba(8,10,14,var(--ag-prism-wp-dim,0.45));}',
    'html[data-ag-cs-theme="light"] #ag-prism-wallpaper-root .ag-prism-wp-dim,html>body:is(.theme-light,.light-theme,.light) #ag-prism-wallpaper-root .ag-prism-wp-dim{background:rgba(246,248,252,var(--ag-prism-wp-dim,0.45));}',
    'html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"])>body:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]){background:transparent !important;background-color:transparent !important;}',
    'html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"]) :is(.agy-shell,.agy-inset-shell,.agy-sheet,[data-ag-cs-home-sheet="1"],[data-main-content-body]):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]){background:transparent !important;background-color:transparent !important;}',
    'html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"]) .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"])>div.flex-1.min-h-0.flex.flex-col,html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"]) .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"])>div.flex-1.min-h-0.flex.flex-col>div.flex-1.min-w-0.h-full{background:transparent !important;background-color:transparent !important;}',
    'html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"]) :is(aside,[data-testid="sidebar-split"]>div:first-child,.agy-shell .bg-sidebar):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]){background:color-mix(in srgb,var(--sidebar,var(--ag-cs-sidebar,var(--background,#0B0B0E))) 68%,transparent) !important;background-color:color-mix(in srgb,var(--sidebar,var(--ag-cs-sidebar,var(--background,#0B0B0E))) 68%,transparent) !important;}',
    'html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"]) [data-ag-cs-conv-seat="1"]:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]){background-color:color-mix(in srgb,var(--background,#0B0B0E) var(--ag-prism-wp-conv-scrim,52%),transparent) !important;}',
    'html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"]) [data-testid="conversation-view"]::before{display:none !important;background:none !important;}',
    'html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"]) :is([data-plugin-theme-wallpaper],[data-testid="plugin-theme-home-wallpaper"],[data-testid="plugin-theme-chat-wallpaper"],[data-testid="plugin-theme-chat-column-wallpaper"]){display:none !important;visibility:hidden !important;opacity:0 !important;pointer-events:none !important;}',
    'html[data-ag-prism-wallpaper="on"][data-ag-cs-theme="light"]:not([data-ag-prism-wallpaper-hole="1"]) :is(.agy-shell,.agy-inset-shell,.agy-sheet,[data-ag-cs-home-sheet="1"],[data-main-content-body]):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]),html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"])>body:is(.theme-light,.light-theme,.light) :is(.agy-shell,.agy-inset-shell,.agy-sheet,[data-ag-cs-home-sheet="1"],[data-main-content-body]):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]){background:transparent !important;background-color:transparent !important;}',
    'html[data-ag-prism-wallpaper="on"][data-ag-cs-theme="light"]:not([data-ag-prism-wallpaper-hole="1"]) .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"])>div.flex-1.min-h-0.flex.flex-col,html[data-ag-prism-wallpaper="on"][data-ag-cs-theme="light"]:not([data-ag-prism-wallpaper-hole="1"]) .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"])>div.flex-1.min-h-0.flex.flex-col>div.flex-1.min-w-0.h-full,html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"])>body:is(.theme-light,.light-theme,.light) .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"])>div.flex-1.min-h-0.flex.flex-col,html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"])>body:is(.theme-light,.light-theme,.light) .agy-sheet:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"])>div.flex-1.min-h-0.flex.flex-col>div.flex-1.min-w-0.h-full{background:transparent !important;background-color:transparent !important;}',
    'html[data-ag-prism-wallpaper="on"][data-ag-cs-theme="light"]:not([data-ag-prism-wallpaper-hole="1"]) :is(aside,[data-testid="sidebar-split"]>div:first-child,.agy-shell .bg-sidebar):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]),html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"])>body:is(.theme-light,.light-theme,.light) :is(aside,[data-testid="sidebar-split"]>div:first-child,.agy-shell .bg-sidebar):not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]){background:color-mix(in srgb,var(--sidebar,var(--ag-cs-sidebar,var(--background,#F4F7FB))) 74%,transparent) !important;background-color:color-mix(in srgb,var(--sidebar,var(--ag-cs-sidebar,var(--background,#F4F7FB))) 74%,transparent) !important;}',
    'html[data-ag-prism-wallpaper="on"][data-ag-cs-theme="light"]:not([data-ag-prism-wallpaper-hole="1"]) [data-ag-cs-conv-seat="1"]:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]),html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"])>body:is(.theme-light,.light-theme,.light) [data-ag-cs-conv-seat="1"]:not([data-has-browser-hole="true"]):not([data-has-drawer-browser-hole="true"]){background-color:color-mix(in srgb,var(--background,#F4F7FB) var(--ag-prism-wp-conv-scrim,66%),transparent) !important;}',
    'body[data-has-browser-hole="true"] #ag-prism-wallpaper-root,body[data-has-drawer-browser-hole="true"] #ag-prism-wallpaper-root,html[data-ag-prism-wallpaper-hole="1"] #ag-prism-wallpaper-root{display:none !important;visibility:hidden !important;opacity:0 !important;}',
    '[data-testid="prism-wallpaper-slot"]{margin-top:10px;}',
    '.ag-prism-wp-card{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:var(--ag-cs-r-md,10px);border:1px solid var(--ag-cs-border-1,rgba(128,128,128,0.22));background:var(--ag-cs-tonal-2,rgba(20,22,28,0.72));}',
    'html[data-ag-cs-theme="light"] .ag-prism-wp-card,html>body:is(.theme-light,.light-theme,.light) .ag-prism-wp-card{background:var(--ag-cs-tonal-2,rgba(255,255,255,0.88));border-color:var(--ag-cs-border-1,rgba(15,23,42,0.10));}',
    '.ag-prism-wp-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}',
    '.ag-prism-wp-meta{display:flex;flex-direction:column;gap:2px;flex:1 1 200px;min-width:0;}',
    '.ag-prism-wp-title{font-size:13px;font-weight:600;color:var(--foreground);line-height:1.35;}',
    '.ag-prism-wp-desc{font-size:11.5px;color:var(--muted-foreground);line-height:1.45;}',
    '.ag-prism-wp-path-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;width:100%;}',
    '.ag-prism-wp-path-input{flex:1 1 200px;min-width:0;height:30px;padding:0 9px;border-radius:var(--ag-cs-r-sm,6px);border:1px solid var(--ag-cs-border-1,rgba(128,128,128,0.28));background:var(--ag-cs-tonal-1,rgba(10,11,15,0.45));color:var(--foreground);font-size:12px;outline:none;}',
    'html[data-ag-cs-theme="light"] .ag-prism-wp-path-input,html>body:is(.theme-light,.light-theme,.light) .ag-prism-wp-path-input{background:rgba(241,245,249,0.75);}',
    '.ag-prism-wp-path-input:focus{border-color:var(--primary,#669DF6);}',
    '.ag-prism-wp-sliders{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px 18px;padding-top:2px;width:100%;}',
    '.ag-prism-wp-slider-item{display:flex;flex-direction:column;gap:5px;min-width:0;}',
    '.ag-prism-wp-slider-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--muted-foreground);}',
    '.ag-prism-wp-slider-val{font-family:var(--ag-cs-mono-stack,ui-monospace,monospace);font-size:11px;font-variant-numeric:tabular-nums;color:var(--foreground);font-weight:500;padding:1px 6px;border-radius:5px;background:var(--ag-cs-pill-bg,rgba(128,128,128,0.10));border:1px solid var(--ag-cs-border-1,rgba(128,128,128,0.18));}',
    '.ag-prism-wp-range{width:100%;margin:0;accent-color:var(--primary,#669DF6);cursor:pointer;height:18px;}',
    '.ag-prism-wp-status{font-size:11.5px;line-height:1.45;padding:6px 9px;border-radius:var(--ag-cs-r-sm,6px);border:1px solid var(--ag-cs-border-1,rgba(128,128,128,0.20));background:var(--ag-cs-pill-bg,rgba(128,128,128,0.06));color:var(--muted-foreground);}',
    '.ag-prism-wp-status[data-tone="ok"]{color:var(--foreground);border-color:rgba(74,222,128,0.32);}',
    '.ag-prism-wp-status[data-tone="warn"]{color:#D97706;border-color:rgba(217,119,6,0.35);}',
    '.ag-prism-wp-status[data-tone="error"]{color:#EF4444;border-color:rgba(239,68,68,0.38);}',
  ].join('\n');

  const api = { WALLPAPER_STATES, WALLPAPER_TRANSITIONS, FSM_TO_RENDER_MODE, createWallpaperFsm, WALLPAPER_CSS };
  G.__agPrismWallpaperFsm = api;
  if (typeof window !== 'undefined') window.__agPrismWallpaperFsm = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
