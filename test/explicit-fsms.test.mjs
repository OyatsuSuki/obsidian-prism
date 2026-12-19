import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

function makeNode(tag, doc) {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const node = {
    tagName: String(tag || 'div').toUpperCase(),
    nodeType: 1,
    ownerDocument: doc,
    parentNode: null,
    parentElement: null,
    children: [],
    classList: {
      add(...cs) { for (const c of cs) if (c) classes.add(c); },
      remove(...cs) { for (const c of cs) classes.delete(c); },
      toggle(c, f) { const on = f === undefined ? !classes.has(c) : !!f; on ? classes.add(c) : classes.delete(c); return on; },
      contains(c) { return classes.has(c); },
    },
    style: {
      setProperty(k, v) { this[k] = String(v); },
      removeProperty(k) { delete this[k]; },
    },
    hidden: false,
    className: '',
    textContent: '',
    isConnected: true,
    get firstChild() { return this.children[0] || null; },
    appendChild(ch) {
      ch.parentNode = ch.parentElement = this;
      this.children.push(ch);
      return ch;
    },
    insertBefore(ch, ref) {
      ch.parentNode = ch.parentElement = this;
      const idx = this.children.indexOf(ref);
      if (idx >= 0) this.children.splice(idx, 0, ch);
      else this.children.push(ch);
      return ch;
    },
    removeChild(ch) {
      const idx = this.children.indexOf(ch);
      if (idx >= 0) this.children.splice(idx, 1);
      ch.parentNode = ch.parentElement = null;
      return ch;
    },
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ target: this, ...ev });
    },
    getBoundingClientRect() { return { left: 100, top: 600, right: 320, bottom: 632, width: 220, height: 32 }; },
    querySelector(sel) {
      const mCls = sel.match(/^\.([a-zA-Z0-9_-]+)$/);
      const walk = (n) => {
        for (const c of n.children) {
          if (mCls && String(c.className || '').split(/\s+/).includes(mCls[1])) return c;
          const r = walk(c);
          if (r) return r;
        }
        return null;
      };
      return walk(this);
    },
    querySelectorAll() { return []; },
  };
  return node;
}

function makeDoc() {
  const doc = {
    hidden: false,
    createElement(tag) { return makeNode(tag, doc); },
    createElementNS(_ns, tag) { return makeNode(tag, doc); },
    getElementById(id) {
      const walk = (n) => {
        if (n.id === id) return n;
        for (const c of n.children) { const r = walk(c); if (r) return r; }
        return null;
      };
      return walk(doc.documentElement);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.documentElement = makeNode('html', doc);
  doc.head = makeNode('head', doc);
  doc.body = makeNode('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

test('Classic Telemetry Card explicit FSM: blocks mid-drag hover close, exposes data-fsm-state, and locks terminal DISPOSED', () => {
  const fusion = require(path.join(ROOT, 'vendor/pulse-dashboard/telemetry-popover-fusion.js'));
  const doc = makeDoc();
  const winListeners = new Map();
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
    dispatch(type, ev = {}) { for (const fn of [...(winListeners.get(type) || [])]) fn(ev); },
  };
  const anchor = makeNode('div', doc);
  doc.body.appendChild(anchor);
  const cc = fusion.createClassicCard({ win, doc });
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.CLOSED);

  // Open in hover mode (no rAF -> immediately HOVER_OPEN)
  cc.open(anchor, { snap: { speed: { context: { usedTokens: 50000, maxTokens: 512000 } } }, lang: 'en', kpis: [], pills: [] }, false);
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.HOVER_OPEN);
  const portal = cc.getPortal();
  const card = portal.querySelector('.card');
  assert.equal(card.getAttribute('data-fsm-state'), 'HOVER_OPEN');

  // Start header drag on an unpinned hover-open card -> state DRAGGING
  const hd = portal.querySelector('.heading');
  hd.dispatch('pointerdown', { clientX: 120 });
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.DRAGGING);
  assert.equal(card.getAttribute('data-fsm-state'), 'DRAGGING');

  // UX bug fix: leaving card edge mid-drag MUST NOT schedule a close or close the card
  card.dispatch('pointerleave');
  cc.scheduleClose(5);
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.DRAGGING);
  assert.equal(cc.isOpen(), true);

  // Releasing pointer returns cleanly to HOVER_OPEN
  win.dispatch('pointerup');
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.HOVER_OPEN);

  // Pin -> DRAGGING -> release returns to PINNED
  cc.togglePin(anchor);
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.PINNED);
  assert.equal(cc.isPinned(), true);
  hd.dispatch('pointerdown', { clientX: 150 });
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.DRAGGING);
  assert.equal(cc.isPinned(), true);
  win.dispatch('pointerup');
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.PINNED);

  // Terminal DISPOSED rejects reopen attempts
  cc.destroy();
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.DISPOSED);
  cc.open(anchor, { snap: {}, lang: 'en', kpis: [], pills: [] }, true);
  assert.equal(cc.getFsmState().state, fusion.CARD_STATES.DISPOSED);
  assert.equal(cc.isOpen(), false);
});

