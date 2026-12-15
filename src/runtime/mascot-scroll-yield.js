// PR #297 Mascot Scroll-to-Bottom Yield Controller (Ch15 workbenchEnhancer companion)
(function (root) {
 'use strict';
 const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
 if (!G) return;
 const STYLE_ID = 'ag-prism-sb-yield-css', ATTR = 'data-ag-mascot-sb-yield';
 const PANE = '[data-testid="conversation-view"],[data-tiling-pane],[data-side-panel-body]';
 const CSS = '.ag-cs-crab[data-ag-mascot-sb-yield="1"]{z-index:8!important;pointer-events:none!important;opacity:.34!important;transition:opacity .12s ease}.ag-cs-crab[data-ag-mascot-sb-yield="1"] :is(.ag-v2-mascot-actor,.ag-v2-mini-pile,.ag-v2-mini-crab-canvas,canvas){pointer-events:none!important;cursor:default!important}';
 const ACTIVE = new WeakMap(), isFin = (v) => typeof v === 'number' && Number.isFinite(v);
 const TOP_SB_RE = /(?:scroll\s*to\s*top|back\s*to\s*top|\u9876\u90e8|\u9802\u90e8|\u5148\u982d|oben)/i;
 function isScrollTopBtn(el) {
  if (!el) return false;
  const cls = typeof el.className === 'string' ? el.className : String(el.getAttribute?.('class') || '');
  if (el.classList?.contains?.('bottom-4') || /\bbottom-\d+\b/.test(cls)) return false;
  if (el.classList?.contains?.('top-4') || /\btop-\d+\b/.test(cls)) return true;
  const meta = `${el.getAttribute?.('aria-label') || ''} ${el.getAttribute?.('title') || ''} ${el.getAttribute?.('data-testid') || ''}`;
  if (TOP_SB_RE.test(meta) || (el.style?.top && !el.style?.bottom)) return true;
  const pd = el.querySelector?.('path')?.getAttribute?.('d') || '';
  return Boolean(pd && pd.includes('L480-780') && !pd.includes('L480-180'));
 }

 function isPtOverScrollBottom(win, doc, h, x, y) {
  if (!h || !isFin(x) || !isFin(y)) return false;
  if (h.getAttribute?.(ATTR) !== '1' && typeof h.getBoundingClientRect === 'function') {
   try { const r = h.getBoundingClientRect(); if (r && r.width > 0 && r.height > 0 && (x < r.left - 24 || x > r.right + 24 || y < r.top - 48 || y > r.bottom + 24)) return false; } catch {}
  }
  const btns = (h.closest?.(PANE) || doc)?.querySelectorAll?.('.agy-scroll-bottom');
  if (!btns?.length) return false;
  for (const b of btns) {
   if (!b || b.hidden || b.getAttribute?.('aria-hidden') === 'true' || isScrollTopBtn(b)) continue;
   try {
    const cs = win?.getComputedStyle?.(b);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none' || (isFin(parseFloat(cs.opacity)) && parseFloat(cs.opacity) <= 0.05))) continue;
    const r = b.getBoundingClientRect?.();
    if (r && r.width > 1 && r.height > 1 && x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) return true;
   } catch {}
  }
  return false;
 }

 function mountMascotScrollYield(opts = {}) {
  const doc = opts.doc || opts.win?.document || (typeof document !== 'undefined' ? document : null);
  const win = opts.win || doc?.defaultView || (typeof window !== 'undefined' ? window : G || null);
  if (!doc) return null;
  const prev = ACTIVE.get(doc);
  if (prev && !prev.isDestroyed()) prev.destroy();
  if (!doc.getElementById?.(STYLE_ID) && typeof doc.createElement === 'function') {
   const st = doc.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; (doc.head || doc.documentElement)?.appendChild?.(st);
  }
  let dead = false;
  const clr = () => { try { doc.querySelectorAll?.(`.ag-cs-crab[${ATTR}="1"]`)?.forEach?.((e) => e.removeAttribute(ATTR)); } catch {} };
  const onP = (ev) => {
   if (dead || !isFin(ev?.clientX) || !isFin(ev?.clientY)) return;
   for (const h of doc.querySelectorAll?.('.ag-cs-crab') || []) {
    if (isPtOverScrollBottom(win, doc, h, ev.clientX, ev.clientY)) { if (h.getAttribute?.(ATTR) !== '1') h.setAttribute?.(ATTR, '1'); }
    else if (h.hasAttribute?.(ATTR)) h.removeAttribute?.(ATTR);
   }
  };
  const onV = () => { if (!dead && doc.hidden) clr(); }, o = { passive: true };
  const dLs = [['pointermove', onP, o], ['pointerdown', onP, o], ['pointerleave', clr, o], ['visibilitychange', onV, o]];
  for (const [e, fn, op] of dLs) try { doc.addEventListener?.(e, fn, op); } catch {}
  try { win?.addEventListener?.('blur', clr, o); } catch {}
  const inst = {
   isDestroyed: () => dead,
   destroy() {
    if (dead) return; dead = true;
    for (const [e, fn, op] of dLs) try { doc.removeEventListener?.(e, fn, op); } catch {}
    try { win?.removeEventListener?.('blur', clr, o); } catch {}
    clr(); try { doc.getElementById?.(STYLE_ID)?.remove?.(); } catch {}
    if (ACTIVE.get(doc) === inst) ACTIVE.delete(doc);
   },
  };
  ACTIVE.set(doc, inst);
  return inst;
 }

 const dispose = (d, w) => { const doc = d || w?.document || (typeof document !== 'undefined' ? document : null); doc && ACTIVE.get(doc)?.destroy?.(); };
 const api = { STYLE_ID, ATTR, isPtOverScrollBottom, mountMascotScrollYield, dispose };
 G.__agPrismMascotSbYield = api;
 if (typeof window !== 'undefined' && window && window !== G) window.__agPrismMascotSbYield = api;
 if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
