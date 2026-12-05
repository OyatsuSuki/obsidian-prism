// Antigravity Markdown single-tilde strikethrough guard (live fallback for already-loaded pages)
((G) => {
  'use strict';
  const SI = 'ag-prism-st-css', AT = 'data-ag-st', CS = 'del[data-ag-st]{text-decoration:none!important;&::before,&::after{content:"~"}}';
  let un;
  const isSl = (r, p) => {
    const s = p?.start?.offset, e = p?.end?.offset;
    return typeof r == 'string' && e > s + 1 && r[s] == '~' && r[s + 1] != '~' && r[e - 1] == '~' && r[e - 2] != '~';
  };
  const isEl = (el) => {
    let f = el?.[Object.keys(el).find((x) => x.startsWith('__reactFiber$'))], lh = el, hn, bk, rw;
    for (let i = 28, mp; f && i--; f = f.return) {
      if (f.stateNode?.nodeType == 1) lh = f.stateNode;
      if ((mp = f.memoizedProps)) {
        if (!hn && mp.node?.type == 'element') { hn = mp.node; bk = lh; }
        if (typeof mp.children == 'string' && mp.remarkPlugins) { rw = mp.children; break; }
      }
    }
    if (rw == null || !hn) return !1;
    if (hn.tagName == 'del') return isSl(rw, hn.position);
    const hd = [], w = (n) => { if (n?.tagName == 'del') hd.push(n); for (const c of n?.children || []) w(c); };
    w(hn);
    const ix = bk?.querySelectorAll ? [...bk.querySelectorAll('del')].indexOf(el) : -1;
    return ix >= 0 && isSl(rw, hd[ix]?.position);
  };
  const sc = (rt) => {
    let c = 0;
    for (const el of rt?.tagName == 'DEL' ? [rt] : rt?.querySelectorAll?.('del') || []) {
      try {
        const h = isEl(el);
        if (h != el.hasAttribute(AT)) h ? el.setAttribute(AT, '1') : el.removeAttribute(AT);
        if (h) c++;
      } catch {}
    }
    return c;
  };
  const st = (d, o) => {
    d ||= document;
    const pre = G.__agStGfm == 2;
    if (!d || (pre && !o?.force)) return { active: !1, pre };
    const h = !d.getElementById?.(SI) && (d.head || d.documentElement);
    if (h) h.appendChild(Object.assign(d.createElement('style'), { id: SI, textContent: CS }));
    const fixed = sc(d);
    if (!un) {
      un = G.__agDomBus?.subscribe?.('ag-st', (ms) => {
        for (const m of ms || []) if (m?.type == 'childList') {
          if (m.target?.tagName == 'DEL') sc(m.target);
          for (const n of m.addedNodes || []) if (n?.nodeType == 1) sc(n);
        }
      }, { childList: !0, subtree: !0, priority: 'high', doc: d });
    }
    return { active: !0, fixed };
  };
  const ds = (d) => {
    try {
      if (un) { un(); un = null; }
      d ||= document;
      d?.getElementById?.(SI)?.remove?.();
      for (const el of d?.querySelectorAll?.('del[data-ag-st]') || []) el.removeAttribute(AT);
    } catch {}
  };
  const a = { STYLE_ID: SI, ATTR: AT, isSingleTildeSlice: isSl, isSingleTildeDel: isEl, scanRoot: sc, start: st, destroy: ds };
  G.__agPrismStGuard = a;
  if (typeof module == 'object') module.exports = a;
})(globalThis);
