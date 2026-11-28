// Beta.4 设置面板独立扩展模块（自定义字体 / 忽略系统减弱动效 / 性能模式 / 底栏指标 / 多卡片分组）
// 严格遵循 0 HTML-sink 写入规范，按需挂载于 Ch9 设置面板，不挤占老文件棘轮
(function (root, factory) {
  const api = factory(root);
  if (root) root.__agPrismSettingsExtBeta4 = api;
  if (typeof window !== 'undefined' && window && window !== root) window.__agPrismSettingsExtBeta4 = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (G) {
  'use strict';

  const STYLE_ID = 'ag-prism-settings-ext-beta4-css';
  const DATALIST_ID = 'ag-prism-local-fonts-list';
  const PERF_MODES = Object.freeze(['performance', 'balanced', 'quality']);
  const PERF_MODE_OPT_KEYS = Object.freeze({ performance: 'optPerfPerformance', balanced: 'optPerfBalanced', quality: 'optPerfQuality' });
  const CONV_AURA_MODES = Object.freeze(['breathe', 'static', 'off']);
  const CONV_AURA_OPT_KEYS = Object.freeze({ breathe: 'optConvAuraBreathe', static: 'optConvAuraStatic', off: 'optConvAuraOff' });
  const QUOTA_MODES = Object.freeze(['compact', 'both']);
  const TELEMETRY_METRICS = Object.freeze(['auto', 'five', 'week', 'speed', 'cache', 'tokens', 'context']);
  const METRIC_OPT_KEYS = Object.freeze({ auto: 'optMetricAuto', five: 'optMetricFive', week: 'optMetricWeek', speed: 'optMetricSpeed', cache: 'optMetricCache', tokens: 'optMetricTokens', context: 'optMetricContext' });
  const CHAT_FONT_MODES = Object.freeze(['default', 'system-sans', 'noto-sans', 'inter', 'harmony', 'custom']);
  const CHAT_FONT_OPT_KEYS = Object.freeze({ default: 'optChatFontDefault', 'system-sans': 'optChatFontSystemSans', 'noto-sans': 'optChatFontNotoSans', inter: 'optChatFontInter', harmony: 'optChatFontHarmony', custom: 'optFontCustom' });
  const BTN_CLS = 'ag-cs-seg-btn data-[pressed]:bg-secondary data-[pressed]:text-foreground';

  const EXT_CSS = [
    '.ag-cs-font-select{min-width:154px;max-width:220px;height:31px;padding:0 10px;border-radius:8px;border:1px solid var(--_kb,var(--ag-cs-border-1));background-color:var(--_k1,#090A0D);box-shadow:var(--_kw,none);color:var(--foreground,#F2F2F5);font-size:12.5px;font-weight:500;outline:0;cursor:pointer;transition:border-color .14s;}',
    '.ag-cs-font-select:hover,.ag-cs-font-select:focus{border-color:var(--ag-cs-border-2);}',
    '.ag-cs-font-select option{background-color:#13161E;color:var(--foreground,#F2F2F5);}',
    'html[data-ag-cs-theme="light"] .ag-cs-font-select,html[data-ag-cs-theme="light"] .ag-cs-font-select option{background-color:#FFFFFF;color:#0F172A;border-color:rgba(15,23,42,.14);}',
    '.ag-cs-font-custom-box{margin:0 15px 12px;padding:9px 11px;border-radius:9px;border:1px solid var(--_kb,var(--ag-cs-border-1));background:var(--_k1,var(--ag-cs-tonal-1));display:flex;flex-direction:column;gap:6px;}',
    '.ag-cs-font-custom-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}',
    '.ag-cs-font-input{flex:1 1 200px;min-width:140px;height:28px;padding:0 9px;border-radius:6px;border:1px solid var(--ag-cs-border-1,rgba(148,163,184,.28));background:var(--ag-cs-tonal-0,rgba(0,0,0,.22));color:var(--foreground,#F2F2F5);font-size:12px;outline:0;}',
    'html[data-ag-cs-theme="light"] .ag-cs-font-input{background:#FFFFFF;color:#0F172A;border-color:rgba(15,23,42,.18);}',
    '.ag-cs-font-input:focus,.ag-cs-font-act-btn:hover{border-color:var(--primary,#669DF6);}',
    '.ag-cs-font-act-btn{height:28px;padding:0 9px;border-radius:6px;border:1px solid var(--ag-cs-border-1,rgba(148,163,184,.28));background:var(--ag-cs-tonal-3,rgba(148,163,184,.12));color:var(--foreground,#F2F2F5);font-size:11.5px;font-weight:500;cursor:pointer;white-space:nowrap;}',
    'html[data-ag-cs-theme="light"] .ag-cs-font-act-btn{background:#F1F5F9;color:#0F172A;border-color:rgba(15,23,42,.16);}',
    '.ag-cs-font-hint{font-size:11px;line-height:1.4;color:var(--muted-foreground,#94A3B8);}',
    '.ag-cs-font-hint[data-tone="warn"]{color:var(--warning,#F2B84B);}',
    '#ag-cs-settings-sec .divide-y>:not([hidden])~[data-ag-cs-row="telemetryQuotaMode"]::before{display:none!important;}',
    '#ag-cs-settings-sec .divide-y>[data-ag-cs-row="telemetryQuotaMode"]:hover{background-color:transparent!important;}',
    '.ag-cs-metric-wrap{padding:0 15px 13px;}.ag-cs-metric-panel{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:9px;border:1px solid var(--_kb,var(--ag-cs-border-1));background:var(--_k1,var(--ag-cs-tonal-1));box-shadow:var(--_kw,none);}',
    '.ag-cs-metric-head{display:flex;flex-direction:column;gap:2px;}#ag-cs-settings-sec .ag-cs-metric-head [data-k="t"]{font-size:12px;font-weight:600;color:var(--secondary-foreground);}#ag-cs-settings-sec .ag-cs-metric-head [data-k="d"]{font-size:11px;color:var(--muted-foreground);line-height:1.4;}',
    '.ag-cs-metric-chips{display:flex;flex-wrap:wrap;gap:6px;}.ag-cs-metric-chip{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px;border-radius:999px;border:1px solid var(--_kb,var(--ag-cs-border-1));background:var(--_k0,var(--ag-cs-tonal-1));color:var(--muted-foreground);font-size:11.5px;font-weight:500;cursor:pointer;transition:background .14s,border-color .14s,color .14s;font-variant-numeric:tabular-nums;}',
    '.ag-cs-metric-chip::before{content:"";width:6px;height:6px;border-radius:999px;background:currentColor;opacity:.28;transition:opacity .14s,background .14s;}.ag-cs-metric-chip:hover{color:var(--foreground);border-color:var(--ag-cs-border-2);}',
    '.ag-cs-metric-chip[aria-pressed="true"]{background:color-mix(in srgb,var(--primary,#669DF6) 16%,var(--_k2,#22232A));border-color:color-mix(in srgb,var(--primary,#669DF6) 52%,transparent);color:var(--foreground);font-weight:600;box-shadow:inset 0 1px 0 rgba(255,255,255,.1);}.ag-cs-metric-chip[aria-pressed="true"]::before{background:var(--primary,#669DF6);opacity:1;box-shadow:0 0 6px color-mix(in srgb,var(--primary,#669DF6) 65%,transparent);}',
    'html[data-ag-cs-theme="light"] .ag-cs-metric-chip{background:#fff;color:#475569;border-color:rgba(15,23,42,.13);}html[data-ag-cs-theme="light"] .ag-cs-metric-chip[aria-pressed="true"]{background:color-mix(in srgb,var(--primary,#2563EB) 12%,#fff);border-color:color-mix(in srgb,var(--primary,#2563EB) 48%,transparent);color:#0F172A;}',
    '.ag-cs-storage-subhead{margin-top:10px}.ag-cs-storage-adv{padding:0}.ag-cs-storage-adv>summary{list-style:none;display:flex;align-items:center;justify-content:space-between;padding:11px 15px;font-size:12px;font-weight:500;color:var(--muted-foreground);cursor:pointer;user-select:none;outline:0;transition:color .14s}.ag-cs-storage-adv>summary::-webkit-details-marker{display:none}.ag-cs-storage-adv>summary:focus-visible{outline:2px solid var(--primary,#669DF6);outline-offset:-2px}.ag-cs-storage-adv>summary::after{content:"";width:6px;height:6px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg);opacity:.65;transition:transform .16s}.ag-cs-storage-adv[open]>summary,.ag-cs-storage-adv>summary:hover{color:var(--foreground)}.ag-cs-storage-adv[open]>summary::after{transform:rotate(-135deg)}.ag-cs-storage-adv-body{display:flex;flex-direction:column;gap:10px;padding:2px 15px 14px}.ag-cs-storage-adv-body .ag-cs-thought-cfg-box{background:transparent;border:0;border-top:1px solid var(--_kd,var(--ag-cs-border-1));border-radius:0;padding:10px 0 0}.ag-cs-storage-adv-body details.ag-cs-thought-cfg-box>summary{cursor:pointer;font-size:12px;font-weight:500;color:var(--secondary-foreground);user-select:none;padding:2px 0}.ag-cs-storage-adv-body pre[data-ag-cs-storage-detail="1"]{margin:6px 0 0;padding:10px 12px;max-height:260px;overflow:auto;border-radius:8px;border:1px solid var(--_kb,var(--ag-cs-border-1));background:var(--_k1,var(--ag-cs-tonal-1));color:var(--secondary-foreground);font:11.5px/1.58 var(--ag-cs-mono-stack);white-space:pre-wrap;word-break:break-word}',
    '#ag-cs-settings-sec:not([data-ag-cs-active-subtab="all"]) .ag-cs-settings-group[data-ag-cs-split="1"]>.ag-cs-settings-subhead:first-child{display:none;}',
    '#ag-cs-settings-sec .ag-cs-split-head{margin-top:8px;}#ag-cs-settings-sec .ag-cs-split-head[data-first="1"]{margin-top:0;}',
    '#ag-cs-settings-sec [data-ag-cs-dimmed="1"]{opacity:.46;pointer-events:none;}',
    '#ag-cs-settings-sec .ag-cs-about-box .divide-y{border:0!important;box-shadow:none!important;background:var(--_k1)!important;border-radius:9px!important;}',
    '@media (max-width:560px){#ag-cs-settings-sec .ag-cs-about-credits{grid-template-columns:1fr!important;}}',
  ].join('\n');

  const sa = (e, k, v = '') => e?.setAttribute?.(k, String(v));
  const ga = (e, k) => e?.getAttribute?.(k) ?? null;
  const ra = (e, k) => e?.removeAttribute?.(k);
  const qs = (e, s) => e?.querySelector?.(s) ?? null;
  const ap = (p, ...cs) => { for (const c of cs) if (c) p.appendChild(c); return p; };
  const mk = (d, t, c, x) => { const e = d.createElement(t); if (c) e.className = c; if (x != null) e.textContent = String(x); return e; };
  const mkB = (d, c, a) => { const b = mk(d, 'button', c); b.type = 'button'; sa(b, 'type', 'button'); if (a) for (const [k, v] of Object.entries(a)) sa(b, k, v); return b; };
  const setPressed = (b, act) => { sa(b, 'aria-pressed', act ? 'true' : 'false'); act ? sa(b, 'data-pressed') : ra(b, 'data-pressed'); };
  const setDimmed = (r, dm) => { if (r) dm ? sa(r, 'data-ag-cs-dimmed', '1') : ra(r, 'data-ag-cs-dimmed'); };
  const setRowHidden = (r, h) => { if (!r) return; r.hidden = !!h; h ? sa(r, 'hidden', '') : ra(r, 'hidden'); if (r.style) r.style.display = h ? 'none' : ''; };
  const setText = (e, s) => { if (e && e.textContent !== s) e.textContent = s; };
  const getExtStrings = (lang, baseUi) => {
    const m = G.__agPrismI18nExtBeta4 || (typeof window !== 'undefined' ? window.__agPrismI18nExtBeta4 : null);
    return typeof m?.mergeIntoUiStrings === 'function' ? m.mergeIntoUiStrings(baseUi, lang) : Object.assign({}, baseUi || {});
  };
  const ensureStyle = (doc) => {
    if (!doc?.head) return;
    let st = doc.getElementById?.(STYLE_ID) || null;
    if (!st) { st = mk(doc, 'style', '', EXT_CSS); st.id = STYLE_ID; doc.head.appendChild(st); } else setText(st, EXT_CSS);
  };
  const ensureLocalFontDatalist = (doc, rootEl) => {
    let dl = doc.getElementById?.(DATALIST_ID) || qs(rootEl, '#' + DATALIST_ID);
    if (!dl) { dl = mk(doc, 'datalist'); dl.id = DATALIST_ID; sa(dl, 'id', DATALIST_ID); (rootEl || doc.body || doc.documentElement).appendChild(dl); }
    return dl;
  };
  const populateDatalist = (doc, dl, fams) => {
    if (!dl) return;
    while (dl.firstChild) dl.removeChild(dl.firstChild);
    for (const f of fams) { const o = mk(doc, 'option'); o.value = f; sa(o, 'value', f); dl.appendChild(o); }
  };
  const readLiveCfg = (ctx, key, fb) => {
    try { const v = ctx.effVal?.(key, ctx.lang); if (v != null) return v; } catch {}
    try { const c = (ctx.win || G).__agPrism?.getState?.()?.cfg; if (c && Object.prototype.hasOwnProperty.call(c, key)) return c[key]; } catch {}
    return fb;
  };
  const applyLiveFontPreview = (win, doc, patch) => {
    const fc = win?.__agPrismFontCustomizer || G.__agPrismFontCustomizer;
    if (typeof fc?.applyCustomFonts !== 'function') return;
    let cur = {}; try { cur = (win || G).__agPrism?.getState?.()?.cfg || {}; } catch {}
    fc.applyCustomFonts(Object.assign({}, cur, patch), doc);
  };
  const insRel = (parent, node, anchor, before) => {
    if (before && typeof parent.insertBefore === 'function') parent.insertBefore(node, anchor);
    else if (!before && anchor.nextSibling && typeof parent.insertBefore === 'function') parent.insertBefore(node, anchor.nextSibling);
    else parent.appendChild(node);
  };
  function mkRowShell(doc, key, ctrlNode, anchorRow, before) {
    const row = mk(doc, 'div'), tS = mk(doc, 'span'), dS = mk(doc, 'span', 'whitespace-pre-wrap');
    sa(row, 'data-ag-cs-row', key); sa(row, 'data-ag-cs-ext-owned', '1'); sa(tS, 'data-k', 't'); sa(dS, 'data-k', 'd');
    ap(row, ap(mk(doc, 'div', 'py-2'), ap(mk(doc, 'div', 'flex-1'), ap(mk(doc, 'div', 'ag-cs-settings-title-line'), tS), dS), ap(mk(doc, 'div', 'shrink-0'), ctrlNode)));
    insRel(anchorRow.parentElement, row, anchorRow, before);
    return row;
  }

  function createCustomFontBox(doc, kind, ctx) {
    const customKey = kind === 'code' ? 'codeFontCustom' : 'chatFontCustom', modeKey = kind === 'code' ? 'codeFont' : 'chatFont';
    const box = mk(doc, 'div', 'ag-cs-font-custom-box'); sa(box, 'data-ag-cs-ext-custom', kind);
    const inp = mk(doc, 'input', 'ag-cs-font-input');
    inp.type = 'text'; inp.maxLength = 160; sa(inp, 'type', 'text'); sa(inp, 'maxlength', '160'); sa(inp, 'list', DATALIST_ID); sa(inp, 'data-ag-cs-ext-input', customKey);
    const loadBtn = mkB(doc, 'ag-cs-font-act-btn', { 'data-ag-cs-ext-action': 'load-local-fonts' });
    const resetBtn = mkB(doc, 'ag-cs-font-act-btn', { 'data-ag-cs-ext-action': kind === 'code' ? 'reset-code-font' : 'reset-chat-font' });
    const hint = mk(doc, 'div', 'ag-cs-font-hint'); sa(hint, 'data-ag-cs-ext-hint', kind); hint.hidden = true; sa(hint, 'hidden', '');
    ap(box, ap(mk(doc, 'div', 'ag-cs-font-custom-row'), inp, loadBtn, resetBtn), hint);
    let saveTimer = null;
    const commitInput = (imm) => {
      const raw = String(inp.value || '').slice(0, 160), fc = ctx.win?.__agPrismFontCustomizer || G.__agPrismFontCustomizer;
      const chk = typeof fc?.sanitizeFontFamilyList === 'function' ? fc.sanitizeFontFamilyList(raw) : { hadRejected: false };
      if (chk.hadRejected) { hint.textContent = (box.__extStrings || {}).fontSanitizedNotice || 'Unsafe characters were stripped; only valid font family names are applied'; sa(hint, 'data-tone', 'warn'); hint.hidden = false; ra(hint, 'hidden'); }
      else if (ga(hint, 'data-tone') === 'warn') { hint.textContent = ''; hint.hidden = true; sa(hint, 'hidden', ''); ra(hint, 'data-tone'); }
      applyLiveFontPreview(ctx.win, doc, { [modeKey]: 'custom', [customKey]: raw });
      const persist = () => ctx.saveSetting?.(customKey, raw);
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (imm) persist(); else saveTimer = setTimeout(persist, 180);
    };
    inp.addEventListener('input', () => commitInput(false));
    inp.addEventListener('change', () => commitInput(true));
    loadBtn.addEventListener('click', async (ev) => {
      ev?.stopPropagation?.();
      const s = box.__extStrings || {}, fc = ctx.win?.__agPrismFontCustomizer || G.__agPrismFontCustomizer;
      hint.textContent = s.fontLocalLoading || 'Loading local fonts...'; ra(hint, 'data-tone'); hint.hidden = false; ra(hint, 'hidden');
      if (typeof fc?.listLocalFontFamilies !== 'function') { hint.textContent = s.fontLocalUnsupported || 'Local font enumeration is unavailable here'; return; }
      const res = await fc.listLocalFontFamilies(ctx.win);
      if (res?.ok) { populateDatalist(doc, ensureLocalFontDatalist(doc, box.__extRootEl), res.families); hint.textContent = String(s.fontLocalLoaded || 'Loaded {n} local fonts').replace('{n}', String(res.families.length)); }
      else if (res?.denied) hint.textContent = s.fontLocalDenied || 'Font permission was declined; you can still enter font names manually';
      else hint.textContent = s.fontLocalUnsupported || 'Local font enumeration is unavailable here; type font names manually';
    });
    resetBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      inp.value = ''; hint.textContent = ''; hint.hidden = true; sa(hint, 'hidden', ''); ra(hint, 'data-tone');
      applyLiveFontPreview(ctx.win, doc, { [modeKey]: 'default', [customKey]: '' });
      if (typeof ctx.saveSettingsBatch === 'function') ctx.saveSettingsBatch({ [modeKey]: 'default', [customKey]: '' });
      else if (typeof ctx.saveSetting === 'function') { ctx.saveSetting(modeKey, 'default'); ctx.saveSetting(customKey, ''); }
      box.__extResync?.();
    });
    return { box, inp, loadBtn, resetBtn, hint };
  }

  const normPerfMode = (raw) => {
    const bus = G.__agPrismDomBus || (typeof window !== 'undefined' ? window.__agPrismDomBus : null);
    if (typeof bus?.normalizePerformanceMode === 'function') return bus.normalizePerformanceMode(raw);
    const low = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return low === 'performance' || low === 'eco' ? 'performance' : low === 'quality' ? 'quality' : 'balanced';
  };

  function ensureSegRow(rootEl, doc, key, anchorKey, before, values, attrTag, onPick) {
    let row = qs(rootEl, `[data-ag-cs-row="${key}"]`); if (row) return row;
    const anchor = qs(rootEl, `[data-ag-cs-row="${anchorKey}"]`); if (!anchor?.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group'); sa(grp, 'role', 'group');
    row = mkRowShell(doc, key, grp, anchor, before);
    for (const val of values) {
      const btn = mkB(doc, BTN_CLS, { 'data-ag-cs-ext-key': key, 'data-ag-cs-ext-val': JSON.stringify(val), [attrTag]: val });
      btn.addEventListener('click', (ev) => { ev?.stopPropagation?.(); onPick(val, row); });
      grp.appendChild(btn);
    }
    return row;
  }

  function ensureSwitchRow(rootEl, doc, key, anchorKey, onPick, options = [[true, 'on'], [false, 'off']]) {
    let row = qs(rootEl, `[data-ag-cs-row="${key}"]`); if (row) return row;
    const anchor = qs(rootEl, `[data-ag-cs-row="${anchorKey}"]`); if (!anchor?.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group'), thumb = mk(doc, 'span', 'ag-cs-switch-thumb');
    sa(grp, 'role', 'group'); sa(grp, 'data-ui-kind', 'switch'); sa(grp, 'data-switch-on', '0'); sa(thumb, 'aria-hidden', 'true'); grp.appendChild(thumb);
    row = mkRowShell(doc, key, grp, anchor, false);
    for (const [val, roleTag] of options) {
      const btn = mkB(doc, BTN_CLS, { 'data-ag-cs-ext-key': key, 'data-ag-cs-ext-val': JSON.stringify(val), 'data-ag-cs-ext-role': roleTag });
      btn.addEventListener('click', (ev) => { ev?.stopPropagation?.(); onPick(val, row); });
      grp.appendChild(btn);
    }
    return row;
  }

  function syncSwitchRow(row, key, val, dimmed, titleText, descText, extUi, resyncNow) {
    if (!row) return;
    row.__extResync = resyncNow;
    setText(qs(row, '[data-k="t"]'), titleText); setText(qs(row, '[data-k="d"]'), descText);
    if (row.style) row.style.opacity = dimmed ? '0.55' : '';
    setDimmed(row, dimmed);
    const grp = qs(row, '.ag-cs-seg-group'); if (!grp) return;
    sa(grp, 'data-switch-on', val ? '1' : '0');
    for (const b of grp.querySelectorAll?.(`button[data-ag-cs-ext-key="${key}"]`) || []) {
      const isOnBtn = ga(b, 'data-ag-cs-ext-role') === 'on', act = isOnBtn === val;
      setText(b, isOnBtn ? (extUi.onLabel || 'On') : (extUi.offLabel || 'Off'));
      setPressed(b, act); b.tabIndex = act ? -1 : 0; sa(b, 'tabindex', act ? '-1' : '0');
    }
  }

  function ensureChatFontRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="chatFont"]'); if (row) return row;
    const codeRow = qs(rootEl, '[data-ag-cs-row="codeFont"]'); if (!codeRow?.parentElement) return null;
    const sel = mk(doc, 'select', 'ag-cs-font-select'); sa(sel, 'data-ag-cs-ext-select', 'chatFont');
    for (const m of CHAT_FONT_MODES) { const opt = mk(doc, 'option'); opt.value = m; sa(opt, 'value', m); sel.appendChild(opt); }
    const customUi = createCustomFontBox(doc, 'chat', ctx); customUi.box.__extRootEl = rootEl;
    row = mkRowShell(doc, 'chatFont', sel, codeRow, true);
    sel.addEventListener('change', () => {
      const val = String(sel.value || 'default');
      applyLiveFontPreview(ctx.win, doc, { chatFont: val, chatFontCustom: String(customUi.inp.value || '') });
      ctx.saveSetting?.('chatFont', val); row.__extResync?.();
    });
    row.appendChild(customUi.box); row.__extCustomUi = customUi; row.__extSelect = sel;
    return row;
  }

  function ensureCodeFontCustomExtension(rootEl, doc, ctx) {
    const codeRow = qs(rootEl, '[data-ag-cs-row="codeFont"]'); if (!codeRow) return null;
    const grp = qs(codeRow, '.ag-cs-seg-group');
    let customBtn = grp ? qs(grp, 'button[data-ag-cs-code-custom="1"]') : null;
    if (grp && !customBtn) {
      customBtn = mkB(doc, BTN_CLS, { 'data-ag-cs-key': 'codeFont', 'data-ag-cs-val': '"custom"', 'data-ag-cs-code-custom': '1', 'data-ag-cs-ext-owned': '1', 'aria-pressed': 'false' });
      customBtn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        for (const s of grp.querySelectorAll?.('button[data-ag-cs-key="codeFont"]') || []) { const c = s === customBtn; s.__agOn = c; setPressed(s, c); }
        applyLiveFontPreview(ctx.win, doc, { codeFont: 'custom', codeFontCustom: String(codeRow.__extCustomUi?.inp?.value || '') });
        ctx.saveSetting?.('codeFont', 'custom'); codeRow.__extResync?.();
      });
      grp.appendChild(customBtn);
    }
    let customUi = codeRow.__extCustomUi || null;
    if (!customUi) { customUi = createCustomFontBox(doc, 'code', ctx); customUi.box.__extRootEl = rootEl; codeRow.appendChild(customUi.box); codeRow.__extCustomUi = customUi; }
    return { codeRow, customBtn, customUi };
  }

  function resolveEffectiveMetrics(rawMetrics, quotaMode) {
    const out = new Set();
    if (typeof rawMetrics === 'string' && rawMetrics.trim()) for (const tok of rawMetrics.toLowerCase().split(',')) { const k = tok.trim(); if (TELEMETRY_METRICS.includes(k)) out.add(k); }
    if (!out.size) { if (quotaMode === 'both') { out.add('five'); out.add('week'); } else out.add('auto'); out.add('cache'); out.add('context'); }
    return out;
  }
  const serializeMetrics = (set) => TELEMETRY_METRICS.filter((k) => set.has(k)).join(',');

  function ensureTelemetryQuotaModeRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]'); if (row) return row;
    const telRow = qs(rootEl, '[data-ag-cs-row="telemetryModule"]'); if (!telRow?.parentElement) return null;
    row = mk(doc, 'div'); sa(row, 'data-ag-cs-row', 'telemetryQuotaMode'); sa(row, 'data-ag-cs-ext-owned', '1');
    const tS = mk(doc, 'span'), dS = mk(doc, 'span', 'whitespace-pre-wrap'), chips = mk(doc, 'div', 'ag-cs-metric-chips');
    sa(tS, 'data-k', 't'); sa(dS, 'data-k', 'd'); sa(chips, 'data-ag-cs-metric-chips', '1');
    for (const mid of TELEMETRY_METRICS) {
      const btn = mkB(doc, 'ag-cs-metric-chip', { 'data-ag-cs-ext-key': 'telemetryMetrics', 'data-ag-cs-ext-metric': mid, 'aria-pressed': 'false' });
      btn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        const nextSet = resolveEffectiveMetrics(String(readLiveCfg(ctx, 'telemetryMetrics', '') || ''), readLiveCfg(ctx, 'telemetryQuotaMode', 'compact') === 'both' ? 'both' : 'compact'), wasOn = nextSet.has(mid);
        if (mid === 'auto') { if (wasOn) { nextSet.delete('auto'); if (!nextSet.size) nextSet.add('context'); } else { nextSet.add('auto'); nextSet.delete('five'); nextSet.delete('week'); } }
        else if (mid === 'five' || mid === 'week') { nextSet.delete('auto'); wasOn ? nextSet.delete(mid) : nextSet.add(mid); if (!nextSet.size) nextSet.add('context'); }
        else { if (wasOn) { if (nextSet.size <= 1) return; nextSet.delete(mid); } else nextSet.add(mid); }
        const nextMetrics = serializeMetrics(nextSet), nextQm = !nextSet.has('auto') && nextSet.has('five') && nextSet.has('week') ? 'both' : 'compact';
        if (doc?.documentElement) { sa(doc.documentElement, 'data-ag-cs-telemetry-metrics', nextMetrics); sa(doc.documentElement, 'data-ag-cs-telemetry-quota', nextQm); }
        const tel = ctx.win?.__agPrismTelemetry || G.__agPrismTelemetry;
        if (typeof tel?.sync === 'function') {
          const curCfg = { telemetryModule: readLiveCfg(ctx, 'telemetryModule', 'auto') };
          try { Object.assign(curCfg, (ctx.win || G).__agPrism?.getState?.()?.cfg || {}); } catch {}
          try { tel.sync(Object.assign({}, curCfg, { telemetryMetrics: nextMetrics, telemetryQuotaMode: nextQm })); } catch {}
        }
        if (typeof ctx.saveSettingsBatch === 'function') ctx.saveSettingsBatch({ telemetryMetrics: nextMetrics, telemetryQuotaMode: nextQm });
        else if (typeof ctx.saveSetting === 'function') { ctx.saveSetting('telemetryMetrics', nextMetrics); ctx.saveSetting('telemetryQuotaMode', nextQm); }
        row.__extResync?.();
      });
      chips.appendChild(btn);
    }
    ap(row, ap(mk(doc, 'div', 'ag-cs-metric-wrap'), ap(mk(doc, 'div', 'ag-cs-metric-panel'), ap(mk(doc, 'div', 'ag-cs-metric-head'), tS, dS), chips)));
    insRel(telRow.parentElement, row, telRow, false);
    return row;
  }

  function splitGroupIntoCards(rootEl, doc, groupId, sections) {
    const grpEl = qs(rootEl, `[data-ag-cs-group="${groupId}"]`);
    if (!grpEl) return;
    const origCard = qs(grpEl, '.divide-y:not([data-ag-cs-split-card])');
    const cardCls = (origCard && origCard.className) || 'divide-y divide-border/50 rounded-lg border border-border/50 bg-card/30 overflow-hidden';
    sa(grpEl, 'data-ag-cs-split', '1');
    let firstVis = true;
    for (const sec of sections) {
      let head = qs(grpEl, `[data-ag-cs-subsec="${sec.id}"]`), card = qs(grpEl, `[data-ag-cs-split-card="${sec.id}"]`);
      if (!head) { head = mk(doc, 'div', 'ag-cs-settings-subhead ag-cs-split-head', sec.label || ''); sa(head, 'data-ag-cs-subsec', sec.id); sa(head, 'data-ag-cs-ext-owned', '1'); grpEl.appendChild(head); }
      else if (sec.label && head.textContent !== sec.label) head.textContent = sec.label;
      if (!card) { card = mk(doc, 'div', cardCls); sa(card, 'data-ag-cs-split-card', sec.id); sa(card, 'data-ag-cs-ext-owned', '1'); grpEl.appendChild(card); }
      let moved = 0;
      for (const k of sec.keys) { const r = qs(grpEl, `[data-ag-cs-row="${k}"]`); if (r) { if (r.parentElement !== card) { try { r.parentElement?.removeChild?.(r); } catch {} card.appendChild(r); } moved++; } }
      if (moved > 0) { if (firstVis) { sa(head, 'data-first', '1'); firstVis = false; } else ra(head, 'data-first'); }
    }
    if (origCard && (!origCard.children || origCard.children.length === 0) && origCard.parentElement === grpEl) { try { grpEl.removeChild(origCard); } catch {} }
  }

  function sync(rootEl, rawCtx) {
    if (!rootEl || ga(rootEl, 'data-body-built') !== '1') return false;
    const doc = (rawCtx && rawCtx.doc) || rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return false;
    const win = (rawCtx && rawCtx.win) || doc.defaultView || (typeof window !== 'undefined' ? window : G);
    const lang = (rawCtx && rawCtx.lang) || ga(rootEl, 'data-ag-cs-lang') || 'en';
    const extUi = getExtStrings(lang, rawCtx && rawCtx.ui);
    const ctx = Object.assign({}, rawCtx || {}, { doc, win, lang, ui: extUi });
    const runMut = typeof ctx.runGuardedMut === 'function' ? ctx.runGuardedMut : (fn) => fn();

    const theme = String(ga(doc.documentElement, 'data-ag-cs-theme') || '').trim().toLowerCase();
    const rawAura = readLiveCfg(ctx, 'convAura', 'breathe'), convAura = rawAura === 'off' || rawAura === 'static' ? rawAura : 'breathe';
    const ambientOff = String(readLiveCfg(ctx, 'ambientIntensity', '100')) === '0';
    const perfMode = normPerfMode(readLiveCfg(ctx, 'performanceMode', 'balanced'));
    const rawIgRm = readLiveCfg(ctx, 'ignoreReducedMotion', false);
    const ignoreRm = rawIgRm === true || rawIgRm === 'on' || rawIgRm === 'true';
    const motionOff = readLiveCfg(ctx, 'motionLevel', 'ultra') === 'off';
    const homeLayoutOff = readLiveCfg(ctx, 'homeLayout', 'studio') === 'off';
    const homeGlow = readLiveCfg(ctx, 'homeGlow', true) !== false;
    const chatFont = String(readLiveCfg(ctx, 'chatFont', 'default') || 'default'), chatFontCustom = String(readLiveCfg(ctx, 'chatFontCustom', '') || '');
    const codeFont = String(readLiveCfg(ctx, 'codeFont', 'default') || 'default'), codeFontCustom = String(readLiveCfg(ctx, 'codeFontCustom', '') || '');
    const sbOff = readLiveCfg(ctx, 'sidebarRestyle', true) === false;
    const telOff = readLiveCfg(ctx, 'telemetryModule', 'auto') === 'off';
    const telQuotaMode = readLiveCfg(ctx, 'telemetryQuotaMode', 'compact') === 'both' ? 'both' : 'compact';
    const telMetrics = String(readLiveCfg(ctx, 'telemetryMetrics', '') || '').trim();
    const autoExitOn = Boolean(readLiveCfg(ctx, 'autoArchiveOnExit', false));
    const storageGuard = readLiveCfg(ctx, 'storageGuard', 'auto') === 'off' ? 'off' : 'auto';

    const extSig = `${lang}|${theme}|${convAura}|${ambientOff ? 1 : 0}|${perfMode}|${ignoreRm ? 1 : 0}|${motionOff ? 1 : 0}|${homeLayoutOff ? 1 : 0}|${homeGlow ? 1 : 0}|${chatFont}|${chatFontCustom}|${codeFont}|${codeFontCustom}|${sbOff ? 1 : 0}|${telOff ? 1 : 0}|${telQuotaMode}|${telMetrics}|${autoExitOn ? 1 : 0}|${storageGuard}`;
    if (
      rootEl.__extBeta4Sig === extSig &&
      (!qs(rootEl, '[data-ag-cs-row="darkAura"]') || qs(rootEl, '[data-ag-cs-row="convAura"]')) &&
      qs(rootEl, '[data-ag-cs-row="performanceMode"]') &&
      qs(rootEl, '[data-ag-cs-row="ignoreReducedMotion"]') &&
      (!qs(rootEl, '[data-ag-cs-row="homeRipple"]') || qs(rootEl, '[data-ag-cs-row="homeGlow"]')) &&
      qs(rootEl, '[data-ag-cs-row="chatFont"]') &&
      qs(rootEl, 'button[data-ag-cs-code-custom="1"]') &&
      (!qs(rootEl, '[data-ag-cs-row="telemetryModule"]') || qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]'))
    ) return true;

    const resyncNow = () => { rootEl.__extBeta4Sig = ''; sync(rootEl, rawCtx); };
    const syncCustomBox = (cUi, show, val, ph) => {
      if (!cUi) return;
      cUi.box.__extStrings = extUi; cUi.box.__extResync = resyncNow;
      cUi.box.hidden = !show; if (show) ra(cUi.box, 'hidden'); else sa(cUi.box, 'hidden', '');
      if (cUi.box.style) cUi.box.style.display = show ? 'flex' : 'none';
      if (doc.activeElement !== cUi.inp && cUi.inp.value !== val) cUi.inp.value = val;
      sa(cUi.inp, 'placeholder', ph);
      cUi.loadBtn.textContent = extUi.btnLoadLocalFonts || 'Load Local Fonts';
      cUi.resetBtn.textContent = extUi.btnResetFontDefault || 'Reset Default';
    };
    const syncSegRow = (row, key, attrTag, curVal, optKeys, title, desc, dimmed) => {
      if (!row) return;
      row.__extResync = resyncNow;
      const tEl = qs(row, '[data-k="t"]'), dEl = qs(row, '[data-k="d"]');
      if (tEl && tEl.textContent !== title) tEl.textContent = title;
      if (dEl && dEl.textContent !== desc) dEl.textContent = desc;
      if (dimmed !== null) { if (row.style) row.style.opacity = dimmed ? '0.55' : ''; setDimmed(row, dimmed); }
      for (const b of row.querySelectorAll?.(`button[data-ag-cs-ext-key="${key}"]`) || []) {
        const val = ga(b, attrTag) || '', lbl = (optKeys[val] && extUi[optKeys[val]]) || val;
        if (b.textContent !== lbl) b.textContent = lbl;
        setPressed(b, val === curVal);
      }
    };

    runMut(() => {
      ensureStyle(doc);
      ensureLocalFontDatalist(doc, rootEl);

      // 0. 对话背景呼吸灯 & 无损性能模式
      syncSegRow(
        ensureSegRow(rootEl, doc, 'convAura', 'darkAura', false, CONV_AURA_MODES, 'data-ag-cs-ext-aura', (val, row) => {
          if (doc?.documentElement) sa(doc.documentElement, 'data-ag-cs-conv-aura', val);
          ctx.saveSetting?.('convAura', val); row.__extResync?.();
        }),
        'convAura', 'data-ag-cs-ext-aura', convAura, CONV_AURA_OPT_KEYS,
        extUi.setConvAuraTitle || 'Chat Horizon Aura', extUi.setConvAuraDesc || '', ambientOff
      );
      syncSegRow(
        ensureSegRow(rootEl, doc, 'performanceMode', 'motionLevel', true, PERF_MODES, 'data-ag-cs-ext-perf', (val, row) => {
          const bus = (ctx.win && ctx.win.__agPrismDomBus) || G.__agPrismDomBus;
          if (bus && typeof bus.applyPerformanceMode === 'function') bus.applyPerformanceMode(val, doc, ctx.win);
          else if (doc?.documentElement) { try { if (doc.documentElement.dataset) doc.documentElement.dataset.agCsPerfMode = val; } catch {} sa(doc.documentElement, 'data-ag-cs-perf-mode', val); }
          ctx.saveSetting?.('performanceMode', val); row.__extResync?.();
        }),
        'performanceMode', 'data-ag-cs-ext-perf', perfMode, PERF_MODE_OPT_KEYS,
        extUi.setPerformanceModeTitle || 'Performance Mode', extUi.setPerformanceModeDesc || '', null
      );

      // 1. 忽略系统减弱动效 & 首页底部光晕（隐藏 projectPartitions 避免面板臃肿）
      syncSwitchRow(
        ensureSwitchRow(rootEl, doc, 'ignoreReducedMotion', 'motionLevel', (val, row) => {
          const fn = (ctx.win && ctx.win.__agPrismApplyIgnoreReducedMotion) || G.__agPrismApplyIgnoreReducedMotion;
          if (typeof fn === 'function') fn(val, doc, ctx.win);
          ctx.saveSetting?.('ignoreReducedMotion', val); row.__extResync?.();
        }),
        'ignoreReducedMotion', ignoreRm, motionOff,
        extUi.setIgnoreReducedMotionTitle || 'Ignore System Reduced Motion', extUi.setIgnoreReducedMotionDesc || '', extUi, resyncNow
      );
      syncSwitchRow(
        ensureSwitchRow(rootEl, doc, 'homeGlow', 'homeRipple', (val, row) => { ctx.saveSetting?.('homeGlow', val); row.__extResync?.(); }),
        'homeGlow', homeGlow, motionOff || homeLayoutOff,
        extUi.setHomeGlowTitle || 'Home Horizon Glow', extUi.setHomeGlowDesc || '', extUi, resyncNow
      );
      qs(rootEl, '[data-ag-cs-row="projectPartitions"]')?.remove?.();

      // 2. 会话正文字体 & 代码等宽字体自定义扩展
      const chatRow = ensureChatFontRow(rootEl, doc, ctx);
      if (chatRow) {
        chatRow.__extResync = resyncNow;
        const tEl = qs(chatRow, '[data-k="t"]'), dEl = qs(chatRow, '[data-k="d"]');
        if (tEl && tEl.textContent !== extUi.setChatFontTitle) tEl.textContent = extUi.setChatFontTitle || 'Chat Body Font';
        if (dEl && dEl.textContent !== extUi.setChatFontDesc) dEl.textContent = extUi.setChatFontDesc || '';
        const sel = chatRow.__extSelect;
        if (sel) {
          for (const opt of sel.children || []) { const lbl = (CHAT_FONT_OPT_KEYS[opt.value] && extUi[CHAT_FONT_OPT_KEYS[opt.value]]) || opt.value; if (opt.textContent !== lbl) opt.textContent = lbl; }
          const safeMode = CHAT_FONT_MODES.includes(chatFont) ? chatFont : 'default';
          if (sel.value !== safeMode) sel.value = safeMode;
        }
        syncCustomBox(chatRow.__extCustomUi, chatFont === 'custom', chatFontCustom, extUi.chatFontCustomPlaceholder || 'Font family names, comma-separated');
      }
      const codeExt = ensureCodeFontCustomExtension(rootEl, doc, ctx);
      if (codeExt) {
        codeExt.codeRow.__extResync = resyncNow;
        if (codeExt.customBtn) {
          const lbl = extUi.optFontCustom || 'Custom';
          if (codeExt.customBtn.textContent !== lbl) codeExt.customBtn.textContent = lbl;
          setPressed(codeExt.customBtn, codeFont === 'custom');
        }
        syncCustomBox(codeExt.customUi, codeFont === 'custom', codeFontCustom, extUi.codeFontCustomPlaceholder || 'Monospace font families, comma-separated');
      }

      // 3. 底栏显示指标自由定制
      const qmRow = ensureTelemetryQuotaModeRow(rootEl, doc, ctx);
      if (qmRow) {
        qmRow.__extResync = resyncNow;
        const tEl = qs(qmRow, '[data-k="t"]'), dEl = qs(qmRow, '[data-k="d"]');
        const title = extUi.setTelemetryMetricsTitle || 'Footer Bar Metrics', desc = extUi.setTelemetryMetricsDesc || '';
        if (tEl && tEl.textContent !== title) tEl.textContent = title;
        if (dEl && dEl.textContent !== desc) dEl.textContent = desc;
        setRowHidden(qmRow, telOff); setDimmed(qmRow, telOff);
        const effSet = resolveEffectiveMetrics(telMetrics, telQuotaMode);
        for (const b of qmRow.querySelectorAll?.('button[data-ag-cs-ext-metric]') || []) {
          const mid = ga(b, 'data-ag-cs-ext-metric'), lbl = (METRIC_OPT_KEYS[mid] && extUi[METRIC_OPT_KEYS[mid]]) || mid;
          if (b.textContent !== lbl) b.textContent = lbl;
          setPressed(b, effSet.has(mid));
        }
      }

      // 4. 存储与归档策略多语种同步
      const stHead = qs(rootEl, '[data-ag-cs-storage-subhead="1"]');
      if (stHead && extUi.storageCardTitle && stHead.textContent !== extUi.storageCardTitle) stHead.textContent = extUi.storageCardTitle;
      const advSum = qs(rootEl, '[data-ag-cs-storage-adv-sum="1"]');
      if (advSum && extUi.storageAdvTitle && advSum.textContent !== extUi.storageAdvTitle) advSum.textContent = extUi.storageAdvTitle;
      const polRow = qs(rootEl, '[data-ag-cs-storage-policy-row="1"]');
      if (polRow) {
        const pt = qs(polRow, '[data-k="t"]'), pd = qs(polRow, '[data-k="d"]');
        if (pt && extUi.setStoragePolicyTitle && pt.textContent !== extUi.setStoragePolicyTitle) pt.textContent = extUi.setStoragePolicyTitle;
        if (pd && extUi.setStoragePolicyDesc && pd.textContent !== extUi.setStoragePolicyDesc) pd.textContent = extUi.setStoragePolicyDesc;
        const pol = autoExitOn ? 'auto' : storageGuard === 'off' ? 'off' : 'remind';
        const lbs = { off: extUi.optStorageOff || 'Off', remind: extUi.optStorageRemind || 'Remind Only', auto: extUi.optStorageAuto || 'Auto on Exit' };
        for (const b of polRow.querySelectorAll?.('button[data-ag-cs-storage-policy]') || []) {
          const p = ga(b, 'data-ag-cs-storage-policy'), act = p === pol;
          if (p && lbs[p] && b.textContent !== lbs[p]) b.textContent = lbs[p];
          setPressed(b, act); if (act) sa(b, 'data-active', '1'); else ra(b, 'data-active');
        }
      }

      // 5. 多卡片分组 + 主题按需显隐 + 父开关关闭联动态（homeGlow & convAura 归入背景光晕与涟漪）
      splitGroupIntoCards(rootEl, doc, 'appearance', [
        { id: 'aura', label: extUi.subSecAura || 'Theme & Layout', keys: ['palette', 'lightPreset', 'accentTone', 'cornerStyle', 'homeLayout', 'logoInk'] },
        { id: 'effects', label: extUi.subSecEffects || 'Background Glow & Ripple', keys: ['ambientIntensity', 'darkAuraStyle', 'darkAura', 'convAura', 'homeRipple', 'homeGlow', 'convRipple'] },
        { id: 'motion', label: extUi.subSecMotion || 'Motion & Performance', keys: ['performanceMode', 'motionLevel', 'ignoreReducedMotion', 'targetFps'] },
        { id: 'lang', label: extUi.subSecLang || 'Language', keys: ['language', 'hostLocalization'] },
      ]);
      splitGroupIntoCards(rootEl, doc, 'interaction', [
        { id: 'editor', label: extUi.subSecEditor || 'Composer & Reading', keys: ['composerRestyle', 'placeholderStyle', 'smoothCaret', 'scrollBottomMotion', 'linkTarget'] },
        { id: 'typo', label: extUi.subSecTypo || 'Typography', keys: ['chatFont', 'codeFont', 'codeLigatures'] },
        { id: 'chrome', label: extUi.subSecChrome || 'Sidebar & Mascot', keys: ['sidebarRestyle', 'sidebarCompact', 'sidebarNavFold', 'contextMenu', 'mascot'] },
      ]);
      if (theme === 'dark' || theme === 'light') {
        setRowHidden(qs(rootEl, '[data-ag-cs-row="lightPreset"]'), theme === 'dark');
        setRowHidden(qs(rootEl, '[data-ag-cs-row="darkAuraStyle"]'), theme === 'light');
        setRowHidden(qs(rootEl, '[data-ag-cs-row="darkAura"]'), theme === 'light');
      }
      for (const k of ['darkAuraStyle', 'darkAura', 'convAura']) setDimmed(qs(rootEl, `[data-ag-cs-row="${k}"]`), ambientOff);
      for (const k of ['ignoreReducedMotion', 'targetFps', 'scrollBottomMotion']) setDimmed(qs(rootEl, `[data-ag-cs-row="${k}"]`), motionOff);
      for (const k of ['sidebarCompact', 'sidebarNavFold']) setDimmed(qs(rootEl, `[data-ag-cs-row="${k}"]`), sbOff);
    });

    const prev = rootEl.__extBeta4Vals;
    if (prev) {
      if (prev.perfMode !== perfMode) {
        const bus = (win && win.__agPrismDomBus) || G.__agPrismDomBus;
        if (bus && typeof bus.applyPerformanceMode === 'function') bus.applyPerformanceMode(perfMode, doc, win);
        else if (doc?.documentElement) { try { if (doc.documentElement.dataset) doc.documentElement.dataset.agCsPerfMode = perfMode; } catch {} sa(doc.documentElement, 'data-ag-cs-perf-mode', perfMode); }
      }
      if (prev.ignoreRm !== ignoreRm) {
        const fn = (win && win.__agPrismApplyIgnoreReducedMotion) || G.__agPrismApplyIgnoreReducedMotion;
        if (typeof fn === 'function') fn(ignoreRm, doc, win);
      }
      if (prev.chatFont !== chatFont || prev.chatFontCustom !== chatFontCustom || prev.codeFont !== codeFont || prev.codeFontCustom !== codeFontCustom) {
        applyLiveFontPreview(win, doc, { chatFont, chatFontCustom, codeFont, codeFontCustom });
      }
      if (prev.telQuotaMode !== telQuotaMode || prev.telMetrics !== telMetrics) {
        if (doc?.documentElement) { sa(doc.documentElement, 'data-ag-cs-telemetry-quota', telQuotaMode); sa(doc.documentElement, 'data-ag-cs-telemetry-metrics', telMetrics); }
        const tel = (win && win.__agPrismTelemetry) || G.__agPrismTelemetry;
        if (tel && typeof tel.sync === 'function') {
          let curCfg = {}; try { curCfg = (win || G).__agPrism?.getState?.()?.cfg || {}; } catch {}
          try { tel.sync(Object.assign({}, curCfg, { telemetryQuotaMode: telQuotaMode, telemetryMetrics: telMetrics })); } catch {}
        }
      }
    }

    rootEl.__extBeta4Sig = extSig;
    rootEl.__extBeta4Vals = { perfMode, ignoreRm, chatFont, chatFontCustom, codeFont, codeFontCustom, telQuotaMode, telMetrics };
    return true;
  }

  function dispose(docOverride) {
    const doc = docOverride || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    try { doc.getElementById?.(STYLE_ID)?.remove?.(); } catch {}
    try { doc.getElementById?.(DATALIST_ID)?.remove?.(); } catch {}
    try { doc.querySelectorAll?.('[data-ag-cs-ext-owned="1"], [data-ag-cs-ext-custom]')?.forEach?.((n) => n.remove?.()); } catch {}
  }

  return { STYLE_ID, DATALIST_ID, PERF_MODES, CONV_AURA_MODES, QUOTA_MODES, TELEMETRY_METRICS, CHAT_FONT_MODES, sync, dispose };
});