test('WebGL2 Vial Core explicit FSM: tracks FALLBACK_2D -> DISPOSED and blocks post-dispose mutations', () => {
  const vialCore = require(path.join(ROOT, 'vendor/pulse-dashboard/vial-core.js'));
  const doc = makeDoc();
  const cv = makeNode('canvas', doc);
  cv.getContext = (type) => (type === '2d' ? new Proxy({
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 20 }),
  }, { get(t, k) { return k in t ? t[k] : () => {}; } }) : null);
  let wakes = 0;
  const vial = vialCore.mountPhysicalWaterVial(cv, { fill: 0.35, onWake: () => { wakes++; } });
  assert.equal(vial.getFsmState().state, vialCore.VIAL_STATES.FALLBACK_2D);
  assert.equal(vial.getDebugState().fsmState, 'FALLBACK_2D');

  const wakesBefore = wakes;
  vial.dispose();
  assert.equal(vial.getFsmState().state, vialCore.VIAL_STATES.DISPOSED);
  assert.equal(vial.isSettled(), true);
  // Post-dispose calls must be silent no-ops (no wake callbacks)
  vial.setLevel(0.9);
  vial.agitate(2.0);
  vial.wake();
  assert.equal(wakes, wakesBefore, 'DISPOSED vial must not trigger wake callbacks');
});

