// Channel 13 Companion: Classic Vial Card Styles, L10N & Quota/Forecast Helpers
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;

 const PORTAL_ID = 'ag-prism-pulse-card-portal';
 const CARD_ATTR = 'data-ag-prism-classic-card';
 const COMPACT_ATTR = 'data-ag-prism-compact-btn';
 const NO_TR = [['translate', 'no'], ['data-ag-no-i18n', ''], ['data-ag-owned', '1'], ['data-ag-localization-skip', 'true'], ['data-no-translate', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1']];
 const SVG_NS = 'http://www.w3.org/2000/svg';

 const KEYS = ['ctxTitle', 'used', 'free', 'sys', 'msg', 'tool', 'spK', 'ttK', 'caK', 'quotaTitle', 'fiveH', 'weekly', 'ok', 'tight', 'exhaust', 'idle', 'compactTip', 'refreshTip', 'quotaLoading', 'quotaEmpty', 'otherGrp', 'otherFull', 'etaFmt'];
 const pack = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
 const L10N = {
  'zh-CN': pack(['上下文窗口', '已用', '剩余', '系统', '对话', '工具', '速率', '首字', '缓存', '模型配额', '5h', '周', '充裕', '偏紧', '提前耗尽', '待命', '上下文已达 {p}%，点击填入 /compact', '刷新遥测与配额', '配额加载中…', '暂无配额数据', '配额', '模型配额', '约 {e}']),
  en: pack(['Context Window', 'used', 'free', 'System', 'Chat', 'Tools', 'Speed', 'TTFT', 'Cache', 'Model Quota', '5h', 'Wk', 'On track', 'Fast', 'Depleting', 'Standby', 'Context at {p}% — click to insert /compact', 'Refresh telemetry & quota', 'Loading quota…', 'No quota data', 'Quota', 'Model Quota', '~{e}']),
  ja: pack(['コンテキスト', '使用', '残り', 'システム', '会話', 'ツール', '速度', '初回', 'キャッシュ', 'モデル枠', '5h', '週', '良好', '速め', '枯渇予測', '待機', 'コンテキスト {p}% — /compact を入力', '計測と枠を更新', '枠を読込中…', '枠データなし', '枠', 'モデル枠', '約{e}']),
  de: pack(['Kontextfenster', 'belegt', 'frei', 'System', 'Chat', 'Tools', 'Tempo', 'TTFT', 'Cache', 'Kontingent', '5h', 'Woche', 'Im Plan', 'Hoch', 'Erschöpft', 'Bereit', 'Kontext {p}% — /compact einfügen', 'Telemetrie & Kontingent aktualisieren', 'Kontingent lädt…', 'Keine Kontingentdaten', 'Limit', 'Kontingent', '~{e}']),
 };
 const ETA_U = { 'zh-CN': ['天', '时', '分', ''], en: ['d', 'h', 'm', ' '], ja: ['日', '時間', '分', ''], de: ['T', 'Std', 'm', ' '] };
 const ACCENT_PALS = {
  cobalt: [['#1b49b2', '#3186ff', '#5cc6fc'], ['#1d4ed8', '#2563eb', '#0284c7']],
  iris: [['#5b21b6', '#8b5cf6', '#c084fc'], ['#5b21b6', '#7c3aed', '#a855f7']],
  amber: [['#92400e', '#f59e0b', '#fcd34d'], ['#92400e', '#d97706', '#ea580c']],
  mono: [['#475569', '#94a3b8', '#cbd5e1'], ['#334155', '#475569', '#64748b']],
  critical: [['#c75714', '#f59e0b', '#ffdb47'], ['#7c3aed', '#ea580c', '#f59e0b']],
 };

 const resolveLang = (raw, doc) => {
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s || s === 'auto') {
   const dl = doc?.documentElement?.getAttribute?.('data-ag-cs-lang');
   if (dl && dl !== 'auto') return resolveLang(dl, null);
   const nav = typeof navigator !== 'undefined' ? navigator.language : '';
   return nav ? resolveLang(nav, null) : 'en';
  }
  return /^(?:zh|yue)/.test(s) ? 'zh-CN' : /^(?:ja|jp)/.test(s) ? 'ja' : /^de/.test(s) ? 'de' : 'en';
 };
 const getT = (lang, doc) => L10N[resolveLang(lang, doc)] || L10N.en;
 const markNoTr = (el) => { if (el?.setAttribute) for (const [k, v] of NO_TR) el.setAttribute(k, v); return el; };
 const mk = (doc, t, c, x) => { const e = doc.createElement(t); if (c) e.className = c; if (x !== undefined) e.textContent = x; return e; };
 const setTx = (el, v) => { const s = String(v ?? ''); if (el && el.textContent !== s) el.textContent = s; };
 const readHostVisuals = (doc) => {
  const de = doc?.documentElement;
  const gA = (k) => de?.getAttribute?.(k) || '';
  const th = gA('data-ag-cs-theme');
  const isLight = th === 'light' || (th !== 'dark' && /\b(?:theme-light|light-theme|light)\b/.test(`${de?.className || ''} ${doc?.body?.className || ''}`));
  const pal = gA('data-ag-cs-palette') === 'warm' ? 'warm' : 'obsidian';
  const preset = isLight && pal === 'warm' ? 'alabaster' : gA('data-ag-cs-light-preset') === 'alabaster' ? 'alabaster' : 'crystal';
  const rawAcc = gA('data-ag-cs-accent');
  const accent = rawAcc === 'cobalt' || rawAcc === 'iris' || rawAcc === 'amber' || rawAcc === 'mono' ? rawAcc : (pal === 'warm' ? 'amber' : 'cobalt');
  const corners = gA('data-ag-cs-corners');
  const motion = gA('data-ag-cs-motion') || 'ultra';
  const fps = gA('data-ag-cs-target-fps') || '180';
  return { isDark: !isLight, pal, preset, accent, corners: corners === 'sharp' || corners === 'soft' ? corners : 'balanced', motion, fps };
 };
 const getPalCols = (isDark, accent, critical) => (ACCENT_PALS[critical ? 'critical' : accent] || ACCENT_PALS.cobalt)[isDark ? 0 : 1];

 // Authentic cd2519a frosted-glass card & vial rail styling
 const CARD_CSS = `
:host{position:fixed;z-index:2147483000;pointer-events:none;left:0;bottom:0;top:auto;--ez:cubic-bezier(.22,1,.36,1);--ls:cubic-bezier(.22,1.22,.36,1);--ui:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;--mo:var(--ag-cs-mono-stack,"JetBrains Mono","Cascadia Code",ui-monospace,SFMono-Regular,monospace);--cr:10px;--bf:blur(22px) saturate(145%);--c:linear-gradient(160deg,#12151ff5,#0b0d13fa);--b:#ffffff14;--sp:#ffffff1a;--s:0 18px 46px #000a;--f:#eef1f7;--t:#ffffff11;--d:rgba(255,255,255,.06);--ch:#dae2f0db;--mu:#94a0b6b8;--lb:#b8c2d4d9;--hv:#ffffff12;--ct:#ffffff0c;--ac:#3186ff;--em:#5cc6fc;--g0:#1b49b2;--ok:#34d399;--wn:#f59e0b;--er:#f87171;--sl:#3186ff29}
@supports(animation-timing-function:linear(0,1)){:host{--ls:linear(0,.38,.82,1.01,1.028,1.008,1)}}
:host([hidden]){display:none!important}
:host([data-pv-light="1"]){--bf:none;--c:#FFFFFF;--b:rgba(15,23,42,.135);--sp:#fff;--s:0 2px 6px rgba(15,23,42,.07),0 14px 34px -6px rgba(30,58,138,.14),0 0 0 1px rgba(15,23,42,.06);--f:#0f172a;--t:rgba(15,23,42,.085);--d:rgba(15,23,42,.1);--ch:#1e293b;--mu:#475569;--lb:#334155;--hv:rgba(37,99,235,.08);--ct:#f4f7fb;--ac:#2563eb;--em:#0284c7;--g0:#1d4ed8;--ok:#059669;--wn:#ea580c;--er:#dc2626;--sl:rgba(37,99,235,.12)}
:host([data-pv-light="1"][data-pv-preset="alabaster"]){--b:rgba(42,32,20,.14);--s:0 2px 6px rgba(42,32,20,.07),0 14px 32px -6px rgba(68,52,32,.14),0 0 0 1px rgba(42,32,20,.06);--f:#1c1917;--t:rgba(42,32,20,.085);--d:rgba(42,32,20,.1);--ch:#292524;--mu:#57534e;--lb:#44403c;--ct:#f6f4ee}
:host(:not([data-pv-light="1"])[data-pv-pal="warm"]){--c:linear-gradient(160deg,#1c1916f5,#12100efa);--b:#f5efe616;--d:#f5efe610;--f:#f2ede4;--ch:#e5ddd0db;--mu:#a89f91b8;--lb:#cbbba8}
:host([data-pv-corners="sharp"]){--cr:6px}
:host([data-pv-corners="soft"]){--cr:14px}
@keyframes ag-cc-in{0%{opacity:0;transform:translate3d(0,8px,0) scale(.965)}100%{opacity:1;transform:none}}
@keyframes ag-cc-out{0%{opacity:1;transform:none}100%{opacity:0;transform:translate3d(0,7px,0) scale(.965)}}
.card{pointer-events:auto;position:relative;width:min(396px,calc(100vw - 24px));min-height:284px;box-sizing:border-box;padding:12px 13px 12px 116px;border-radius:var(--cr,10px);border:1px solid var(--b);background:var(--c);backdrop-filter:var(--bf);-webkit-backdrop-filter:var(--bf);box-shadow:inset 0 1px 0 var(--sp),var(--s);color:var(--f);font-family:var(--ui);font-variant-numeric:tabular-nums;user-select:none;opacity:0;transform:translate3d(0,8px,0) scale(.965);transform-origin:calc(100% - 28px) 100%;will-change:transform,opacity}
.card[data-state="open"]{opacity:1;transform:none;animation:ag-cc-in .20s var(--ls) both}
.card[data-state="closing"]{animation:ag-cc-out .15s cubic-bezier(.4,0,.2,1) forwards;pointer-events:none}
:host([data-pv-motion="subtle"]) .card[data-state="open"]{animation:ag-cc-in .13s ease-out both}
:host([data-pv-motion="subtle"]) .card[data-state="closing"]{animation:ag-cc-out .11s ease-in forwards}
:host([data-pv-motion="off"]) .card,:host([data-pv-motion="off"]) .pv-seg{animation:none!important;transition-duration:0ms!important}
:host([data-pv-motion="off"]) .card[data-state="open"]{opacity:1;transform:none}
.card::after{content:"";position:absolute;left:0;right:0;top:100%;height:14px}
.pv-rail{position:absolute;left:7px;top:12px;bottom:12px;width:102px;padding:0 5px 0 0;border-right:1px solid var(--d);display:flex;align-items:center;justify-content:center}
.pv-well{width:100%;padding:6px 2px;background:#ffffff06;border:1px solid var(--d);border-radius:calc(var(--cr) - 2px);display:flex;flex-direction:column;align-items:center;gap:3px}
:host([data-pv-light="1"]) .pv-well{background:#EEF3FA;border:1px solid rgba(30,64,175,.11);border-radius:8px;padding:4px 2px;box-shadow:inset 0 1px 2px rgba(15,23,42,.05)}
:host([data-pv-light="1"][data-pv-preset="alabaster"]) .pv-well{background:#F2EFE7;border-color:rgba(68,52,32,.13)}
.pv-hd,.pv-tl,.pv-ft{font-size:10px;font-weight:500;line-height:1.2}
.pv-hd,.pv-tl{width:100%;display:flex;align-items:baseline;justify-content:space-between}
.pv-hd{padding:0 5px;box-sizing:border-box}
.pv-hd span{font-size:9px;font-weight:600;letter-spacing:.06em;opacity:.52}
.pv-hd strong{font-size:11px;font-weight:600;color:var(--f)}
.pv-rail[data-level="warn"] .pv-hd strong{color:var(--wn)}
.pv-rail[data-level="crit"] .pv-hd strong{color:var(--er)}
.pv-slot,.pv-cv{width:96px!important;height:220px!important;min-width:96px;min-height:220px;flex:none;display:block}
.pv-cv{cursor:pointer;background:transparent}
.pv-ft{font-size:9.5px;opacity:.64;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:94px}
:host([data-pv-light="1"]) :is(.pv-hd span,.pv-ft){color:rgba(30,41,59,.62);opacity:1}
.heading{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:5px 8px;padding:0 0 8px;margin-bottom:7px;border-bottom:1px solid var(--d);cursor:grab;user-select:none}
.heading[data-dragging="1"]{cursor:grabbing}
.hero-label{grid-area:1/1;min-width:0;color:var(--lb);font-size:11.5px;font-weight:600;white-space:nowrap}
.pv-acts{grid-area:1/2;justify-self:end;display:inline-flex;align-items:center;gap:4px}
.pv-cmp{height:20px;padding:0 7px;border-radius:999px;border:1px solid #f59e0b6b;background:#f59e0b1f;color:var(--wn);font:600 9.5px/1 var(--ui);cursor:pointer;display:inline-flex;align-items:center}
.pv-cmp:hover{background:#f59e0b38}
.pv-cmp[hidden]{display:none!important}
.rbtn{appearance:none;width:20px;height:20px;padding:0;border-radius:999px;border:1px solid var(--b);background:var(--ct);box-shadow:inset 0 1px 0 var(--sp);color:var(--mu);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:color .14s,border-color .14s,background .14s}
.rbtn:hover{color:var(--f);border-color:#5cc6fc52;background:#3186ff1f}
.rbtn[data-spin="1"] svg{animation:ag-spin .7s linear infinite}
@keyframes ag-spin{to{transform:rotate(360deg)}}
.mtxt{grid-column:1/-1;grid-row:2;max-width:100%;width:fit-content;padding:2px 7px;border-radius:5px;background:var(--ct);border:1px solid var(--b);color:var(--lb);font:500 10.5px/1.35 var(--ui);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mtxt[hidden]{display:none!important}
.hero-row{margin:2px 0 4px;display:flex;flex-direction:column;gap:2px}
.hero-top{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.pct{font-size:16.5px;font-weight:600;letter-spacing:-.02em;line-height:1.2;color:var(--f)}
.pct[data-warn="1"]{color:var(--wn)}
.pct[data-warn="2"]{color:var(--er)}
.sub{font-size:11.5px;font-weight:500;color:var(--lb);white-space:nowrap}
.tok{font:500 10.5px/1.3 var(--mo);color:var(--mu);white-space:nowrap}
.pv-bw{display:flex;flex-direction:column;gap:5px;margin:6px 0 9px}
.pv-trk{position:relative;height:6.5px;padding:1px;border-radius:999px;display:flex;gap:1.5px;overflow:hidden;background:var(--t);box-shadow:inset 0 1px 2px #0006,inset 0 0 0 .5px var(--b)}
.pv-bw[data-warn="1"] .pv-trk{box-shadow:inset 0 0 0 .85px #f59e0b8f}
.pv-seg{height:100%;border-radius:999px;background:linear-gradient(#fff4,transparent 78%) var(--sc,#3186ff);transition:width .22s var(--ez),filter .15s;cursor:pointer}
.pv-seg:hover,.pv-seg[data-hover="1"]{filter:brightness(1.22)}
.pv-seg[data-active="1"]{min-width:2.5px}
.pv-th{position:absolute;left:85%;top:1px;bottom:1px;width:1px;background:#f59e0b8c;pointer-events:none}
.pv-tl{opacity:.78;gap:6px;color:var(--lb)}
:host([data-pv-light="1"]) .pv-tl{opacity:.92}
.pv-tl>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.pv-tl>span:last-child{font-family:var(--mo);font-size:9.5px;color:var(--mu);white-space:nowrap;flex:none}
.kpis{display:flex;border-radius:calc(var(--cr) - 3px);border:1px solid var(--b);background:var(--ct);overflow:hidden;margin-bottom:6px}
.kpi{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:1px;padding:5px 7px}
.kpi+.kpi{border-left:1px solid var(--d)}
.kpi[data-warn="1"]{background:#f59e0b19}
.kpi[data-warn="2"]{background:#f8717121}
.kl{font-size:9.5px;font-weight:500;color:var(--mu);white-space:nowrap}
.kv{display:inline-flex;align-items:baseline;gap:2px;font:600 11.5px/1.2 var(--mo);color:var(--f);white-space:nowrap}
.kpi[data-warn="1"] .kv>span{color:var(--wn)}
.kpi[data-warn="2"] .kv>span{color:var(--er)}
.kv small{font-size:9px;font-weight:400;color:var(--mu)}
.ksub{font:400 9px/1.2 var(--mo);color:var(--mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pills{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:2px}
.pills[hidden]{display:none!important}
.pill{display:inline-flex;align-items:center;gap:4px;padding:2px 7.5px;border-radius:999px;background:var(--ct);border:1px solid var(--d);color:var(--mu);font-size:9.5px;line-height:1.35}
.pill strong{font:500 9.5px/1.35 var(--mo);color:var(--ch)}
.pv-qt{margin-top:8px;padding:8px 0 0;border-top:1px solid var(--d);display:flex;flex-direction:column;gap:6.5px;font-size:10px}
.pv-qh{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
.pv-qtitle,.pv-qtabs{display:inline-flex;align-items:center;gap:5px}
.pv-qtitle{font-weight:600;font-size:11px;color:var(--f)}
.qbadge{border-radius:999px;border:1px solid var(--b);background:var(--ct);padding:1.5px 6.5px;font-size:9.5px;font-weight:600;color:var(--lb);white-space:nowrap}
.qbadge[data-status="ok"]{border-color:#34d39945;background:#34d39914;color:var(--ok)}
.qbadge[data-status="tight"]{color:var(--wn);border-color:#f59e0b57;background:#f59e0b1f}
.qbadge[data-status="exhaust"]{color:var(--er);border-color:#f8717161;background:#f8717120}
.pv-qtabs{padding:2px;border-radius:999px;background:var(--t);border:1px solid var(--b);gap:2px}
.pv-qtabs[hidden]{display:none!important}
.qtab{appearance:none;border:0;border-radius:999px;background:0 0;color:var(--mu);padding:2px 7px;font:500 9.5px/1.2 var(--ui);cursor:pointer;white-space:nowrap;transition:background .14s,color .14s}
.qtab:hover{color:var(--f)}
.qtab[aria-pressed="true"]{background:var(--sl);color:var(--f);box-shadow:inset 0 1px 0 var(--sp)}
.pv-qrows{display:flex;flex-direction:column;gap:6px}
.qrow{display:grid;grid-template-columns:36px 1fr auto;align-items:center;gap:8px}
.qlbl{color:var(--mu);font-size:10px;white-space:nowrap}
.qbar{position:relative;height:6px;border-radius:999px;background:var(--t);box-shadow:inset 0 1px 1.5px #0004;overflow:hidden}
.qs{position:absolute;inset:0 auto 0 0;border-radius:999px;background:linear-gradient(90deg,var(--g0),var(--ac) 62%,var(--em));transition:width .24s var(--ez)}
.qrow[data-warn="1"] .qs{background:linear-gradient(90deg,#d97706,var(--wn))}
.qrow[data-warn="2"] .qs{background:linear-gradient(90deg,#dc2626,var(--er))}
.qval{font:500 10px/1.2 var(--mo);color:var(--ch);white-space:nowrap;text-align:right;min-width:74px}
.qempty{font-size:10.5px;color:var(--mu);padding:2px 0}
@media (max-width:420px){.card{width:calc(100vw - 16px);padding:10px 10px 10px 104px}.pv-rail{width:94px}}
`.trim();

 const fmtEtaCompact = (ms) => {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  const s = Math.max(60, Math.round(n / 1000));
  const d = (s / 86400) | 0, h = ((s % 86400) / 3600) | 0, m = ((s % 3600) / 60) | 0;
  return d > 0 ? `${d}d${h}h` : h > 0 ? `${h}h${m}m` : `${Math.max(1, m)}m`;
 };
 const fmtEtaLocal = (ms, lang) => {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  const s = Math.max(60, Math.round(n / 1000));
  const d = (s / 86400) | 0, h = ((s % 86400) / 3600) | 0, m = ((s % 3600) / 60) | 0;
  const u = ETA_U[lang] || ETA_U.en;
  return d > 0 ? (h > 0 ? `${d}${u[0]}${u[3]}${h}${u[1]}` : `${d}${u[0]}`) : h > 0 ? (m > 0 ? `${h}${u[1]}${u[3]}${m}${u[2]}` : `${h}${u[1]}`) : `${Math.max(1, m)}${u[2]}`;
 };
 const formatPaceBadge = (status, exhaustMs, lang, t) => {
  const base = status === 'exhaust' ? t.exhaust : status === 'tight' ? t.tight : status === 'ok' ? t.ok : t.idle;
  if (status === 'exhaust' && Number.isFinite(exhaustMs) && exhaustMs > 0) {
   const eta = fmtEtaLocal(exhaustMs, lang);
   if (eta) return `${base} · ${t.etaFmt.replace('{e}', eta)}`;
  }
  return base;
 };
 const NATIVE_QBADGE_CSS_ID = 'ag-prism-native-qbadge-css';
 const NATIVE_QBADGE_CSS = '[data-ag-prism-qhdr="1"]{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:6px!important}[data-ag-prism-quota-badge="1"]{display:inline-flex;align-items:center;padding:1px 6.5px;border-radius:999px;font-size:10px;font-weight:600;line-height:1.35;white-space:nowrap;font-variant-numeric:tabular-nums;flex:none;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.06);color:rgba(203,213,225,.78)}[data-ag-prism-quota-badge="1"][data-light="1"]{border-color:rgba(15,23,42,.12);background:rgba(15,23,42,.04);color:#475569}[data-ag-prism-quota-badge="1"][data-status="ok"]{border-color:#34d39945;background:#34d39914;color:#34d399}[data-ag-prism-quota-badge="1"][data-light="1"][data-status="ok"]{border-color:rgba(5,150,105,.28);background:rgba(5,150,105,.10);color:#047857}[data-ag-prism-quota-badge="1"][data-status="tight"]{border-color:#f59e0b57;background:#f59e0b1f;color:#f59e0b}[data-ag-prism-quota-badge="1"][data-light="1"][data-status="tight"]{border-color:rgba(217,119,6,.32);background:rgba(217,119,6,.10);color:#b45309}[data-ag-prism-quota-badge="1"][data-status="exhaust"]{border-color:#f8717161;background:#f8717120;color:#f87171}[data-ag-prism-quota-badge="1"][data-light="1"][data-status="exhaust"]{border-color:rgba(220,38,38,.32);background:rgba(220,38,38,.10);color:#b91c1c}';
 const parseResetMsFromText = (txt) => {
  const raw = String(txt || '').replace(/\b5\s*h\s*(?:limit|quota|配额|枠)?\b/gi, ' ');
  const rm = raw.match(/(?:resets?\s+in\s+[\s\S]+|[\s\S]*?(?:重置|リセット))/i);
  const s = rm ? rm[0] : raw;
  let ms = 0;
  const d = s.match(/(\d+(?:\.\d+)?)\s*(?:d(?:ays?)?|天|日|T(?:age?)?)\b/i);
  const h = s.match(/(\d+(?:\.\d+)?)\s*(?:h(?:ours?|rs?)?|小时|時|时|時間|Std)/i);
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:m(?:in(?:s|utes?)?)?|分钟|分)(?!s\b)/i);
  if (d) ms += Number(d[1]) * 86400e3;
  if (h) ms += Number(h[1]) * 3600e3;
  if (m) ms += Number(m[1]) * 60e3;
  return ms > 0 ? ms : 0;
 };
 const syncNativeQuotaAlerts = (pop, lang, doc, win) => {
  const qp = pop?.querySelector?.('[data-testid="model-quota-panel"]');
  if (!qp || !doc) return;
  const rLang = resolveLang(lang, doc);
  const t = getT(rLang, doc);
  const isLight = !readHostVisuals(doc).isDark;
  const now = Date.now();
  const listWrap = qp.children?.[1] || qp;
  const groups = Array.from(listWrap?.children || []).filter((el) => el && el.children?.length >= 2);
  const rank = { idle: 0, ok: 1, tight: 2, exhaust: 3 };
  let anyBadge = false;
  for (const grp of groups) {
   const hdr = grp.children[0];
   if (!hdr) continue;
   let badge = hdr.querySelector?.('[data-ag-prism-quota-badge="1"]');
   let grpKey = hdr.getAttribute?.('data-ag-prism-qkey') || '';
   if (!grpKey) {
    grpKey = String(hdr.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 32);
    if (grpKey) hdr.setAttribute?.('data-ag-prism-qkey', grpKey);
   }
   const parsedRows = [];
   let sib5hRem = NaN;
   for (let i = 1; i < grp.children.length; i++) {
    const row = grp.children[i];
    const txt = String(row?.textContent || '');
    const pctM = txt.match(/(\d+(?:\.\d+)?)\s*%/);
    if (!pctM) continue;
    const rem = Math.max(0, Math.min(1, Number(pctM[1]) / 100));
    const resetIn = parseResetMsFromText(txt);
    const isWk = /week|周|週|週間|woche/i.test(txt) || resetIn > 6 * 3600e3;
    if (!isWk) sib5hRem = rem;
    parsedRows.push({ rem, resetIn, wk: isWk ? 'weekly' : '5h' });
   }
   if (!parsedRows.length) {
    badge?.remove?.();
    if (hdr.getAttribute?.('data-ag-prism-qhdr') === '1') hdr.removeAttribute('data-ag-prism-qhdr');
    continue;
   }
   let worstStatus = 'idle', minExhaustMs = Infinity;
   for (const pr of parsedRows) {
    const fc = computeForecast(
     { remaining: pr.rem, resetAt: pr.resetIn > 0 ? now + pr.resetIn : 0 },
     pr.wk, now, win,
     { seriesKey: `${grpKey}:${pr.wk}`, sibling5hRem: pr.wk === 'weekly' ? sib5hRem : undefined }
    );
    const pct = Math.round(pr.rem * 100);
    const st = fc?.status || (pct <= 15 ? 'exhaust' : pct <= 35 ? 'tight' : pct < 100 ? 'ok' : 'idle');
    if (rank[st] > rank[worstStatus]) worstStatus = st;
    if (st === 'exhaust' && Number.isFinite(fc?.exhaustInMs) && fc.exhaustInMs < minExhaustMs) minExhaustMs = fc.exhaustInMs;
   }
   anyBadge = true;
   if (hdr.getAttribute?.('data-ag-prism-qhdr') !== '1') hdr.setAttribute('data-ag-prism-qhdr', '1');
   if (!badge) {
    badge = markNoTr(mk(doc, 'span'));
    badge.setAttribute('data-ag-prism-quota-badge', '1');
    hdr.appendChild(badge);
   }
   badge.setAttribute('data-status', worstStatus);
   if (isLight) badge.setAttribute('data-light', '1'); else badge.removeAttribute?.('data-light');
   setTx(badge, formatPaceBadge(worstStatus, Number.isFinite(minExhaustMs) ? minExhaustMs : null, rLang, t));
  }
  if (anyBadge && doc.head) {
   let st = doc.getElementById?.(NATIVE_QBADGE_CSS_ID);
   if (!st) { st = doc.createElement('style'); st.id = NATIVE_QBADGE_CSS_ID; doc.head.appendChild(st); }
   if (st.textContent !== NATIVE_QBADGE_CSS) st.textContent = NATIVE_QBADGE_CSS;
  }
 };
 const clearNativeQuotaAlerts = (doc) => {
  if (!doc) return;
  try { doc.getElementById?.(NATIVE_QBADGE_CSS_ID)?.remove?.(); } catch {}
  try { doc.querySelectorAll?.('[data-ag-prism-quota-badge="1"]')?.forEach?.((n) => n.remove()); } catch {}
  try { doc.querySelectorAll?.('[data-ag-prism-qhdr="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-qhdr')); } catch {}
  try { doc.querySelectorAll?.('[data-ag-prism-qkey]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-qkey')); } catch {}
 };

 const QHIST_KEY = 'ag_prism_quota_hist_v1';
 const loadQuotaHist = (win) => {
  try {
   const ls = win?.localStorage || (typeof localStorage !== 'undefined' ? localStorage : null);
   const raw = ls?.getItem?.(QHIST_KEY);
   const parsed = raw ? JSON.parse(raw) : null;
   return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
 };
 const saveQuotaHist = (win, hist) => {
  try {
   const ls = win?.localStorage || (typeof localStorage !== 'undefined' ? localStorage : null);
   ls?.setItem?.(QHIST_KEY, JSON.stringify(hist));
  } catch {}
 };
 const recordQuotaSample = (win, seriesKey, rem, resetMs, nowMs, spanMs) => {
  if (!seriesKey || !Number.isFinite(rem) || !Number.isFinite(resetMs)) return [];
  const hist = loadQuotaHist(win);
  const lookback = spanMs >= 86400e3 ? 24 * 3600e3 : 2 * 3600e3;
  const resetTol = spanMs >= 86400e3 ? 3600e3 : 15 * 60e3;
  const prev = Array.isArray(hist[seriesKey]) ? hist[seriesKey] : [];
  const list = prev.filter((s) => s && Number.isFinite(s.t) && Number.isFinite(s.r) && nowMs - s.t <= lookback && nowMs >= s.t && (!Number.isFinite(s.ra) || Math.abs(s.ra - resetMs) <= resetTol));
  const last = list[list.length - 1];
  const changed = !last || Math.abs(last.r - rem) >= 0.004 || nowMs - last.t >= 60e3;
  if (changed) {
   list.push({ t: nowMs, r: +rem.toFixed(4), ra: Math.round(resetMs) });
   if (list.length > 24) list.splice(0, list.length - 24);
   hist[seriesKey] = list;
   saveQuotaHist(win, hist);
  }
  return list;
 };

 const computeForecast = (bucket, windowKey, nowMs, win, opts = null) => {
  if (!bucket || typeof bucket !== 'object' || bucket.available === false || bucket.disabled === true) return null;
  const rawRem = bucket.expired === true ? 1 : Number(bucket.remaining ?? bucket.remainingFraction);
  if (!Number.isFinite(rawRem)) return null;
  const rem = Math.max(0, Math.min(1, rawRem));
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const isWk = windowKey === 'weekly';
  const spanMs = isWk ? 6048e5 : 18e6;
  const r0 = bucket.resetAt ?? bucket.resetTime;
  const resetMs = typeof r0 === 'number' ? (r0 > 1e11 ? r0 : r0 * 1000) : Date.parse(String(r0 || ''));
  if (!Number.isFinite(resetMs) || resetMs <= now) {
   return { window: windowKey, remaining: rem, willExhaust: false, exhaustInMs: null, paceRatio: 0, status: rem < 1 ? 'ok' : 'idle', resetInMs: 0 };
  }
  const leftMs = Math.max(0, Math.min(spanMs, resetMs - now));
  const elapsedMs = Math.max(0, spanMs - leftMs);
  const used = Math.max(0, 1 - rem);
  if (rem <= 0.01) {
   return { window: windowKey, remaining: rem, willExhaust: true, exhaustInMs: 0, paceRatio: 9.99, status: 'exhaust', resetInMs: leftMs };
  }
  const seriesKey = opts?.seriesKey || '';
  const samples = seriesKey ? recordQuotaSample(win, seriesKey, rem, resetMs, now, spanMs) : [];
  if (used < 0.005 || elapsedMs < 18e4) {
   return { window: windowKey, remaining: rem, willExhaust: false, exhaustInMs: null, paceRatio: 0, status: 'idle', resetInMs: leftMs };
  }

  // 1) Cumulative cycle burn (baseline)
  const cumBurn = used / Math.max(elapsedMs, isWk ? 12 * 3600e3 : 9e5);
  const ideal = spanMs > 0 ? elapsedMs / spanMs : 0;
  const cumPace = ideal > 0.02 ? used / ideal : used / 0.02;

  // 2) Recent-consumption burn from rolling history samples
  let recentBurn = null, recentSpan = 0, recentDrop = 0;
  if (samples.length >= 2) {
   const minSpan = isWk ? 15 * 60e3 : 3 * 60e3;
   const targetSpan = isWk ? 6 * 3600e3 : 45 * 60e3;
   let anchor = samples[0];
   for (let i = samples.length - 2; i >= 0; i--) {
    const dt = now - samples[i].t;
    anchor = samples[i];
    if (dt >= targetSpan) break;
   }
   const dt = now - anchor.t;
   const drop = Math.max(0, anchor.r - rem);
   if (dt >= minSpan || (dt >= 60e3 && drop >= 0.02)) {
    recentBurn = drop / dt;
    recentSpan = dt;
    recentDrop = drop;
   }
  }

  // 3) Blend recent burn with cumulative burn (or realistic duty-cycle factor on cold weekly start)
  let effBurn = cumBurn;
  let hasRecent = recentBurn !== null;
  if (hasRecent) {
   const quietSpan = isWk ? 60 * 60e3 : 15 * 60e3;
   if (recentDrop < 0.003 && recentSpan >= quietSpan) {
    // User has not consumed quota recently -> calm down instead of screaming exhaust
    effBurn = recentBurn;
   } else {
    const targetSpan = isWk ? 6 * 3600e3 : 45 * 60e3;
    let w = Math.max(0.35, Math.min(0.85, recentSpan / targetSpan));
    if (recentBurn > cumBurn * 1.3) w = Math.max(w, 0.75);
    effBurn = w * recentBurn + (1 - w) * cumBurn;
   }
  } else if (isWk) {
   // Cold-start weekly estimate: if sibling 5h window is calm (>=80% left) and weekly still has >45% left,
   // dampen raw 24/7 cumulative extrapolation to a realistic daily duty cycle instead of false-alarming all week
   const sib5hRem = Number(opts?.sibling5hRem);
   const sibCalm = !Number.isFinite(sib5hRem) || sib5hRem >= 0.80;
   if (rem > 0.45 && sibCalm) effBurn = cumBurn * 0.65;
  }

  const toZero = effBurn > 1e-12 ? rem / effBurn : Infinity;
  const effPace = spanMs > 0 && effBurn > 0 ? +(effBurn * spanMs).toFixed(2) : +cumPace.toFixed(2);
  // Require real projected exhaustion with margin: never false-alarm red when >55% remains unless recent burn is steep
  const exhMargin = isWk ? 0.85 : 0.90;
  const steepRecent = hasRecent && recentDrop >= 0.03 && toZero < leftMs * 0.75;
  const exh = (toZero < leftMs * exhMargin && used >= 0.06) && (rem <= 0.55 || !isWk || steepRecent || toZero < leftMs * 0.60);
  const tight = !exh && (toZero < leftMs * 1.05 || (effPace > 1.25 && used >= 0.06));
  const status = exh ? 'exhaust' : tight ? 'tight' : used < 0.01 ? 'idle' : 'ok';
  return {
   window: windowKey, remaining: rem, willExhaust: exh,
   exhaustInMs: Number.isFinite(toZero) && exh ? Math.max(0, Math.round(toZero)) : null,
   paceRatio: effPace, status, resetInMs: leftMs, recentBased: hasRecent,
  };
 };

 const qWin = (b) => {
  if (!b || typeof b !== 'object' || b.available === false || b.disabled === true) return null;
  if (b.expired === true) return { r: 1, t: b.resetAt ?? b.resetTime, raw: b };
  const n = Number(b.remaining ?? b.remainingFraction);
  return Number.isFinite(n) ? { r: Math.max(0, Math.min(1, n)), t: b.resetAt ?? b.resetTime, raw: b } : null;
 };
 const hasQuotaWin = (g) => Boolean(qWin(g?.windows?.['5h'] || g?.fiveHour) || qWin(g?.windows?.weekly || g?.weekly));
 const groupMeta = (g, t) => {
  const w = g?.windows;
  const s = `${g?.id || ''} ${g?.groupId || ''} ${g?.name || ''} ${g?.label || ''} ${g?.displayName || ''} ${w?.['5h']?.id || ''} ${w?.weekly?.id || ''}`;
  if (/argon|wtu/i.test(s)) return ['argon', 'Argon', 'Gemini (Argon)'];
  if (/claude|anthropic|gpt|openai|opus|sonnet|haiku/i.test(s)) return ['claude', 'Claude', 'Claude / GPT'];
  if (/gemini|google|neon|carbon|hydrogen/i.test(s)) return ['gemini', 'Gemini', 'Gemini'];
  const n = String(g?.label || g?.displayName || g?.name || '').trim();
  return ['other', (n || t.otherGrp).slice(0, 12), n || t.otherFull];
 };
 const chooseQuotaGroup = (groups, model, win) => {
  const list = Array.isArray(groups) ? groups.filter((g) => g && typeof g === 'object' && hasQuotaWin(g)) : [];
  if (!list.length) return null;
  const uc = win?.__agCsUsageCore || G.__agCsUsageCore;
  if (typeof uc?.chooseQuotaGroup === 'function') {
   try { const hit = uc.chooseQuotaGroup(list, model); if (hit && hasQuotaWin(hit)) return hit; } catch {}
  }
  const byK = (k) => list.find((g) => groupMeta(g, L10N.en)[0] === k);
  const ms = String(model || '').toLowerCase();
  const pick = /argon/.test(ms) ? byK('argon') || byK('gemini') : /claude|anthropic|sonnet|opus|haiku|gpt|openai|\bo[134]\b/.test(ms) ? byK('claude') : /gemini|carbon|hydrogen|neon|pro|flash/.test(ms) ? byK('gemini') || byK('argon') : null;
  return pick || byK('gemini') || list[0];
 };

 const detectCamp = (model) => (/claude|anthropic/i.test(String(model || '')) ? 'claude' : 'gemini');
 const computeLayerRatios = (frac, sp) => {
  const f = Math.max(0, Math.min(1, Number(frac) || 0));
  if (f <= 0.002) return [0, 0, 0];
  const ctx = sp?.context || {};
  const max = Number(ctx.maxTokens ?? ctx.limit ?? 512000) || 512000;
  const sysT = Number(ctx.systemTokens ?? ctx.instructionsTokens ?? 0);
  const toolT = Number(ctx.toolTokens ?? 0);
  if (sysT > 0 || toolT > 0) {
   const rSys = Math.min(f, sysT / max);
   const rTool = Math.min(Math.max(0, f - rSys), toolT / max);
   return [rSys, Math.max(0, f - rSys - rTool), rTool];
  }
  const bSys = Math.min(f * 0.2, 0.12);
  const bTool = f > 0.04 ? Math.min(f * 0.24, Math.max(0, f - bSys) * 0.4) : 0;
  return [bSys, Math.max(0, f - bSys - bTool), bTool];
 };

 const triggerCompactInsert = (win, doc, onDone) => {
  const ed = doc?.querySelector?.('[data-testid="agent-input-box"] [contenteditable="true"],[data-testid="agent-input-box"] textarea,[data-testid="agent-input-box"] input');
  if (ed) {
   try { (win?.__agPrismStrictInputFocus || G.__agPrismStrictInputFocus)?.allowReturnFocus?.(doc, ed, 200); } catch {}
   try { ed.focus?.(); } catch {}
   let inserted = false;
   if (typeof doc.execCommand === 'function') {
    try { inserted = Boolean(doc.execCommand('insertText', false, '/compact')); } catch {}
   }
   if (!inserted) {
    if ('value' in ed) ed.value = '/compact';
    else ed.textContent = '/compact';
    try {
     const Ev = win?.Event || (typeof Event === 'function' ? Event : null);
     if (Ev) ed.dispatchEvent?.(new Ev('input', { bubbles: true }));
    } catch {}
   }
  }
  try { onDone?.(); } catch {}
 };

 const mkRefreshSvg = (doc) => {
  const s = (t, a) => {
   const n = typeof doc.createElementNS === 'function' ? doc.createElementNS(SVG_NS, t) : doc.createElement(t);
   for (const [k, v] of Object.entries(a)) n.setAttribute(k, String(v));
   return n;
  };
  const svg = s('svg', { viewBox: '0 0 16 16', width: 11, height: 11, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.65, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  svg.appendChild(s('path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.35-3.6' }));
  svg.appendChild(s('polyline', { points: '13.5 2.5 13.5 5.5 10.5 5.5' }));
  return svg;
 };

 const api = {
  PORTAL_ID, CARD_ATTR, COMPACT_ATTR, CARD_CSS, L10N, ACCENT_PALS,
  resolveLang, getT, markNoTr, mk, setTx, readHostVisuals, getPalCols,
  fmtEtaCompact, fmtEtaLocal, formatPaceBadge, computeForecast, qWin, hasQuotaWin, groupMeta, chooseQuotaGroup,
  detectCamp, computeLayerRatios, triggerCompactInsert, mkRefreshSvg, syncNativeQuotaAlerts, clearNativeQuotaAlerts,
 };
 if (typeof module === 'object' && module.exports) { module.exports = api; return; }
 G.__agPrismClassicCardStyle = api;
 if (typeof window !== 'undefined') window.__agPrismClassicCardStyle = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
