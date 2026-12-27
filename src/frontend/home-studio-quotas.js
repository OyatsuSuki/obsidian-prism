(function (G) {
  'use strict';
  if (!G) return;
  const CSS = `
.ag-cs-quota-card{gap:12px}
.ag-cs-quota-pace{white-space:nowrap}
.ag-cs-quota-win-val span,.ag-cs-quota-note,.ag-cs-quota-cap{font-size:10px;font-weight:400;color:var(--muted-foreground)}
.ag-cs-quota-bar{height:6px;overflow:visible}
.ag-cs-qbar-solid{background:light-dark(#338A60,#66B992)!important}
.ag-cs-quota-win[data-warn="1"] .ag-cs-qbar-solid{background:light-dark(#B36A10,#EDA93F)!important}
.ag-cs-quota-win[data-warn="2"] .ag-cs-qbar-solid{background:light-dark(#AE2527,#E5605B)!important}
html[data-ag-cs-theme="light"] div>.ag-cs-quota-pace[data-pace="tight"]{color:#92400E!important}
html[data-ag-cs-theme="light"] div>.ag-cs-quota-pace[data-pace="low"]{color:#B91C1C!important}
.ag-cs-quota-est,.ag-cs-qbar-mark{position:absolute;inset:0 auto;box-sizing:border-box;border-radius:99px;background:var(--card,#141418)}
.ag-cs-quota-est{border:1px solid var(--muted-foreground)}
.ag-cs-qbar-mark{inset:-3px auto;width:2px;margin-left:-1px;background:var(--foreground);box-shadow:0 0 0 2px var(--card,#141418)}
.ag-cs-quota-note,.ag-cs-quota-hist i::before{line-height:13px;height:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ag-cs-quota-cap{display:grid;grid-template-columns:auto auto auto minmax(0,1fr);align-items:end;gap:2px 6px;position:relative}
.ag-cs-quota-cap b{font:600 12px/1.2 var(--ag-cs-mono-stack);color:var(--foreground)}
.ag-cs-quota-cap .ag-cs-quota-note{grid-column:1/-1}
.ag-cs-quota-hist{grid-column:4;justify-self:end;max-width:100%;display:flex;height:24px;background:linear-gradient(90deg,currentColor 65%,#0000 0) 0 var(--qp-m)/5px 1px repeat-x}
.ag-cs-quota-hist i{box-sizing:border-box;width:6px;border-right:2px solid #0000;background:linear-gradient(currentColor,currentColor) bottom/100% var(--qp-h) no-repeat padding-box;opacity:.7;outline:0}
.ag-cs-quota-hist i[data-c="low"]{background-image:linear-gradient(currentColor 2px,color-mix(in srgb,currentColor 25%,#0000) 0)}
.ag-cs-quota-hist i:last-child{color:var(--foreground)}
.ag-cs-quota-hist i:is(:hover,:focus,:last-child){opacity:1}
.ag-cs-quota-hist i:hover::before,.ag-cs-quota-hist:not(:hover) i:focus::before{content:attr(aria-label);position:absolute;inset:auto 0 0;font-style:normal;color:var(--foreground)}
.ag-cs-quota-hist:is(:hover,:focus-within)~.ag-cs-quota-note{visibility:hidden}
`;
  const QC = 'ag-cs-quota-';
  const COPY = `待命|充裕|匀速|偏快|过快|余量低|已用完|周|匀速应余 {p}|按作息应余 {p} · 按时间 {q}|容量推算中|近 {n} 个窗口中位 {c}|用到 {p}|等效 {r} · 已记录 {e} · 本机占比 {p}|竖线：匀速应余 · 空心：未计入用量
Standby|Ample|On pace|Fast|Too fast|Low|Used up|Wk|Even pace: {p} left|Your schedule: {p} · clock: {q}|Estimating capacity|Median of last {n}: {c}|{p} used|Weighted {r} · logged {e} · this device {p}|Line: pace · Outline: unreported use
待機|余裕|適正|速め|速すぎ|残りわずか|使い切り|週|均等ペース目安 {p}|生活リズム {p} · 時間 {q}|容量を推定中|直近{n}回の中央値 {c}|{p} 使用|換算 {r} · 記録済み {e} · この端末 {p}|縦線：目安 · 白抜き：未反映
Bereit|Reserve|Im Takt|Schnell|Zu schnell|Knapp|Aufgebraucht|Wo.|Soll: {p}|Rhythmus: {p} · Uhr: {q}|Kapazität wird geschätzt|Median ({n}): {c}|{p} genutzt|Gewichtet {r} · erfasst {e} · dieses Gerät {p}|Linie: Soll · Umriss: ausstehend`.split('\n').map((s) => s.split('|'));
  const fill = (s, v) => s.replace(/{(\w)}/g, (_, k) => v[k]);
  const pct = v => v == null ? '—' : Math.round(v * 100) + '%';

  const badgeText = (t, wk, w) => {
    const label = t['idle slow on_pace fast critical'.split(' ').indexOf(w.paceStatus)], over = w.severity < 2 || w.paceDelta <= -.2;
    if (w.officialRemaining < .005) return t[6];
    return w.severity ? `${wk === '5h' ? wk : t[7]} ${over ? `${label} −${pct(-w.paceDelta)}` : t[5]}` : label;
  };

  const render = ({ mk, ap, lang, u, groups, intel }) => {
    const t = u.pick4(COPY, lang);
    const el = tag => (c, v, a) => mk(tag, QC + c, v, a), div = el('div'), span = el('span');
    const eq = n => n > 0 ? '≈' + u.formatCompactTokens(n) : '—';
    const dots = c => '●'.repeat(['low', 'medium', 'high'].indexOf(c) + 1).padEnd(3, '○');
    const mark = (cls, css, attrs) => { const e = mk('i', cls, attrs); e.style.cssText = css; return e; };

    const trend = (w, median, cap, raw) => {
      const values = [...w.history.map(r => raw ? r.capacityRaw : r.capacityEq), cap];
      const top = Math.max(...values), box = div('hist');
      box.style.cssText = '--qp-m:' + (1 - median / top) * 100 + '%';
      const bars = [...w.history, w].map((r, i) => {
        const at = r.windowEndMs, when = at ? new Date(at).toLocaleString(lang, { month: 'numeric', day: 'numeric', hour: 'numeric' }) + ' · ' : '';
        return mark('', `--qp-h:${values[i] / top * 100}%`, { role: 'img', tabindex: at ? -1 : 0, 'data-c': r.confidence,
          'aria-label': `${when}${eq(values[i])}${at ? ' · ' + fill(t[12], { p: pct(r.maxUsedFraction) }) : ''} · ${dots(r.confidence)}` });
      });
      box.onkeydown = (ev) => bars[bars.indexOf(ev.target) + ({ ArrowLeft: -1, ArrowRight: 1 })[ev.key]]?.focus();
      return ap(box, ...bars);
    };

    const renderCapacity = w => {
      const n = w.history?.length;
      const raw = (!n || w.baselineCapacityRaw && w.history.every(r => r.capacityRaw)) && w.currentEstimatedCapacityRaw;
      const cap = raw || w.currentEstimatedCapacityEq, median = raw ? w.baselineCapacityRaw : w.baselineCapacityEq;
      if (!cap) return div('note', t[10]);
      const d = n && (cap - median) / median;
      const detail = fill(t[13], { r: eq(w.currentEstimatedCapacityEq), e: eq(w.observedRawTokens || w.observedEqTokens), p: pct(w.localCoverageRatio) });
      return ap(div('cap', { title: detail }), mk('b', '', eq(cap)), mk('span', '', dots(w.confidence)),
        n && mk('span', '', (d < 0 ? '−' : '+') + pct(Math.abs(d))),
        n && trend(w, median, cap, raw),
        div('note', n ? fill(t[11], { n, c: eq(median) }) : detail));
    };

    const now = Date.now();
    const renderWindow = ([wk, w]) => {
      const x = w.expectedRemaining, o = w.officialRemaining, e = w.isInterpolated ? w.effectiveRemaining : o;
      const pace = x == null ? t[0] : fill(t[w.usesScheduleWeighting ? 9 : 8], { p: pct(x), q: pct(w.linearExpectedRemaining) });
      const val = ap(span('win-val', pct(o)), mk('span', '', (e < o ? ` ≈${pct(e)}` : '') + (w.resetAtMs ? ' · ' + u.shortEta(w.resetAtMs - now, lang) : '')));
      const bar = ap(div('bar', { role: 'img', 'aria-label': `${val.textContent}. ${pace}` }),
        e < o && mark(QC + 'est', `right:${100 - o * 100}%;width:${o * 100}%`),
        mark('ag-cs-qbar-solid', `width:${e * 100}%`),
        x != null && mark('ag-cs-qbar-mark', `left:${x * 100}%`));
      return ap(div('win', { 'data-window': wk, ...(w.severity && { 'data-warn': w.severity }) }),
        ap(div('win-row'), span('win-lbl', wk === '5h' ? wk : t[7]), val),
        bar, div('note', pace), renderCapacity(w));
    };

    const grid = div('grid'), rank = ([, w]) => w.severity * 9 - w.paceDelta;
    for (const g of groups) {
      const wins = u.quotaWindows(g).map(([wk, b]) => [wk, u.uniformPace(b, wk, now, intel?.pools?.[g.id]?.windows?.[wk])]);
      if (!wins.length) continue;
      const lead = wins.reduce((a, b) => rank(b) > rank(a) ? b : a);
      const header = ap(div('card-head'), span('name', u.quotaGroupLabel(g, lang)),
        span('pace', badgeText(t, ...lead), { 'data-pace': ['idle', 'tight', 'low'][lead[1].severity] }));
      ap(grid, ap(div('card'), header, ...wins.map(renderWindow)));
    }
    return [grid, mk('div', 'ag-cs-home-local-note', t[14])];
  };

  G.__agPrismHomeQuotas = { render, CSS };
  if (typeof module === 'object' && module.exports) module.exports = { render, CSS, COPY, badgeText };
})(typeof globalThis < 'u' ? globalThis : window);
