// Channel 13: Obsidian Prism Telemetry Bar & Dual-Style Popover (classic vial card / native 2-col)
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;

 const BAR_ID = 'ag-prism-pulse-bar', NATIVE_ATTR = 'data-ag-prism-native-telemetry';
 const TRIG_SEL = '[data-testid="context-usage-indicator"]', FOOT_SEL = '.agy-composer-footer';
 const SUB_SEL = '[data-testid="subagent-tab-conversation"],[data-testid="side-question-tab-conversation"],[data-testid="side-question-panel"]';
 const PANE_SEL = `${SUB_SEL},[data-testid="conversation-view"],[data-tiling-pane]`;
 const RUN_SEL = '[data-testid="agent-input-box"] [data-testid="input-cancel-button"],[data-testid="agent-input-box"] [data-testid="stop-button"]';
 const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
 const KEYS = ['title', 'speed', 'peak', 'avg', 'cum', 'ttft', 'cache', 'cacheShort', 'tokens', 'tokShort', 'outThink', 'subagents', 'openTip'];
 const pack = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
 const I18N = {
  'zh-CN': pack(['Prism 实时遥测', '生成速度', '峰值', '均值', '累计', '首字延迟 (TTFT)', '缓存命中', '缓存', '会话用量', 'tok', '输出 / 思考', '子代理分摊', '点击打开上下文与用量详情']),
  en: pack(['Prism Live Telemetry', 'Output Speed', 'peak', 'avg', 'avg', 'Time to First Token', 'Cache Hit', 'Cache', 'Session Tokens', 'tok', 'Output / Think', 'Subagent Share', 'Click for Context & Usage details']),
  ja: pack(['Prism ライブ計測', '生成速度', '最大', '平均', '累計', '初回トークン (TTFT)', 'キャッシュ率', 'キャッシュ', 'セッション合計', 'tok', '出力 / 思考', 'サブエージェント', 'クリックでコンテキスト・使用量を表示']),
  de: pack(['Prism Live-Telemetrie', 'Ausgaberate', 'Spitze', 'Ø', 'ges.', 'Zeit bis 1. Token', 'Cache-Treffer', 'Cache', 'Sitzungs-Token', 'tok', 'Ausgabe / Denken', 'Subagenten-Anteil', 'Klicken für Kontext- & Nutzungsdetails']),
 };

  const resolveLang = (raw) => {
   const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
   if (!s || s === 'auto') {
    const dl = typeof document !== 'undefined' ? document.documentElement?.getAttribute?.('data-ag-cs-lang') : '';
    const v = dl && dl !== 'auto' ? dl : (typeof navigator !== 'undefined' ? navigator.language : '');
    return v ? resolveLang(v) : 'en';
   }
   return /^(?:zh|yue)/.test(s) ? 'zh-CN' : /^(?:ja|jp)/.test(s) ? 'ja' : /^de/.test(s) ? 'de' : 'en';
  };
 const getStrings = (lang) => I18N[resolveLang(lang)] || I18N.en;
 const parseMetricsPref = (raw) => {
  const s = String(raw || '').trim().toLowerCase(), out = [];
  if (!s || s === 'auto') return ['speed', 'cache'];
  for (const p of s.split(/[\s,;|]+/).filter(Boolean)) {
   if (p === 'auto') for (const x of ['speed', 'cache']) { if (!out.includes(x)) out.push(x); }
   else if ((p === 'speed' || p === 'cache' || p === 'tokens') && !out.includes(p)) out.push(p);
  }
  return out.length ? out : ['speed', 'cache'];
 };
 const formatCompactTokens = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '';
  if (v >= 1e9) return `${(v / 1e9).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2).replace(/\.?0+$/, '')}M`;
  return v >= 1e3 ? `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}K` : String(Math.round(v));
 };
 const formatTtft = (sec) => { const v = Number(sec); return Number.isFinite(v) && v > 0 ? (v < 1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(2).replace(/0$/, '')}s`) : ''; };
 const formatTps = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? (n >= 100 ? `${Math.round(n)} tok/s` : `${n.toFixed(1)} tok/s`) : ''; };
 const formatPct = (r) => { const n = Number(r); return Number.isFinite(n) && n >= 0 ? `${Math.min(100, Math.max(0, n <= 1 ? n * 100 : n)).toFixed(1).replace(/\.0$/, '')}%` : ''; };
 const posNum = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : null; };
 const pickDisplayTps = (sp) => {
  if (!sp || typeof sp !== 'object') return null;
  const rec = posNum(sp.recentSustainedTps) ?? posNum(sp.windowTps) ?? posNum(sp.sustainedTps);
  if (rec !== null) return rec;
  const lat = posNum(sp.latestTps), avg = posNum(sp.sessionTps) ?? posNum(sp.tps);
  return lat !== null ? (avg !== null && ((sp.latestShortSample && lat > avg * 1.8) || (lat > 260 && lat > avg * 2)) ? avg : lat) : avg;
 };
 const cacheWarnLevel = (c) => (!c?.latestBreak ? '' : Number.isFinite(Number(c.latestHitRate)) && Number(c.latestHitRate) < 0.45 ? '2' : '1');
 const pickDisplayPeakTps = (sp) => {
  if (!sp || typeof sp !== 'object') return null;
  const pk = posNum(sp.sustainedPeakTps);
  if (pk !== null) return pk;
  const raw = posNum(sp.peakTps);
  if (raw === null || raw > 360) return null;
  const base = posNum(sp.sustainedTps) ?? posNum(sp.tps);
  return base !== null && raw > Math.max(260, base * 2.5) ? null : raw;
 };
 const readNativeContextPct = (doc, snap, trig = null) => {
  const btn = trig || doc?.querySelector?.(TRIG_SEL);
  if (btn) {
   const m = `${btn.getAttribute?.('aria-label') || ''} ${btn.textContent || ''}`.match(/(\d+(?:\.\d+)?)\s*%/);
   if (m && Number.isFinite(Number(m[1]))) return Number(m[1]);
  }
  const ctx = snap?.speed?.context, raw = ctx?.usedPercent ?? ctx?.pct ?? (ctx?.usedFraction != null ? Number(ctx.usedFraction) * 100 : (ctx?.ratio != null ? Number(ctx.ratio) * 100 : null));
  return raw != null && Number.isFinite(Number(raw)) ? Number(raw) : null;
 };
 const activeConvId = (win, doc) => {
  try {
   const href = String(win?.location?.href || ''), m = String(win?.location?.pathname || href).split(/[?#]/)[0].match(UUID_RE) || href.match(UUID_RE);
   if (m) return m[0];
  } catch {}
  try {
   const sel = doc?.querySelector?.('[data-testid="conversation-row-sidebar"][data-selected="true"]');
   const m = (sel?.getAttribute?.('data-conversation-id') || sel?.getAttribute?.('data-cascade-id') || '').match(UUID_RE);
   if (m) return m[0];
  } catch {}
  return null;
 };
 const convIdForEl = (win, doc, el) => {
  if (el) {
   const pane = el.closest?.(PANE_SEL) || el;
   const readId = (n) => (n?.getAttribute?.('data-cascade-id') || n?.getAttribute?.('data-conversation-id') || '').match(UUID_RE)?.[0] || null;
   const hit = readId(pane) || readId(pane.querySelector?.('[data-cascade-id],[data-conversation-id]'));
   if (hit) return hit;
   if (el.closest?.('[data-testid="subagent-tab-conversation"]')) {
    try { const m = String(win?.location?.search || '').match(/tab=[^&]*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i); if (m) return m[1]; } catch {}
   }
  }
  return activeConvId(win, doc);
 };
 const NO_TR = [['translate', 'no'], ['data-ag-no-i18n', ''], ['data-ag-owned', '1'], ['data-ag-localization-skip', 'true'], ['data-no-translate', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1']];
 const markNoTr = (el) => { if (el?.setAttribute) for (const [k, v] of NO_TR) el.setAttribute(k, v); return el; };
 const listEls = (n, s) => { if (!n) return []; const a = typeof n.querySelectorAll === 'function' ? Array.from(n.querySelectorAll(s) || []) : []; if (a.length) return a; const o = n.querySelector?.(s); return o ? [o] : []; };
 const isExp = (t) => Boolean(t && (t.getAttribute?.('aria-expanded') === 'true' || t.hasAttribute?.('data-popup-open')));
 const isClosingPop = (el) => Boolean(el && (el.hasAttribute?.('data-ending-style') || el.hasAttribute?.('data-closed')));
 const findNativePopover = (doc) => {
  if (!doc) return null;
  const trigs = listEls(doc, TRIG_SEL);
  if (!trigs.length) return null;
  let expTrig = null;
  for (const t of trigs) {
   if (isExp(t) && !expTrig) expTrig = t;
   const cid = t.getAttribute?.('aria-controls'), byId = cid ? doc.getElementById?.(cid) : null;
   if (byId && byId.isConnected !== false && !isClosingPop(byId)) return { popover: byId, trigger: t };
  }
  if (!expTrig) return null;
  for (const el of listEls(doc, '[role="dialog"],.agy-overlay[data-open],[data-base-ui-portal] [data-open],[data-side][data-open]')) {
   if (!el || isClosingPop(el) || el.hasAttribute?.('data-ag-cs-settings-dlg') || el.getAttribute?.('data-testid') === 'model-selector-panel') continue;
   const txt = String(el.textContent || '');
   if (/% used|Instructions and tools|上下文窗口|Context window|コンテキストウィンドウ|Kontextfenster/i.test(txt) || (/% left/i.test(txt) && /Context|上下文|コンテキスト|Kontext/i.test(txt))) return { popover: el, trigger: expTrig };
  }
  return null;
 };
  const SHADOW_CSS = ':host{display:inline-flex;align-items:center;flex:none;min-width:0;margin-left:auto;font:11.5px/1 var(--font-sans,system-ui,-apple-system,sans-serif);user-select:none}:host([hidden]){display:none!important}.bar{appearance:none;border:1px solid #0000;background:#0000;color:var(--muted-foreground,#FFFFFF9E);height:24px;padding:0 7px;border-radius:7px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;font:inherit;font-variant-numeric:tabular-nums;white-space:nowrap;transition:background-color .14s,border-color .14s,color .14s}.bar:hover{background:var(--ag-cs-hover-wash,#FFFFFF12);border-color:var(--ag-cs-border-1,#FFFFFF1A);color:var(--foreground,#FFFFFFEB)}.bar:focus-visible{outline:1.5px solid var(--primary,#669DF6);outline-offset:1px}.item{display:inline-flex;align-items:baseline;gap:3px}.val{font-family:var(--ag-cs-mono-stack,ui-monospace,Menlo,monospace);font-weight:500;color:var(--foreground,#FFFFFFE0)}.item[data-warn="1"] .val{color:var(--warning,#F2B84B)}.item[data-warn="2"] .val{color:var(--error,#F87171)}.lbl{opacity:.76;font-size:11px}.sep{width:2px;height:2px;border-radius:999px;background:currentColor;opacity:.45;flex:none}';
 const LAY_ATTRS = ['data-ag-prism-popover-2col', 'data-ag-prism-popover-inner', 'data-ag-prism-usage-col'];

 function createTelemetryController(opts = {}) {
  const win = opts.win || (typeof window !== 'undefined' ? window : G), doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const gen = (Number(win?.__agPrismTelGen || 0) || 0) + 1;
  if (win) { try { win.__agPrismTelGen = gen; } catch {} }
  let cfg = { telemetryModule: 'auto', telemetryMetrics: 'auto', telemetryPopoverStyle: 'classic', language: 'auto' };
  let latestSnap = null, destroyed = false, pollTm = 0, inflight = null, inflightCid = null, reqSeq = 0, lastCid = null;
  let unsubBus = null, mutObs = null, popQueued = false, classicCard = null, activeClassicFooter = null;
  const snapMap = new Map(), tuMap = new Map(), footMap = new Map(), trigMap = new Map();
  const isStale = () => destroyed || Boolean(win && win.__agPrismTelGen && win.__agPrismTelGen !== gen);
  const guardLive = () => { if (!isStale()) return true; if (!destroyed) destroy(); return false; };
  const mk = (t, c, x) => { const e = doc.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
  const capSet = (m, k, v, max) => { if (m.size >= max && !m.has(k)) m.delete(m.keys().next().value); m.set(k, v); };
  const bindEv = (el, add, ps) => { const fn = el && (add ? el.addEventListener : el.removeEventListener); if (typeof fn === 'function') for (const [e, h, c] of ps) { try { fn.call(el, e, h, c); } catch {} } };
  const clrTm = (id) => { if (id) clearTimeout(id); return 0; };
  const isOff = () => cfg.telemetryModule === 'off' || cfg.telemetryModule === false;
  const isClassicStyle = () => cfg.telemetryPopoverStyle !== 'native';
  const isHome = () => Boolean(doc?.querySelector?.('.agy-home') && !doc?.querySelector?.(`[data-testid="conversation-view"],${SUB_SEL}`));
  const isStream = () => Boolean(doc?.querySelector?.(RUN_SEL));
  const snapFor = (el) => { const k = String(convIdForEl(win, doc, el) || '').toLowerCase(); return (k && snapMap.get(k)) || latestSnap; };
  const trigFor = (f) => f?.querySelector?.(TRIG_SEL) || f?.closest?.(PANE_SEL)?.querySelector?.(TRIG_SEL) || doc?.querySelector?.(TRIG_SEL) || null;
  const rememberSnap = (cid, snap) => {
   latestSnap = snap;
   const k = String(cid || snap?.speed?.conversationId || '').toLowerCase();
   if (!k) return;
   capSet(snapMap, k, snap, 12);
   const tu = snap?.speed?.taskUsage;
   if (tu && Number(tu.subagents) > 0 && Number(tu.subagentTokens) > 0) capSet(tuMap, k, tu, 16);
  };
  const clearLayAttrs = () => {
   if (!doc?.querySelectorAll) return;
   for (const a of LAY_ATTRS) doc.querySelectorAll(`[${a}="1"]`).forEach((n) => { n.removeAttribute(a); });
   doc.querySelectorAll(`[${NATIVE_ATTR}="1"]`).forEach((n) => { n.remove(); });
  };
  const ensureClassicCard = () => classicCard || (getFusion()?.createClassicCard ? (classicCard = getFusion().createClassicCard({ win, doc, onRefresh: (a) => refresh({ immediate: true, force: true, quotaRefresh: true, includeQuota: true, conversationId: convIdForEl(win, doc, a || activeClassicFooter) }) })) : null);
  const buildClassicPayload = (f) => {
   const snap = snapFor(f), { kpis, pills } = buildPopoverRows(snap?.speed, getStrings(cfg.language), convIdForEl(win, doc, f));
   return { snap, lang: cfg.language, kpis, pills, pct: readNativeContextPct(doc, snap, trigFor(f)), fmtCompact: formatCompactTokens };
  };
  const openClassic = (f, pin) => {
   const e = footMap.get(f), cc = ensureClassicCard();
   if (!cc || !e?.host) return;
   activeClassicFooter = f;
   const ok = pin ? cc.togglePin(e.host, buildClassicPayload(f)) : (cc.cancelClose?.(), cc.open(e.host, buildClassicPayload(f), false), true);
   if (ok) void refresh({ immediate: pin, includeQuota: true, force: !(Array.isArray(snapFor(f)?.groups) && snapFor(f).groups.length > 0), conversationId: convIdForEl(win, doc, f) });
  };
  const resyncPop = () => { schedPop(); setTimeout(() => { if (!destroyed) syncNativePopover(); }, 60); setTimeout(() => { if (!destroyed) syncNativePopover(); }, 180); };
  const callRpc = (input) => {
   if (typeof win?.__agPrismMetricsBridge?.getMetrics === 'function') return Promise.resolve(win.__agPrismMetricsBridge.getMetrics(input)).catch(() => null);
   if (typeof win?.__agPrismMetricsCall !== 'function') return Promise.resolve(null);
   const id = 7e8 + (++reqSeq), prev = win.__agPrismMetricsResolve;
   return new Promise((resolve) => {
    let done = false, tm = 0;
    const fin = (v) => {
     if (done) return; done = true; tm = clrTm(tm);
     if (win.__agPrismMetricsResolve === cb) { if (typeof prev === 'function') win.__agPrismMetricsResolve = prev; else delete win.__agPrismMetricsResolve; }
     resolve(v && typeof v === 'object' ? v : null);
    };
    const cb = (rid, p) => { if (rid === id) fin(p); else if (typeof prev === 'function') prev(rid, p); };
    win.__agPrismMetricsResolve = cb;
    tm = setTimeout(() => fin(null), 8500);
    try { win.__agPrismMetricsCall(JSON.stringify({ id, input })); } catch { fin(null); }
   });
  };
  const dropFooter = (f, e) => {
   if (!e) return;
   try { e.ro?.disconnect?.(); } catch {}
   try { f?.removeAttribute?.('data-t'); } catch {}
   bindEv(e.btn, false, e.evs);
   try { e.host?.remove?.(); } catch {}
   footMap.delete(f);
  };
  const mountFooters = () => {
   if (!guardLive() || !doc || isOff() || isHome()) { for (const e of footMap.values()) if (e.host) e.host.hidden = true; return []; }
   const live = doc.querySelector?.(FOOT_SEL) ? listEls(doc, FOOT_SEL).filter((f) => f && f.isConnected !== false && !f.closest?.('.agy-home') && f.hidden !== true && f.style?.display !== 'none') : [], liveSet = new Set(live);
   for (const [f, e] of [...footMap.entries()]) if (!liveSet.has(f)) dropFooter(f, e);
   const primary = live.find((f) => !f.closest?.(SUB_SEL)) || live[0] || null, RO = win?.ResizeObserver || (typeof ResizeObserver === 'function' ? ResizeObserver : null);
   for (const f of live) {
    let e = footMap.get(f);
    if (!e) {
     const host = markNoTr(mk('div')), btn = mk('button', 'bar'); host.setAttribute('data-ag-prism-pulse-bar', '1'); btn.type = 'button';
     if (typeof host.attachShadow === 'function') { const sr = host.attachShadow({ mode: 'open' }); sr.appendChild(mk('style', '', SHADOW_CSS)); sr.appendChild(btn); } else host.appendChild(btn);
     const evs = [['click', (ev) => onBarClick(ev, f)], ['pointerenter', () => { if (guardLive() && !isOff() && isClassicStyle()) openClassic(f, false); }], ['pointerleave', () => { if (guardLive() && isClassicStyle()) classicCard?.scheduleClose?.(180); }]];
     bindEv(btn, true, evs);
     let ro = null;
     if (RO) { ro = new RO((es) => { if (!guardLive() || isOff()) return; const w = es?.[0]?.contentRect?.width || 0, t = w > 0 && w < 390 ? '1 2' : w > 0 && w < 480 ? '1' : ''; if (t) { if (f.getAttribute?.('data-t') !== t) f.setAttribute?.('data-t', t); } else if (f.hasAttribute?.('data-t')) f.removeAttribute?.('data-t'); }); try { ro.observe(f); } catch {} }
     e = { host, btn, ro, evs }; footMap.set(f, e);
    }
    for (const old of listEls(f, '[data-ag-prism-pulse-bar]')) if (old !== e.host) { try { old.remove(); } catch {} }
    if (f === primary) { if (e.host.id !== BAR_ID) e.host.id = BAR_ID; } else if (e.host.id === BAR_ID) e.host.removeAttribute?.('id');
    const right = Array.from(f.children || []).find((ch, i) => i > 0 && ch !== e.host && ch.id !== BAR_ID && !ch.hasAttribute?.('data-ag-prism-pulse-bar'));
    if (e.host.parentNode !== f) { if (right) f.insertBefore(e.host, right); else f.appendChild(e.host); }
   }
   return live;
  };
  const onBarClick = (ev, f) => {
   ev?.preventDefault?.(); ev?.stopPropagation?.();
   if (isClassicStyle()) { openClassic(f, true); return; }
   const t = trigFor(f);
   if (!t || typeof t.click !== 'function') return;
   const wasOpen = isExp(t);
   t.click();
   if (!wasOpen) { resyncPop(); void refresh(false, convIdForEl(win, doc, f)); }
  };
  const renderBar = () => {
   const str = getStrings(cfg.language), prefs = parseMetricsPref(cfg.telemetryMetrics);
   for (const f of mountFooters()) {
    const e = footMap.get(f); if (!e) continue;
    const sp = snapFor(f)?.speed;
    if (!sp || isHome()) { e.host.hidden = true; e.sig = ''; continue; }
    const items = [];
    for (const m of prefs) {
     if (m === 'speed') { const v = formatTps(pickDisplayTps(sp)); if (v) items.push({ v, l: '' }); }
     else if (m === 'cache') { const v = formatPct(sp.cache?.latestHitRate ?? sp.cache?.hitRate); if (v) items.push({ v, l: str.cacheShort, w: cacheWarnLevel(sp.cache) }); }
     else if (m === 'tokens') { const v = formatCompactTokens(sp.tokens?.totalTokens); if (v) items.push({ v, l: str.tokShort }); }
    }
    if (!items.length) { e.host.hidden = true; e.sig = ''; continue; }
    e.host.hidden = false;
    const sig = `${str.openTip}|${items.map((it) => `${it.l}:${it.v}:${it.w || ''}`).join('|')}`;
    if (e.sig === sig) continue;
    e.sig = sig; e.btn.title = str.openTip; e.btn.setAttribute('aria-label', str.openTip);
    while (e.btn.firstChild) e.btn.removeChild(e.btn.firstChild);
    items.forEach((it, i) => {
     if (i > 0) { const s = mk('span', 'sep'); s.setAttribute('aria-hidden', 'true'); e.btn.appendChild(s); }
     const w = mk('span', 'item');
     if (it.w) w.setAttribute('data-warn', it.w);
     if (it.l && it.l !== str.tokShort) w.appendChild(mk('span', 'lbl', it.l));
     w.appendChild(mk('span', 'val', it.v));
     if (it.l === str.tokShort) w.appendChild(mk('span', 'lbl', it.l));
     e.btn.appendChild(w);
    });
   }
  };
  const stableTaskUsage = (sp, cid) => {
   const raw = sp?.taskUsage, k = String(cid || sp?.conversationId || '').toLowerCase(), has = (x) => x && Number(x.subagents) > 0 && Number(x.subagentTokens) > 0;
   if (has(raw)) { if (k) capSet(tuMap, k, raw, 16); return raw; }
   const prev = sp?.previousTaskUsage;
   if (has(prev)) return { ...prev, subagents: Math.max(Number(raw?.subagents || 0), Number(prev.subagents)) };
   const cached = k ? tuMap.get(k) : null;
   return has(cached) && (!raw || Number(raw.subagents) > 0 || (sp?.delegatedConversations?.length || 0) > 0) ? cached : (raw || null);
  };
  const getFusion = () => win?.__agPrismTelFusion || G.__agPrismTelFusion || (typeof require === 'function' ? (() => { try { return require('./telemetry-popover-fusion.js'); } catch { return null; } })() : null);
  const buildPopoverRows = (sp, str, cid = null) => {
   const rows = [], kpis = [], pills = [];
   const cur = formatTps(pickDisplayTps(sp)), pk = formatTps(pickDisplayPeakTps(sp)), avg = formatTps(posNum(sp?.sustainedTps) ?? posNum(sp?.sessionTps) ?? posNum(sp?.tps));
   const spSub = pk && pk !== cur ? `${str.peak} ${pk.replace(' tok/s', '')}` : avg && avg !== cur ? `${str.avg} ${avg.replace(' tok/s', '')}` : '';
   if (cur) { rows.push([str.speed, spSub ? `${cur} · ${spSub}` : cur]); kpis.push({ id: 'speed', label: str.speed, val: cur, sub: spSub }); }
   const lt = formatTtft(sp?.latestTtftSeconds ?? sp?.ttftSeconds), at = formatTtft(sp?.sessionTtftSeconds ?? sp?.ttftSeconds), ttSub = lt && at && lt !== at ? `${str.avg} ${at}` : '';
   if (lt || at) { const v = lt || at; rows.push([str.ttft, ttSub ? `${v} · ${ttSub}` : v]); kpis.push({ id: 'ttft', label: str.ttft, val: v, sub: ttSub }); }
   const lc = sp?.cache?.latestHitRate, cc = sp?.cache?.hitRate, lcStr = formatPct(lc), ccStr = formatPct(cc), cw = cacheWarnLevel(sp?.cache), cSub = lcStr && ccStr && Math.abs(Number(lc) - Number(cc)) >= 0.005 ? `${str.cum} ${ccStr}` : '';
   if (lcStr || ccStr) { const v = lcStr || ccStr; rows.push([str.cache, cSub ? `${lcStr} (${cSub})` : v, cw]); kpis.push({ id: 'cache', label: str.cache, val: v, sub: cSub, warn: cw }); }
   const outT = Number(sp?.counts?.responseOutput || 0), thkT = Number(sp?.counts?.thinkingOutput || 0);
   if (outT > 0 && thkT > 0) { const v = `${formatCompactTokens(outT)} / ${formatCompactTokens(thkT)}`; rows.push([str.outThink, v]); pills.push({ id: 'outThink', label: str.outThink, val: v }); }
   const tu = stableTaskUsage(sp, cid);
   if (tu && Number(tu.subagents) > 0) {
    const st = Number(tu.subagentTokens || 0), tot = tu.tokens?.totalTokens || (Number(tu.ownTokens || 0) + st), pct = tot > 0 ? Math.round((st / tot) * 100) : 0;
    const v = st > 0 ? `${tu.subagents} · ${formatCompactTokens(st)}/${formatCompactTokens(tot)}${pct > 0 ? ` (${pct}%)` : ''}` : `${tu.subagents} · …`;
    rows.push([str.subagents, v]); pills.push({ id: 'subagents', label: str.subagents, val: v });
   }
   return { rows, kpis, pills };
  };
  const syncNativePopover = () => {
   popQueued = false;
   if (!guardLive() || !doc || isOff()) return;
   if (isClassicStyle()) { clearLayAttrs(); if (classicCard?.isOpen?.()) classicCard.update(buildClassicPayload(activeClassicFooter)); return; }
   if (classicCard) { try { classicCard.destroy(); } catch {} classicCard = null; }
   const found = findNativePopover(doc);
   if (!found?.popover) return;
   const { popover: pop, trigger } = found, ctxP = pop.querySelector?.('[data-testid="context-usage-panel"]'), qP = pop.querySelector?.('[data-testid="model-quota-panel"]'), wrap = ctxP?.parentElement, uCol = qP?.parentElement;
   if (ctxP && qP && wrap?.parentElement === pop && uCol?.parentElement === wrap) for (const [el, a] of [[pop, LAY_ATTRS[0]], [wrap, LAY_ATTRS[1]], [uCol, LAY_ATTRS[2]]]) if (el.getAttribute?.(a) !== '1') el.setAttribute?.(a, '1');
   const snap = snapFor(trigger), str = getStrings(cfg.language), { rows } = buildPopoverRows(snap?.speed, str, convIdForEl(win, doc, trigger));
   let sec = pop.querySelector?.(`[${NATIVE_ATTR}="1"]`);
   if (!rows.length) { sec?.remove?.(); return; }
   if (!sec) { sec = markNoTr(mk('div')); sec.setAttribute(NATIVE_ATTR, '1'); pop.appendChild(sec); }
   while (sec.firstChild) sec.removeChild(sec.firstChild);
   sec.appendChild(mk('div', 'ag-pt-head', str.title));
   for (const [l, v, w] of rows) { const r = mk('div', 'ag-pt-row'); if (w) r.setAttribute('data-warn', w); r.appendChild(mk('span', 'ag-pt-label', l)); r.appendChild(mk('span', 'ag-pt-val', v)); sec.appendChild(r); }
  };
  const schedPop = () => {
   if (destroyed || popQueued) return;
   popQueued = true;
   const run = () => { if (!destroyed) syncNativePopover(); };
   if (typeof win?.requestAnimationFrame === 'function') win.requestAnimationFrame(run); else setTimeout(run, 16);
  };
  async function refresh(arg1 = false, targetCid = null) {
   const isObj = arg1 && typeof arg1 === 'object';
   const force = isObj ? Boolean(arg1.force || arg1.immediate) : Boolean(arg1);
   const freshContext = isObj ? Boolean(arg1.freshContext || arg1.immediate) : false;
   const quotaRefresh = isObj ? Boolean(arg1.quotaRefresh) : false;
   const includeQuota = isObj && arg1.includeQuota !== undefined ? Boolean(arg1.includeQuota) : Boolean(isClassicStyle() && classicCard?.isOpen?.());
   const cidArg = isObj ? (arg1.cascadeId || arg1.conversationId || targetCid) : targetCid;
   if (!guardLive() || isOff()) return latestSnap;
   if (isHome() || (doc?.hidden && !force)) { schedPoll(); return latestSnap; }
   const cid = cidArg || activeConvId(win, doc);
   if (cid && !cidArg) lastCid = cid;
   if (inflight && inflightCid === cid && !freshContext && !quotaRefresh && !includeQuota) return inflight;
   inflightCid = cid;
   const p = callRpc({ conversationId: cid, force, freshContext, quotaRefresh, includeQuota, selectLatest: true, includeConversations: false })
    .then((snap) => { if (guardLive() && snap && typeof snap === 'object') { rememberSnap(cid, snap); renderBar(); if (classicCard?.isOpen?.()) syncNativePopover(); else schedPop(); } return latestSnap; })
    .finally(() => { if (inflight === p) { inflight = null; inflightCid = null; } if (!isStale()) schedPoll(); });
   inflight = p; return p;
  }
  const schedPoll = () => {
   pollTm = clrTm(pollTm);
   if (!guardLive() || isOff()) return;
   const fastBoot = !latestSnap && !isHome() && !doc?.hidden;
   pollTm = setTimeout(() => { pollTm = 0; if (guardLive() && !isOff()) { if (doc?.hidden || isHome()) schedPoll(); else void refresh(false); } }, fastBoot ? 1500 : isStream() ? 3500 : 18000);
  };
  const syncTrigs = () => {
   const live = doc?.querySelector?.(TRIG_SEL) ? listEls(doc, TRIG_SEL).filter((t) => t && t.isConnected !== false) : [], liveSet = new Set(live);
   for (const [t, evs] of [...trigMap.entries()]) if (!liveSet.has(t)) { bindEv(t, false, evs); trigMap.delete(t); }
   for (const t of live) {
    if (trigMap.has(t)) continue;
    const evs = [['click', () => { if (guardLive() && !isOff() && !isClassicStyle()) { resyncPop(); void refresh(false, convIdForEl(win, doc, t)); } }]];
    bindEv(t, true, evs); trigMap.set(t, evs);
   }
  };
  const onDom = () => {
   if (!guardLive() || isOff()) return;
   const cid = activeConvId(win, doc);
   if (!isHome() && ((cid && cid !== lastCid) || (!latestSnap && !inflight))) {
    const switched = Boolean(cid && lastCid && cid !== lastCid);
    if (cid) lastCid = cid;
    void refresh(switched ? { immediate: true, freshContext: true, cascadeId: cid } : false, cid);
   }
   renderBar(); syncTrigs();
   if (doc?.querySelector?.(`${TRIG_SEL}[aria-expanded="true"],${TRIG_SEL}[data-popup-open]`)) schedPop();
  };
  const onVis = () => { if (guardLive() && !doc?.hidden && !isOff()) void refresh(false); };
  const onWinBar = (ev) => {
   if (!guardLive() || isOff()) return;
   const p = typeof ev?.composedPath === 'function' ? ev.composedPath() : [];
   for (const [f, e] of footMap.entries()) {
    if (e.host && (p.includes(e.host) || ev?.target === e.host || ev?.target === e.btn)) {
     if (ev.type === 'click') { onBarClick(ev, f); return; }
     if (!isClassicStyle() && doc?.querySelector?.(`${TRIG_SEL}[aria-expanded="true"],${TRIG_SEL}[data-popup-open]`)) ev?.stopPropagation?.();
     return;
    }
   }
  };
  const winBarEvs = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((e) => [e, onWinBar, true]);
  const bindObs = () => {
   if (!doc || unsubBus || mutObs) return;
   const bus = win?.__agPrismDomBus || G.__agPrismDomBus;
   if (bus && typeof bus.subscribe === 'function') unsubBus = bus.subscribe('telemetry-bar', onDom, { throttleMs: 250 });
   else if (typeof MutationObserver === 'function' && doc.body) { mutObs = new MutationObserver(onDom); mutObs.observe(doc.body, { childList: true, subtree: true }); }
   doc.addEventListener?.('visibilitychange', onVis);
   bindEv(win, true, winBarEvs);
   syncTrigs();
  };
  const unmountUi = () => {
   for (const [f, e] of [...footMap.entries()]) dropFooter(f, e);
   footMap.clear();
   if (classicCard) { try { classicCard.destroy(); } catch {} classicCard = null; }
   activeClassicFooter = null;
   try { getFusion()?.cleanup?.(doc); } catch {}
   clearLayAttrs(); pollTm = clrTm(pollTm);
  };
  const sync = (nextCfg) => {
   if (!guardLive()) return;
   if (nextCfg && typeof nextCfg === 'object') cfg = { ...cfg, ...nextCfg };
   if (isOff()) { unmountUi(); return; }
   if (isClassicStyle()) clearLayAttrs(); else if (classicCard) { try { classicCard.destroy(); } catch {} classicCard = null; }
   bindObs(); renderBar(); schedPop();
   if (!latestSnap) void refresh(false); else schedPoll();
  };
  const destroy = () => {
   if (destroyed) return; destroyed = true; unmountUi();
   if (typeof unsubBus === 'function') { try { unsubBus(); } catch {} unsubBus = null; }
   if (mutObs) { try { mutObs.disconnect(); } catch {} mutObs = null; }
   doc?.removeEventListener?.('visibilitychange', onVis); bindEv(win, false, winBarEvs);
   for (const [t, evs] of [...trigMap.entries()]) bindEv(t, false, evs);
   trigMap.clear(); snapMap.clear(); tuMap.clear(); latestSnap = null;
   for (const o of [G, typeof window !== 'undefined' ? window : null]) if (o?.__agPrismTelemetry?.destroy === destroy) { try { delete o.__agPrismTelemetry; } catch {} }
  };

  return {
   sync, refresh, getLatestSnapshot: () => latestSnap, isDestroyed: () => destroyed, destroy,
   __test: { parseMetricsPref, formatCompactTokens, formatTtft, formatTps, formatPct, pickDisplayTps, pickDisplayPeakTps, readNativeContextPct, buildPopoverRows, syncNativePopover, renderBar, getClassicCard: () => classicCard, isClassicStyle },
  };
 }

 if (typeof module === 'object' && module.exports) {
  module.exports = { createTelemetryController, parseMetricsPref, formatCompactTokens, formatTtft, formatTps, formatPct, pickDisplayTps, pickDisplayPeakTps, readNativeContextPct, resolveLang };
  return;
 }

 if (G.__agPrismTelemetry && typeof G.__agPrismTelemetry.destroy === 'function') { try { G.__agPrismTelemetry.destroy(); } catch {} }
 const inst = createTelemetryController({ win: G, doc: typeof document !== 'undefined' ? document : null });
 G.__agPrismTelemetry = inst;
 if (typeof window !== 'undefined') window.__agPrismTelemetry = inst;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
