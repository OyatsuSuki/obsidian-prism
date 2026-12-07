// 输入框防自动抢焦点守卫（W11-U2）：仅放行显式点击/触摸与带修饰键快捷键，阻断程序化 .focus() / focusin 抢焦与发后回焦
(function (root, factory) {
  const api = factory(root);
  if (root) root.__agPrismStrictInputFocus = api;
  if (typeof window < 'u' && window && window !== root) window.__agPrismStrictInputFocus = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis < 'u' ? globalThis : typeof window < 'u' ? window : this, function (G) {
  'use strict';

  const mkSet = (s) => new Set(s.split(','));
  const C_TIDS = mkSet('agent-input-box,composer-editor,composer-editor-input,subagent-tab-composer,composer-input,chat-input-box');
  const C_CLS = 'surface-composer-card,agy-composer,surface-composer'.split(',');
  const PANE_TIDS = mkSet('conversation-view,subagent-tab-content,side-question-panel,aux-pane-split');
  const EX_TIDS = mkSet('ag-prism-dock-host,conversation-list-sidebar,prism-prompt-enhancer-panel');
  const EX_IDS = mkSet('ag-cs-settings-sec,ag-prism-periodic-picker-root');
  const SEND_TIDS = mkSet('input-send-button,send-button');
  const FOOT_TIDS = mkSet('composer-footer,agent-input-footer,input-box-bottom-toolbar');
  const NON_TXT = mkSet('button,submit,reset,checkbox,radio,file,hidden,image,range,color');
  const INT_ROLES = mkSet('button,menuitem,switch,slider,combobox,listbox,option');
  const SC_KEYS = mkSet('l,k,i,/'), SC_CODES = mkSet('KeyL,KeyK,KeyI,Slash');
  const CAP = Object.freeze({ capture: true, passive: true }), ACTIVE = new WeakMap(), PATCHES = new WeakMap();

  const isFn = (v) => typeof v === 'function', B = Boolean;
  const tagOf = (e) => String(e?.tagName || '').toUpperCase();
  const attr = (e, k) => (isFn(e?.getAttribute) ? e.getAttribute(k) : null);
  const tidOf = (e) => String(attr(e, 'data-testid') || ''), idOf = (e) => String(e?.id || attr(e, 'id') || '');
  const par = (e) => (e && (e.parentElement || e.parentNode)) || null;
  const norm = (n) => (n && n.nodeType === 3 ? par(n) : n || null);
  const isEl = (n) => B(n && (n.nodeType === 1 || (n.nodeType === undefined && typeof n.tagName === 'string')));
  const live = (e) => B(e && e.isConnected !== false);
  const hasC = (e, c) => (isFn(e?.classList?.contains) ? e.classList.contains(c) : typeof e?.className === 'string' && e.className.split(/\s+/).includes(c));
  const hasNode = (r, t) => {
    if (!r || !t) return false;
    if (r === t) return true;
    if (isFn(r.contains)) try { return B(r.contains(t)); } catch {}
    for (let c = t, i = 0; c && i < 32; i++, c = par(c)) if (c === r) return true;
    return false;
  };
  const walk = (t, d, fn) => {
    for (let c = norm(t), i = 0; c && i < d; i++) {
      const r = fn(c);
      if (r !== undefined) return r;
      const g = tagOf(c);
      if (g === 'BODY' || g === 'HTML') break;
      c = par(c);
    }
  };
  const isEx = (e) => { const t = tidOf(e); return EX_TIDS.has(t) || t.startsWith('prism-prompt-enhancer-') || EX_IDS.has(idOf(e)) || attr(e, 'data-ag-prism-pe-owned') === '1' || attr(e, 'role') === 'dialog' || hasC(e, 'ag-prism-omni-pane') || hasC(e, 'ag-prism-sidebar-popover'); };
  const hasEx = (e) => B(walk(e, 24, (c) => (isEx(c) ? true : undefined)));
  const isEd = (n) => {
    if (!isEl(n)) return false;
    const g = tagOf(n), dis = n.disabled || attr(n, 'disabled') !== null;
    if (g === 'TEXTAREA') return !dis;
    if (g === 'INPUT') return !dis && !NON_TXT.has(String(n.type || attr(n, 'type') || 'text').trim().toLowerCase());
    if (n.isContentEditable === true) return true;
    const ce = attr(n, 'contenteditable');
    if (ce !== null) { const l = String(ce).trim().toLowerCase(); if (l === '' || l === 'true' || l === 'plaintext-only') return true; }
    return attr(n, 'role') === 'textbox' && attr(n, 'aria-disabled') !== 'true';
  };
  const isBox = (n) => isEl(n) && (C_TIDS.has(tidOf(n)) || idOf(n) === 'antigravity.agentSidePanelInputBox' || C_CLS.some((c) => hasC(n, c)));
  function findComposerContainer(el) {
    let f = null;
    for (let c = norm(el), i = 0; c && i < 24; i++) {
      if (isEx(c)) return null;
      if (isBox(c)) f = c;
      const t = tidOf(c), g = tagOf(c);
      if (g === 'BODY' || g === 'HTML' || PANE_TIDS.has(t) || attr(c, 'data-tiling-pane') !== null) break;
      c = par(c);
    }
    return f;
  }
  function isComposerInputElement(el) {
    const n = norm(el);
    return isEl(n) && !hasEx(n) && isEd(n) && (B(findComposerContainer(n)) || hasC(n, 'ProseMirror') || attr(n, 'data-lexical-editor') === 'true');
  }
  function isComposerSendButton(t, box) {
    return B(walk(t, 16, (c) => {
      if (SEND_TIDS.has(tidOf(c))) return true;
      if (tagOf(c) === 'BUTTON') {
        const ty = String(c.type || attr(c, 'type') || '').toLowerCase(), ar = String(attr(c, 'aria-label') || '');
        if (ty === 'submit' || (/\bsend\b/i.test(ar) && !/\b(?:cancel|stop)\b/i.test(ar))) return true;
      }
      if (c === box) return false;
    }));
  }
  function isExplicitFocusShortcut(ev) {
    if (!ev || typeof ev !== 'object' || !(ev.ctrlKey || ev.metaKey) || ev.altKey) return false;
    return SC_KEYS.has(typeof ev.key === 'string' ? ev.key.toLowerCase() : '') || SC_CODES.has(String(ev.code || ''));
  }
  const isEnh = (t) => B(walk(t, 10, (c) => { const d = tidOf(c); if (/^prism-prompt-enhancer-(?:btn|restore|replace)$/.test(d) || attr(c, 'data-ag-prism-compact-btn') === '1') return true; }));
  const isSlash = (t) => B(walk(t, 12, (c) => { const d = tidOf(c), id = idOf(c), r = attr(c, 'role'); if (d.includes('slash') || d.includes('typeahead') || (r === 'option' && (id.startsWith('typeahead-item-') || attr(par(c), 'role') === 'listbox'))) return true; }));
  const slashOpen = (doc, ae) => B((ae && (attr(ae, 'aria-activedescendant') || attr(ae, 'aria-expanded') === 'true')) || (() => { try { const m = doc?.querySelector?.('[data-testid="slash-command-menu"],[id^="typeahead-item-"][role="option"]'); return B(m && m.hidden !== true); } catch { return false; } })());

  function mountStrictInputFocus(opts = {}) {
    const ow = opts.win || opts.window, doc = opts.doc || opts.document || ow?.document || (typeof document < 'u' ? document : null);
    const win = ow || doc?.defaultView || (typeof window < 'u' ? window : G || null);
    if (!doc) return null;
    const prev = ACTIVE.get(doc);
    if (prev && !prev.isDestroyed()) prev.destroy();

    const nowFn = isFn(opts.now) ? opts.now : () => (isFn(win?.Date?.now) ? win.Date.now() : Date.now());
    const num = (v, d) => (Number.isFinite(v) && v > 0 ? v : d);
    const authMs = num(opts.authWindowMs, 1000), scMs = num(opts.shortcutWindowMs, 500), sendMs = num(opts.postSendWindowMs, 1200);

    let on = false, dead = false, bound = false, lsCnt = 0;
    let authEnd = 0, authBox = null, sendBlk = 0, rev = false, ime = false, blk = 0;
    let tabP = false, tabEnd = 0, retEl = null, retEnd = 0;
    const initAe = norm(doc.activeElement);
    let authEl = isComposerInputElement(initAe) ? initAe : null;
    const seenK = new WeakSet(), restors = [];

    const clrT = () => { tabP = false; tabEnd = 0; };
    const reset = (clr) => { authEnd = sendBlk = retEnd = 0; authBox = retEl = authEl = null; rev = ime = false; clrT(); if (clr) blk = 0; };
    const grant = (box, ms, t) => { authEnd = t + ms; authBox = box || null; sendBlk = 0; rev = false; clrT(); };
    const revoke = (post, t) => { authEnd = retEnd = 0; authBox = authEl = retEl = null; clrT(); rev = true; if (post) { sendBlk = t + sendMs; ime = false; } };
    const allowOnce = (el, ms = 120) => {
      if (!on || dead) return false;
      const t = norm(el);
      if (!live(t) || !isComposerInputElement(t)) return false;
      retEl = t; retEnd = nowFn() + num(ms, 120); sendBlk = 0; rev = false; return true;
    };
    const canFocus = (el, t, fi) => {
      const n = norm(el);
      if (!n) return false;
      if (retEl && n === retEl && live(n) && t <= retEnd) { retEl = null; retEnd = 0; return true; }
      if (t < sendBlk) return false;
      if (t <= authEnd) return !authBox || hasNode(authBox, n);
      if (rev) return false;
      if (fi) return live(authEl) && n === authEl;
      const ae = norm(doc.activeElement);
      if (!ae || !isComposerInputElement(ae)) { authEl = null; return false; }
      if (ae === n || (live(authEl) && n === authEl)) return true;
      const ab = findComposerContainer(ae);
      return Boolean(ab && hasNode(ab, n));
    };
    const classify = (raw) => {
      const t = norm(raw), R = (k, b = null) => ({ k, b });
      if (!t) return R('out');
      if (isEnh(t)) return R('enh');
      if (isSlash(t)) return R('sl');
      const b = findComposerContainer(t);
      if (!b) {
        const ie = !hasEx(t) && walk(t, 12, (c) => (isEd(c) && (hasC(c, 'ProseMirror') || attr(c, 'data-lexical-editor') === 'true') ? c : undefined));
        return ie ? R('in', ie) : R('out');
      }
      if (isComposerSendButton(t, b)) return R('send', b);
      const r = walk(t, 16, (c) => {
        if (isEd(c)) return 'in';
        const g = tagOf(c), rl = String(attr(c, 'role') || '').toLowerCase();
        if (/^(?:BUTTON|A|SELECT|LABEL)$/.test(g) || (g === 'INPUT' && !isEd(c)) || INT_ROLES.has(rl) || hasC(c, 'agy-composer-footer') || FOOT_TIDS.has(tidOf(c))) return 'aux';
        if (c === b) return 'in';
      });
      return R(r || 'in', b);
    };
    const onPtr = (ev) => {
      if (!on || dead || !ev) return;
      const t = nowFn(), c = classify((isFn(ev.composedPath) ? ev.composedPath()[0] : null) || ev.target);
      if (c.k === 'in') return grant(c.b, authMs, t);
      if (c.k === 'sl' || c.k === 'enh') {
        const ae = norm(doc.activeElement), ref = c.k === 'enh' ? (authEl || ae) : ae;
        if (!rev && t >= sendBlk && isComposerInputElement(ref)) grant(findComposerContainer(ref) || ref, authMs, t);
        return;
      }
      ime = false; revoke(c.k === 'send', t);
    };
    const onKey = (ev) => {
      if (!on || dead || !ev) return;
      if (typeof ev === 'object') { if (seenK.has(ev)) return; seenK.add(ev); }
      const t = nowFn(), ae = norm(doc.activeElement), inC = isComposerInputElement(ae), noM = !ev.ctrlKey && !ev.metaKey && !ev.altKey;
      if (ev.key === 'Tab' && noM) { tabP = true; tabEnd = t + 200; return; }
      if (inC || ev.isComposing || ime) { if (inC && ev.key === 'Enter' && !ev.shiftKey && noM && !ev.isComposing && !ime && ev.keyCode !== 229 && !slashOpen(doc, ae)) revoke(true, t); return; }
      if (isExplicitFocusShortcut(ev)) return grant(null, scMs, t);
      if (noM) revoke(false, t);
    };
    const onCS = (ev) => { if (on && !dead && (isComposerInputElement(ev?.target) || isComposerInputElement(doc.activeElement))) ime = true; };
    const onCE = () => { ime = false; };
    const onFI = (ev) => {
      if (!on || dead) return;
      const n = norm(ev?.target), t = nowFn();
      if (!isComposerInputElement(n)) { ime = false; revoke(false, t); return; }
      if (tabP && t <= tabEnd) { clrT(); sendBlk = 0; rev = false; authEl = n; return; }
      clrT();
      if (canFocus(n, t, true)) { authEl = n; rev = false; return; }
      blk += 1; try { n?.blur?.(); } catch {}
      if (norm(doc.activeElement) === n) try { doc.body?.focus?.(); } catch {}
    };
    const onFO = (ev) => { if (on && !dead) { const n = norm(ev?.target), nx = norm(ev?.relatedTarget); if (n === authEl && nowFn() > authEnd && !isComposerInputElement(nx) && !isSlash(nx) && !isEnh(nx)) authEl = null; } };
    const D_LS = [['pointerdown', onPtr], ['touchstart', onPtr], ['focusin', onFI], ['focusout', onFO], ['compositionstart', onCS], ['compositionend', onCE], ['compositioncancel', onCE], ['keydown', onKey]];
    const W_LS = [['mousedown', onPtr], ['keydown', onKey]];
    const patch = () => {
      if (restors.length) return;
      const seen = new Set(), hop = Object.prototype.hasOwnProperty, gopd = Object.getOwnPropertyDescriptor, K = 'focus';
      for (const k of ['HTMLElement', 'HTMLTextAreaElement', 'HTMLInputElement']) {
        const p = win?.[k]?.prototype;
        if (!p || seen.has(p) || !isFn(p[K])) continue;
        seen.add(p); PATCHES.get(p)?.restore?.();
        const own = hop.call(p, K);
        if (!own && k !== 'HTMLElement') continue;
        const od = own ? gopd(p, K) : null, ofn = p[K];
        const wf = function () {
          if (on && !dead && isComposerInputElement(this)) { if (!canFocus(this, nowFn(), false)) { blk += 1; return undefined; } authEl = norm(this); }
          return ofn.apply(this, arguments);
        };
        const restore = () => { const cur = PATCHES.get(p); if (!cur || cur.wf !== wf) return; const cd = hop.call(p, K) ? gopd(p, K) : null; if (cd && cd.value === wf) { try { own && od ? Object.defineProperty(p, K, od) : delete p[K]; } catch { p[K] = ofn; } } PATCHES.delete(p); };
        PATCHES.set(p, { ofn, wf, restore }); p[K] = wf; restors.push(restore);
      }
    };
    const unpatch = () => { while (restors.length) try { restors.pop()(); } catch {} };
    const bind = (v) => { if (v === bound) return; const m = v ? 'addEventListener' : 'removeEventListener', run = (o, ls) => { if (isFn(o?.[m])) for (const [e, f] of ls) try { o[m](e, f, CAP); lsCnt += v ? 1 : -1; } catch {} }; run(doc, D_LS); if (win && win !== doc) run(win, W_LS); lsCnt = Math.max(0, lsCnt); bound = v; };
    const setEnabled = (nx) => { if (dead) return false; const v = nx !== false && nx !== 'off'; if (v === on) return on; on = v; if (on) { reset(false); const ae = norm(doc.activeElement); if (isComposerInputElement(ae)) authEl = ae; patch(); bind(true); } else { bind(false); unpatch(); reset(true); } return on; };
    const guard = { isEnabled: () => on, isDestroyed: () => dead, setEnabled, allowReturnFocus: allowOnce, destroy: () => { if (!dead) { setEnabled(false); dead = true; if (ACTIVE.get(doc) === guard) ACTIVE.delete(doc); } }, getStats: () => ({ enabled: on, destroyed: dead, blockedCount: blk, activeListeners: lsCnt, patchedPrototypes: restors.length, authActive: B(on && (authEnd > nowFn() || (authEl && !rev))), postSendBlocking: B(on && sendBlk > nowFn()) }) };
    ACTIVE.set(doc, guard);
    if (opts.enabled !== false && opts.enabled !== 'off') setEnabled(true);
    return guard;
  }

  const getD = (d, x) => d || x || (typeof document < 'u' ? document : null);
  const allowReturnFocus = (d, el, ms) => B(ACTIVE.get(getD(d, el?.ownerDocument))?.allowReturnFocus?.(el, ms));
  const dispose = (d, w) => { ACTIVE.get(getD(d, w?.document))?.destroy?.(); };

  return { findComposerContainer, isComposerInputElement, isComposerSendButton, isExplicitFocusShortcut, allowReturnFocus, mountStrictInputFocus, dispose };
});
