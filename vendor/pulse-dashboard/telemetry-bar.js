// Channel 13: Telemetry Bar
(function (root) {
 'use strict';
 const G = root;
 const BAR_ID = 'ag-prism-pulse-bar', NATIVE_ATTR = 'data-ag-prism-native-telemetry';
 const TRIG_SEL = '[data-testid="context-usage-indicator"]', FOOT_SEL = '.agy-composer-footer,[data-testid="composer-footer"]';
 const SUB_SEL = '[data-testid="subagent-tab-conversation"],[data-testid="side-question-tab-conversation"],[data-testid="side-question-panel"]';
 const PANE_SEL = `${SUB_SEL},[data-testid="conversation-view"],[data-tiling-pane]`;
 const RUN_SEL = '[data-testid="agent-input-box"] [data-testid="input-cancel-button"],[data-testid="agent-input-box"] [data-testid="stop-button"]';
 const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
 const KEYS = ['title', 'speed', 'peak', 'avg', 'cum', 'ttft', 'cache', 'cacheShort', 'tokShort', 'outThink', 'subagents', 'openTip'];
 const pack = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
 const I18N = {
  'zh-CN': pack(['Prism 实时遥测', '生成速度', '峰值', '均值', '累计', '首字延迟 (TTFT)', '缓存命中', '缓存', 'tok', '输出 / 思考', '子代理分摊', '点击打开上下文与用量详情']),
  en: pack(['Prism Live Telemetry', 'Output Speed', 'peak', 'avg', 'avg', 'Time to First Token', 'Cache Hit', 'Cache', 'tok', 'Output / Think', 'Subagent Share', 'Click for Context & Usage details']),
  ja: pack(['Prism ライブ計測', '生成速度', '最大', '平均', '累計', '初回トークン (TTFT)', 'キャッシュ率', 'キャッシュ', 'tok', '出力 / 思考', 'サブエージェント', 'クリックでコンテキスト・使用量を表示']),
  de: pack(['Prism Live-Telemetrie', 'Ausgaberate', 'Spitze', 'Ø', 'ges.', 'Zeit bis 1. Token', 'Cache-Treffer', 'Cache', 'tok', 'Ausgabe / Denken', 'Subagenten-Anteil', 'Klicken für Kontext- & Nutzungsdetails']),
 };

 const resolveLang=(raw)=>{
  const s=String(raw||'').trim().toLowerCase().replace(/_/g,'-');
  if(!s||s==='auto'){
   const dl=G.document?.documentElement?.getAttribute?.('data-ag-cs-lang');
   const v=dl&&dl!=='auto'?dl:G.navigator?.language;
   return v&&v!=='auto'?resolveLang(v):'en';
  }
  return /^(?:zh|yue)/.test(s)?'zh-CN':/^(?:ja|jp)/.test(s)?'ja':/^de/.test(s)?'de':'en';
 };
 const getStrings=(lang)=>I18N[resolveLang(lang)]||I18N.en;
 const parseMetricsPref=(raw)=>{
  const defaults=['speed','cache'];
  if(!raw||raw==='auto')return defaults;
  const out=new Set();
  for(const p of String(raw||'').toLowerCase().split(/[\s,;|]+/)){
   if(p==='auto')for(const x of defaults)out.add(x);
   else if(defaults.includes(p)||p==='tokens')out.add(p);
  }
  return out.size?[...out]:defaults;
 };
 const formatCompactTokens=(n)=>{
  const v=Number(n);
  if(!Number.isFinite(v)||v<0)return '';
  if(v>=1e9)return `${(v/1e9).toFixed(2).replace(/\.?0+$/,'')}B`;
  if(v>=1e6)return `${(v/1e6).toFixed(2).replace(/\.?0+$/,'')}M`;
  return v>=1e3?`${(v/1e3).toFixed(1).replace(/\.0$/,'')}K`:String(Math.round(v));
 };
 const formatTtft=(sec)=>{const v=Number(sec);return Number.isFinite(v)&&v>0?(v<1?`${Math.round(v*1000)}ms`:`${v.toFixed(2).replace(/0$/,'')}s`):'';};
 const formatTps=(v)=>{const n=Number(v);return Number.isFinite(n)&&n>0?(n>=100?`${Math.round(n)} tok/s`:`${n.toFixed(1)} tok/s`):'';};
 const formatPct=(r)=>{const n=Number(r);return r!=null&&Number.isFinite(n)&&n>=0?`${Math.min(100,Math.max(0,n<=1?n*100:n)).toFixed(1).replace(/\.0$/,'')}%`:'';};
 const posNum=(v)=>{const n=Number(v);return Number.isFinite(n)&&n>0?n:null;};
 const pickDisplayTps=(sp)=>{
  if(!sp||typeof sp!=='object')return null;
  const rec=posNum(sp.recentSustainedTps)??posNum(sp.windowTps)??posNum(sp.sustainedTps);
  if(rec!==null)return rec;
  const lat=posNum(sp.latestTps),avg=posNum(sp.sessionTps)??posNum(sp.tps);
  return lat!==null?(avg!==null&&((sp.latestShortSample&&lat>avg*1.8)||(lat>260&&lat>avg*2))?avg:lat):avg;
 };
 const cacheWarnLevel=(c)=>(!c?.latestBreak?'':c.latestHitRate!=null&&c.latestHitRate<0.45?'2':'1');
 const pickDisplayPeakTps=(sp)=>{
  if(!sp||typeof sp!=='object')return null;
  const pk=posNum(sp.sustainedPeakTps);
  if(pk!==null)return pk;
  const raw=posNum(sp.peakTps);
  if(raw===null||raw>360)return null;
  const base=posNum(sp.sustainedTps)??posNum(sp.tps);
  return base!==null&&raw>Math.max(260,base*2.5)?null:raw;
 };
 const readNativeContextPct=(doc,snap,trig=null)=>{
  const btn=trig||doc?.querySelector?.(TRIG_SEL);
  if(btn){
   const m=`${btn.getAttribute?.('aria-label')||''} ${btn.textContent||''}`.match(/(\d+(?:\.\d+)?)\s*%/);
   if(m&&Number.isFinite(Number(m[1])))return Number(m[1]);
  }
  const ctx=snap?.speed?.context,raw=ctx?.usedPercent??ctx?.pct??(ctx?.usedFraction!=null?Number(ctx.usedFraction)*100:(ctx?.ratio!=null?Number(ctx.ratio)*100:null));
  return raw!=null&&Number.isFinite(Number(raw))?Number(raw):null;
 };
 const activeConvId=(win,doc)=>{
  try{
   const href=String(win?.location?.href||''),m=String(win?.location?.pathname||href).split(/[?#]/)[0].match(UUID_RE)||href.match(UUID_RE);
   if(m)return m[0];
  }catch{}
  try{
   const sel=doc?.querySelector?.('[data-testid="conversation-row-sidebar"][data-selected="true"]');
   const m=(sel?.getAttribute?.('data-conversation-id')||sel?.getAttribute?.('data-cascade-id')||'').match(UUID_RE);
   if(m)return m[0];
  }catch{}
  return null;
 };
 const convIdForEl=(win,doc,el)=>{
  if(el){
   const pane=el.closest?.(PANE_SEL)||el;
   const readId=(n)=>(n?.getAttribute?.('data-cascade-id')||n?.getAttribute?.('data-conversation-id')||'').match(UUID_RE)?.[0]||null;
   const hit=readId(pane)||readId(pane.querySelector?.('[data-cascade-id],[data-conversation-id]'));
   if(hit)return hit;
   if(el.closest?.('[data-testid="subagent-tab-conversation"]')){
    try{const m=win.location?.search?.match(/tab=[^&]*/)?.[0].match(UUID_RE);if(m)return m[0];}catch{}
   }
  }
  return activeConvId(win,doc);
 };
 const NO_TR=[['translate','no'],['data-ag-no-i18n',''],['data-ag-owned','1'],['data-ag-localization-skip','true'],['data-no-translate','true'],['data-agy-no-translate','true'],['data-antigravity-zh-skip','1']];
 const markNoTr=(el)=>{if(el?.setAttribute)for(const[k,v]of NO_TR)el.setAttribute(k,v);return el;};
 const listEls=(n,s)=>{if(!n)return[];const a=typeof n.querySelectorAll==='function'?Array.from(n.querySelectorAll(s)||[]):[];if(a.length)return a;const o=n.querySelector?.(s);return o?[o]:[];};
 const isExp=(t)=>Boolean(t&&(t.getAttribute?.('aria-expanded')==='true'||t.hasAttribute?.('data-popup-open')));
 const isClosingPop=(el)=>Boolean(el&&(el.hasAttribute?.('data-ending-style')||el.hasAttribute?.('data-closed')));
 const findNativePopover=(doc)=>{
  if(!doc)return null;
  const trigs=listEls(doc,TRIG_SEL);
  if(!trigs.length)return null;
  let expTrig=null;
  for(const t of trigs){
   if(isExp(t)&&!expTrig)expTrig=t;
   const cid=t.getAttribute?.('aria-controls'),byId=cid?doc.getElementById?.(cid):null;
   if(byId&&byId.isConnected!==false&&!isClosingPop(byId))return{popover:byId,trigger:t};
  }
  if(!expTrig)return null;
  for(const el of listEls(doc,'[role="dialog"],.agy-overlay[data-open],[data-base-ui-portal] [data-open],[data-side][data-open]')){
   if(!el||isClosingPop(el)||el.hasAttribute?.('data-ag-cs-settings-dlg')||el.getAttribute?.('data-testid')==='model-selector-panel')continue;
   const txt=String(el.textContent||'');
   if(/% used|Instructions and tools|上下文窗口|Context window|コンテキストウィンドウ|Kontextfenster/i.test(txt)||(/% left/i.test(txt)&&/Context|上下文|コンテキスト|Kontext/i.test(txt)))return{popover:el,trigger:expTrig};
  }
  return null;
 };
  const SHADOW_CSS = ':host{display:inline-flex;align-items:center;flex:none;min-width:0;margin-left:auto;font:11.5px/1 var(--font-sans,system-ui,-apple-system,sans-serif);user-select:none}:host([hidden]){display:none!important}.bar{appearance:none;border:1px solid #0000;background:#0000;color:var(--muted-foreground,#FFFFFF9E);height:24px;padding:0 7px;border-radius:7px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;font:inherit;font-variant-numeric:tabular-nums;white-space:nowrap;transition:background-color .14s,border-color .14s,color .14s}.bar:hover{background:var(--ag-cs-hover-wash,#FFFFFF12);border-color:var(--ag-cs-border-1,#FFFFFF1A);color:var(--foreground,#FFFFFFEB)}.bar:focus-visible{outline:1.5px solid var(--primary,#669DF6);outline-offset:1px}.item{display:inline-flex;align-items:baseline;gap:3px}.val{font-family:var(--ag-cs-mono-stack,ui-monospace,Menlo,monospace);font-weight:500;color:var(--foreground,#FFFFFFE0)}.item[data-warn="1"] .val{color:var(--warning,#F2B84B)}.item[data-warn="2"] .val{color:var(--error,#F87171)}.lbl{opacity:.76;font-size:11px}.sep{width:2px;height:2px;border-radius:999px;background:currentColor;opacity:.45;flex:none}';
 const LAY_ATTRS = ['data-ag-prism-popover-2col', 'data-ag-prism-popover-inner', 'data-ag-prism-usage-col'];

 function metricsHub(w, owner) {
  const key = '__agPrismMetricsResolve';
  w.__agPrismMetricsHub ||= { seq: w.__agPrismMetricsSeq || 1e5, map: new Map(), prev: w[key] };
  const hub = w.__agPrismMetricsHub;
  hub.owners ||= new Set();
  hub.owners.add(owner);
  hub.dispatch ||= (id, data) => hub.map.has(id)
   ? hub.map.get(id)(data) : typeof hub.prev === 'function' && hub.prev(id, data);
  w[key] = hub.dispatch;
  hub.detach ||= (o) => {
   if (!hub.owners.delete(o) || hub.owners.size || hub.map.size) return;
   if (w[key] === hub.dispatch) { if (hub.prev) w[key] = hub.prev; else delete w[key]; }
   w.__agPrismMetricsSeq = hub.seq;
   delete w.__agPrismMetricsHub;
  };
  return hub;
 }

 function createTelemetryController({ win = G.window || G, doc = G.document } = {}) {
  const gen = (Number(win?.__agPrismTelGen || 0) || 0) + 1;
  if (win) { try { win.__agPrismTelGen = gen; } catch {} }
  let cfg = { telemetryModule: 'auto', telemetryMetrics: 'auto', telemetryPopoverStyle: 'classic', language: 'auto' };
  let latestSnap = null, destroyed = false, pollTm = 0, hovTm = 0, inflight = null, inflightCid = null, lastCid = null;
  let unsubBus = null, mutObs = null, popQueued = false, popFrame = 0, classicCard = null, activeClassicFooter = null;
  let nextRevision = 0, contextRevision = 0, lastKey = '';
  const pending = new Set(), revisions = new Map(), popTimers = [], popSigs = new WeakMap();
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
  const hasOpenTrigger = () => doc?.querySelector?.(`${TRIG_SEL}[aria-expanded="true"],${TRIG_SEL}[data-popup-open]`);
  const isStream = () => Boolean(doc?.querySelector?.(RUN_SEL));
  const snapFor = (el) => { const k = String(convIdForEl(win, doc, el) || '').toLowerCase(); return (k && snapMap.get(k)) || latestSnap; };
  const trigFor = (f) => f?.querySelector?.(TRIG_SEL) || f?.closest?.(PANE_SEL)?.querySelector?.(TRIG_SEL) || doc?.querySelector?.(TRIG_SEL) || null;
  const rememberSnap = (cid, snap) => {
   if (snap.quotaContext !== latestSnap?.quotaContext) { snapMap.clear(); tuMap.clear(); }
   else if (!snap.groups?.length && latestSnap?.groups?.length) snap = { ...snap, groups: latestSnap.groups };
   latestSnap = snap;
   const k = String(cid || snap?.speed?.conversationId || '').toLowerCase();
   if (!k) return;
   capSet(snapMap, k, snap, 12);
   const tu = snap.speed?.taskUsage;
   if (tu?.subagents > 0 && tu.subagentTokens > 0) capSet(tuMap, k, tu, 16);
  };
  const clearLayAttrs = () => {
   if (!doc?.querySelectorAll) return;
   for (const a of LAY_ATTRS) doc.querySelectorAll(`[${a}="1"]`).forEach((n) => { n.removeAttribute(a); });
   doc.querySelectorAll(`[${NATIVE_ATTR}="1"]`).forEach((n) => { n.remove(); });
   try { getFusion()?.clearNativeQuotaAlerts?.(doc); } catch {}
  };
  const ensureClassicCard = () => classicCard || (getFusion()?.createClassicCard ? (classicCard = getFusion().createClassicCard({ win, doc, onRefresh: (a) => refresh({ immediate: true, force: true, quotaRefresh: true, manualQuotaForceRefresh: true, includeQuota: true, conversationId: convIdForEl(win, doc, a || activeClassicFooter) }) })) : null);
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
  const cancelPop = () => { popTimers.splice(0).forEach(clearTimeout); };
  const resyncPop = () => {
   cancelPop(); schedPop();
   for (const ms of [60, 180]) popTimers.push(setTimeout(schedPop, ms));
  };
  const callRpc = (input) => new Promise((resolve) => {
   // Both clients share IDs below the legacy 700M and 800M ranges.
   const hub = metricsHub(win, destroy), id = 1e8 + (++hub.seq & 0x1fffffff);
   const finish = (data) => {
    if (!pending.delete(finish)) return;
    hub.map.delete(id); clearTimeout(timer); resolve(data);
   };
   const timer = setTimeout(finish, 8500);
   pending.add(finish);
   try {
    if (win.__agPrismMetricsBridge?.getMetrics) Promise.resolve(win.__agPrismMetricsBridge.getMetrics(input)).then(finish, () => finish());
    else {
     hub.map.set(id, finish);
     win.__agPrismMetricsCall(JSON.stringify({ id, input }));
    }
   } catch { finish(); }
  });
  const dropFooter = (f, e) => {
   if (!e) return;
   try { e.ro?.disconnect?.(); } catch {}
   try { f?.removeAttribute?.('data-t'); } catch {}
   bindEv(e.btn, false, e.evs);
   try { e.host?.remove?.(); } catch {}
   footMap.delete(f);
  };
  const mountFooters = () => {
   const live = guardLive() && !isOff() && !isHome() && doc?.querySelector?.(FOOT_SEL) ? listEls(doc, FOOT_SEL).filter((f) => f && f.isConnected !== false && !f.closest?.('.agy-home') && f.hidden !== true && f.style?.display !== 'none') : [], liveSet = new Set(live);
   for (const [f, e] of footMap) if (!liveSet.has(f)) dropFooter(f, e);
   const primary = live.find((f) => !f.closest?.(SUB_SEL)) || live[0] || null, RO = win?.ResizeObserver || (typeof ResizeObserver === 'function' ? ResizeObserver : null);
   for (const f of live) {
    let e = footMap.get(f);
    if (!e) {
     const host = markNoTr(mk('div')), btn = mk('button', 'bar'); host.setAttribute('data-ag-prism-pulse-bar', '1'); btn.type = 'button';
     if (typeof host.attachShadow === 'function') { const sr = host.attachShadow({ mode: 'open' }); sr.appendChild(mk('style', '', SHADOW_CSS)); sr.appendChild(btn); } else host.appendChild(btn);
     const evs=[['click',(ev)=>onBarClick(ev,f)],['pointerenter',()=>{if(!guardLive()||isOff()||!isClassicStyle())return;if(classicCard?.isOpen?.()){classicCard.cancelClose?.();return;}hovTm=clrTm(hovTm);hovTm=setTimeout(()=>{hovTm=0;if(guardLive()&&!isOff()&&isClassicStyle())openClassic(f,false);},340);}],['pointerleave',()=>{hovTm=clrTm(hovTm);if(guardLive()&&isClassicStyle())classicCard?.scheduleClose?.(200);}]];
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
  const onBarClick=(ev,f)=>{
   ev?.preventDefault?.();ev?.stopPropagation?.();hovTm=clrTm(hovTm);
   if(isClassicStyle()){openClassic(f,true);return;}
   const t=trigFor(f);if(!t||typeof t.click!=='function')return;
   const wasOpen=isExp(t);t.click();
   if(!wasOpen){resyncPop();void refresh(false,convIdForEl(win,doc,f));}
  };
  const renderBar = () => {
   const str = getStrings(cfg.language), prefs = parseMetricsPref(cfg.telemetryMetrics);
   for (const f of mountFooters()) {
    const e = footMap.get(f);
    const sp = snapFor(f)?.speed;
    const items = [];
    if (sp) for (const m of prefs) {
     if (m === 'speed') { const v = formatTps(pickDisplayTps(sp)); if (v) items.push({ v, l: '' }); }
     else if (m === 'cache') { const v = formatPct(sp.cache?.latestHitRate ?? sp.cache?.hitRate); if (v) items.push({ v, l: str.cacheShort, w: cacheWarnLevel(sp.cache) }); }
     else if (m === 'tokens') { const v = formatCompactTokens(sp.tokens?.totalTokens); if (v) items.push({ v, l: str.tokShort }); }
    }
    if (!items.length) { e.host.hidden = true; e.sig = ''; continue; }
    e.host.hidden = false;
    const sig = JSON.stringify([str.openTip, items]);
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
   const kpi = (id, val, sub, warn) => {
    if (!val) return;
    const label = str[id];
    kpis.push({ id, label, val, sub, warn });
    rows.push([label, !sub ? val : id === 'cache' ? val + ' (' + sub + ')' : val + ' · ' + sub, warn]);
   };
   const pill = (id, val) => { rows.push([str[id], val]); pills.push({ id, label: str[id], val }); };
   const cur = formatTps(pickDisplayTps(sp)), pk = formatTps(pickDisplayPeakTps(sp)), avg = formatTps(posNum(sp?.sustainedTps) ?? posNum(sp?.sessionTps) ?? posNum(sp?.tps));
   const spSub = pk && pk !== cur ? `${str.peak} ${pk.replace(' tok/s', '')}` : avg && avg !== cur ? `${str.avg} ${avg.replace(' tok/s', '')}` : '';
   kpi('speed', cur, spSub);
   const lt = formatTtft(sp?.latestTtftSeconds ?? sp?.ttftSeconds), at = formatTtft(sp?.sessionTtftSeconds ?? sp?.ttftSeconds), ttSub = lt && at && lt !== at ? `${str.avg} ${at}` : '';
   kpi('ttft', lt || at, ttSub);
   const lc = sp?.cache?.latestHitRate, cc = sp?.cache?.hitRate, lcStr = formatPct(lc), ccStr = formatPct(cc), cw = cacheWarnLevel(sp?.cache), cSub = lcStr && ccStr && Math.abs(Number(lc) - Number(cc)) >= 0.005 ? `${str.cum} ${ccStr}` : '';
   kpi('cache', lcStr || ccStr, cSub, cw);
   const outT = Number(sp?.counts?.responseOutput || 0), thkT = Number(sp?.counts?.thinkingOutput || 0);
   if (outT > 0 && thkT > 0) pill('outThink', formatCompactTokens(outT) + ' / ' + formatCompactTokens(thkT));
   const tu = stableTaskUsage(sp, cid);
   if (tu && Number(tu.subagents) > 0) {
    const st = Number(tu.subagentTokens || 0), tot = tu.tokens?.totalTokens || (Number(tu.ownTokens || 0) + st), pct = tot > 0 ? Math.round((st / tot) * 100) : 0;
    const v = st > 0 ? `${tu.subagents} · ${formatCompactTokens(st)}/${formatCompactTokens(tot)}${pct > 0 ? ` (${pct}%)` : ''}` : `${tu.subagents} · …`;
    pill('subagents', v);
   }
   return { rows, kpis, pills };
  };
  const syncNativePopover = () => {
   if (!guardLive() || !doc || isOff()) return;
   if (isClassicStyle()) { clearLayAttrs(); if (classicCard?.isOpen?.()) classicCard.update(buildClassicPayload(activeClassicFooter)); return; }
   if (classicCard) { try { classicCard.destroy(); } catch {} classicCard = null; }
   const found = findNativePopover(doc);
   if (!found?.popover) return;
   const { popover: pop, trigger } = found, ctxP = pop.querySelector?.('[data-testid="context-usage-panel"]'), qP = pop.querySelector?.('[data-testid="model-quota-panel"]'), wrap = ctxP?.parentElement, uCol = qP?.parentElement;
   if (ctxP && qP && wrap?.parentElement === pop && uCol?.parentElement === wrap) for (const [el, a] of [[pop, LAY_ATTRS[0]], [wrap, LAY_ATTRS[1]], [uCol, LAY_ATTRS[2]]]) if (el.getAttribute?.(a) !== '1') el.setAttribute?.(a, '1');
   try { getFusion()?.syncNativeQuotaAlerts?.(pop, cfg.language, doc, win); } catch {}
   const snap = snapFor(trigger), str = getStrings(cfg.language), { rows } = buildPopoverRows(snap?.speed, str, convIdForEl(win, doc, trigger));
   let sec = pop.querySelector?.(`[${NATIVE_ATTR}="1"]`);
   if (!rows.length) { sec?.remove?.(); return; }
   if (!sec) { sec = markNoTr(mk('div')); sec.setAttribute(NATIVE_ATTR, '1'); pop.appendChild(sec); }
   const sig = JSON.stringify([cfg.language, str.title, rows]);
   if (popSigs.get(sec) === sig) return;
   popSigs.set(sec, sig);
   while (sec.firstChild) sec.removeChild(sec.firstChild);
   sec.appendChild(mk('div', 'ag-pt-head', str.title));
   for (const [l, v, w] of rows) { const r = mk('div', 'ag-pt-row'); if (w) r.setAttribute('data-warn', w); r.appendChild(mk('span', 'ag-pt-label', l)); r.appendChild(mk('span', 'ag-pt-val', v)); sec.appendChild(r); }
  };
  const schedPop = () => {
   if (destroyed || isOff() || popQueued) return;
   popQueued = true;
   const draw = () => { popQueued = false; syncNativePopover(); };
   popFrame = win.requestAnimationFrame ? win.requestAnimationFrame(draw) : setTimeout(draw, 16);
  };
  async function refresh(arg = false, target = null) {
   const o = arg && typeof arg === 'object' ? arg : { force: arg };
   const force = !!(o.force || o.immediate), freshContext = !!(o.freshContext || o.immediate);
   const quotaRefresh = !!o.quotaRefresh, includeQuota = o.includeQuota ?? !!(isClassicStyle() && classicCard?.isOpen?.());
   const cidArg = o.cascadeId || o.conversationId || target;
   if (!guardLive() || isOff()) return latestSnap;
   if ((isHome() && !quotaRefresh) || (doc?.hidden && !force)) { schedPoll(); return latestSnap; }
   const cid = cidArg || activeConvId(win, doc);
   if (cid && !cidArg) lastCid = cid;
   if (inflight && inflightCid === cid && !freshContext && !quotaRefresh && !includeQuota) return inflight;
   inflightCid = cid;
   const key = cid?.toLowerCase() || '', revision = ++nextRevision;
   if (key !== lastKey) {
    latestSnap = null; snapMap.clear(); tuMap.clear(); revisions.clear();
   }
   lastKey = key;
   capSet(revisions, key, revision, 16);
   const p = callRpc({ conversationId: cid, force, freshContext, quotaRefresh, ...(o.manualQuotaForceRefresh ? { manualQuotaForceRefresh: true } : {}), includeQuota, selectLatest: true, includeConversations: false })
    .then((snap) => {
     if (!snap || typeof snap !== 'object' || !guardLive() || revisions.get(key) !== revision) return latestSnap;
     if (revision < contextRevision && snap.quotaContext !== latestSnap?.quotaContext) return latestSnap;
     contextRevision = Math.max(contextRevision, revision);
     rememberSnap(cid, snap); renderBar();
     if (classicCard?.isOpen?.()) syncNativePopover(); else schedPop();
     return latestSnap;
    })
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
   for (const [t, evs] of trigMap) if (!liveSet.has(t)) { bindEv(t, false, evs); trigMap.delete(t); }
   for (const t of live) {
    if (trigMap.has(t)) continue;
    const evs = [['click', () => { if (guardLive() && !isOff() && !isClassicStyle()) { resyncPop(); void refresh(false, convIdForEl(win, doc, t)); } }]];
    bindEv(t, true, evs); trigMap.set(t, evs);
   }
  };
  const onDom = (records) => {
   if (!guardLive() || isOff()) return;
   if (records?.length && records.every(m => m.target?.closest?.(`[${NATIVE_ATTR}],[data-ag-prism-pulse-bar],[data-ag-prism-quota-badge],[data-ag-prism-classic-card]`))) return;
   const cid = activeConvId(win, doc);
   if (!isHome() && ((cid && cid !== lastCid) || (!latestSnap && !inflight))) {
    const switched = Boolean(cid && lastCid && cid !== lastCid);
    if (cid) lastCid = cid;
    void refresh(switched ? { immediate: true, freshContext: true, cascadeId: cid } : false, cid);
   }
   renderBar(); syncTrigs();
   if (hasOpenTrigger()) schedPop();
  };
  const onVis = () => { if (guardLive() && !doc?.hidden && !isOff()) void refresh(false); };
  const onWinBar = (ev) => {
   if (!guardLive() || isOff()) return;
   const p = typeof ev?.composedPath === 'function' ? ev.composedPath() : [];
   for (const [f, e] of footMap.entries()) {
    if (e.host && (p.includes(e.host) || ev?.target === e.host || ev?.target === e.btn)) {
     if (ev.type === 'click') { onBarClick(ev, f); return; }
     if (!isClassicStyle() && hasOpenTrigger()) ev?.stopPropagation?.();
     return;
    }
   }
  };
  const winBarEvs = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].map((e) => [e, onWinBar, true]);
  const bindObs = () => {
   if (!doc || unsubBus || mutObs) return;
   getFusion()?.watchQuotaClicks?.(doc, refresh, win);
   const bus = win?.__agPrismDomBus || G.__agPrismDomBus;
   if (bus && typeof bus.subscribe === 'function') unsubBus = bus.subscribe('telemetry-bar', onDom, { priority: 'low', throttleMs: 250 });
   else if (typeof MutationObserver === 'function' && doc.body) { mutObs = new MutationObserver(onDom); mutObs.observe(doc.body, { childList: true, subtree: true }); }
   doc.addEventListener?.('visibilitychange', onVis);
   bindEv(win, true, winBarEvs);
   syncTrigs();
  };
  const unbind = () => {
   if (typeof unsubBus === 'function') unsubBus();
   unsubBus = null;
   mutObs?.disconnect(); mutObs = null;
   doc?.removeEventListener?.('visibilitychange', onVis); bindEv(win, false, winBarEvs);
   for (const [t, evs] of trigMap) bindEv(t, false, evs);
   trigMap.clear();
   cancelPop();
   if (popQueued) win.requestAnimationFrame ? win.cancelAnimationFrame?.(popFrame) : clearTimeout(popFrame);
   popQueued = false;
   for (const finish of pending) finish();
   win.__agPrismMetricsHub?.detach?.(destroy);
   inflight = latestSnap = null;
   revisions.clear(); snapMap.clear(); tuMap.clear();
   for (const [f, e] of footMap) dropFooter(f, e);
   if (classicCard) { try { classicCard.destroy(); } catch {} classicCard = null; }
   activeClassicFooter = null;
   try { getFusion()?.cleanup?.(doc); } catch {}
   clearLayAttrs(); pollTm = clrTm(pollTm); hovTm = clrTm(hovTm);
  };
  const sync = (nextCfg) => {
   if (!guardLive()) return;
   if (nextCfg && typeof nextCfg === 'object') cfg = { ...cfg, ...nextCfg };
   if (isOff()) return unbind();
   bindObs(); renderBar(); syncNativePopover();
   if (!latestSnap) void refresh(false); else schedPoll();
  };
  const destroy = () => {
   if (destroyed) return; destroyed = true; unbind();
   for (const o of [G, G.window]) if (o?.__agPrismTelemetry?.destroy === destroy) { try { delete o.__agPrismTelemetry; } catch {} }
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

 try { G.__agPrismTelemetry?.destroy?.(); } catch {}
 const inst = createTelemetryController({ win: G });
 G.__agPrismTelemetry = inst;
 if (typeof window !== 'undefined') window.__agPrismTelemetry = inst;
})(globalThis);
