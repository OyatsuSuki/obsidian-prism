// Beta.4 设置面板独立扩展模块（Issue #98 自定义正文/代码字体 + Issue #101 忽略系统减弱动效 + 底栏指标定制）
// 严格遵循 0 HTML-sink 写入规范，按需挂载于 Ch9 设置面板，不挤占老文件棘轮
(function (root, factory) {
  const api = factory(root);
  if (root) root.__agPrismSettingsExtBeta4 = api;
  if (typeof window !== 'undefined' && window && window !== root) window.__agPrismSettingsExtBeta4 = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (G) {
  'use strict';

  const STYLE_ID = 'ag-prism-settings-ext-beta4-css', DATALIST_ID = 'ag-prism-local-fonts-list';
  const PERF_MODES = Object.freeze(['performance', 'balanced', 'quality']);
  const PERF_MODE_OPT_KEYS = Object.freeze({ performance: 'optPerfPerformance', balanced: 'optPerfBalanced', quality: 'optPerfQuality' });
  const QUOTA_MODES = Object.freeze(['compact', 'both']);
  const TELEMETRY_METRICS = Object.freeze(['auto', 'five', 'week', 'speed', 'cache', 'tokens', 'context']);
  const METRIC_OPT_KEYS = Object.freeze({ auto: 'optMetricAuto', five: 'optMetricFive', week: 'optMetricWeek', speed: 'optMetricSpeed', cache: 'optMetricCache', tokens: 'optMetricTokens', context: 'optMetricContext' });
  const CHAT_FONT_MODES = Object.freeze(['default', 'system-sans', 'noto-sans', 'inter', 'harmony', 'custom']);
  const CHAT_FONT_OPT_KEYS = Object.freeze({ default: 'optChatFontDefault', 'system-sans': 'optChatFontSystemSans', 'noto-sans': 'optChatFontNotoSans', inter: 'optChatFontInter', harmony: 'optChatFontHarmony', custom: 'optFontCustom' });
  const SEG_BTN_CLS = 'ag-cs-seg-btn data-[pressed]:bg-secondary data-[pressed]:text-foreground';
  const EXT_CSS = '.ag-cs-font-select{min-width:148px;max-width:210px;height:28px;padding:0 8px;border-radius:var(--ag-cs-r-sm,6px);border:1px solid var(--ag-cs-border-1);background-color:var(--ag-cs-tonal-2,#13161E);color:var(--foreground,#F2F2F5);font-size:12px;font-weight:500;outline:0;cursor:pointer}.ag-cs-font-select option{background-color:var(--ag-cs-tonal-2,#13161E);color:var(--foreground,#F2F2F5)}html[data-ag-cs-theme="light"] .ag-cs-font-select,html[data-ag-cs-theme="light"] .ag-cs-font-select option{background-color:#fff;color:#0F172A;border-color:rgba(15,23,42,.18)}.ag-cs-font-custom-box{margin:0 0 10px;padding:8px 10px;border-radius:8px;border:1px solid var(--ag-cs-border-1);background:var(--ag-cs-tonal-1);display:flex;flex-direction:column;gap:6px}.ag-cs-font-custom-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.ag-cs-font-input{flex:1 1 200px;min-width:140px;height:28px;padding:0 9px;border-radius:6px;border:1px solid var(--ag-cs-border-1);background:var(--ag-cs-tonal-0,rgba(0,0,0,.22));color:var(--foreground,#F2F2F5);font-size:12px;outline:0}html[data-ag-cs-theme="light"] .ag-cs-font-input{background:#fff;color:#0F172A;border-color:rgba(15,23,42,.18)}.ag-cs-font-input:focus,.ag-cs-font-act-btn:hover{border-color:var(--primary,#669DF6)}.ag-cs-font-act-btn{height:28px;padding:0 9px;border-radius:6px;border:1px solid var(--ag-cs-border-1);background:var(--ag-cs-tonal-3);color:var(--foreground,#F2F2F5);font-size:11.5px;font-weight:500;cursor:pointer;white-space:nowrap}html[data-ag-cs-theme="light"] .ag-cs-font-act-btn{background:#F1F5F9;color:#0F172A;border-color:rgba(15,23,42,.16)}.ag-cs-font-hint{font-size:11px;line-height:1.4;color:var(--muted-foreground,#94A3B8)}.ag-cs-font-hint[data-tone="warn"]{color:var(--warning,#F2B84B)}#ag-cs-settings-sec .divide-y>:not([hidden])~[data-ag-cs-row="telemetryQuotaMode"]::before{display:none!important}#ag-cs-settings-sec .divide-y>[data-ag-cs-row="telemetryQuotaMode"]:hover{background-color:transparent!important}.ag-cs-metric-wrap{padding:0 15px 13px}.ag-cs-metric-panel{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:9px;border:1px solid var(--_kb,var(--ag-cs-border-1));background:var(--_k1,var(--ag-cs-tonal-1));box-shadow:var(--_kw,none)}.ag-cs-metric-head{display:flex;flex-direction:column;gap:2px}#ag-cs-settings-sec .ag-cs-metric-head [data-k="t"]{font-size:12px;font-weight:600;color:var(--secondary-foreground)}#ag-cs-settings-sec .ag-cs-metric-head [data-k="d"]{font-size:11px;color:var(--muted-foreground);line-height:1.4}.ag-cs-metric-chips{display:flex;flex-wrap:wrap;gap:6px}.ag-cs-metric-chip{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px;border-radius:999px;border:1px solid var(--_kb,var(--ag-cs-border-1));background:var(--_k0,var(--ag-cs-tonal-1));color:var(--muted-foreground);font-size:11.5px;font-weight:500;cursor:pointer;transition:background .14s,border-color .14s,color .14s;font-variant-numeric:tabular-nums}.ag-cs-metric-chip::before{content:"";width:6px;height:6px;border-radius:999px;background:currentColor;opacity:.28;transition:opacity .14s,background .14s}.ag-cs-metric-chip:hover{color:var(--foreground);border-color:var(--ag-cs-border-2)}.ag-cs-metric-chip[aria-pressed="true"]{background:color-mix(in srgb,var(--primary,#669DF6) 16%,var(--_k2,#22232A));border-color:color-mix(in srgb,var(--primary,#669DF6) 52%,transparent);color:var(--foreground);font-weight:600;box-shadow:inset 0 1px 0 rgba(255,255,255,.1)}.ag-cs-metric-chip[aria-pressed="true"]::before{background:var(--primary,#669DF6);opacity:1;box-shadow:0 0 6px color-mix(in srgb,var(--primary,#669DF6) 65%,transparent)}html[data-ag-cs-theme="light"] .ag-cs-metric-chip{background:#fff;color:#475569;border-color:rgba(15,23,42,.13)}html[data-ag-cs-theme="light"] .ag-cs-metric-chip[aria-pressed="true"]{background:color-mix(in srgb,var(--primary,#2563EB) 12%,#fff);border-color:color-mix(in srgb,var(--primary,#2563EB) 48%,transparent);color:#0F172A}';

  const sa = (el, k, v = '') => el?.setAttribute?.(k, String(v));
  const ga = (el, k) => (el?.getAttribute ? el.getAttribute(k) : null);
  const ra = (el, k) => el?.removeAttribute?.(k);
  const qs = (el, s) => (el?.querySelector ? el.querySelector(s) : null);
  const qsa = (el, s) => (el?.querySelectorAll ? el.querySelectorAll(s) : []);
  const mk = (doc, tag, cls, txt) => { const el = doc.createElement(tag); if (cls) el.className = cls; if (txt != null) el.textContent = String(txt); return el; };
  const mkBtn = (doc, cls) => { const b = mk(doc, 'button', cls); b.type = 'button'; sa(b, 'type', 'button'); return b; };
  const setAct = (b, act) => { sa(b, 'aria-pressed', act ? 'true' : 'false'); if (act) sa(b, 'data-pressed'); else ra(b, 'data-pressed'); };
  const setHid = (el, hide) => { el.hidden = !!hide; if (hide) sa(el, 'hidden', ''); else ra(el, 'hidden'); };
  const getCurCfg = (win) => { try { return (win || G).__agPrism?.getState?.()?.cfg || {}; } catch { return {}; } };

  function getExtStrings(lang, baseUi) {
    const mod = G.__agPrismI18nExtBeta4 || (typeof window !== 'undefined' ? window.__agPrismI18nExtBeta4 : null);
    return typeof mod?.mergeIntoUiStrings === 'function' ? mod.mergeIntoUiStrings(baseUi, lang) : Object.assign({}, baseUi || {});
  }

  function ensureStyle(doc) {
    if (!doc?.head) return;
    let st = doc.getElementById?.(STYLE_ID) || null;
    if (!st) { st = mk(doc, 'style', '', EXT_CSS); st.id = STYLE_ID; doc.head.appendChild(st); }
    else if (st.textContent !== EXT_CSS) st.textContent = EXT_CSS;
  }

  function ensureLocalFontDatalist(doc, rootEl) {
    let dl = doc.getElementById?.(DATALIST_ID) || qs(rootEl, '#' + DATALIST_ID);
    if (!dl) { dl = mk(doc, 'datalist'); dl.id = DATALIST_ID; sa(dl, 'id', DATALIST_ID); (rootEl || doc.body || doc.documentElement).appendChild(dl); }
    return dl;
  }

  function populateDatalist(doc, dl, families) {
    if (!dl) return;
    while (dl.firstChild) dl.removeChild(dl.firstChild);
    for (const f of families) { const o = mk(doc, 'option'); o.value = f; sa(o, 'value', f); dl.appendChild(o); }
  }

  function readLiveCfg(ctx, key, fallback) {
    try { const v = ctx.effVal?.(key, ctx.lang); if (v != null) return v; } catch {}
    try { const cfg = getCurCfg(ctx.win); if (Object.prototype.hasOwnProperty.call(cfg, key)) return cfg[key]; } catch {}
    return fallback;
  }

  function applyLiveFontPreview(win, doc, patch) {
    const fc = win?.__agPrismFontCustomizer || G.__agPrismFontCustomizer;
    if (typeof fc?.applyCustomFonts === 'function') fc.applyCustomFonts(Object.assign({}, getCurCfg(win), patch), doc);
  }

  function createCustomFontBox(doc, kind, ctx) {
    const isCode = kind === 'code', customKey = isCode ? 'codeFontCustom' : 'chatFontCustom', modeKey = isCode ? 'codeFont' : 'chatFont';
    const box = mk(doc, 'div', 'ag-cs-font-custom-box'); sa(box, 'data-ag-cs-ext-custom', kind);
    const row = mk(doc, 'div', 'ag-cs-font-custom-row');
    const inp = mk(doc, 'input', 'ag-cs-font-input');
    inp.type = 'text'; inp.maxLength = 160; sa(inp, 'type', 'text'); sa(inp, 'maxlength', '160'); sa(inp, 'list', DATALIST_ID); sa(inp, 'data-ag-cs-ext-input', customKey);
    const loadBtn = mkBtn(doc, 'ag-cs-font-act-btn'); sa(loadBtn, 'data-ag-cs-ext-action', 'load-local-fonts');
    const resetBtn = mkBtn(doc, 'ag-cs-font-act-btn'); sa(resetBtn, 'data-ag-cs-ext-action', isCode ? 'reset-code-font' : 'reset-chat-font');
    const hint = mk(doc, 'div', 'ag-cs-font-hint'); sa(hint, 'data-ag-cs-ext-hint', kind); setHid(hint, true);
    row.appendChild(inp); row.appendChild(loadBtn); row.appendChild(resetBtn); box.appendChild(row); box.appendChild(hint);

    let saveTimer = null;
    const hideHint = () => { hint.textContent = ''; setHid(hint, true); ra(hint, 'data-tone'); };
    const commitInput = (immediate) => {
      const raw = String(inp.value || '').slice(0, 160);
      const fc = ctx.win?.__agPrismFontCustomizer || G.__agPrismFontCustomizer;
      const check = typeof fc?.sanitizeFontFamilyList === 'function' ? fc.sanitizeFontFamilyList(raw) : { hadRejected: false };
      if (check.hadRejected) {
        hint.textContent = (box.__extStrings || {}).fontSanitizedNotice || 'Unsafe characters stripped';
        sa(hint, 'data-tone', 'warn'); setHid(hint, false);
      } else if (ga(hint, 'data-tone') === 'warn') hideHint();
      applyLiveFontPreview(ctx.win, doc, { [modeKey]: 'custom', [customKey]: raw });
      const persist = () => ctx.saveSetting?.(customKey, raw);
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (immediate) persist(); else saveTimer = setTimeout(persist, 180);
    };
    inp.addEventListener('input', () => commitInput(false));
    inp.addEventListener('change', () => commitInput(true));

    loadBtn.addEventListener('click', async (ev) => {
      ev?.stopPropagation?.();
      const s = box.__extStrings || {}, fc = ctx.win?.__agPrismFontCustomizer || G.__agPrismFontCustomizer;
      hint.textContent = s.fontLocalLoading || 'Loading...'; ra(hint, 'data-tone'); setHid(hint, false);
      if (typeof fc?.listLocalFontFamilies !== 'function') { hint.textContent = s.fontLocalUnsupported || 'Unavailable'; return; }
      const res = await fc.listLocalFontFamilies(ctx.win);
      if (res?.ok) {
        populateDatalist(doc, ensureLocalFontDatalist(doc, box.__extRootEl), res.families);
        hint.textContent = String(s.fontLocalLoaded || 'Loaded {n}').replace('{n}', String(res.families.length));
      } else hint.textContent = res?.denied ? (s.fontLocalDenied || 'Permission declined') : (s.fontLocalUnsupported || 'Unavailable');
    });

    resetBtn.addEventListener('click', (ev) => {
      ev?.stopPropagation?.();
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      inp.value = ''; hideHint();
      applyLiveFontPreview(ctx.win, doc, { [modeKey]: 'default', [customKey]: '' });
      if (typeof ctx.saveSettingsBatch === 'function') ctx.saveSettingsBatch({ [modeKey]: 'default', [customKey]: '' });
      else { ctx.saveSetting?.(modeKey, 'default'); ctx.saveSetting?.(customKey, ''); }
      box.__extResync?.();
    });
    return { box, inp, loadBtn, resetBtn, hint };
  }

  function normPerfMode(raw) {
    const bus = G.__agPrismDomBus || (typeof window !== 'undefined' ? window.__agPrismDomBus : null);
    if (typeof bus?.normalizePerformanceMode === 'function') return bus.normalizePerformanceMode(raw);
    const low = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    return low === 'performance' || low === 'eco' ? 'performance' : low === 'quality' ? 'quality' : 'balanced';
  }

  function applyPerfMode(win, doc, val) {
    const bus = win?.__agPrismDomBus || G.__agPrismDomBus;
    if (typeof bus?.applyPerformanceMode === 'function') bus.applyPerformanceMode(val, doc, win);
    else if (doc?.documentElement) {
      try { if (doc.documentElement.dataset) doc.documentElement.dataset.agCsPerfMode = val; } catch {}
      sa(doc.documentElement, 'data-ag-cs-perf-mode', val);
    }
  }

  function applyIgnoreRm(win, doc, val) { (win?.__agPrismApplyIgnoreReducedMotion || G.__agPrismApplyIgnoreReducedMotion)?.(val, doc, win); }

  function applyTelQuota(win, doc, val) {
    if (doc?.documentElement) sa(doc.documentElement, 'data-ag-cs-telemetry-quota', val);
    const tel = win?.__agPrismTelemetry || G.__agPrismTelemetry;
    if (typeof tel?.sync === 'function') { try { tel.sync(Object.assign({}, getCurCfg(win), { telemetryQuotaMode: val })); } catch {} }
  }

  function createExtRowShell(doc, key, anchorRow, before, ctrlEl) {
    const row = mk(doc, 'div'); sa(row, 'data-ag-cs-row', key); sa(row, 'data-ag-cs-ext-owned', '1');
    const inner = mk(doc, 'div', 'py-2'), textCol = mk(doc, 'div', 'flex-1'), titleLine = mk(doc, 'div', 'ag-cs-settings-title-line');
    const tSpan = mk(doc, 'span'); sa(tSpan, 'data-k', 't');
    const dSpan = mk(doc, 'span', 'whitespace-pre-wrap'); sa(dSpan, 'data-k', 'd');
    titleLine.appendChild(tSpan); textCol.appendChild(titleLine); textCol.appendChild(dSpan);
    const ctrlWrap = mk(doc, 'div', 'shrink-0'); ctrlWrap.appendChild(ctrlEl);
    inner.appendChild(textCol); inner.appendChild(ctrlWrap); row.appendChild(inner);
    const parent = anchorRow.parentElement, refNode = before ? anchorRow : anchorRow.nextSibling;
    if (refNode && parent.insertBefore) parent.insertBefore(row, refNode); else parent.appendChild(row);
    return row;
  }

  function ensurePerformanceModeRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="performanceMode"]');
    if (row) return row;
    const motionRow = qs(rootEl, '[data-ag-cs-row="motionLevel"]');
    if (!motionRow?.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group'); sa(grp, 'role', 'group');
    row = createExtRowShell(doc, 'performanceMode', motionRow, true, grp);
    for (const val of PERF_MODES) {
      const btn = mkBtn(doc, SEG_BTN_CLS);
      sa(btn, 'data-ag-cs-ext-key', 'performanceMode'); sa(btn, 'data-ag-cs-ext-val', JSON.stringify(val)); sa(btn, 'data-ag-cs-ext-perf', val);
      btn.addEventListener('click', (ev) => { ev?.stopPropagation?.(); applyPerfMode(ctx.win, doc, val); ctx.saveSetting?.('performanceMode', val); row.__extResync?.(); });
      grp.appendChild(btn);
    }
    return row;
  }

  function ensureSwitchRow(rootEl, doc, key, anchorKey, onPick, options = [[true, 'on'], [false, 'off']]) {
    let row = qs(rootEl, `[data-ag-cs-row="${key}"]`);
    if (row) return row;
    const anchor = qs(rootEl, `[data-ag-cs-row="${anchorKey}"]`);
    if (!anchor?.parentElement) return null;
    const grp = mk(doc, 'div', 'ag-cs-seg-group');
    sa(grp, 'role', 'group'); sa(grp, 'data-ui-kind', 'switch'); sa(grp, 'data-switch-on', '0');
    const thumb = mk(doc, 'span', 'ag-cs-switch-thumb'); sa(thumb, 'aria-hidden', 'true'); grp.appendChild(thumb);
    row = createExtRowShell(doc, key, anchor, false, grp);
    for (const [val, roleTag] of options) {
      const btn = mkBtn(doc, SEG_BTN_CLS);
      sa(btn, 'data-ag-cs-ext-key', key); sa(btn, 'data-ag-cs-ext-val', JSON.stringify(val)); sa(btn, 'data-ag-cs-ext-role', roleTag);
      btn.addEventListener('click', (ev) => { ev?.stopPropagation?.(); onPick(val, row); });
      grp.appendChild(btn);
    }
    return row;
  }

  function syncRowHead(row, title, desc, resyncNow) {
    row.__extResync = resyncNow;
    const tEl = qs(row, '[data-k="t"]'), dEl = qs(row, '[data-k="d"]');
    if (tEl && tEl.textContent !== title) tEl.textContent = title;
    if (dEl && dEl.textContent !== desc) dEl.textContent = desc;
  }

  function syncSwitchRow(row, key, val, dimmed, title, desc, extUi, resyncNow) {
    if (!row) return;
    syncRowHead(row, title, desc, resyncNow);
    if (row.style) row.style.opacity = dimmed ? '0.55' : '';
    if (dimmed) sa(row, 'data-ag-cs-dimmed', '1'); else ra(row, 'data-ag-cs-dimmed');
    const grp = qs(row, '.ag-cs-seg-group');
    if (!grp) return;
    sa(grp, 'data-switch-on', val ? '1' : '0');
    for (const b of qsa(grp, `button[data-ag-cs-ext-key="${key}"]`)) {
      const isOn = ga(b, 'data-ag-cs-ext-role') === 'on', lbl = isOn ? (extUi.onLabel || 'On') : (extUi.offLabel || 'Off'), act = isOn === val;
      if (b.textContent !== lbl) b.textContent = lbl;
      setAct(b, act); b.tabIndex = act ? -1 : 0; sa(b, 'tabindex', act ? '-1' : '0');
    }
  }

  function ensureChatFontRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="chatFont"]');
    if (row) return row;
    const codeRow = qs(rootEl, '[data-ag-cs-row="codeFont"]');
    if (!codeRow?.parentElement) return null;
    const sel = mk(doc, 'select', 'ag-cs-font-select'); sa(sel, 'data-ag-cs-ext-select', 'chatFont');
    for (const m of CHAT_FONT_MODES) { const o = mk(doc, 'option'); o.value = m; sa(o, 'value', m); sel.appendChild(o); }
    const customUi = createCustomFontBox(doc, 'chat', ctx); customUi.box.__extRootEl = rootEl;
    row = createExtRowShell(doc, 'chatFont', codeRow, true, sel);
    sel.addEventListener('change', () => {
      const val = String(sel.value || 'default');
      applyLiveFontPreview(ctx.win, doc, { chatFont: val, chatFontCustom: String(customUi.inp.value || '') });
      ctx.saveSetting?.('chatFont', val); row.__extResync?.();
    });
    row.appendChild(customUi.box); row.__extCustomUi = customUi; row.__extSelect = sel;
    return row;
  }

  function ensureCodeFontCustomExtension(rootEl, doc, ctx) {
    const codeRow = qs(rootEl, '[data-ag-cs-row="codeFont"]');
    if (!codeRow) return null;
    const grp = qs(codeRow, '.ag-cs-seg-group');
    let customBtn = grp ? qs(grp, 'button[data-ag-cs-code-custom="1"]') : null;
    if (grp && !customBtn) {
      customBtn = mkBtn(doc, SEG_BTN_CLS);
      sa(customBtn, 'data-ag-cs-key', 'codeFont'); sa(customBtn, 'data-ag-cs-val', '"custom"');
      sa(customBtn, 'data-ag-cs-code-custom', '1'); sa(customBtn, 'data-ag-cs-ext-owned', '1'); sa(customBtn, 'aria-pressed', 'false');
      customBtn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        for (const s of qsa(grp, 'button[data-ag-cs-key="codeFont"]')) { const cur = s === customBtn; s.__agOn = cur; setAct(s, cur); }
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
    if (typeof rawMetrics === 'string' && rawMetrics.trim()) {
      for (const tok of rawMetrics.toLowerCase().split(',')) { const k = tok.trim(); if (TELEMETRY_METRICS.includes(k)) out.add(k); }
    }
    if (!out.size) {
      if (quotaMode === 'both') { out.add('five'); out.add('week'); } else out.add('auto');
      out.add('cache'); out.add('context');
    }
    return out;
  }
  const serializeMetrics = (set) => TELEMETRY_METRICS.filter((k) => set.has(k)).join(',');

  function ensureTelemetryQuotaModeRow(rootEl, doc, ctx) {
    let row = qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]');
    if (row) return row;
    const telRow = qs(rootEl, '[data-ag-cs-row="telemetryModule"]');
    if (!telRow?.parentElement) return null;
    row = mk(doc, 'div'); sa(row, 'data-ag-cs-row', 'telemetryQuotaMode'); sa(row, 'data-ag-cs-ext-owned', '1');
    const wrap = mk(doc, 'div', 'ag-cs-metric-wrap'), panel = mk(doc, 'div', 'ag-cs-metric-panel'), head = mk(doc, 'div', 'ag-cs-metric-head');
    const tSpan = mk(doc, 'span'), dSpan = mk(doc, 'span', 'whitespace-pre-wrap'); sa(tSpan, 'data-k', 't'); sa(dSpan, 'data-k', 'd');
    head.appendChild(tSpan); head.appendChild(dSpan);
    const chips = mk(doc, 'div', 'ag-cs-metric-chips'); sa(chips, 'data-ag-cs-metric-chips', '1');
    for (const mid of TELEMETRY_METRICS) {
      const btn = mkBtn(doc, 'ag-cs-metric-chip');
      sa(btn, 'data-ag-cs-ext-key', 'telemetryMetrics'); sa(btn, 'data-ag-cs-ext-metric', mid); sa(btn, 'aria-pressed', 'false');
      btn.addEventListener('click', (ev) => {
        ev?.stopPropagation?.();
        const curRaw = String(readLiveCfg(ctx, 'telemetryMetrics', '') || ''), curQm = readLiveCfg(ctx, 'telemetryQuotaMode', 'compact') === 'both' ? 'both' : 'compact';
        const nextSet = resolveEffectiveMetrics(curRaw, curQm), wasOn = nextSet.has(mid);
        if (mid === 'auto') {
          if (wasOn) { nextSet.delete('auto'); if (!nextSet.size) nextSet.add('context'); }
          else { nextSet.add('auto'); nextSet.delete('five'); nextSet.delete('week'); }
        } else if (mid === 'five' || mid === 'week') {
          nextSet.delete('auto'); if (wasOn) nextSet.delete(mid); else nextSet.add(mid); if (!nextSet.size) nextSet.add('context');
        } else {
          if (wasOn) { if (nextSet.size <= 1) return; nextSet.delete(mid); } else nextSet.add(mid);
        }
        const nextMetrics = serializeMetrics(nextSet), nextQm = !nextSet.has('auto') && nextSet.has('five') && nextSet.has('week') ? 'both' : 'compact';
        if (doc?.documentElement) { sa(doc.documentElement, 'data-ag-cs-telemetry-metrics', nextMetrics); sa(doc.documentElement, 'data-ag-cs-telemetry-quota', nextQm); }
        const tel = ctx.win?.__agPrismTelemetry || G.__agPrismTelemetry;
        if (typeof tel?.sync === 'function') {
          const curCfg = Object.assign({ telemetryModule: readLiveCfg(ctx, 'telemetryModule', 'auto') }, getCurCfg(ctx.win));
          try { tel.sync(Object.assign(curCfg, { telemetryMetrics: nextMetrics, telemetryQuotaMode: nextQm })); } catch {}
        }
        if (typeof ctx.saveSettingsBatch === 'function') ctx.saveSettingsBatch({ telemetryMetrics: nextMetrics, telemetryQuotaMode: nextQm });
        else { ctx.saveSetting?.('telemetryMetrics', nextMetrics); ctx.saveSetting?.('telemetryQuotaMode', nextQm); }
        row.__extResync?.();
      });
      chips.appendChild(btn);
    }
    panel.appendChild(head); panel.appendChild(chips); wrap.appendChild(panel); row.appendChild(wrap);
    const parent = telRow.parentElement;
    if (telRow.nextSibling && parent.insertBefore) parent.insertBefore(row, telRow.nextSibling); else parent.appendChild(row);
    return row;
  }

  function sync(rootEl, rawCtx) {
    if (!rootEl || ga(rootEl, 'data-body-built') !== '1') return false;
    const doc = rawCtx?.doc || rootEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return false;
    const win = rawCtx?.win || doc.defaultView || (typeof window !== 'undefined' ? window : G);
    const lang = rawCtx?.lang || ga(rootEl, 'data-ag-cs-lang') || 'en';
    const extUi = getExtStrings(lang, rawCtx?.ui);
    const ctx = Object.assign({}, rawCtx || {}, { doc, win, lang, ui: extUi });
    const runMut = typeof ctx.runGuardedMut === 'function' ? ctx.runGuardedMut : (fn) => fn();

    const perfMode = normPerfMode(readLiveCfg(ctx, 'performanceMode', 'balanced'));
    const rawIgRm = readLiveCfg(ctx, 'ignoreReducedMotion', false);
    const ignoreRm = rawIgRm === true || rawIgRm === 'on' || rawIgRm === 'true';
    const motionOff = readLiveCfg(ctx, 'motionLevel', 'ultra') === 'off';
    const homeLayoutOff = readLiveCfg(ctx, 'homeLayout', 'studio') === 'off';
    const homeGlow = readLiveCfg(ctx, 'homeGlow', true) !== false;
    const chatFont = String(readLiveCfg(ctx, 'chatFont', 'default') || 'default');
    const chatFontCustom = String(readLiveCfg(ctx, 'chatFontCustom', '') || '');
    const codeFont = String(readLiveCfg(ctx, 'codeFont', 'default') || 'default');
    const codeFontCustom = String(readLiveCfg(ctx, 'codeFontCustom', '') || '');
    const telOff = readLiveCfg(ctx, 'telemetryModule', 'auto') === 'off';
    const telQuotaMode = readLiveCfg(ctx, 'telemetryQuotaMode', 'compact') === 'both' ? 'both' : 'compact';
    const rawPart = readLiveCfg(ctx, 'projectPartitions', 'off');
    const partOn = rawPart === 'on' || rawPart === true;
    const telMetrics = String(readLiveCfg(ctx, 'telemetryMetrics', '') || '').trim();

    const extSig = `${lang}|${perfMode}|${ignoreRm ? 1 : 0}|${motionOff ? 1 : 0}|${homeLayoutOff ? 1 : 0}|${homeGlow ? 1 : 0}|${chatFont}|${chatFontCustom}|${codeFont}|${codeFontCustom}|${telOff ? 1 : 0}|${telQuotaMode}|${telMetrics}|${partOn ? 1 : 0}`;
    if (
      rootEl.__extBeta4Sig === extSig &&
      qs(rootEl, '[data-ag-cs-row="performanceMode"]') &&
      qs(rootEl, '[data-ag-cs-row="ignoreReducedMotion"]') &&
      (!qs(rootEl, '[data-ag-cs-row="homeRipple"]') || qs(rootEl, '[data-ag-cs-row="homeGlow"]')) &&
      qs(rootEl, '[data-ag-cs-row="chatFont"]') &&
      qs(rootEl, 'button[data-ag-cs-code-custom="1"]') &&
      (!qs(rootEl, '[data-ag-cs-row="telemetryModule"]') || qs(rootEl, '[data-ag-cs-row="telemetryQuotaMode"]')) &&
      (!qs(rootEl, '[data-ag-cs-row="sidebarNavFold"]') || qs(rootEl, '[data-ag-cs-row="projectPartitions"]'))
    ) return true;

    const resyncNow = () => { rootEl.__extBeta4Sig = ''; sync(rootEl, ctx); };
    const savePick = (k, fn) => (val, row) => { fn?.(val); ctx.saveSetting?.(k, val); row.__extResync?.(); };

    runMut(() => {
      ensureStyle(doc);
      // 0. 性能模式
      const perfRow = ensurePerformanceModeRow(rootEl, doc, ctx);
      if (perfRow) {
        syncRowHead(perfRow, extUi.setPerformanceModeTitle || 'Performance Mode', extUi.setPerformanceModeDesc || '', resyncNow);
        for (const b of qsa(qs(perfRow, '.ag-cs-seg-group'), 'button[data-ag-cs-ext-key="performanceMode"]')) {
          const val = ga(b, 'data-ag-cs-ext-perf') || 'balanced', lbl = (PERF_MODE_OPT_KEYS[val] && extUi[PERF_MODE_OPT_KEYS[val]]) || val;
          if (b.textContent !== lbl) b.textContent = lbl;
          setAct(b, val === perfMode);
        }
      }
      // 1. 忽略系统减弱动效 / 首页底部光晕 / 项目分区
      syncSwitchRow(ensureSwitchRow(rootEl, doc, 'ignoreReducedMotion', 'motionLevel', savePick('ignoreReducedMotion', (v) => applyIgnoreRm(ctx.win, doc, v))), 'ignoreReducedMotion', ignoreRm, motionOff, extUi.setIgnoreReducedMotionTitle || 'Ignore System Reduced Motion', extUi.setIgnoreReducedMotionDesc || '', extUi, resyncNow);
      syncSwitchRow(ensureSwitchRow(rootEl, doc, 'homeGlow', 'homeRipple', savePick('homeGlow')), 'homeGlow', homeGlow, motionOff || homeLayoutOff, extUi.setHomeGlowTitle || 'Home Horizon Glow', extUi.setHomeGlowDesc || '', extUi, resyncNow);
      syncSwitchRow(ensureSwitchRow(rootEl, doc, 'projectPartitions', 'sidebarNavFold', savePick('projectPartitions'), [['on', 'on'], ['off', 'off']]), 'projectPartitions', partOn, false, extUi.setProjectPartitionsLabel || 'Project Partitions', extUi.setProjectPartitionsDesc || '', extUi, resyncNow);

      // 2. 会话正文字体 & 代码等宽字体自定义扩展
      const syncCustomBox = (cUi, show, val, ph) => {
        if (!cUi) return;
        cUi.box.__extStrings = extUi; cUi.box.__extResync = resyncNow;
        setHid(cUi.box, !show);
        if (cUi.box.style) cUi.box.style.display = show ? 'flex' : 'none';
        if (doc.activeElement !== cUi.inp && cUi.inp.value !== val) cUi.inp.value = val;
        sa(cUi.inp, 'placeholder', ph);
        cUi.loadBtn.textContent = extUi.btnLoadLocalFonts || 'Load Local Fonts';
        cUi.resetBtn.textContent = extUi.btnResetFontDefault || 'Reset Default';
      };
      const chatRow = ensureChatFontRow(rootEl, doc, ctx);
      if (chatRow) {
        syncRowHead(chatRow, extUi.setChatFontTitle || 'Chat Body Font', extUi.setChatFontDesc || '', resyncNow);
        const sel = chatRow.__extSelect;
        if (sel) {
          for (const opt of sel.children || []) { const lbl = (CHAT_FONT_OPT_KEYS[opt.value] && extUi[CHAT_FONT_OPT_KEYS[opt.value]]) || opt.value; if (opt.textContent !== lbl) opt.textContent = lbl; }
          const safeMode = CHAT_FONT_MODES.includes(chatFont) ? chatFont : 'default'; if (sel.value !== safeMode) sel.value = safeMode;
        }
        syncCustomBox(chatRow.__extCustomUi, chatFont === 'custom', chatFontCustom, extUi.chatFontCustomPlaceholder || 'Font family names, comma-separated');
      }
      const codeExt = ensureCodeFontCustomExtension(rootEl, doc, ctx);
      if (codeExt) {
        codeExt.codeRow.__extResync = resyncNow;
        if (codeExt.customBtn) {
          const lbl = extUi.optFontCustom || 'Custom';
          if (codeExt.customBtn.textContent !== lbl) codeExt.customBtn.textContent = lbl;
          setAct(codeExt.customBtn, codeFont === 'custom');
        }
        syncCustomBox(codeExt.customUi, codeFont === 'custom', codeFontCustom, extUi.codeFontCustomPlaceholder || 'Monospace font families, comma-separated');
      }
      // 4. 底栏显示指标自由定制（紧随 telemetryModule 下方，关闭时自动隐藏）
      const qmRow = ensureTelemetryQuotaModeRow(rootEl, doc, ctx);
      if (qmRow) {
        syncRowHead(qmRow, extUi.setTelemetryMetricsTitle || 'Footer Bar Metrics', extUi.setTelemetryMetricsDesc || '', resyncNow);
        setHid(qmRow, telOff);
        if (telOff) sa(qmRow, 'data-ag-cs-dimmed', '1'); else ra(qmRow, 'data-ag-cs-dimmed');
        if (qmRow.style) qmRow.style.display = telOff ? 'none' : '';
        const effSet = resolveEffectiveMetrics(telMetrics, telQuotaMode);
        for (const b of qsa(qmRow, 'button[data-ag-cs-ext-metric]')) {
          const mid = ga(b, 'data-ag-cs-ext-metric'), lbl = (METRIC_OPT_KEYS[mid] && extUi[METRIC_OPT_KEYS[mid]]) || mid;
          if (b.textContent !== lbl) b.textContent = lbl;
          setAct(b, effSet.has(mid));
        }
      }
    });

    const p = rootEl.__extBeta4Vals;
    if (p) {
      if (p.p !== perfMode) applyPerfMode(win, doc, perfMode);
      if (p.i !== ignoreRm) applyIgnoreRm(win, doc, ignoreRm);
      if (p.cf !== chatFont || p.cfc !== chatFontCustom || p.kf !== codeFont || p.kfc !== codeFontCustom) applyLiveFontPreview(win, doc, { chatFont, chatFontCustom, codeFont, codeFontCustom });
      if (p.q !== telQuotaMode) applyTelQuota(win, doc, telQuotaMode);
    }
    rootEl.__extBeta4Sig = extSig;
    rootEl.__extBeta4Vals = { p: perfMode, i: ignoreRm, cf: chatFont, cfc: chatFontCustom, kf: codeFont, kfc: codeFontCustom, q: telQuotaMode };
    return true;
  }

  function dispose(docOverride) {
    const doc = docOverride || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;
    try { doc.getElementById?.(STYLE_ID)?.remove?.(); } catch {}
    try { doc.getElementById?.(DATALIST_ID)?.remove?.(); } catch {}
    try { for (const n of qsa(doc, '[data-ag-cs-ext-owned="1"], [data-ag-cs-ext-custom]')) n.remove?.(); } catch {}
  }

  return { STYLE_ID, DATALIST_ID, PERF_MODES, QUOTA_MODES, TELEMETRY_METRICS, CHAT_FONT_MODES, sync, dispose };
});
