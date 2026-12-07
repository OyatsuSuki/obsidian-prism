// Channel 13 Companion: Classic Standalone 512K Optical Glass Vial Card (cd2519a faithful)
// Renders a top-level Shadow DOM floating Obsidian glass card anchored above #ag-prism-pulse-bar:
//  1) Left 102px 512K optical glass cylindrical liquid vial (2D Canvas stratified layers + wave + 85% line)
//  2) Right context hero (big %, used/free, active model, stratified composition bar + 3-dot legend)
//  3) Unified 3-column horizontal KPI strip (Speed | TTFT | Cache) + Output/Think & Subagent pills
//  4) Bottom 5h & Weekly model quota bars with group switcher, pacing status & reset ETA
//  5) Header >=85% /compact quick button & manual refresh button; hover-bridge + click-to-pin + Esc close
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;

 const PORTAL_ID = 'ag-prism-pulse-card-portal';
 const CARD_ATTR = 'data-ag-prism-classic-card';
 const COMPACT_ATTR = 'data-ag-prism-compact-btn';
 const NO_TR = [['translate', 'no'], ['data-ag-no-i18n', ''], ['data-ag-owned', '1'], ['data-ag-localization-skip', 'true'], ['data-no-translate', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1']];
 const SVG_NS = 'http://www.w3.org/2000/svg';

 const KEYS = ['ctxTitle', 'used', 'free', 'sys', 'msg', 'tool', 'spK', 'ttK', 'caK', 'quotaTitle', 'fiveH', 'weekly', 'left', 'ok', 'tight', 'exhaust', 'idle', 'emptyIn', 'resetIn', 'compactTip', 'refreshTip', 'quotaLoading', 'quotaEmpty'];
 const pack = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
 const L10N = {
  'zh-CN': pack(['上下文窗口', '已用', '剩余', '系统', '消息', '工具', '速率', '首字', '缓存', '模型配额', '5h 配额', '周配额', '剩余', '充裕', '偏紧', '提前耗尽', '待命', '{e}耗尽', '{e}重置', '上下文已达 {p}%，点击填入 /compact', '刷新遥测与配额', '配额加载中…', '暂无配额数据']),
  en: pack(['Context Window', 'used', 'free', 'System', 'Messages', 'Tools', 'Speed', 'TTFT', 'Cache', 'Model Quota', '5h Quota', 'Weekly', 'left', 'On track', 'Fast', 'Depleting', 'Standby', 'empty {e}', 'resets {e}', 'Context at {p}% — click to insert /compact', 'Refresh telemetry & quota', 'Loading quota…', 'No quota data']),
  ja: pack(['コンテキスト', '使用', '残り', 'システム', '会話', 'ツール', '速度', '初回', 'キャッシュ', 'モデル枠', '5h 枠', '週間枠', '残り', '良好', '速め', '枯渇予測', '待機', '{e}で枯渇', '{e}後リセット', 'コンテキスト {p}% — /compact を入力', '計測と枠を更新', '枠を読込中…', '枠データなし']),
  de: pack(['Kontextfenster', 'belegt', 'frei', 'System', 'Nachr.', 'Tools', 'Tempo', 'TTFT', 'Cache', 'Modellkontingent', '5h-Limit', 'Woche', 'übrig', 'Im Plan', 'Hoch', 'Erschöpft', 'Bereit', 'leer {e}', 'Reset {e}', 'Kontext {p}% — /compact einfügen', 'Telemetrie & Kontingent aktualisieren', 'Kontingent lädt…', 'Keine Kontingentdaten']),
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

 const CARD_CSS = `
:host{position:fixed;z-index:2147483000;pointer-events:none;left:0;top:0}
:host([hidden]){display:none!important}
.card{--bg:rgba(17,20,30,.96);--bg2:rgba(10,12,18,.98);--bd:rgba(255,255,255,.12);--sp:rgba(255,255,255,.08);--div:rgba(255,255,255,.075);--trk:rgba(255,255,255,.085);--ct:rgba(255,255,255,.04);--fg:#eef1f7;--ch:rgba(220,228,242,.9);--lb:rgba(186,196,214,.86);--mu:rgba(148,160,182,.76);--ac:#3186ff;--em:#5cc6fc;--ir:#a78bfa;--ok:#34d399;--wn:#f59e0b;--er:#f87171;--well:rgba(255,255,255,.026);--mono:var(--ag-cs-mono-stack,ui-monospace,SFMono-Regular,Menlo,monospace);--sans:var(--font-sans,system-ui,-apple-system,sans-serif);pointer-events:auto;width:min(416px,calc(100vw - 24px));box-sizing:border-box;padding:12px 13px 11px;border-radius:12px;border:1px solid var(--bd);background:linear-gradient(160deg,var(--bg),var(--bg2));box-shadow:inset 0 1px 0 var(--sp),0 20px 48px rgba(0,0,0,.5);color:var(--fg);font:12px/1.4 var(--sans);font-variant-numeric:tabular-nums;user-select:none;opacity:0;transform:translate3d(0,6px,0) scale(.985);transform-origin:bottom right;transition:opacity .17s cubic-bezier(.22,1,.36,1),transform .17s cubic-bezier(.22,1,.36,1);position:relative}
.card[data-open="1"]{opacity:1;transform:none}
.card[data-theme="light"]{--bg:rgba(255,255,255,.97);--bg2:rgba(244,247,251,.98);--bd:rgba(15,23,42,.13);--sp:rgba(255,255,255,.9);--div:rgba(15,23,42,.08);--trk:rgba(15,23,42,.075);--ct:rgba(15,23,42,.032);--fg:#0f172a;--ch:#1e293b;--lb:#334155;--mu:#475569;--ac:#2563eb;--em:#0284c7;--ir:#7c3aed;--ok:#059669;--wn:#d97706;--er:#dc2626;--well:rgba(15,23,42,.028);box-shadow:inset 0 1px 0 var(--sp),0 2px 6px rgba(15,23,42,.07),0 16px 38px rgba(30,58,138,.14)}
.card::after{content:"";position:absolute;left:0;right:0;top:100%;height:14px}
.top{display:grid;grid-template-columns:102px minmax(0,1fr);gap:13px;align-items:stretch}
.rail{display:flex;align-items:stretch}
.well{width:100%;padding:6px 4px;border-radius:9px;border:1px solid var(--div);background:var(--well);display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:2px}
.vhd{width:100%;padding:0 4px;display:flex;align-items:baseline;justify-content:space-between}
.vhd span{font-size:9px;font-weight:600;letter-spacing:.06em;color:var(--mu)}
.vhd strong{font-size:11px;font-weight:600;color:var(--fg)}
.rail[data-level="warn"] .vhd strong{color:var(--wn)}
.rail[data-level="crit"] .vhd strong{color:var(--er)}
.vcv{width:88px;height:178px;display:block}
.vft{font:500 9.5px/1.2 var(--mono);color:var(--mu);text-align:center;white-space:nowrap}
.main{display:flex;flex-direction:column;min-width:0;gap:8px}
.mhd{display:flex;align-items:center;justify-content:space-between;gap:6px;padding-bottom:6px;border-bottom:1px solid var(--div)}
.mtitle{font-size:11.5px;font-weight:600;color:var(--lb);white-space:nowrap}
.acts{display:inline-flex;align-items:center;gap:5px;margin-left:auto}
.cmp{height:20px;padding:0 7px;border-radius:999px;border:1px solid rgba(245,158,11,.45);background:rgba(245,158,11,.14);color:var(--wn);font:600 10px/1 var(--mono);cursor:pointer;display:inline-flex;align-items:center;transition:background-color .14s}
.cmp:hover{background:rgba(245,158,11,.26)}
.cmp[hidden]{display:none!important}
.rbtn{appearance:none;width:22px;height:22px;padding:0;border-radius:6px;border:1px solid var(--div);background:var(--ct);color:var(--mu);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:color .14s,background-color .14s,border-color .14s}
.rbtn:hover{color:var(--fg);border-color:var(--bd);background:rgba(92,198,252,.12)}
.rbtn[data-spin="1"] svg{animation:ag-spin .75s linear infinite}
@keyframes ag-spin{to{transform:rotate(360deg)}}
.hero{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
.hero-l{display:inline-flex;align-items:baseline;gap:7px;min-width:0}
.pct{font-size:24px;font-weight:650;line-height:1.05;letter-spacing:-.03em;color:var(--fg)}
.pct[data-warn="1"]{color:var(--wn)}
.pct[data-warn="2"]{color:var(--er)}
.sub{font-size:11px;color:var(--mu);white-space:nowrap}
.tok{font:500 11px/1.2 var(--mono);color:var(--lb);white-space:nowrap}
.model{display:flex;align-items:center;gap:6px;font-size:11.5px;font-weight:500;color:var(--ch);min-width:0}
.model[hidden]{display:none!important}
.mdot{width:6px;height:6px;border-radius:50%;background:var(--ac);box-shadow:0 0 7px rgba(49,134,255,.65);flex:none}
.mtxt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.comp{display:flex;flex-direction:column;gap:5px}
.ctrk{position:relative;height:6px;padding:1px;border-radius:999px;background:var(--trk);display:flex;gap:1.5px;overflow:hidden;box-shadow:inset 0 1px 2px rgba(0,0,0,.22)}
.ctrk::after{content:"";position:absolute;left:85%;top:1px;bottom:1px;width:1px;background:rgba(245,158,11,.68);pointer-events:none}
.cseg{height:100%;border-radius:999px;min-width:0;transition:width .24s ease}
.leg{display:flex;align-items:center;gap:10px;font-size:10.5px;color:var(--mu)}
.ld{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.ld i{display:inline-block;width:6px;height:6px;border-radius:50%}
.kpis{display:flex;border-radius:8px;border:1px solid var(--bd);background:var(--ct);overflow:hidden}
.kpi{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:1.5px;padding:6px 8px}
.kpi+.kpi{border-left:1px solid var(--div)}
.kpi[data-warn="1"]{background:rgba(245,158,11,.10)}
.kpi[data-warn="2"]{background:rgba(248,113,113,.13)}
.kl{font-size:10px;font-weight:500;color:var(--mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kv{display:inline-flex;align-items:baseline;gap:2.5px;font:600 12.5px/1.2 var(--mono);color:var(--fg);white-space:nowrap}
.kpi[data-warn="1"] .kv>span{color:var(--wn)}
.kpi[data-warn="2"] .kv>span{color:var(--er)}
.kv small{font-size:9.5px;font-weight:400;color:var(--mu)}
.ksub{font:400 9.5px/1.2 var(--mono);color:var(--mu);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pills{display:flex;flex-wrap:wrap;gap:5px}
.pills[hidden]{display:none!important}
.pill{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:var(--ct);border:1px solid var(--div);color:var(--mu);font-size:10px;line-height:1.4}
.pill strong{font:500 10px/1.4 var(--mono);color:var(--ch)}
.qsec{margin-top:10px;padding-top:9px;border-top:1px solid var(--div);display:flex;flex-direction:column;gap:7px}
.qhd{display:flex;align-items:center;justify-content:space-between;gap:8px}
.qtitle{font-size:11px;font-weight:600;color:var(--lb);white-space:nowrap}
.qtabs{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.qtab{appearance:none;height:19px;padding:0 7px;border-radius:999px;border:1px solid var(--div);background:var(--ct);color:var(--mu);font:500 10px/1 var(--sans);cursor:pointer;transition:all .14s}
.qtab:hover{color:var(--fg);border-color:var(--bd)}
.qtab[aria-pressed="true"]{color:var(--fg);border-color:rgba(92,198,252,.45);background:rgba(49,134,255,.16)}
.qrows{display:flex;flex-direction:column;gap:7px}
.qrow{display:flex;flex-direction:column;gap:4px}
.qmeta{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px}
.qmeta-l{display:inline-flex;align-items:center;gap:6px;min-width:0}
.qlbl{color:var(--ch);font-weight:500;white-space:nowrap}
.qbadge{display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;font:600 9.5px/1.3 var(--sans);white-space:nowrap;border:1px solid rgba(52,211,153,.3);background:rgba(52,211,153,.11);color:var(--ok)}
.qbadge[data-status="tight"]{color:var(--wn);border-color:rgba(245,158,11,.38);background:rgba(245,158,11,.12)}
.qbadge[data-status="exhaust"]{color:var(--er);border-color:rgba(248,113,113,.44);background:rgba(248,113,113,.15)}
.qbadge[data-status="idle"]{color:var(--mu);border-color:var(--div);background:var(--ct)}
.qmeta-r{display:inline-flex;align-items:baseline;gap:6px;font:500 11px/1.2 var(--mono);color:var(--fg);white-space:nowrap}
.qeta{font-size:10px;font-weight:400;color:var(--mu)}
.qtrk{height:5px;border-radius:999px;background:var(--trk);overflow:hidden}
.qfill{height:100%;border-radius:999px;background:linear-gradient(90deg,var(--ac),var(--em));transition:width .24s ease}
.qrow[data-warn="1"] .qfill{background:linear-gradient(90deg,#d97706,#f59e0b)}
.qrow[data-warn="2"] .qfill{background:linear-gradient(90deg,#dc2626,#f87171)}
.qempty{font-size:11px;color:var(--mu);padding:2px 0}
@media (max-width:440px){.top{grid-template-columns:86px minmax(0,1fr);gap:10px}.vcv{width:74px;height:160px}}
`.trim();

 const fmtEta = (ms, lang) => {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  const s = Math.max(60, Math.round(n / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  const u = ETA_U[lang] || ETA_U.en;
  return d > 0 ? `${d}${u[0]}${u[3]}${h}${u[1]}` : h > 0 ? `${h}${u[1]}${u[3]}${m}${u[2]}` : `${Math.max(1, m)}${u[2]}`;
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

 const qWin = (b) => {
  if (!b || typeof b !== 'object' || b.available === false || b.disabled === true) return null;
  if (b.expired === true) return { r: 1, t: b.resetAt ?? b.resetTime, raw: b };
  const n = Number(b.remaining ?? b.remainingFraction);
  return Number.isFinite(n) ? { r: Math.max(0, Math.min(1, n)), t: b.resetAt ?? b.resetTime, raw: b } : null;
 };
 const hasQuotaWin = (g) => Boolean(qWin(g?.windows?.['5h'] || g?.fiveHour) || qWin(g?.windows?.weekly || g?.weekly));
 const groupKind = (g) => {
  const s = typeof g === 'string' ? g : [g?.id, g?.groupId, g?.name, g?.label, g?.displayName].filter(Boolean).join(' ');
  if (/argon|wtu/i.test(s)) return 'argon';
  if (/claude|anthropic|gpt|openai|opus|sonnet|haiku/i.test(s)) return 'claude';
  if (/gemini|google|neon|carbon|hydrogen/i.test(s)) return 'gemini';
  return 'other';
 };
 const chooseQuotaGroup = (groups, model, win) => {
  const list = Array.isArray(groups) ? groups.filter((g) => g && typeof g === 'object' && hasQuotaWin(g)) : [];
  if (!list.length) return null;
  const uc = win?.__agCsUsageCore || G.__agCsUsageCore;
  if (typeof uc?.chooseQuotaGroup === 'function') {
   try { const hit = uc.chooseQuotaGroup(list, model); if (hit && hasQuotaWin(hit)) return hit; } catch {}
  }
  const byK = (k) => list.find((g) => groupKind(g) === k);
  const ms = String(model || '').toLowerCase();
  const pick = /argon/.test(ms) ? byK('argon') || byK('gemini') : /claude|anthropic|sonnet|opus|haiku|gpt|openai|\bo[134]\b/.test(ms) ? byK('claude') : /gemini|carbon|hydrogen|neon|pro|flash/.test(ms) ? byK('gemini') || byK('argon') : null;
  return pick || byK('gemini') || list[0];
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

 const paintVialCanvas = (cv, st) => {
  if (!cv || typeof cv.getContext !== 'function') return false;
  let c;
  try { c = cv.getContext('2d'); } catch { return false; }
  if (!c) return false;
  const w = cv.width || 176, h = cv.height || 356;
  const x = 22, y = 22, bw = w - 44, bh = h - 38, r = 22;
  const rr = (cx, cy, cw, ch, cr) => {
   if (typeof c.roundRect === 'function') { c.beginPath(); c.roundRect(cx, cy, cw, ch, cr); return; }
   c.beginPath(); c.moveTo(cx + cr, cy); c.arcTo(cx + cw, cy, cx + cw, cy + ch, cr); c.arcTo(cx + cw, cy + ch, cx, cy + ch, cr); c.arcTo(cx, cy + ch, cx, cy, cr); c.arcTo(cx, cy, cx + cw, cy, cr); c.closePath();
  };
  c.clearRect(0, 0, w, h);
  c.fillStyle = st.light ? 'rgba(100,116,139,.22)' : 'rgba(200,220,255,.15)';
  rr(w / 2 - 24, 6, 48, 13, 5); c.fill();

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

  const thY = y + bh * 0.15;
  c.setLineDash?.([4, 4]); c.strokeStyle = 'rgba(245,158,11,.74)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(x + 6, thY); c.lineTo(x + bw - 6, thY); c.stroke();
  c.setLineDash?.([]);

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

 const mkRefreshSvg = (doc) => {
  const s = (t, a) => {
   const n = typeof doc.createElementNS === 'function' ? doc.createElementNS(SVG_NS, t) : doc.createElement(t);
   for (const [k, v] of Object.entries(a)) n.setAttribute(k, String(v));
   return n;
  };
  const svg = s('svg', { viewBox: '0 0 16 16', width: 12, height: 12, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  svg.appendChild(s('path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.35-3.6' }));
  svg.appendChild(s('polyline', { points: '13.5 2.5 13.5 5.5 10.5 5.5' }));
  return svg;
 };

 const activeCards = new Set();

 function createClassicCard(opts = {}) {
  const win = opts.win || (typeof window !== 'undefined' ? window : G);
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const onRefresh = typeof opts.onRefresh === 'function' ? opts.onRefresh : null;
  let portal = null, sr = null, card = null, refs = null;
  let openState = false, pinned = false, hovering = false, closeTm = 0, animRaf = 0, dead = false;
  let anchorEl = null, selectedGroupId = null, lastPayload = null;
  const animSt = { frac: 0, ratios: [], crit: false, light: false, phase: 0 };

  const clrClose = () => { if (closeTm) { clearTimeout(closeTm); closeTm = 0; } };
  const stopAnim = () => {
   if (animRaf) {
    try { (win?.cancelAnimationFrame || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout))(animRaf); } catch {}
    animRaf = 0;
   }
  };
  const startAnim = () => {
   if (!refs?.vcv || animRaf || dead || !openState) return;
   paintVialCanvas(refs.vcv, animSt);
   const rAF = win?.requestAnimationFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
   if (!rAF) return;
   const motionOff = doc?.documentElement?.getAttribute?.('data-ag-cs-motion') === 'off';
   if (motionOff) return;
   let lastTs = 0;
   const step = (ts) => {
    animRaf = 0;
    if (dead || !openState || !portal || portal.isConnected === false || doc?.hidden) return;
    if (!lastTs || ts - lastTs >= 32) {
     lastTs = ts || 0;
     animSt.phase = (animSt.phase + 0.085) % (Math.PI * 2);
     paintVialCanvas(refs.vcv, animSt);
    }
    animRaf = rAF(step);
   };
   animRaf = rAF(step);
  };

  const positionToAnchor = () => {
   if (!portal || !anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return;
   const r = anchorEl.getBoundingClientRect();
   if (!r || (!r.width && !r.height)) return;
   const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280);
   const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 800);
   const cw = Math.min(416, Math.max(260, vw - 24));
   const ch = Math.max(220, card?.getBoundingClientRect?.().height || 310);
   const left = Math.max(12, Math.min(vw - cw - 12, Math.round(r.right - cw)));
   const top = Math.max(12, Math.round(r.top - ch - 10));
   portal.style.left = `${left}px`;
   portal.style.top = `${Math.min(vh - ch - 12, top)}px`;
  };

  const ensureDom = () => {
   if (portal && portal.isConnected !== false) return;
   if (!doc?.body) return;
   const old = doc.getElementById?.(PORTAL_ID);
   if (old) { try { old.remove(); } catch {} }
   portal = markNoTr(mk(doc, 'div'));
   portal.id = PORTAL_ID;
   portal.setAttribute(CARD_ATTR, '1');
   portal.hidden = true;
   const rootHost = typeof portal.attachShadow === 'function' ? (sr = portal.attachShadow({ mode: 'open' })) : portal;
   rootHost.appendChild(mk(doc, 'style', '', CARD_CSS));

   card = mk(doc, 'section', 'card');
   card.setAttribute('role', 'dialog');
   card.setAttribute('aria-label', 'Telemetry');

   // Top 2-col: Left vial rail + Right main
   const top = mk(doc, 'div', 'top');
   const rail = mk(doc, 'div', 'rail');
   const well = mk(doc, 'div', 'well');
   const vhd = mk(doc, 'div', 'vhd');
   const vCap = mk(doc, 'span', '', '512K');
   const vPct = mk(doc, 'strong', '', '0%');
   vhd.appendChild(vCap); vhd.appendChild(vPct);
   const vcv = mk(doc, 'canvas', 'vcv');
   vcv.width = 176; vcv.height = 356;
   const vft = mk(doc, 'div', 'vft', '0 / 512K');
   well.appendChild(vhd); well.appendChild(vcv); well.appendChild(vft);
   rail.appendChild(well);

   const main = mk(doc, 'div', 'main');
   const mhd = mk(doc, 'div', 'mhd');
   const mtitle = mk(doc, 'span', 'mtitle', 'Context Window');
   const acts = mk(doc, 'span', 'acts');
   const cmpBtn = mk(doc, 'button', 'cmp', '/compact');
   cmpBtn.type = 'button'; cmpBtn.setAttribute(COMPACT_ATTR, '1'); cmpBtn.hidden = true;
   cmpBtn.addEventListener('click', (ev) => {
    ev?.preventDefault?.(); ev?.stopPropagation?.();
    triggerCompactInsert(win, doc, () => close(true));
   });
   const refBtn = mk(doc, 'button', 'rbtn');
   refBtn.type = 'button'; refBtn.appendChild(mkRefreshSvg(doc));
   refBtn.addEventListener('click', (ev) => {
    ev?.preventDefault?.(); ev?.stopPropagation?.();
    refBtn.setAttribute('data-spin', '1');
    Promise.resolve(onRefresh?.(anchorEl)).finally(() => { setTimeout(() => { refBtn.removeAttribute('data-spin'); }, 320); });
   });
   acts.appendChild(cmpBtn); acts.appendChild(refBtn);
   mhd.appendChild(mtitle); mhd.appendChild(acts);

   const hero = mk(doc, 'div', 'hero');
   const heroL = mk(doc, 'div', 'hero-l');
   const pctEl = mk(doc, 'span', 'pct', '0%');
   const subEl = mk(doc, 'span', 'sub', '');
   heroL.appendChild(pctEl); heroL.appendChild(subEl);
   const tokEl = mk(doc, 'span', 'tok', '0 / 512K');
   hero.appendChild(heroL); hero.appendChild(tokEl);

   const modelRow = mk(doc, 'div', 'model'); modelRow.hidden = true;
   const mdot = mk(doc, 'span', 'mdot');
   const mtxt = mk(doc, 'span', 'mtxt', '');
   modelRow.appendChild(mdot); modelRow.appendChild(mtxt);

   const comp = mk(doc, 'div', 'comp');
   const ctrk = mk(doc, 'div', 'ctrk');
   const segs = [0, 1, 2].map(() => { const s = mk(doc, 'div', 'cseg'); ctrk.appendChild(s); return s; });
   const leg = mk(doc, 'div', 'leg');
   const legItems = [0, 1, 2].map(() => {
    const it = mk(doc, 'span', 'ld');
    const dot = mk(doc, 'i');
    const lb = mk(doc, 'span', '');
    it.appendChild(dot); it.appendChild(lb); leg.appendChild(it);
    return { dot, lb };
   });
   comp.appendChild(ctrk); comp.appendChild(leg);

   const kpisEl = mk(doc, 'div', 'kpis');
   const kpiCells = ['speed', 'ttft', 'cache'].map((id) => {
    const cell = mk(doc, 'div', 'kpi'); cell.setAttribute('data-kpi', id);
    const kl = mk(doc, 'span', 'kl', '');
    const kv = mk(doc, 'span', 'kv');
    const num = mk(doc, 'span', '', '—');
    const unit = mk(doc, 'small', '', '');
    kv.appendChild(num); kv.appendChild(unit);
    const sub = mk(doc, 'span', 'ksub', '');
    cell.appendChild(kl); cell.appendChild(kv); cell.appendChild(sub);
    kpisEl.appendChild(cell);
    return { id, cell, kl, num, unit, sub };
   });

   const pillsEl = mk(doc, 'div', 'pills'); pillsEl.hidden = true;

   main.appendChild(mhd); main.appendChild(hero); main.appendChild(modelRow); main.appendChild(comp); main.appendChild(kpisEl); main.appendChild(pillsEl);
   top.appendChild(rail); top.appendChild(main);

   // Bottom Quota Section
   const qsec = mk(doc, 'div', 'qsec');
   const qhd = mk(doc, 'div', 'qhd');
   const qtitle = mk(doc, 'span', 'qtitle', 'Model Quota');
   const qtabs = mk(doc, 'div', 'qtabs');
   qhd.appendChild(qtitle); qhd.appendChild(qtabs);
   const qrows = mk(doc, 'div', 'qrows');
   qsec.appendChild(qhd); qsec.appendChild(qrows);

   card.appendChild(top); card.appendChild(qsec);
   rootHost.appendChild(card);
   doc.body.appendChild(portal);

   card.addEventListener('pointerenter', () => { hovering = true; clrClose(); });
   card.addEventListener('pointerleave', () => { hovering = false; if (!pinned) scheduleClose(180); });
   card.addEventListener('pointerdown', (ev) => { ev?.stopPropagation?.(); });

   refs = { rail, vCap, vPct, vcv, vft, mtitle, cmpBtn, refBtn, pctEl, subEl, tokEl, modelRow, mtxt, segs, legItems, kpiCells, pillsEl, qsec, qtitle, qtabs, qrows };
  };

  const splitValUnit = (raw) => {
   const s = String(raw || '').trim();
   const m = s.match(/^([0-9.,]+)\s*(.*)$/);
   return m ? [m[1], m[2]] : [s || '—', ''];
  };

  const renderQuota = (snap, lang, t) => {
   if (!refs) return;
   setTx(refs.qtitle, t.quotaTitle);
   const groups = Array.isArray(snap?.groups) ? snap.groups.filter((g) => g && typeof g === 'object' && hasQuotaWin(g)) : [];
   while (refs.qtabs.firstChild) refs.qtabs.removeChild(refs.qtabs.firstChild);
   while (refs.qrows.firstChild) refs.qrows.removeChild(refs.qrows.firstChild);

   if (!groups.length) {
    refs.qrows.appendChild(mk(doc, 'div', 'qempty', snap && Array.isArray(snap.groups) ? t.quotaEmpty : t.quotaLoading));
    return;
   }

   const activeModel = snap?.speed?.model || snap?.speed?.modelLabel || '';
   let cur = (selectedGroupId && groups.find((g) => String(g.id || g.groupId || g.name) === selectedGroupId)) || chooseQuotaGroup(groups, activeModel, win) || groups[0];
   if (groups.length > 1) {
    for (const g of groups) {
     const gid = String(g.id || g.groupId || g.name || '');
     const lbl = String(g.label || g.displayName || g.name || gid).replace(/\s*\([^)]*\)\s*/g, '').replace(/\s+models?\b/i, '').trim().slice(0, 22);
     const tb = mk(doc, 'button', 'qtab', lbl);
     tb.type = 'button';
     tb.setAttribute('aria-pressed', g === cur ? 'true' : 'false');
     tb.addEventListener('click', (ev) => {
      ev?.preventDefault?.(); ev?.stopPropagation?.();
      selectedGroupId = gid;
      if (lastPayload) update(lastPayload);
     });
     refs.qtabs.appendChild(tb);
    }
   }

   const nowMs = Date.now();
   const winDefs = [
    ['5h', t.fiveH, cur?.windows?.['5h'] || cur?.fiveHour],
    ['weekly', t.weekly, cur?.windows?.weekly || cur?.weekly],
   ];
   let rendered = 0;
   for (const [wk, label, rawB] of winDefs) {
    const w = qWin(rawB);
    if (!w) continue;
    rendered++;
    const pct = Math.round(w.r * 100);
    const fc = computeForecast(w.raw, wk, nowMs, win);
    const row = mk(doc, 'div', 'qrow');
    if (pct <= 15) row.setAttribute('data-warn', '2');
    else if (pct <= 35) row.setAttribute('data-warn', '1');

    const meta = mk(doc, 'div', 'qmeta');
    const ml = mk(doc, 'span', 'qmeta-l');
    ml.appendChild(mk(doc, 'span', 'qlbl', label));
    if (fc) {
     const badgeTxt = fc.status === 'exhaust' && fc.exhaustInMs > 0
      ? (() => { const eta = fmtEta(fc.exhaustInMs, lang); return eta ? `${t.exhaust} · ${t.emptyIn.replace('{e}', eta)}` : t.exhaust; })()
      : (t[fc.status] || t.ok);
     const b = mk(doc, 'span', 'qbadge', badgeTxt);
     b.setAttribute('data-status', fc.status);
     ml.appendChild(b);
    }
    const mr = mk(doc, 'span', 'qmeta-r');
    mr.appendChild(mk(doc, 'span', '', `${pct}% ${t.left}`));
    const rMs = fc?.resetInMs ?? (w.t ? ((typeof w.t === 'number' ? (w.t > 1e11 ? w.t : w.t * 1000) : Date.parse(String(w.t))) - nowMs) : 0);
    const eta = fmtEta(rMs, lang);
    if (eta) mr.appendChild(mk(doc, 'span', 'qeta', t.resetIn.replace('{e}', eta)));
    meta.appendChild(ml); meta.appendChild(mr);

    const trk = mk(doc, 'div', 'qtrk');
    const fill = mk(doc, 'div', 'qfill');
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    trk.appendChild(fill);
    row.appendChild(meta); row.appendChild(trk);
    refs.qrows.appendChild(row);
   }
   if (!rendered) refs.qrows.appendChild(mk(doc, 'div', 'qempty', t.quotaEmpty));
  };

  const update = (payload) => {
   if (dead || !payload) return;
   lastPayload = payload;
   if (!openState) return;
   ensureDom();
   if (!refs || !card) return;
   const { snap, lang, kpis = [], pills = [], pct: fallbackPct, fmtCompact } = payload;
   const fmt = typeof fmtCompact === 'function' ? fmtCompact : (n) => (n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n || 0)));
   const rLang = resolveLang(lang, doc);
   const t = getT(rLang, doc);
   const light = isLightDoc(doc);
   card.setAttribute('data-theme', light ? 'light' : 'dark');
   setTx(refs.mtitle, t.ctxTitle);
   refs.refBtn.title = t.refreshTip;
   refs.refBtn.setAttribute('aria-label', t.refreshTip);

   // Context stats
   const ctx = snap?.speed?.context || {};
   let max = Number(ctx.maxTokens ?? ctx.limit ?? ctx.windowSize ?? 0);
   if (!Number.isFinite(max) || max <= 0) max = 512000;
   let used = Number(ctx.usedTokens ?? ctx.used ?? 0);
   let frac = Number.isFinite(Number(ctx.usedFraction)) ? Number(ctx.usedFraction) : (used > 0 && max > 0 ? used / max : (fallbackPct !== null && Number.isFinite(fallbackPct) ? fallbackPct / 100 : 0));
   frac = Math.max(0, Math.min(1, frac));
   if (!used && frac > 0) used = Math.round(frac * max);
   const pct = Math.round(frac * 100);
   const warnLv = pct >= 85 ? '2' : pct >= 65 ? '1' : '';
   const maxStr = fmt(max).toUpperCase();
   const ratioStr = `${fmt(used)} / ${maxStr}`;

   // Stratified 3-segment breakdown (System / Messages / Tools)
   const bSys = Math.min(frac * 0.2, 0.12);
   const bTool = frac > 0.04 ? Math.min(frac * 0.24, Math.max(0, frac - bSys) * 0.4) : 0;
   const bMsg = Math.max(0, frac - bSys - bTool);
   const ratios = frac > 0.002 ? [bSys, bMsg, bTool].filter((v) => v > 0.0005) : [];

   // Update vial state & readout
   refs.rail.setAttribute('data-level', pct >= 85 ? 'crit' : pct >= 65 ? 'warn' : 'ok');
   setTx(refs.vCap, maxStr);
   setTx(refs.vPct, `${pct}%`);
   setTx(refs.vft, ratioStr);
   animSt.frac = frac; animSt.ratios = ratios; animSt.crit = pct >= 85; animSt.light = light;
   paintVialCanvas(refs.vcv, animSt);

   // Update hero & /compact
   setTx(refs.pctEl, `${pct}%`);
   if (warnLv) refs.pctEl.setAttribute('data-warn', warnLv); else refs.pctEl.removeAttribute('data-warn');
   setTx(refs.subEl, `${t.used} · ${Math.max(0, 100 - pct)}% ${t.free}`);
   setTx(refs.tokEl, `${ratioStr} tok`);
   if (pct >= 85) {
    refs.cmpBtn.hidden = false;
    const tip = t.compactTip.replace('{p}', String(pct));
    refs.cmpBtn.title = tip; refs.cmpBtn.setAttribute('aria-label', tip);
   } else {
    refs.cmpBtn.hidden = true;
   }

   // Active model
   const model = String(snap?.speed?.model || snap?.speed?.modelLabel || '').trim();
   refs.modelRow.hidden = !model;
   if (model) setTx(refs.mtxt, model);

   // Composition bar + legend
   const cols = pct >= 85 ? COLS_CRIT : COLS_NORM;
   const segVals = [bSys, bMsg, bTool];
   const legNames = [t.sys, t.msg, t.tool];
   for (let i = 0; i < 3; i++) {
    refs.segs[i].style.width = `${(segVals[i] * 100).toFixed(2)}%`;
    refs.segs[i].style.background = cols[i];
    refs.legItems[i].dot.style.background = cols[i];
    setTx(refs.legItems[i].lb, legNames[i]);
   }

   // 3-col KPI strip
   const kMap = new Map(kpis.map((k) => [k.id, k]));
   const kLbls = { speed: t.spK, ttft: t.ttK, cache: t.caK };
   for (const cell of refs.kpiCells) {
    const it = kMap.get(cell.id);
    setTx(cell.kl, kLbls[cell.id]);
    const [num, unit] = it ? splitValUnit(it.val) : ['—', ''];
    setTx(cell.num, num);
    setTx(cell.unit, unit);
    setTx(cell.sub, it?.sub || '');
    cell.sub.hidden = !it?.sub;
    if (it?.warn) cell.cell.setAttribute('data-warn', it.warn); else cell.cell.removeAttribute('data-warn');
   }

   // Output/Think & Subagent pills
   while (refs.pillsEl.firstChild) refs.pillsEl.removeChild(refs.pillsEl.firstChild);
   refs.pillsEl.hidden = !pills.length;
   for (const p of pills) {
    const pl = mk(doc, 'span', 'pill');
    pl.appendChild(mk(doc, 'span', '', p.label));
    pl.appendChild(mk(doc, 'strong', '', p.val));
    refs.pillsEl.appendChild(pl);
   }

   renderQuota(snap, rLang, t);
   positionToAnchor();
  };

  const onDocDown = (ev) => {
   if (!openState) return;
   const path = typeof ev?.composedPath === 'function' ? ev.composedPath() : [];
   if ((portal && (path.includes(portal) || ev?.target === portal)) || (anchorEl && (path.includes(anchorEl) || anchorEl.contains?.(ev?.target)))) return;
   close(true);
  };
  const onDocKey = (ev) => { if (openState && ev?.key === 'Escape') close(true); };
  const onWinResize = () => { if (openState) positionToAnchor(); };

  let docBound = false;
  const bindDoc = (on) => {
   if (on === docBound) return;
   docBound = on;
   const m = on ? 'addEventListener' : 'removeEventListener';
   try { doc?.[m]?.('pointerdown', onDocDown, true); } catch {}
   try { win?.[m]?.('keydown', onDocKey, true); } catch {}
   try { win?.[m]?.('resize', onWinResize, on ? { passive: true } : undefined); } catch {}
  };

  const open = (anchor, payload, pin = false) => {
   if (dead || !doc?.body) return;
   clrClose();
   anchorEl = anchor || anchorEl;
   if (pin) pinned = true;
   ensureDom();
   if (!portal || !card) return;
   const wasOpen = openState;
   openState = true;
   portal.hidden = false;
   update(payload || lastPayload);
   positionToAnchor();
   card.setAttribute('data-open', '1');
   bindDoc(true);
   if (!wasOpen) startAnim();
  };

  const close = (immediate = false) => {
   clrClose();
   pinned = false; hovering = false;
   if (!openState && (!portal || portal.hidden)) return;
   openState = false;
   stopAnim();
   bindDoc(false);
   if (card) card.removeAttribute('data-open');
   if (portal) {
    if (immediate) portal.hidden = true;
    else closeTm = setTimeout(() => { closeTm = 0; if (!openState && portal) portal.hidden = true; }, 170);
   }
  };

  const scheduleClose = (ms = 180) => {
   if (!openState || pinned || hovering) return;
   clrClose();
   closeTm = setTimeout(() => { closeTm = 0; if (!pinned && !hovering) close(false); }, ms);
  };

  const togglePin = (anchor, payload) => {
   if (openState && pinned && (!anchor || anchor === anchorEl)) { close(true); return false; }
   open(anchor, payload, true);
   return true;
  };

  const destroy = () => {
   if (dead) return;
   dead = true;
   close(true);
   try { portal?.remove?.(); } catch {}
   portal = sr = card = refs = anchorEl = lastPayload = null;
   activeCards.delete(api);
  };

  const api = {
   open, update, close, scheduleClose, cancelClose: clrClose, togglePin,
   isOpen: () => openState, isPinned: () => pinned, getPortal: () => portal, destroy,
  };
  activeCards.add(api);
  return api;
 }

 const cleanup = (doc) => {
  for (const c of [...activeCards]) { try { c.destroy(); } catch {} }
  activeCards.clear();
  try { doc?.getElementById?.(PORTAL_ID)?.remove?.(); } catch {}
  try { doc?.querySelectorAll?.(`[${CARD_ATTR}="1"],#ag-prism-tel-fusion-css,[data-ag-prism-ctx-acts="1"],[data-ag-prism-compact-btn="1"],[data-ag-prism-vial-rail="1"],[data-ag-prism-quota-badge="1"],[data-ag-prism-quota-strip="1"]`)?.forEach?.((n) => n.remove()); } catch {}
 };

 const api = {
  PORTAL_ID, CARD_ATTR, CARD_CSS,
  createClassicCard, computeForecast, chooseQuotaGroup, paintVialCanvas, triggerCompactInsert, cleanup,
 };
 if (typeof module === 'object' && module.exports) { module.exports = api; return; }
 G.__agPrismTelFusion = api;
 if (typeof window !== 'undefined') window.__agPrismTelFusion = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
