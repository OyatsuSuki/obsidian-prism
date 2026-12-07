// Channel 13 Companion: Upstream-Style Native Popover Fusion UI
// Upgrades v2.38 native popover in place with:
//  1) Left 108px 512K Optical Glass Liquid Vial Canvas (upstream .pv-rail/.pv-well, toggleable vial/bar mode)
//  2) Upstream unified 3-column horizontal KPI strip (.pvl-kpis: speed | ttft | cache w/ break tint) + .pv-qtask pills
//  3) Native [data-testid="context-usage-panel"] header controls (vial toggle .pv-btn + >=85% /compact .pv-cmp) & stratified track styling
//  4) Per-model-group quota burn-rate pacing badges (.pv-pace) on [data-testid="model-quota-panel"] (zero extra RPCs)
//  5) In-place DOM patching (zero button teardown between pointerdown & click!)
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;

 const STYLE_ID = 'ag-prism-tel-fusion-css';
 const VIAL_KEY = 'ag_prism_tel_vial';
 const COMPACT_ATTR = 'data-ag-prism-compact-btn';
 const VIAL_ATTR = 'data-ag-prism-vial-rail';
 const VIAL_TOG_ATTR = 'data-ag-prism-vial-toggle';
 const ACTS_ATTR = 'data-ag-prism-ctx-acts';
 const Q_BADGE_ATTR = 'data-ag-prism-quota-badge';
 const Q_STRIP_ATTR = 'data-ag-prism-quota-strip';
 const NATIVE_ATTR = 'data-ag-prism-native-telemetry';
 const NO_TR = [['translate', 'no'], ['data-ag-no-i18n', ''], ['data-ag-owned', '1'], ['data-ag-localization-skip', 'true'], ['data-no-translate', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1']];

 const KEYS = ['vial', 'bar', 'vialTip', 'compactTip', 'ok', 'tight', 'exhaust', 'idle', 'emptyIn', 'ctxLabel', 'spK', 'ttK', 'caK'];
 const pack = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
 const L10N = {
  'zh-CN': pack(['液瓶', '精简条', '切换左侧 512K 光学玻璃液瓶 / 精简双栏', '上下文已达 {p}%，点击填入 /compact', '配额充裕', '配速偏紧', '提前耗尽', '待命', '{e}耗尽', '上下文', '速率', '首字', '缓存']),
  en: pack(['Vial', 'Bar', 'Toggle left 512K optical glass vial / compact bar', 'Context at {p}% — click to insert /compact', 'On track', 'Burning fast', 'Depleting early', 'Standby', 'empty {e}', 'Context', 'Speed', 'TTFT', 'Cache']),
  ja: pack(['液瓶', 'スリム', '左側の 512K 光学ガラス液瓶を切替', 'コンテキスト {p}% — クリックで /compact を入力', 'ペース良好', '消費速め', '早期枯渇', '待機中', '{e}で枯渇', 'コンテキスト', '速度', '初回', 'キャッシュ']),
  de: pack(['Glas', 'Kompakt', 'Linkes 512K-Optikglas umschalten', 'Kontext bei {p}% — klicken für /compact', 'Im Plan', 'Hoher Verbrauch', 'Bald erschöpft', 'Bereit', 'leer {e}', 'Kontext', 'Tempo', 'TTFT', 'Cache']),
 };
 const ETA_U = { 'zh-CN': ['天', '时', '分', ''], en: ['d', 'h', 'm', ' '], ja: ['日', '時間', '分', ''], de: ['T', 'Std', 'm', ' '] };
 const COLS_NORM = ['#3186ff', '#5cc6fc', '#a78bfa'];
 const COLS_CRIT = ['#d97706', '#f59e0b', '#fbbf24'];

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
 const isLightDoc = (doc) => {
  const th = doc?.documentElement?.getAttribute?.('data-ag-cs-theme');
  if (th === 'light' || th === 'dark') return th === 'light';
  const cls = `${doc?.documentElement?.className || ''} ${doc?.body?.className || ''}`;
  return /\b(?:theme-light|light-theme|light)\b/.test(cls);
 };

 // Upstream Obsidian Prism popover visual tokens + native v2.38 2-col/3-col fusion layout
 const FUSION_CSS = `
[data-ag-prism-popover-2col="1"]{--p-bg:rgba(18,21,31,.96);--p-bg2:rgba(11,13,19,.98);--p-bd:rgba(255,255,255,.11);--p-sp:rgba(255,255,255,.08);--p-div:rgba(255,255,255,.07);--p-trk:rgba(255,255,255,.08);--p-ct:rgba(255,255,255,.042);--p-fg:#eef1f7;--p-ch:rgba(218,226,240,.88);--p-lb:rgba(184,194,212,.86);--p-mu:rgba(148,160,182,.76);--p-ac:#3186ff;--p-em:#5cc6fc;--p-g0:#1b49b2;--p-ok:#34d399;--p-wn:#f59e0b;--p-er:#f87171;--p-well:rgba(255,255,255,.026);background:linear-gradient(160deg,var(--p-bg),var(--p-bg2))!important;border:1px solid var(--p-bd)!important;box-shadow:inset 0 1px 0 var(--p-sp),0 18px 46px rgba(0,0,0,.46)!important;border-radius:10px!important;width:min(580px,calc(100vw - 24px))!important;grid-template-columns:minmax(272px,1.06fr) minmax(252px,1fr)!important;transition:width .2s cubic-bezier(.22,1,.36,1)}
:is(html[data-ag-cs-theme="light"],html>body:is(.theme-light,.light-theme,.light)) [data-ag-prism-popover-2col="1"]{--p-bg:rgba(255,255,255,.97);--p-bg2:rgba(244,247,251,.98);--p-bd:rgba(15,23,42,.13);--p-sp:rgba(255,255,255,.88);--p-div:rgba(15,23,42,.08);--p-trk:rgba(15,23,42,.075);--p-ct:rgba(15,23,42,.032);--p-fg:#0f172a;--p-ch:#1e293b;--p-lb:#334155;--p-mu:#475569;--p-ac:#2563eb;--p-em:#0284c7;--p-g0:#1d4ed8;--p-ok:#059669;--p-wn:#d97706;--p-er:#dc2626;--p-well:rgba(15,23,42,.025);box-shadow:inset 0 1px 0 var(--p-sp),0 2px 6px rgba(15,23,42,.07),0 14px 36px rgba(30,58,138,.13)!important}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"]{width:min(688px,calc(100vw - 24px))!important;grid-template-columns:108px minmax(276px,1.06fr) minmax(256px,1fr)!important}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"] [data-testid="context-usage-panel"]{grid-area:1/2!important}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"]>[data-ag-prism-native-telemetry="1"]{grid-area:2/2!important}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"] [data-ag-prism-usage-col="1"]{grid-area:1/3/span 2!important}
[data-ag-prism-popover-2col="1"] [data-ag-prism-usage-col="1"]{border-left:1px solid var(--p-div)!important;padding:12px 10px!important}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"]{padding:12px 14px 10px!important;gap:7px!important}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"]>div:first-child{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:6px!important;padding-bottom:7px;border-bottom:1px solid var(--p-div);font-size:11.5px!important;font-weight:600!important;color:var(--p-lb)!important}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"]>div:nth-child(3){position:relative;height:6.5px!important;padding:1px;gap:1.5px;background:var(--p-trk)!important;box-shadow:inset 0 1px 2px rgba(0,0,0,.28),inset 0 0 0 .5px var(--p-bd)}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"]>div:nth-child(3)::after{content:"";position:absolute;left:85%;top:1px;bottom:1px;width:1px;background:rgba(245,158,11,.65);pointer-events:none}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"]>div:nth-child(3)>div:nth-child(1){border-radius:999px;background:linear-gradient(rgba(255,255,255,.28),transparent 78%) #3186ff!important}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"]>div:nth-child(3)>div:nth-child(2){border-radius:999px;background:linear-gradient(rgba(255,255,255,.28),transparent 78%) #5cc6fc!important}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"] dl>span:nth-of-type(1){background:#3186ff!important}
[data-ag-prism-popover-2col="1"] [data-testid="context-usage-panel"] dl>span:nth-of-type(2){background:#5cc6fc!important}
[data-ag-prism-ctx-acts="1"]{display:inline-flex;align-items:center;gap:4px;margin-left:auto;flex:none}
[data-ag-prism-compact-btn="1"]{height:20px;padding:0 7px;border-radius:999px;border:1px solid rgba(245,158,11,.45);background:rgba(245,158,11,.14);color:var(--p-wn,#f59e0b);font:600 10px/1 var(--ag-cs-mono-stack,ui-monospace,monospace);cursor:pointer;display:inline-flex;align-items:center;transition:background-color .14s}
[data-ag-prism-compact-btn="1"]:hover{background:rgba(245,158,11,.26)}
.pv-btn{height:20px;padding:0 8px 0 6.5px;gap:5px;border-radius:999px;border:1px solid var(--p-bd,rgba(255,255,255,.14));background:var(--p-ct,rgba(255,255,255,.05));box-shadow:inset 0 1px 0 var(--p-sp,rgba(255,255,255,.08));color:var(--p-fg,var(--foreground));font:500 10px/1 var(--font-sans,system-ui,sans-serif);display:inline-flex;align-items:center;cursor:pointer;white-space:nowrap;transition:border-color .14s,background-color .14s}
.pv-btn::before{content:"";width:5px;height:5px;border-radius:50%;background:var(--p-em,#5cc6fc);box-shadow:0 0 6px rgba(92,198,252,.72);flex:none}
.pv-btn[aria-pressed="false"]::before{background:var(--p-ac,#3186ff);box-shadow:0 0 5px rgba(49,134,255,.55);opacity:.72}
.pv-btn:hover{border-color:rgba(92,198,252,.42);background:rgba(49,134,255,.16)}
[data-ag-prism-vial-rail="1"]{grid-area:1/1/span 2!important;padding:10px 6px 10px 10px;border-right:1px solid var(--p-div,rgba(255,255,255,.07));display:flex;align-items:center;justify-content:center;user-select:none}
.pv-well{width:100%;padding:6px 2px;border-radius:8px;border:1px solid var(--p-div,rgba(255,255,255,.07));background:var(--p-well,rgba(255,255,255,.025));display:flex;flex-direction:column;align-items:center;gap:3px}
.pv-hd{width:100%;padding:0 5px;display:flex;align-items:baseline;justify-content:space-between;font-variant-numeric:tabular-nums}
.pv-hd span{font-size:9px;font-weight:600;letter-spacing:.06em;color:var(--p-mu,var(--muted-foreground))}
.pv-hd strong{font-size:11px;font-weight:600;color:var(--p-fg,var(--foreground))}
[data-ag-prism-vial-rail="1"][data-level="warn"] .pv-hd strong{color:var(--p-wn,#f59e0b)}
[data-ag-prism-vial-rail="1"][data-level="crit"] .pv-hd strong{color:var(--p-er,#f87171)}
.pv-cv{width:88px;height:186px;display:block;cursor:pointer}
.pv-ft{font-size:9.5px;color:var(--p-mu,var(--muted-foreground));font-variant-numeric:tabular-nums;line-height:1.2;text-align:center}
[data-ag-prism-native-telemetry="1"]{padding:8px 14px 12px!important;border-top:1px solid var(--p-div,rgba(255,255,255,.07))!important;display:flex!important;flex-direction:column!important;gap:7px!important;font-variant-numeric:tabular-nums}
.pvl-kpis{display:flex;border-radius:8px;border:1px solid var(--p-bd,rgba(255,255,255,.11));background:var(--p-ct,rgba(255,255,255,.042));overflow:hidden}
.pvl-kpi{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px;padding:7px 8px;transition:background-color .15s}
.pvl-kpi+.pvl-kpi{border-left:1px solid var(--p-div,rgba(255,255,255,.07))}
.pvl-kpi[data-warn="1"]{background:rgba(245,158,11,.10)}
.pvl-kpi[data-warn="2"]{background:rgba(248,113,113,.13)}
.pvl-kl{font-size:10px;font-weight:500;color:var(--p-mu,var(--muted-foreground));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pvl-kv{display:inline-flex;align-items:baseline;gap:3px;font-family:var(--ag-cs-mono-stack,ui-monospace,monospace);font-size:12.5px;font-weight:600;color:var(--p-fg,var(--foreground));white-space:nowrap;overflow:hidden}
.pvl-kpi[data-warn="1"] .pvl-kv>span{color:var(--p-wn,#f59e0b)}
.pvl-kpi[data-warn="2"] .pvl-kv>span{color:var(--p-er,#f87171)}
.pvl-kv small{font-size:9.5px;font-weight:400;color:var(--p-mu,var(--muted-foreground));overflow:hidden;text-overflow:ellipsis}
.pvl-subline{font-family:var(--ag-cs-mono-stack,ui-monospace,monospace);font-size:9.5px;color:var(--p-mu,var(--muted-foreground));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pv-qtasks{display:flex;flex-wrap:wrap;gap:5px}
.pv-qtask{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:var(--p-ct,rgba(255,255,255,.045));border:1px solid var(--p-div,rgba(255,255,255,.07));color:var(--p-mu,var(--muted-foreground));font-size:9.5px;line-height:1.4;font-variant-numeric:tabular-nums;max-width:100%}
.pv-qtask strong{font-family:var(--ag-cs-mono-stack,ui-monospace,monospace);font-weight:500;color:var(--p-ch,var(--foreground))}
[data-ag-prism-quota-badge="1"]{display:inline-flex;align-items:center;gap:3px;margin-left:6px;padding:1.5px 6.5px;border-radius:999px;font:600 9.5px/1.3 var(--font-sans,system-ui,sans-serif);font-variant-numeric:tabular-nums;vertical-align:middle;white-space:nowrap;border:1px solid rgba(52,211,153,.3);background:rgba(52,211,153,.11);color:var(--p-ok,#34d399)}
[data-ag-prism-quota-badge="1"][data-status="tight"]{color:var(--p-wn,#f59e0b);border-color:rgba(245,158,11,.38);background:rgba(245,158,11,.12)}
[data-ag-prism-quota-badge="1"][data-status="exhaust"]{color:var(--p-er,#f87171);border-color:rgba(248,113,113,.44);background:rgba(248,113,113,.15)}
[data-ag-prism-quota-strip="1"]{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;padding-top:6px;border-top:1px solid var(--p-div,rgba(255,255,255,.07))}
@media (max-width:620px){[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"]{width:min(320px,calc(100vw - 24px))!important;display:block!important}[data-ag-prism-vial-rail="1"]{display:none!important}}
`.trim();

 // Active canvas animation state per popover (auto-stops when popover disconnects or cleanup runs)
 const vialAnims = new WeakMap(), activeVialRecs = new Set();

 const ensureStyle = (doc) => {
  if (!doc || typeof doc.createElement !== 'function') return;
  const old = doc.getElementById?.(STYLE_ID);
  if (old) { if (old.textContent !== FUSION_CSS) old.textContent = FUSION_CSS; return; }
  const host = doc.head || doc.documentElement;
  if (!host?.appendChild) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID;
  st.textContent = FUSION_CSS;
  host.appendChild(st);
 };

 // Default ON (matching upstream vial mode); '0' explicitly switches to compact bar mode
 const isVialEnabled = (win) => {
  try { return win?.localStorage?.getItem?.(VIAL_KEY) !== '0'; } catch { return true; }
 };
 const setVialEnabled = (win, on) => {
  try { win?.localStorage?.setItem?.(VIAL_KEY, on ? '1' : '0'); } catch {}
 };

 const fmtEta = (ms, lang) => {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  const s = Math.max(60, Math.round(n / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  const u = ETA_U[lang] || ETA_U.en;
  return d > 0 ? `${d}${u[0]}${u[3]}${h}${u[1]}` : h > 0 ? `${h}${u[1]}${u[3]}${m}${u[2]}` : `${Math.max(1, m)}${u[2]}`;
 };

 const parseTokStr = (s) => {
  const m = String(s || '').match(/(\d+(?:\.\d+)?)\s*([kmb])?\b/i);
  if (!m) return 0;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return 0;
  const u = (m[2] || '').toLowerCase();
  return u === 'b' ? v * 1e9 : u === 'm' ? v * 1e6 : u === 'k' ? v * 1e3 : v;
 };

 const readNativeBreakdown = (ctxPanel, snap, pct) => {
  const ctx = snap?.speed?.context || {};
  let used = Number(ctx.usedTokens ?? ctx.used ?? 0);
  let max = Number(ctx.maxTokens ?? ctx.limit ?? ctx.windowSize ?? 0);
  const ratios = [];
  if (ctxPanel) {
   const txt = String(ctxPanel.textContent || '');
   const om = txt.match(/(\d+(?:\.\d+)?\s*[kmb]?)\s*(?:of|\/)\s*(\d+(?:\.\d+)?\s*[kmb]?)\s*tok/i);
   if (om) {
    if (!used) used = parseTokStr(om[1]);
    if (!max) max = parseTokStr(om[2]);
   }
   const dds = Array.from(ctxPanel.querySelectorAll?.('dl dd') || []);
   if (dds.length >= 2 && max > 0) {
    const r0 = Math.max(0, Math.min(1, parseTokStr(dds[0].textContent) / max));
    const r1 = Math.max(0, Math.min(1 - r0, parseTokStr(dds[1].textContent) / max));
    if (r0 + r1 > 0.005) ratios.push(r0, r1);
   }
  }
  if (!max) max = 512000;
  const frac = pct !== null && Number.isFinite(pct) ? Math.max(0, Math.min(1, pct / 100)) : (used > 0 && max > 0 ? Math.min(1, used / max) : 0);
  if (!used && frac > 0) used = Math.round(frac * max);
  if (!ratios.length && frac > 0) {
   const r0 = Math.min(frac * 0.22, 0.14), r1 = Math.max(0, frac - r0);
   ratios.push(r0, r1);
  }
  return { used, max, frac, ratios };
 };

 const computeForecast = (bucket, windowKey, nowMs, win) => {
  const uc = win?.__agCsUsageCore || G.__agCsUsageCore;
  if (typeof uc?.quotaForecast === 'function') {
   try { return uc.quotaForecast(bucket, windowKey, nowMs); } catch {}
  }
  if (!bucket || typeof bucket !== 'object' || bucket.available === false || bucket.disabled === true) return null;
  const rawRem = bucket.expired === true ? 1 : Number(bucket.remaining ?? bucket.remainingFraction);
  if (!Number.isFinite(rawRem)) return null;
  const rem = Math.max(0, Math.min(1, rawRem));
  const now = Number.isFinite(nowMs) ? nowMs : Date.now();
  const spanMs = windowKey === 'weekly' ? 6048e5 : 18e6;
  const r0 = bucket.resetAt ?? bucket.resetTime;
  const resetMs = typeof r0 === 'number' ? (r0 > 1e11 ? r0 : r0 * 1000) : Date.parse(String(r0 || ''));
  if (!Number.isFinite(resetMs) || resetMs <= now) {
   return { window: windowKey, remaining: rem, willExhaust: false, exhaustInMs: null, paceRatio: 0, status: rem < 1 ? 'ok' : 'idle', resetInMs: 0 };
  }
  const leftMs = Math.max(0, Math.min(spanMs, resetMs - now));
  const elapsedMs = Math.max(0, spanMs - leftMs);
  const used = Math.max(0, 1 - rem);
  if (used < 0.005 || elapsedMs < 18e4) {
   return { window: windowKey, remaining: rem, willExhaust: rem <= 0.005, exhaustInMs: rem <= 0.005 ? 0 : null, paceRatio: 0, status: rem <= 0.005 ? 'exhaust' : 'idle', resetInMs: leftMs };
  }
  const burn = used / Math.max(elapsedMs, windowKey === 'weekly' ? 72e5 : 9e5);
  const ideal = spanMs > 0 ? elapsedMs / spanMs : 0;
  const pace = ideal > 0.02 ? used / ideal : used / 0.02;
  const toZero = burn > 0 ? rem / burn : Infinity;
  const exh = rem <= 0.01 || (toZero < leftMs * 0.95 && used >= 0.06);
  const status = exh ? 'exhaust' : pace > 1.18 && used >= 0.05 ? 'tight' : used < 0.01 ? 'idle' : 'ok';
  return { window: windowKey, remaining: rem, willExhaust: exh, exhaustInMs: Number.isFinite(toZero) && exh ? Math.max(0, Math.round(toZero)) : null, paceRatio: +pace.toFixed(2), status, resetInMs: leftMs };
 };

 const parseDurationMs = (txt) => {
  if (!txt) return 0;
  let ms = 0;
  const dm = txt.match(/(\d+)\s*(?:d\b|days?\b|天|日|T\b)/i);
  const hm = txt.match(/(\d+)\s*(?:h\b|hrs?\b|hours?\b|小时|時|時間|Std)/i);
  const mm = txt.match(/(\d+)\s*(?:m\b|mins?\b|minutes?\b|分|分钟)/i);
  if (dm) ms += Number(dm[1]) * 86400000;
  if (hm) ms += Number(hm[1]) * 3600000;
  if (mm) ms += Number(mm[1]) * 60000;
  return ms;
 };

 const parseNativeQuotaRow = (txt, nowMs = Date.now()) => {
  const s = String(txt || '');
  const pm = s.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
  if (!pm) return null;
  const pct = Number(pm[1]);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  const isUsed = /used|已用|使用済み|verbraucht/i.test(s) && !/left|remaining|剩余|残り|übrig/i.test(s);
  const rem = isUsed ? Math.max(0, Math.min(1, 1 - pct / 100)) : Math.max(0, Math.min(1, pct / 100));
  const leftMs = parseDurationMs(s);
  if (leftMs <= 0) return null;
  const isWeekly = /week|7\s*d|周|週|Woche/i.test(s) || leftMs > 18e6;
  return { windowKey: isWeekly ? 'weekly' : '5h', bucket: { remaining: rem, resetAt: nowMs + leftMs } };
 };

 const groupKind = (s) => {
  const str = String(s || '');
  if (/argon|wtu/i.test(str)) return 'gemini-argon';
  if (/claude|anthropic|gpt|openai|opus|sonnet/i.test(str)) return 'claude';
  if (/gemini|google/i.test(str)) return 'gemini';
  return 'other';
 };

 const pickWorstForecast = (group, nowMs, win) => {
  const wins = [['5h', group?.windows?.['5h'] || group?.fiveHour], ['weekly', group?.windows?.weekly || group?.weekly]];
  const rank = { exhaust: 3, tight: 2, ok: 1, idle: 0 };
  let best = null;
  for (const [wk, b] of wins) {
   if (!b) continue;
   const fc = computeForecast(b, wk, nowMs, win);
   if (!fc) continue;
   if (!best || (rank[fc.status] || 0) > (rank[best.status] || 0)) best = fc;
  }
  return best;
 };

 const formatBadgeText = (fc, lang, t) => {
  if (!fc) return '';
  if (fc.status === 'exhaust' && fc.exhaustInMs > 0) {
   const eta = fmtEta(fc.exhaustInMs, lang);
   return eta ? `${t.exhaust} · ${t.emptyIn.replace('{e}', eta)}` : t.exhaust;
  }
  return t[fc.status] || t.ok;
 };

 const triggerCompactInsert = (win, doc, trigger) => {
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
  if (trigger && (trigger.getAttribute?.('aria-expanded') === 'true' || trigger.hasAttribute?.('data-popup-open'))) {
   try { trigger.click?.(); } catch {}
  }
 };

 const stopEv = (ev) => { ev?.preventDefault?.(); ev?.stopPropagation?.(); };
 const bindBtnStable = (btn, handler) => {
  btn.addEventListener?.('pointerdown', (ev) => { ev?.stopPropagation?.(); });
  btn.addEventListener?.('mousedown', (ev) => { ev?.stopPropagation?.(); });
  btn.addEventListener?.('click', (ev) => { stopEv(ev); handler(ev); });
 };

 // Draw upstream-style 512K optical glass cylindrical vial on 2D Canvas
 const paintVialCanvas = (cv, st) => {
  if (!cv || typeof cv.getContext !== 'function') return;
  let c;
  try { c = cv.getContext('2d'); } catch { return; }
  if (!c) return;
  const w = cv.width || 176, h = cv.height || 372;
  const x = 22, y = 24, bw = w - 44, bh = h - 40, r = 22;
  const rr = (cx, cy, cw, ch, cr) => {
   if (typeof c.roundRect === 'function') { c.beginPath(); c.roundRect(cx, cy, cw, ch, cr); return; }
   c.beginPath(); c.moveTo(cx + cr, cy); c.arcTo(cx + cw, cy, cx + cw, cy + ch, cr); c.arcTo(cx + cw, cy + ch, cx, cy + ch, cr); c.arcTo(cx, cy + ch, cx, cy, cr); c.arcTo(cx, cy, cx + cw, cy, cr); c.closePath();
  };
  c.clearRect(0, 0, w, h);
  c.fillStyle = st.light ? 'rgba(100,116,139,.22)' : 'rgba(200,220,255,.15)';
  rr(w / 2 - 24, 7, 48, 14, 5); c.fill();

  c.save();
  rr(x, y, bw, bh, r);
  c.fillStyle = st.light ? 'rgba(15,23,42,.045)' : 'rgba(8,12,24,.56)';
  c.fill();
  c.clip();

  const cols = st.crit ? COLS_CRIT : COLS_NORM;
  const rats = st.ratios?.length ? st.ratios : [st.frac];
  let curB = y + bh;
  for (let i = 0; i < rats.length; i++) {
   const segH = bh * Math.max(0, rats[i]);
   if (segH < 0.5) continue;
   const segT = curB - segH, isTop = i === rats.length - 1;
   c.beginPath(); c.moveTo(x, curB);
   if (isTop) {
    for (let px = x; px <= x + bw; px += 4) {
     const wv = Math.sin((px - x) * 0.068 + st.phase) * 3 + Math.cos((px - x) * 0.042 - st.phase * 0.7) * 1.5;
     c.lineTo(px, segT + wv);
    }
   } else { c.lineTo(x, segT); c.lineTo(x + bw, segT); }
   c.lineTo(x + bw, curB); c.closePath();
   const g = c.createLinearGradient(x, segT, x + bw, curB);
   g.addColorStop(0, cols[i % cols.length]);
   g.addColorStop(1, cols[i % cols.length] + 'cc');
   c.fillStyle = g; c.globalAlpha = 0.92; c.fill(); c.globalAlpha = 1;
   curB = segT;
  }

  if (st.frac > 0.01) {
   const topY = y + bh * (1 - st.frac);
   c.beginPath();
   for (let px = x + 2; px <= x + bw - 2; px += 4) {
    const wv = Math.sin((px - x) * 0.068 + st.phase) * 3 + Math.cos((px - x) * 0.042 - st.phase * 0.7) * 1.5;
    if (px === x + 2) c.moveTo(px, topY + wv); else c.lineTo(px, topY + wv);
   }
   c.strokeStyle = 'rgba(255,255,255,.58)'; c.lineWidth = 2; c.stroke();
  }

  // 85% amber threshold dashed line
  const thY = y + bh * 0.15;
  c.setLineDash?.([4, 4]); c.strokeStyle = 'rgba(245,158,11,.74)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(x + 6, thY); c.lineTo(x + bw - 6, thY); c.stroke();
  c.setLineDash?.([]);

  // Optical glass specular streaks
  const spec = c.createLinearGradient(x, y, x + bw, y);
  spec.addColorStop(0, 'rgba(255,255,255,.24)'); spec.addColorStop(0.18, 'rgba(255,255,255,.03)');
  spec.addColorStop(0.84, 'rgba(255,255,255,0)'); spec.addColorStop(1, 'rgba(255,255,255,.15)');
  c.fillStyle = spec; c.fillRect(x, y, bw, bh);
  c.restore();

  rr(x, y, bw, bh, r);
  c.strokeStyle = st.crit ? 'rgba(245,158,11,.68)' : (st.light ? 'rgba(15,23,42,.22)' : 'rgba(200,225,255,.28)');
  c.lineWidth = 2; c.stroke();
  return true;
 };

 const stopVialRec = (rec) => {
  if (!rec) return;
  rec.dead = true;
  if (rec.raf) try { (rec.win?.cancelAnimationFrame || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout))(rec.raf); } catch {}
  rec.raf = 0;
  activeVialRecs.delete(rec);
  if (rec.pop) vialAnims.delete(rec.pop);
 };
 const stopVialAnim = (pop) => { stopVialRec(vialAnims.get(pop)); };

 // Header actions inside [data-testid="context-usage-panel"]: >=85% /compact + stable vial mode pill
 const syncCtxHeaderActs = (win, doc, ctxPanel, trigger, pct, t, onToggleVial) => {
  if (!ctxPanel) return;
  const headEl = ctxPanel.children?.[0] || ctxPanel;
  let acts = ctxPanel.querySelector?.(`[${ACTS_ATTR}="1"]`);
  if (!acts) {
   acts = markNoTr(mk(doc, 'span'));
   acts.setAttribute(ACTS_ATTR, '1');
   headEl.appendChild(acts);
  }
  // 1) >=85% /compact quick pill
  let cmp = acts.querySelector?.(`[${COMPACT_ATTR}="1"]`);
  if (pct !== null && pct >= 85) {
   const tip = t.compactTip.replace('{p}', String(Math.round(pct)));
   if (!cmp) {
    cmp = markNoTr(mk(doc, 'button', 'pv-cmp', '/compact'));
    cmp.type = 'button';
    cmp.setAttribute(COMPACT_ATTR, '1');
    bindBtnStable(cmp, () => triggerCompactInsert(win, doc, trigger));
    if (acts.firstChild && typeof acts.insertBefore === 'function') acts.insertBefore(cmp, acts.firstChild); else acts.appendChild(cmp);
   }
   cmp.title = tip;
   cmp.setAttribute('aria-label', tip);
  } else {
   cmp?.remove?.();
  }
  // 2) Upstream .pv-btn vial/bar toggle (persistent DOM node — never destroyed across syncs!)
  const vialOn = isVialEnabled(win);
  let tog = acts.querySelector?.(`[${VIAL_TOG_ATTR}="1"]`);
  if (!tog) {
   tog = markNoTr(mk(doc, 'button', 'pv-btn'));
   tog.type = 'button';
   tog.setAttribute(VIAL_TOG_ATTR, '1');
   bindBtnStable(tog, () => {
    setVialEnabled(win, !isVialEnabled(win));
    onToggleVial?.();
   });
   acts.appendChild(tog);
  }
  tog.setAttribute('aria-pressed', vialOn ? 'true' : 'false');
  tog.setAttribute('data-mode', vialOn ? 'vial' : 'bar');
  tog.title = t.vialTip;
  setTx(tog, vialOn ? t.vial : t.bar);
 };

 const syncVialRail = (win, doc, pop, ctxPanel, snap, pct, t, fmtCompact, onToggleVial) => {
  const enabled = isVialEnabled(win);
  const existing = pop.querySelector?.(`[${VIAL_ATTR}="1"]`);
  if (!enabled) {
   stopVialAnim(pop);
   existing?.remove?.();
   pop.removeAttribute?.('data-ag-prism-vial-on');
   return;
  }
  pop.setAttribute?.('data-ag-prism-vial-on', '1');
  const bd = readNativeBreakdown(ctxPanel, snap, pct);
  const clamped = Math.round(bd.frac * 100);
  const level = clamped >= 85 ? 'crit' : clamped >= 65 ? 'warn' : 'ok';
  const maxStr = fmtCompact(bd.max || 512000).toUpperCase();
  const ratioStr = `${fmtCompact(bd.used)} / ${fmtCompact(bd.max || 512000)}`;

  let rail = existing;
  if (!rail) {
   rail = markNoTr(mk(doc, 'div'));
   rail.setAttribute(VIAL_ATTR, '1');
   const well = mk(doc, 'div', 'pv-well');
   const hd = mk(doc, 'div', 'pv-hd');
   hd.appendChild(mk(doc, 'span', 'pv-cap-lbl', maxStr));
   hd.appendChild(mk(doc, 'strong', 'pv-pct-val', `${clamped}%`));
   const cv = mk(doc, 'canvas', 'pv-cv');
   cv.width = 176; cv.height = 372;
   bindBtnStable(cv, () => { setVialEnabled(win, false); onToggleVial?.(); });
   const ft = mk(doc, 'div', 'pv-ft', ratioStr);
   well.appendChild(hd); well.appendChild(cv); well.appendChild(ft);
   rail.appendChild(well);
   if (pop.firstChild && typeof pop.insertBefore === 'function') pop.insertBefore(rail, pop.firstChild); else pop.appendChild(rail);
  }
  rail.setAttribute('data-level', level);
  rail.title = `${t.ctxLabel}: ${clamped}% (${ratioStr})`;
  setTx(rail.querySelector?.('.pv-cap-lbl'), maxStr);
  setTx(rail.querySelector?.('.pv-pct-val'), pct !== null || bd.frac > 0 ? `${clamped}%` : '—');
  setTx(rail.querySelector?.('.pv-ft'), ratioStr);

  const cv = rail.querySelector?.('canvas.pv-cv');
  const light = isLightDoc(doc), crit = clamped >= 85;
  let rec = vialAnims.get(pop);
  if (!rec) {
   rec = { win, doc, pop, cv, phase: 0, frac: bd.frac, ratios: bd.ratios, light, crit, raf: 0, dead: false };
   vialAnims.set(pop, rec);
   activeVialRecs.add(rec);
   const painted = paintVialCanvas(cv, rec);
   const motionOff = doc?.documentElement?.getAttribute?.('data-ag-cs-motion') === 'off';
   if (painted && !motionOff && typeof win?.requestAnimationFrame === 'function') {
    const step = () => {
     if (rec.dead || rail.isConnected === false || pop.isConnected === false || pop.hasAttribute?.('data-ending-style') || pop.hasAttribute?.('data-closed')) {
      stopVialRec(rec);
      return;
     }
     rec.phase += 0.032;
     paintVialCanvas(rec.cv, rec);
     rec.raf = win.requestAnimationFrame(step);
    };
    rec.raf = win.requestAnimationFrame(step);
   }
  } else {
   rec.cv = cv; rec.frac = bd.frac; rec.ratios = bd.ratios; rec.light = light; rec.crit = crit;
   if (!rec.raf) paintVialCanvas(cv, rec);
  }
 };

 // Per-model-group quota pacing badges on real Antigravity v2.38 [data-testid="model-quota-panel"]
 const syncQuotaBadges = (win, doc, qPanel, snap, lang, t) => {
  if (!qPanel) return;
  const nowMs = Date.now();
  const rank = { exhaust: 3, tight: 2, ok: 1, idle: 0 };
  const putBadge = (host, fc) => {
   const txt = formatBadgeText(fc, lang, t);
   let b = host.querySelector?.(`[${Q_BADGE_ATTR}="1"]`);
   if (!b) { b = markNoTr(mk(doc, 'span', '', txt)); b.setAttribute(Q_BADGE_ATTR, '1'); host.appendChild(b); }
   else setTx(b, txt);
   if (b.getAttribute?.('data-status') !== fc.status) b.setAttribute('data-status', fc.status);
  };

  // Detect v2.38 nested group cards inside qPanel.children[1] (scrollable container) vs flat rows (tests)
  const listWrap = qPanel.children?.[1];
  const nestedGroups = listWrap && (listWrap.children?.length || 0) >= 1 && Array.from(listWrap.children).some((c) => (c.children?.length || 0) >= 2)
   ? Array.from(listWrap.children).filter((c) => c && c.nodeType !== 3 && !c.hasAttribute?.(Q_STRIP_ATTR) && !c.hasAttribute?.(Q_BADGE_ATTR))
   : [];
  const targets = nestedGroups.length ? nestedGroups : Array.from(qPanel.children || []).filter((c) => c && c.nodeType !== 3 && !c.hasAttribute?.(Q_STRIP_ATTR) && !c.hasAttribute?.(Q_BADGE_ATTR));

  const groups = Array.isArray(snap?.groups) ? snap.groups : [];
  const entries = [];
  for (const g of groups) {
   const fc = pickWorstForecast(g, nowMs, win);
   if (!fc || fc.status === 'idle') continue;
   entries.push({ kind: groupKind([g.id, g.name, g.label, g.displayName].join(' ')), label: String(g.label || g.displayName || g.name || g.id || ''), fc });
  }

  if (entries.length) {
   const matched = new Set();
   for (const grpEl of targets) {
    const rk = groupKind(grpEl.textContent || '');
    const hitIdx = entries.findIndex((e, i) => !matched.has(i) && (e.kind === rk || (e.label && String(grpEl.textContent || '').toLowerCase().includes(e.label.toLowerCase()))));
    if (hitIdx < 0) continue;
    matched.add(hitIdx);
    const titleHost = nestedGroups.length ? (grpEl.children?.[0] || grpEl) : grpEl;
    putBadge(titleHost, entries[hitIdx].fc);
   }
   return;
  }

  // Zero-RPC DOM parsing: scan each group's window rows (Weekly limit / 5h limit)
  for (const grpEl of targets) {
   const subRows = nestedGroups.length ? Array.from(grpEl.children || []).slice(1) : [grpEl];
   let worst = null;
   for (const sr of subRows) {
    const parsed = parseNativeQuotaRow(sr.textContent || '', nowMs);
    if (!parsed) continue;
    const fc = computeForecast(parsed.bucket, parsed.windowKey, nowMs, win);
    if (!fc || fc.status === 'idle') continue;
    if (!worst || (rank[fc.status] || 0) > (rank[worst.status] || 0)) worst = fc;
   }
   const titleHost = nestedGroups.length ? (grpEl.children?.[0] || grpEl) : grpEl;
   if (worst) putBadge(titleHost, worst);
   else titleHost.querySelector?.(`[${Q_BADGE_ATTR}="1"]`)?.remove?.();
  }
 };

 // Stable in-place patching for [data-ag-prism-native-telemetry="1"] (zero DOM churn!)
 function renderFusion(ctx) {
  const { win, doc, pop, trigger, snap, lang, kpis, pills, pct, fmtCompact, onToggleVial } = ctx || {};
  if (!doc || !pop) return;
  ensureStyle(doc);
  const resLang = resolveLang(lang, doc);
  const t = getT(resLang, doc);
  const ctxP = pop.querySelector?.('[data-testid="context-usage-panel"]');
  const qP = pop.querySelector?.('[data-testid="model-quota-panel"]');
  const fmtC = fmtCompact || ((n) => String(Math.round(Number(n) || 0)));

  syncCtxHeaderActs(win, doc, ctxP, trigger, pct, t, onToggleVial);
  syncVialRail(win, doc, pop, ctxP, snap, pct, t, fmtC, onToggleVial);
  syncQuotaBadges(win, doc, qP, snap, resLang, t);

  let sec = pop.querySelector?.(`[${NATIVE_ATTR}="1"]`);
  if (!kpis?.length && !pills?.length) { sec?.remove?.(); return; }
  if (!sec) { sec = markNoTr(mk(doc, 'div')); sec.setAttribute(NATIVE_ATTR, '1'); pop.appendChild(sec); }

  const shortLbl = { speed: t.spK, ttft: t.ttK, cache: t.caK };
  let grid = sec.querySelector?.('.pvl-kpis');
  if (kpis?.length) {
   if (!grid) { grid = mk(doc, 'div', 'pvl-kpis'); sec.appendChild(grid); }
   const wanted = new Set(kpis.map((k) => k.id));
   for (const ch of Array.from(grid.children || [])) if (!wanted.has(ch.getAttribute?.('data-kpi'))) ch.remove();
   for (const k of kpis) {
    let card = grid.querySelector?.(`[data-kpi="${k.id}"]`);
    if (!card) {
     card = mk(doc, 'div', 'pvl-kpi');
     card.setAttribute('data-kpi', k.id);
     card.appendChild(mk(doc, 'span', 'pvl-kl'));
     const kv = mk(doc, 'span', 'pvl-kv');
     kv.appendChild(mk(doc, 'span', 'pvl-v'));
     kv.appendChild(mk(doc, 'small', 'pvl-u'));
     card.appendChild(kv);
     card.appendChild(mk(doc, 'span', 'pvl-subline'));
     grid.appendChild(card);
    }
    if (k.warn) card.setAttribute('data-warn', k.warn); else card.removeAttribute?.('data-warn');
    setTx(card.querySelector?.('.pvl-kl'), shortLbl[k.id] || k.label);
    let mainV = k.val, unit = '';
    if (k.id === 'speed' && mainV.endsWith(' tok/s')) { mainV = mainV.slice(0, -6); unit = ' tok/s'; }
    setTx(card.querySelector?.('.pvl-v'), mainV);
    setTx(card.querySelector?.('.pvl-u'), unit);
    const subEl = card.querySelector?.('.pvl-subline');
    if (subEl) { setTx(subEl, k.sub || ''); subEl.hidden = !k.sub; }
   }
  } else {
   grid?.remove?.();
  }

  let pRow = sec.querySelector?.('.pv-qtasks');
  if (pills?.length) {
   if (!pRow) { pRow = mk(doc, 'div', 'pv-qtasks'); sec.appendChild(pRow); }
   const wanted = new Set(pills.map((p) => p.id));
   for (const ch of Array.from(pRow.children || [])) if (!wanted.has(ch.getAttribute?.('data-pill'))) ch.remove();
   for (const p of pills) {
    let pill = pRow.querySelector?.(`[data-pill="${p.id}"]`);
    if (!pill) {
     pill = mk(doc, 'span', 'pv-qtask');
     pill.setAttribute('data-pill', p.id);
     pill.appendChild(mk(doc, 'span', 'pv-ql'));
     pill.appendChild(mk(doc, 'strong', 'pv-qv'));
     pRow.appendChild(pill);
    }
    setTx(pill.querySelector?.('.pv-ql'), p.label);
    setTx(pill.querySelector?.('.pv-qv'), p.val);
   }
  } else {
   pRow?.remove?.();
  }
 }

 const cleanup = (doc) => {
  for (const rec of [...activeVialRecs]) if (!doc || rec.doc === doc) stopVialRec(rec);
  if (!doc) return;
  try { doc.querySelectorAll?.('[data-ag-prism-vial-on="1"]')?.forEach?.((n) => { stopVialAnim(n); n.removeAttribute('data-ag-prism-vial-on'); }); } catch {}
  try { doc.getElementById?.(STYLE_ID)?.remove?.(); } catch {}
  try { doc.querySelectorAll?.(`[${ACTS_ATTR}="1"],[${COMPACT_ATTR}="1"],[${VIAL_ATTR}="1"],[${Q_BADGE_ATTR}="1"],[${Q_STRIP_ATTR}="1"]`)?.forEach?.((n) => n.remove()); } catch {}
  try { doc.querySelectorAll?.('[data-ag-prism-ctx-host="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-ctx-host')); } catch {}
 };

 const api = { STYLE_ID, VIAL_KEY, ensureStyle, isVialEnabled, setVialEnabled, computeForecast, parseNativeQuotaRow, renderFusion, cleanup };
 G.__agPrismTelFusion = api;
 if (typeof window !== 'undefined' && window && window !== G) window.__agPrismTelFusion = api;
 if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
