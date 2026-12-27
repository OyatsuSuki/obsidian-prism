// Channel 13. This channel can run before Home Studio, including on conversation-only pages.
(function (G) {
 'use strict';
 const style = typeof module === 'object' && module.exports ? require('./classic-card-style.js') : G.__agPrismClassicCardStyle;
 const { resolveLang, getT, mk, setTx, markNoTr, readHostVisuals, qWin, groupMeta, fmtEtaCompact, fmtEtaLocal } = style;
 const COPY = `待命|充裕|匀速|偏快|过快|余量低|已用完|周|匀速应余 {p}|按作息应余 {p} · 按时间 {q}|容量推算中|近 {n} 个窗口中位 {c}|用到 {p}|等效 {r} · 已记录 {e} · 本机占比 {p}|竖线：匀速应余 · 空心：未计入用量|窗口容量|应余 {p}|推算可信度：高 / 中 / 低
Standby|Ample|On pace|Fast|Too fast|Low|Used up|Wk|Even pace: {p} left|Your schedule: {p} · clock: {q}|Estimating capacity|Median of last {n}: {c}|{p} used|Weighted {r} · logged {e} · this device {p}|Line: pace · Outline: unreported use|Full window|Pace {p}|Confidence: high / medium / low
待機|余裕|適正|速め|速すぎ|残りわずか|使い切り|週|均等ペース目安 {p}|生活リズム {p} · 時間 {q}|容量を推定中|直近{n}回の中央値 {c}|{p} 使用|換算 {r} · 記録済み {e} · この端末 {p}|縦線：目安 · 白抜き：未反映|枠の容量|目安 {p}|推定の信頼度：高 / 中 / 低
Bereit|Reserve|Im Takt|Schnell|Zu schnell|Knapp|Aufgebraucht|Wo.|Soll: {p}|Rhythmus: {p} · Uhr: {q}|Kapazität wird geschätzt|Median ({n}): {c}|{p} genutzt|Gewichtet {r} · erfasst {e} · dieses Gerät {p}|Linie: Soll · Umriss: ausstehend|Volles Fenster|Soll {p}|Sicherheit: hoch / mittel / niedrig`.split('\n').map(s => s.split('|'));
 const LOCALES = ['zh-CN', 'en', 'ja', 'de'];
 const TIP_COPY = `5 小时配额|每周配额|剩余|估算还剩|官方还没计入|应余|匀速用到重置时，此刻该剩这么多|按你平时的作息推算，只看时间是 {q}|重置|{e}后|整窗容量|还在推算|{c} token|对比近 {n} 个窗口|可信度|高/中/低|本机记录 {p}|比应余多 {d}，可以放心用|和应余差不多，照常用就好|比应余少 {d}，可以稍微放慢|比应余少 {d}，建议放慢或换个模型|只剩 {r}，留给要紧的任务|已用完，等重置后恢复|还没开始用，首次使用后计时|刚开始计时，稍后给出应余|已到重置时间，等官方更新
5-hour quota|Weekly quota|Left|Estimated left|Not yet reported|Pace|What would be left now at an even pace|Based on your usual hours; by clock alone, {q}|Resets|in {e}|Full window|Still estimating|{c} tokens|vs. last {n} windows|Confidence|High/Medium/Low|{p} from this device|{d} more left than pace. Plenty of room|Right on pace. Carry on|{d} less left than pace. Ease off a little|{d} less left than pace. Slow down or switch models|Only {r} left. Save it for what matters|Used up until the next reset|Not started. The clock starts on first use|Just started. Pace appears shortly|Reset time passed. Waiting for an update
5時間枠|週間枠|残り|推定残り|未反映の使用分|目安|均等に使った場合に、今残っているはずの量|普段の利用時間帯から推定（時間だけなら {q}）|リセット|{e}後|枠の容量|推定中|{c} トークン|直近{n}回との差|信頼度|高/中/低|この端末 {p}|目安より {d} 多く残っています。余裕があります|ほぼ目安どおり。このままで大丈夫です|目安より {d} 少なめ。少し抑えましょう|目安より {d} 少なめ。抑えるか別のモデルへ|残り {r}。大事な作業に残しましょう|使い切りました。リセットで回復します|未使用。最初の利用から計測します|計測を始めたばかりです。目安はまもなく表示|リセット時刻を過ぎました。更新待ちです
5-Stunden-Kontingent|Wochenkontingent|Übrig|Geschätzt übrig|Noch nicht gemeldet|Soll|So viel wäre bei gleichmäßiger Nutzung jetzt übrig|Nach deinen üblichen Zeiten; rein nach Uhr {q}|Reset|in {e}|Volles Fenster|Wird noch geschätzt|{c} Token|Zu den letzten {n} Fenstern|Sicherheit|hoch/mittel/niedrig|{p} von diesem Gerät|{d} über Soll. Genug Reserve|Genau im Soll. Weiter so|{d} unter Soll. Etwas langsamer|{d} unter Soll. Drosseln oder Modell wechseln|Nur noch {r}. Für Wichtiges aufheben|Aufgebraucht bis zum Reset|Unbenutzt. Zeit läuft ab der ersten Nutzung|Gerade gestartet. Soll folgt gleich|Reset-Zeit vorbei. Warte auf Aktualisierung`.split('\n').map(s => s.split('|'));
 const pct = v => v == null ? '—' : Math.round(v * 100) + '%';
 const fill = (s, values) => s.replace(/{(\w)}/g, (_, k) => values[k]);
 const eq = n => {
  if (!(n > 0)) return '—';
  for (const [base, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k'], [1, '']]) {
   const v = Math.round(n / base * 10) / 10;
   if (v >= 1 || base === 1) return '≈' + v + unit;
  }
 };
 const resetMs = value => {
  if (!value) return 0;
  if (typeof value === 'object') return Number(value.seconds || 0) * 1000 + Math.floor(Number(value.nanos || 0) / 1e6);
  if (typeof value === 'string' && Date.parse(value) > 0) return Date.parse(value);
  const n = Number(value);
  return Number.isFinite(n) ? n < 1e11 ? n * 1000 : n : 0;
 };
 // Mirror usage-core.uniformPace. Round before comparing the five-point boundary.
 const uniformPace = (bucket, wk, nowMs = Date.now()) => {
  const b = qWin(bucket);
  if (!b) return null;
  let resetAtMs = resetMs(bucket.resetAtMs ?? b.t);
  if (bucket.expired && resetAtMs > nowMs) resetAtMs = 0;
  const rem = resetAtMs && resetAtMs <= nowMs ? 1 : b.r;
  const left = (resetAtMs - nowMs) / (wk === 'weekly' ? 6048e5 : 18e6);
  const idle = !(left > 0 && left < .99), paceDelta = idle ? 0 : +(rem - left).toFixed(4);
  const severity = idle ? 0 : rem <= .15 || paceDelta <= -.2 ? 2 : +(paceDelta < -.05);
  return { officialRemaining: rem, expectedRemaining: idle ? null : left, paceDelta, severity, resetAtMs,
   paceStatus: severity > 1 ? 'critical' : severity ? 'fast' : idle ? 'idle' : paceDelta > .05 ? 'slow' : 'on_pace' };
 };
 const expired = (w, now) => w?.expired || (w?.resetAtMs && w.resetAtMs <= now);
 const windowLabel = (t, wk) => wk === '5h' ? wk : t[7];
 const STATES = ['idle', 'slow', 'on_pace', 'fast', 'critical'];
 const isLow = w => w.severity === 2 && w.paceDelta > -.2;
 const statusWord = (t, w) => w.officialRemaining < .005 ? t[6] : isLow(w) ? t[5] : t[STATES.indexOf(w.paceStatus)];
 const badgeText = (t, wk, w) => {
  const label = statusWord(t, w);
  if (!w.severity || w.officialRemaining < .005) return label;
  return windowLabel(t, wk) + ' ' + label + (isLow(w) ? '' : ' −' + pct(-w.paceDelta));
 };
 const rank = w => w.severity * 9 - w.paceDelta;
 const lead = wins => wins.reduce((a, b) => rank(b[1]) > rank(a[1]) ? b : a);
 const paceText = (t, w) => w.expectedRemaining == null ? t[0] : fill(t[w.usesScheduleWeighting ? 9 : 8],
  { p: pct(w.expectedRemaining), q: pct(w.linearExpectedRemaining) });
 function capacities(w) {
  const raw = (!w.history?.length || w.baselineCapacityRaw && w.history.every(r => r.capacityRaw)) && w.currentEstimatedCapacityRaw;
  const cap = raw || w.currentEstimatedCapacityEq, base = raw ? w.baselineCapacityRaw : w.baselineCapacityEq;
  return { cap, base, delta: base ? (cap - base) / base : null };
 }
 function details(t, wk, w) {
  const o = w.officialRemaining, e = w.isInterpolated ? w.effectiveRemaining : o;
  const estimate = e < o ? ' ≈' + pct(e) : '';
  const pace = paceText(t, w), { cap, base, delta } = capacities(w);
  const parts = [windowLabel(t, wk) + ' ' + pct(o) + estimate, pace];
  if (cap) {
   parts.push(t[15] + ' ' + eq(cap));
   if (base) {
    parts.push(fill(t[11], { n: w.history.length, c: eq(base) }) + ' (' + (delta < 0 ? '−' : '+') + pct(Math.abs(delta)) + ')');
   }
   parts.push(fill(t[13], { r: eq(w.currentEstimatedCapacityEq), e: eq(w.observedRawTokens || w.observedEqTokens), p: pct(w.localCoverageRatio) }));
   const level = ['high', 'medium', 'low'].indexOf(w.confidence);
   if (level >= 0) {
    const [prefix, values] = t[17].split(/(?<=[:：])\s*/);
    parts.push(prefix + (prefix.endsWith(':') ? ' ' : '') + values.split(' / ')[level]);
   }
  } else parts.push(t[10]);
  return { o, e, estimate, cap, summary: parts.join(' · ') };
 }

 function tipModel(t, wk, w, lang) {
  const c = TIP_COPY[LOCALES.indexOf(lang)], left = w.resetAtMs - Date.now();
  const o = w.officialRemaining, e = w.isInterpolated ? w.effectiveRemaining : o, x = w.expectedRemaining;
  let say = '';
  if (o < .005) say = c[22];
  else if (w.expired) say = c[25];
  else if (x == null) say = left > 0 ? c[24] : o > .995 ? c[23] : '';
  else if (isLow(w)) say = fill(c[21], { r: pct(e) });
  else say = fill(c[16 + STATES.indexOf(w.paceStatus)], { d: pct(Math.abs(w.paceDelta)) });

  const marks = [];
  if (e < o) {
   marks.push(['', c[3], '≈' + pct(e)]);
   marks.push(['o', c[4], '≈' + (Math.round(o * 100) - Math.round(e * 100)) + '%']);
  } else if (x != null || o <= .995) marks.push(['', c[2], pct(o)]);
  if (x != null) {
   marks.push(['k', c[5], pct(x), w.usesScheduleWeighting ? fill(c[7], { q: pct(w.linearExpectedRemaining) }) : c[6]]);
  }

  const meta = [], { cap, base, delta } = capacities(w);
  if (left > 0) {
   const time = { hour: '2-digit', minute: '2-digit' };
   const at = new Date(w.resetAtMs).toLocaleString(lang, wk === '5h' ? time : { month: 'numeric', day: 'numeric', ...time });
   meta.push([c[8], fill(c[9], { e: fmtEtaLocal(left, lang) }) + (w.resetApprox ? '' : ' · ' + at)]);
  }
  if (cap) {
   meta.push([c[10], fill(c[12], { c: eq(cap) })]);
   if (base) {
    meta.push([fill(c[13], { n: w.history.length }), (delta < 0 ? '−' : '+') + pct(Math.abs(delta))]);
   }
   const level = ['high', 'medium', 'low'].indexOf(w.confidence);
   if (level >= 0) {
    const coverage = w.localCoverageRatio == null ? '' : ' · ' + fill(c[16], { p: pct(w.localCoverageRatio) });
    meta.push([c[14], c[15].split('/')[level] + coverage]);
   }
  } else if (x != null) meta.push([c[10], c[11]]);
  return { sev: w.severity, title: c[wk === '5h' ? 0 : 1], status: statusWord(t, w), say, marks, meta };
 }

 const TIP_CSS = `
:host{all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483001;pointer-events:none}
.tip{--m:color-mix(in srgb,var(--foreground,#eef1f7) 66%,transparent);--ok:#66B992;--q1:#EDA93F;--q2:#E5605B;--wn:#EDA93F;--er:#F08A85;--st:var(--m);--fill:var(--ok);position:fixed;box-sizing:border-box;width:252px;max-width:calc(100vw - 16px);padding:10px 12px;border-radius:9px;border:1px solid color-mix(in srgb,var(--foreground,#eef1f7) 15%,transparent);background:color-mix(in srgb,var(--foreground,#eef1f7) 6%,var(--card,#141418));box-shadow:0 12px 32px -8px #000b,0 2px 8px #0005;color:var(--foreground,#eef1f7);font:400 11.5px/1.45 var(--font-sans,Inter,system-ui,sans-serif);font-variant-numeric:tabular-nums;opacity:0;transform:translate(var(--sx,0px),var(--sy,5px)) scale(.98);transition:opacity .09s linear,transform .09s cubic-bezier(.4,0,1,1)}
.tip[hidden]{display:none}
.tip[data-side="right"]{--sx:-5px;--sy:0px}
.tip[data-side="left"]{--sx:5px;--sy:0px}
.tip[data-side="below"]{--sx:0px;--sy:-5px}
.tip[data-open]{opacity:1;transform:none;transition:opacity .12s cubic-bezier(.2,0,0,1),transform .18s cubic-bezier(.22,1,.36,1)}
.tip[data-soft]{transform:none}
.tip[data-still]{transform:none;transition:none}
.tip[data-light]{--ok:#338A60;--q1:#B36A10;--q2:#AE2527;--wn:#92400E;--er:#B91C1C;background:var(--card,#fff);box-shadow:0 12px 30px -8px #0f172a38,0 2px 6px #0f172a14}
.tip[data-sev="1"]{--st:var(--wn);--fill:var(--q1)}
.tip[data-sev="2"]{--st:var(--er);--fill:var(--q2)}
.tip.plain{width:max-content;max-width:min(252px,calc(100vw - 16px));padding:5px 9px}
.hd,.r{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.hd{font-size:12px;font-weight:600}
.st{color:var(--st);white-space:nowrap}
.say{margin-top:2px;color:color-mix(in srgb,var(--foreground,#eef1f7) 84%,transparent)}
.mk{display:grid;grid-template-columns:10px minmax(0,1fr) auto;gap:5px 8px;align-items:center;margin-top:9px}
.mk b{font-size:12.5px;font-weight:600;text-align:right}
.mk i{box-sizing:border-box;height:6px;border-radius:99px;background:var(--fill)}
.mk i.o{border:1px solid var(--m);background:none}
.mk i.k{justify-self:center;width:2px;height:13px;background:var(--foreground,#eef1f7)}
.mk small{grid-column:2/-1;margin-top:-4px;font-size:10.5px;line-height:1.4;color:var(--m)}
.mt{display:grid;gap:3px;margin-top:9px;padding-top:8px;border-top:1px solid color-mix(in srgb,var(--foreground,#eef1f7) 11%,transparent);font-size:11px}
.r span:first-child{color:var(--m)}
.r span:last-child{text-align:right}
`;
 const tips = new WeakMap(), EXIT_MS = 100; // The 90ms exit plus a little slack.
 function tipFor(doc) {
  const old = tips.get(doc);
  if (old && old.host.isConnected !== false) return old;
  const win = doc.defaultView || G, host = markNoTr(mk(doc, 'div')), box = mk(doc, 'div', 'tip');
  host.id = 'ag-prism-quota-tip';
  host.setAttribute('data-ag-prism-quota-strip', '1'); // Already covered by every teardown list.
  host.setAttribute('aria-hidden', 'true');            // Triggers carry the full aria-label.
  const root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  box.hidden = true;
  root.appendChild(mk(doc, 'style', '', TIP_CSS));
  root.appendChild(box);
  doc.body.appendChild(host);

  let anchor = null, read = null, opts = {}, timer = 0, sig = '';
  // phase: closed -> open -> closing -> closed. A closing tooltip can reopen from its current frame.
  let phase = 'closed', shown = null, pos = null, glide = null, still = false, soft = false;
  const onAway = ev => {
   if (ev.type === 'pointerover' && anchor?.isConnected) return;
   if (ev.type === 'blur' && ev.target !== win) return;
   // Streaming output scrolls constantly. Only react when the anchor itself moved.
   if (ev.type === 'scroll' && !ev.target?.contains?.(anchor)) return;
   // A moved or missing anchor leaves nothing to point at, so only deliberate dismissals fade.
   close(ev.type !== 'pointerdown' && ev.type !== 'keydown');
  };
  const bind = on => {
   for (const name of ['scroll', 'pointerdown', 'pointerover', 'keydown', 'blur', 'resize']) {
    win[on ? 'addEventListener' : 'removeEventListener']?.(name, onAway, true);
   }
  };
  function finish() {
   clearTimeout(timer);
   glide?.cancel();
   glide = shown = pos = null;
   sig = '';
   phase = 'closed';
   box.removeAttribute('data-open');
   box.hidden = true;
  }
  function close(instant = false) {
   clearTimeout(timer);
   anchor = read = null;
   if (phase === 'closed') return;
   if (phase === 'open') bind(false);
   if (instant || still) { finish(); return; }
   phase = 'closing';
   box.removeAttribute('data-open');
   timer = setTimeout(finish, EXIT_MS);
  }
  function place(text) {
   const a = anchor.getBoundingClientRect(), w = box.offsetWidth || 0, h = box.offsetHeight || 0, gap = 8;
   const vw = Number(win.innerWidth) || 1280, vh = Number(win.innerHeight) || 800;
   const beside = opts.beside?.getBoundingClientRect(), card = opts.within?.getBoundingClientRect();
   let side = 'above', x = text ? a.left + (a.width - w) / 2 : a.left, y = a.top - gap - h;
   if (beside && beside.right + gap + w <= vw - gap) { side = 'right'; x = beside.right + gap; }
   else if (beside && a.left - gap - w >= gap) { side = 'left'; x = a.left - gap - w; }
   else {
    if (card) x = Math.min(x, card.right - 12 - w);
    if (y < gap) { side = 'below'; y = a.bottom + gap; }
   }
   if (side === 'right' || side === 'left') y = a.top + (a.height - h) / 2;
   x = Math.round(Math.max(gap, Math.min(x, vw - w - gap)));
   y = Math.round(Math.max(gap, Math.min(y, vh - h - gap)));
   const cx = a.left + a.width / 2 - x, cy = a.top + a.height / 2 - y;
   const origin = { right: [0, cy], left: [w, cy], above: [cx, h], below: [cx, 0] }[side];
   box.style.left = x + 'px';
   box.style.top = y + 'px';
   box.style.transformOrigin = origin.map(v => v + 'px').join(' ');
   box.setAttribute('data-side', side);
   return { x, y, w, h, side, text };
  }
  // Where the box is on screen now, including a slide that has not finished.
  function visual() {
   const [x, y = 0] = String(win.getComputedStyle?.(box)?.translate || '').split(' ').map(v => parseFloat(v) || 0);
   return { ...pos, x: pos.x + x, y: pos.y + y };
  }
  function enter() {
   glide?.cancel();
   box.style.transition = 'none';
   box.removeAttribute('data-open');
   void box.offsetWidth; // Commit the closed state for this side before opening.
   box.style.transition = '';
   box.setAttribute('data-open', '1');
  }
  function slide(from, to) {
   glide?.cancel();
   if (still || soft || !box.animate) return;
   // Hold the edge that faces the anchor, so a change in height never reads as a jump.
   const hold = { above: 1, below: 0 }[to.side] ?? .5;
   const dx = from.x - to.x + (to.side === 'left' ? from.w - to.w : 0);
   const dy = from.y - to.y + (from.h - to.h) * hold;
   const duration = Math.min(180, 120 + Math.hypot(dx, dy) * .3);
   glide = box.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration, easing: 'cubic-bezier(.22,1,.36,1)' });
   box.firstChild.animate?.([{ opacity: .3 }, { opacity: 1 }], { duration: 110, easing: 'ease-out' });
  }
  function draw() {
   const model = anchor?.isConnected !== false && read?.();
   if (!model) return close(anchor?.isConnected === false);
   const vis = readHostVisuals(doc);
   still = vis.motion === 'off' || Boolean(win.__agPrismReducedMotion?.(doc, win));
   soft = vis.motion === 'subtle';
   // Read the old position before new content changes the size.
   const fresh = phase === 'closed', from = !fresh && anchor !== shown ? visual() : null;
   const next = JSON.stringify([model, vis.isDark, still, soft]);
   if (fresh) box.hidden = false;
   if (next !== sig) {
    sig = next;
    renderTip(box, model, doc);
    for (const [name, on] of [['data-light', !vis.isDark], ['data-still', still], ['data-soft', soft]]) {
     if (on) box.setAttribute(name, '1'); else box.removeAttribute(name);
    }
   }
   const to = place(Boolean(model.text));
   // Slide only between matching tooltips on the same side. Anything else enters again.
   if (fresh || (from && (from.side !== to.side || from.text !== to.text))) enter();
   else {
    if (phase === 'closing') box.setAttribute('data-open', '1');
    if (from) slide(from, to);
   }
   if (phase !== 'open') bind(true);
   phase = 'open'; shown = anchor; pos = to;
  }
  const tip = {
   host, close,
   open(el, next, o = {}) {
    clearTimeout(timer);
    anchor = el; read = next; opts = o;
    if (phase === 'closed') timer = setTimeout(draw, 120); else draw();
   },
   leave(el) {
    // While closing there is no anchor, and the exit timer must keep running.
    if (!anchor || (el && el !== anchor)) return;
    clearTimeout(timer);
    timer = setTimeout(close, 80); // Long enough to cross into the next row without flicker.
   },
   update(el) { if (el === anchor && phase === 'open') draw(); },
  };
  tips.set(doc, tip);
  return tip;
 }

 function renderTip(box, m, doc) {
  const add = (parent, tag, cls, text) => parent.appendChild(mk(doc, tag, cls, text));
  box.textContent = '';
  const body = add(box, 'div');
  box.className = m.text ? 'tip plain' : 'tip';
  box.setAttribute('data-sev', m.sev || 0);
  if (m.text) { add(body, 'span', '', m.text); return; }
  const head = add(body, 'div', 'hd');
  add(head, 'span', '', m.title);
  add(head, 'span', 'st', m.status);
  if (m.say) add(body, 'div', 'say', m.say);
  if (m.marks.length) {
   const grid = add(body, 'div', 'mk');
   for (const [kind, label, value, note] of m.marks) {
    add(grid, 'i', kind);
    add(grid, 'span', '', label);
    add(grid, 'b', '', value);
    if (note) add(grid, 'small', '', note);
   }
  }
  if (m.meta.length) {
   const list = add(body, 'div', 'mt');
   for (const [label, value] of m.meta) {
    const row = add(list, 'div', 'r');
    add(row, 'span', '', label);
    add(row, 'span', '', value);
   }
  }
 }

 function attachTip(doc, el, read) {
  const show = () => tipFor(doc).open(el, read, { within: el.closest?.('.card') });
  const hide = () => tips.get(doc)?.leave(el);
  el.addEventListener('mouseenter', show);
  el.addEventListener('mouseleave', hide);
  el.addEventListener('focus', () => { if (el.matches?.(':focus-visible') !== false) show(); });
  el.addEventListener('blur', hide);
 }
 const closeTip = (doc, instant = false) => tips.get(doc)?.close(instant);

 function chip(el, t, [wk, w]) {
  el.setAttribute('data-status', w.paceStatus);
  el.setAttribute('data-sev', w.severity);
  setTx(el, badgeText(t, wk, w));
 }
 function bar(doc, parent, cls) {
  const track = mk(doc, 'div', cls);
  parent.appendChild(track);
  for (const name of ['qs', 'qe', 'qt']) track.appendChild(mk(doc, 'i', name));
  return track;
 }
 function paint(track, { o, e }, w) {
  const [solid, outline, tick] = track.children;
  solid.style.width = e * 100 + '%';
  outline.hidden = !(e < o);
  if (!outline.hidden) {
   outline.style.right = 100 - o * 100 + '%';
   outline.style.width = o * 100 + '%';
  }
  tick.hidden = w.expectedRemaining == null;
  if (!tick.hidden) tick.style.left = `clamp(4px, ${w.expectedRemaining * 100}%, calc(100% - 4px))`;
 }
 function makeRows(box, doc) {
  box.textContent = '';
  const foot = mk(doc, 'div', 'qfoot');
  box.appendChild(foot);
  return { rows: new Map(), foot };
 }
 function makeRow(box, state, wk, doc) {
  const row = mk(doc, 'div', 'qrow');
  row.setAttribute('data-window', wk);
  row.setAttribute('role', 'img');
  row.setAttribute('tabindex', '0');
  const label = mk(doc, 'span', 'qlbl'), eta = mk(doc, 'span', 'qeta'), value = mk(doc, 'span', 'qval'), extra = mk(doc, 'span');
  row.appendChild(label);
  row.appendChild(eta);
  const track = bar(doc, row, 'qbar');
  row.appendChild(value);
  const item = { row, label, eta, value, extra, track };
  attachTip(doc, row, () => item.tip?.());
  box.insertBefore(row, (wk === '5h' && state.rows.get('weekly')?.row) || state.foot);
  state.rows.set(wk, item);
  return item;
 }
 const poolGroup = (id, pool) => ({ id, groupId: pool.groupId, name: pool.groupName, label: pool.poolKind });
 const validReading = w => Number.isFinite(w?.officialRemaining) && w.officialRemaining >= 0 && w.officialRemaining <= 1 &&
  w.available !== false && !w.disabled;
 function cachedWindow(pools, group, wk, labels, now) {
  if (!pools) return;
  const exact = pools[group.id]?.windows?.[wk];
  if (validReading(exact)) return exact;
  const family = groupMeta(group, labels)[0];
  if (family === 'other') return;
  for (const [id, pool] of Object.entries(pools)) {
   const w = pool?.windows?.[wk];
   if (validReading(w) && !expired(w, now) && groupMeta(poolGroup(id, pool), labels)[0] === family) return w;
  }
 }
 const classic = new WeakMap();
 function renderQuotaRows(refs, group, intel, lang, doc) {
  const box = refs.qrows, locale = resolveLang(lang, doc), t = COPY[LOCALES.indexOf(locale)], now = Date.now();
  let state = classic.get(box);
  if (state?.foot.parentNode !== box) {
   state = makeRows(box, doc);
   classic.set(box, state);
  }
  const wins = [], caps = [], labels = getT(lang, doc);
  for (const wk of ['5h', 'weekly']) {
   let cached = cachedWindow(intel?.pools, group, wk, labels, now);
   let b = group.windows?.[wk] || group[wk === '5h' ? 'fiveHour' : 'weekly'];
   if (wk === 'weekly' && !qWin(b) && cached && !expired(cached, now)) {
    b = { remaining: cached.officialRemaining, resetAtMs: cached.resetAtMs };
   }
   const old = state.rows.get(wk);
   if (!qWin(b)) {
    if (old) {
     old.row.remove();
     state.rows.delete(wk);
     tips.get(doc)?.leave(old.row);
    }
    continue;
   }
   const fallback = uniformPace(b, wk, now);
   if (cached?.resetAtMs && fallback.resetAtMs && cached.resetAtMs !== fallback.resetAtMs) cached = null;
   const w = expired(cached, now) || b.expired || expired(fallback, now)
    ? { ...uniformPace({ ...b, expired: true }, wk, now), expired: true } : cached || fallback;
   wins.push([wk, w]);
   const item = old || makeRow(box, state, wk, doc);
   const { row, value, extra } = item, d = details(t, wk, w);
   const eta = fmtEtaCompact(w.resetAtMs - now);
   setTx(item.label, windowLabel(t, wk));
   value.textContent = pct(d.o);
   setTx(item.eta, eta ? '↻ ' + eta : '');
   setTx(extra, d.estimate);
   value.appendChild(extra);
   row.setAttribute('aria-label', d.summary);
   if (w.severity) row.setAttribute('data-warn', w.severity);
   else row.removeAttribute('data-warn');
   paint(item.track, d, w);
   item.tip = () => tipModel(t, wk, w, locale);
   tips.get(doc)?.update(row);
   if (d.cap) caps.push(windowLabel(t, wk) + ' ' + eq(d.cap));
  }
  setTx(state.foot, caps.length ? t[15] + '  ' + caps.join(' · ') : t[10]);
  refs.qpace.hidden = !wins.length;
  if (wins.length) chip(refs.qpace, t, lead(wins));
 }

 const badgeAttr = 'data-ag-prism-quota-badge', headerAttr = 'data-ag-prism-qhdr', rowAttr = 'data-ag-prism-qrow';
 const tipData = new WeakMap(), bound = new WeakMap(), ROW = `[${rowAttr}="1"]`;
 function bindNativeTips(panel, pop, doc) {
  if (bound.has(panel)) return;
  const over = ev => {
   const row = ev.target?.closest?.(ROW), read = row && tipData.get(row);
   if (read) tipFor(doc).open(row, () => tipData.get(row)?.(), { beside: pop });
   else tips.get(doc)?.leave();
  };
  const out = () => tips.get(doc)?.leave();
  panel.addEventListener('pointerover', over);
  panel.addEventListener('pointerleave', out);
  bound.set(panel, () => {
   panel.removeEventListener('pointerover', over);
   panel.removeEventListener('pointerleave', out);
   bound.delete(panel);
  });
 }
 const styleId = 'ag-prism-native-qbadge-css';
 const CSS = `
[data-ag-prism-qhdr="1"]{display:flex!important;align-items:center!important;justify-content:space-between!important;gap:6px!important}
span[data-ag-prism-qhdr="1"]{justify-content:flex-start!important}
[data-ag-prism-quota-badge="1"]{--ok:#66B992;--q1:#EDA93F;--q2:#E5605B;--fast:#EDA93F;--crit:#F08A85;color:var(--muted-foreground,#aab5c8);font:400 11px/16px var(--font-sans,system-ui);font-variant-numeric:tabular-nums;white-space:nowrap}
[data-ag-prism-quota-badge="1"][data-light]{--ok:#338A60;--q1:#B36A10;--q2:#AE2527;--fast:#92400E;--crit:#B91C1C;color:var(--muted-foreground,#475569)}
[data-ag-prism-quota-badge="1"]:not([data-qp]){border-radius:99px;padding:1px 8px;font-weight:500;background:color-mix(in srgb,currentColor 11%,transparent)}
[data-ag-prism-quota-badge="1"]:not([data-qp])[data-sev="1"]{color:var(--fast)}
[data-ag-prism-quota-badge="1"]:not([data-qp])[data-sev="2"]{color:var(--crit)}
[data-ag-prism-qrow="1"]:hover{background:color-mix(in srgb,var(--foreground,currentColor) 5%,transparent)}
[data-ag-prism-qrow="1"]>span>.rounded-full{display:none!important}
[data-ag-prism-qrow="1"]>span>.text-muted-foreground{color:var(--foreground)!important;font-variant-numeric:tabular-nums}
[data-ag-prism-qrow="1"]>.col-span-2{grid-area:3/1!important;font-size:12px;line-height:16px;white-space:normal!important}
[data-ag-prism-quota-badge="1"][data-qp="line"]{display:contents}
[data-qp="line"]>span{grid-area:3/2;text-align:right}
[data-qp="line"]>.qp-track{grid-area:2/1/auto/-1;position:relative;height:6px;margin:5px 0;border-radius:99px;background:color-mix(in srgb,var(--foreground,currentColor) 13%,transparent)}
[data-qp="line"] .qp-track i{position:absolute;box-sizing:border-box;inset:0 auto 0 0;border-radius:99px}
[data-qp="line"] .qp-track .qs{z-index:1;background:var(--ok)}
[data-qp="line"][data-sev="1"] .qp-track .qs{background:var(--q1)}
[data-qp="line"][data-sev="2"] .qp-track .qs{background:var(--q2)}
[data-qp="line"] .qp-track .qe{left:auto;border:1px solid currentColor;background:var(--card,#141418)}
[data-qp="line"] .qp-track .qt{z-index:2;inset:-3px auto;width:2px;margin-left:-1px;background:var(--foreground,currentColor);box-shadow:0 0 0 1px var(--card,#141418)}
`;
 const parseResetMsFromText = text => {
  const raw = text.replace(/5\s*(?:h\b|hours?|小时|時間|Std\.?)(?=[^%]*\d+\s*%)/i, ' ');
  const days = raw.match(/(\d+(?:\.\d+)?)\s*(?:d(?:ays?)?|天|日|T(?:age?)?)/i);
  const hours = raw.match(/(\d+(?:\.\d+)?)\s*(?:h(?:ours?|rs?)?|小时|时|時間|時|Std)/i);
  const mins = raw.match(/(\d+(?:\.\d+)?)\s*(?:m(?:in(?:s|utes?)?)?|分钟|分)(?!s\b)/i);
  return ((+(days?.[1] || 0) * 24 + +(hours?.[1] || 0)) * 60 + +(mins?.[1] || 0)) * 60000;
 };
 // Host labels and countdowns can be in separate spans. Do not parse our own readouts.
 const hostText = el => {
  const nodes = Array.from(el.childNodes || []);
  if (!nodes.length) return String(el.textContent || '');
  return nodes.filter(n => !n.hasAttribute?.(badgeAttr)).map(n => n.textContent).join(' ');
 };
 const nativeSignatures = new WeakMap();
 function inject(doc, parent, line, vis, signature, write) {
  let child = Array.from(parent.children).find(n => n.hasAttribute(badgeAttr));
  const attr = line ? rowAttr : headerAttr;
  if (!write) {
   child?.remove();
   if (parent.hasAttribute(attr)) parent.removeAttribute(attr);
   return;
  }
  if (!child) {
   child = markNoTr(mk(doc, 'span'));
   child.setAttribute(badgeAttr, '1');
   if (line) child.setAttribute('data-qp', 'line');
  }
  if (parent.getAttribute(attr) !== '1') parent.setAttribute(attr, '1');
  const sig = JSON.stringify([vis.isDark, ...signature]);
  if (nativeSignatures.get(child) !== sig) {
   if (vis.isDark) child.removeAttribute('data-light');
   else child.setAttribute('data-light', '1');
   write(child);
   nativeSignatures.set(child, sig);
  }
  if (child.parentNode !== parent || child.nextSibling) parent.appendChild(child);
 }
 function syncNativeQuotaAlerts(pop, lang, doc, snap) {
  const panel = pop?.querySelector?.('[data-testid="model-quota-panel"]');
  if (!panel || !doc) return;
  const vis = readHostVisuals(doc), locale = resolveLang(lang, doc), t = COPY[LOCALES.indexOf(locale)], labels = getT(locale, doc);
  const kind = group => groupMeta(group, labels)[0];
  const pools = Object.entries(snap?.quotaIntelligence?.pools || {}).map(([id, pool]) => {
   const group = snap?.groups?.find(g => g.id === id) || poolGroup(id, pool);
   return [kind(group), pool.windows];
  });
  const now = Date.now(), list = panel.children[1] || panel;
  let any = false;
  for (const group of list.children) {
   const header = group.children[0];
   if (!header) continue;
   const single = header.tagName === 'SPAN' && group.children[1]?.tagName === 'SPAN';
   const rows = single ? [group] : Array.from(group.children).slice(1);
   const family = kind({ name: hostText(header) }), wins = [];
   for (const row of rows) {
    const text = single
     ? Array.from(row.children).filter(n => !n.hasAttribute(badgeAttr)).map(hostText).join(' ')
     : hostText(row);
    const match = text.match(/(\d+(?:[.,]\d+)?)\s*%/);
    if (!match) {
     tipData.delete(row);
     tips.get(doc)?.update(row);
     inject(doc, row, true);
     continue;
    }
    const remaining = Math.min(1, +match[1].replace(',', '.') / 100);
    const reset = parseResetMsFromText(text);
    const wk = /week|周|週|woche/i.test(text) || reset > 6 * 3600e3 ? 'weekly' : '5h';
    const pool = family !== 'other' && pools.find(([k, windows]) =>
     k === family && (Math.abs(windows?.[wk]?.officialRemaining * 100 - remaining * 100) <= 1.000001 ||
      (remaining === 0 && expired(windows?.[wk], now))));
    const cached = pool?.[1]?.[wk];
    const w = expired(cached, now)
     ? { ...uniformPace({ expired: true }, wk, now), expired: true }
     : pool ? { ...cached, officialRemaining: remaining }
     : { ...uniformPace({ remaining, resetAt: reset ? now + reset : null }, wk, now), resetApprox: true };
    wins.push([wk, w]);
    const d = details(t, wk, w), x = w.expectedRemaining;
    const label = [x != null && fill(t[16], { p: pct(x) }), d.cap && eq(d.cap)].filter(Boolean).join(' · ');
    inject(doc, row, true, vis, [wk, d.o, d.e, x, w.severity, d.summary, label], el => {
     el.setAttribute('data-sev', w.severity);
     el.setAttribute('aria-label', d.summary);
     el.setAttribute('role', 'img');
     el.textContent = '';
     paint(bar(doc, el, 'qp-track'), d, w);
     if (label) el.appendChild(mk(doc, 'span', '', label));
    });
    tipData.set(row, () => tipModel(t, wk, w, locale));
    tips.get(doc)?.update(row);
   }
   if (!wins.length) { inject(doc, header, false); continue; }
   any = true;
   const best = lead(wins);
   inject(doc, header, false, vis, [best[1].paceStatus, best[1].severity, badgeText(t, ...best)], el => chip(el, t, best));
  }
  if (any) bindNativeTips(panel, pop, doc);
  if (any && doc.head) {
   let sheet = doc.getElementById(styleId);
   if (!sheet) {
    sheet = mk(doc, 'style', '', CSS);
    sheet.id = styleId;
    doc.head.appendChild(sheet);
   } else setTx(sheet, CSS);
  }
 }
 function clearNativeQuotaAlerts(doc) {
  doc?.querySelectorAll?.('[data-testid="model-quota-panel"]')?.forEach(panel => bound.get(panel)?.());
  closeTip(doc, true);
  tips.get(doc)?.host.remove();
  tips.delete(doc);
  doc?.getElementById?.(styleId)?.remove();
  doc?.querySelectorAll?.(`[${badgeAttr}="1"]`)?.forEach(el => el.remove());
  for (const key of [headerAttr, rowAttr, 'data-ag-prism-qkey']) {
   doc?.querySelectorAll?.(`[${key}]`)?.forEach(el => el.removeAttribute(key));
  }
 }
 const api = { renderQuotaRows, syncNativeQuotaAlerts, clearNativeQuotaAlerts, uniformPace, badgeText, COPY, attachTip, closeTip };
 G.__agPrismQuotaPaceView = api;
 if (typeof window !== 'undefined') window.__agPrismQuotaPaceView = api;
 if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
