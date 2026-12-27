// Ch15 permission preset icons semantic tinting
(function (G) {
  'use strict';
  if (!G) return;
  const STYLE_ID = 'ag-prism-perm-icons-css', ATTR_PRESET = 'data-ag-perm-preset', frz = Object.freeze;
  const pair = (dark, light) => frz({ dark, light });
  /* @host-compat host-selectors.cjs#HOST_INTERACTION_SELECTORS */
  const S_TRIG = '[data-testid="permissions-selector-trigger"]', S_MENU = '[data-testid="permissions-menu"]';
  const S_OPT = '[data-testid^="permissions-preset-option-"]', S_GLOB = '[data-testid="permissions-use-global-settings"]';
  const OPT_PFX = S_OPT.slice(15, -2), GLOB_TID = S_GLOB.slice(14, -2);
  const PERM_PRESET_PALETTE = frz({ request_review: pair('#34D399', '#059669'), default: pair('#60A5FA', '#2563EB'), auto: pair('#FBBF24', '#D97706'), turbo: pair('#F87171', '#DC2626') });
  function buildPermIconsCss() {
    const H = 'html[data-ag-cs-style]', HL = `${H}[data-ag-cs-theme="light"]`, F = `${H} .agy-composer-footer ${S_TRIG}`, T = `${F}[${ATTR_PRESET}]`;
    const TH = `${T}:not(:disabled,[aria-disabled="true"],[data-disabled=""],[data-disabled="true"]):is(:hover,[aria-expanded="true"])`;
    const M = `${H} ${S_MENU}`, MI = `${M} :is(${S_OPT},${S_GLOB}[${ATTR_PRESET}])`, SEL = `${S_OPT}[data-ag-perm-selected="1"]`, MS = `${M} ${SEL}`;
    const ink = 'var(--ag-perm-ink)', I = '!important', cm = (p) => `color-mix(in srgb,${ink} ${p}%,transparent)`, bs = (p) => `box-shadow:inset 0 0 0 1px ${cm(p)}`, bg = (p) => `background-color:${cm(p)}${I}`;
    const sv = (s) => `${s}>svg:first-of-type,${s}>span:first-child>svg`;
    const r = [];
    for (const [k, pal] of Object.entries(PERM_PRESET_PALETTE)) {
      const sel = `:is([${ATTR_PRESET}="${k}"],[data-testid="${OPT_PFX}${k}"])`;
      r.push(`${H} ${sel}{--ag-perm-ink:${pal.dark}}`, `${HL} ${sel}{--ag-perm-ink:${pal.light}}`);
    }
    return r.concat([
      `${sv(T)}{color:${ink}${I};opacity:1${I}}`, `${F}>span{overflow:clip visible${I}}`, `${TH}{background:${cm(11)}${I};border-color:${cm(28)}${I}}`,
      `${MI} [data-icon]{width:28px;height:28px;border-radius:7px;background:${cm(13)};${bs(24)};color:${ink}${I};transition:background-color .14s ease,box-shadow .14s ease}`,
      `${MI} [data-icon] svg{color:${ink}${I};opacity:1${I}}`, `${MI}:is(:hover,[data-highlighted]){${bg(8)};${bs(18)}${I}}`,
      `${MS}{${bg(11)};${bs(24)},inset 0 1px 0 rgba(255,255,255,.07)${I}}`, `${MS} [data-icon]{background:${cm(19)};${bs(36)}}`, `${HL} ${S_MENU} ${SEL}{${bg(10)};${bs(22)}${I}}`,
    ]).join('\n');
  }
  const PERM_ICONS_CSS = buildPermIconsCss();
  const ga = (e, k) => e?.getAttribute?.(k), ra = (e, k) => e?.removeAttribute?.(k), qs = (e, s) => e?.querySelector?.(s) || null, qa = (e, s) => e?.querySelectorAll?.(s) || [];
  function normPermPreset(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/\u0307/g, '');
    if (!s) return '';
    if (/request[_ -]?review|请求审查|inceleme iste/.test(s)) return 'request_review';
    if (/\bturbo\b|极速/.test(s)) return 'turbo';
    if (/\bauto\b|\botomatik\b|自动/.test(s)) return 'auto';
    if (/\bdefault\b|\bvarsay[ıi]lan\b|默认/.test(s)) return 'default';
    return '';
  }
  let fkCache = '';
  function readFiberPreset(svg) {
    if (!svg) return '';
    try {
      let f = fkCache ? svg[fkCache] : null;
      if (!f) {
        const fk = Object.keys(svg).find((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
        if (fk) { fkCache = fk; f = svg[fk]; }
      }
      for (let d = 0; d < 10 && f; d++, f = f.return) {
        const p = f.memoizedProps?.preset, norm = typeof p === 'string' && p ? normPermPreset(p) : '';
        if (norm) return norm;
      }
    } catch {}
    return '';
  }
  function readPermPreset(el) {
    if (!el) return '';
    const tid = ga(el, 'data-testid') || '';
    if (tid.startsWith(OPT_PFX)) return normPermPreset(tid.slice(26));
    const ff = readFiberPreset(qs(el, 'svg'));
    if (ff || tid === GLOB_TID) return ff;
    return normPermPreset(ga(el, 'data-ag-perm-mode')) || normPermPreset(ga(el, 'aria-label')) || normPermPreset(el.textContent);
  }
  function ensureStyle(doc) {
    if (!doc?.createElement) return null;
    const ex = doc.getElementById?.(STYLE_ID);
    if (ex) return ex;
    const host = doc.head || doc.documentElement;
    if (!host?.appendChild) return null;
    const st = doc.createElement('style');
    st.id = STYLE_ID; st.textContent = PERM_ICONS_CSS; host.appendChild(st);
    return st;
  }
  function sync(doc, runMut, setA) {
    if (!doc?.querySelectorAll) return;
    const tr = qa(doc, S_TRIG), ms = qa(doc, S_MENU), has = Boolean(doc.getElementById?.(STYLE_ID));
    if (has && !tr.length && !ms.length) return;
    const run = typeof runMut === 'function' ? runMut : (fn) => fn();
    const put = typeof setA === 'function' ? setA : (el, k, v) => { if (el && ga(el, k) !== v) el.setAttribute?.(k, String(v)); };
    const tag = (el, p) => (p ? put(el, ATTR_PRESET, p) : el?.hasAttribute?.(ATTR_PRESET) && ra(el, ATTR_PRESET));
    run(() => {
      if (!has) ensureStyle(doc);
      for (const t of tr) tag(t, readPermPreset(t));
      for (const m of ms) {
        for (const o of qa(m, S_OPT)) tag(o, readPermPreset(o));
        const g = qs(m, S_GLOB);
        if (g) tag(g, readPermPreset(g));
      }
    });
  }
  function destroy(doc) {
    if (!doc) return;
    try { doc.getElementById?.(STYLE_ID)?.remove?.(); } catch {}
    try { for (const el of qa(doc, `[${ATTR_PRESET}]`)) ra(el, ATTR_PRESET); } catch {}
  }
  const api = { STYLE_ID, ATTR_PRESET, PERM_PRESET_PALETTE, PERM_ICONS_CSS, normPermPreset, readFiberPreset, readPermPreset, ensureStyle, sync, destroy };
  G.__agPrismPermIcons = api;
  if (G.window) G.window.__agPrismPermIcons = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
