// Floating Overlay Scrollbar Viewport Clip Guard (0 deps)
((G) => {
  const M = Math, A = 'data-ag-sb-clip', OV = 'overlay-scrollbar', T = (x) => `[data-testid="${x}"]`;
  const V = T('autoscroll-viewport'), SK = `${T(OV)},.ag-cs-crab,.ag-cs-prism-rim-cv`;
  const POP = '[role="dialog"],.agy-overlay,[data-ag-cs-overview-shell="1"],.ag-cs-nav-outline-popover,' +
    'overview-panel|side-question-panel|model-selector-panel|agent-input-box|running-items-panel|bottom-terminal-panel'.split('|').map(T).join(',');
  const ga = (e, k) => e?.getAttribute?.(k) ?? null, rc = (e) => e?.getBoundingClientRect?.();
  const cl = (e, s) => { try { return e?.closest?.(s) || null; } catch { return null; } };
  const qa = (r, s) => { try { return r?.querySelectorAll ? Array.from(r.querySelectorAll(s)) : []; } catch { return []; } };
  const isFixedBar = (e) => e?.nodeType === 1 && ga(e, 'data-testid') === OV && !!e.classList?.contains?.('fixed');
  const box = (r) => !!(r && r.width > 0 && r.height > 0), live = (e) => e?.isConnected !== false;
  const near = (a, b) => M.abs(a - b) <= 18, mid = (a, b, c, d) => (M.max(a, b) + M.min(c, d)) / 2;
  const gKey = (e) => { const s = e?.style; return s ? `${s.top}|${s.left}|${s.height}|${s.width}` : ''; };

  const overlaps = (r, vr, hz) => {
    if (!box(vr) || r.top >= vr.bottom || r.bottom <= vr.top) return false;
    const cx = r.left + r.width / 2;
    return hz ? r.right > vr.left && r.left < vr.right : cx >= vr.left && cx <= vr.right;
  };
  const hitVp = (doc, bar, r, vp, vr, hz) => {
    if (typeof doc?.elementsFromPoint !== 'function') return true;
    const px = hz ? mid(r.left, vr.left, r.right, vr.right) : M.max(vr.left + 2, r.left - 6);
    const py = hz ? M.max(vr.top + 2, r.top - 6) : mid(r.top, vr.top, r.bottom, vr.bottom);
    for (const h of doc.elementsFromPoint(px, py) || []) {
      if (h?.nodeType !== 1 || h === bar || cl(h, SK)) continue;
      return !cl(h, POP) && (vp === h || Boolean(vp.contains?.(h)));
    }
    return false;
  };
  const recentVp = (last, now, r, hz) => {
    if (!last || now() - last.ts >= 350 || !live(last.el) || !live(last.vp)) return null;
    const e = rc(last.el);
    return e && (hz ? near(r.bottom, e.bottom) && near(r.left, e.left) : near(r.right, e.right) && near(r.top, e.top)) ? last.vp : null;
  };
  const calcClip = (r, vr) => {
    const t = M.max(0, M.ceil(vr.top - r.top)), b = M.max(0, M.ceil(r.bottom - vr.bottom));
    const l = M.max(0, M.ceil(vr.left - r.left)), ri = M.max(0, M.ceil(r.right - vr.right));
    if (!(t || b || l || ri)) return '';
    return t + b >= r.height || l + ri >= r.width ? 'inset(100% 0 0 0)' : `inset(${t}px ${ri}px ${b}px ${l}px)`;
  };

  function createOverlayScrollbarClipGuard(o = {}) {
    const doc = o.doc || G.document || null, win = o.win || G;
    const now = o.nowFn || Date.now, mut = o.mut || ((f) => f()), dead = o.isDead || (() => false), fib = o.fib;
    let off = false, raf = 0, mo = null, last = null, ovT = 0;
    const own = new WeakMap(), gMap = new WeakMap(), ovH = new WeakMap(), st = { clippedScrollbars: 0, overviewDesyncHealCount: 0 };
    const isDead = () => off || dead();
    const barsOf = () => Array.from(doc?.body?.children || []).filter(isFixedBar);
    const clr = (b) => { if (b?.hasAttribute?.(A)) mut(() => { if (b.style) b.style.clipPath = ''; b.removeAttribute?.(A); }); };
    const watch = (b) => {
      if (!mo || gMap.has(b)) return;
      gMap.set(b, gKey(b));
      try { mo.observe(b, { attributes: true, attributeFilter: ['style'] }); } catch {}
    };

    const findVp = (bar, r, vps) => {
      const c = own.get(bar);
      if (c !== undefined && (!c || live(c))) return c;
      const hz = ga(bar, 'data-orientation') === 'horizontal';
      let vp = recentVp(last, now, r, hz);
      if (!vp) {
        for (const v of vps) {
          const vr = rc(v);
          if (overlaps(r, vr, hz) && hitVp(doc, bar, r, v, vr, hz)) { vp = v; break; }
        }
      }
      if (vp || r.top > 0 || r.left > 0) own.set(bar, vp);
      return vp;
    };

    const clipBar = (bar, vps) => {
      watch(bar);
      gMap.set(bar, gKey(bar));
      const r = rc(bar);
      if (!box(r)) return 0;
      const vr = rc(vps.length ? findVp(bar, r, vps) : null), val = box(vr) ? calcClip(r, vr) : '';
      if (!val) { clr(bar); return 0; }
      if (bar.style?.clipPath === val) return 0;
      mut(() => { if (bar.style) bar.style.clipPath = val; bar.setAttribute?.(A, '1'); });
      st.clippedScrollbars++;
      return 1;
    };

    const sync = (ovOnly) => {
      if (isDead() || !doc) return 0;
      syncOv();
      if (ovOnly) return 0;
      const bars = barsOf();
      if (!bars.length) return 0;
      const vps = qa(doc, V);
      let n = 0;
      for (const bar of bars) n += clipBar(bar, vps);
      return n;
    };
    const scheduleSync = () => {
      if (isDead() || raf) return;
      if (win?.requestAnimationFrame) raf = win.requestAnimationFrame(() => { raf = 0; sync(); });
      else sync();
    };
    const onSc = (ev) => {
      if (isDead()) return;
      const t = ev?.target, vp = t?.nodeType === 1 ? cl(t, V) : null;
      if (vp && vp !== t) last = { el: t, vp, ts: now() };
      if (barsOf().length) scheduleSync();
    };
    const onRz = () => { if (!isDead() && barsOf().length) scheduleSync(); };
    const onMo = (ms) => {
      if (isDead()) return;
      let hit = false;
      for (const m of ms) {
        if (m.type === 'attributes') {
          const b = m.target, k = gKey(b);
          if (isFixedBar(b) && gMap.get(b) !== k) { gMap.set(b, k); hit = true; }
        } else for (const n of m.addedNodes || []) if (isFixedBar(n)) { watch(n); hit = true; }
      }
      if (hit) { sync(); scheduleSync(); }
    };

    const ev = (a, b) => { try { win?.[`${a}EventListener`]?.('scroll', onSc, b); win?.[`${a}EventListener`]?.('resize', onRz, a === 'add' ? { passive: true } : undefined); } catch {} };
    ev('add', { capture: true, passive: true });
    if (doc?.body && win?.MutationObserver) {
      try { mo = new win.MutationObserver(onMo); mo.observe(doc.body, { childList: true }); barsOf().forEach(watch); } catch {}
    }

    const OVH = T('overview-panel-host'), OVM = `${T('overview-panel')},[data-testid^="overview-panel-host-"]`, F = (v) => typeof v === 'function', Mv = (x) => x?.memoizedState;
    const cOv = () => { if (ovT) { clearTimeout(ovT); ovT = 0; } };
    const isOvD = (h) => {
      if (!h || !live(h) || h.querySelector?.(OVM)) return false;
      const s = h.style;
      const reserve = (prefix) => {
        const k = `--overview-panel-${prefix}reserve`;
        return parseFloat(s?.getPropertyValue?.(k) ?? s?.[k]) > 0;
      };
      if (reserve('') || reserve('gutter-') || h.querySelector?.('[data-overview-gutter-reserve="true"]')) return true;
      const value = fib?.(h)?.child?.memoizedProps?.value;
      return value?.reservePx > 0 || value?.gutterReservePx > 0;
    };
    const healOv = (h) => {
      if (!isOvD(h)) return;
      const t = now(), r = ovH.get(h), n = r && t - r[0] < 1500 ? r[1] : 0;
      if (n >= 2) return;
      try {
        for (let d = 0, f = fib?.(h); d < 4 && f; d++, f = f.return) if (F(f.type)) for (let a = f.memoizedState; a; a = a.next) {
          const b = a.next, c = b?.next, e = c?.next, g = e?.next, dp = Mv(g?.next)?.deps, da = a.queue?.dispatch, db = b?.queue?.dispatch;
          if (Mv(a) === false && F(da) && Mv(b) === 'ending' && F(db) && typeof Mv(c) === 'string' && Mv(c).includes(':') && Mv(e)?.current === 'ending' && Mv(g)?.current === false && dp?.length === 2 && dp[0] === true) {
            ovH.set(h, [t, n + 1]); da(true); db('open'); st.overviewDesyncHealCount++; return;
          }
        }
      } catch {}
    };
    const syncOv = () => {
      if (isDead() || !doc) return;
      if (!qa(doc, OVH).some(isOvD)) return cOv();
      if (!ovT) ovT = setTimeout(() => { ovT = 0; if (!isDead() && doc) qa(doc, OVH).forEach(healOv); }, 120);
    };
    const destroy = () => {
      if (off) return;
      off = true;
      cOv();
      if (raf) { try { win?.cancelAnimationFrame?.(raf); } catch {} raf = 0; }
      try { mo?.disconnect?.(); } catch {}
      mo = null; last = null;
      ev('remove', true);
      qa(doc, `[${A}]`).forEach(clr);
    };
    return { sync, scheduleSync, getStats: () => ({ ...st }), destroy };
  }

  const api = { ATTR_CLIP: A, POPUP_BAR_SEL: POP, isFixedBar, createOverlayScrollbarClipGuard };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  G.__agPrismScrollbarClip = api;
})(globalThis);