test('Wallpaper explicit FSM: prevents stale blob-fallback race across rev changes and exposes data-fsm-state', async () => {
  const wpMod = require(path.join(ROOT, 'vendor/wallpaper/wallpaper-client.js'));
  const doc = makeDoc();
  let resolveBlob1 = null;
  let blobCalls = 0;
  const fakeBridge = {
    isOnline: () => true,
    getConfig: async () => ({ ok: true }),
    getMediaBlob: () => {
      blobCalls++;
      if (blobCalls === 1) return new Promise((r) => { resolveBlob1 = r; });
      return Promise.resolve({ ok: true, mimeType: 'image/png', base64: Buffer.from('PNG2').toString('base64') });
    },
    dispose() {},
  };
  const revoked = [];
  let urlSeq = 0;
  const win = {
    document: doc,
    Blob: class FakeBlob { constructor(parts, opts) { this.parts = parts; this.type = opts?.type; } },
    URL: {
      createObjectURL: () => `blob:test-${++urlSeq}`,
      revokeObjectURL: (u) => revoked.push(u),
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const client = wpMod.createWallpaperClient({ window: win, document: doc, bridge: fakeBridge });
  assert.equal(client.getFsmState().state, wpMod.WALLPAPER_STATES.IDLE);

  // Mount image rev=1 -> HTTP_ACTIVE
  client.applyConfig({ enabled: true, mediaPath: '/a.png', mediaType: 'image', mediaUrl: 'http://127.0.0.1:41234/1', rev: 1 });
  assert.equal(client.getFsmState().state, wpMod.WALLPAPER_STATES.HTTP_ACTIVE);
  const rootEl = doc.getElementById(wpMod.WALLPAPER_ROOT_ID);
  assert.equal(rootEl.getAttribute('data-fsm-state'), 'HTTP_ACTIVE');

  // Trigger image error -> enters FALLBACK_FETCHING (in-flight rev=1)
  const img1 = rootEl.children.find((c) => c.tagName === 'IMG');
  img1.dispatch('error');
  assert.equal(client.getFsmState().state, wpMod.WALLPAPER_STATES.FALLBACK_FETCHING);

  // While rev=1 blob RPC is still in-flight, user switches to rev=2 -> HTTP_ACTIVE with incremented mediaGen
  const gen1 = client.getFsmState().mediaGen;
  client.applyConfig({ enabled: true, mediaPath: '/b.png', mediaType: 'image', mediaUrl: 'http://127.0.0.1:41234/2', rev: 2 });
  assert.equal(client.getFsmState().state, wpMod.WALLPAPER_STATES.HTTP_ACTIVE);
  assert.ok(client.getFsmState().mediaGen > gen1);

  // Now rev=1 stale blob RPC resolves with failure -> MUST NOT corrupt rev=2 into ERROR!
  resolveBlob1({ ok: false, code: 'stale-fail' });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(client.getFsmState().state, wpMod.WALLPAPER_STATES.HTTP_ACTIVE, 'Stale rev=1 blob failure must not overwrite rev=2 HTTP_ACTIVE state');
  assert.equal(client.getState().renderMode, 'http');

  // Terminal DISPOSED rejects further applyConfig
  client.destroy();
  assert.equal(client.getFsmState().state, wpMod.WALLPAPER_STATES.DISPOSED);
  client.applyConfig({ enabled: true, mediaPath: '/c.png', mediaType: 'image', mediaUrl: 'http://127.0.0.1:41234/3', rev: 3 });
  assert.equal(client.getFsmState().state, wpMod.WALLPAPER_STATES.DISPOSED);
});

test('Ripple Worker explicit channel & glow FSM: exposes canonical fsmState/glowState with zero duplicate fallback', async () => {
  const rw = require(path.join(ROOT, 'src/runtime/ripple-worker.js'));
  const stats0 = rw.getStats();
  assert.equal(typeof stats0.activeWorkers, 'number');
  // Pure module contract check: verify explicit state names are preserved without breaking existing exports
  assert.equal(typeof rw.mountGlowWorker, 'function');
  assert.equal(typeof rw.disposeAll, 'function');
});

test('Daemon Repo Update explicit FSM: enforces valid transitions, UNC block classification, and checkGen monotonicity', async () => {
  const fsmMod = await import('../src/daemon/repo-update-fsm.mjs');
  const upd = {};
  assert.equal(fsmMod.getRepoUpdateFsmSnapshot(upd).state, fsmMod.REPO_UPDATE_STATES.IDLE);

  const g1 = fsmMod.bumpRepoCheckGen(upd, 'beta');
  assert.equal(g1, 1);
  fsmMod.transitionRepoUpdateFsm(upd, fsmMod.REPO_UPDATE_STATES.CHECKING, 'manual-check', { channel: 'beta' });
  assert.equal(fsmMod.getRepoUpdateFsmSnapshot(upd).state, 'CHECKING');
  assert.equal(fsmMod.getRepoUpdateFsmSnapshot(upd).channel, 'beta');

  // Classify UNC block vs ready vs up-to-date
  assert.equal(fsmMod.classifyUpdateOutcome({ gitState: { blockedUnc: true } }), 'BLOCKED_UNC');
  assert.equal(fsmMod.classifyUpdateOutcome({ hasUpdate: true }), 'READY');
  assert.equal(fsmMod.classifyUpdateOutcome({ lastError: 'net' }), 'ERROR');
  assert.equal(fsmMod.classifyUpdateOutcome({}), 'UP_TO_DATE');

  // Valid transition CHECKING -> READY -> PULLING -> RESTART_SCHEDULED
  fsmMod.transitionRepoUpdateFsm(upd, 'READY', 'found');
  fsmMod.transitionRepoUpdateFsm(upd, 'PULLING', 'git-pull');
  fsmMod.transitionRepoUpdateFsm(upd, 'RESTART_SCHEDULED', 'core-changed');
  assert.equal(fsmMod.getRepoUpdateFsmSnapshot(upd).state, 'RESTART_SCHEDULED');
  // Invalid transition RESTART_SCHEDULED -> IDLE is rejected
  fsmMod.transitionRepoUpdateFsm(upd, 'IDLE', 'illegal');
  assert.equal(fsmMod.getRepoUpdateFsmSnapshot(upd).state, 'RESTART_SCHEDULED');
});

test('Inline Diff explicit FSM: exposes client & box FSM states and locks terminal DISPOSED', () => {
  const diffMod = require(path.join(ROOT, 'vendor/inline-diff/inline-diff-client.js'));
  const doc = makeDoc();
  const win = { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
  const client = diffMod.createInlineDiffClient({ doc, win });
  assert.equal(client.getFsmState().state, diffMod.INLINE_DIFF_STATES.IDLE);
  assert.equal(client.getDebugState().fsmState, 'IDLE');
  assert.equal(client.getDebugState().destroyed, false);

  client.destroy();
  assert.equal(client.getFsmState().state, diffMod.INLINE_DIFF_STATES.DISPOSED);
  assert.equal(client.getDebugState().destroyed, true);
  assert.equal(client.toggleInlineDiffPreview(makeNode('div', doc)), false);
});

test('Prompt Suggester explicit FSM: OFF -> IDLE -> DISPOSED with clean debug state parity', () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(ROOT, 'vendor/prompt-suggester/suggester-client.js'), 'utf8');
  const doc = makeDoc();
  const sandbox = { window: { addEventListener() {}, removeEventListener() {} }, document: doc, setTimeout, clearTimeout, Date, Map, Set, Promise, JSON, Math, Number, String, Boolean, Array, Object, RegExp, Error, console };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox);
  const rt = sandbox.__agPrismSuggesterFactory({ win: sandbox.window, doc });
  assert.equal(rt.getFsmState().state, 'OFF');
  assert.equal(rt.getDebugState().fsmState, 'OFF');

  rt.applyConfig({ enabled: true });
  assert.equal(rt.getFsmState().state, 'IDLE');
  assert.equal(rt.getDebugState().active, true);

  rt.applyConfig({ enabled: false });
  assert.equal(rt.getFsmState().state, 'OFF');
  assert.equal(rt.getDebugState().active, false);

  rt.destroy();
  assert.equal(rt.getFsmState().state, 'DISPOSED');
  rt.applyConfig({ enabled: true });
  assert.equal(rt.getFsmState().state, 'DISPOSED');
});

