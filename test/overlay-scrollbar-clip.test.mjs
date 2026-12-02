import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function matchesSingle(el, sel) {
  let rest = sel.trim();
  if (!rest) return false;
  const tm = rest.match(/^[a-zA-Z0-9-]+/);
  if (tm) {
    if (el.tagName !== tm[0].toUpperCase()) return false;
    rest = rest.slice(tm[0].length);
  }
  for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!el.classList.contains(m[1])) return false;
  }
  for (const m of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
    if (!el.hasAttribute(m[1])) return false;
    if (m[2] !== undefined && el.getAttribute(m[1]) !== m[2]) return false;
  }
  return true;
}

const matchesSel = (el, selList) =>
  String(selList || '')
    .split(',')
    .some((s) => matchesSingle(el, s));

function walkTree(root, out = []) {
  for (const ch of root.children) {
    out.push(ch);
    walkTree(ch, out);
  }
  return out;
}

function makeFakeEl(tag, opts, onBodyAppend) {
  const { attrs = {}, classes = [], rect = { top: 0, left: 0, width: 0, height: 0 } } = opts || {};
  const attrMap = new Map(Object.entries(attrs));
  const clsSet = new Set(classes);
  let curRect = { ...rect };
  const el = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    isConnected: true,
    parentElement: null,
    children: [],
    style: { clipPath: '' },
    classList: {
      add: (c) => clsSet.add(c),
      remove: (c) => clsSet.delete(c),
      contains: (c) => clsSet.has(c),
    },
    getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
    hasAttribute: (k) => attrMap.has(k),
    setAttribute: (k, v) => attrMap.set(k, String(v)),
    removeAttribute: (k) => attrMap.delete(k),
    appendChild(ch) {
      ch.parentElement = el;
      ch.isConnected = true;
      el.children.push(ch);
      onBodyAppend(el, ch);
      return ch;
    },
    removeChild(ch) {
      const idx = el.children.indexOf(ch);
      if (idx >= 0) el.children.splice(idx, 1);
      ch.parentElement = null;
      ch.isConnected = false;
      return ch;
    },
    closest(sel) {
      for (let cur = el; cur; cur = cur.parentElement) if (matchesSel(cur, sel)) return cur;
      return null;
    },
    contains(target) {
      for (let cur = target; cur; cur = cur.parentElement) if (cur === el) return true;
      return false;
    },
    getBoundingClientRect() {
      return {
        top: curRect.top,
        left: curRect.left,
        width: curRect.width,
        height: curRect.height,
        right: curRect.left + curRect.width,
        bottom: curRect.top + curRect.height,
      };
    },
    setRect(next) { curRect = { ...curRect, ...next }; },
  };
  return el;
}

