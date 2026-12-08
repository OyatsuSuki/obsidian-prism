// Obsidian Prism Home Studio Expandable Two-Column Mode & 300Hz GPU Motion
(function (G) {
  'use strict';
  if (!G) return;

  const EXPAND_STORAGE_KEY = 'ag_prism_home_studio_expanded';
  const isFn = (v) => typeof v === 'function', isFin = Number.isFinite;

  const EXPAND_KEYS = 'expand,collapse,pools,sync,inspect,loading,empty,fiveHour,weekly,poolCount'.split(',');
  const EXPAND_I18N = Object.freeze(Object.fromEntries(
    `zh-CN|展开双栏视图|收起紧凑视图|实时配额|同步|详情|等待实时额度快照…|暂无活跃配额池|5h|周|{n} 个池
zh-TW|展開雙欄檢視|收起精簡檢視|即時配額|同步|詳情|等待即時額度快照…|暫無作用中配額池|5h|週|{n} 個池
en|Expand two-column view|Collapse to compact view|Live Quotas|Sync|Inspect|Waiting for live quota snapshot…|No active quota pools|5h|Wk|{n} pools
ja|2カラム表示に展開|コンパクト表示に戻す|リアルタイム枠|同期|詳細|ライブ残量を取得中…|有効な枠なし|5h|週|{n} 枠
ko|2열 대시보드 펼치기|간편 보기로 접기|실시간 할당량|동기화|자세히|실시간 할당량 대기 중…|활성 할당량 풀 없음|5h|주|{n}개 풀
es|Expandir vista en dos columnas|Contraer a vista compacta|Cuotas en vivo|Sincronizar|Detalle|Esperando cuota en vivo…|Sin cuotas activas|5h|Sem|{n} grupos
fr|Étendre en deux colonnes|Réduire en vue compacte|Quotas en direct|Sync|Détails|En attente du quota en direct…|Aucun quota actif|5h|Sem.|{n} pools
de|Zweispaltig erweitern|Kompaktansicht wiederherstellen|Live-Kontingent|Sync|Details|Warte auf Live-Kontingent…|Keine aktiven Pools|5h|Wo.|{n} Pools
tr|İki sütunlu görünümü genişlet|Kompakt görünüme daralt|Canlı Kotalar|Yenile|İncele|Canlı kota bekleniyor…|Etkin kota havuzu yok|5s|Hf.|{n} havuz`.split('\n').map((r) => {
      const [loc, ...vs] = r.split('|');
      return [loc, Object.freeze(Object.fromEntries(EXPAND_KEYS.map((k, i) => [k, vs[i]])))];
    })
  ));

  const normalizeExpandLang = (lang) => {
    const c = G.__agCsI18nCore?.normalizeLanguage?.(lang, 'en');
    if (EXPAND_I18N[c]) return c;
    const raw = String(lang || '').trim();
    if (EXPAND_I18N[raw]) return raw;
    const low = raw.toLowerCase();
    return /^(?:zh|yue)/.test(low) ? (/[-_](?:tw|hant|hk|mo)/.test(low) ? 'zh-TW' : 'zh-CN') : low.match(/^(ja|ko|es|fr|de|tr)/)?.[1] || 'en';
  };

  const getExpandStrings = (lang) => EXPAND_I18N[normalizeExpandLang(lang)] || EXPAND_I18N.en;

  const EXPAND_CSS = ".ag-cs-quota-wrap{gap:10px;margin-top:4px;position:relative;z-index:1}.ag-cs-quota-toolbar,.ag-cs-quota-card-head,.ag-cs-quota-win-row{display:flex;align-items:center;justify-content:space-between;gap:6px}.ag-cs-quota-toolbar{font-size:11px;color:var(--muted-foreground)}.ag-cs-quota-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px}.ag-cs-quota-name,.ag-cs-quota-pace,.ag-cs-quota-win-val{font-weight:600}.ag-cs-quota-name{font-size:12px;letter-spacing:-.01em;color:var(--foreground)}.ag-cs-quota-pace{padding:1.5px 7px;font-size:10px;border:1px solid var(--_kb);color:var(--muted-foreground);background:color-mix(in srgb,currentColor 7%,#0000);box-shadow:var(--_sp);&[data-pace=\"ok\"]{color:var(--ag-cs-accent);border-color:color-mix(in srgb,currentColor 24%,var(--_kb))}&[data-pace=\"tight\"]{color:#FBBF24;border-color:#F59E0B47}&[data-pace=\"low\"]{color:#F87171;border-color:#EF44444D}}.ag-cs-quota-win{gap:4px}.ag-cs-quota-win-row{align-items:baseline;font-size:11px}.ag-cs-quota-win-lbl{color:var(--muted-foreground);font-size:10.5px}.ag-cs-quota-win-val{color:var(--foreground);font-family:var(--ag-cs-mono-stack);font-size:11px;text-align:right;font-variant-numeric:tabular-nums}.ag-cs-quota-bar{position:relative;height:5px;background:var(--_k1);box-shadow:var(--_kw);overflow:hidden}.ag-cs-qbar-solid{position:absolute;inset:0 auto 0 0;color:var(--ag-cs-accent);background:linear-gradient(90deg,currentColor,color-mix(in srgb,currentColor 72%,#FFF))}.ag-cs-quota-win[data-warn=\"1\"] .ag-cs-qbar-solid{background:linear-gradient(90deg,#D97706,#FBBF24)}.ag-cs-quota-win[data-warn=\"2\"] .ag-cs-qbar-solid{background:linear-gradient(90deg,#DC2626,#F87171)}.@P-seat[data-expanded=\"1\"]{align-items:stretch}.@P[data-expanded=\"1\"]{width:100%;container-type:inline-size}.@P[data-expanded=\"1\"] .@P-body{padding:16px 16px 15px;gap:14px}.ag-cs-hs-exp-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;margin:0;border:1px solid var(--_kb);border-radius:6px;background:var(--_tb);color:var(--muted-foreground);cursor:pointer;flex:none;transition:background-color .14s ease,border-color .14s ease,color .14s ease,transform .12s cubic-bezier(.22,1,.36,1)}.ag-cs-hs-exp-btn:hover{background:var(--ag-cs-hover-wash);border-color:var(--ag-cs-border-2);color:var(--foreground)}.ag-cs-hs-exp-btn:active{transform:scale(.94)}.ag-cs-hs-exp-btn[aria-expanded=\"true\"]{color:var(--_a);border-color:color-mix(in srgb,currentColor 32%,#0000);background:color-mix(in srgb,currentColor 10%,#0000)}.ag-cs-hs-exp-btn:focus-visible,.ag-cs-hs-sync:focus-visible,.ag-cs-hs-inspect:focus-visible,.ag-cs-home-model:focus-visible{outline:2px solid var(--_a);outline-offset:1px}.ag-cs-hs-exp-btn svg,.ag-cs-hs-inspect svg{width:13px;height:13px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex:none}.ag-cs-hs-split{display:grid;grid-template-columns:minmax(0,1.58fr) minmax(0,1fr);gap:18px;align-items:stretch;min-width:0}.ag-cs-hs-main{display:flex;flex-direction:column;gap:12px;min-width:0}.ag-cs-hs-main .ag-cs-home-stats{gap:7px}.ag-cs-hs-main .ag-cs-home-stat{padding:8px 10px}.ag-cs-hs-main .ag-cs-home-local-note{margin-top:auto}.ag-cs-hs-side{display:flex;flex-direction:column;justify-content:space-between;gap:12px;min-width:0;padding-left:18px;border-left:1px solid var(--_kd)}.ag-cs-hs-side-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}.ag-cs-hs-side-title{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;letter-spacing:.02em;color:var(--muted-foreground);white-space:nowrap}.ag-cs-hs-dot{width:6px;height:6px;border-radius:999px;background:var(--ag-cs-accent);opacity:.86;flex:none}.ag-cs-hs-dot[data-pace=\"tight\"]{background:#F59E0B}.ag-cs-hs-dot[data-pace=\"low\"]{background:#EF4444}.ag-cs-hs-sync{appearance:none;height:22px;padding:0 8px;border:1px solid var(--_kb);border-radius:6px;background:var(--_tb);box-shadow:var(--_sp);color:var(--muted-foreground);font-family:inherit;font-size:10.5px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background-color .14s ease,border-color .14s ease,color .14s ease}.ag-cs-hs-sync:hover:not(:disabled){color:var(--foreground);border-color:var(--ag-cs-border-2);background:var(--ag-cs-hover-wash)}.ag-cs-hs-sync:disabled{opacity:.55;cursor:default}.ag-cs-hs-pools{display:flex;flex-direction:column;gap:10px;flex:1 1 auto;justify-content:flex-start;min-width:0}.ag-cs-hs-pool{display:flex;flex-direction:column;gap:8px;padding:10px 11px;border-radius:var(--ag-cs-r-md);border:1px solid var(--_kb);background:var(--_tb);box-shadow:var(--_sp);min-width:0;transition:var(--_t3),box-shadow .14s ease}.ag-cs-hs-pool:hover{border-color:var(--ag-cs-border-2);background:color-mix(in srgb,var(--foreground) 4.8%,var(--card));box-shadow:var(--_sp),0 2px 8px -4px #0000003D}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pool:hover{box-shadow:inset 0 1px 0 #FFFFFFF5,0 2px 6px -2px #0F172A14}.ag-cs-hs-pool-head{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}.ag-cs-hs-pool-name{font-size:12px;font-weight:600;line-height:16px;letter-spacing:-.01em;color:var(--foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.ag-cs-hs-pace{flex:none;padding:1px 6px;border-radius:999px;font-size:9.5px;font-weight:600;line-height:14px;border:1px solid var(--_kb);color:var(--muted-foreground);background:color-mix(in srgb,currentColor 7%,#0000)}.ag-cs-hs-pace[data-pace=\"ok\"]{color:var(--ag-cs-accent);border-color:color-mix(in srgb,currentColor 26%,var(--_kb))}.ag-cs-hs-pace[data-pace=\"tight\"]{color:#FBBF24;border-color:#F59E0B4D}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pace[data-pace=\"tight\"]{color:#B45309;border-color:#D977064D}.ag-cs-hs-pace[data-pace=\"low\"]{color:#F87171;border-color:#EF444452}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pace[data-pace=\"low\"]{color:#DC2626;border-color:#DC26264D}.ag-cs-hs-tracks{display:flex;flex-direction:column;gap:7px;min-width:0}.ag-cs-hs-track{display:flex;flex-direction:column;gap:4px;min-width:0}.ag-cs-hs-track-row{display:flex;align-items:baseline;justify-content:space-between;gap:6px;min-width:0}.ag-cs-hs-track-lbl{flex:none;font-size:10.5px;font-weight:500;line-height:14px;color:var(--muted-foreground);white-space:nowrap}.ag-cs-hs-track-val{flex:none;display:inline-flex;align-items:baseline;gap:5px;font-family:var(--ag-cs-mono-stack);font-size:11px;font-weight:600;line-height:14px;color:var(--foreground);font-variant-numeric:tabular-nums}.ag-cs-hs-track-eta{font-size:10px;font-weight:400;color:var(--muted-foreground);opacity:.88}.ag-cs-hs-bar{position:relative;height:4.5px;border-radius:999px;background:var(--_k1);box-shadow:var(--_kw);overflow:hidden}.ag-cs-hs-fill{position:absolute;inset:0 auto 0 0;border-radius:999px;transform-origin:0 50%;background:linear-gradient(90deg,var(--ag-cs-accent),color-mix(in srgb,var(--ag-cs-accent) 72%,#FFF))}.ag-cs-hs-pool[data-quota-kind=\"gemini\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#3B82F6,#60A5FA)}.ag-cs-hs-pool[data-quota-kind=\"claude\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#D97757,#F29674)}.ag-cs-hs-pool[data-quota-kind=\"gemini-argon\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#7C6BF5,#A78BFA)}.ag-cs-hs-pool[data-quota-kind=\"other\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#14B8A6,#2DD4BF)}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pool[data-quota-kind=\"gemini\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#2563EB,#38BDF8)}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pool[data-quota-kind=\"claude\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#C95D3A,#E57A54)}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pool[data-quota-kind=\"gemini-argon\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#6366F1,#8B5CF6)}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pool[data-quota-kind=\"other\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#0D9488,#14B8A6)}.ag-cs-hs-pool .ag-cs-hs-track[data-warn=\"1\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#D97706,#FBBF24)}.ag-cs-hs-pool .ag-cs-hs-track[data-warn=\"1\"] .ag-cs-hs-track-pct{color:#FBBF24}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pool .ag-cs-hs-track[data-warn=\"1\"] .ag-cs-hs-track-pct{color:#B45309}.ag-cs-hs-pool .ag-cs-hs-track[data-warn=\"2\"] .ag-cs-hs-fill{background:linear-gradient(90deg,#DC2626,#F87171)}.ag-cs-hs-pool .ag-cs-hs-track[data-warn=\"2\"] .ag-cs-hs-track-pct{color:#F87171}:where(html[data-ag-cs-theme=\"light\"],html>body:is(.theme-light,.light-theme,.light)) .ag-cs-hs-pool .ag-cs-hs-track[data-warn=\"2\"] .ag-cs-hs-track-pct{color:#DC2626}.ag-cs-hs-empty{padding:20px 6px;font-size:11.5px;line-height:1.45;color:var(--muted-foreground);text-align:center;opacity:.86}.ag-cs-hs-side-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px solid var(--_kd)}.ag-cs-hs-summary{display:inline-flex;align-items:center;gap:6px;min-width:0;font-size:11px;font-weight:500;line-height:16px;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ag-cs-hs-inspect{appearance:none;display:inline-flex;align-items:center;gap:3px;height:22px;padding:0 7px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--ag-cs-accent);font-family:inherit;font-size:11px;font-weight:500;cursor:pointer;white-space:nowrap;flex:none;transition:background-color .14s ease,border-color .14s ease,color .14s ease}.ag-cs-hs-inspect:hover{background:color-mix(in srgb,var(--ag-cs-accent) 11%,#0000);border-color:color-mix(in srgb,var(--ag-cs-accent) 28%,#0000)}.@P[data-ag-hs-anim=\"expand\"] .ag-cs-hs-side{animation:ag-hs-side-in .22s cubic-bezier(.22,1,.36,1) .055s both}.@P[data-ag-hs-anim=\"expand\"] .ag-cs-hs-fill{animation:ag-hs-bar-in .28s cubic-bezier(.22,1,.36,1) .09s both}.@P[data-ag-hs-anim=\"collapse-out\"] .ag-cs-hs-side{transition:opacity .11s cubic-bezier(.32,0,.67,0),transform .11s cubic-bezier(.32,0,.67,0);opacity:0;transform:translate3d(10px,0,0)}.@P[data-ag-hs-anim=\"collapse-in\"] .ag-cs-home-stats{animation:ag-hs-compact-in .18s cubic-bezier(.22,1,.36,1) both}@keyframes ag-hs-side-in{0%{opacity:0;transform:translate3d(12px,0,0)}to{opacity:1;transform:translate3d(0,0,0)}}@keyframes ag-hs-bar-in{0%{transform:scaleX(0)}to{transform:scaleX(1)}}@keyframes ag-hs-compact-in{0%{opacity:.86;transform:translate3d(0,3px,0)}to{opacity:1;transform:translate3d(0,0,0)}}html:is([data-ag-cs-motion=\"off\"],[data-ag-cs-perf-mode=\"performance\"],[data-ag-cs-battery-saving=\"1\"]) :is(.ag-cs-hs-side,.ag-cs-hs-fill,.ag-cs-home-stats,.ag-cs-home-chart-seg,.ag-cs-home-model,.ag-cs-home-chart-svg,.ag-cs-home-chart-peak){animation:none!important;transition:none!important}@container (max-width:680px){.ag-cs-hs-split{grid-template-columns:1fr;gap:14px}.ag-cs-hs-side{padding-left:0;border-left:0;padding-top:12px;border-top:1px solid var(--_kd)}}@media (max-width:680px){.ag-cs-hs-split{grid-template-columns:1fr;gap:14px}.ag-cs-hs-side{padding-left:0;border-left:0;padding-top:12px;border-top:1px solid var(--_kd)}}.ag-cs-home-chart-seg{cursor:pointer;transition:opacity .14s ease,background-color .14s ease}.ag-cs-home-model{cursor:pointer;user-select:none;transition:background-color .12s ease,opacity .14s ease,box-shadow .14s ease}.ag-cs-home-chart[data-ag-hl]{& .ag-cs-home-chart-col{opacity:1;&[data-ag-dim]{opacity:.45}}& :is(.ag-cs-home-chart-svg,.ag-cs-home-chart-peak){opacity:.2;transition:opacity .14s ease}& .ag-cs-home-chart-seg[data-hl]{box-shadow:inset 0 1px 0 rgba(255,255,255,.32)}}html>body :is(.ag-cs-home-chart,.ag-cs-home-models)[data-ag-hl] :is(.ag-cs-home-chart-seg,.ag-cs-home-model-swatch)[data-ag-mc][data-ag-dim]{background-color:color-mix(in srgb,var(--muted-foreground) 28%,#0000);opacity:.38}.ag-cs-home-models[data-ag-hl] .ag-cs-home-model{&[data-ag-dim]{opacity:.44}&[data-hl]{background:var(--ag-cs-hover-wash);opacity:1}&[data-selected]{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--_a) 45%,#0000)}}".replace(/@P/g, 'ag-cs-home-' + 'panel');

  const readExpandedPref = (s) => { try { return s?.getItem?.(EXPAND_STORAGE_KEY) === '1'; } catch { return false; } };
  const writeExpandedPref = (s, v) => { try { s?.setItem?.(EXPAND_STORAGE_KEY, v ? '1' : '0'); } catch {} };
  const isMotionDisabled = (doc, win) => {
    const r = doc?.documentElement, g = (k) => r?.getAttribute?.(k);
    if (g('data-ag-cs-motion') === 'off' || g('data-ag-cs-perf-mode') === 'performance' || g('data-ag-cs-battery-saving') === '1') return true;
    try { return !!((win || G)?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches && g('data-ag-cs-ignore-rm') !== '1'); } catch { return false; }
  };
  const syncExpandedAttrs = (seat, el, on) => {
    for (const n of [seat, el]) if (n) on ? n.setAttribute?.('data-expanded', '1') : n.removeAttribute?.('data-expanded');
  };
  const animStates = typeof WeakMap === 'function' ? new WeakMap() : null, fbAnim = { seq: 0, t: 0, ct: 0, r: 0 };
  const getAnimState = (el) => {
    if (!el || !animStates) return fbAnim;
    let s = animStates.get(el);
    if (!s) animStates.set(el, s = { seq: 0, t: 0, ct: 0, r: 0 });
    return s;
  };
  const resetAnim = (el) => {
    if (!el) return;
    el.removeAttribute?.('data-ag-hs-anim');
    const st = el.style;
    if (st) st.transition = st.transform = st.transformOrigin = st.clipPath = st.willChange = '';
  };
  const cancelPanelAnim = (el, win) => {
    const s = getAnimState(el), h = win || G, ct = h.clearTimeout || G.clearTimeout, cr = h.cancelAnimationFrame || G.cancelAnimationFrame;
    s.seq += 1;
    for (const [fn, k] of [[ct, 't'], [ct, 'ct'], [cr, 'r']]) if (s[k]) { try { fn?.(s[k]); } catch {} s[k] = 0; }
    resetAnim(el);
    return s.seq;
  };
  const syncRim = (win) => { try { (win?.__agPrismRimSync || G.__agPrismRimSync)?.(); } catch {} };

  const animatePanelToggle = (el, nextExpanded, commitDomFn, doc, win) => {
    const h = win || G, seq = cancelPanelAnim(el, h), s = getAnimState(el);
    const rect = el?.getBoundingClientRect?.(), raf = isFn(h.requestAnimationFrame) ? h.requestAnimationFrame.bind(h) : null;
    const setT = isFn(h.setTimeout) ? h.setTimeout.bind(h) : G.setTimeout;
    if (!el || !(rect?.width > 0 && rect.height > 0) || !raf || isMotionDisabled(doc, h)) {
      commitDomFn(); syncRim(h);
      return { animated: false, durationMs: 0, seq };
    }
    const st = el.style, E = 'cubic-bezier(.22,1,.36,1)', R = 'round 13px', T0 = 'translate3d(0,0,0)';
    const prep = (tag, wc, to, tr, cp) => {
      el.setAttribute('data-ag-hs-anim', tag);
      st.willChange = wc; st.transition = 'none';
      if (to) st.transformOrigin = to;
      if (tr) st.transform = tr;
      if (cp) st.clipPath = cp;
      void el.offsetWidth;
    };
    const onRaf = (fn) => { s.r = raf(() => { s.r = 0; if (s.seq === seq) fn(); }); };
    const cleanAfter = (ms) => { s.ct = setT(() => { s.ct = 0; if (s.seq === seq) { cancelPanelAnim(el, h); syncRim(h); } }, ms); };
    if (nextExpanded) {
      commitDomFn(); syncRim(h);
      const lr = el.getBoundingClientRect(), dx = Math.round(rect.left - lr.left), dy = Math.round(rect.top - lr.top);
      const cr = Math.max(0, Math.round(lr.width - rect.width)), cb = Math.max(0, Math.round(lr.height - rect.height));
      if (cr <= 2 && Math.abs(dx) <= 1 && Math.abs(dy) <= 1) return { animated: false, durationMs: 0, seq };
      prep('expand', 'transform, clip-path', '0 0', `translate3d(${dx}px,${dy}px,0)`, `inset(0 ${cr}px ${cb}px 0 ${R})`);
      onRaf(() => { st.transition = `transform 240ms ${E},clip-path 240ms ${E}`; st.transform = T0; st.clipPath = `inset(0 0 0 0 ${R})`; });
      cleanAfter(385);
      return { animated: true, durationMs: 240, seq };
    }
    el.querySelector?.('[data-ag-hs-expand]')?.setAttribute('aria-expanded', 'false');
    const finishCollapse = () => {
      if (s.seq !== seq) return;
      if (s.r) { try { (h.cancelAnimationFrame || G.cancelAnimationFrame)?.(s.r); } catch {} s.r = 0; }
      resetAnim(el); commitDomFn(); syncRim(h);
      prep('collapse-in', 'transform', '0 0', `${T0} scale(1.015,.994)`);
      onRaf(() => { st.transition = `transform 190ms ${E}`; st.transform = `${T0} scale(1,1)`; });
      cleanAfter(225);
    };
    if (el.querySelector?.('.ag-cs-hs-side') && rect.width > 522) {
      const clip = Math.max(0, Math.round(rect.width - 520));
      prep('collapse-out', 'clip-path', '', '', `inset(0 0 0 0 ${R})`);
      onRaf(() => { st.transition = 'clip-path 110ms cubic-bezier(.32,0,.67,0)'; st.clipPath = `inset(0 ${clip}px 0 0 ${R})`; });
      s.t = setT(() => { s.t = 0; finishCollapse(); }, 118);
      return { animated: true, durationMs: 300, seq };
    }
    finishCollapse();
    return { animated: true, durationMs: 190, seq };
  };

  const makeEl = (doc, tag, cls, text, attrs) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    if (attrs) for (const k in attrs) if (attrs[k] != null) el.setAttribute(k, String(attrs[k]));
    return el;
  };
  const ap = (p, ...cs) => { for (const c of cs) if (c) p.appendChild(c); return p; };
  const makeSvgIcon = (doc, d) => {
    if (!isFn(doc?.createElementNS)) return null;
    const ns = 'http://www.w3.org/2000/svg', s = doc.createElementNS(ns, 'svg'), p = doc.createElementNS(ns, 'path');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
    p.setAttribute('d', d);
    return ap(s, p);
  };
  const createExpandToggleButton = (doc, expanded, lang, onToggle) => {
    const S = getExpandStrings(lang), tip = expanded ? S.collapse : S.expand;
    const btn = makeEl(doc, 'button', 'ag-cs-hs-exp-btn', null, { 'data-ag-hs-expand': '1', 'aria-expanded': String(!!expanded), 'aria-label': tip });
    btn.type = 'button'; btn.title = tip;
    ap(btn, makeSvgIcon(doc, expanded ? 'M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7' : 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7'));
    btn.addEventListener('click', onToggle);
    return btn;
  };
  const resolvePoolTracks = (u, grp, nowMs) => {
    if (!grp || !isFn(u?.quotaWindows)) return [];
    const out = [];
    for (const [windowKey, b] of u.quotaWindows(grp)) {
      const lr = u.quotaRemaining?.(b, nowMs) ?? null;
      if (lr === null) continue;
      const fc = u.quotaForecast?.(b, windowKey, nowMs);
      out.push({
        windowKey,
        remaining: Math.max(0, Math.min(1, isFin(fc?.remaining) ? fc.remaining : lr)),
        resetInMs: isFin(fc?.resetInMs) ? fc.resetInMs : 0,
      });
    }
    return out;
  };
  const resolvePaceBadge = (r, ui, fb) =>
    r > 1 ? ['idle', '—'] : r <= 0.15 ? ['low', ui.quotaLow || fb?.[5] || 'Low Quota'] : r <= 0.35 ? ['tight', ui.quotaTight || fb?.[6] || 'Running Low'] : ['ok', ui.quotaHealthy || fb?.[7] || 'Healthy'];

  const renderExpandedOverview = ({ panel, doc, mainNodes, lang, ui, fb, liveQuotaSnap, quotaPending, usageCore, onSyncQuota, onInspectQuotas }) => {
    const S = getExpandStrings(lang), nowMs = Date.now();
    const mk = (t, c, x, a) => makeEl(doc, t, c ? 'ag-cs-hs-' + c : '', x, a);
    const dv = (c, x, a) => mk('div', c, x, a), sp = (c, x, a) => mk('span', c, x, a);
    const syncBtn = mk('button', 'sync', quotaPending ? (ui.thinkingEllipsis || '…') : S.sync, { 'data-ag-hs-sync': '1' });
    syncBtn.type = 'button'; syncBtn.disabled = !!quotaPending; syncBtn.addEventListener('click', onSyncQuota);
    const poolsWrap = dv('pools'), resolved = [];
    let overallMin = 2;
    for (const grp of liveQuotaSnap?.groups || []) {
      const tracks = resolvePoolTracks(usageCore, grp, nowMs);
      if (!tracks.length) continue;
      let pMin = 2;
      for (const tr of tracks) { pMin = Math.min(pMin, tr.remaining); overallMin = Math.min(overallMin, tr.remaining); }
      resolved.push([grp, tracks, pMin]);
    }
    if (!resolved.length) ap(poolsWrap, dv('empty', quotaPending ? S.loading : S.empty));
    else for (const [grp, tracks, pMin] of resolved) {
      const [pk, pt] = resolvePaceBadge(pMin, ui, fb), label = usageCore?.quotaGroupLabel?.(grp, lang) || grp.name || grp.id || '';
      const nameEl = sp('pool-name', label), tracksEl = dv('tracks');
      nameEl.title = label;
      for (const tr of tracks) {
        const wk = tr.windowKey === 'weekly', w = tr.remaining <= 0.15 ? '2' : tr.remaining <= 0.35 ? '1' : null;
        const fill = mk('i', 'fill'); fill.style.width = `${(tr.remaining * 100).toFixed(1)}%`;
        ap(tracksEl, ap(
          dv('track', null, w ? { 'data-win': wk ? 'weekly' : '5h', 'data-warn': w } : { 'data-win': wk ? 'weekly' : '5h' }),
          ap(dv('track-row'), sp('track-lbl', wk ? S.weekly : S.fiveHour),
            ap(sp('track-val'), sp('track-pct', `${Math.round(tr.remaining * 100)}%`), tr.resetInMs > 0 && usageCore?.shortEta ? sp('track-eta', usageCore.shortEta(tr.resetInMs, lang)) : null)),
          ap(dv('bar'), fill)
        ));
      }
      ap(poolsWrap, ap(dv('pool', null, { 'data-quota-kind': usageCore?.quotaGroupKind?.(grp) || 'other' }), ap(dv('pool-head'), nameEl, sp('pace', pt, { 'data-pace': pk })), tracksEl));
    }
    const [opk, opt] = resolvePaceBadge(overallMin, ui, fb);
    const summaryEl = ap(sp('summary'), ...(resolved.length ? [mk('i', 'dot', null, { 'data-pace': opk, 'aria-hidden': 'true' }), sp('', `${S.poolCount.replace('{n}', String(resolved.length))} · ${opt}`)] : [sp('', S.pools)]));
    const inspectBtn = ap(mk('button', 'inspect', null, { 'data-ag-hs-inspect': '1' }), sp('', S.inspect), makeSvgIcon(doc, 'M9 6l6 6-6 6'));
    inspectBtn.type = 'button'; inspectBtn.addEventListener('click', onInspectQuotas);
    ap(panel, ap(
      dv('split', null, { 'data-ag-hs-layout': '2col' }),
      ap(dv('main'), ...(mainNodes || [])),
      // Use <div role="region"> instead of <aside> so prism-rim-canvas SB_SEL ('aside,...') never clips the rim.
      ap(dv('side', null, { 'data-ag-hs-quotas': '1', role: 'region', 'aria-label': S.pools }),
        ap(dv('side-head'), ap(sp('side-title'), mk('i', 'dot', null, { 'aria-hidden': 'true' }), sp('', S.pools)), syncBtn),
        poolsWrap, ap(dv('side-foot'), summaryEl, inspectBtn))
    ));
  };

  const bindModelHighlight = (chartEl, listEl, columns, dayTotals, models, fmtDate, fmtTok, sel, sa = (e, k, v) => e?.setAttribute?.(k, v), grd = (f) => f()) => {
    if (!listEl) return null;
    const dm = (e) => e?.getAttribute?.('data-model') || '', fl = (e, a, on) => e && (on ? sa(e, a, '1') : e.removeAttribute?.(a));
    const up = (t, c) => { for (let n = t; n; n = n.parentElement) if (` ${n.className} `.includes(` ${c} `)) return n; };
    if (sel() && !(models || []).some((m) => m?.id === sel())) sel('');
    const D = 'data-ag-dim', H = 'data-hl', cEls = chartEl && columns?.length ? chartEl.querySelectorAll?.('.ag-cs-home-chart-col') || [] : [];
    const dates = cEls.length ? columns.map((c) => fmtDate(c.date)) : [];
    for (const e of listEl.children || []) if (dm(e)) { sa(e, 'role', 'button'); sa(e, 'tabindex', '0'); sa(e, 'aria-pressed', 'false'); }
    let hl = '';
    const apply = (id, force) => {
      const nx = id || '';
      if (!force && nx === hl) return;
      hl = nx;
      const on = !!nx, pin = sel(), mk = (e, h) => { fl(e, H, h); fl(e, D, on && !h); };
      grd(() => {
        fl(chartEl, 'data-ag-hl', on); fl(listEl, 'data-ag-hl', on);
        for (let i = 0; i < cEls.length && i < columns.length; i++) {
          const e = cEls[i], ms = columns[i].models || {}, mt = on && +ms[nx] > 0 ? +ms[nx] : 0;
          fl(e, D, on && !mt);
          e.title = `${dates[i]} · ${on ? `${nx}: ${fmtTok(mt)} / ` : ''}${fmtTok(+dayTotals?.[i] || 0)}`;
          for (const s of e.children || []) if (dm(s)) mk(s, on && dm(s) === nx);
        }
        for (const e of listEl.children || []) {
          const id2 = dm(e);
          if (!id2) continue;
          const h = on && id2 === nx, p = pin === id2;
          mk(e, h); fl(e, 'data-selected', p); sa(e, 'aria-pressed', String(p)); fl(e.children?.[0], D, on && !h);
        }
      });
    };
    const tog = (id) => { const nx = sel() === id ? '' : id; sel(nx); apply(nx, 1); }, clr = () => { if (sel()) { sel(''); apply('', 1); } };
    const onEv = (e, t, f) => e?.addEventListener(t, f), rowOf = (e) => up(e.target, 'ag-cs-home-model');
    onEv(listEl, 'click', (e) => { const r = rowOf(e); if (r) tog(dm(r)); });
    onEv(listEl, 'keydown', (e) => {
      if (e.key === 'Escape') clr();
      else if (e.key === 'Enter' || e.key === ' ') { const r = rowOf(e); if (r) { e.preventDefault?.(); tog(dm(r)); } }
    });
    onEv(listEl, 'mouseover', (e) => { if (!sel()) { const r = rowOf(e); if (r) apply(dm(r)); } });
    onEv(listEl, 'mouseleave', () => { if (!sel()) apply(''); });
    onEv(chartEl, 'click', (e) => { const s = up(e.target, 'ag-cs-home-chart-seg'); s ? tog(dm(s)) : clr(); });
    if (sel()) apply(sel(), 1);
    return apply;
  };

  const api = {
    EXPAND_STORAGE_KEY,
    EXPAND_I18N,
    EXPAND_CSS,
    normalizeExpandLang,
    getExpandStrings,
    readExpandedPref,
    writeExpandedPref,
    isMotionDisabled,
    syncExpandedAttrs,
    cancelPanelAnim,
    animatePanelToggle,
    createExpandToggleButton,
    resolvePoolTracks,
    renderExpandedOverview,
    bindModelHighlight,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  G.__agPrismHomeExpand = api;
})(typeof globalThis < 'u' ? globalThis : window);
