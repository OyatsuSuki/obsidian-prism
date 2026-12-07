// Channel 13 Companion: Native Popover Fusion UI (3-col KPI cards, >=85% /compact pill,
// optional 512K optical glass liquid vial rail, and non-invasive quota burn-rate pacing badges).
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;

 const STYLE_ID = 'ag-prism-tel-fusion-css';
 const VIAL_KEY = 'ag_prism_tel_vial';
 const COMPACT_ATTR = 'data-ag-prism-compact-btn';
 const VIAL_ATTR = 'data-ag-prism-vial-rail';
 const VIAL_TOG_ATTR = 'data-ag-prism-vial-toggle';
 const Q_BADGE_ATTR = 'data-ag-prism-quota-badge';
 const Q_STRIP_ATTR = 'data-ag-prism-quota-strip';
 const NO_TR = [['translate', 'no'], ['data-ag-no-i18n', ''], ['data-ag-owned', '1'], ['data-ag-localization-skip', 'true'], ['data-no-translate', 'true'], ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1']];

 const KEYS = ['vial', 'vialTip', 'compactTip', 'ok', 'tight', 'exhaust', 'idle', 'emptyIn', 'ctxLabel'];
 const pack = (v) => Object.fromEntries(KEYS.map((k, i) => [k, v[i]]));
 const L10N = {
  'zh-CN': pack(['液柱', '切换左侧 512K 光学玻璃液柱', '上下文已达 {p}%，点击填入 /compact', '配额充裕', '配速偏紧', '提前耗尽', '待命', '{e}耗尽', '上下文']),
  en: pack(['Vial', 'Toggle left 512K optical glass liquid vial', 'Context at {p}% — click to insert /compact', 'On track', 'Burning fast', 'Depleting early', 'Standby', 'empty {e}', 'Context']),
  ja: pack(['液柱', '左側の 512K 光学ガラス液柱を切替', 'コンテキスト {p}% — クリックで /compact を入力', 'ペース良好', '消費速め', '早期枯渇', '待機中', '{e}で枯渇', 'コンテキスト']),
  de: pack(['Säule', 'Linke 512K-Glas-Flüssigkeitssäule umschalten', 'Kontext bei {p}% — klicken für /compact', 'Im Plan', 'Hoher Verbrauch', 'Bald erschöpft', 'Bereit', 'leer {e}', 'Kontext']),
 };
 const ETA_U = { 'zh-CN': ['天', '时', '分', ''], en: ['d', 'h', 'm', ' '], ja: ['日', '時間', '分', ''], de: ['T', 'Std', 'm', ' '] };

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

 const FUSION_CSS = `
[data-ag-prism-native-telemetry="1"]{padding:10px 12px 11px;border-top:1px solid var(--border,#FFFFFF1A);display:grid;gap:7px;font-size:11.5px;line-height:1.32;color:var(--foreground);font-variant-numeric:tabular-nums}
[data-ag-prism-native-telemetry="1"] .ag-pt-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:0;font-size:11px;font-weight:500;color:var(--muted-foreground)}
.ag-pt-vial-tog{appearance:none;border:1px solid var(--border,#FFFFFF1C);background:var(--ag-cs-surface-2,#FFFFFF0A);color:var(--muted-foreground);border-radius:999px;height:20px;padding:0 7px;display:inline-flex;align-items:center;gap:4px;font:500 10.5px/1 var(--font-sans,system-ui,sans-serif);cursor:pointer;transition:background-color .14s,border-color .14s,color .14s}
.ag-pt-vial-tog:hover{background:var(--ag-cs-hover-wash,#FFFFFF16);color:var(--foreground)}
.ag-pt-vial-tog[aria-pressed="true"]{background:color-mix(in srgb,var(--primary,#669DF6) 16%,transparent);border-color:color-mix(in srgb,var(--primary,#669DF6) 44%,transparent);color:var(--foreground)}
.ag-pt-vial-dot{width:5px;height:9px;border-radius:999px;border:1px solid currentColor;position:relative;overflow:hidden;opacity:.85}
.ag-pt-vial-dot::after{content:"";position:absolute;left:0;right:0;bottom:0;height:58%;background:currentColor;opacity:.75}
.ag-pt-kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(74px,1fr));gap:6px}
.ag-pt-kpi{min-width:0;padding:6px 7px;border-radius:8px;border:1px solid var(--border,#FFFFFF14);background:var(--ag-cs-surface-2,#FFFFFF07);display:flex;flex-direction:column;gap:2px;transition:border-color .15s,background-color .15s}
.ag-pt-kpi[data-warn="1"]{border-color:color-mix(in srgb,var(--warning,#F2B84B) 46%,transparent);background:color-mix(in srgb,var(--warning,#F2B84B) 11%,transparent)}
.ag-pt-kpi[data-warn="2"]{border-color:color-mix(in srgb,var(--error,#F87171) 54%,transparent);background:color-mix(in srgb,var(--error,#F87171) 13%,transparent)}
.ag-pt-kpi-lbl{font-size:10px;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-pt-kpi-val{font-family:var(--ag-cs-mono-stack,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:12px;font-weight:600;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-pt-kpi[data-warn="1"] .ag-pt-kpi-val{color:var(--warning,#F2B84B)}
.ag-pt-kpi[data-warn="2"] .ag-pt-kpi-val{color:var(--error,#F87171)}
.ag-pt-kpi-sub{font-family:var(--ag-cs-mono-stack,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:10px;color:var(--muted-foreground);opacity:.86;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-pt-pills{display:flex;flex-wrap:wrap;gap:5px}
.ag-pt-pill{display:inline-flex;align-items:center;gap:5px;padding:3px 7px;border-radius:6px;border:1px solid var(--border,#FFFFFF14);background:var(--ag-cs-surface-2,#FFFFFF06);font-size:10.5px;min-width:0;max-width:100%}
.ag-pt-pill-lbl{color:var(--muted-foreground);white-space:nowrap}
.ag-pt-pill-val{font-family:var(--ag-cs-mono-stack,ui-monospace,SFMono-Regular,Menlo,monospace);font-weight:500;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-ag-prism-ctx-host="1"]{position:relative!important}
[data-ag-prism-compact-btn="1"]{position:absolute;top:9px;right:10px;z-index:3;appearance:none;border:1px solid color-mix(in srgb,var(--error,#F87171) 48%,transparent);background:color-mix(in srgb,var(--error,#F87171) 16%,var(--popover,#16181F));color:var(--error,#F87171);border-radius:999px;height:21px;padding:0 8px;font:600 10.5px/1 var(--ag-cs-mono-stack,ui-monospace,monospace);cursor:pointer;display:inline-flex;align-items:center;gap:4px;box-shadow:0 2px 8px #00000028;transition:transform .14s,background-color .14s}
[data-ag-prism-compact-btn="1"]:hover{background:color-mix(in srgb,var(--error,#F87171) 24%,var(--popover,#16181F));transform:translateY(-1px)}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"]{width:min(622px,calc(100vw - 24px))!important;grid-template-columns:52px minmax(252px,1.04fr) minmax(244px,1fr)!important}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"] [data-testid="context-usage-panel"]{grid-area:1/2!important}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"]>[data-ag-prism-native-telemetry="1"]{grid-area:2/2!important}
[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"] [data-ag-prism-usage-col="1"]{grid-area:1/3/span 2!important}
[data-ag-prism-vial-rail="1"]{grid-area:1/1/span 2!important;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:6px;padding:12px 6px 10px;border-right:1px solid var(--border,#FFFFFF18);background:linear-gradient(180deg,#FFFFFF06,#FFFFFF02);user-select:none}
.ag-pt-vial-tube{position:relative;width:22px;flex:1 1 110px;min-height:92px;max-height:190px;border-radius:999px;border:1px solid color-mix(in srgb,var(--foreground,#FFF) 22%,transparent);background:linear-gradient(90deg,#FFFFFF14 0%,#FFFFFF04 38%,#00000018 100%);overflow:hidden;box-shadow:inset 0 1px 4px #00000040,0 1px 0 #FFFFFF14}
.ag-pt-vial-tube::after{content:"";position:absolute;top:4px;bottom:4px;left:3px;width:4px;border-radius:999px;background:linear-gradient(180deg,#FFFFFF40,#FFFFFF08);pointer-events:none}
.ag-pt-vial-liq{position:absolute;left:1px;right:1px;bottom:1px;height:var(--ag-vial-pct,0%);min-height:4px;border-radius:0 0 999px 999px;background:linear-gradient(180deg,#7DD3FC,#6366F1);transition:height .35s cubic-bezier(.22,1,.36,1)}
[data-ag-prism-vial-rail="1"][data-level="warn"] .ag-pt-vial-liq{background:linear-gradient(180deg,#FDE68A,#F59E0B)}
[data-ag-prism-vial-rail="1"][data-level="crit"] .ag-pt-vial-liq{background:linear-gradient(180deg,#FCA5A5,#EF4444)}
.ag-pt-vial-pct{font-family:var(--ag-cs-mono-stack,ui-monospace,monospace);font-size:10.5px;font-weight:600;color:var(--foreground)}
.ag-pt-vial-cap{font-family:var(--ag-cs-mono-stack,ui-monospace,monospace);font-size:9px;color:var(--muted-foreground);text-align:center;line-height:1.15;word-break:break-word}
[data-ag-prism-quota-badge="1"]{display:inline-flex;align-items:center;gap:3px;margin-left:6px;padding:1px 6px;border-radius:999px;font:500 10px/1.35 var(--font-sans,system-ui,sans-serif);font-variant-numeric:tabular-nums;vertical-align:middle;white-space:nowrap;border:1px solid var(--border,#FFFFFF1A);background:var(--ag-cs-surface-2,#FFFFFF0A);color:var(--muted-foreground)}
[data-ag-prism-quota-badge="1"][data-status="ok"]{color:#34D399;border-color:#34D39944;background:#34D39914}
[data-ag-prism-quota-badge="1"][data-status="tight"]{color:var(--warning,#F2B84B);border-color:color-mix(in srgb,var(--warning,#F2B84B) 46%,transparent);background:color-mix(in srgb,var(--warning,#F2B84B) 14%,transparent)}
[data-ag-prism-quota-badge="1"][data-status="exhaust"]{color:var(--error,#F87171);border-color:color-mix(in srgb,var(--error,#F87171) 52%,transparent);background:color-mix(in srgb,var(--error,#F87171) 16%,transparent)}
[data-ag-prism-quota-strip="1"]{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;padding-top:6px;border-top:1px solid var(--border,#FFFFFF14)}
@media (max-width:620px){[data-ag-prism-popover-2col="1"][data-ag-prism-vial-on="1"]{width:min(320px,calc(100vw - 24px))!important;display:block!important}[data-ag-prism-vial-rail="1"]{display:none!important}}
`.trim();

 const ensureStyle = (doc) => {
  if (!doc || typeof doc.createElement !== 'function') return;
  if (doc.getElementById?.(STYLE_ID)) return;
  const host = doc.head || doc.documentElement;
  if (!host?.appendChild) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID;
  st.textContent = FUSION_CSS;
  host.appendChild(st);
 };

 const isVialEnabled = (win) => {
  try { return win?.localStorage?.getItem?.(VIAL_KEY) === '1'; } catch { return false; }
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

 const syncCompactPill = (win, doc, ctxPanel, trigger, pct, t) => {
  if (!ctxPanel) return;
  const old = ctxPanel.querySelector?.(`[${COMPACT_ATTR}="1"]`);
  if (pct === null || pct < 85) {
   old?.remove?.();
   ctxPanel.removeAttribute?.('data-ag-prism-ctx-host');
   return;
  }
  ctxPanel.setAttribute?.('data-ag-prism-ctx-host', '1');
  const tip = t.compactTip.replace('{p}', String(Math.round(pct)));
  if (old) {
   old.title = tip;
   old.setAttribute?.('aria-label', tip);
   return;
  }
  const btn = markNoTr(mk(doc, 'button', 'ag-pt-compact', '/compact'));
  btn.type = 'button';
  btn.setAttribute(COMPACT_ATTR, '1');
  btn.title = tip;
  btn.setAttribute('aria-label', tip);
  btn.addEventListener?.('click', (ev) => {
   ev?.preventDefault?.();
   ev?.stopPropagation?.();
   triggerCompactInsert(win, doc, trigger);
  });
  ctxPanel.appendChild(btn);
 };

 const syncVialRail = (win, doc, pop, snap, pct, t, fmtCompact) => {
  const enabled = isVialEnabled(win);
  const existing = pop.querySelector?.(`[${VIAL_ATTR}="1"]`);
  if (!enabled) {
   existing?.remove?.();
   pop.removeAttribute?.('data-ag-prism-vial-on');
   return;
  }
  pop.setAttribute?.('data-ag-prism-vial-on', '1');
  const ctx = snap?.speed?.context || {};
  const clamped = pct !== null && Number.isFinite(pct) ? Math.max(0, Math.min(100, pct)) : 0;
  const level = clamped >= 85 ? 'crit' : clamped >= 65 ? 'warn' : 'ok';
  const usedTok = Number(ctx.usedTokens ?? ctx.used ?? 0);
  const maxTok = Number(ctx.maxTokens ?? ctx.limit ?? ctx.windowSize ?? 512000);
  const capStr = usedTok > 0 && maxTok > 0 ? `${fmtCompact(usedTok)}/${fmtCompact(maxTok)}` : fmtCompact(maxTok || 512000);

  let rail = existing;
  if (!rail) {
   rail = markNoTr(mk(doc, 'div'));
   rail.setAttribute(VIAL_ATTR, '1');
   const pctEl = mk(doc, 'div', 'ag-pt-vial-pct');
   const tube = mk(doc, 'div', 'ag-pt-vial-tube');
   const liq = mk(doc, 'div', 'ag-pt-vial-liq');
   tube.appendChild(liq);
   const capEl = mk(doc, 'div', 'ag-pt-vial-cap');
   rail.appendChild(pctEl);
   rail.appendChild(tube);
   rail.appendChild(capEl);
   if (pop.firstChild) pop.insertBefore(rail, pop.firstChild);
   else pop.appendChild(rail);
  }
  rail.setAttribute('data-level', level);
  rail.title = `${t.ctxLabel}: ${Math.round(clamped)}% (${capStr})`;
  const pctEl = rail.querySelector?.('.ag-pt-vial-pct');
  const liq = rail.querySelector?.('.ag-pt-vial-liq');
  const capEl = rail.querySelector?.('.ag-pt-vial-cap');
  if (pctEl) pctEl.textContent = pct !== null ? `${Math.round(clamped)}%` : '—';
  if (liq?.style?.setProperty) liq.style.setProperty('--ag-vial-pct', `${clamped.toFixed(1)}%`);
  else if (liq?.style) liq.style.height = `${clamped.toFixed(1)}%`;
  if (capEl) capEl.textContent = capStr;
 };

 const syncQuotaBadges = (win, doc, qPanel, snap, lang, t) => {
  if (!qPanel) return;
  const nowMs = Date.now();
  const clearAll = () => {
   qPanel.querySelectorAll?.(`[${Q_BADGE_ATTR}="1"],[${Q_STRIP_ATTR}="1"]`)?.forEach?.((n) => n.remove());
  };
  const groups = Array.isArray(snap?.groups) ? snap.groups : [];
  const entries = [];
  for (const g of groups) {
   const fc = pickWorstForecast(g, nowMs, win);
   if (!fc || fc.status === 'idle') continue;
   const lbl = String(g.label || g.displayName || g.name || g.id || '');
   entries.push({ kind: groupKind([g.id, g.name, g.label, g.displayName].join(' ')), label: lbl, fc });
  }
  clearAll();
  const rows = Array.from(qPanel.children || []).filter((n) => n && n.nodeType !== 3 && !n.hasAttribute?.(Q_STRIP_ATTR));
  if (entries.length) {
   const matched = new Set();
   for (const row of rows) {
    const rk = groupKind(row.textContent || '');
    const hit = entries.find((e, idx) => !matched.has(idx) && (e.kind === rk || (e.label && String(row.textContent || '').toLowerCase().includes(e.label.toLowerCase()))));
    if (!hit) continue;
    matched.add(entries.indexOf(hit));
    const badge = markNoTr(mk(doc, 'span', '', formatBadgeText(hit.fc, lang, t)));
    badge.setAttribute(Q_BADGE_ATTR, '1');
    badge.setAttribute('data-status', hit.fc.status);
    row.appendChild(badge);
   }
   const unmatched = entries.filter((_, i) => !matched.has(i));
   if (unmatched.length) {
    const strip = markNoTr(mk(doc, 'div'));
    strip.setAttribute(Q_STRIP_ATTR, '1');
    for (const e of unmatched) {
     const badge = markNoTr(mk(doc, 'span', '', `${e.label ? `${e.label}: ` : ''}${formatBadgeText(e.fc, lang, t)}`));
     badge.setAttribute(Q_BADGE_ATTR, '1');
     badge.setAttribute('data-status', e.fc.status);
     strip.appendChild(badge);
    }
    qPanel.appendChild(strip);
   }
   return;
  }
  // Zero-RPC fallback: parse native quota panel rows directly when daemon snap has no groups
  for (const row of rows) {
   const parsed = parseNativeQuotaRow(row.textContent || '', nowMs);
   if (!parsed) continue;
   const fc = computeForecast(parsed.bucket, parsed.windowKey, nowMs, win);
   if (!fc || fc.status === 'idle') continue;
   const badge = markNoTr(mk(doc, 'span', '', formatBadgeText(fc, lang, t)));
   badge.setAttribute(Q_BADGE_ATTR, '1');
   badge.setAttribute('data-status', fc.status);
   row.appendChild(badge);
  }
 };

 function renderFusion(ctx) {
  const { win, doc, pop, trigger, snap, lang, str, kpis, pills, pct, fmtCompact, onToggleVial } = ctx || {};
  if (!doc || !pop) return;
  ensureStyle(doc);
  const resLang = resolveLang(lang, doc);
  const t = getT(resLang, doc);
  const ctxP = pop.querySelector?.('[data-testid="context-usage-panel"]');
  const qP = pop.querySelector?.('[data-testid="model-quota-panel"]');

  syncCompactPill(win, doc, ctxP, trigger, pct, t);
  syncVialRail(win, doc, pop, snap, pct, t, fmtCompact || ((n) => String(Math.round(Number(n) || 0))));
  syncQuotaBadges(win, doc, qP, snap, resLang, t);

  const NATIVE_ATTR = 'data-ag-prism-native-telemetry';
  let sec = pop.querySelector?.(`[${NATIVE_ATTR}="1"]`);
  if (!kpis?.length && !pills?.length) { sec?.remove?.(); return; }
  if (!sec) { sec = markNoTr(mk(doc, 'div')); sec.setAttribute(NATIVE_ATTR, '1'); pop.appendChild(sec); }
  while (sec.firstChild) sec.removeChild(sec.firstChild);

  const head = mk(doc, 'div', 'ag-pt-head');
  head.appendChild(mk(doc, 'span', '', str.title));
  const vialOn = isVialEnabled(win);
  const tog = markNoTr(mk(doc, 'button', 'ag-pt-vial-tog'));
  tog.type = 'button';
  tog.setAttribute(VIAL_TOG_ATTR, '1');
  tog.setAttribute('aria-pressed', vialOn ? 'true' : 'false');
  tog.title = t.vialTip;
  tog.appendChild(mk(doc, 'span', 'ag-pt-vial-dot'));
  tog.appendChild(mk(doc, 'span', '', t.vial));
  tog.addEventListener?.('click', (ev) => {
   ev?.preventDefault?.();
   ev?.stopPropagation?.();
   setVialEnabled(win, !isVialEnabled(win));
   onToggleVial?.();
  });
  head.appendChild(tog);
  sec.appendChild(head);

  if (kpis?.length) {
   const grid = mk(doc, 'div', 'ag-pt-kpi-grid');
   for (const k of kpis) {
    const card = mk(doc, 'div', 'ag-pt-kpi');
    card.setAttribute('data-kpi', k.id);
    if (k.warn) card.setAttribute('data-warn', k.warn);
    card.appendChild(mk(doc, 'span', 'ag-pt-kpi-lbl', k.label));
    card.appendChild(mk(doc, 'span', 'ag-pt-kpi-val', k.val));
    if (k.sub) card.appendChild(mk(doc, 'span', 'ag-pt-kpi-sub', k.sub));
    grid.appendChild(card);
   }
   sec.appendChild(grid);
  }
  if (pills?.length) {
   const row = mk(doc, 'div', 'ag-pt-pills');
   for (const p of pills) {
    const pill = mk(doc, 'span', 'ag-pt-pill');
    pill.appendChild(mk(doc, 'span', 'ag-pt-pill-lbl', p.label));
    pill.appendChild(mk(doc, 'span', 'ag-pt-pill-val', p.val));
    row.appendChild(pill);
   }
   sec.appendChild(row);
  }
 }

 const cleanup = (doc) => {
  if (!doc) return;
  try { doc.getElementById?.(STYLE_ID)?.remove?.(); } catch {}
  try { doc.querySelectorAll?.(`[${COMPACT_ATTR}="1"],[${VIAL_ATTR}="1"],[${Q_BADGE_ATTR}="1"],[${Q_STRIP_ATTR}="1"]`)?.forEach?.((n) => n.remove()); } catch {}
  try { doc.querySelectorAll?.('[data-ag-prism-ctx-host="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-ctx-host')); } catch {}
  try { doc.querySelectorAll?.('[data-ag-prism-vial-on="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-vial-on')); } catch {}
 };

 const api = { STYLE_ID, VIAL_KEY, ensureStyle, isVialEnabled, setVialEnabled, computeForecast, parseNativeQuotaRow, renderFusion, cleanup };
 G.__agPrismTelFusion = api;
 if (typeof window !== 'undefined' && window && window !== G) window.__agPrismTelFusion = api;
 if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
