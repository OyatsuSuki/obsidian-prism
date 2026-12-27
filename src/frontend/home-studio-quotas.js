(function (G) {
  'use strict';
  if (!G) return;
  const CSS = `
.ag-cs-quota-card{gap:12px}
.ag-cs-quota-pace{white-space:nowrap}
.ag-cs-quota-win-val span,.ag-cs-quota-note{font-size:10px;font-weight:400;color:var(--muted-foreground)}
.ag-cs-quota-bar{height:6px;overflow:visible}
.ag-cs-qbar-solid{background:light-dark(#338A60,#66B992)!important}
.ag-cs-quota-win[data-warn="1"] .ag-cs-qbar-solid{background:light-dark(#B36A10,#EDA93F)!important}
.ag-cs-quota-win[data-warn="2"] .ag-cs-qbar-solid{background:light-dark(#AE2527,#E5605B)!important}
html[data-ag-cs-theme="light"] div>.ag-cs-quota-pace[data-pace="tight"]{color:#92400E!important}
html[data-ag-cs-theme="light"] div>.ag-cs-quota-pace[data-pace="low"]{color:#B91C1C!important}
.ag-cs-qbar-mark{position:absolute;box-sizing:border-box;border-radius:99px;inset:-3px auto;width:2px;margin-left:-1px;background:var(--foreground);box-shadow:0 0 0 2px var(--card,#141418)}
.ag-cs-quota-note{line-height:13px;height:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
`;
  const QC = 'ag-cs-quota-';
  const COPY = `待命|充裕|匀速|偏快|过快|余量低|已用完|周|匀速应余 {p}|竖线：匀速应余
Standby|Ample|On pace|Fast|Too fast|Low|Used up|Wk|Even pace: {p} left|Line: even pace
待機|余裕|適正|速め|速すぎ|残りわずか|使い切り|週|均等ペース目安 {p}|縦線：均等目安
Bereit|Reserve|Im Takt|Schnell|Zu schnell|Knapp|Aufgebraucht|Wo.|Soll: {p}|Linie: Soll`.split('\n').map((s) => s.split('|'));
  const fill = (s, v) => s.replace(/{(\w)}/g, (_, k) => v[k]);
  const pct = v => v == null ? '—' : Math.round(v * 100) + '%';

  const badgeText = (t, wk, w) => {
    const label = t['idle slow on_pace fast critical'.split(' ').indexOf(w.paceStatus)], over = w.severity < 2 || w.paceDelta <= -.2;
    if (w.officialRemaining < .005) return t[6];
    return w.severity ? `${wk === '5h' ? wk : t[7]} ${over ? `${label} −${pct(-w.paceDelta)}` : t[5]}` : label;
  };

  const render = ({ mk, ap, lang, u, groups }) => {
    const t = u.pick4(COPY, lang);
    const el = tag => (c, v, a) => mk(tag, QC + c, v, a), div = el('div'), span = el('span');
    const mark = (cls, css) => {
      const e = mk('i', cls);
      e.style.cssText = css;
      return e;
    };
    const now = Date.now();
    const renderWindow = ([wk, w]) => {
      const x = w.expectedRemaining, o = w.officialRemaining;
      const pace = x == null ? t[0] : fill(t[8], { p: pct(x) });
      const val = span('win-val', pct(o));
      if (w.resetAtMs > now) ap(val, mk('span', '', ' · ' + u.shortEta(w.resetAtMs - now, lang)));
      const bar = ap(div('bar', { role: 'img', 'aria-label': `${val.textContent}. ${pace}` }),
        mark('ag-cs-qbar-solid', `width:${o * 100}%`),
        x != null && mark('ag-cs-qbar-mark', `left:${x * 100}%`));
      return ap(div('win', { 'data-window': wk, ...(w.severity && { 'data-warn': w.severity }) }),
        ap(div('win-row'), span('win-lbl', wk === '5h' ? wk : t[7]), val),
        bar, div('note', pace));
    };

    const grid = div('grid'), rank = ([, w]) => w.severity * 9 - w.paceDelta;
    for (const g of groups) {
      const wins = u.quotaWindows(g).map(([wk, b]) => [wk, u.uniformPace(b, wk, now)]);
      if (!wins.length) continue;
      const lead = wins.reduce((a, b) => rank(b) > rank(a) ? b : a);
      const header = ap(div('card-head'), span('name', u.quotaGroupLabel(g, lang)),
        span('pace', badgeText(t, ...lead), { 'data-pace': ['idle', 'tight', 'low'][lead[1].severity] }));
      ap(grid, ap(div('card'), header, ...wins.map(renderWindow)));
    }
    return [grid, mk('div', 'ag-cs-home-local-note', t[9])];
  };

  G.__agPrismHomeQuotas = { render, CSS };
  if (typeof module === 'object' && module.exports) module.exports = { render, CSS, COPY, badgeText };
})(typeof globalThis < 'u' ? globalThis : window);