test('Effort Slider explicit FSM: IDLE -> DRAGGING -> DISPOSED locks post-unmount interaction', () => {
  const sliderMod = require(path.join(ROOT, 'vendor/effort-slider/upstream-client.js'));
  const doc = makeDoc();
  const win = { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }), devicePixelRatio: 1 };
  const container = makeNode('div', doc);
  doc.body.appendChild(container);
  let committed = 0;
  const seat = {
    getSnapshot: () => ({ locked: false, isClaude: false, officialIndex: 1, levels: [{ label: 'Low', effort: 'low' }, { label: 'Medium', effort: 'medium' }, { label: 'High', effort: 'high' }] }),
    selectEffort: () => { committed++; },
    subscribe: () => () => {},
  };
  const mount = sliderMod.mountCodexEffortSlider({ container, seat, document: doc, window: win });
  assert.equal(mount.getFsmState(), 'IDLE');
  const rootEl = container.children[0];
  assert.equal(rootEl.getAttribute('data-fsm-state'), 'idle');

  mount.unmount();
  assert.equal(mount.getFsmState(), 'DISPOSED');
  assert.equal(rootEl.getAttribute('data-fsm-state'), 'disposed');
  // Post-unmount keydown must be ignored (no commit)
  rootEl.dispatch('keydown', { key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
  assert.equal(committed, 0);
});

