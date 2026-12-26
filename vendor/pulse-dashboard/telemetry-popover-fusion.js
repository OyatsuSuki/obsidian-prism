// Channel 13 Companion: Authentic cd2519a Classic 512K WebGL2 Optical Glass Vial Card
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;
 const S = (typeof module === 'object' && module.exports) ? require('./classic-card-style.js') : (G.__agPrismClassicCardStyle || (typeof window !== 'undefined' ? window.__agPrismClassicCardStyle : null));
 if (!S) return;
 const {
  PORTAL_ID, CARD_ATTR, COMPACT_ATTR, CARD_CSS,
  resolveLang, getT, markNoTr, mk, setTx, readHostVisuals, getPalCols,
  fmtEtaCompact, formatPaceBadge, computeForecast, qWin, hasQuotaWin, groupMeta, chooseQuotaGroup,
  detectCamp, computeLayerRatios, triggerCompactInsert, mkRefreshSvg, syncNativeQuotaAlerts, clearNativeQuotaAlerts,
 } = S;

 const activeCards = new Set();
 const displayModel = (speed) => [speed?.model, speed?.modelLabel, speed?.selectedModel]
  .map(v => String(v || '').trim()).find(v => v && !/^model_placeholder_/i.test(v)) || '';
 const quotaClicks = new WeakMap();
 const resetButtons = ['holiday-hat-button', 'holiday-hat-celebrate-button', 'banked-reset-confirm-button', 'banked-resets-use-button']
  .map(id => `[data-testid="${id}"]`).join(',');
 function watchQuotaClicks(doc, refresh, win = doc?.defaultView || doc) {
  if (!doc || !win?.addEventListener || quotaClicks.has(doc)) return;
  let timers = [];
  const cancel = () => { timers.forEach(clearTimeout); timers = []; };
  const onClick = (ev) => {
   const node = ev.target?.closest ? ev.target : ev.target?.parentElement;
   if (!node?.closest?.(resetButtons)) return;
   cancel();
   timers = [450, 2200].map(ms => setTimeout(() => {
    if (!doc.hidden) void refresh({ quotaRefresh: true, includeQuota: true, force: true, immediate: true });
   }, ms));
  };
  win.addEventListener('click', onClick, true);
  quotaClicks.set(doc, () => {
   cancel();
   win.removeEventListener?.('click', onClick, true);
   quotaClicks.delete(doc);
  });
 }

 const CARD_STATES = Object.freeze({
  CLOSED: 'CLOSED',
  OPENING: 'OPENING',
  HOVER_OPEN: 'HOVER_OPEN',
  PINNED: 'PINNED',
  DRAGGING: 'DRAGGING',
  CLOSING: 'CLOSING',
  DISPOSED: 'DISPOSED',
 });
 const CARD_TRANSITIONS = Object.freeze({
  CLOSED: Object.freeze(['OPENING', 'HOVER_OPEN', 'PINNED', 'DISPOSED']),
  OPENING: Object.freeze(['HOVER_OPEN', 'PINNED', 'DRAGGING', 'CLOSING', 'CLOSED', 'DISPOSED']),
  HOVER_OPEN: Object.freeze(['PINNED', 'DRAGGING', 'CLOSING', 'CLOSED', 'DISPOSED']),
  PINNED: Object.freeze(['DRAGGING', 'CLOSING', 'CLOSED', 'DISPOSED']),
  DRAGGING: Object.freeze(['HOVER_OPEN', 'PINNED', 'CLOSING', 'CLOSED', 'DISPOSED']),
  CLOSING: Object.freeze(['OPENING', 'HOVER_OPEN', 'PINNED', 'CLOSED', 'DISPOSED']),
  DISPOSED: Object.freeze([]),
 });

 function createClassicCard(opts = {}) {
  const win = opts.win || (typeof window !== 'undefined' ? window : G);
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const onRefresh = typeof opts.onRefresh === 'function' ? opts.onRefresh : null;
  let portal = null, sr = null, card = null, refs = null, vial = null;
  let fsmState = CARD_STATES.CLOSED, fsmPrev = CARD_STATES.CLOSED, fsmReason = 'init', fsmUpdatedAt = 0;
  let pendingPin = false, dragReturnState = CARD_STATES.HOVER_OPEN, hovering = false;
  let closeTm = 0, openRaf = 0, rafId = 0, lastRafTs = 0;
  let anchorEl = null, selectedGroupId = null, lastPayload = null, dragX = 0;

  const isDisposed = () => fsmState === CARD_STATES.DISPOSED;
  const isCardOpen = () => fsmState === CARD_STATES.OPENING || fsmState === CARD_STATES.HOVER_OPEN || fsmState === CARD_STATES.PINNED || fsmState === CARD_STATES.DRAGGING;
  const isCardPinned = () => fsmState === CARD_STATES.PINNED || (fsmState === CARD_STATES.OPENING && pendingPin) || (fsmState === CARD_STATES.DRAGGING && dragReturnState === CARD_STATES.PINNED);
  const syncFsmAttr = () => { if (card) card.setAttribute('data-fsm-state', fsmState); };
  const transitionCard = (next, reason = '') => {
   if (fsmState === next) { fsmReason = reason || fsmReason; syncFsmAttr(); return true; }
   const allowed = CARD_TRANSITIONS[fsmState];
   if (!allowed || !allowed.includes(next)) return false;
   fsmPrev = fsmState;
   fsmState = next;
   fsmReason = String(reason || '');
   fsmUpdatedAt = Date.now();
   syncFsmAttr();
   return true;
  };

  const vSt = {
   isDark: true, lightPreset: 'crystal', accentTone: 'cobalt', palette: 'obsidian',
   camp: 'gemini', critical: false, fill: 0.08, maxTokens: 512000, hoveredSlice: -1,
   streaming: false, ratios: [0, 0, 0], used: 0, tpsStr: '', ttftStr: '', fmt: null,
  };

  const getVialCore = () => win?.__agVialCore || G.__agVialCore || (typeof require === 'function' ? (() => { try { return require('./vial-core.js'); } catch { return null; } })() : null);
  const clrClose = () => { if (closeTm) { clearTimeout(closeTm); closeTm = 0; } };
  const clrOpenRaf = () => {
   if (openRaf) {
    try { (win?.cancelAnimationFrame || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout))(openRaf); } catch {}
    openRaf = 0;
   }
  };
  const stopRaf = () => {
   if (rafId) {
    try { (win?.cancelAnimationFrame || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout))(rafId); } catch {}
    rafId = 0;
   }
   lastRafTs = 0;
  };
  const disposeVial = () => {
   stopRaf();
   // Detach <canvas> from DOM BEFORE WEBGL_lose_context so Chromium compositor never flashes an invalidated white GPU surface
   if (refs?.vslot) { while (refs.vslot.firstChild) refs.vslot.removeChild(refs.vslot.firstChild); }
   if (vial) { try { vial.dispose(); } catch {} vial = null; }
  };

  const rAF = () => win?.requestAnimationFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null);
  const rafTick = (ts) => {
   rafId = 0;
   if (isDisposed() || !isCardOpen() || !vial || !portal || portal.isConnected === false || doc?.hidden) { lastRafTs = 0; return; }
   const vis = readHostVisuals(doc);
   const minInt = vis.fps === '60' ? 15.2 : vis.fps === '120' ? 7.5 : vis.fps === 'native' ? 0 : 4.8;
   if (lastRafTs > 0 && minInt > 0 && ts - lastRafTs < minInt) {
    const fn = rAF(); if (fn && !vial.isSettled()) rafId = fn(rafTick); else lastRafTs = 0;
    return;
   }
   const dt = lastRafTs > 0 ? Math.max(0.004, Math.min(0.05, (ts - lastRafTs) / 1000)) : 0.016;
   lastRafTs = ts || 0;
   try { vial.step(dt); } catch {}
   const fn = rAF();
   if (fn && !vial.isSettled()) rafId = fn(rafTick); else lastRafTs = 0;
  };
  const wakeVial = (forceWake = false) => {
   if (isDisposed() || !isCardOpen() || !vial) return;
   if (forceWake) try { vial.wake(); } catch {}
   const fn = rAF();
   if (fn && !rafId && (forceWake || !vial.isSettled())) rafId = fn(rafTick);
  };

  const mountVial = () => {
   if (isDisposed() || !refs?.vslot) return;
   if (vial && refs.vslot.querySelector?.('canvas[data-vial-canvas="true"]')) { wakeVial(false); return; }
   disposeVial();
   const cv = mk(doc, 'canvas', 'pv-cv vcv');
   cv.setAttribute('data-vial-canvas', 'true');
   cv.width = 96; cv.height = 220;
   refs.vslot.appendChild(cv);
   const vc = getVialCore();
   const vis = readHostVisuals(doc);
   if (vc?.mountPhysicalWaterVial) {
    vial = vc.mountPhysicalWaterVial(cv, {
     isDark: vis.isDark,
     streaming: vSt.streaming,
     fill: Math.max(0.06, Math.min(0.95, vSt.fill || 0.08)),
     reduceMotion: vis.motion === 'off',
     onWake: () => wakeVial(false),
     getState: () => ({
      isDark: vSt.isDark, lightPreset: vSt.lightPreset, accentTone: vSt.accentTone,
      palette: vSt.palette, camp: vSt.camp, critical: vSt.critical,
      fill: Math.max(0.06, Math.min(0.95, vSt.fill || 0.06)),
      maxTokens: vSt.maxTokens, hoveredSlice: vSt.hoveredSlice,
      streaming: vSt.streaming, ratios: vSt.ratios,
     }),
    });
    wakeVial(true);
   }
  };

  const positionToAnchor = () => {
   if (!portal || !anchorEl || typeof anchorEl.getBoundingClientRect !== 'function') return;
   const r = anchorEl.getBoundingClientRect();
   if (!r || (!r.width && !r.height)) return;
   const vw = Number(win?.innerWidth || doc?.documentElement?.clientWidth || 1280);
   const vh = Number(win?.innerHeight || doc?.documentElement?.clientHeight || 800);
   const cw = Math.min(396, Math.max(260, vw - 24));
   const left = Math.max(12, Math.min(vw - cw - 12, Math.round(r.right - cw)));
   const bottom = Math.max(12, Math.min(Math.max(12, vh - 300), Math.round(vh - r.top + 10)));
   portal.style.left = `${left}px`;
   portal.style.top = 'auto';
   portal.style.bottom = `${bottom}px`;
  };

  const updateBarReadout = (t) => {
   if (!refs) return;
   const fmt = vSt.fmt || ((n) => (n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n || 0))));
   const h = vSt.hoveredSlice;
   const names = [t.sys, t.msg, t.tool];
   if (h >= 0 && h <= 2) {
    const r = vSt.ratios[h] || 0;
    const est = Math.round(r * vSt.maxTokens);
    setTx(refs.tlL, `${names[h]} · ~${fmt(est)} (${(r * 100).toFixed(1)}%)`);
   } else {
    const parts = [];
    if (vSt.ttftStr) parts.push(`TTFT ${vSt.ttftStr}`);
    if (vSt.tpsStr) parts.push(`TPS ${vSt.tpsStr}`);
    setTx(refs.tlL, parts.join(' · ') || `${t.sys} / ${t.msg} / ${t.tool}`);
   }
   setTx(refs.tlR, `${fmt(vSt.used)} / ${fmt(vSt.maxTokens).toUpperCase()}`);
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

   // Left 102px authentic WebGL2 optical glass vial rail
   const rail = mk(doc, 'aside', 'pv-rail rail');
   const well = mk(doc, 'div', 'pv-well');
   const vhd = mk(doc, 'div', 'pv-hd');
   const vCap = mk(doc, 'span', '', 'CTX');
   const vPct = mk(doc, 'strong', '', '0%');
   vhd.appendChild(vCap); vhd.appendChild(vPct);
   const vslot = mk(doc, 'div', 'pv-slot');
   const vft = mk(doc, 'div', 'pv-ft', '');
   well.appendChild(vhd); well.appendChild(vslot); well.appendChild(vft);
   rail.appendChild(well);

   // Header (grabbable to slosh the WebGL2 vial!)
   const hd = mk(doc, 'div', 'heading');
   const mtitle = mk(doc, 'span', 'hero-label', 'Context Window');
   const acts = mk(doc, 'span', 'pv-acts');
   const cmpBtn = mk(doc, 'button', 'pv-cmp', '/compact');
   cmpBtn.type = 'button'; cmpBtn.setAttribute(COMPACT_ATTR, '1'); cmpBtn.hidden = true;
   cmpBtn.addEventListener('click', (ev) => {
    ev?.preventDefault?.(); ev?.stopPropagation?.();
    triggerCompactInsert(win, doc, () => close(false));
   });
   const refBtn = mk(doc, 'button', 'rbtn');
   refBtn.type = 'button'; refBtn.appendChild(mkRefreshSvg(doc));
   refBtn.addEventListener('click', (ev) => {
    ev?.preventDefault?.(); ev?.stopPropagation?.();
    refBtn.setAttribute('data-spin', '1');
    try { vial?.impulse?.(0.55); wakeVial(true); } catch {}
    Promise.resolve(onRefresh?.(anchorEl)).finally(() => { setTimeout(() => { refBtn.removeAttribute('data-spin'); }, 320); });
   });
   acts.appendChild(cmpBtn); acts.appendChild(refBtn);
   const mtxt = mk(doc, 'span', 'mtxt', ''); mtxt.hidden = true;
   hd.appendChild(mtitle); hd.appendChild(acts); hd.appendChild(mtxt);

   // Grab-heading horizontal slosh interaction (authentic cd2519a physics!)
   hd.addEventListener('pointerdown', (ev) => {
    if (ev?.target?.closest?.('button') || !isCardOpen()) return;
    dragReturnState = isCardPinned() ? CARD_STATES.PINNED : CARD_STATES.HOVER_OPEN;
    clrClose();
    transitionCard(CARD_STATES.DRAGGING, 'header-drag-start');
    dragX = Number(ev?.clientX) || 0;
    hd.setAttribute('data-dragging', '1');
    wakeVial(true);
   });

   // Hero summary row
   const heroRow = mk(doc, 'div', 'hero-row');
   const heroTop = mk(doc, 'div', 'hero-top');
   const pctEl = mk(doc, 'span', 'pct', '0%');
   const subEl = mk(doc, 'span', 'sub', '');
   heroTop.appendChild(pctEl); heroTop.appendChild(subEl);
   const tokEl = mk(doc, 'span', 'tok', '0 / 512K tokens');
   heroRow.appendChild(heroTop); heroRow.appendChild(tokEl);

   // Interactive 3-segment stratified minibar (hover highlights ring inside WebGL2 vial)
   const bw = mk(doc, 'div', 'pv-bw');
   const trk = mk(doc, 'div', 'pv-trk');
   const segs = [0, 1, 2].map((idx) => {
    const s = mk(doc, 'span', 'pv-seg');
    s.setAttribute('data-layer-slice', String(idx));
    const setHov = (v) => {
     if (vSt.hoveredSlice === v) return;
     vSt.hoveredSlice = v;
     segs.forEach((el, k) => el.setAttribute('data-hover', k === v ? '1' : '0'));
     updateBarReadout(getT(lastPayload?.lang, doc));
     try { vial?.step?.(0.016); wakeVial(true); } catch {}
    };
    s.addEventListener('pointerenter', () => setHov(idx));
    s.addEventListener('pointerleave', () => { if (vSt.hoveredSlice === idx) setHov(-1); });
    trk.appendChild(s);
    return s;
   });
   const th = mk(doc, 'i', 'pv-th'); th.setAttribute('aria-hidden', 'true');
   trk.appendChild(th);
   const tl = mk(doc, 'div', 'pv-tl');
   const tlL = mk(doc, 'span', '', '');
   const tlR = mk(doc, 'span', '', '');
   tl.appendChild(tlL); tl.appendChild(tlR);
   bw.appendChild(trk); bw.appendChild(tl);

   // Compact 3-col KPI strip + pills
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

   // Authentic compact single-line quota section
   const qsec = mk(doc, 'section', 'pv-qt');
   const qhd = mk(doc, 'div', 'pv-qh');
   const qTitleWrap = mk(doc, 'span', 'pv-qtitle');
   const qtitle = mk(doc, 'span', '', 'Model Quota');
   const qpace = mk(doc, 'span', 'qbadge', ''); qpace.hidden = true;
   qTitleWrap.appendChild(qtitle); qTitleWrap.appendChild(qpace);
   const qtabs = mk(doc, 'div', 'pv-qtabs'); qtabs.hidden = true;
   qhd.appendChild(qTitleWrap); qhd.appendChild(qtabs);
   const qrows = mk(doc, 'div', 'pv-qrows');
   qsec.appendChild(qhd); qsec.appendChild(qrows);

   card.appendChild(rail); card.appendChild(hd); card.appendChild(heroRow);
   card.appendChild(bw); card.appendChild(kpisEl); card.appendChild(pillsEl); card.appendChild(qsec);
   rootHost.appendChild(card);
   doc.body.appendChild(portal);

   card.addEventListener('pointerenter', () => { hovering = true; clrClose(); try { vial?.impulse?.(0.08); wakeVial(false); } catch {} });
   card.addEventListener('pointerleave', () => { hovering = false; if (fsmState === CARD_STATES.HOVER_OPEN) scheduleClose(180); });
   card.addEventListener('pointerdown', (ev) => { ev?.stopPropagation?.(); });
   syncFsmAttr();

   refs = { rail, vCap, vPct, vslot, vft, hd, mtitle, cmpBtn, refBtn, mtxt, pctEl, subEl, tokEl, bw, segs, tlL, tlR, kpiCells, pillsEl, qsec, qtitle, qpace, qtabs, qrows };
  };

  const splitValUnit = (raw) => {
   const s = String(raw || '').trim();
   const m = s.match(/^([0-9.,]+)\s*(.*)$/);
   return m ? [m[1], m[2]] : [s || '—', ''];
  };

  const renderQuota = (snap, lang, t) => {
   if (!refs) return;
   const groups = Array.isArray(snap?.groups) ? snap.groups.filter((g) => g && typeof g === 'object' && hasQuotaWin(g)) : [];
   while (refs.qtabs.firstChild) refs.qtabs.removeChild(refs.qtabs.firstChild);
   while (refs.qrows.firstChild) refs.qrows.removeChild(refs.qrows.firstChild);

   if (!groups.length) {
    setTx(refs.qtitle, t.quotaTitle);
    refs.qpace.hidden = true;
    refs.qtabs.hidden = true;
    refs.qrows.appendChild(mk(doc, 'div', 'qempty', snap && Array.isArray(snap.groups) ? t.quotaEmpty : t.quotaLoading));
    return;
   }

   const activeModel = displayModel(snap?.speed);
   const cur = (selectedGroupId && groups.find((g) => String(g.id || g.groupId || g.name) === selectedGroupId)) || chooseQuotaGroup(groups, activeModel, win) || groups[0];
   const [, , fullName] = groupMeta(cur, t);
   setTx(refs.qtitle, fullName);

   refs.qtabs.hidden = groups.length <= 1;
   if (groups.length > 1) {
    for (const g of groups) {
     const gid = String(g.id || g.groupId || g.name || '');
     const [, shortLbl] = groupMeta(g, t);
     const tb = mk(doc, 'button', 'qtab', shortLbl);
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
   const b5h = cur?.windows?.['5h'] || cur?.fiveHour;
   const bWk = cur?.windows?.weekly || cur?.weekly;
   const w5h = qWin(b5h);
   const grpKey = String(cur?.id || cur?.groupId || cur?.name || fullName || '').trim().toLowerCase().slice(0, 32);
   const winDefs = [
    ['5h', t.fiveH, b5h],
    ['weekly', t.weekly, bWk],
   ];
   let worstStatus = 'idle', minExhaustMs = Infinity;
   const rank = { idle: 0, ok: 1, tight: 2, exhaust: 3 };
   for (const [wk, label, rawB] of winDefs) {
    const w = qWin(rawB);
    if (!w) continue;
    const fc = computeForecast(rawB, wk, nowMs, win, {
     seriesKey: `${grpKey}:${wk}`,
     sibling5hRem: wk === 'weekly' && w5h ? w5h.r : undefined,
    });
    const pct = Math.round(w.r * 100);
    const st = fc?.status || (pct <= 15 ? 'exhaust' : pct <= 35 ? 'tight' : 'ok');
    if (rank[st] > rank[worstStatus]) worstStatus = st;
    if (st === 'exhaust' && Number.isFinite(fc?.exhaustInMs) && fc.exhaustInMs < minExhaustMs) minExhaustMs = fc.exhaustInMs;
    const warn = pct <= 15 || st === 'exhaust' ? '2' : pct <= 35 || st === 'tight' ? '1' : '';
    const eta = fc?.resetInMs > 0 ? fmtEtaCompact(fc.resetInMs) : '';

    const row = mk(doc, 'div', 'qrow');
    row.setAttribute('data-window', wk);
    if (warn) row.setAttribute('data-warn', warn);
    const lbl = mk(doc, 'span', 'qlbl', label);
    const bar = mk(doc, 'div', 'qbar');
    const fill = mk(doc, 'i', 'qs');
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    bar.appendChild(fill);
    const val = mk(doc, 'span', 'qval', eta ? `${pct}% · ${eta}` : `${pct}%`);
    row.appendChild(lbl); row.appendChild(bar); row.appendChild(val);
    refs.qrows.appendChild(row);
   }
   const rLang = resolveLang(lang, doc);
   refs.qpace.hidden = false;
   refs.qpace.setAttribute('data-status', worstStatus);
   setTx(refs.qpace, formatPaceBadge(worstStatus, Number.isFinite(minExhaustMs) ? minExhaustMs : null, rLang, t));
  };

  const syncHostTheme = (vis, cols) => {
   if (!portal) return;
   if (!vis.isDark) portal.setAttribute('data-pv-light', '1'); else portal.removeAttribute('data-pv-light');
   portal.setAttribute('data-pv-pal', vis.pal);
   portal.setAttribute('data-pv-preset', vis.preset);
   portal.setAttribute('data-pv-corners', vis.corners);
   portal.setAttribute('data-pv-motion', vis.motion);
   portal.style.setProperty('--g0', cols[0]);
   portal.style.setProperty('--ac', cols[1]);
   portal.style.setProperty('--em', cols[2]);
   portal.style.setProperty('--sl', `${cols[1]}${vis.isDark ? '29' : '1f'}`);
  };

  const update = (payload) => {
   if (isDisposed() || !payload) return;
   lastPayload = payload;
   if (!isCardOpen()) return;
   ensureDom();
   if (!refs || !card) return;
   const { snap, lang, kpis = [], pills = [], pct: fallbackPct, fmtCompact } = payload;
   const fmt = typeof fmtCompact === 'function' ? fmtCompact : (n) => (n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n || 0)));
   const t = getT(lang, doc);
   const vis = readHostVisuals(doc);

   // Context stats
   const ctx = snap?.speed?.context || {};
   let max = Number(ctx.maxTokens ?? ctx.limit ?? ctx.windowSize ?? 0);
   if (!Number.isFinite(max) || max <= 0) max = 512000;
   let used = Number(ctx.usedTokens ?? ctx.used ?? 0);
   let frac = Number.isFinite(Number(ctx.usedFraction)) ? Number(ctx.usedFraction) : (used > 0 && max > 0 ? used / max : (fallbackPct !== null && Number.isFinite(fallbackPct) ? fallbackPct / 100 : 0));
   frac = Math.max(0, Math.min(1, frac));
   if (!used && frac > 0) used = Math.round(frac * max);
   const pct = Math.round(frac * 100);
   const crit = pct >= 85;
   const warnLv = crit ? '2' : pct >= 65 ? '1' : '';
   const maxStr = fmt(max).toUpperCase();
   const ratioStr = `${fmt(used)} / ${maxStr}`;
   const ratios = computeLayerRatios(frac, snap?.speed);
   const model = displayModel(snap?.speed);
   const streaming = Boolean(doc?.querySelector?.('[data-testid="input-cancel-button"],[data-testid="stop-button"],[data-testid="cancel-button"]'));

   // Sync theme & accent tokens
   const cols = getPalCols(vis.isDark, vis.accent, false);
   const segCols = getPalCols(vis.isDark, vis.accent, crit);
   syncHostTheme(vis, cols);

   setTx(refs.mtitle, t.ctxTitle);
   refs.refBtn.title = t.refreshTip;
   refs.refBtn.setAttribute('aria-label', t.refreshTip);

   // Update WebGL2 vial state
   const prevFrac = vSt.fill;
   const prevCrit = vSt.critical;
   const spKpi = kpis.find((k) => k.id === 'speed');
   const ttKpi = kpis.find((k) => k.id === 'ttft');
   Object.assign(vSt, {
    isDark: vis.isDark, lightPreset: vis.preset, accentTone: vis.accent, palette: vis.pal,
    camp: detectCamp(model), critical: crit, fill: frac, maxTokens: max,
    streaming, ratios, used, tpsStr: spKpi?.val || '', ttftStr: ttKpi?.val || '', fmt,
   });
   refs.rail.setAttribute('data-level', crit ? 'crit' : pct >= 65 ? 'warn' : 'ok');
   setTx(refs.vPct, `${pct}%`);
   setTx(refs.vft, spKpi?.val || ratioStr);
   mountVial();
   if (vial) {
    if (!prevCrit && crit) try { vial.impulse(0.85); } catch {}
    else if (Math.abs(frac - prevFrac) > 0.005) try { vial.impulse(0.25); } catch {}
    wakeVial(true);
   }

   // Header & hero
   setTx(refs.pctEl, `${pct}%`);
   if (warnLv) refs.pctEl.setAttribute('data-warn', warnLv); else refs.pctEl.removeAttribute('data-warn');
   setTx(refs.subEl, `${t.used} · ${Math.max(0, 100 - pct)}% ${t.free}`);
   setTx(refs.tokEl, `${ratioStr} tokens`);
   if (pct >= 85) {
    refs.cmpBtn.hidden = false;
    const tip = t.compactTip.replace('{p}', String(pct));
    refs.cmpBtn.title = tip; refs.cmpBtn.setAttribute('aria-label', tip);
   } else {
    refs.cmpBtn.hidden = true;
   }
   refs.mtxt.hidden = !model;
   if (model) setTx(refs.mtxt, model);

   // Interactive 3-segment stratified minibar
   if (crit) refs.bw.setAttribute('data-warn', '1'); else refs.bw.removeAttribute('data-warn');
   for (let i = 0; i < 3; i++) {
    const r = ratios[i] || 0;
    refs.segs[i].style.width = `${(r * 100).toFixed(2)}%`;
    refs.segs[i].style.setProperty('--sc', segCols[i]);
    refs.segs[i].setAttribute('data-active', r > 0.002 ? '1' : '0');
   }
   updateBarReadout(t);

   // Compact 3-col KPI strip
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

   renderQuota(snap, lang, t);
   positionToAnchor();
  };

  const onDocDown = (ev) => {
   if (!isCardOpen()) return;
   const path = typeof ev?.composedPath === 'function' ? ev.composedPath() : [];
   if ((portal && (path.includes(portal) || ev?.target === portal)) || (anchorEl && (path.includes(anchorEl) || anchorEl.contains?.(ev?.target)))) return;
   close(false);
  };
  const onDocKey = (ev) => { if (isCardOpen() && ev?.key === 'Escape') close(false); };
  const onWinMove = (ev) => {
   if (fsmState !== CARD_STATES.DRAGGING || !vial) return;
   const nx = Number(ev?.clientX) || 0;
   const dx = nx - dragX; dragX = nx;
   if (Math.abs(dx) >= 1) {
    try { vial.impulse(Math.max(-3.2, Math.min(3.2, dx * 0.16))); wakeVial(true); } catch {}
   }
  };
  const onWinUp = () => {
   if (fsmState !== CARD_STATES.DRAGGING) return;
   refs?.hd?.removeAttribute?.('data-dragging');
   const ret = dragReturnState === CARD_STATES.PINNED ? CARD_STATES.PINNED : CARD_STATES.HOVER_OPEN;
   transitionCard(ret, 'header-drag-end');
   if (ret === CARD_STATES.HOVER_OPEN && !hovering) scheduleClose(180);
  };
  const onWinResize = () => { if (isCardOpen()) positionToAnchor(); };

  let docBound = false;
  const bindDoc = (on) => {
   if (on === docBound) return;
   docBound = on;
   const m = on ? 'addEventListener' : 'removeEventListener';
   try { doc?.[m]?.('pointerdown', onDocDown, true); } catch {}
   try { win?.[m]?.('keydown', onDocKey, true); } catch {}
   try { win?.[m]?.('pointermove', onWinMove, true); } catch {}
   try { win?.[m]?.('pointerup', onWinUp, true); } catch {}
   try { win?.[m]?.('pointercancel', onWinUp, true); } catch {}
   try { win?.[m]?.('resize', onWinResize, on ? { passive: true } : undefined); } catch {}
  };

  const open = (anchor, payload, pin = false) => {
   if (isDisposed() || !doc?.body) return;
   clrClose();
   clrOpenRaf();
   anchorEl = anchor || anchorEl;
   const nextPinned = Boolean(pin) || isCardPinned();
   pendingPin = nextPinned;
   const steadyState = nextPinned ? CARD_STATES.PINNED : CARD_STATES.HOVER_OPEN;
   ensureDom();
   if (!portal || !card) return;
   const wasOpenVis = isCardOpen() && portal.hidden === false && card.getAttribute('data-state') === 'open';
   if (wasOpenVis) {
    transitionCard(steadyState, pin ? 'pin' : 'refresh');
   } else {
    transitionCard(rAF() ? CARD_STATES.OPENING : steadyState, pin ? 'open-pin' : 'open-hover');
   }
   positionToAnchor();
   portal.hidden = false;
   update(payload || lastPayload);
   positionToAnchor();
   bindDoc(true);
   if (!wasOpenVis) {
    // Paint WebGL2 first frame while invisible, then fire @keyframes ag-cc-in on next rAF for silky zero-drop entry
    card.removeAttribute('data-state');
    const fn = rAF();
    if (fn) {
     openRaf = fn(() => {
      openRaf = 0;
      if (fsmState === CARD_STATES.OPENING && card) {
       card.setAttribute('data-state', 'open');
       transitionCard(pendingPin ? CARD_STATES.PINNED : CARD_STATES.HOVER_OPEN, 'raf-enter');
      }
     });
    } else {
     card.setAttribute('data-state', 'open');
    }
   }
   wakeVial(true);
  };

  const close = (immediate = false) => {
   clrClose();
   clrOpenRaf();
   pendingPin = false; hovering = false; vSt.hoveredSlice = -1;
   refs?.hd?.removeAttribute?.('data-dragging');
   if (!isCardOpen() && fsmState !== CARD_STATES.CLOSING && (!portal || portal.hidden)) return;
   bindDoc(false);
   if (immediate || !rAF() || isDisposed()) {
    if (!isDisposed()) transitionCard(CARD_STATES.CLOSED, 'close-immediate');
    if (card) card.removeAttribute('data-state');
    if (portal) portal.hidden = true;
    disposeVial();
    return;
   }
   // Present a fresh frame before starting 150ms ag-cc-out glide-down fade so WebGL never blanks mid-fade
   if (vial) { try { vial.step(0.004); } catch {} }
   stopRaf();
   transitionCard(CARD_STATES.CLOSING, 'close-animated');
   if (card) card.setAttribute('data-state', 'closing');
   if (portal) {
    closeTm = setTimeout(() => {
     closeTm = 0;
     if (fsmState === CARD_STATES.CLOSING && portal) {
      transitionCard(CARD_STATES.CLOSED, 'close-anim-done');
      if (card) card.removeAttribute('data-state');
      portal.hidden = true;
      disposeVial();
     }
    }, 190);
   }
  };

  const scheduleClose = (ms = 180) => {
   if (fsmState !== CARD_STATES.HOVER_OPEN || hovering) return;
   clrClose();
   closeTm = setTimeout(() => { closeTm = 0; if (fsmState === CARD_STATES.HOVER_OPEN && !hovering) close(false); }, ms);
  };

  const togglePin = (anchor, payload) => {
   if (isCardOpen() && isCardPinned() && (!anchor || anchor === anchorEl)) { close(false); return false; }
   open(anchor, payload, true);
   return true;
  };

  const destroy = () => {
   if (isDisposed()) return;
   transitionCard(CARD_STATES.DISPOSED, 'destroy');
   close(true);
   disposeVial();
   try { portal?.remove?.(); } catch {}
   portal = sr = card = refs = anchorEl = lastPayload = null;
   activeCards.delete(api);
  };

  const api = {
   open, update, close, scheduleClose, cancelClose: clrClose, togglePin,
   isOpen: isCardOpen, isPinned: isCardPinned,
   getFsmState: () => ({ state: fsmState, prev: fsmPrev, reason: fsmReason, updatedAt: fsmUpdatedAt }),
   getPortal: () => portal, getVial: () => vial, destroy,
  };
  activeCards.add(api);
  return api;
 }

 const cleanup = (doc) => {
  quotaClicks.get(doc)?.();
  for (const c of [...activeCards]) { try { c.destroy(); } catch {} }
  activeCards.clear();
  clearNativeQuotaAlerts(doc);
  try { doc?.getElementById?.(PORTAL_ID)?.remove?.(); } catch {}
  try { doc?.querySelectorAll?.(`[${CARD_ATTR}="1"],#ag-prism-tel-fusion-css,[data-ag-prism-ctx-acts="1"],[data-ag-prism-compact-btn="1"],[data-ag-prism-vial-rail="1"],[data-ag-prism-quota-badge="1"],[data-ag-prism-quota-strip="1"]`)?.forEach?.((n) => n.remove()); } catch {}
 };

 const api = {
  PORTAL_ID, CARD_ATTR, CARD_CSS, CARD_STATES, CARD_TRANSITIONS,
  createClassicCard, computeForecast, chooseQuotaGroup, computeLayerRatios, triggerCompactInsert, syncNativeQuotaAlerts, clearNativeQuotaAlerts, watchQuotaClicks, cleanup,
 };
 if (typeof module === 'object' && module.exports) { module.exports = api; return; }
 G.__agPrismTelFusion = api;
 if (typeof window !== 'undefined') window.__agPrismTelFusion = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);

