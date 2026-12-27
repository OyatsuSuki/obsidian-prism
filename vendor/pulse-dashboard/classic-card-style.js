// Channel 13 Companion: Classic Vial Card Styles, L10N & Quota Helpers
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;

 const PORTAL_ID = 'ag-prism-pulse-card-portal';
 const CARD_ATTR = 'data-ag-prism-classic-card';
 const COMPACT_ATTR = 'data-ag-prism-compact-btn';
 const NO_TR = [['translate', 'no'], ['data-ag-no-i18n', ''], ['data-ag-owned', '1'], ['data-ag-localization-skip', 'true'], ['data-no-translate', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1']];
 const SVG_NS = 'http://www.w3.org/2000/svg';

 const KEYS = ['ctxTitle', 'used', 'free', 'sys', 'msg', 'tool', 'spK', 'ttK', 'caK', 'quotaTitle', 'compactTip', 'refreshTip', 'quotaLoading', 'quotaEmpty', 'otherGrp', 'otherFull'];
 const pack = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
 const L10N = {
  'zh-CN': pack(['上下文窗口', '已用', '剩余', '系统', '对话', '工具', '速率', '首字', '缓存', '模型配额', '上下文已达 {p}%，点击填入 /compact', '刷新遥测与配额', '配额加载中…', '暂无配额数据', '配额', '模型配额']),
  en: pack(['Context Window', 'used', 'free', 'System', 'Chat', 'Tools', 'Speed', 'TTFT', 'Cache', 'Model Quota', 'Context at {p}% — click to insert /compact', 'Refresh telemetry & quota', 'Loading quota…', 'No quota data', 'Quota', 'Model Quota']),
  ja: pack(['コンテキスト', '使用', '残り', 'システム', '会話', 'ツール', '速度', '初回', 'キャッシュ', 'モデル枠', 'コンテキスト {p}% — /compact を入力', '計測と枠を更新', '枠を読込中…', '枠データなし', '枠', 'モデル枠']),
  de: pack(['Kontextfenster', 'belegt', 'frei', 'System', 'Chat', 'Tools', 'Tempo', 'TTFT', 'Cache', 'Kontingent', 'Kontext {p}% — /compact einfügen', 'Telemetrie & Kontingent aktualisieren', 'Kontingent lädt…', 'Keine Kontingentdaten', 'Limit', 'Kontingent']),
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
  return { isDark: !isLight, host: gA('data-ag-cs-palette') === 'host', pal, preset, accent, corners: corners === 'sharp' || corners === 'soft' ? corners : 'balanced', motion, fps };
 };
 const getPalCols = (isDark, accent, critical) => (ACCENT_PALS[critical ? 'critical' : accent] || ACCENT_PALS.cobalt)[isDark ? 0 : 1];

 // Classic context and account quota card
 const CARD_CSS = `
:host{position:fixed;z-index:2147483000;pointer-events:none;left:0;bottom:0;top:auto;--ez:cubic-bezier(.22,1,.36,1);--ls:cubic-bezier(.22,1.22,.36,1);--cr:10px;--bf:blur(22px) saturate(145%);--ui:var(--font-sans,Inter,system-ui,-apple-system,"Segoe UI",sans-serif);--qr:#10131b;--c:linear-gradient(168deg,#151924f0,#0b0d13f7);--b:#ffffff14;--sp:#ffffff1a;--s:0 18px 46px #000a;--f:#eef1f7;--t:#ffffff1c;--d:#ffffff12;--ch:#dae2f0db;--mu:#94a0b6cc;--lb:#b8c2d4d9;--hv:#ffffff12;--sg:#ffffff1f;--ok:#66B992;--q1:#EDA93F;--q2:#E5605B;--wn:#EDA93F;--er:#F08A85}
@supports(animation-timing-function:linear(0,1)){:host{--ls:linear(0,.38,.82,1.01,1.028,1.008,1)}}
:host([hidden]){display:none!important}
:host([data-pv-light="1"]){--bf:none;--qr:#fff;--c:#FFFFFF;--b:rgba(15,23,42,.135);--sp:#fff;--s:0 2px 6px rgba(15,23,42,.07),0 14px 34px -6px rgba(30,58,138,.14),0 0 0 1px rgba(15,23,42,.06);--f:#0f172a;--ch:#1e293b;--mu:#475569;--lb:#334155;--t:rgba(15,23,42,.1);--d:rgba(15,23,42,.1);--hv:rgba(15,23,42,.06);--sg:#fff;--ok:#338A60;--q1:#B36A10;--q2:#AE2527;--wn:#92400E;--er:#B91C1C}
:host([data-pv-light="1"][data-pv-preset="alabaster"]){--b:rgba(42,32,20,.14);--s:0 2px 6px rgba(42,32,20,.07),0 14px 32px -6px rgba(68,52,32,.14),0 0 0 1px rgba(42,32,20,.06);--f:#1c1917;--ch:#292524;--mu:#57534e;--lb:#44403c;--t:rgba(42,32,20,.1);--d:rgba(42,32,20,.1)}
:host(:not([data-pv-light="1"])[data-pv-pal="warm"]){--qr:#17140f;--c:linear-gradient(168deg,#1f1c18f0,#12100ef7);--b:#f5efe616;--d:#f5efe612;--t:#f5efe61c;--f:#f2ede4;--ch:#e5ddd0db;--mu:#a89f91d4;--lb:#cbbba8}
:host([data-pv-pal="host"]){--qr:var(--card,#141418);--c:color-mix(in srgb,var(--card,#141418) 96%,transparent);--f:var(--foreground);--ch:var(--foreground);--lb:color-mix(in srgb,var(--foreground) 80%,transparent);--mu:color-mix(in srgb,var(--foreground) 62%,transparent);--b:color-mix(in srgb,var(--foreground) 12%,transparent);--d:color-mix(in srgb,var(--foreground) 9%,transparent);--t:color-mix(in srgb,var(--foreground) 13%,transparent)}
:host([data-pv-corners="sharp"]){--cr:6px}
:host([data-pv-corners="soft"]){--cr:14px}
@keyframes ag-cc-in{0%{opacity:0;transform:translate3d(0,8px,0) scale(.965)}100%{opacity:1;transform:none}}
@keyframes ag-cc-out{0%{opacity:1;transform:none}100%{opacity:0;transform:translate3d(0,7px,0) scale(.965)}}
.card{pointer-events:auto;position:relative;width:min(396px,calc(100vw - 24px));box-sizing:border-box;display:grid;grid-template-columns:102px minmax(0,1fr);gap:12px 14px;padding:12px 14px 12px 12px;font:400 11px/1.35 var(--ui);border-radius:var(--cr,10px);border:1px solid var(--b);background:var(--c);backdrop-filter:var(--bf);-webkit-backdrop-filter:var(--bf);box-shadow:inset 0 1px 0 var(--sp),var(--s);color:var(--f);font-variant-numeric:tabular-nums;user-select:none;opacity:0;transform:translate3d(0,8px,0) scale(.965);transform-origin:calc(100% - 28px) 100%;will-change:transform,opacity}
.card[data-state="open"]{opacity:1;transform:none;animation:ag-cc-in .20s var(--ls) both}
.card[data-state="closing"]{animation:ag-cc-out .15s cubic-bezier(.4,0,.2,1) forwards;pointer-events:none}
:host([data-pv-motion="subtle"]) .card[data-state="open"]{animation:ag-cc-in .13s ease-out both}
:host([data-pv-motion="subtle"]) .card[data-state="closing"]{animation:ag-cc-out .11s ease-in forwards}
:host([data-pv-motion="off"]) .card,:host([data-pv-motion="off"]) :is(.pv-seg,.qs,.qe,.qt){animation:none!important;transition-duration:0ms!important}
:host([data-pv-motion="off"]) .card[data-state="open"]{opacity:1;transform:none}
.card::after{content:"";position:absolute;left:0;right:0;top:100%;height:14px}
.pv-rail{display:flex}
.pv-well{position:relative;flex:1;padding:5px 2px 2px;background:#ffffff06;border:1px solid var(--d);border-radius:calc(var(--cr) - 2px);display:flex;flex-direction:column;align-items:center}
:host([data-pv-light="1"]) .pv-well{background:#EEF3FA}
:host([data-pv-light="1"][data-pv-preset="alabaster"]) .pv-well{background:#F2EFE7}
.pv-hd{position:absolute;inset:6px 8px auto;z-index:1;display:flex;justify-content:space-between;font-size:10px;line-height:1.3;color:var(--mu);pointer-events:none}
.pv-hd strong{font-weight:500}
.pv-slot,.pv-cv{width:96px!important;height:220px!important;min-width:96px;min-height:220px;flex:none;display:block}
.pv-cv{cursor:pointer;background:transparent}
.pv-main{min-width:0;display:flex;flex-direction:column}
.heading{display:flex;align-items:center;gap:8px;min-height:24px;cursor:grab;user-select:none}
.heading[data-dragging="1"]{cursor:grabbing}
.mtxt{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:600}
.pv-acts{margin-left:auto;display:inline-flex;align-items:center;gap:4px}
.rbtn{appearance:none;width:22px;height:22px;padding:0;border:0;border-radius:6px;background:none;color:var(--mu);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:color .14s,background .14s}
.rbtn:hover{color:var(--f);background:var(--hv)}
.rbtn[data-spin="1"] svg{animation:ag-spin .7s linear infinite}
@keyframes ag-spin{to{transform:rotate(360deg)}}
.pv-cmp{height:22px;padding:0 8px;border:0;border-radius:6px;background:color-mix(in srgb,currentColor 14%,transparent);color:var(--wn);font:600 10.5px/1 var(--ui);cursor:pointer}
.pv-cmp:hover{background:color-mix(in srgb,currentColor 24%,transparent)}
:is(.rbtn,.pv-cmp,.qtab,.qrow):focus-visible{outline:1px solid var(--lb);outline-offset:2px}
:is(.pv-cmp,.mtxt,.pills,.pv-qtabs)[hidden]{display:none!important}
.hero-row{display:flex;align-items:center;gap:12px;padding:10px 0 12px}
.pct{font-size:34px;font-weight:600;letter-spacing:-.04em;line-height:1}
.pct[data-warn="1"]{color:var(--wn)}
.pct[data-warn="2"]{color:var(--er)}
.hero-top{min-width:0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:1px 4px;white-space:nowrap}
.hero-label{grid-column:1/-1;color:var(--lb);font-weight:500}
.tok,.sub{color:var(--mu);font-size:10.5px}
.sub{overflow:hidden;text-overflow:ellipsis}
.sub::before{content:"· "}
.pv-trk{position:relative;height:8px;border-radius:99px;display:flex;gap:2px;overflow:hidden;background:var(--t)}
.pv-seg{height:100%;background:var(--sc);transition:width .22s var(--ez),filter .15s;cursor:pointer}
.pv-seg:hover,.pv-seg[data-hover="1"]{filter:brightness(1.22)}
.pv-seg[data-active="1"]{min-width:2.5px}
.pv-th{position:absolute;left:85%;inset-block:0;width:1px;background:var(--wn);opacity:.7;pointer-events:none}
.pv-tl{display:flex;gap:12px;margin-top:8px;color:var(--mu);font-size:10.5px;white-space:nowrap}
.pv-lg{display:inline-flex;align-items:center;gap:5px;cursor:default}
.pv-lg i{width:6px;height:6px;border-radius:2px;background:var(--sc)}
.pv-lg[data-hover="1"]{color:var(--f)}
.pv-tr{margin-left:auto;color:var(--ch)}
.kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin-top:auto;padding-top:12px;border-top:1px solid var(--d)}
.kpi{min-width:0;display:flex;flex-direction:column;gap:3px}
.kpi+.kpi{padding-left:10px;border-left:1px solid var(--d)}
.kl,.ksub{font-size:10.5px;color:var(--mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kv{display:flex;align-items:baseline;gap:3px;font-size:16px;font-weight:600;line-height:1.2;letter-spacing:-.01em;white-space:nowrap}
.kv small{font-size:10px;font-weight:400;letter-spacing:0;color:var(--mu)}
.kpi[data-warn="1"] .kv>span{color:var(--wn)}
.kpi[data-warn="2"] .kv>span{color:var(--er)}
.pills{display:flex;flex-direction:column;gap:4px;margin-top:11px}
.pill{display:flex;justify-content:space-between;gap:12px;color:var(--mu);font-size:10.5px;white-space:nowrap}
.pill strong{font-weight:500;color:var(--ch)}
.pv-qt{grid-column:1/-1;display:flex;flex-direction:column;gap:9px;padding-top:10px;border-top:1px solid var(--d)}
.pv-qh{display:flex;align-items:center;gap:10px;min-height:22px}
.pv-qtitle{font-size:11.5px;font-weight:600;white-space:nowrap}
.pv-qtabs{display:inline-flex;gap:2px;padding:2px;border-radius:7px;background:var(--t)}
.qtab{appearance:none;border:0;border-radius:5px;padding:1px 8px;background:none;color:var(--mu);font:500 10.5px/16px var(--ui);cursor:pointer;white-space:nowrap;transition:background .14s,color .14s}
.qtab:hover{color:var(--f)}
.qtab[aria-pressed="true"]{background:var(--sg);color:var(--f)}
.qbadge{margin-left:auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:99px;padding:2px 8px;font-size:10.5px;font-weight:600;color:var(--lb);background:color-mix(in srgb,currentColor 12%,transparent)}
.qbadge[data-sev="1"]{color:var(--wn)}
.qbadge[data-sev="2"]{color:var(--er)}
.pv-qrows{display:flex;flex-wrap:wrap;gap:9px 20px}
.qrow{flex:1 1 150px;min-width:0;display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:baseline;gap:6px;border-radius:4px}
.qlbl{font-size:11.5px;font-weight:600;color:var(--lb)}
.qeta{font-size:10.5px;color:var(--mu)}
.qval{font-size:12.5px;font-weight:600;white-space:nowrap}
.qval span{font-size:10.5px;font-weight:400;color:var(--mu)}
.qbar{grid-area:2/1/auto/-1;position:relative;height:6px;border-radius:99px;background:var(--t)}
.qs,.qe,.qt{position:absolute;box-sizing:border-box;border-radius:99px}
.qs{z-index:1;inset:0 auto 0 0;background:var(--ok);transition:width .24s var(--ez)}
.qrow[data-warn="1"] .qs{background:var(--q1)}
.qrow[data-warn="2"] .qs{background:var(--q2)}
.qe{inset:0 auto;border:1px solid var(--lb);background:var(--qr);transition:width .24s var(--ez),right .24s var(--ez)}
.qt{z-index:2;inset:-3px auto;width:2px;margin-left:-1px;background:var(--f);box-shadow:0 0 0 1px var(--qr);transition:left .24s var(--ez)}
.qfoot{flex:1 0 100%;min-width:0;overflow:hidden;text-overflow:ellipsis;font-size:10.5px;line-height:14px;color:var(--mu);white-space:nowrap}
.qempty{font-size:10.5px;color:var(--mu)}
@media (max-width:420px){.card{width:calc(100vw - 16px);gap:10px;padding:10px}}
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
 // Retire the renderer-only cache when this channel loads.
 try { if (typeof window !== 'undefined') window.localStorage?.removeItem('ag_prism_quota_hist_v1'); } catch {}

 const qWin = (b) => {
  if (!b || typeof b !== 'object' || b.available === false || b.disabled === true) return null;
  if (b.expired === true) return { r: 1, t: b.resetAt ?? b.resetTime, raw: b };
  const value = b.remaining ?? b.remainingFraction;
  if (value == null || typeof value === 'boolean' || !String(value).trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? { r: Math.max(0, Math.min(1, n)), t: b.resetAt ?? b.resetTime, raw: b } : null;
 };
 const hasQuotaWin = (g) => Boolean(qWin(g?.windows?.['5h'] || g?.fiveHour) || qWin(g?.windows?.weekly || g?.weekly));
 const groupMeta = (g, t) => {
  const w = g?.windows;
  const s = `${g?.id || ''} ${g?.groupId || ''} ${g?.name || ''} ${g?.label || ''} ${g?.displayName || ''} ${w?.['5h']?.id || ''} ${w?.weekly?.id || ''}`;
  if (/argon|wtu/i.test(s)) return ['argon', 'Argon', 'Gemini (Argon)'];
  if (/claude|anthropic|gpt|openai|opus|sonnet|haiku|(?:^|[-_\s])3p(?:$|[-_\s])/i.test(s)) return ['claude', 'Claude', 'Claude / GPT'];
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
  fmtEtaCompact, fmtEtaLocal, qWin, hasQuotaWin, groupMeta, chooseQuotaGroup,
  detectCamp, computeLayerRatios, triggerCompactInsert, mkRefreshSvg,
 };
 if (typeof module === 'object' && module.exports) { module.exports = api; return; }
 G.__agPrismClassicCardStyle = api;
 if (typeof window !== 'undefined') window.__agPrismClassicCardStyle = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