function createClipTestEnv() {
  const winListeners = new Map();
  const rafQueue = [];
  let rafId = 1;
  let now = 1000;
  let bodyMoCb = null;
  let bodyMoDisconnected = false;
  let hitStackFn = () => [];

  const onBodyAppend = (parent, ch) => {
    if (parent === doc.body && bodyMoCb && !bodyMoDisconnected) {
      bodyMoCb([{ type: 'childList', addedNodes: [ch] }]);
    }
  };
  const makeEl = (tag, opts) => makeFakeEl(tag, opts, onBodyAppend);

  const doc = {
    body: null,
    querySelectorAll: (sel) => walkTree(doc.body).filter((n) => matchesSel(n, sel)),
    elementsFromPoint: (x, y) => hitStackFn(x, y),
  };
  doc.body = makeEl('body', { rect: { top: 0, left: 0, width: 1400, height: 910 } });

  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; }
    observe(target) {
      if (target === doc.body) { bodyMoCb = this.cb; bodyMoDisconnected = false; }
    }
    disconnect() { bodyMoDisconnected = true; }
  }

  const win = {
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame(cb) {
      const id = rafId++;
      rafQueue.push({ id, cb });
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((r) => r.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => winListeners.get(type)?.delete(fn),
    dispatch: (type, ev) => { for (const fn of [...(winListeners.get(type) || [])]) fn(ev); },
  };

  return {
    doc,
    win,
    makeEl,
    flushRaf: () => { for (const item of rafQueue.splice(0, rafQueue.length)) item.cb(); },
    setHitStack: (fn) => { hitStackFn = fn; },
    advanceTime: (ms) => { now += ms; },
    nowFn: () => now,
    notifyStyle: (el) => { if (bodyMoCb && !bodyMoDisconnected) bodyMoCb([{ type: 'attributes', target: el }]); },
    isMoDisconnected: () => bodyMoDisconnected,
    listenerCount: (type) => winListeners.get(type)?.size || 0,
  };
}

test('clips floating overlay scrollbar overflowing autoscroll-viewport into composer box and clears when back inside', () => {
  const clipMod = require(path.join(ROOT, 'src', 'runtime', 'overlay-scrollbar-clip.js'));
  const env = createClipTestEnv();

  const vp = env.makeEl('div', {
    attrs: { 'data-testid': 'autoscroll-viewport' },
    rect: { top: 70, left: 260, width: 1140, height: 726 },
  });
  const stepList = env.makeEl('div', {
    classes: ['overflow-y-auto', 'bleed-contain'],
    rect: { top: 380, left: 450, width: 730, height: 500 },
  });
  vp.appendChild(stepList);
  env.doc.body.appendChild(vp);

  const mascotStage = env.makeEl('div', { classes: ['ag-cs-crab', 'ag-cs-dual-stage'] });
  const mascotActor = env.makeEl('div', { classes: ['ag-v2-mascot-actor'] });
  mascotStage.appendChild(mascotActor);
  env.doc.body.appendChild(mascotStage);
  env.setHitStack(() => [mascotActor, stepList, vp]);

  const guard = clipMod.createOverlayScrollbarClipGuard({ doc: env.doc, win: env.win, nowFn: env.nowFn });

  const bar = env.makeEl('div', {
    attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' },
    classes: ['group', 'fixed', 'z-50'],
    rect: { top: 380, left: 1171, width: 9, height: 500 },
  });
  env.doc.body.appendChild(bar);
  assert.equal(bar.style.clipPath, 'inset(0px 0px 84px 0px)');
  assert.equal(bar.getAttribute('data-ag-sb-clip'), '1');

  bar.setRect({ top: 40, height: 500 });
  env.win.dispatch('scroll', { target: vp });
  env.flushRaf();
  assert.equal(bar.style.clipPath, 'inset(30px 0px 0px 0px)');

  bar.setRect({ top: 150, height: 500 });
  env.win.dispatch('scroll', { target: vp });
  env.flushRaf();
  assert.equal(bar.style.clipPath, '');
  assert.equal(bar.hasAttribute('data-ag-sb-clip'), false);

  bar.setRect({ top: 820, height: 500 });
  env.win.dispatch('scroll', { target: vp });
  env.flushRaf();
  assert.equal(bar.style.clipPath, 'inset(100% 0 0 0)');

  const lateBar = env.makeEl('div', {
    attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' },
    classes: ['group', 'fixed', 'z-50'],
    rect: { top: 0, left: 0, width: 9, height: 28 },
  });
  env.doc.body.appendChild(lateBar);
  assert.equal(lateBar.style.clipPath, '');
  lateBar.style.top = '395px';
  lateBar.style.left = '1167px';
  lateBar.style.height = '496px';
  lateBar.setRect({ top: 395, left: 1167, width: 9, height: 496 });
  env.notifyStyle(lateBar);
  assert.equal(lateBar.style.clipPath, 'inset(0px 0px 95px 0px)');

  guard.destroy();
  assert.equal(bar.style.clipPath, '');
  assert.equal(bar.hasAttribute('data-ag-sb-clip'), false);
  assert.equal(env.isMoDisconnected(), true);
  assert.equal(env.listenerCount('scroll'), 0);
  assert.equal(env.listenerCount('resize'), 0);
});

test('never clips sidebar, composer input, or modal/popover floating overlay scrollbars', () => {
  const clipMod = require(path.join(ROOT, 'src', 'runtime', 'overlay-scrollbar-clip.js'));
  const env = createClipTestEnv();

  const vp = env.makeEl('div', {
    attrs: { 'data-testid': 'autoscroll-viewport' },
    rect: { top: 70, left: 260, width: 1140, height: 726 },
  });
  const dialog = env.makeEl('div', {
    attrs: { role: 'dialog' },
    rect: { top: 120, left: 400, width: 600, height: 740 },
  });
  const composer = env.makeEl('div', {
    attrs: { 'data-testid': 'agent-input-box' },
    rect: { top: 796, left: 445, width: 768, height: 98 },
  });
  env.doc.body.appendChild(vp);
  env.doc.body.appendChild(dialog);
  env.doc.body.appendChild(composer);

  const guard = clipMod.createOverlayScrollbarClipGuard({ doc: env.doc, win: env.win, nowFn: env.nowFn });

  const sidebarBar = env.makeEl('div', {
    attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' },
    classes: ['fixed'],
    rect: { top: 200, left: 242, width: 9, height: 650 },
  });
  env.doc.body.appendChild(sidebarBar);
  assert.equal(sidebarBar.style.clipPath, '');

  env.setHitStack(() => [composer]);
  const composerBar = env.makeEl('div', {
    attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' },
    classes: ['fixed'],
    rect: { top: 804, left: 1198, width: 9, height: 50 },
  });
  env.doc.body.appendChild(composerBar);
  assert.equal(composerBar.style.clipPath, '');

  env.setHitStack(() => [dialog, vp]);
  const dialogBar = env.makeEl('div', {
    attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' },
    classes: ['fixed'],
    rect: { top: 160, left: 990, width: 9, height: 690 },
  });
  env.doc.body.appendChild(dialogBar);
  assert.equal(dialogBar.style.clipPath, '');

  guard.destroy();
});

test('Channel 15 registry, compiled bundle, and teardown wire overlay-scrollbar-clip cleanly', () => {
  const registry = require(path.join(ROOT, 'src', 'channels', 'registry.cjs'));
  const cdp = require(path.join(ROOT, 'cdp.js'));
  const teardown = require(path.join(ROOT, 'src', 'channels', 'channel-teardowns.cjs'));

  const ch15 = registry.CHANNEL_STATIC_SPECS.find((c) => c.id === 'workbenchEnhancer');
  assert.deepEqual([...ch15.files], ['src/runtime/overlay-scrollbar-clip.js', 'host-workbench-enhancer.js']);

  const expr = cdp.buildWorkbenchEnhancerChannelExpression({ workbenchEnhancer: 'on' });
  assert.ok(expr.includes('__agPrismScrollbarClip'), 'Ch15 compiled expression must prepend overlay-scrollbar-clip.js');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-sb-clip'), 'REMOVE_EXPRESSION must clean up data-ag-sb-clip');
  assert.ok(cdp.REMOVE_EXPRESSION.includes('__agPrismScrollbarClip'), 'REMOVE_EXPRESSION must delete __agPrismScrollbarClip');
  assert.ok(teardown.WORKBENCH_ENHANCER_REMOVE_EXPRESSION.includes('data-ag-sb-clip'), 'Ch15 teardown must clean up data-ag-sb-clip');
});