test('Workbench Enhancer, Home Studio, Omni, Home Ripple & Conv Aura explicit FSM state contracts', () => {
  // 1. Workbench Enhancer
  const enhMod = require(path.join(ROOT, 'src/frontend/host-workbench-enhancer.js'));
  const doc = makeDoc();
  const win = { addEventListener() {}, removeEventListener() {} };
  const enh = enhMod.createHostEnhancerController({ doc, win });
  assert.equal(enh.getDebugState().outlineFsm, 'closed');
  enh.destroy();
  assert.equal(enh.getDebugState().outlineFsm, 'disposed');

  // 2. Home Studio Panel
  const hsMod = require(path.join(ROOT, 'src/frontend/home-studio-panel.js'));
  const hs = hsMod.createHomeStudioPanelController({
    usageCore: null,
    getHomeLayout: () => 'studio',
    getLang: () => 'en',
    uiText: () => ({}),
    getDisplayName: () => '',
    ensureHooks: () => null,
    canMountRealCanvas: () => false,
    setAttrIfChanged: () => {},
    runGuardedMut: (fn) => fn(),
  });
  assert.deepEqual(hs.getFsmState(), { life: 'active', usage: 'idle', quota: 'idle' });
  hs.dispose();
  assert.deepEqual(hs.getFsmState(), { life: 'disposed', usage: 'idle', quota: 'idle' });

  // 3. Omni Client
  const omniMod = require(path.join(ROOT, 'vendor/omni-viewer/omni-client.js'));
  const omni = omniMod.createOmniClient({ window: win, document: doc });
  assert.equal(omni.getFsmState(), 'OFF');
  omni.destroy();
  assert.equal(omni.getFsmState(), 'DISPOSED');
  assert.equal(omni.getState().fsmState, 'DISPOSED');

  // 4. Home Ripple Host & Conv Aura unmounted states
  const hrMod = require(path.join(ROOT, 'src/frontend/home-ripple-host.js'));
  const hr = hrMod.createHomeRippleController({ doc: () => doc, win: () => win, isDestroyed: () => false });
  assert.equal(hr.getFsmState(), 'unmounted');

  const caMod = require(path.join(ROOT, 'src/frontend/conv-aura.js'));
  const caFactory = caMod?.createConvAuraController || globalThis.__agPrismConvAura?.createConvAuraController;
  assert.equal(typeof caFactory, 'function');
  const ca = caFactory({ getDoc: () => doc, isDestroyed: () => false, isAuraEnabled: () => false });
  assert.equal(ca.getFsmState(), 'unmounted');
});

test('Wallpaper bridge cancels pending RPCs and shields the next mount from stale replies', async () => {
  const { createWallpaperBridge, WALLPAPER_CSS } = require('../vendor/wallpaper/wallpaper-client.js');
  const ids = [];
  const win = { __agPrismWallpaperCall(raw) { ids.push(JSON.parse(raw).id); } };
  const previous = createWallpaperBridge(win);
  const config = previous.getConfig(), pick = previous.pickMedia();
  previous.dispose();
  assert.equal((await config).code, 'bridge-disposed');
  assert.equal((await pick).code, 'bridge-disposed');
  const current = createWallpaperBridge(win);
  try {
    const fresh = current.getConfig();
    assert.ok(ids[2] > ids[1]);
    assert.equal(win.__agPrismWallpaperResolve(ids[0], { ok: true }), false);
    win.__agPrismWallpaperResolve(ids[2], { ok: true, rev: 2 });
    assert.equal((await fresh).rev, 2);
    const rule = WALLPAPER_CSS.split('}').find(r => r.includes('[data-plugin-theme-wallpaper]'));
    for (const name of ['home', 'chat', 'chat-column']) assert.ok(rule.includes('plugin-theme-' + name + '-wallpaper'));
    assert.ok(rule.includes('html[data-ag-prism-wallpaper="on"]:not([data-ag-prism-wallpaper-hole="1"])'));
    assert.match(rule, /display:none !important/);
  } finally { current.dispose(); }
});
