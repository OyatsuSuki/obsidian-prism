import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { collectStaticRuntimeChannelEntries } from '../scripts/build-common.mjs';
import { PrismDaemon } from '../sidecars/daemon/main.mjs';
import { buildPerfSampleExpression, evaluateHealth, formatPerfReport } from '../scripts/profile-live-perf.mjs';

describe('read-only frame profiler', () => {
  async function capture(timestamps, duration = 500) {
    let now = 0, step, deadline;
    const pending = vm.runInNewContext(buildPerfSampleExpression(duration), {
      document: { hidden: false, hasFocus: () => now === 0 },
      performance: { now: () => now },
      setTimeout(cb, ms) { deadline = () => { now = ms; cb(); }; return 1; },
      clearTimeout() { deadline = null; },
      requestAnimationFrame(cb) { step = cb; return 0; },
      cancelAnimationFrame() { step = null; },
    });
    for (now of timestamps) step(now);
    deadline?.();
    return pending;
  }

  test('empty, delayed and stalled windows are inconclusive, including timestamp zero', async () => {
    const empty = await capture([]);
    assert.equal(empty.fps.frames, 0);
    assert.equal(empty.fps.firstFrameDelayMs, null);
    assert.equal(empty.fps.lastFrameMs, null);
    assert.equal(empty.fps.wallMs, 750);
    assert.equal(evaluateHealth(empty).status, 'INCONCLUSIVE');
    assert.match(formatPerfReport(empty), /INCONCLUSIVE/);
    assert.equal(evaluateHealth({ fps: { frames: 1, avgFps: 0, coverageRatio: 1 } }).status, 'INCONCLUSIVE');
    const late = await capture([550, 566, 582]);
    assert.equal(late.fps.firstFrameDelayMs, 550);
    assert.equal(late.fps.lastFrameMs, 582);
    assert.equal(late.fps.coverageRatio, 32 / 750);
    assert.equal(late.startFocused, true);
    assert.equal(late.focused, false);
    assert.equal(evaluateHealth(late).status, 'INCONCLUSIVE');
    const stalled = await capture([0, 16, 2016, 2032], 2500);
    assert.equal(stalled.fps.frames, 2);
    assert.deepEqual([...stalled.fps.excludedGapsMs], [2000]);
    assert.equal(stalled.fps.coverageRatio, 32 / 2750);
    assert.equal(evaluateHealth(stalled).status, 'INCONCLUSIVE');
    assert.match(formatPerfReport(stalled), /excluded gaps .*?=2000/);
    const healthy = await capture(Array.from({ length: 51 }, (_, i) => i * 10));
    assert.equal(healthy.fps.coverageRatio, 1);
    assert.equal(evaluateHealth(healthy).status, 'HEALTHY');
  });

  test('jank, worst frame and TBT each flag a fast p95 independently', () => {
    const fps = { frames: 100, coverageRatio: 1, avgFps: 60, p95FrameMs: 16 };
    for (const [sample, reason] of [
      [{ fps: { ...fps, jankFramesOver20ms: 12, p95FrameMs: 23 } }, /Jank/],
      [{ fps: { ...fps, maxFrameMs: 180 } }, /最差帧/],
      [{ fps, longTasks: { count: 1, totalBlockingMs: 150 } }, /TBT/],
    ]) {
      const report = evaluateHealth(sample);
      assert.equal(report.status, 'ATTENTION');
      assert.equal(report.warnings.length, 1);
      assert.match(report.warnings[0], reason);
    }
  });
});

test('Home Studio shares one metrics dispatcher across reinjections and releases only its own requests', async () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '../src/frontend/home-studio-panel.js'), 'utf8');
  const ids = [], forwarded = [], timers = new Set();
  const win = {
    __agPrismMetricsCall(raw) { ids.push(JSON.parse(raw).id); },
    __agPrismMetricsResolve(id) { forwarded.push(id); },
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  const inject = () => {
    vm.runInNewContext(src, win);
    return win.__agPrismHomeStudioPanel.createHomeStudioPanelController({});
  };
  const first = inject(), pending = first.refreshLiveTelemetrySnapshot(true);
  const hub = win.__agPrismMetricsHub, dispatch = win.__agPrismMetricsResolve;
  const pulseId = 7e8 + ((++hub.seq) & 0x0fffffff);
  let pulse;
  hub.map.set(pulseId, (data) => { pulse = data; hub.map.delete(pulseId); });
  first.dispose();
  assert.equal(await pending, null);
  assert.equal(hub.map.has(ids[0]), false);
  assert.equal(timers.size, 0);
  const next = inject(), current = next.refreshLiveTelemetrySnapshot(true);
  assert.equal(win.__agPrismMetricsResolve, dispatch);
  assert.ok(ids[0] > 0 && ids[0] < 700000000 && ids[1] === ids[0] + 2);
  dispatch(800000001, { groups: [{ stale: true }] });
  dispatch(ids[0], { groups: [{ stale: true }] });
  assert.deepEqual(forwarded, [800000001, ids[0]]);
  assert.equal(next.getFsmState().quota, 'loading');
  dispatch(pulseId, 'pulse');
  assert.equal(pulse, 'pulse');
  const fresh = { groups: [{ remaining: 50 }] };
  dispatch(ids[1], fresh);
  assert.equal(await current, fresh);
  assert.equal(hub.map.size, 0);
  assert.equal(timers.size, 0);
  const timed = next.refreshLiveTelemetrySnapshot(true);
  for (const expire of timers) expire();
  await timed;
  assert.equal(hub.map.size, 0);
  assert.equal(win.__agPrismMetricsResolve, dispatch);
  next.dispose();
  assert.equal(win.__agPrismMetricsHub, undefined);
  assert.equal(win.__agPrismMetricsResolve, hub.prev);
});

test('Home Studio leaves loading after a provider-free refresh and can retry when the binding arrives', async () => {
  const win = { setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, '../src/frontend/home-studio-panel.js'), 'utf8'), win);
  const studio = win.__agPrismHomeStudioPanel.createHomeStudioPanelController({});
  try {
    assert.equal(await studio.refreshLiveTelemetrySnapshot(), null);
    assert.equal(studio.getFsmState().quota, 'idle');
    const snap = { groups: [{ remaining: 0.5 }] };
    win.__agPrismMetricsCall = raw => win.__agPrismMetricsResolve(JSON.parse(raw).id, snap);
    assert.equal(await studio.refreshLiveTelemetrySnapshot(true), snap);
    assert.equal(studio.getFsmState().quota, 'ok');
  } finally { studio.dispose(); }
  assert.equal('__agPrismMetricsResolve' in win, false);
  assert.equal('__agPrismMetricsHub' in win, false);
});

describe("perf-optimizations", () => {
  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');

  test('perf guard 1: cdp.stripJsFunctionsByName handles regex /}/, comments, and nested template ${ {a:1} } safely', () => {
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const sample = [
      'function keepBefore() { return 1; }',
      'function targetFn(x) {',
      '  // comment with unmatched }',
      '  /* block comment { */',
      '  const re = /foo}bar{/g;',
      '  const tpl = `hello ${ ({ a: 1, b: { c: 2 } }).a } world`;',
      '  return re.test(tpl) ? x : 0;',
      '}',
      'async function asyncKeep() { return 99; }',
      'function keepAfter() { return 42; }',
    ].join('\n');

    const sample2 = `${sample}\nvar IIFE_VAL = (function namedIife(){return 99;})();`;
    const stripped = cdp.stripJsFunctionsByName(sample2, {
      targetFn: 'function targetFn(){return 7;}',
      asyncKeep: '',
      namedIife: '',
    });
    assert.ok(stripped.includes('async function asyncKeep()'), 'async function must be safely preserved');
    assert.ok(stripped.includes('function namedIife()'), 'named function expression IIFE must not be stripped');
    const res = vm.runInNewContext(`${stripped}; [keepBefore(), targetFn(9), keepAfter(), typeof asyncKeep, IIFE_VAL]`, {});
    assert.deepEqual(Array.from(res), [1, 7, 42, 'function', 99]);
  });

  test('perf guard 2: home-ripple-host enters 0fps idle sleep after 1200ms stationary pointer without clearing visual aura', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/home-ripple-host.js'), 'utf8');
    let now = 1000;
    let rafSeq = 1;
    const rafs = new Map();
    let drawCalls = 0;
    const fakeCanvas = {
      width: 1280, height: 720, style: {}, isConnected: true,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      getContext: () => null, setAttribute() {},
    };
    const fakeHome = {
      isConnected: true, style: {}, clientWidth: 1280, clientHeight: 720,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      insertBefore() {}, appendChild() {}, addEventListener() {}, removeEventListener() {},
      querySelector: () => null, setAttribute() {}, removeAttribute() {},
    };
    const makeHostEl = () => {
      const attrs = new Map();
      return {
        style: {}, isConnected: true, className: '', children: [],
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(c) { this.children.push(c); return c; },
        remove() { this.isConnected = false; },
      };
    };
    let cvCount = 0;
    const fakeDoc = {
      hidden: false,
      documentElement: { getAttribute: () => 'obsidian', classList: { contains: () => false } },
      body: { classList: { contains: () => false } },
      createElement(tag) { return tag === 'canvas' ? (++cvCount === 1 ? { ...fakeCanvas } : fakeCanvas) : makeHostEl(); },
      querySelector: (sel) => (sel.includes('agy-home') ? fakeHome : null),
      querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    };
    const sb = {
      window: null, document: fakeDoc, performance: { now: () => now },
      requestAnimationFrame(cb) { const id = rafSeq++; rafs.set(id, cb); return id; },
      cancelAnimationFrame(id) { rafs.delete(id); },
      getComputedStyle: () => ({ color: 'rgb(220,220,220)', backgroundColor: 'rgb(14,15,20)', fontFamily: 'monospace', getPropertyValue: () => '' }),
      ResizeObserver: class { observe() {} disconnect() {} },
      setTimeout, clearTimeout, Math, Number, String, Boolean, Array, Object, Map, Set,
    };
    sb.window = sb; sb.globalThis = sb;
    vm.runInNewContext(src, sb);

    const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
      rippleCore: {
        RIPPLE: { cellWidth: 16, cellHeight: 24, skimStep: 24, clickImpulse: 1 },
        parseCssColorToRgb: () => null,
        createWaveField: () => ({ advance() {}, active: () => false, impulse() {}, clear() {} }),
        createGlyphField: () => ({ mode: 'webgl2', busy: () => false, needsDraw: () => false, draw() { drawCalls++; }, invalidate() {}, setCalmZones() {}, dispose() {} }),
        createHorizonGlow: () => ({ resize() {}, draw() {}, clear() {}, dispose() {} }),
      },
      isDestroyed: () => false, isAllowed: () => true, isDarkTheme: () => true, motionReduced: () => false,
      getMinFrameGapMs: () => 5.5, getAmbientIntensity: () => 1, getAccentTone: () => 'cobalt', setAttrIfChanged() {}, onPointerPressMascot() {},
    });
    ctl.sync(fakeHome);
    now = 5000;
    ctl.getMount().onMove({ clientX: 400, clientY: 300, pointerType: 'mouse' });
    drawCalls = 0;
    let drawsAfter1500ms = 0;
    for (let i = 0; i < 180; i++) {
      now += 16.67;
      const cbs = [...rafs.values()];
      rafs.clear();
      const before = drawCalls;
      for (const cb of cbs) cb(now);
      if (i >= 90) drawsAfter1500ms += drawCalls - before;
    }
    assert.equal(ctl.getMount().sleeping, true, 'Must enter 0fps idle sleep after 1200ms stationary pointer');
    assert.equal(drawsAfter1500ms, 0, 'Must perform 0 draws once stationary beyond idle sleep window');
  });

  test('perf guard 3: conv-aura O(1) indicator cache immediately exits running when React mutates data-testid in place', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/conv-aura.js'), 'utf8');
    let now = 1000;
    let btnTestId = 'stop-button';
    let btnVisible = true;
    const stopBtn = {
      nodeType: 1,
      isConnected: true,
      style: {},
      getAttribute: (k) => (k === 'data-testid' ? btnTestId : null),
      matches: (sel) => sel.includes(`"${btnTestId}"`),
      closest: () => null,
      checkVisibility: () => btnVisible,
    };
    let qsaCalls = 0;
    const fakeDoc = {
      hidden: false,
      querySelectorAll(sel) {
        qsaCalls++;
        if (sel.includes('stop-button') && btnTestId === 'stop-button') return [stopBtn];
        return [];
      },
    };
    const sb = {
      window: null, document: fakeDoc, performance: { now: () => now },
      WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean,
    };
    sb.window = sb; sb.globalThis = sb;
    vm.runInNewContext(src, sb);

    const api = sb.__agPrismConvAura;
    assert.equal(api.isConvRunning(), true);
    assert.equal(qsaCalls, 1);

    // Advance beyond 200ms TTL while button is still live stop-button -> O(1) cache hit with 0 querySelectorAll!
    now += 250;
    assert.equal(api.isConvRunning(), true);
    assert.equal(qsaCalls, 1, 'O(1) indicator fast-path should skip querySelectorAll while indicator matches & is visible');

    // React mutates same DOM node in place from stop-button -> send-button -> must immediately exit running!
    btnTestId = 'send-button';
    now += 250;
    assert.equal(api.isConvRunning(), false, 'In-place data-testid mutation must invalidate O(1) indicator cache immediately');
    assert.equal(qsaCalls, 2);

    // Restore stop-button then hide via zero-reflow attrs (aria-hidden / data-ag-offscreen) -> exits without checkVisibility!
    btnTestId = 'stop-button';
    now += 250;
    assert.equal(api.isConvRunning(), true);
    btnVisible = false;
    now += 250;
    assert.equal(api.isConvRunning(), true, 'Hot path must skip synchronous checkVisibility() reflow by default');
    assert.equal(api.isConvRunning({ syncVis: true }), false, 'Explicit syncVis check must honor CSS-hidden checkVisibility()');
    btnVisible = true;
    stopBtn.hidden = true;
    now += 250;
    assert.equal(api.isConvRunning(), false, 'Zero-reflow hidden attribute must invalidate O(1) indicator cache immediately');
  });

  test('perf guard 4: host-workbench-enhancer pruneUnsubs clears WeakSet so detached-then-reattached navRail rebinds cleanly', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/host-workbench-enhancer.js'), 'utf8');
    let addCount = 0;
    let removeCount = 0;
    const rail = {
      nodeType: 1,
      isConnected: true,
      addEventListener() { addCount++; },
      removeEventListener() { removeCount++; },
      querySelectorAll: () => [],
      closest: () => null,
    };
    let railsInDoc = [rail];
    const fakeDoc = {
      documentElement: { getAttribute: () => 'obsidian', classList: { contains: () => false } },
      body: { classList: { contains: () => false } },
      querySelectorAll: (sel) => (sel === '[data-testid="conversation-navigator"]' ? railsInDoc : []),
      querySelector: () => null,
    };
    const sb = {
      window: { addEventListener() {}, removeEventListener() {} },
      document: fakeDoc,
      WeakMap, WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean, Date, setTimeout, clearTimeout,
    };
    sb.globalThis = sb;
    vm.runInNewContext(src, sb);

    const ctl = sb.__agPrismHostEnhancer.createHostEnhancerController({
      document: fakeDoc,
      window: sb.window,
      getLang: () => 'zh-CN',
      isDestroyed: () => false,
      isConvRunning: () => false,
      runGuardedMut: (fn) => fn(),
      setAttrIfChanged() {},
    });

    ctl.sync();
    assert.equal(addCount, 3, 'Initial navRail attach registers 3 pointer listeners');

    // Detach rail -> sync() prunes listeners and clears WeakSet
    rail.isConnected = false;
    railsInDoc = [];
    ctl.sync();
    assert.equal(removeCount, 3, 'Detached navRail must remove its 3 pointer listeners immediately');

    // Reattach same DOM node -> sync() must rebind cleanly instead of being permanently ignored by WeakSet
    rail.isConnected = true;
    railsInDoc = [rail];
    ctl.sync();
    assert.equal(addCount, 6, 'Reattached navRail must rebind listeners cleanly after prune');
    ctl.destroy();
  });

  test('perf guard 5: thought-client CRLF + inner ```foo code lines keep O(1) incremental checkpoint identical to full parse', () => {
    const clientSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'thought-translator', 'thought-client.js'), 'utf8');
    const patchedSrc = clientSrc.replace(
      '__memCache: memCache,',
      '__benchRender: renderIncrementalStreamDom, __benchSplit: splitMarkdownBlocks, __memCache: memCache,'
    );
    function makeNode(nodeType, tagOrText) {
      return {
        nodeType, tagName: nodeType === 1 ? String(tagOrText).toUpperCase() : undefined, className: '',
        data: nodeType === 3 ? String(tagOrText) : undefined, nodeValue: nodeType === 3 ? String(tagOrText) : undefined,
        parentNode: null, parentElement: null, childNodes: [], attrs: new Map(), style: {}, isConnected: true,
        appendChild(c) { c.parentNode = this; c.parentElement = this; this.childNodes.push(c); return c; },
        removeChild(c) { const idx = this.childNodes.indexOf(c); if (idx >= 0) this.childNodes.splice(idx, 1); c.parentNode = null; c.parentElement = null; },
        remove() { if (this.parentNode) this.parentNode.removeChild(this); },
        setAttribute(k, v) { this.attrs.set(k, String(v)); },
        getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
        hasAttribute(k) { return this.attrs.has(k); },
        removeAttribute(k) { this.attrs.delete(k); },
        appendData(s) { this.data += s; this.nodeValue = this.data; },
        get firstChild() { return this.childNodes[0] || null; },
        get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; },
        get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.map((c) => c.textContent).join(''); },
        set textContent(v) { if (this.nodeType === 3) { this.data = String(v); this.nodeValue = this.data; return; } this.childNodes = []; if (v !== '' && v != null) this.appendChild(makeNode(3, String(v))); },
        querySelectorAll: () => [], querySelector: () => null, closest: () => null, addEventListener() {}, removeEventListener() {},
      };
    }
    const fakeDoc = {
      hidden: false, documentElement: makeNode(1, 'html'), head: makeNode(1, 'head'), body: makeNode(1, 'body'),
      createElement: (tag) => { const el = makeNode(1, tag); el.ownerDocument = fakeDoc; return el; },
      createTextNode: (t) => { const tn = makeNode(3, t); tn.ownerDocument = fakeDoc; return tn; },
      createDocumentFragment: () => makeNode(11, ''), createRange: () => ({ setStart() {}, setEnd() {} }),
      getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {},
    };
    const sb = {
      window: null, document: fakeDoc, CSS: { highlights: new Map() }, Highlight: class extends Set {},
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      performance: { now: () => 1000 }, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
      MutationObserver: class { observe() {} disconnect() {} }, setTimeout, clearTimeout,
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
    };
    sb.window = sb; sb.globalThis = sb;
    vm.runInNewContext(patchedSrc, sb);

    const crlfMd = [
      '第一段分析上下文。',
      '',
      '```js',
      'const sample = "```foo should NOT close fence";',
      'console.log(sample);',
      '```',
      '',
      '- 列表项一',
      '- 列表项二',
      '',
      '最后一段结论收尾。',
    ].join('\r\n');

    const blocks = sb.__agPrismThought.__benchSplit(crlfMd, false);
    assert.equal(blocks.filter((b) => b.k === 'pre').length, 1, 'Inner ```foo line must not prematurely close code fence');
    assert.ok(blocks.find((b) => b.k === 'pre').x.includes('console.log(sample);'));

    const panel = fakeDoc.createElement('div');
    const body = fakeDoc.createElement('div');
    panel.appendChild(body);
    for (let n = 8; n <= crlfMd.length; n += 13) {
      sb.__agPrismThought.__benchRender(panel, body, crlfMd.slice(0, n), 1000 + n, false);
    }
    sb.__agPrismThought.__benchRender(panel, body, crlfMd, 2000, false);
    assert.ok(body.textContent.includes('第一段分析上下文。'));
    assert.ok(body.textContent.includes('console.log(sample);'));
    assert.ok(body.textContent.includes('最后一段结论收尾。'));
  });

  test('perf guard 6: upstream-client unbind clears __cesAgBound so reused panel rebinds cleanly', () => {
    const up = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
    assert.ok(up.includes('panel.__cesAgBound = true;'));
    assert.ok(up.includes('delete panel.__cesAgBound;'), 'Unbind must delete panel.__cesAgBound (not a mismatched typo)');
    assert.equal(up.includes('__cesAgPanelBound'), false);
  });

  test('perf guard 7: style.css & omni-client have zero :has(), unscoped ::highlight(), universal * motion-off, or *:nth-last-child', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.equal((css.match(/:has\(/g) || []).length, 0, 'style.css must contain zero :has() selectors (avoid Blink full-subtree RecalcStyle)');
    assert.equal(Array.from(css).some((ch) => ch.charCodeAt(0) > 0x7f), false, 'style.css must contain zero non-ASCII characters');
    assert.ok(css.includes('[data-testid="aux-pane-split"][data-ag-cs-aux-dual="1"]'), 'aux-pane-split dual layout must use O(1) data-ag-cs-aux-dual attribute');
    assert.ok(css.includes('html[data-ag-cs-model-menu="1"] .ag-cs-crab'), 'model menu crab click-through must use O(1) root attribute');
    assert.ok(css.includes('.agy-overlay[data-ag-cs-model-overlay="1"]'), 'model menu overlay z-index must use O(1) overlay attribute');
    assert.equal(/^\s*::highlight\(/m.test(css), false, 'style.css must anchor ::highlight() to :root (not universal *)');
    assert.ok(css.includes(':root::highlight(ag-stream-f0)'), 'style.css must use O(1) :root::highlight() inheritance');
    assert.equal(css.includes('&,& *,& *::before,& *::after'), false, 'motion=off universal * rule must be mounted on demand only');
    assert.equal(css.includes('*:nth-last-child('), false, 'autoscroll-viewport must not use backward positional *:nth-last-child');

    const omniSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'omni-viewer', 'omni-client.js'), 'utf8');
    assert.ok(omniSrc.includes(':root::highlight(ag-omni-url)'), 'omni-client ::highlight rules must anchor to :root');
    assert.ok(omniSrc.includes(':root::highlight(ag-omni-path)'), 'omni-client ::highlight rules must anchor to :root');
    assert.equal(/(?:^|['"`\s])::highlight\(/m.test(omniSrc), false, 'omni-client must have zero unscoped ::highlight() rules');
  });

  test('perf guard 8: stream-choreography slices bulk syncWorkedForAutoUnfold clicks per frame and cancels on session swap', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    const rafCbs = [];
    const clicks = [];
    const mkBtn = (id, tid, expanded) => {
      const attrs = new Map([['data-testid', tid], ['aria-expanded', expanded]]);
      return {
        id,
        tagName: 'BUTTON',
        nodeType: 1,
        isConnected: true,
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
        hasAttribute: (k) => attrs.has(k),
        click() {
          clicks.push(id);
          attrs.set('aria-expanded', 'true');
        },
        querySelectorAll: () => [],
      };
    };
    const innerBtns = [0, 1, 2, 3, 4, 5].map((i) => mkBtn(`inner-${i}`, 'tool-group-collapsible', 'false'));
    const scope = {
      nodeType: 1,
      isConnected: true,
      querySelectorAll: (sel) => (sel.includes('tool-group-collapsible') ? innerBtns : []),
    };
    const outer = mkBtn('outer-0', 'worked-for-collapsible', 'true');
    outer.nextElementSibling = scope;
    const fakeDoc = {
      documentElement: { getAttribute: () => 'ultra' },
      body: {},
      querySelectorAll: (sel) => (sel.includes('worked-for-collapsible') ? [outer] : []),
    };
    const sb = {
      document: fakeDoc,
      window: {},
      performance: { now: () => 1000 },
      requestAnimationFrame: (fn) => {
        rafCbs.push(fn);
        return rafCbs.length;
      },
      cancelAnimationFrame: () => {},
      setTimeout,
      clearTimeout,
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(src, sb);
    const ctl = sb.__agPrismStreamChoreography.createStreamChoreographyController({
      isDestroyed: () => false,
      isMotionStandardOrUltra: () => true,
      isMotionUltra: () => true,
      isConvRunning: () => false,
      isThoughtIsolatedNode: () => false,
      isThoughtMutationRecord: () => false,
      isManagedThoughtPanel: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });

    ctl.syncWorkedForAutoUnfold();
    assert.deepEqual(clicks, ['inner-5', 'inner-4'], 'Sync frame must click only newest 2 collapsed tool groups');
    assert.equal(rafCbs.length, 1, 'Remaining historical tool groups must queue into next animation frame');

    // Step 1 frame -> clicks next 2
    rafCbs.shift()();
    assert.deepEqual(clicks, ['inner-5', 'inner-4', 'inner-3', 'inner-2']);

    // Cancel on session swap -> remaining queued clicks are dropped
    ctl.cancelDeferredHydration();
    while (rafCbs.length) rafCbs.shift()();
    assert.equal(clicks.length, 4, 'cancelDeferredHydration must cancel remaining historical clicks');
  });

  test('perf guard 9: thought-client api.sync(cfg) is idempotent on repeated identical config calls', () => {
    const src = fs.readFileSync(path.join(ROOT, 'vendor', 'thought-translator', 'thought-client.js'), 'utf8');
    let qsaCount = 0;
    let timerCount = 0;
    const fakeDoc = {
      hidden: false,
      documentElement: { getAttribute: () => null, setAttribute() {}, removeAttribute() {}, hasAttribute: () => false },
      body: { addEventListener() {}, removeEventListener() {} },
      querySelectorAll: () => {
        qsaCount += 1;
        return [];
      },
      querySelector: () => null,
      getElementById: () => null,
      addEventListener() {},
      removeEventListener() {},
    };
    const sb = {
      document: fakeDoc,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      performance: { now: () => 1000 },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame() {},
      MutationObserver: class { observe() {} disconnect() {} },
      setTimeout: (fn, ms) => {
        timerCount += 1;
        return setTimeout(fn, ms);
      },
      clearTimeout,
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(src, sb);

    const cfg = { thoughtTranslate: 'ai', thoughtTrigger: 'expand', thoughtView: 'immersive', language: 'zh-CN' };
    sb.__agPrismThought.sync(cfg);
    const qsaAfterFirst = qsaCount;
    const timersAfterFirst = timerCount;

    // Repeated identical sync calls (e.g. during streaming/tool-chain updates) must do 0 DOM scans and 0 reschedules
    for (let i = 0; i < 10; i++) sb.__agPrismThought.sync(cfg);
    assert.equal(qsaCount, qsaAfterFirst, 'Repeated identical sync() must perform 0 extra querySelectorAll scans');
    assert.equal(timerCount, timersAfterFirst, 'Repeated identical sync() must not schedule extra scan timers');
    sb.__agPrismThought.destroy();
  });

  test('perf guard 10: ui-runtime runGuardedMut drains MO records & default bundle stays under 690 KiB', () => {
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.ok(uiSrc.includes('mainObserver.takeRecords()'), 'runGuardedMut must synchronously drain mainObserver records');
    assert.ok(uiSrc.includes('if (!force && key === lastAbsorbedSyncKey) return;'), 'syncAbsorbedModules must gate identical calls');
    const bytes = Buffer.byteLength(cdp.buildInjectExpression(), 'utf8');
    assert.ok(bytes < 690 * 1024, `Expected default bundle < 690 KiB, got ${bytes}`);
  });

  test('perf guard 11: style.css enables offscreen content-visibility, sidebar containment, zero global * wildcards, and runtime flattener compiles nested/:is() rules', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(css.includes('content-visibility:auto'), 'style.css must apply content-visibility:auto to offscreen expanded bodies/turns');
    assert.equal(css.includes('contain-intrinsic-size:auto 26px'), false, 'PR #279: style.css must NOT apply estimated-size content-visibility:auto to active autoscroll step rows');
    assert.ok(css.includes('[data-testid="sidebar-split"]>div:first-child{contain:style;'), 'sidebar container must isolate style via contain:style without trapping position:fixed descendants');
    assert.equal(/html\[[^\]]+\]\s*&/.test(css), false, 'style.css must not use html[...] & self-nesting that produces duplicate html prefixes');
    assert.equal(/:is\([^)]*::(?:before|after)/.test(css), false, 'style.css must not place ::before/::after pseudo-elements inside :is(...)');
    assert.equal(css.includes('.divide-y>*+*'), false, 'must not use global *+* universal selector');
    assert.equal(css.includes('.ag-anim-icon{display:inline-block;flex-shrink:0;overflow:visible;vertical-align:middle;pointer-events:none;transform-origin:50% 50%;& *{'), false, 'must not use universal * inside .ag-anim-icon');
    assert.equal(css.includes('.ag-cs-crab{opacity:0 !important;pointer-events:none !important;& *{'), false, 'must not use universal * inside .ag-cs-crab');
    assert.equal(css.includes('&>*{display:none !important;}'), false, 'must not use universal >* inside new-conversation svg');

    // Verify flattenMainStyleSheet logic in ui-runtime.js expands nested & and :is(...) idempotently
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const fnStart = uiSrc.indexOf('function flattenMainStyleSheet()');
    assert.ok(fnStart >= 0, 'flattenMainStyleSheet must exist in ui-runtime.js');
    let fnDepth = 0, fnEnd = -1;
    for (let i = uiSrc.indexOf('{', fnStart); i < uiSrc.length; i++) {
      if (uiSrc[i] === '{') fnDepth++;
      else if (uiSrc[i] === '}' && --fnDepth === 0) { fnEnd = i + 1; break; }
    }
    const fnMatch = fnEnd > fnStart ? [uiSrc.slice(fnStart, fnEnd)] : null;
    assert.ok(fnMatch, 'flattenMainStyleSheet must have balanced braces in ui-runtime.js');
    const attrs = new Map([['data-ag-cs-css-hash', 'h1']]);
    const fakeStyle = {
      textContent: 'orig',
      getAttribute: (k) => attrs.get(k) || null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      sheet: {
        cssRules: [
          {
            type: 1,
            selectorText: 'html[data-ag-cs-style]',
            style: { cssText: '--x: 1;' },
            cssRules: [
              {
                type: 1,
                selectorText: '& :is(.a, [data-b="1"])',
                style: { cssText: 'color: red;' },
                cssRules: [],
              },
            ],
          },
          { type: 7, cssText: '@keyframes k{to{opacity:1}}' },
        ],
      },
    };
    const sb = {
      CODE_HASH: 'c1',
      runGuardedMut: (fn) => fn(),
      document: { getElementById: (id) => (id === 'ag-prism-css' ? fakeStyle : null) },
    };
    vm.runInNewContext(`${fnMatch[0]}; flattenMainStyleSheet();`, sb);
    assert.equal(attrs.get('data-ag-cs-flat'), `h1:${fakeStyle.textContent.length}`);
    assert.ok(fakeStyle.textContent.includes('html[data-ag-cs-style] .a,html[data-ag-cs-style] [data-b="1"]{color: red;}'));
    assert.ok(fakeStyle.textContent.includes('@keyframes k{to{opacity:1}}'));
    assert.equal(fakeStyle.textContent.includes(':is('), false);
    // If an older watcher overwrites textContent without clearing data-ag-cs-flat, length mismatch forces immediate re-flatten
    fakeStyle.textContent = '/* stale unflattened css */';
    vm.runInNewContext(`${fnMatch[0]}; flattenMainStyleSheet();`, sb);
    assert.equal(attrs.get('data-ag-cs-flat'), `h1:${fakeStyle.textContent.length}`);
    assert.ok(fakeStyle.textContent.includes('html[data-ag-cs-style] .a,html[data-ag-cs-style] [data-b="1"]{color: red;}'));
  });

  test('perf guard 12: prism-rim-canvas skips canvas resize when inactive and stream-choreography avoids hover getBoundingClientRect reflows', () => {
    const rimSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'), 'utf8');
    let widthWrites = 0;
    let clearCalls = 0;
    const fakeCv = {
      _w: 100, _h: 40, isConnected: true,
      classList: { contains: (c) => c === 'ag-cs-prism-rim-cv' },
      get width() { return this._w; },
      set width(v) { widthWrites++; this._w = v; },
      get height() { return this._h; },
      set height(v) { widthWrites++; this._h = v; },
      getContext: () => ({ clearRect() { clearCalls++; }, createRadialGradient: () => ({ addColorStop() {} }) }),
      setAttribute() {}, remove() {},
    };
    const fakeBox = {
      isConnected: true, firstElementChild: fakeCv,
      getAttribute: (k) => (k === 'data-ag-cs-prism-box' ? '1' : null),
      getBoundingClientRect: () => ({ left: 600, top: 600, right: 900, bottom: 680, width: 300, height: 80 }),
      appendChild() {}, style: { setProperty() {} },
    };
    fakeCv.parentElement = fakeBox;
    let rafCb = null;
    const sb = {
      window: { devicePixelRatio: 2 },
      performance: { now: () => 5000 },
      requestAnimationFrame: (cb) => { rafCb = cb; return 1; },
      cancelAnimationFrame() {},
      getComputedStyle: () => ({ borderTopLeftRadius: '10px' }),
      document: {
        documentElement: { getAttribute: () => 'standard' },
        querySelectorAll: (s) => (s.includes('data-ag-cs-prism-box') ? [fakeBox] : []),
      },
      Set, Map, Array, Math, Number, String, Boolean,
    };
    sb.globalThis = sb;
    vm.runInNewContext(rimSrc, sb);
    const ctl = sb.__agPrismRimCanvas.createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getAccentTone: () => 'follow',
      canMountRealCanvas: () => true,
      setAttrIfChanged() {},
      runGuardedMut: (fn) => fn(),
    });
    // Pointer hovering far left sidebar (x=40, y=120) — far outside box [600..900, 600..680]
    ctl.onPointerMove({ clientX: 40, clientY: 120 });
    rafCb(5000);
    assert.equal(widthWrites, 0, 'inactive off-range pointer must not mutate canvas width/height attributes');
    assert.equal(clearCalls, 1, 'inactive canvas clears once then becomes idempotent');
    ctl.onPointerMove({ clientX: 42, clientY: 140 });
    rafCb(5020);
    assert.equal(widthWrites, 0);
    assert.equal(clearCalls, 1, 'subsequent sidebar mousemoves must do 0 clearRect and 0 attribute writes');

    // stream-choreography measureNewLensOverlays skips rectOf when trigger is stale (>900ms)
    const choreoSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    let rectCalls = 0;
    const fakeOv = {
      getBoundingClientRect() { rectCalls++; return { left: 0, top: 0, width: 100, height: 50 }; },
      querySelectorAll: () => [],
      style: { setProperty() {} },
    };
    let nowT = 5000;
    const sb2 = {
      performance: { now: () => nowT },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      document: {
        documentElement: { getAttribute: () => 'ultra' },
        querySelectorAll: (s) => (s.includes('.agy-overlay') ? [fakeOv] : []),
      },
      Set, Map, WeakSet, WeakMap, Array, Math, Number, String, Boolean,
    };
    sb2.globalThis = sb2;
    vm.runInNewContext(choreoSrc, sb2);
    const sc = sb2.__agPrismStreamChoreography.createStreamChoreographyController({
      isDestroyed: () => false,
      isMotionStandardOrUltra: () => true,
      isMotionUltra: () => true,
      isConvRunning: () => false,
      setAttrIfChanged() {},
    });
    // Stale click (> 900ms ago) — pure sidebar hover overlay must NOT call getBoundingClientRect()
    sc.heroState.lastTriggerOrigin = { x: 10, y: 10, at: 1000 };
    const resStale = sc.measureNewLensOverlays();
    assert.equal(resStale.length, 1);
    assert.equal(resStale[0].rect, null);
    assert.equal(rectCalls, 0, 'stale trigger must not call getBoundingClientRect() on hover overlays');
    // Fresh click (within 900ms) — DOES measure rect for lens origin
    sc.heroState.lastTriggerOrigin = { x: 10, y: 10, at: 4800 };
    const resFresh = sc.measureNewLensOverlays();
    assert.equal(rectCalls, 1, 'fresh click must still measure overlay rect for lens origin');
    assert.ok(resFresh[0].rect);
  });

  test('perf guard 13: thought-client skips checkVisibility on unchanged translated/streaming panels & upstream-client filters streaming/sidebar mutations', () => {
    const thSrc = fs.readFileSync(path.join(ROOT, 'vendor/thought-translator/thought-client.js'), 'utf8');
    // Verify scanNow / runScanSlice checks cache hit & streaming pending BEFORE calling isHiddenByAncestor
    const scanNowIdx = thSrc.indexOf('function scanNow()');
    assert.ok(scanNowIdx > 0 && thSrc.slice(scanNowIdx, scanNowIdx + 1200).includes('runScanSlice('), 'scanNow must delegate collect/process to runScanSlice');
    const scanIdx = thSrc.indexOf('function runScanSlice(');
    const scanSlice = thSrc.slice(scanIdx, scanIdx + 2000);
    const idxReady = scanSlice.indexOf("ga(panel, A_RDY) === '1'");
    const idxHidden = scanSlice.indexOf('isHiddenByAncestor(btn, panel)');
    assert.ok(idxReady > 0 && idxHidden > 0 && idxReady < idxHidden, 'runScanSlice must short-circuit translated unchanged panels BEFORE isHiddenByAncestor (checkVisibility)');

    // Verify upstream-client Antigravity MutationObserver ignores autoscroll-viewport & non-selector characterData
    const upSrc = fs.readFileSync(path.join(ROOT, 'vendor/effort-slider/upstream-client.js'), 'utf8');
    let moCb = null;
    let queryCalls = 0;
    const fakeDoc = {
      body: {
        nodeType: 1,
        querySelector: () => { queryCalls++; return null; },
        querySelectorAll: () => [],
        appendChild() {},
      },
      head: { appendChild() {} },
      documentElement: { getAttribute: () => null },
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '', style: {}, setAttribute() {}, appendChild() {}, classList: { add() {}, remove() {} } }),
      querySelector: () => { queryCalls++; return null; },
      querySelectorAll: () => [],
    };
    const sb = {
      window: null,
      document: fakeDoc,
      __agCodexEffortSliderDisableAutoBoot: true,
      MutationObserver: class {
        constructor(cb) { moCb = cb; }
        observe() {}
        disconnect() {}
      },
      Set, Map, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(upSrc, sb);
    const obs = sb.AntigravityCodexEffortSlider.installAntigravityObserver({ document: fakeDoc, window: sb, MutationObserver: sb.MutationObserver });
    const baselineQueries = queryCalls;
    // Simulate streaming characterData inside conversation and childList inside autoscroll-viewport & sidebar
    const convNode = { nodeType: 1, closest: (sel) => (sel.includes('autoscroll-viewport') ? {} : null) };
    const textNode = { nodeType: 3, parentElement: convNode };
    moCb([
      { type: 'characterData', target: textNode },
      { type: 'childList', target: convNode },
    ]);
    assert.equal(queryCalls, baselineQueries, 'streaming characterData and autoscroll-viewport mutations must perform 0 scan() queries');
    obs.stop();
  });

  test('perf guard 14: flattenMainStyleSheet preserves :not(:is(...)), prefix &, and minifyCss keeps quoted strings/URLs/IDs intact', () => {
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const fnStart = uiSrc.indexOf('function flattenMainStyleSheet()');
    assert.ok(fnStart >= 0, 'flattenMainStyleSheet must exist in ui-runtime.js');
    let fnDepth = 0, fnEnd = -1;
    for (let i = uiSrc.indexOf('{', fnStart); i < uiSrc.length; i++) {
      if (uiSrc[i] === '{') fnDepth++;
      else if (uiSrc[i] === '}' && --fnDepth === 0) { fnEnd = i + 1; break; }
    }
    const fnMatch = fnEnd > fnStart ? [uiSrc.slice(fnStart, fnEnd)] : null;
    assert.ok(fnMatch, 'flattenMainStyleSheet must have balanced braces in ui-runtime.js');
    const attrs = new Map([['data-ag-cs-css-hash', 'h2']]);
    const fakeStyle = {
      textContent: 'orig',
      getAttribute: (k) => attrs.get(k) || null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      sheet: {
        cssRules: [
          {
            type: 1,
            selectorText: 'html[x] .card',
            style: { cssText: '' },
            cssRules: [
              { type: 1, selectorText: '.dark &', style: { cssText: 'opacity: 1;' }, cssRules: [] },
              { type: 1, selectorText: '&:not(:is(.a,.b))', style: { cssText: 'display: block;' }, cssRules: [] },
              { type: 1, selectorText: '& [data-x=":is(p,q)"]', style: { cssText: 'color: blue;' }, cssRules: [] },
            ],
          },
        ],
      },
    };
    const sb = {
      CODE_HASH: 'c2',
      runGuardedMut: (fn) => fn(),
      document: { getElementById: (id) => (id === 'ag-prism-css' ? fakeStyle : null) },
    };
    vm.runInNewContext(`${fnMatch[0]}; flattenMainStyleSheet();`, sb);
    assert.ok(fakeStyle.textContent.includes('.dark :is(html[x] .card){opacity: 1;}'), 'prefix & with ancestor combinator must preserve :is(...)');
    assert.ok(fakeStyle.textContent.includes('html[x] .card:not(:is(.a,.b)){display: block;}'), 'must never expand :is() inside :not()');
    assert.ok(fakeStyle.textContent.includes('html[x] .card [data-x=":is(p,q)"]{color: blue;}'), 'must never expand :is() inside quoted attribute values');

    const cssPackSrc = fs.readFileSync(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'), 'utf8');
    const minMatch = cssPackSrc.match(/function minifyCss\(css\)[\s\S]*?\n\}/);
    assert.ok(minMatch, 'minifyCss must exist in src/compiler/css-pack.cjs');
    const sbCss = { Set };
    vm.runInNewContext(`${minMatch[0]}; globalThis.minifyCss = minifyCss;`, sbCss);
    const sample = '#aabbcc-box { content: "v: 0.5 #aabbcc !important"; background: url(/files/0.5.png); color: red !important; }';
    const out = sbCss.minifyCss(sample);
    assert.ok(out.includes('#aabbcc-box{'), 'must preserve ID selectors');
    assert.ok(out.includes('content:"v: 0.5 #aabbcc !important"'), 'must preserve quoted string contents verbatim');
    assert.ok(out.includes('url(/files/0.5.png)'), 'must preserve url() decimals');
    assert.ok(out.includes('color:red!important'), 'must still minify safe colons and !important');
  });

  test('perf guard 15: conv-aura prime+sync(true) avoids post-write checkVisibility thrash, stream-choreography guards convEntrySeq reentrancy, and upstream-client whitelists fallback trigger & attrs', () => {
    // 1) conv-aura prime() + sync(true) reuses pre-measured indicator without re-invoking checkVisibility in Phase 2
    const auraSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/conv-aura.js'), 'utf8');
    let checkVisCalls = 0;
    const stopBtn = {
      nodeType: 1,
      isConnected: true,
      style: {},
      matches: (sel) => sel.includes('stop-button'),
      closest: () => null,
      checkVisibility: () => { checkVisCalls++; return true; },
    };
    const convHost = {
      nodeType: 1, isConnected: true, parentElement: null,
      insertBefore() {}, firstChild: null,
      getBoundingClientRect: () => ({ width: 800, height: 600 }),
      querySelectorAll: () => [],
    };
    convHost.parentElement = {
      nodeType: 1, isConnected: true, firstChild: convHost,
      insertBefore() {}, getBoundingClientRect: () => ({ width: 800, height: 600 }),
    };
    const fakeDoc = {
      hidden: false,
      documentElement: { getAttribute: () => 'standard' },
      querySelector: (s) => (s.includes('conversation-view') ? convHost : null),
      querySelectorAll: (s) => (s.includes('conversation-view') ? [convHost] : s.includes('stop-button') ? [stopBtn] : []),
      createElement: () => ({
        className: '', isConnected: true,
        style: { setProperty() {} },
        setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, removeAttribute() {},
        appendChild() {}, remove() {},
      }),
      addEventListener() {}, removeEventListener() {},
    };
    let tNow = 1000;
    const sbAura = {
      window: null, document: fakeDoc, performance: { now: () => tNow },
      WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean,
      setTimeout: () => 1, clearTimeout() {},
    };
    sbAura.window = sbAura; sbAura.globalThis = sbAura;
    vm.runInNewContext(auraSrc, sbAura);
    const ctl = sbAura.__agPrismConvAura.createConvAuraController({
      isDestroyed: () => false,
      isHomeRippleEnabled: () => true,
      isDarkTheme: () => true,
      isMotionStandardOrUltra: () => true,
      getAmbientIntensity: () => 1,
      getSpectrumMode: () => 'prism',
      setAttrIfChanged() {},
      runGuardedMut: (fn) => fn(),
    });
    ctl.prime();
    assert.equal(checkVisCalls, 0, 'prime() must avoid forced-reflow checkVisibility() on hot path');
    ctl.sync(true);
    assert.equal(checkVisCalls, 0, 'sync(true) must reuse primed WeakMap cache with 0 checkVisibility reflow');
    tNow += 300;
    ctl.advancePhase(tNow, true);
    assert.equal(checkVisCalls, 0, 'drawNow anim loop must stay zero-reflow (0 checkVisibility)');
    tNow += 2100;
    ctl.advancePhase(tNow, true);
    assert.equal(checkVisCalls, 0, 'drawNow anim loop stays zero-reflow after 2000ms without forced checkVisibility');
    assert.equal(sbAura.__agPrismConvAura.isConvRunning({ syncVis: true }, convHost), true);
    assert.equal(checkVisCalls, 1, 'Explicit { syncVis: true } still performs synchronous checkVisibility() on demand');

    // 2) stream-choreography convEntrySeq cancels stale frame2Fn when fn() synchronously calls cancelDeferredHydration
    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    let timerCb = null;
    let rafCb = null;
    let t2 = 5000;
    const sbSc = {
      performance: { now: () => t2 },
      setTimeout: (cb) => { timerCb = cb; return 1; },
      clearTimeout() { timerCb = null; },
      requestAnimationFrame: (cb) => { rafCb = cb; return 1; },
      cancelAnimationFrame() { rafCb = null; },
      document: { documentElement: { getAttribute: () => 'ultra' }, querySelectorAll: () => [] },
      Set, Map, WeakSet, WeakMap, Array, Math, Number, String, Boolean,
    };
    sbSc.globalThis = sbSc;
    vm.runInNewContext(scSrc, sbSc);
    const sc = sbSc.__agPrismStreamChoreography.createStreamChoreographyController({
      isDestroyed: () => false,
      isMotionStandardOrUltra: () => true,
      isMotionUltra: () => true,
      isConvRunning: () => false,
      setAttrIfChanged() {},
    });
    let frame2Ran = 0;
    sc.scheduleDeferredConvEntry(
      () => { sc.cancelDeferredHydration(); return true; },
      50,
      () => { frame2Ran++; }
    );
    timerCb();
    if (rafCb) rafCb();
    assert.equal(frame2Ran, 0, 'frame2Fn must never fire if fn() synchronously cancels deferred hydration');

    // 3) upstream-client MutationObserver allows fallback button[aria-label^="Select model"] characterData & attributes
    const upSrc = fs.readFileSync(path.join(ROOT, 'vendor/effort-slider/upstream-client.js'), 'utf8');
    let moCb = null;
    let obsOpts = null;
    let qCount = 0;
    const docUp = {
      body: { nodeType: 1, querySelector: () => { qCount++; return null; }, querySelectorAll: () => [], appendChild() {} },
      head: { appendChild() {} },
      documentElement: { getAttribute: () => null },
      getElementById: () => null,
      createElement: () => ({ id: '', textContent: '', style: {}, setAttribute() {}, appendChild() {}, classList: { add() {}, remove() {} } }),
      querySelector: () => { qCount++; return null; },
      querySelectorAll: () => [],
    };
    const sbUp = {
      window: null, document: docUp, __agCodexEffortSliderDisableAutoBoot: true,
      MutationObserver: class {
        constructor(cb) { moCb = cb; }
        observe(_t, o) { obsOpts = o; }
        disconnect() {}
      },
      Set, Map, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
    };
    sbUp.window = sbUp; sbUp.globalThis = sbUp;
    vm.runInNewContext(upSrc, sbUp);
    const obs = sbUp.AntigravityCodexEffortSlider.installAntigravityObserver({ document: docUp, window: sbUp, MutationObserver: sbUp.MutationObserver });
    assert.equal(obsOpts.attributes, true, 'must observe whitelisted menu state attributes');
    const q0 = qCount;
    const fallbackBtn = { nodeType: 1, closest: (sel) => (sel.includes('Select model') ? {} : null) };
    moCb([{ type: 'attributes', target: fallbackBtn }]);
    assert.ok(qCount > q0, 'whitelisted attributes on fallback Select model trigger must trigger scan()');
    const q1 = qCount;
    const sidebarNode = { nodeType: 1, closest: (sel) => (sel.includes('sidebar-split') ? {} : null) };
    moCb([{ type: 'attributes', target: sidebarNode }]);
    assert.equal(qCount, q1, 'attributes on sidebar nodes must be ignored with 0 scan() queries');
    obs.stop();
  });

  test('perf guard 16: smooth-caret avoids sel.isCollapsed forced layout, prism-rim-canvas skips rAF when pointer is far idle, and hover-card-popup is excluded from lens-in & composer/settings sync', () => {
    // 1) smooth-caret reads Range.collapsed/endContainer/endOffset without touching Selection.isCollapsed/focusNode
    const caretSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/smooth-caret.js'), 'utf8');
    let selPropReads = 0;
    const textNode = { nodeType: 3, nodeValue: 'hi' };
    const fakeEd = {
      isConnected: true, isContentEditable: true,
      childNodes: [textNode], firstChild: textNode, textContent: 'hi',
      scrollLeft: 0, scrollTop: 0, scrollHeight: 20, clientHeight: 20,
      parentElement: {
        isConnected: true, clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0,
        hasAttribute: () => true, querySelector: () => null,
        getBoundingClientRect: () => ({ left: 10, top: 10, width: 300, height: 40 }),
      },
      contains: () => true,
      hasAttribute: () => true,
      getAttribute: () => 'true',
      getBoundingClientRect: () => ({ left: 10, top: 10, width: 300, height: 40 }),
      querySelectorAll: () => [],
    };
    const fakeSel = {
      rangeCount: 1,
      get isCollapsed() { selPropReads++; return true; },
      get focusNode() { selPropReads++; return textNode; },
      get focusOffset() { selPropReads++; return 2; },
      getRangeAt: () => ({
        collapsed: true,
        startContainer: textNode, startOffset: 2,
        endContainer: textNode, endOffset: 2,
        getClientRects: () => [{ left: 25, top: 14, height: 18 }],
      }),
    };
    const sbCaret = {
      window: { devicePixelRatio: 1 },
      document: {
        activeElement: fakeEd,
        getSelection: () => fakeSel,
        querySelectorAll: () => [fakeEd],
      },
      getComputedStyle: () => ({ paddingLeft: '8', paddingTop: '8', fontSize: '14', lineHeight: '22' }),
      WeakMap, Set, Map, Array, Math, Number, String, Boolean, Date,
    };
    sbCaret.globalThis = sbCaret;
    vm.runInNewContext(caretSrc, sbCaret);
    const caretCtl = sbCaret.__agPrismSmoothCaret.createSmoothCaretController({
      isDestroyed: () => false, isEnabled: () => true, setAttrIfChanged() {}, runGuardedMut: (fn) => fn(),
    });
    const snap = caretCtl.measureSnapshot(false, false);
    assert.equal(snap.length, 1);
    assert.equal(selPropReads, 0, 'smooth-caret must read pure-DOM Range properties instead of forced-layout Selection.isCollapsed/focusNode');

    // 2) prism-rim-canvas skips scheduling rAF on subsequent far-idle sidebar pointer moves
    const rimSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'), 'utf8');
    let rafScheduled = 0;
    let lastRaf = null;
    let nowT = 5000;
    const fakeCv = {
      width: 100, height: 40, isConnected: true,
      classList: { contains: (c) => c === 'ag-cs-prism-rim-cv' },
      getContext: () => ({ clearRect() {}, createRadialGradient: () => ({ addColorStop() {} }) }),
      setAttribute() {}, remove() {},
    };
    const fakeBox = {
      isConnected: true, firstElementChild: fakeCv,
      getAttribute: (k) => (k === 'data-ag-cs-prism-box' ? '1' : null),
      getBoundingClientRect: () => ({ left: 600, top: 600, right: 900, bottom: 680, width: 300, height: 80 }),
      appendChild() {}, style: { setProperty() {} },
    };
    fakeCv.parentElement = fakeBox;
    const sbRim = {
      window: { devicePixelRatio: 1 },
      performance: { now: () => nowT },
      requestAnimationFrame: (cb) => { rafScheduled++; lastRaf = cb; return rafScheduled; },
      cancelAnimationFrame() {},
      getComputedStyle: () => ({ borderTopLeftRadius: '10px' }),
      document: {
        documentElement: { getAttribute: () => 'ultra' },
        querySelectorAll: (s) => (s.includes('data-ag-cs-prism-box') ? [fakeBox] : []),
      },
      Set, Map, Array, Math, Number, String, Boolean,
    };
    sbRim.globalThis = sbRim;
    vm.runInNewContext(rimSrc, sbRim);
    const rimCtl = sbRim.__agPrismRimCanvas.createPrismRimCanvasController({
      isDestroyed: () => false, isDarkTheme: () => true, motionReduced: () => false,
      getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'follow',
      canMountRealCanvas: () => true, setAttrIfChanged() {}, runGuardedMut: (fn) => fn(),
    });
    rimCtl.onPointerMove({ clientX: 40, clientY: 120 });
    assert.equal(rafScheduled, 1);
    lastRaf(nowT);
    nowT += 40;
    rimCtl.onPointerMove({ clientX: 45, clientY: 160 });
    assert.equal(rafScheduled, 1, 'far-idle sidebar pointer moves must schedule 0 rAFs once canvases are cleared');

    // 3) style.css, stream-choreography, and ui-runtime all exclude ephemeral [data-hover-card-popup]
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    assert.ok(css.includes('.agy-overlay:not([data-hover-card-popup])'), 'style.css must exclude hover cards from ag-cs-lens-in animation');
    assert.ok(scSrc.includes("ha(ov, 'data-hover-card-popup')"), 'stream-choreography must skip hover cards in measureNewLensOverlays');
    assert.ok(uiSrc.includes("'data-hover-card-popup'"), 'ui-runtime must short-circuit hover cards in classifyDirtySubtree');
  });

  test('perf guard 17: pulse-dashboard keep-alive agent & includeMessages:false, bounded daemon RAM budgets, and lazy sidebar/telemetry release', async () => {
    const http = await import('node:http');
    const { AntigravityClient } = await import('../vendor/pulse-dashboard/sidecars/panel/client.mjs');

    // 1) client.mjs must never disable HTTP pooling via agent:false and must default includeMessages:false
    const clientSrc = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/sidecars/panel/client.mjs'), 'utf8');
    assert.equal(/agent:\s*false/.test(clientSrc), false, 'client.mjs must reuse keep-alive HttpAgent instead of agent:false');

    let receivedBody = null;
    let receivedConn = '';
    const srv = http.createServer((req, res) => {
      receivedConn = String(req.headers.connection || '');
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        receivedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ generatorMetadata: [] }));
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const client = new AntigravityClient();
    try {
      const port = srv.address().port;
      assert.equal(client.agent?.keepAlive, true, 'AntigravityClient must use a keepAlive HttpAgent');
      client.discover = async () => ({ port, csrf: 'test-csrf', pid: 1 });
      await client.call('GetCascadeTrajectoryGeneratorMetadata', { cascadeId: '11111111-1111-1111-1111-111111111111', generatorMetadataOffset: 0 });
      assert.equal(receivedBody.includeMessages, false, 'GetCascadeTrajectoryGeneratorMetadata must default includeMessages:false');
      assert.equal(receivedConn.toLowerCase(), 'keep-alive', 'RPC request must use HTTP keep-alive');
    } finally {
      client.dispose();
      await new Promise((r) => srv.close(r));
    }

    // 2) Verify tightened RAM / polling budgets across pulse-dashboard & thought-translator
    const readerSrc = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/sidecars/panel/trajectory-reader.mjs'), 'utf8');
    const storeSrc = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/sidecars/panel/store.mjs'), 'utf8');
    const delSrc = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/sidecars/panel/delegated-usage.mjs'), 'utf8');
    const bgStatSrc = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/sidecars/panel/background-statistics.mjs'), 'utf8');
    const bgWorkSrc = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/sidecars/panel/background-worker.mjs'), 'utf8');
    const usageSrc = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/sidecars/panel/usage.mjs'), 'utf8');
    const thoughtSrc = fs.readFileSync(path.join(ROOT, 'vendor/thought-translator/translator-service.mjs'), 'utf8');
    const telemetrySrc = fs.readFileSync(path.join(ROOT, 'src/daemon/telemetry-service.mjs'), 'utf8');

    assert.ok(readerSrc.includes('budgetBytes=4*1024*1024') && readerSrc.includes('summaryAt>=6000') && readerSrc.includes('trajectoryVerbosity:2'), 'trajectory-reader must use 4 MiB budget, 6s summary TTL, and compact trajectoryVerbosity:2');
    assert.ok(storeSrc.includes('updatedAt < 4500') && storeSrc.includes('this.sessions.size > 32'), 'store must use 4.5s hot TTL and 32-session cap');
    assert.ok(delSrc.includes('budgetBytes=2*1024*1024') && delSrc.includes('refreshMs=15000'), 'delegated-usage must use 2 MiB budget and 15s refresh');
    assert.ok(bgStatSrc.includes('maxOldGenerationSizeMb:48'), 'background-statistics worker V8 cap must be 48 MB');
    assert.ok(bgWorkSrc.includes('++revisions>1') && bgWorkSrc.includes('sleep(8000)') && bgWorkSrc.includes('trajectoryVerbosity:2'), 'background-worker must cap active-session restarts to 1 with 8s backoff and verbosity 2');
    assert.ok(usageSrc.includes('maxOldGenerationSizeMb:32') && usageSrc.includes('livePollMs=3000') && usageSrc.includes('maxCandidates=10'), 'usage worker V8 cap must be 32 MB, live poll 3s, and maxCandidates 10');
    assert.ok(thoughtSrc.includes('opts.maxCacheEntries || 400'), 'thought-translator in-memory cache default must be capped at 400');
    assert.equal((telemetrySrc.match(/includeMessages:\s*false/g) || []).length >= 2, true, 'telemetry-service.mjs generator metadata calls must pass includeMessages:false');

    // 2b) TrajectoryJson zero-allocation discard fast-path preserves strict JSON validation
    const { TrajectoryJson } = await import('../vendor/pulse-dashboard/sidecars/panel/trajectory-json.mjs');
    const tj = new TrajectoryJson();
    tj.write('{"steps":[{"type":"PLANNER_RESPONSE","hugeDroppedBlob":"abc\\n\\u0041\\"def\\\\ghi","metadata":{"startedAt":"2026-11-20T00:00:00Z"}}]}');
    const parsedTj = tj.end();
    assert.equal(parsedTj.steps[0].type, 'PLANNER_RESPONSE');
    assert.equal(parsedTj.steps[0].hugeDroppedBlob, undefined);
    assert.equal(parsedTj.steps[0].metadata.startedAt, '2026-11-20T00:00:00Z');
    assert.throws(() => {
      const bad = new TrajectoryJson();
      bad.write('{"steps":[{"hugeDroppedBlob":"bad\nnewline"}]}');
    }, 'discard fast-path must still reject unescaped control chars');
    assert.throws(() => {
      const bad2 = new TrajectoryJson();
      bad2.write('{"steps":[{"hugeDroppedBlob":"bad\\x20escape"}]}');
    }, 'discard fast-path must still reject invalid escape sequences');
    assert.throws(() => {
      const bad3 = new TrajectoryJson();
      bad3.write('{"steps":[{"hugeDroppedBlob":"bad\\u123Z"}]}');
    }, 'discard fast-path must still reject invalid unicode escapes');

    // 3) PrismDaemon skips compiling disabled telemetry & deferred on-demand settings on boot, and releases idle telemetry
    const daemon = Object.create(PrismDaemon.prototype);
    daemon.rootDir = ROOT;
    daemon._readCdpFileSig = () => null;
    let telemetryBuildCalls = 0;
    let settingsBuildCalls = 0;
    daemon.cdp = {
      readConfig: () => ({ telemetryModule: 'off' }),
      buildInjectExpression: () => 'main',
      buildTelemetryExpression: () => { telemetryBuildCalls++; return 'tel'; },
      buildTelemetryChannelExpression: () => { telemetryBuildCalls++; return 'tel'; },
      buildSettingsChannelExpression: () => { settingsBuildCalls++; return 'set'; },
    };
    daemon.rebuildBundle();
    assert.equal(telemetryBuildCalls, 0, 'rebuildBundle must skip compiling telemetry-bar.js when telemetryModule is off');
    assert.equal(settingsBuildCalls, 0, 'rebuildBundle must defer on-demand settings channel compilation on boot');
    assert.equal(daemon.telemetryExpr, '');
    assert.equal(daemon.settingsExpr, '');

    let disposedCount = 0;
    daemon._lazyStore = { dispose() { disposedCount++; }, client: { dispose() { disposedCount++; } } };
    daemon._lazyUsage = { dispose() { disposedCount++; } };
    daemon._lazyLsClient = daemon._lazyStore.client;
    daemon._backendSummariesCache = { list: [], byId: new Map() };
    daemon._lastTelemetryActivityAt = Date.now() - 200000;
    assert.equal(daemon._releaseIdleTelemetry(false), true, 'idle telemetry must release after 120s inactivity');
    assert.equal(disposedCount, 2, 'idle release must dispose usage & store once without double-disposing shared client');
    assert.equal(daemon._lazyStore, null);
    assert.equal(daemon._lazyUsage, null);
    assert.equal(daemon._lazyLsClient, null);
    assert.equal(daemon._backendSummariesCache, null);
  });

  test('perf guard 18: v2.38 retired sidebar-studio stays pruned and telemetry-bar enforces zero-quota-polling, zero-innerHTML, and throttled dom-bus subscription', () => {
    const cdp = require(path.join(ROOT, 'cdp.js'));
    assert.equal(cdp.findChannel('sidebar'), null, 'Retired sidebar channel must not be registered in CHANNEL_REGISTRY');
    assert.equal(cdp.CHANNEL_REGISTRY.length, 12, 'CHANNEL_REGISTRY must contain strictly 12 on-demand channels in v2.38');
    assert.equal(fs.existsSync(path.join(ROOT, 'vendor', 'sidebar-studio')), false, 'Retired vendor/sidebar-studio directory must remain removed');

    const tbSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'pulse-dashboard', 'telemetry-bar.js'), 'utf8');
    assert.ok(tbSrc.includes('includeQuota') && tbSrc.includes('isClassicStyle() && classicCard?.isOpen?.()'), 'telemetry-bar must only fetch quota on-demand when classic card is open (0 background quota polling)');
    assert.ok(tbSrc.includes('includeConversations: false'), 'telemetry-bar must skip full conversation listing');
    assert.equal(/\.(?:innerHTML|outerHTML|insertAdjacentHTML)\b/.test(tbSrc), false, 'telemetry-bar must use 0 HTML sinks');
    assert.ok(tbSrc.includes("bus.subscribe('telemetry-bar'") && tbSrc.includes('throttleMs: 250'), 'telemetry-bar must reuse dom-bus with 250ms throttling');
  });

  test('perf guard 19: conversation-archive safely moves finished subagent DB+WAL+SHM bundles, refuses while language_server runs, restores losslessly, and keeps default bundle < 670 KiB', async () => {
    const os = await import('node:os');
    const arch = await import('../sidecars/daemon/conversation-archive.mjs');
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-arch-'));
    try {
      const convDir = path.join(tmpRoot, 'conversations');
      const archiveDir = path.join(tmpRoot, 'conversations_archive');
      fs.mkdirSync(convDir, { recursive: true });

      const subOldId = '11111111-1111-4111-8111-111111111111';
      const subRunningId = '22222222-2222-4222-8222-222222222222';
      const mainId = '33333333-3333-4333-8333-333333333333';
      const oldTime = new Date(Date.now() - 12 * 3600000);

      for (const [fn, content] of [
        [`${subOldId}.db`, 'sub-old-db-bytes'],
        [`${subOldId}.db-wal`, 'sub-old-wal'],
        [`${subOldId}.db-shm`, 'sub-old-shm'],
        [`${subRunningId}.db`, 'sub-running-db'],
        [`${mainId}.db`, 'main-db-precious'],
      ]) {
        const fp = path.join(convDir, fn);
        fs.writeFileSync(fp, content, 'utf8');
        fs.utimesSync(fp, oldTime, oldTime);
      }

      // 1) Fail-closed without catalog index
      const noIdx = arch.archiveConversations({ convDir, archiveDir, checkRunning: () => false });
      assert.equal(noIdx.ok, false);
      assert.equal(noIdx.code, 'NO_CATALOG_INDEX');

      // 2) Save catalog index with authoritative lastModifiedTime (even if .db-shm was just touched on startup)
      fs.utimesSync(path.join(convDir, `${subOldId}.db-shm`), new Date(), new Date());
      arch.saveCatalogIndex(archiveDir, {
        [subOldId]: {
          status: 'CASCADE_RUN_STATUS_IDLE',
          stepCount: 120,
          lastModifiedTime: oldTime.toISOString(),
          trajectoryMetadata: { parentConversationId: mainId },
        },
        [subRunningId]: { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 5, trajectoryMetadata: { parentConversationId: mainId } },
        [mainId]: { summary: 'Main Task', status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 300, trajectoryMetadata: {} },
      });
      const scan = arch.scanConversationStorage({ convDir, archiveDir, subagentMaxAgeHours: 6 });
      assert.equal(scan.mainCount, 1);
      assert.equal(scan.subagentCount, 2);
      assert.equal(scan.archivableSubagentCount, 1, 'only finished subagent exceeding age threshold is archivable');

      // 3) Must refuse to move files while language_server is running
      const blocked = arch.archiveConversations({ convDir, archiveDir, subagentMaxAgeHours: 6, checkRunning: () => true });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.code, 'LANGUAGE_SERVER_RUNNING');
      assert.equal(fs.existsSync(path.join(convDir, `${subOldId}.db`)), true);

      // 4) Archive cleanly when language_server is stopped: moves db+wal+shm atomically, preserves main & running subagent
      const moved = arch.archiveConversations({ convDir, archiveDir, subagentMaxAgeHours: 6, checkRunning: () => false });
      assert.equal(moved.ok, true);
      assert.equal(moved.movedCount, 1);
      assert.equal(fs.existsSync(path.join(convDir, `${subOldId}.db`)), false);
      assert.equal(fs.existsSync(path.join(convDir, `${subOldId}.db-wal`)), false);
      assert.equal(fs.existsSync(path.join(convDir, `${subOldId}.db-shm`)), false);
      assert.equal(fs.existsSync(path.join(convDir, `${mainId}.db`)), true, 'main conversation must never be moved in subagents mode');
      assert.equal(fs.existsSync(path.join(convDir, `${subRunningId}.db`)), true, 'running subagent must never be moved');
      assert.equal(fs.existsSync(path.join(moved.batchDir, 'manifest.json')), true);

      // 5) Restore losslessly
      const restored = arch.restoreArchiveBatch({ convDir, archiveDir, batchName: 'latest', checkRunning: () => false });
      assert.equal(restored.ok, true);
      assert.equal(restored.restoredCount, 1);
      assert.equal(fs.readFileSync(path.join(convDir, `${subOldId}.db`), 'utf8'), 'sub-old-db-bytes');
      assert.equal(fs.readFileSync(path.join(convDir, `${subOldId}.db-wal`), 'utf8'), 'sub-old-wal');
      assert.equal(fs.readFileSync(path.join(convDir, `${subOldId}.db-shm`), 'utf8'), 'sub-old-shm');

      // 5b) Crash recovery: batch directory missing manifest.json is still discovered & restorable
      const orphanBatch = path.join(archiveDir, 'batch-2026-11-20T00-00-00-deadbeef');
      fs.mkdirSync(orphanBatch, { recursive: true });
      const orphanId = '44444444-4444-4444-8444-444444444444';
      fs.writeFileSync(path.join(orphanBatch, `${orphanId}.db`), 'orphan-crash-db', 'utf8');
      const batches = arch.listArchiveBatches(archiveDir);
      assert.ok(batches.some((b) => b.batchName === 'batch-2026-11-20T00-00-00-deadbeef' && b.status === 'recovered-no-manifest'));
      const recRes = arch.restoreArchiveBatch({ convDir, archiveDir, batchName: 'batch-2026-11-20T00-00-00-deadbeef', checkRunning: () => false });
      assert.equal(recRes.ok, true);
      assert.equal(recRes.restoredCount, 1);
      assert.equal(fs.readFileSync(path.join(convDir, `${orphanId}.db`), 'utf8'), 'orphan-crash-db');

      // 6) Helper scripts generation, fail-closed checkRunning error & shell injection rejection
      const checkErrBlocked = arch.archiveConversations({
        convDir,
        archiveDir,
        subagentMaxAgeHours: 6,
        checkRunning: () => { throw new Error('tasklist unavailable'); },
      });
      assert.equal(checkErrBlocked.ok, false);
      assert.equal(checkErrBlocked.code, 'LANGUAGE_SERVER_RUNNING', 'checkRunning throwing must fail-closed');
      assert.throws(() => {
        arch.writeHelperScripts({ scriptPath: 'C:\\bad&calc\\script.mjs', archiveDir });
      }, 'writeHelperScripts must reject shell metacharacters');
      const helpers = arch.writeHelperScripts({
        scriptPath: path.join(ROOT, 'sidecars', 'daemon', 'conversation-archive.mjs'),
        archiveDir,
      });
      assert.ok(fs.existsSync(helpers.archiveScriptPath) && fs.existsSync(helpers.restoreScriptPath));
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test('perf guard 20: Host Turbo alert.css dedup+restore, async img, hidden sidecar iframe skip, blur 1.2s pause / 0ms wake, idle fxCanvas 0x0 reclamation, and bundle < 690 KiB', () => {
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const enhancerMod = require(path.join(ROOT, 'src/frontend/host-workbench-enhancer.js'));
    const rig = require(path.join(ROOT, 'src/frontend/dual-mascot-rig.js'));

    // 1) Hard size budget: default bundle < 690 KiB (706,560 B) / <= 704,000 B & telemetry-bar.js < 31,000 B
    const defaultExpr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
    const bundleBytes = Buffer.byteLength(defaultExpr, 'utf8');
    assert.ok(bundleBytes < 690 * 1024, `Default bundle must stay < 690 KiB (706560 B), got ${bundleBytes} B`);
    const tbBytes = fs.statSync(path.join(ROOT, 'vendor', 'pulse-dashboard', 'telemetry-bar.js')).size;
    assert.ok(tbBytes < 31000, `telemetry-bar.js must stay < 31000 B, got ${tbBytes} B`);

    // 2) CSS guards (T2/T3/T4/T5): hidden dot animation:none, valid blur pause (no pseudo-elements inside :is()), iframe contain:strict, safe pre/table contain
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(
      css.includes('[data-agent-state-dot]:nth-child(n+2){display:none !important;animation:none !important;}'),
      'Hidden status spinner dots must clear native animation'
    );
    assert.ok(css.includes('iframe[src^="plugin://"]{contain:strict;'), 'plugin:// sidecar iframes must have contain:strict');
    assert.match(
      css,
      /pre:not\(\[data-ag-cs-rich-pre="1"\]\),pre>div:is\(\.border,\.bg-muted\)>div:nth-child\(2\),\.agy-md-table\.md-table-frame,table:not\(\.md-table-el\)\)\{contain:layout style;?\}/,
      'Read-only code bodies and Markdown tables must have safe contain:layout style without contain:paint'
    );
    const blurRuleMatch = css.match(/html\[data-ag-cs-style\]\[data-ag-cs-blur-p="1"\]\{[^\n]+\}/);
    assert.ok(blurRuleMatch, 'style.css must define performance/eco-decoupled data-ag-cs-blur-p="1" animation pause rule');
    assert.equal(
      css.includes('data-ag-cs-win-blur'),
      false,
      'style.css must not match raw data-ag-cs-win-blur directly so default mode blur causes 0 full-tree style recalc'
    );
    const uiSrcPre = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.ok(
      uiSrcPre.includes("tA(h, 'data-ag-cs-blur-p', normPerfMode(cfg.performanceMode) === 'performance' && ha(h, BLUR_ATTR))"),
      'ui-runtime.js must gate data-ag-cs-blur-p strictly to performance/eco modes for window-blur so default mode stays alive'
    );
    assert.ok(
      blurRuleMatch[0].includes('animation-play-state:paused !important;') &&
        blurRuleMatch[0].includes('[data-testid="status-loading-spinner"]::before') &&
        blurRuleMatch[0].includes('.shimmer-text-mask') &&
        blurRuleMatch[0].includes('.shimmer-text-content'),
      'Performance/eco window-blur rule must pause spinner, dot, and shimmer animations'
    );
    assert.equal(/:is\([^)]*::(?:before|after)/.test(blurRuleMatch[0]), false, 'Pseudo-elements must never be placed inside :is()');

    // 3) Live runtime test for T1 (alert.css dedup + lossless restore without removing React nodes), T2 (async img), and T5 (1.2s blur / 0ms focus wake)
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    function mkEl(tag, attrs = {}) {
      const attrMap = new Map(Object.entries(attrs));
      const el = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        parentElement: null,
        parentNode: null,
        children: [],
        childNodes: [],
        isConnected: true,
        disabled: false,
        sheet: tag === 'style' ? { disabled: false } : undefined,
        style: { setProperty() {}, removeProperty() {} },
        textContent: '',
        get id() { return attrMap.get('id') || ''; },
        set id(v) { if (v) attrMap.set('id', String(v)); else attrMap.delete('id'); },
        get className() { return attrMap.get('class') || ''; },
        set className(v) { if (v) attrMap.set('class', String(v)); else attrMap.delete('class'); },
        classList: { add() {}, remove() {}, contains: () => false },
        getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
        setAttribute: (k, v) => attrMap.set(k, String(v)),
        hasAttribute: (k) => attrMap.has(k),
        removeAttribute: (k) => attrMap.delete(k),
        appendChild(ch) {
          ch.parentElement = this;
          ch.parentNode = this;
          this.children.push(ch);
          this.childNodes.push(ch);
          return ch;
        },
        remove() {
          const p = this.parentNode;
          if (!p) return;
          const i = p.children.indexOf(this);
          if (i >= 0) p.children.splice(i, 1);
          const j = p.childNodes.indexOf(this);
          if (j >= 0) p.childNodes.splice(j, 1);
          this.parentElement = null;
          this.parentNode = null;
          this.isConnected = false;
        },
        closest(sel) {
          let cur = this;
          while (cur) {
            if (sel === '[data-prism-ignore]' && cur.hasAttribute('data-prism-ignore')) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        contains(o) {
          let cur = o;
          while (cur) {
            if (cur === this) return true;
            cur = cur.parentNode;
          }
          return false;
        },
        querySelectorAll(sel) {
          const out = [];
          const walk = (n) => {
            for (const c of n.children) {
              let hit = false;
              if (sel === 'style:not([id]):not([data-ag-turbo-dedup])') {
                hit = c.tagName === 'STYLE' && !c.id && !c.hasAttribute('data-ag-turbo-dedup');
              } else if (sel === 'img:not([data-ag-turbo-img])') {
                hit = c.tagName === 'IMG' && !c.hasAttribute('data-ag-turbo-img');
              } else if (sel === 'style[data-ag-turbo-dedup]') {
                hit = c.tagName === 'STYLE' && c.hasAttribute('data-ag-turbo-dedup');
              } else if (sel === 'img[data-ag-turbo-img]') {
                hit = c.tagName === 'IMG' && c.hasAttribute('data-ag-turbo-img');
              }
              if (hit) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
        addEventListener() {},
        removeEventListener() {},
      };
      return el;
    }

    const html = mkEl('html');
    const head = mkEl('head');
    const body = mkEl('body');
    html.appendChild(head);
    html.appendChild(body);

    const bubble = mkEl('div');
    body.appendChild(bubble);
    const alertCss = '/* Copied from remark-github-blockquote-alert/alert.css */\n.markdown-alert{padding:8px;}';
    const dupStyles = [mkEl('style'), mkEl('style'), mkEl('style')];
    for (const s of dupStyles) { s.textContent = alertCss; bubble.appendChild(s); }
    const keepStyle = mkEl('style', { id: 'keep-style' });
    keepStyle.textContent = alertCss;
    head.appendChild(keepStyle);

    const imgNormal = mkEl('img', { src: 'icon.svg' });
    const imgIgnored = mkEl('img', { src: 'raw.png', 'data-prism-ignore': '1' });
    bubble.appendChild(imgNormal);
    bubble.appendChild(imgIgnored);

    const winListeners = new Map();
    const docListeners = new Map();
    const timers = new Map();
    let nextTid = 1;
    let hasFocusVal = true;

    const doc = {
      documentElement: html,
      head,
      body,
      hidden: false,
      hasFocus: () => hasFocusVal,
      createElement: (t) => mkEl(t),
      getElementById(id) {
        const find = (n) => {
          if (n.id === id) return n;
          for (const c of n.children) { const r = find(c); if (r) return r; }
          return null;
        };
        return find(html);
      },
      querySelectorAll: (sel) => html.querySelectorAll(sel),
      querySelector: (sel) => html.querySelector(sel),
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    };
    const win = {
      location: { pathname: '/chat' },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
      dispatch(type, ev = {}) {
        for (const fn of Array.from(winListeners.get(type) || [])) fn(ev);
      },
    };
    class MockMO {
      observe() {}
      disconnect() {}
      takeRecords() { return []; }
    }
    const sbUi = {
      window: win,
      document: doc,
      location: win.location,
      localStorage: win.localStorage,
      MutationObserver: MockMO,
      performance: { now: () => 1000 },
      setTimeout: (fn, ms) => { const id = nextTid++; timers.set(id, { fn, ms }); return id; },
      clearTimeout: (id) => { timers.delete(id); },
      setInterval: () => 9999,
      clearInterval: () => {},
      requestAnimationFrame: (fn) => { const id = nextTid++; timers.set(id, { fn, ms: 16 }); return id; },
      cancelAnimationFrame: (id) => { timers.delete(id); },
      console,
      Set, Map, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
    };
    sbUi.globalThis = sbUi;
    vm.runInNewContext(uiSrc, sbUi);
    sbUi.__agCsUiMain({}, { version: '1.0.6', codeHash: 'test' });

    // Verify T1: 1 singleton hoisted in head, all 3 duplicate bubble styles kept in React DOM but disabled=true
    const singleton = doc.getElementById('ag-prism-host-alert-css');
    assert.ok(singleton && singleton.parentNode === head, 'Singleton alert.css style must be hoisted into <head>');
    assert.equal(singleton.textContent, alertCss);
    for (const s of dupStyles) {
      assert.equal(s.parentNode, bubble, 'Duplicate <style> must NEVER be removed from React DOM tree');
      assert.equal(s.disabled, true, 'Duplicate <style> must be disabled=true');
      assert.equal(s.sheet.disabled, true, 'Duplicate style.sheet must be disabled=true');
      assert.equal(s.getAttribute('data-ag-turbo-dedup'), '1');
    }
    assert.equal(keepStyle.disabled, false, 'Styles with an id must never be deduplicated');

    // Verify T2: <img> gets async decoding & lazy loading; data-prism-ignore is skipped
    assert.equal(imgNormal.decoding, 'async');
    assert.equal(imgNormal.getAttribute('decoding'), 'async');
    assert.equal(imgNormal.getAttribute('loading'), 'lazy');
    assert.equal(imgIgnored.getAttribute('decoding'), null, '[data-prism-ignore] images must be skipped');

    // Verify T5: blur sets data-ag-cs-win-blur="1" after 1200ms debounce, focus wakes in 0ms
    const fireBlurTimers = () => {
      const entries = [...timers.entries()].filter(([, t]) => t.ms === 1200);
      for (const [id, t] of entries) {
        timers.delete(id);
        t.fn();
      }
      return entries.length;
    };
    hasFocusVal = false;
    win.dispatch('blur');
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), null, 'Must not blur-pause immediately before 1200ms debounce');
    assert.equal(fireBlurTimers(), 1, 'Expected one 1200ms window blur debounce timer');
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), '1', 'Window blur > 1200ms must set data-ag-cs-win-blur="1"');

    hasFocusVal = true;
    win.dispatch('focus');
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), null, 'Window focus must clear data-ag-cs-win-blur in 0ms');

    // Blur cancelled by quick focus before 1200ms must leave no pending timer
    hasFocusVal = false;
    win.dispatch('blur');
    win.dispatch('focus');
    assert.equal([...timers.values()].filter((t) => t.ms === 1200).length, 0, 'Focus before 1200ms must cancel pending blur timer');

    // Pointer passing over an unfocused window wakes in 0ms and re-arms 1200ms sleep if still unfocused
    hasFocusVal = false;
    win.dispatch('blur');
    fireBlurTimers();
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), '1');
    win.dispatch('pointermove', { clientX: 10, clientY: 10 });
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), null, 'pointermove must wake blur immediately in 0ms');
    assert.equal([...timers.values()].filter((t) => t.ms === 1200).length, 1, 'unfocused pointermove wake must re-arm 1200ms blur timer');
    fireBlurTimers();
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), '1', 're-armed blur timer must return unfocused window to low-power pause');

    // Verify initial-blur boot: if window is already unfocused on mount, onWinBlur arms automatically
    assert.ok(uiSrc.includes("if (typeof document.hasFocus === 'function' && !document.hasFocus()) onWinBlur();"), 'startLifecycle must arm blur timer when mounted while already unfocused');

    // Verify destroy() restores 100% of deduped styles and removes singleton & blur listeners
    hasFocusVal = false;
    win.dispatch('blur');
    fireBlurTimers();
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), '1');
    win.__agPrism.destroy();
    assert.equal(doc.getElementById('ag-prism-host-alert-css'), null, 'destroy() must remove singleton alert.css');
    for (const s of dupStyles) {
      assert.equal(s.disabled, false, 'destroy() must restore duplicate <style> disabled=false');
      assert.equal(s.sheet.disabled, false);
      assert.equal(s.hasAttribute('data-ag-turbo-dedup'), false);
    }
    assert.equal(html.hasAttribute('data-ag-cs-win-blur'), false, 'destroy() must remove data-ag-cs-win-blur');
    assert.equal((winListeners.get('blur') || new Set()).size, 0, 'destroy() must unbind window blur listener');
    assert.equal((winListeners.get('focus') || new Set()).size, 0, 'destroy() must unbind window focus listener');

    // 4) T3: Hidden 0x0 sidecar iframe skips theme sampling & postMessage, then hydrates immediately on ResizeObserver reveal
    let roCallback = null;
    let hiddenRect = { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
    const hiddenMsgs = [];
    const hiddenIframe = mkEl('iframe', { 'data-testid': 'sidecar-iframe', src: 'plugin://swarm--swarm_board/' });
    hiddenIframe.getBoundingClientRect = () => ({ ...hiddenRect });
    hiddenIframe.contentWindow = { postMessage: (msg) => hiddenMsgs.push(msg) };
    const enhHtml = mkEl('html', { 'data-ag-cs-style': '1', 'data-ag-cs-theme': 'dark', 'data-ag-cs-palette': 'obsidian' });
    const enhBody = mkEl('body');
    enhHtml.appendChild(enhBody);
    enhBody.appendChild(hiddenIframe);
    const enhDoc = {
      documentElement: enhHtml,
      body: enhBody,
      querySelectorAll: (sel) => (sel.includes('sidecar-iframe') ? [hiddenIframe] : []),
      querySelector: () => null,
    };
    const enhWin = {
      innerHeight: 900,
      getComputedStyle: () => ({ getPropertyValue: (k) => (k === '--background' ? '#0B0B0E' : k === 'color-scheme' ? 'dark' : '') }),
      ResizeObserver: class {
        constructor(cb) { roCallback = cb; }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      addEventListener() {},
      removeEventListener() {},
    };
    const enhCtl = enhancerMod.createHostEnhancerController({ doc: enhDoc, win: enhWin, getLang: () => 'zh-CN' });
    enhCtl.sync();
    assert.equal(hiddenMsgs.length, 0, 'Hidden 0x0 sidecar iframe must receive 0 postMessages');
    assert.equal(enhCtl.getDebugState().themeSampleCount, 0, 'All-hidden sidecar iframes must skip getComputedStyle');

    hiddenRect = { left: 0, top: 0, width: 480, height: 700, right: 480, bottom: 700 };
    assert.equal(typeof roCallback, 'function', 'Host enhancer must attach ResizeObserver to sidecar iframes');
    roCallback([{ target: hiddenIframe, contentRect: { width: 480, height: 700 } }]);
    assert.equal(hiddenMsgs.length, 1, 'Revealing hidden sidecar iframe must push theme-change immediately');
    enhCtl.destroy();

    // 5) T6: dual-mascot-rig fxCanvas starts 0x0 (display:none), allocates during chromaResonance sparks, and shrinks back to 0x0
    const hostChildren = [];
    const makeRigEl = (tag) => {
      const el = {
        tagName: String(tag).toUpperCase(),
        className: '',
        width: 300,
        height: 150,
        clientWidth: 640,
        style: { display: '', width: '', height: '', transform: '' },
        children: [],
        dataset: {},
        setAttribute() {},
        getAttribute: () => null,
        appendChild(ch) { this.children.push(ch); ch.parentNode = this; return ch; },
        remove() {},
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 48, right: 640, bottom: 48 }),
        getContext: () => ({
          save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, drawImage() {},
          setTransform() {}, clearRect() {}, fillRect() {},
          imageSmoothingEnabled: false, fillStyle: '', globalAlpha: 1,
        }),
      };
      return el;
    };
    const rigHost = makeRigEl('div');
    rigHost.appendChild = (ch) => { hostChildren.push(ch); rigHost.children.push(ch); ch.parentNode = rigHost; return ch; };
    const rigWin = {
      devicePixelRatio: 1,
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
    };
    const rigDoc = {
      hidden: false,
      defaultView: rigWin,
      createElement: (t) => { const e = makeRigEl(t); e.ownerDocument = rigDoc; return e; },
      addEventListener() {},
      removeEventListener() {},
    };
    rigHost.ownerDocument = rigDoc;
    let rigTickFn = null;
    const origSetInt = globalThis.setInterval;
    const origClrInt = globalThis.clearInterval;
    const origSetTo = globalThis.setTimeout;
    const origClrTo = globalThis.clearTimeout;
    globalThis.setInterval = (fn) => { rigTickFn = fn; return 1; };
    globalThis.clearInterval = () => {};
    globalThis.setTimeout = () => 1;
    globalThis.clearTimeout = () => {};
    const rigStage = rig.mountDualMascotStage(rigHost, {
      miniPileEnabled: true,
      reducedMotion: false,
    });
    try {
      const fxCanvas = hostChildren.find((c) => c.className === 'ag-v2-chroma-fx');
      assert.ok(fxCanvas, 'Expected ag-v2-chroma-fx canvas');
      assert.equal(fxCanvas.width, 0, 'Idle fxCanvas must start with width=0 (no default 300x150 GPU texture)');
      assert.equal(fxCanvas.height, 0, 'Idle fxCanvas must start with height=0');
      assert.equal(fxCanvas.style.display, 'none', 'Idle fxCanvas must be display:none');

      // Trigger 3-stage chromaResonance burst -> fxCanvas allocates dynamically
      rigStage.stackOnto('cowboy', 'clawd');
      rigStage.stackOnto('cat', 'cowboy');
      rigStage.notify('model-shift');
      rigStage.notify('code-copied');
      for (let i = 0; i < 4; i++) rigStage.poke('cat');
      assert.equal(rigStage.getLayoutSnapshot().chromaResonance.active, true);
      assert.ok(typeof rigTickFn === 'function', 'Mascot heartbeat must be scheduled');
      rigTickFn();
      assert.ok(fxCanvas.width > 0 && fxCanvas.height > 0, 'Active chroma burst must allocate fxCanvas on demand');
      assert.equal(fxCanvas.style.display, '', 'Active chroma burst must show fxCanvas');

      // Toggle chromaResonance off and step ticks until trailing sparks fade -> fxCanvas reclaims back to 0x0 + display:none
      for (let i = 0; i < 4; i++) rigStage.poke('cat');
      assert.equal(rigStage.getLayoutSnapshot().chromaResonance.active, false);
      for (let k = 0; k < 40; k++) rigTickFn();
      assert.equal(rigStage.getLayoutSnapshot().chromaResonance.sparkCount, 0);
      assert.equal(fxCanvas.width, 0, 'fxCanvas must reclaim to width=0 once sparks end');
      assert.equal(fxCanvas.height, 0, 'fxCanvas must reclaim to height=0 once sparks end');
      assert.equal(fxCanvas.style.display, 'none', 'fxCanvas must return to display:none once sparks end');
    } finally {
      rigStage.dispose();
      globalThis.setInterval = origSetInt;
      globalThis.clearInterval = origClrInt;
      globalThis.setTimeout = origSetTo;
      globalThis.clearTimeout = origClrTo;
    }
  });

  test('perf guard 21: Issues #2/#3/#5/#7/#8 + PR #6 + #35 queued-message 3-gears fix + #36 external zh coexistence & bundle <= 704KB', () => {
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const mgc = require(path.join(ROOT, 'src/frontend/model-glyph-crystal.js'));
    const scMod = require(path.join(ROOT, 'src/frontend/stream-choreography.js'));
    const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
    const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
    const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
    const uiMainFactory = require(path.join(ROOT, 'src/frontend/ui-runtime.js'));
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');

    // 1) CSS & REMOVE_EXPRESSION hygiene: 0 :has(), 0 non-ASCII, smooth GPU animations, perf/off backdrop-filter:none, fold-body contain:layout style, Issue #8 scrollbar fix
    assert.equal((css.match(/:has\(/g) || []).length, 0, 'style.css must contain zero :has() selectors');
    assert.equal(Array.from(css).some((ch) => ch.charCodeAt(0) > 0x7f), false, 'style.css must contain zero non-ASCII characters');
    assert.ok(css.includes('ag-cs-spark-orbit 2.4s ease-in-out infinite'), 'W7: spark orbit must use smooth ease-in-out');
    assert.ok(css.includes('ag-cs-orbit-spin 2.4s linear infinite'), 'W7: spinner orbit must use smooth linear');
    assert.ok(css.includes('ag-cs-comet-tip 1.1s ease-in-out infinite'), 'W7: streaming comet tip must use smooth ease-in-out');
    assert.ok(
      /html\[data-ag-cs-style\]:not\(#_\):is\(\[data-ag-cs-perf-mode="performance"\],\[data-ag-cs-motion="off"\][^\n]*backdrop-filter:none\s*!important/.test(css),
      'W7: performance & motion=off must disable backdrop-filter on overlays without transient scroll/stream flicker'
    );
    assert.ok(
      css.includes('& .ag-cs-settings-fold-body{display:none;') && /contain:layout style;?\}/.test(css),
      'Issue #3: .ag-cs-settings-fold-body must use display:none + contain:layout style instead of max-height transition'
    );
    assert.ok(
      css.includes('& div[role="dialog"]:not(.agy-overlay){animation:ag-cs-subtle-in'),
      'Issue #3: plain dialogs must use lightweight ag-cs-subtle-in'
    );
    assert.equal(css.includes(',[data-testid="autoscroll-viewport"],'), false, 'Issue #8: scrollbar rule must exclude autoscroll-viewport');
    assert.equal(css.includes('scrollbar-width:thin'), false, 'Issue #8: scrollbar rule must omit scrollbar-width:thin so ::-webkit-scrollbar stays active on Windows');
    for (const attr of ['data-ag-cs-model-menu', 'data-ag-cs-aux-dual', 'data-ag-cs-model-overlay']) {
      assert.ok(cdp.REMOVE_EXPRESSION.includes(attr) || cdp.REMOVE_EXPRESSION.includes(attr.replace('data-ag-cs-', '')), `REMOVE_EXPRESSION must clean ${attr}`);
    }

    // 2) Issue #3: stream-choreography measureNewLensOverlays() must NOT measure div[role="dialog"]
    let dialogRectReads = 0;
    const prevDoc = globalThis.document;
    globalThis.document = {
      documentElement: { getAttribute: () => 'ultra' },
      querySelectorAll: (sel) => {
        assert.equal(sel.includes('role="dialog"'), false, 'measureNewLensOverlays selector must omit div[role="dialog"]');
        if (sel.includes('.agy-overlay')) return [];
        return [{ getBoundingClientRect: () => { dialogRectReads += 1; return { left: 0, top: 0, width: 400, height: 300 }; } }];
      },
    };
    try {
      const scCtl = scMod.createStreamChoreographyController({ isDestroyed: () => false, isMotionStandardOrUltra: () => true });
      assert.equal(scCtl.measureNewLensOverlays().length, 0);
      assert.equal(dialogRectReads, 0);
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    }

    // 3) #36 External zh effort suffix normalization in model-glyph-crystal
    assert.deepEqual(mgc.parseModelLabelInfo('Claude Opus 4.6 (高思考)'), { brand: 'claude', tier: 'high', isOrchestrator: false, camp: 'claude' });
    assert.deepEqual(mgc.parseModelLabelInfo('Gemini 3.1 Pro（中等）'), { brand: 'gemini', tier: 'medium', isOrchestrator: false, camp: 'gemini' });
    assert.deepEqual(mgc.parseModelLabelInfo('GPT-5.2 (低)'), { brand: 'openai', tier: 'low', isOrchestrator: false, camp: 'gemini' });
    assert.equal(mgc.parseModelLabelInfo('Orchestrator (自动)').isOrchestrator, true);

    // 4) Live VM check for Issue #5 aux-pane-split guard, #35 queued-message 3-gears fix, #36 external zh UI skip, and Issue #7 zero 600-btn rescan & Read-then-Write settings click
    let moCb = null;
    let totalRectReads = 0;
    const makeDomNode = (tag, attrs = {}) => {
      const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      const clsSet = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
      const node = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        id: attrs.id || '',
        className: attrs.class || '',
        textContent: '',
        innerHTML: '',
        hidden: false,
        disabled: false,
        isConnected: true,
        parentElement: null,
        parentNode: null,
        children: [],
        childNodes: [],
        style: {
          display: '',
          width: '',
          opacity: '',
          setProperty(k, v) { this[k] = v; },
          removeProperty(k) { delete this[k]; },
          getPropertyValue(k) { return this[k] || ''; },
        },
        classList: {
          add: (...cs) => { cs.forEach((c) => { clsSet.add(c); }); },
          remove: (...cs) => { cs.forEach((c) => { clsSet.delete(c); }); },
          contains: (c) => clsSet.has(c),
          toggle: (c, f) => (f ? clsSet.add(c) : clsSet.delete(c)),
        },
        _listeners: new Map(),
        addEventListener(ev, fn) {
          if (!this._listeners.has(ev)) this._listeners.set(ev, []);
          this._listeners.get(ev).push(fn);
        },
        removeEventListener() {},
        click() {
          const ls = this._listeners.get('click') || [];
          const ev = { type: 'click', target: this, stopPropagation() {}, preventDefault() {} };
          for (const fn of ls) fn(ev);
        },
        getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
        setAttribute(k, v) {
          attrMap.set(k, String(v));
          if (k === 'id') this.id = String(v);
          if (k === 'class') {
            this.className = String(v);
            clsSet.clear();
            String(v).split(/\s+/).filter(Boolean).forEach((c) => { clsSet.add(c); });
          }
        },
        hasAttribute: (k) => attrMap.has(k),
        removeAttribute: (k) => attrMap.delete(k),
        appendChild(ch) {
          if (!ch) return ch;
          if (ch.parentElement && ch.parentElement !== this) {
            const idx = ch.parentElement.children.indexOf(ch);
            if (idx >= 0) ch.parentElement.children.splice(idx, 1);
          }
          ch.parentElement = ch.parentNode = this;
          if (!this.children.includes(ch)) this.children.push(ch);
          return ch;
        },
        insertBefore(ch, ref) {
          if (!ch) return ch;
          ch.parentElement = ch.parentNode = this;
          const idx = ref ? this.children.indexOf(ref) : -1;
          if (idx >= 0) this.children.splice(idx, 0, ch);
          else this.children.push(ch);
          return ch;
        },
        removeChild(ch) {
          const i = this.children.indexOf(ch);
          if (i >= 0) this.children.splice(i, 1);
          ch.parentElement = ch.parentNode = null;
          return ch;
        },
        remove() {
          this.parentElement?.removeChild(this);
        },
        get firstElementChild() { return this.children[0] || null; },
        get lastElementChild() { return this.children[this.children.length - 1] || null; },
        get firstChild() { return this.children[0] || null; },
        get childElementCount() { return this.children.length; },
        getBoundingClientRect() {
          totalRectReads += 1;
          return { left: 10, top: 10, width: 64, height: 26 };
        },
        matches(sel) {
          return sel.split(',').some((raw) => {
            const s = raw.trim();
            if (!s) return false;
            if (s.startsWith('#')) return this.id === s.slice(1);
            if (s === 'button') return this.tagName === 'BUTTON';
            if (s === 'svg') return this.tagName === 'SVG';
            if (s === 'h2') return this.tagName === 'H2';
            if (s === 'div.p-6') return this.tagName === 'DIV' && clsSet.has('p-6');
            if (s === 'div.space-y-2') return this.tagName === 'DIV' && clsSet.has('space-y-2');
            if (s === '[role="dialog"] h2') return this.tagName === 'H2' && Boolean(this.closest('[role="dialog"]'));
            if (s === 'button[data-ag-cs-key]') return this.tagName === 'BUTTON' && attrMap.has('data-ag-cs-key');
            if (s === 'button[data-ag-cs-preset]') return this.tagName === 'BUTTON' && attrMap.has('data-ag-cs-preset');
            const mBtnKey = s.match(/^button\[data-ag-cs-key="([^"]+)"\]$/);
            if (mBtnKey) return this.tagName === 'BUTTON' && attrMap.get('data-ag-cs-key') === mBtnKey[1];
            const mAttrVal = s.match(/^\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/);
            if (mAttrVal) return attrMap.get(mAttrVal[1]) === mAttrVal[2];
            const mAttrOnly = s.match(/^\[([a-zA-Z0-9_-]+)\]$/);
            if (mAttrOnly) return attrMap.has(mAttrOnly[1]);
            if (s.startsWith('.')) return clsSet.has(s.slice(1));
            return false;
          });
        },
        closest(sel) {
          let cur = this;
          while (cur) {
            if (cur.matches?.(sel)) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        querySelectorAll(sel) {
          const res = [];
          const walk = (n) => {
            for (const c of n.children) {
              if (c.matches(sel)) res.push(c);
              walk(c);
            }
          };
          walk(this);
          return res;
        },
        querySelector(sel) {
          return this.querySelectorAll(sel)[0] || null;
        },
      };
      return node;
    };

    const htmlEl = makeDomNode('html');
    const headEl = makeDomNode('head');
    const mainStyle = makeDomNode('style', { id: 'ag-prism-css' });
    headEl.appendChild(mainStyle);
    const bodyEl = makeDomNode('body', { class: 'dark' });
    htmlEl.appendChild(headEl);
    htmlEl.appendChild(bodyEl);

    // Aux split with 2 visible panes
    const auxSplit = makeDomNode('div', { 'data-testid': 'aux-pane-split' });
    const auxLeft = makeDomNode('div');
    const auxDivider = makeDomNode('div');
    const auxRight = makeDomNode('div');
    auxSplit.appendChild(auxLeft);
    auxSplit.appendChild(auxDivider);
    auxSplit.appendChild(auxRight);
    bodyEl.appendChild(auxSplit);

    // Queued messages 3 action buttons (#35) + external zh widget (#36) + real settings button
    const makeIconBtn = (attrs, svgCls) => {
      const b = makeDomNode('button', attrs);
      b.appendChild(makeDomNode('svg', { class: svgCls, width: '15' }));
      return b;
    };
    const qEdit = makeIconBtn({ 'aria-label': 'Edit queued message: 在设置里可选择模型与动效配置' }, 'lucide lucide-pencil');
    const qDel = makeIconBtn({ 'aria-label': 'Delete queued message: Check settings panel' }, 'lucide lucide-trash-2');
    const qSend = makeIconBtn({ 'aria-label': 'Send now: copy settings json' }, 'lucide lucide-send');
    const extZhBtn = makeIconBtn({ id: 'agy-theme-switcher', 'aria-label': '设置' }, '');
    const realSetBtn = makeIconBtn({ 'data-testid': 'settings-button', 'aria-label': 'Settings' }, 'lucide lucide-settings');
    for (const b of [qEdit, qDel, qSend, extZhBtn, realSetBtn]) bodyEl.appendChild(b);

    // Settings dialog
    const dlg = makeDomNode('div', { role: 'dialog' });
    const dlgBody = makeDomNode('div', { class: 'p-6' });
    const h2 = makeDomNode('h2');
    h2.textContent = '外观';
    const hostSec = makeDomNode('div', { class: 'space-y-2' });
    dlgBody.appendChild(h2);
    dlgBody.appendChild(hostSec);
    dlg.appendChild(dlgBody);
    bodyEl.appendChild(dlg);

    const storeMap = new Map([['ag-prism:settings-open', '1']]);
    const storageObj = {
      getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
      setItem: (k, v) => storeMap.set(k, String(v)),
      removeItem: (k) => storeMap.delete(k),
    };
    const findById = (root, id) => {
      if (root.id === id) return root;
      for (const c of root.children) {
        const f = findById(c, id);
        if (f) return f;
      }
      return null;
    };
    const fakeDoc = {
      documentElement: htmlEl,
      head: headEl,
      body: bodyEl,
      hidden: false,
      activeElement: null,
      hasFocus: () => true,
      createElement: (t) => makeDomNode(t),
      getElementById: (id) => findById(htmlEl, id),
      querySelector: (s) => htmlEl.querySelector(s),
      querySelectorAll: (s) => htmlEl.querySelectorAll(s),
      addEventListener() {},
      removeEventListener() {},
    };
    const rafQueue = [];
    const flushRaf = () => {
      while (rafQueue.length) rafQueue.shift()(16);
    };
    const sb = {
      document: fakeDoc,
      window: {
        document: fakeDoc,
        localStorage: storageObj,
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent() {},
      },
      localStorage: storageObj,
      navigator: { language: 'zh-CN' },
      location: { pathname: '/' },
      performance: { now: () => 100 },
      MutationObserver: class {
        constructor(cb) { if (!moCb) moCb = cb; }
        observe() {}
        disconnect() {}
        takeRecords() { return []; }
      },
      requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
      cancelAnimationFrame() {},
      setTimeout: () => 1,
      clearTimeout() {},
      setInterval: () => 1,
      clearInterval() {},
      __agCsI18nCore: i18nCore,
      __agCsLocales: i18nLocales,
      __agMotionEngine: { glideIndicator() {}, bindMicroInteractions: () => ({ unbind() {} }) },
      __agAnimatedIcons: { renderIcon: (name) => `<svg class="ag-anim-icon" data-icon="${name}"></svg>` },
      Set, WeakSet, Map, WeakMap, Array, Object, Number, Math, String, Boolean, JSON, Promise, Proxy,
    };
    sb.globalThis = sb;
    sb.window.globalThis = sb;

    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/frontend/settings-panel.js'), 'utf8'), sb);
    vm.runInNewContext(`(${uiMainFactory.toString()})(${JSON.stringify(cdp.DEFAULT_CONFIG)})`, sb);
    const api = sb.window.__agPrism;
    assert.ok(api, 'ui-runtime must initialize cleanly');

    // Verify Issue #5 aux-pane-split O(1) attribute guard
    assert.equal(auxSplit.getAttribute('data-ag-cs-aux-dual'), '1', 'Dual visible aux panes must receive data-ag-cs-aux-dual="1"');
    auxRight.hidden = true;
    api.sync();
    assert.equal(auxSplit.hasAttribute('data-ag-cs-aux-dual'), false, 'Collapsing right aux pane must clear data-ag-cs-aux-dual');

    // Verify #35 queued-message buttons & #36 external zh widget NEVER receive settings-gear
    assert.equal(qEdit.hasAttribute('data-ag-cs-icon-injected'), false, 'Queued message Edit button must NOT turn into settings-gear');
    assert.equal(qDel.hasAttribute('data-ag-cs-icon-injected'), false, 'Queued message Delete button must NOT turn into settings-gear');
    assert.equal(qSend.hasAttribute('data-ag-cs-icon-injected'), false, 'Queued message Send button must NOT turn into settings-gear');
    assert.equal(extZhBtn.hasAttribute('data-ag-cs-icon-injected'), false, 'External zh switcher must be skipped');
    assert.equal(realSetBtn.getAttribute('data-ag-cs-icon-injected'), 'settings-gear', 'Genuine settings button must still receive settings-gear');

    // Verify Issue #7: clicking a setting button triggers ZERO iconFullRuns and <= 2 Read-then-Write rect reads (not 238x)
    const fullRunsBefore = api.getState().perf.iconFullRuns;
    totalRectReads = 0;
    const sec = fakeDoc.getElementById('ag-cs-settings-sec');
    assert.ok(sec, 'Settings section must be mounted');
    const cobaltBtn = sec.querySelectorAll('button[data-ag-cs-key="accentTone"]').find((b) => b.getAttribute('data-ag-cs-val') === '"cobalt"');
    assert.ok(cobaltBtn, 'accentTone=cobalt button must exist');
    cobaltBtn.click();
    flushRaf();
    assert.equal(api.getState().cfg.accentTone, 'cobalt');
    assert.equal(api.getState().perf.iconFullRuns, fullRunsBefore, 'Issue #7: clicking setting row must NOT trigger full-app 600-button icon rescan');
    assert.ok(totalRectReads <= 2, `Issue #7: clicking setting row must read <= 2 rects (Read-then-Write), got ${totalRectReads}`);

    // Clicking an already-selected setting button performs 0 rect reads and 0 extra syncs
    totalRectReads = 0;
    const syncsBeforeRepeat = api.getState().perf.syncCount;
    cobaltBtn.click();
    flushRaf();
    assert.equal(totalRectReads, 0, 'Re-clicking already active setting button must perform 0 rect reads');
    assert.equal(api.getState().perf.syncCount, syncsBeforeRepeat, 'Re-clicking already active setting button must be a no-op');

    // Plain dialog inner childList / attribute mutations must NOT dirty buttons or trigger icon rescans
    const innerSpan = makeDomNode('span');
    dlgBody.appendChild(innerSpan);
    moCb?.([{ type: 'childList', target: dlgBody, addedNodes: [innerSpan], removedNodes: [] }]);
    flushRaf();
    assert.equal(api.getState().perf.iconFullRuns, fullRunsBefore);

    api.destroy();

    // 5) Hard bundle size gate <= 704,000 B
    const finalBytes = Buffer.byteLength(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), 'utf8');
    assert.ok(finalBytes <= 704000, `Expected buildInjectExpression <= 704,000 B, got ${finalBytes} B`);
  });

  test('perf guard 22: home-ripple-host coalesces burst ResizeObserver ticks via rAF (canceling on park & unmount) & ui-runtime WeakMap caches icon target scans with full SVG/role/tooltip signature', () => {
    // 1) home-ripple-host ResizeObserver coalescing + park()/unmount() rAF cancellation
    const rippleHostSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/home-ripple-host.js'), 'utf8');
    let roCb = null;
    let rafIdSeq = 0;
    const rafs = new Map();
    let fieldResizes = 0;
    const homeEl = {
      isConnected: true,
      clientWidth: 800,
      clientHeight: 500,
      children: [],
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      insertBefore(c) { c.parentElement = this; this.children.push(c); return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: homeEl.clientWidth, height: homeEl.clientHeight }),
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const makeEl = (tag) => ({
      tagName: String(tag).toUpperCase(),
      className: '',
      width: 0,
      height: 0,
      style: { setProperty() {} },
      children: [],
      setAttribute() {},
      getAttribute: () => null,
      hasAttribute: () => false,
      removeAttribute() {},
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      removeChild(c) { this.children = this.children.filter((x) => x !== c); },
      remove() {},
      addEventListener() {},
      removeEventListener() {},
    });
    const doc = {
      hidden: false,
      documentElement: { getAttribute: () => 'ultra', hasAttribute: () => false },
      body: makeEl('body'),
      createElement: makeEl,
      querySelector: (s) => (s === '.agy-home' ? homeEl : null),
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    };
    const sb = {
      document: doc,
      window: { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, getComputedStyle: () => ({ getPropertyValue: () => '' }) },
      performance: { now: () => 1000 },
      requestAnimationFrame: (fn) => { const id = ++rafIdSeq; rafs.set(id, fn); return id; },
      cancelAnimationFrame: (id) => { rafs.delete(id); },
      setTimeout,
      clearTimeout,
      ResizeObserver: class {
        constructor(cb) { roCb = cb; }
        observe() {}
        disconnect() {}
      },
      Map, Set, WeakMap, Math, Number, String, Boolean, Array, Object,
    };
    sb.globalThis = sb;
    vm.runInNewContext(rippleHostSrc, sb);

    const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
      rippleCore: {
        RIPPLE: { cellWidth: 11, cellHeight: 17, gridMinCols: 8, gridMinRows: 6 },
        createWaveField: () => ({ advance() {}, step() {}, excite() {}, skimmer() {}, clear() {}, resize() {}, load: () => 0, maxAmp: () => 0, busy: () => false }),
        createGlyphField: () => { fieldResizes += 1; return { draw() {}, invalidate() {}, clear() {}, dispose() {}, busy: () => false }; },
        mountBrandHorizonGlow: () => ({ mode: '2d', resize() {}, draw() {}, drawStaticSnapshot() {}, invalidate() {}, clear() {}, dispose() {} }),
        resolveHorizonDpr: (d, s) => d * s,
      },
      isDestroyed: () => false,
      isAllowed: () => true,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      setAttrIfChanged() {},
    });

    ctl.sync();
    assert.equal(typeof roCb, 'function', 'home-ripple-host must register ResizeObserver');
    // Drain initial mount rAF
    for (const [id, fn] of Array.from(rafs.entries())) { rafs.delete(id); fn(1000); }
    const resizesBefore = fieldResizes;
    homeEl.clientWidth = 920;
    // Fire 5 burst ResizeObserver notifications within the same frame -> must coalesce to 1 resize on next rAF
    for (let i = 0; i < 5; i++) roCb([]);
    assert.equal(fieldResizes, resizesBefore, 'ResizeObserver burst must defer layout to rAF instead of synchronous layout storms');
    for (const [id, fn] of Array.from(rafs.entries())) { rafs.delete(id); fn(1016); }
    assert.equal(fieldResizes, resizesBefore + 1, '5 burst ResizeObserver callbacks must coalesce into exactly 1 field resize');

    // park() must cancel any pending ResizeObserver rAF cleanly
    homeEl.clientWidth = 980;
    roCb([]);
    assert.ok(rafs.size >= 1, 'ResizeObserver should enqueue rRaf before park()');
    ctl.park();
    assert.equal(rafs.size, 0, 'park() must cancel pending ResizeObserver rAF');

    // Re-sync and verify unmount() also cancels any pending ResizeObserver rAF cleanly
    ctl.sync();
    for (const [id, fn] of Array.from(rafs.entries())) { rafs.delete(id); fn(1032); }
    homeEl.clientWidth = 1040;
    roCb([]);
    ctl.unmount();
    assert.equal(rafs.size, 0, 'unmount() must cancel pending ResizeObserver rAF');

    // enterIdleSleep() via window blur must also cancel any pending ResizeObserver rAF cleanly (#193 P2-2)
    const winListeners = new Map();
    sb.window.addEventListener = (t, fn) => {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    };
    sb.window.removeEventListener = (t, fn) => {
      const a = winListeners.get(t);
      if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }
    };
    ctl.sync();
    for (const [id, fn] of Array.from(rafs.entries())) { rafs.delete(id); fn(1048); }
    homeEl.clientWidth = 1100;
    roCb([]);
    assert.ok(rafs.size >= 1, 'ResizeObserver should enqueue rRaf before blur enterIdleSleep()');
    for (const fn of [...(winListeners.get('blur') || [])]) fn();
    assert.equal(rafs.size, 0, 'enterIdleSleep() must cancel pending ResizeObserver rAF');
    ctl.unmount();

    // 1b) #193 [P2-2]: ripple-core dirty check includes semMix convergence guard so 2D/still never short-circuits mid-fade
    const rippleCoreMod = require(path.join(ROOT, 'src/frontend/ripple-core.js'));
    let draws2d = 0;
    const mockCtx2d = {
      clearRect() {},
      save() {},
      restore() {},
      fillRect() { draws2d += 1; },
      createImageData(w, h) { return { data: new Uint8ClampedArray(Math.max(4, w * h * 4)), width: w, height: h }; },
      putImageData() { draws2d += 1; },
      createRadialGradient() { return { addColorStop() {} }; },
      createLinearGradient() { return { addColorStop() {} }; },
      setTransform() {},
    };
    const mockCanvas = {
      width: 320,
      height: 180,
      style: {},
      getContext: (t) => (t === '2d' ? mockCtx2d : null),
    };
    const glow = rippleCoreMod.mountBrandHorizonGlow(mockCanvas, { dark: true });
    assert.equal(glow.mode, '2d');
    // First draw enters awaiting-decision semantic (semMix advances from 0 -> 0.04, unconverged < 1)
    assert.equal(glow.draw(1000, { dark: true, semantic: 'awaiting-decision' }), true);
    // 5ms later (< 2D frameGap 14ms) with identical semanticCode, dirty MUST stay true because |1 - semMix| > 0.005
    assert.equal(
      glow.draw(1005, { dark: true, semantic: 'awaiting-decision' }),
      true,
      'unconverged semMix must keep dirty=true so semantic transition does not stall mid-fade'
    );
    // Static still draw snaps semMix to target 1; subsequent still draw with converged semMix returns false
    assert.equal(glow.draw(1020, { dark: true, semantic: 'awaiting-decision', still: true }), true);
    assert.equal(
      glow.draw(1025, { dark: true, semantic: 'awaiting-decision', still: true }),
      false,
      'converged semMix on still frame must skip redundant redraw'
    );
    assert.ok(draws2d >= 3);
    glow.dispose();

    // 2) ui-runtime iconSigMap WeakMap fast-path presence, thought-isolation ordering & full signature guard
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const fnIdx = uiSrc.indexOf('function syncHostAnimatedIcons(');
    assert.ok(fnIdx > 0);
    const fnSlice = uiSrc.slice(fnIdx - 60, fnIdx + 1800);
    assert.ok(fnSlice.includes('const iconSigMap = new WeakMap();'), 'ui-runtime must hold WeakMap iconSigMap for syncHostAnimatedIcons');
    assert.ok(
      fnSlice.indexOf('if (isThoughtIsolatedNode(btn)) continue;') < fnSlice.indexOf('iconSigMap.get(btn)'),
      'isThoughtIsolatedNode(btn) must run before iconSigMap lookup so thought overlays are never cached as host targets'
    );
    assert.ok(fnSlice.includes("ga(btn, 'data-tooltip-id')"), 'bSig must include data-tooltip-id');
    assert.ok(fnSlice.includes("ga(btn, 'role')"), 'bSig must include role');
    assert.ok(fnSlice.includes('rawSvgCls'), 'bSig must include original <svg> className to prevent stale copy->check->copy hits');
  });

  test('conv-aura multi-scope WeakMap isolation, zero-reflow isVisibleAuraNode, and 0.4x/0.5x antialias:false glow scaling', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/conv-aura.js'), 'utf8');
    let now = 2000;
    let checkVisCalls = 0;
    let docQsa = 0;
    let scopeAQsa = 0;
    let scopeBQsa = 0;

    let stopHidden = false;
    let stopAriaHidden = null;
    let stopOffscreen = null;
    let stopSyncVisible = false;
    let skippedByBus = false;

    const stopBtn = {
      nodeType: 1,
      isConnected: true,
      get hidden() { return stopHidden; },
      style: {},
      getAttribute: (k) => (k === 'aria-hidden' ? stopAriaHidden : k === 'data-ag-offscreen' ? stopOffscreen : null),
      matches: (sel) => sel.includes('stop-button'),
      closest: (sel) => (sel.includes('conversation-view') ? scopeA : null),
      checkVisibility: () => { checkVisCalls++; return stopSyncVisible; },
    };
    const decCard = {
      nodeType: 1,
      isConnected: true,
      hidden: false,
      style: {},
      getAttribute: () => null,
      matches: (sel) => sel.includes('interaction-takeover-card'),
      closest: (sel) => (sel.includes('conversation-view') ? scopeB : null),
      checkVisibility: () => { checkVisCalls++; return true; },
    };

    const scopeA = {
      nodeType: 1,
      isConnected: true,
      clientWidth: 1600,
      clientHeight: 1000,
      parentElement: null,
      firstChild: null,
      insertBefore() {},
      contains: (n) => n === stopBtn,
      matches: (s) => s.includes('conversation-view'),
      closest: () => null,
      querySelector: () => null,
      querySelectorAll(sel) {
        scopeAQsa++;
        return sel.includes('stop-button') ? [stopBtn] : [];
      },
    };
    const scopeB = {
      nodeType: 1,
      isConnected: true,
      clientWidth: 1600,
      clientHeight: 1000,
      parentElement: null,
      firstChild: null,
      insertBefore() {},
      contains: (n) => n === decCard,
      matches: (s) => s.includes('conversation-view'),
      closest: () => null,
      querySelector: () => null,
      querySelectorAll(sel) {
        scopeBQsa++;
        return sel.includes('interaction-takeover-card') ? [decCard] : [];
      },
    };
    const seatParent = {
      nodeType: 1,
      isConnected: true,
      clientWidth: 1600,
      clientHeight: 1000,
      firstChild: scopeA,
      insertBefore() {},
    };
    scopeA.parentElement = seatParent;
    scopeB.parentElement = seatParent;

    let perfMode = 'quality';
    const htmlEl = {
      dataset: {},
      getAttribute: (k) => (k === 'data-ag-cs-perf-mode' ? perfMode : k === 'data-ag-cs-motion' ? 'ultra' : null),
    };
    const fakeDoc = {
      hidden: false,
      documentElement: htmlEl,
      activeElement: null,
      querySelector: () => null,
      querySelectorAll(sel) {
        if (sel.includes('conversation-view')) return [scopeA, scopeB];
        docQsa++;
        if (sel.includes('stop-button')) return [stopBtn];
        if (sel.includes('interaction-takeover-card')) return [decCard];
        return [];
      },
      createElement: (tag) => ({
        tagName: tag.toUpperCase(),
        className: '',
        width: 0,
        height: 0,
        isConnected: true,
        style: { setProperty() {} },
        setAttribute() {},
        getAttribute: () => null,
        hasAttribute: () => false,
        removeAttribute() {},
        appendChild() {},
        remove() {},
        addEventListener() {},
        removeEventListener() {},
      }),
      addEventListener() {},
      removeEventListener() {},
    };

    const mountedOpts = [];
    const resizeCalls = [];
    const sb = {
      window: null,
      document: fakeDoc,
      performance: { now: () => now },
      WeakMap, WeakSet, Map, Set, Array, Object, Math, Number, String, Boolean,
      setTimeout: () => 1,
      clearTimeout() {},
      __agDomBus: { isSkipped: (el) => el === stopBtn && skippedByBus },
      __agPrismRippleWorker: {
        mountManagedGlow(opts) {
          mountedOpts.push(opts);
          return {
            mode: 'worker-webgl2',
            resize(w, h, dpr) { resizeCalls.push({ w, h, dpr }); },
            getBufferSize() { return { width: 800, height: 160 }; },
            draw() {},
            drawStaticSnapshot() {},
            clear() {},
            invalidate() {},
            setPaused() {},
            dispose() {},
          };
        },
      },
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(src, sb);

    const api = sb.__agPrismConvAura;

    // 1) Multi-scope WeakMap isolation: alternating document / scopeA / scopeB must never thrash each other's cache
    assert.equal(api.isConvRunning(false, scopeA), true);
    assert.equal(api.isConvRunning(false, scopeB), false);
    assert.equal(api.isConvRunning(false, fakeDoc), true);
    assert.equal(api.isAwaitingDecision(false, scopeA), false);
    assert.equal(api.isAwaitingDecision(false, scopeB), true);
    assert.equal(api.isAwaitingDecision(false, fakeDoc), true);
    const qSnap = { scopeAQsa, scopeBQsa, docQsa };

    now += 40;
    for (let i = 0; i < 6; i++) {
      assert.equal(api.isConvRunning(false, scopeA), true);
      assert.equal(api.isConvRunning(false, scopeB), false);
      assert.equal(api.isConvRunning(false, fakeDoc), true);
      assert.equal(api.isAwaitingDecision(false, scopeA), false);
      assert.equal(api.isAwaitingDecision(false, scopeB), true);
      assert.equal(api.isAwaitingDecision(false, fakeDoc), true);
    }
    assert.deepEqual({ scopeAQsa, scopeBQsa, docQsa }, qSnap, 'WeakMap per-scope cache must avoid cross-scope thrashing');
    assert.equal(checkVisCalls, 0, 'Hot-path isConvRunning / isAwaitingDecision must execute 0 checkVisibility() reflows');

    // 2) Zero-reflow visibility checks (aria-hidden / data-ag-offscreen / domBus.isSkipped) & explicit syncVis opt-in
    now += 250;
    stopAriaHidden = 'true';
    assert.equal(api.isConvRunning(false, scopeA), false, 'aria-hidden="true" must be detected with 0 reflow');
    stopAriaHidden = null;
    now += 250;
    stopOffscreen = '1';
    assert.equal(api.isConvRunning(false, scopeA), false, 'data-ag-offscreen="1" must be detected with 0 reflow');
    stopOffscreen = null;
    now += 250;
    skippedByBus = true;
    assert.equal(api.isConvRunning(false, scopeA), false, 'domBus.isSkipped must be respected with 0 reflow');
    skippedByBus = false;
    assert.equal(checkVisCalls, 0, 'All zero-reflow visibility checks must keep checkVisibility() calls at 0');

    now += 250;
    assert.equal(api.isConvRunning({ syncVis: true }, scopeA), false, 'Explicit { syncVis: true } must consult checkVisibility()');
    assert.ok(checkVisCalls >= 1, 'Explicit { syncVis: true } must invoke checkVisibility()');

    // 3) ag-cs-conv-glow 0.5x (quality) & 0.4x (performance) downscaled backing + antialias:false
    const ctl = api.createConvAuraController({
      isDestroyed: () => false,
      isHomeRippleEnabled: () => true,
      isMotionStandardOrUltra: () => true,
      isDarkTheme: () => true,
      getAmbientIntensity: () => 1,
      getSpectrumMode: () => 'default',
      rippleCore: { mountBrandHorizonGlow: () => ({ mode: 'none' }) },
      setAttrIfChanged() {},
      runGuardedMut: (fn) => fn(),
    });
    try {
      ctl.sync(false);
      assert.equal(mountedOpts.length, 1);
      assert.equal(mountedOpts[0].antialias, false, 'ag-cs-conv-glow must disable MSAA (antialias: false)');
      assert.deepEqual(resizeCalls[0], { w: 1600, h: 320, dpr: 0.5 }, 'Quality/balanced conv-glow must render at 0.5x scale');

      // Switch to performance mode -> 0.4x effective backing (w*0.8 at 0.5 dpr => 640x128)
      perfMode = 'performance';
      ctl.getInstance().relayout();
      const lastR = resizeCalls[resizeCalls.length - 1];
      assert.equal(lastR.w * lastR.dpr, 640, 'Performance mode must scale backing width to 0.4x (1600 * 0.4 = 640)');
      assert.equal(lastR.h * lastR.dpr, 128, 'Performance mode must scale backing height to 0.4x (320 * 0.4 = 128)');
    } finally {
      ctl.unmount();
    }
  });

  test('perf guard 23: ui-runtime isolates model-selector-panel mount (df.o) and internal panel mutations (df.mp) from heavy df.c syncs', () => {
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.ok(uiSrc.includes("const DIRTY_KEYS = 'f|t|r|s|a|c|b|o|l|tk|cf|g|m|mp'.split('|');"), 'DIRTY_KEYS must include mp');
    assert.ok(
      uiSrc.includes('else if (isMdl) { if (aMdl) df.mp = true; else df.o = true; }'),
      'model-selector-panel mount must only raise df.o and internal panel hover/slider mutations only df.mp without dirtying df.c'
    );
    assert.ok(
      uiSrc.includes('if (flags.mp) modelGlyphCtl.syncModelSelectorPanel(latestPrimaryModelInfo);'),
      'runSync must still refresh model-selector-panel glyphs on flags.mp'
    );
    assert.ok(
      uiSrc.includes('|| dirtyFlags.mp)'),
      'scheduleSync highPri must include dirtyFlags.mp for crisp panel hover/update paint'
    );
  });
});

describe("perf-runtime-hotpath", () => {
  // 运行期 300Hz 纯 A 类热路径回归单测（#189/PR #193 JS 解耦、MRI Top 1/2/5/6、PR #153/#180/#188/#192）

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
  const rippleCore = require(path.join(ROOT, 'src/frontend/ripple-core.js'));
  const { createHomeRippleController } = require(path.join(ROOT, 'src/frontend/home-ripple-host.js'));
  const { createPrismRimCanvasController } = require(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'));
  require(path.join(ROOT, 'src/frontend/conv-aura.js'));
  const { createConvAuraController } = globalThis.__agPrismConvAura;
  const { createHostEnhancerController } = require(path.join(ROOT, 'src/frontend/host-workbench-enhancer.js'));
  const hostI18nRuntime = require(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'));
  const { REMOVE_EXPRESSION } = require(path.join(ROOT, 'src', 'channels', 'teardown.cjs'));

  function createLiteDom() {
    const matchSimple = (el, seg) => {
      let s = seg.trim();
      if (!s || el.nodeType !== 1) return false;
      const tm = /^[a-zA-Z0-9-]+/.exec(s);
      if (tm) {
        if (el.tagName !== tm[0].toUpperCase()) return false;
        s = s.slice(tm[0].length);
      }
      while (s) {
        if (s[0] === '.') {
          const m = /^\.([a-zA-Z0-9_\\[\]-]+)/.exec(s);
          if (!m) return false;
          const cls = m[1].replace(/\\/g, '');
          if (!el.classList.contains(cls)) return false;
          s = s.slice(m[0].length);
        } else if (s[0] === '#') {
          const m = /^#([a-zA-Z0-9_-]+)/.exec(s);
          if (!m || el.id !== m[1]) return false;
          s = s.slice(m[0].length);
        } else if (s[0] === '[') {
          const m = /^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/.exec(s);
          if (!m) return false;
          const [, k, v1, v2, v3] = m;
          const val = v1 ?? v2 ?? v3;
          if (val === undefined) { if (!el.hasAttribute(k)) return false; }
          else if (el.getAttribute(k) !== val) return false;
          s = s.slice(m[0].length);
        } else if (s.startsWith(':not(')) {
          const end = s.indexOf(')');
          if (end < 0) return false;
          const inner = s.slice(5, end);
          if (matchSimple(el, inner)) return false;
          s = s.slice(end + 1);
        } else {
          return false;
        }
      }
      return true;
    };
    const matchChain = (el, chain) => {
      const parts = chain.trim().split(/\s*>\s*/);
      const matchDesc = (node, part) => {
        const segs = part.trim().split(/\s+/);
        if (!matchSimple(node, segs[segs.length - 1])) return false;
        let cur = node.parentElement;
        for (let i = segs.length - 2; i >= 0; i--) {
          let ok = false;
          while (cur) { if (matchSimple(cur, segs[i])) { ok = true; cur = cur.parentElement; break; } cur = cur.parentElement; }
          if (!ok) return false;
        }
        return true;
      };
      if (!matchDesc(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        if (!cur || !matchDesc(cur, parts[i])) return false;
        cur = cur.parentElement;
      }
      return true;
    };
    const matchesSel = (el, sel) => String(sel || '').split(',').some((p) => p.trim() && matchChain(el, p));
    const listenersOf = new WeakMap();
    const mkNode = (nodeType, tag = '') => {
      const attrs = new Map(), cls = new Set(), evMap = new Map();
      const styleMap = new Map();
      const n = {
        nodeType,
        tagName: tag.toUpperCase(),
        nodeValue: '',
        childNodes: [],
        parentNode: null,
        ownerDocument: null,
        hidden: false,
        clientWidth: 800,
        clientHeight: 600,
        scrollWidth: 800,
        scrollHeight: 600,
        scrollTop: 0,
        dataset: new Proxy({}, {
          get: (_, k) => attrs.get('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())),
          set: (_, k, v) => { attrs.set('data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase()), String(v)); return true; },
        }),
        style: new Proxy({}, {
          get: (_, k) => {
            if (k === 'setProperty') return (pk, pv) => styleMap.set(String(pk), String(pv));
            if (k === 'getPropertyValue') return (pk) => styleMap.get(String(pk)) || '';
            if (k === 'removeProperty') return (pk) => styleMap.delete(String(pk));
            return styleMap.get(String(k)) || '';
          },
          set: (_, k, v) => { styleMap.set(String(k), String(v)); return true; },
        }),
        classList: {
          add: (...cs) => { cs.forEach((c) => { if (c) cls.add(c); }); attrs.set('class', [...cls].join(' ')); },
          remove: (...cs) => { cs.forEach((c) => { cls.delete(c); }); attrs.set('class', [...cls].join(' ')); },
          contains: (c) => cls.has(c),
        },
        get parentElement() { return n.parentNode?.nodeType === 1 ? n.parentNode : null; },
        get children() { return n.childNodes.filter((c) => c.nodeType === 1); },
        get firstChild() { return n.childNodes[0] || null; },
        get firstElementChild() { return n.children[0] || null; },
        get lastElementChild() { const ch = n.children; return ch[ch.length - 1] || null; },
        get nextSibling() { const a = n.parentNode?.childNodes; const i = a ? a.indexOf(n) : -1; return i >= 0 ? a[i + 1] || null : null; },
        get nextElementSibling() { let c = n.nextSibling; while (c && c.nodeType !== 1) c = c.nextSibling; return c || null; },
        get previousElementSibling() { const ch = n.parentElement?.children; const i = ch ? ch.indexOf(n) : -1; return i > 0 ? ch[i - 1] : null; },
        get isConnected() { let c = n; while (c) { if (c === doc.documentElement) return true; c = c.parentNode; } return false; },
        get id() { return attrs.get('id') || ''; },
        set id(v) { attrs.set('id', String(v || '')); },
        get className() { return attrs.get('class') || ''; },
        set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => { cls.add(c); }); attrs.set('class', [...cls].join(' ')); },
        get textContent() {
          if (n.nodeType === 3) return n.nodeValue;
          return n.childNodes.map((c) => c.textContent).join('');
        },
        set textContent(v) {
          if (n.nodeType === 3) { n.nodeValue = String(v ?? ''); return; }
          n.childNodes.length = 0;
          if (v) { const t = doc.createTextNode(String(v)); t.parentNode = n; n.childNodes.push(t); }
        },
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => {
          attrs.set(k, String(v));
          if (k === 'class') { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => { cls.add(c); }); }
        },
        removeAttribute: (k) => { attrs.delete(k); if (k === 'class') cls.clear(); },
        hasAttribute: (k) => attrs.has(k),
        matches: (sel) => matchesSel(n, sel),
        closest: (sel) => { let c = n; while (c && c.nodeType === 1) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
        contains: (other) => { let c = other; while (c) { if (c === n) return true; c = c.parentNode; } return false; },
        appendChild: (c) => {
          if (c.parentNode) { const i = c.parentNode.childNodes.indexOf(c); if (i >= 0) c.parentNode.childNodes.splice(i, 1); }
          c.parentNode = n; c.ownerDocument = doc; n.childNodes.push(c); return c;
        },
        insertBefore: (c, ref) => {
          if (c.parentNode) { const i = c.parentNode.childNodes.indexOf(c); if (i >= 0) c.parentNode.childNodes.splice(i, 1); }
          c.parentNode = n; c.ownerDocument = doc;
          const idx = ref ? n.childNodes.indexOf(ref) : -1;
          if (idx >= 0) n.childNodes.splice(idx, 0, c); else n.childNodes.push(c);
          return c;
        },
        removeChild: (c) => { const i = n.childNodes.indexOf(c); if (i >= 0) n.childNodes.splice(i, 1); c.parentNode = null; return c; },
        remove: () => { if (n.parentNode) n.parentNode.removeChild(n); },
        querySelectorAll: (sel) => {
          const out = [];
          const walk = (p) => { for (const c of p.childNodes) { if (c.nodeType === 1) { if (matchesSel(c, sel)) out.push(c); walk(c); } } };
          walk(n);
          return out;
        },
        querySelector: (sel) => n.querySelectorAll(sel)[0] || null,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: n.clientWidth, height: n.clientHeight, right: n.clientWidth, bottom: n.clientHeight }),
        addEventListener: (t, fn) => { if (!evMap.has(t)) evMap.set(t, new Set()); evMap.get(t).add(fn); },
        removeEventListener: (t, fn) => { evMap.get(t)?.delete(fn); },
        dispatchEvent: (ev) => {
          const e = { target: n, preventDefault() {}, stopPropagation() {}, ...ev };
          for (const fn of [...(evMap.get(e.type) || [])]) fn(e);
        },
      };
      listenersOf.set(n, evMap);
      return n;
    };
    const docEv = new Map();
    const doc = {
      hidden: false,
      readyState: 'complete',
      activeElement: null,
      documentElement: null,
      head: null,
      body: null,
      createElement: (tag) => { const e = mkNode(1, tag); e.ownerDocument = doc; return e; },
      createTextNode: (txt) => { const t = mkNode(3, ''); t.nodeValue = String(txt ?? ''); t.ownerDocument = doc; return t; },
      getElementById: (id) => doc.documentElement.querySelector(`#${id}`),
      querySelector: (sel) => doc.documentElement.querySelector(sel),
      querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
      hasFocus: () => true,
      addEventListener: (t, fn) => { if (!docEv.has(t)) docEv.set(t, new Set()); docEv.get(t).add(fn); },
      removeEventListener: (t, fn) => { docEv.get(t)?.delete(fn); },
      dispatchEvent: (ev) => {
        const e = { preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of [...(docEv.get(e.type) || [])]) fn(e);
      },
      _listeners: docEv,
    };
    doc.documentElement = mkNode(1, 'html');
    doc.documentElement.ownerDocument = doc;
    doc.head = doc.createElement('head');
    doc.body = doc.createElement('body');
    doc.documentElement.appendChild(doc.head);
    doc.documentElement.appendChild(doc.body);
    return { doc, listenersOf };
  }

  test('1. #189/PR #193 JS 解耦：data-ag-cs-blur-p 仅在 performance/eco 挂、叶子 data-ag-cs-rz、sanitizeAlertCss 零 :has(*) 与 teardown 覆盖', () => {
    const { doc } = createLiteDom();
    const winEv = new Map();
    const moInst = [];
    class FakeMO {
      constructor(cb) { this.cb = cb; this.connected = false; moInst.push(this); }
      observe() { this.connected = true; }
      disconnect() { this.connected = false; }
      takeRecords() { return []; }
    }
    let now = 1000;
    const timers = new Map();
    let nextTid = 1;
    const rafs = [];
    const win = {
      document: doc,
      location: { href: 'vscode-file://host/workbench.html' },
      devicePixelRatio: 1,
      MutationObserver: FakeMO,
      ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
      IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
      performance: { now: () => now },
      getComputedStyle: () => ({ getPropertyValue: () => '', backgroundColor: 'rgb(18, 18, 22)', color: 'rgb(235, 235, 240)' }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      requestAnimationFrame: (cb) => { rafs.push(cb); return rafs.length; },
      cancelAnimationFrame: () => {},
      setTimeout: (fn, ms) => { const id = nextTid++; timers.set(id, { fn, at: now + (ms || 0) }); return id; },
      clearTimeout: (id) => { timers.delete(id); },
      addEventListener: (t, fn) => { if (!winEv.has(t)) winEv.set(t, new Set()); winEv.get(t).add(fn); },
      removeEventListener: (t, fn) => { winEv.get(t)?.delete(fn); },
      dispatchEvent: (ev) => { for (const fn of [...(winEv.get(ev.type) || [])]) fn(ev); },
    };
    win.window = win;
    win.globalThis = win;
    win.__agPrismBootConfig = { theme: 'dark', performanceMode: 'balanced', motionLevel: 'full' };

    // 含 remark-github-blockquote-alert/alert.css 与 :has(> thead) / > * 的宿主内联 <style>（无 id）
    const rawHostStyle = doc.createElement('style');
    rawHostStyle.textContent = '/* remark-github-blockquote-alert/alert.css */ table.md-table-el:not(:has(> thead)) tr:first-child > * { font-weight: 600; }';
    doc.body.appendChild(rawHostStyle);

    const conv = doc.createElement('div');
    conv.setAttribute('data-testid', 'conversation-view');
    const tNoHead = doc.createElement('table');
    tNoHead.className = 'md-table-el';
    const tb1 = doc.createElement('tbody');
    tNoHead.appendChild(tb1);
    const tWithHead = doc.createElement('table');
    tWithHead.className = 'md-table-el';
    tWithHead.appendChild(doc.createElement('thead'));
    conv.appendChild(tNoHead);
    conv.appendChild(tWithHead);
    doc.body.appendChild(conv);

    const uiCode = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    vm.runInNewContext(uiCode, {
      window: win, document: doc, globalThis: win, self: win,
      MutationObserver: FakeMO, ResizeObserver: win.ResizeObserver, IntersectionObserver: win.IntersectionObserver,
      performance: win.performance, getComputedStyle: win.getComputedStyle, matchMedia: win.matchMedia,
      requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: win.cancelAnimationFrame,
      setTimeout: win.setTimeout, clearTimeout: win.clearTimeout,
      setInterval: () => 1, clearInterval: () => {}, console,
    });
    assert.equal(typeof win.__agCsUiMain, 'function', 'ui-runtime 应注册 __agCsUiMain');
    win.__agCsUiMain({ theme: 'dark', performanceMode: 'balanced', motionLevel: 'full' });
    while (rafs.length) rafs.shift()(now);
    for (const [id, t] of [...timers.entries()]) { timers.delete(id); t.fn(); }
    win.__agPrism?.sync?.();
    while (rafs.length) rafs.shift()(now);

    // 1) sanitizeAlertCss 必须清零 :has(> thead) 与 > *，且表格打标精准
    const alertStyle = doc.getElementById('ag-prism-host-alert-css');
    assert.ok(alertStyle, 'syncHostTurbo 应合并生成 #ag-prism-host-alert-css 单例');
    assert.ok(!alertStyle.textContent.includes(':has('), 'sanitizeAlertCss 必须清除 :has(');
    assert.ok(!alertStyle.textContent.includes('> *'), 'sanitizeAlertCss 必须清除 > * 通配符');
    assert.ok(alertStyle.textContent.includes('[data-ag-no-thead="1"]'), '应改写为 data-ag-no-thead 属性选择器');
    assert.ok(alertStyle.textContent.includes('tr:first-child>:is(th,td)'), '应改写为精确 tr:first-child>:is(th,td)');
    assert.equal(tNoHead.getAttribute('data-ag-no-thead'), '1', '无 thead 表格应打 data-ag-no-thead="1"');
    assert.equal(tWithHead.hasAttribute('data-ag-no-thead'), false, '有 thead 表格不应打 data-ag-no-thead');

    // 2) balanced 档切窗失焦：保留 data-ag-cs-win-blur="1"，但绝不挂 data-ag-cs-blur-p（0 全页重算）
    const html = doc.documentElement;
    let winFocused = true;
    doc.hasFocus = () => winFocused;
    const flushTimers = () => { for (const [id, t] of [...timers.entries()]) { timers.delete(id); t.fn(); } };
    winFocused = false;
    win.dispatchEvent({ type: 'blur' });
    flushTimers();
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), '1');
    assert.equal(html.hasAttribute('data-ag-cs-blur-p'), false, 'balanced 档失焦不得挂 data-ag-cs-blur-p');

    // 3) 切到 performance 档：失焦时立刻挂上 data-ag-cs-blur-p="1"，聚焦后立即移除
    win.__agPrism.refreshConfig({ theme: 'dark', performanceMode: 'performance', motionLevel: 'full' });
    flushTimers();
    assert.equal(html.getAttribute('data-ag-cs-blur-p'), '1', 'performance 档失焦应挂 data-ag-cs-blur-p="1"');
    winFocused = true;
    win.dispatchEvent({ type: 'focus' });
    flushTimers();
    assert.equal(html.hasAttribute('data-ag-cs-blur-p'), false, '聚焦后应清除 data-ag-cs-blur-p');

    // 4) 源码静态校验：叶子 data-ag-cs-rz + teardown.cjs 清理全覆盖 + trackActivePaneFromTarget 前置 !chg 短路
    assert.ok(uiCode.includes("RZ_A = 'data-ag-cs-rz'"), 'ui-runtime 应改用叶子 data-ag-cs-rz');
    assert.ok(uiCode.includes('if (!chg) return false;'), 'trackActivePaneFromTarget 应包含前置 !chg 短路');
    const rmExpr = REMOVE_EXPRESSION;
    assert.ok(rmExpr.includes('data-ag-cs-blur-p'), 'teardown 必须清理 data-ag-cs-blur-p');
    assert.ok(rmExpr.includes('data-ag-cs-rz'), 'teardown 必须清理 data-ag-cs-rz');
    assert.ok(rmExpr.includes('data-ag-no-thead'), 'teardown 必须清理 data-ag-no-thead');

    win.__agPrism.destroy();
    assert.equal(html.hasAttribute('data-ag-cs-blur-p'), false);
  });

  test('2. MRI Top 5 & Top 1 (host-workbench-enhancer): data-ag-overview-running 隐藏/断连精确回收 & navRail 悬停去重与 Base UI O(1) 缓存', () => {
    const { doc } = createLiteDom();
    let now = 5000;
    let railQsaCount = 0;
    const win = {
      document: doc,
      performance: { now: () => now },
      getComputedStyle: () => ({ getPropertyValue: () => '', display: 'block', visibility: 'visible', opacity: '1' }),
      addEventListener() {},
      removeEventListener() {},
    };
    const conv = doc.createElement('div');
    conv.setAttribute('data-testid', 'conversation-view');
    const ovShell = doc.createElement('div');
    ovShell.setAttribute('data-ag-cs-overview-shell', '1');
    const ovPanel = doc.createElement('div');
    ovPanel.setAttribute('data-testid', 'overview-panel');
    const spinner = doc.createElement('span');
    spinner.setAttribute('data-testid', 'status-loading-spinner');
    ovPanel.appendChild(spinner);
    ovShell.appendChild(ovPanel);
    conv.appendChild(ovShell);

    const rail = doc.createElement('div');
    rail.setAttribute('data-testid', 'conversation-navigator');
    const dot = doc.createElement('button');
    dot.setAttribute('data-testid', 'conversation-navigator-turn');
    dot.setAttribute('data-base-ui-tooltip-trigger', '');
    rail.appendChild(dot);
    conv.appendChild(rail);
    doc.body.appendChild(conv);

    const origRailQs = rail.querySelector.bind(rail);
    rail.querySelector = (sel) => {
      if (String(sel).includes('data-base-ui-tooltip-trigger')) railQsaCount++;
      return origRailQs(sel);
    };

    const ctl = createHostEnhancerController({
      doc,
      win,
      getConfig: () => ({ language: 'en' }),
      isDarkTheme: () => true,
      isDestroyed: () => false,
      runGuardedMut: (fn) => fn(),
    });

    // 1) overview-panel 可见且有 spinner -> 挂 data-ag-overview-running="1"
    ctl.sync({ force: true });
    assert.equal(ovShell.getAttribute('data-ag-overview-running'), '1');

    // 2) overview-panel 隐藏 (hidden=true) -> 精确回收 data-ag-overview-running
    ovPanel.hidden = true;
    ctl.sync({ force: true });
    assert.equal(ovShell.hasAttribute('data-ag-overview-running'), false, 'overview-panel hidden=true 必须回收 data-ag-overview-running');

    // 3) 恢复可见后再通过 display:none 收起 -> 再次精确回收
    ovPanel.hidden = false;
    ctl.sync({ force: true });
    assert.equal(ovShell.getAttribute('data-ag-overview-running'), '1');
    ovPanel.style.display = 'none';
    ctl.sync({ force: true });
    assert.equal(ovShell.hasAttribute('data-ag-overview-running'), false, 'overview-panel display:none 必须回收 data-ag-overview-running');

    // 4) navRail 同目标 pointerenter + pointerover 60ms 内去重合并，且 O(1) 缓存命中避免重复 QSA
    railQsaCount = 0;
    rail.dispatchEvent({ type: 'pointerenter', target: rail });
    rail.dispatchEvent({ type: 'pointerover', target: rail });
    now += 30;
    rail.dispatchEvent({ type: 'pointerover', target: rail });
    assert.equal(railQsaCount, 1, '同目标 pointerenter/pointerover 60ms 内合并去重，Base UI 探测仅查 1 次');

    // 5) 移除 Base UI 属性后 O(1) 感知缓存失效并打开 legacy outline
    dot.removeAttribute('data-base-ui-tooltip-trigger');
    now += 40;
    rail.dispatchEvent({ type: 'pointerenter', target: dot });
    const pop = doc.querySelector('.ag-cs-nav-outline-popover');
    assert.ok(pop && !pop.hidden, '移除 Base UI 属性后必须立即失效缓存并打开 legacy 悬浮大纲');

    ctl.destroy();
  });

  test('3. MRI Top 1 (v2.38 host-i18n-runtime): 0 hover listeners, static-shell whitelist, dom-bus rAF batching & blur hibernation', () => {
    const { doc } = createLiteDom();
    const winEv = new Map();
    const rafs = [];
    let busSubName = null;
    let busSubCb = null;
    let busSubOpts = null;
    let busUnsubCalled = false;
    const win = {
      document: doc,
      __agPrismDomBus: {
        subscribe(name, cb, opts) {
          busSubName = name;
          busSubCb = cb;
          busSubOpts = opts;
          return () => { busUnsubCalled = true; };
        },
      },
      requestAnimationFrame: (cb) => { rafs.push(cb); return rafs.length; },
      addEventListener: (t, fn) => { if (!winEv.has(t)) winEv.set(t, new Set()); winEv.get(t).add(fn); },
      removeEventListener: (t, fn) => { winEv.get(t)?.delete(fn); },
      dispatchEvent: (ev) => { for (const fn of [...(winEv.get(ev.type) || [])]) fn(ev); },
    };

    const nav = doc.createElement('div');
    nav.setAttribute('data-testid', 'sidebar-navigation-items');
    const btn1 = doc.createElement('button');
    btn1.textContent = 'Save';
    nav.appendChild(btn1);
    doc.body.appendChild(nav);

    const tip = doc.createElement('div');
    tip.setAttribute('role', 'tooltip');
    tip.textContent = 'Delete';
    doc.body.appendChild(tip);

    const dlg = doc.createElement('div');
    dlg.setAttribute('role', 'dialog');
    const h2 = doc.createElement('h2');
    h2.textContent = 'Appearance';
    dlg.appendChild(h2);
    doc.body.appendChild(dlg);

    const inst = hostI18nRuntime.mountHostI18n({
      root: win,
      doc,
      mode: 'on',
      dict: { Save: '保存', Copy: '复制', Delete: '删除', Appearance: '外观' },
    });

    // 1) Static shell translates on boot, dialog heading gets data-prism-anchor, tooltip stays untouched
    assert.equal(btn1.textContent, '保存', 'Whitelisted sidebar navigation item must translate');
    assert.equal(h2.textContent, '外观', 'Dialog static shell heading must translate');
    assert.equal(h2.getAttribute('data-prism-anchor'), 'appearance', 'Appearance heading must stamp data-prism-anchor');
    assert.equal(tip.textContent, 'Delete', 'Floating tooltip overlay must remain blocked');

    // 2) Zero pointerenter/click/contextmenu listeners attached (0 hover overhead)
    assert.equal(doc._listeners.get('pointerenter')?.size || 0, 0, 'v2.38 host-i18n must register 0 pointerenter listeners');
    assert.equal(doc._listeners.get('click')?.size || 0, 0, 'v2.38 host-i18n must register 0 click listeners');

    // 3) Subscribes to dom-bus with 350ms throttle and coalesces burst notifications into 1 rAF scan
    assert.equal(busSubName, 'host-i18n', 'host-i18n must subscribe via dom-bus under host-i18n key');
    assert.equal(busSubOpts?.throttleMs, 350, 'host-i18n dom-bus subscription must throttle at 350ms');
    assert.equal(typeof busSubCb, 'function');
    const btn2 = doc.createElement('button');
    btn2.textContent = 'Copy';
    nav.appendChild(btn2);
    rafs.length = 0;
    busSubCb([]);
    busSubCb([]);
    busSubCb([]);
    assert.equal(rafs.length, 1, 'Burst notifications must coalesce into 1 rAF scan');
    rafs.shift()();
    assert.equal(btn2.textContent, '复制', 'Coalesced rAF scan translates newly added static-shell item');

    // 4) Window blur hibernates scans (0 rAF scheduled) and focus resumes cleanly
    win.dispatchEvent({ type: 'blur' });
    rafs.length = 0;
    busSubCb([]);
    assert.equal(rafs.length, 0, 'Blurred window must hibernate and schedule 0 rAF scans');
    win.dispatchEvent({ type: 'focus' });
    assert.equal(rafs.length, 1, 'Focus must wake hibernation and schedule 1 catch-up rAF scan');
    rafs.shift()();

    inst.destroy();
    assert.equal(btn1.textContent, 'Save', 'destroy() must restore original text');
    assert.equal(h2.hasAttribute('data-prism-anchor'), false, 'destroy() must remove data-prism-anchor');
    assert.equal(busUnsubCalled, true, 'destroy() must unsubscribe from dom-bus');
  });

  test('4. PR #153 & PR #180 Canvas 热路径：TANH_LUT 精度、home-ripple rectAt/!wasA、prism-rim drawRefl 梯度缓存（保 isRT）、conv-aura extPane/running 缓存', () => {
    // 4a. ripple-core TANH_LUT / fTanh 精度与边界钳位
    assert.equal(typeof rippleCore.fTanh, 'function', 'ripple-core 应导出 fTanh');
    let maxErr = 0;
    for (let i = -400; i <= 400; i++) {
      const x = i / 100;
      const err = Math.abs(rippleCore.fTanh(x) - Math.tanh(x));
      if (err > maxErr) maxErr = err;
    }
    assert.ok(maxErr < 0.002, `TANH_LUT 最大误差应 < 0.002，实测 ${maxErr}`);
    assert.equal(rippleCore.fTanh(99), 1);
    assert.equal(rippleCore.fTanh(-99), -1);

    // 4b. prism-rim-canvas drawRefl 渐变缓存（连续多帧 0 新建线性渐变）且保留 top 反射 isRT
    const { doc } = createLiteDom();
    let linearCalls = 0;
    const makeCtx = () => ({
      globalAlpha: 1, globalCompositeOperation: 'source-over', lineWidth: 1, strokeStyle: '', fillStyle: '',
      clearRect() {}, beginPath() {}, roundRect() {}, moveTo() {}, arcTo() {}, closePath() {},
      save() {}, restore() {}, clip() {}, translate() {}, fillRect() {}, stroke() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      createLinearGradient: () => { linearCalls++; return { addColorStop() {} }; },
    });
    const origCreateEl = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
      const el = origCreateEl(tag);
      if (tag === 'canvas') { const ctx = makeCtx(); el.getContext = () => ctx; }
      return el;
    };
    doc.documentElement.setAttribute('data-ag-cs-ambient', '1');
    doc.documentElement.setAttribute('data-ag-cs-motion', 'ultra');
    const topCard = doc.createElement('div');
    topCard.setAttribute('data-ag-cs-prism-box', '1');
    topCard.setAttribute('data-ag-cs-prism-reflect', 'top');
    topCard.getBoundingClientRect = () => ({ left: 10, top: 20, width: 320, height: 80, right: 330, bottom: 100 });
    doc.body.appendChild(topCard);

    const prevDoc = globalThis.document, prevRaf = globalThis.requestAnimationFrame, prevCancel = globalThis.cancelAnimationFrame, prevPerf = globalThis.performance;
    let now = 100;
    const rafs = [];
    globalThis.document = doc;
    globalThis.requestAnimationFrame = (cb) => { rafs.push(cb); return rafs.length; };
    globalThis.cancelAnimationFrame = () => {};
    globalThis.performance = { now: () => now };
    try {
      const ctl = createPrismRimCanvasController({
        isDestroyed: () => false, isDarkTheme: () => true, motionReduced: () => false,
        getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'follow',
        canMountRealCanvas: () => true,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
        runGuardedMut: (fn) => fn(),
      });
      ctl.rescanNow();
      // 第 1 帧建立缓存渐变（isRT 顶部反射同样走 drawRefl 缓存），后 4 帧全部命中 cGrad 缓存（0 新建线性渐变！）
      now += 16;
      ctl.onPointerMove({ clientX: 80, clientY: 60 });
      while (rafs.length) rafs.shift()(now);
      const gradsAfterFrame1 = linearCalls;
      assert.ok(gradsAfterFrame1 >= 1 && gradsAfterFrame1 <= 3, `首帧应建立 1..3 个缓存线性渐变，实测 ${gradsAfterFrame1}`);
      for (let f = 1; f < 5; f++) {
        now += 16;
        ctl.onPointerMove({ clientX: 80 + f * 30, clientY: 60 });
        while (rafs.length) rafs.shift()(now);
      }
      assert.equal(linearCalls, gradsAfterFrame1, `drawRefl 后续 4 帧必须命中 cGrad 缓存（0 新建渐变），实测 ${linearCalls} vs ${gradsAfterFrame1}`);
      ctl.teardown();
    } finally {
      globalThis.document = prevDoc; globalThis.requestAnimationFrame = prevRaf; globalThis.cancelAnimationFrame = prevCancel; globalThis.performance = prevPerf;
    }

    // 4c. conv-aura extPane: true 免重绑 document focusin/pointerdown
    const { doc: docA } = createLiteDom();
    let docFocusBinds = 0, docPtrBinds = 0;
    const origAdd = docA.addEventListener.bind(docA);
    docA.addEventListener = (t, fn) => {
      if (t === 'focusin') docFocusBinds++;
      if (t === 'pointerdown') docPtrBinds++;
      origAdd(t, fn);
    };
    const auraCtl = createConvAuraController({
      rippleCore,
      isDestroyed: () => false, isAllowed: () => false, isHomeRippleEnabled: () => false, isDarkTheme: () => true, motionReduced: () => false,
      setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
      extPane: true,
      doc: docA,
    });
    auraCtl.sync();
    assert.equal(docFocusBinds, 0, 'extPane=true 时 conv-aura 不得重复绑定 document focusin');
    assert.equal(docPtrBinds, 0, 'extPane=true 时 conv-aura 不得重复绑定 document pointerdown');
    auraCtl.unmount();

    // 4d. home-ripple-host rectAt 1500ms 缓存 + !wasA 跳过冗余 fl.invalidate
    const { doc: docR } = createLiteDom();
    const home = docR.createElement('div');
    home.className = 'agy-home';
    home.clientWidth = 600; home.clientHeight = 400;
    docR.body.appendChild(home);
    let gbrCount = 0, invCount = 0, waveActive = false;
    const fakeCore = {
      RIPPLE: { cellWidth: 16, cellHeight: 20 },
      parseCssColorToRgb: () => [200, 200, 210],
      createWaveField: () => ({
        active: () => waveActive,
        disturb: () => { waveActive = true; },
        advance: () => {},
      }),
      createGlyphField: () => ({
        mode: 'webgl2',
        dispose: () => {},
        invalidate: () => { invCount++; },
        draw: () => {},
        needsDraw: () => false,
        busy: () => waveActive,
        setCalmZones: () => {},
      }),
    };
    const origCr = docR.createElement.bind(docR);
    docR.createElement = (tag) => {
      const el = origCr(tag);
      if (tag === 'canvas') {
        el.getBoundingClientRect = () => { gbrCount++; return { left: 0, top: 0, width: 600, height: 400, right: 600, bottom: 400 }; };
      }
      return el;
    };
    const pDoc = globalThis.document, pPerf = globalThis.performance, pRaf = globalThis.requestAnimationFrame, pCaf = globalThis.cancelAnimationFrame;
    let rNow = 2000;
    globalThis.document = docR; globalThis.performance = { now: () => rNow }; globalThis.requestAnimationFrame = () => 1; globalThis.cancelAnimationFrame = () => {};
    try {
      const hc = createHomeRippleController({
        rippleCore: fakeCore, isDestroyed: () => false, isAllowed: () => true, isGlowAllowed: () => false,
        isConvAllowed: () => false, isDarkTheme: () => true, motionReduced: () => false,
        getAmbientIntensity: () => 1, setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
      });
      hc.sync();
      gbrCount = 0; invCount = 0;
      home.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 120, clientY: 120 });
      rNow += 50;
      home.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 140, clientY: 140 });
      rNow += 50;
      home.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 160, clientY: 160 });
      assert.equal(gbrCount, 1, '1500ms 内连续点击应命中 rectAt 缓存仅调 1 次 getBoundingClientRect');
      assert.equal(invCount, 1, '波纹已活跃 (wasA=true) 时后续点击应跳过冗余 fl.invalidate()');
      hc.unmount();
    } finally {
      globalThis.document = pDoc; globalThis.performance = pPerf; globalThis.requestAnimationFrame = pRaf; globalThis.cancelAnimationFrame = pCaf;
    }
  });

  test('5. PR #180/#188/#192 dom-bus 惰性 pruneOffUnsubs / 单定时器节流 & effort-slider 零通配符 *', () => {
    const { doc } = createLiteDom();
    const winEv = new Map();
    let setTCalls = 0, clrTCalls = 0;
    const origST = globalThis.setTimeout, origCT = globalThis.clearTimeout;
    globalThis.setTimeout = (fn, ms) => { setTCalls++; return origST(fn, ms); };
    globalThis.clearTimeout = (id) => { clrTCalls++; return origCT(id); };
    const win = {
      document: doc,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      addEventListener: (t, fn) => { if (!winEv.has(t)) winEv.set(t, new Set()); winEv.get(t).add(fn); },
      removeEventListener: (t, fn) => { winEv.get(t)?.delete(fn); },
      dispatchEvent: (ev) => { for (const fn of [...(winEv.get(ev.type) || [])]) fn(ev); },
    };
    const bus = domBusMod.createInstance(doc, win);
    try {
      assert.equal(typeof bus.pruneOffUnsubs, 'function', 'dom-bus 应导出 pruneOffUnsubs');

      // 1) 断连节点订阅应被 pruneOffUnsubs 清理
      const el1 = doc.createElement('div');
      const el2 = doc.createElement('div');
      doc.body.appendChild(el1);
      doc.body.appendChild(el2);
      const u1 = bus.observeSize(el1, () => {});
      const u2 = bus.observeSize(el2, () => {});
      el1.remove();
      const pruned = bus.pruneOffUnsubs(false);
      assert.ok(pruned >= 1, 'pruneOffUnsubs 应清理已脱离 DOM 的订阅条目');
      u1(); u2();

      // 2) 高频 scroll 复用单定时器不触发 clearTimeout/setTimeout 风暴
      bus.subscribe('test-sub', () => {}, { doc, win });
      setTCalls = 0; clrTCalls = 0;
      for (let i = 0; i < 20; i++) win.dispatchEvent({ type: 'scroll', target: doc.body });
      assert.equal(setTCalls, 1, '高频 scroll 脉冲应复用单定时器（仅 1 次 setTimeout）');
      assert.equal(clrTCalls, 0, '高频 scroll 脉冲不应反复 clearTimeout 重建');
    } finally {
      bus.dispose();
      globalThis.setTimeout = origST;
      globalThis.clearTimeout = origCT;
    }

    // 3) upstream-client.js 内嵌 CSS 0 条 * 通配选择器（保留全部 5 条 SLIDER_CSS 规则）
    const upSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
    const cssMatch = upSrc.match(/var SLIDER_CSS = "([\s\S]*?)";/);
    assert.ok(cssMatch, 'upstream-client.js 应保留 SLIDER_CSS 规则串');
    assert.equal(/,\s*\*|\s\*\s*\{|\*\s*,/.test(cssMatch[1]), false, 'upstream-client.js SLIDER_CSS 必须 0 条 * 通配选择器');

    // 4) slider-coexist.js 保留 domBus 复用与 isIgnTarget 批缓存
    const scSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'slider-coexist.js'), 'utf8');
    assert.ok(scSrc.includes('__agDomBus') && scSrc.includes('isIgnTarget(t, cache)') && scSrc.includes('cache?.get(el)'), 'slider-coexist.js 应包含 domBus 复用与 isIgnTarget 缓存');

    // 5) PR #192 无损增量核验：model-overlay contain:layout style（保平滑入场动效）+ ui-runtime 读取门控与移除 mc 冗余布局触发
    const styleCss = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(styleCss.includes('.agy-overlay[data-ag-cs-model-overlay="1"]{z-index:60!important;contain:layout style}'), 'model-overlay 应启用 contain:layout style 隔离布局/样式重算');
    assert.ok(styleCss.includes(':is(.agy-overlay:not([data-hover-card-popup]),div[role="dialog"]){animation:ag-cs-subtle-in'), 'subtle 档应保留浮层平滑入场动效');
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.ok(uiSrc.includes('cfg.sidebarRestyle !== false && (flags.f || flags.s || flags.r) ? sc.measureSidebarSelectionSnapshot() : null'), 'sidebarRestyle 关闭时应门控 measureSidebarSelectionSnapshot');
    assert.ok(uiSrc.includes('const cp = isFullSync || flags.c ? measureCrabClearanceAll(sw) : null;'), 'mc 不应触发多余 measureCrabClearanceAll');
    assert.ok(uiSrc.includes('if (f || c) syncComposers(measured, deferHeavyConvWork);'), 'modelOverlayChanged 不应触发多余 syncComposers');
  });
});

describe("performance-mode-hardening", () => {
  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');

  const cdp = require(path.join(ROOT, 'cdp.js'));
  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
  const rippleCore = require(path.join(ROOT, 'src/frontend/ripple-core.js'));
  const cssFlatten = require(path.join(ROOT, 'src', 'compiler', 'css-flatten.cjs'));
  const cssPack = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));

  function makeClock(startNow = 1000) {
    let now = startNow;
    let seq = 1;
    const timers = new Map();
    const rafs = new Map();
    return {
      get now() { return now; },
      set now(v) { now = v; },
      timers,
      rafs,
      performance: { now: () => now },
      setTimeout(fn, ms = 0) {
        const id = seq++;
        const delay = Math.max(0, Number(ms) || 0);
        timers.set(id, { fn, ms: delay, due: now + delay });
        return id;
      },
      clearTimeout(id) { timers.delete(id); },
      requestAnimationFrame(fn) {
        const id = seq++;
        rafs.set(id, fn);
        return id;
      },
      cancelAnimationFrame(id) { rafs.delete(id); },
      advance(deltaMs, tickMs = 16.5) {
        const end = now + deltaMs;
        while (now < end) {
          let nextTimer = null;
          for (const [id, t] of timers.entries()) {
            if (t.due <= end && (!nextTimer || t.due < nextTimer.t.due)) nextTimer = { id, t };
          }
          const nextRafTime = rafs.size > 0 ? Math.min(end, now + tickMs) : Infinity;
          if (nextTimer && nextTimer.t.due <= nextRafTime) {
            now = nextTimer.t.due;
            timers.delete(nextTimer.id);
            nextTimer.t.fn();
          } else if (nextRafTime < Infinity) {
            now = nextRafTime;
            const list = [...rafs.entries()];
            rafs.clear();
            for (const [, fn] of list) fn(now);
          } else {
            now = end;
          }
        }
      },
    };
  }

  function makeBus() {
    const m = new Map();
    return {
      add(t, fn) { if (!m.has(t)) m.set(t, new Set()); m.get(t).add(fn); },
      remove(t, fn) { m.get(t)?.delete(fn); },
      dispatch(t, ev = {}) { for (const fn of [...(m.get(t) || [])]) fn(ev); },
    };
  }

  function createSpy2dContext(counters) {
    return {
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      imageSmoothingEnabled: false,
      clearRect() { counters.clearRect += 1; },
      fillRect() { counters.fillRect += 1; },
      fillText() { counters.fillText += 1; },
      strokeRect() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arc() {},
      arcTo() {},
      roundRect() {},
      rect() {},
      clip() {},
      fill() { counters.fill += 1; },
      stroke() { counters.stroke += 1; },
      save() {},
      restore() {},
      translate() {},
      scale() {},
      setTransform() {},
      drawImage() {},
      createLinearGradient() { return { addColorStop() {} }; },
      createRadialGradient() { return { addColorStop() {} }; },
      createImageData(w, h) {
        counters.createImageData += 1;
        return { width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) };
      },
      getImageData(_x, _y, w, h) {
        return { width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) };
      },
      putImageData() { counters.putImageData += 1; },
    };
  }

  function makeFakeEl(tag, docRef, opts = {}) {
    const attrs = new Map();
    const bus = makeBus();
    const kids = [];
    const cls = new Set(String(opts.className || '').split(/\s+/).filter(Boolean));
    const counters2d = opts.counters2d || { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
    let ctx2dCache = null;

    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      dataset: {},
      width: tag === 'canvas' ? (opts.cw ?? 300) : undefined,
      height: tag === 'canvas' ? (opts.ch ?? 150) : undefined,
      clientWidth: opts.w ?? 1200,
      clientHeight: opts.h ?? 720,
      hidden: false,
      isConnected: true,
      parentNode: null,
      parentElement: null,
      ownerDocument: docRef,
      children: kids,
      style: {
        setProperty(k, v) { this[k] = String(v); },
        removeProperty(k) { delete this[k]; },
        getPropertyValue(k) { return this[k] || ''; },
      },
      classList: {
        add(...a) { a.forEach((c) => { c && cls.add(c); }); },
        remove(...a) { a.forEach((c) => { cls.delete(c); }); },
        contains: (c) => cls.has(c),
      },
      get className() { return Array.from(cls).join(' '); },
      set className(v) { cls.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => { cls.add(c); }); },
      get firstChild() { return kids[0] || null; },
      get firstElementChild() { return kids[0] || null; },
      get nextElementSibling() {
        const p = el.parentElement;
        if (!p) return null;
        const i = p.children.indexOf(el);
        return i >= 0 ? p.children[i + 1] || null : null;
      },
      setAttribute(k, v) {
        const s = String(v);
        attrs.set(k, s);
        if (k === 'data-ag-cs-perf-mode') el.dataset.agCsPerfMode = s;
        if (k === 'class') el.className = s;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'data-ag-cs-perf-mode') delete el.dataset.agCsPerfMode;
      },
      appendChild(c) { c.parentNode = c.parentElement = el; c.isConnected = true; kids.push(c); return c; },
      insertBefore(c, ref) {
        c.parentNode = c.parentElement = el;
        c.isConnected = true;
        const idx = ref ? kids.indexOf(ref) : -1;
        if (idx >= 0) kids.splice(idx, 0, c);
        else kids.push(c);
        return c;
      },
      replaceChild(n, o) {
        const idx = kids.indexOf(o);
        if (idx >= 0) { kids[idx] = n; o.parentNode = o.parentElement = null; o.isConnected = false; }
        else kids.push(n);
        n.parentNode = n.parentElement = el;
        n.isConnected = true;
        return o;
      },
      replaceWith(n) { if (el.parentNode) el.parentNode.replaceChild(n, el); },
      remove() {
        if (el.parentNode) {
          const idx = el.parentNode.children.indexOf(el);
          if (idx >= 0) el.parentNode.children.splice(idx, 1);
        }
        el.parentNode = el.parentElement = null;
        el.isConnected = false;
      },
      addEventListener(t, fn) { bus.add(t, fn); },
      removeEventListener(t, fn) { bus.remove(t, fn); },
      dispatch(t, ev = {}) { bus.dispatch(t, ev); },
      getBoundingClientRect() {
        return opts.rect || { left: 0, top: 0, width: el.clientWidth || 1200, height: el.clientHeight || 720, right: el.clientWidth || 1200, bottom: el.clientHeight || 720 };
      },
      matches(sel) {
        if (!sel) return false;
        return sel.split(',').some((raw) => {
          const s = raw.trim();
          if (!s) return false;
          if (s.startsWith('.')) return cls.has(s.slice(1));
          const m = s.match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
          if (m) return el.hasAttribute(m[1]) && (m[2] === undefined || el.getAttribute(m[1]) === m[2]);
          return el.tagName === s.toUpperCase();
        });
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (cur.matches?.(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (c.matches?.(sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      getContext(type) {
        if (typeof opts.getContext === 'function') return opts.getContext(type, el);
        if (type === '2d') {
          if (!ctx2dCache) ctx2dCache = createSpy2dContext(counters2d);
          return ctx2dCache;
        }
        return null;
      },
      _counters2d: counters2d,
    };
    return el;
  }

  // ── Bug 1: 60Hz VSync (16.5ms) 拍频不掉半帧成 30fps；120/240/300Hz 稳锁 <=60fps；balanced/quality 满血不变 ──
  test('Bug 1: 60Hz VSync (16.5ms) never beats down to 30fps in performance mode while 120/240/300Hz cap <=60fps and balanced/quality stay uncapped', () => {
    // 1) dom-bus 档位节流表
    assert.equal(domBusMod.PERF_CAPS_TABLE.performance.minFrameGapMs, 14.5, 'dom-bus performance minFrameGapMs 必须留 VSync 安全余量 14.5ms');
    assert.equal(domBusMod.PERF_CAPS_TABLE.balanced.minFrameGapMs, 0, 'balanced 必须保持 0ms 无节流');
    assert.equal(domBusMod.PERF_CAPS_TABLE.quality.minFrameGapMs, 0, 'quality 必须保持 0ms 无节流');

    const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
    const hostSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/home-ripple-host.js'), 'utf8');
    const auraSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/conv-aura.js'), 'utf8');

    // 2) ripple-worker 渲染循环采用 g * 0.88 安全余量，且对外 getPerfMinGapMs 保留 16.67 / 0 语义
    assert.ok(workerSrc.includes('n-lD<g*.88'), 'ripple-worker 内部 rAF 节流必须应用 0.88 VSync 安全余量');

    // 3) home-ripple-host 在 60Hz (16.5ms)、120Hz、240Hz、300Hz 下实测帧率
    {
      const clock = makeClock(1000);
      const docBus = makeBus();
      const winBus = makeBus();
      const mos = [];
      const doc = { hidden: false };
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', 'performance');
      const body = makeFakeEl('body', doc);
      const home = makeFakeEl('div', doc, { className: 'agy-home', w: 1280, h: 720 });
      html.appendChild(body);
      body.appendChild(home);
      doc.documentElement = html;
      doc.body = body;
      doc.createElement = (t) => makeFakeEl(t, doc);
      doc.querySelector = (s) => (s === '.agy-home' ? home : null);
      doc.querySelectorAll = () => [];
      doc.addEventListener = (t, fn) => docBus.add(t, fn);
      doc.removeEventListener = (t, fn) => docBus.remove(t, fn);

      const sb = {
        document: doc,
        devicePixelRatio: 2,
        performance: clock.performance,
        requestAnimationFrame: clock.requestAnimationFrame,
        cancelAnimationFrame: clock.cancelAnimationFrame,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        getComputedStyle: () => ({ getPropertyValue: () => '' }),
        ResizeObserver: class { observe() {} disconnect() {} },
        MutationObserver: class { constructor(cb) { this.cb = cb; mos.push(this); } observe() {} disconnect() {} },
        addEventListener: (t, fn) => winBus.add(t, fn),
        removeEventListener: (t, fn) => winBus.remove(t, fn),
        Math, Number, String, Boolean, Array, Object, Map, Set,
      };
      sb.window = sb;
      sb.globalThis = sb;
      vm.runInNewContext(workerSrc, sb);
      vm.runInNewContext(hostSrc, sb);

      assert.equal(sb.__agPrismRippleWorker.getPerfMinGapMs(doc), 16.67);
      let fieldDraws = 0;
      const mockRc = {
        RIPPLE: { cellWidth: 18, cellHeight: 24 },
        parseCssColorToRgb: () => [200, 210, 220],
        createWaveField: () => ({ active: () => true, disturb() {}, advance() {}, skimmer() {} }),
        createGlyphField: () => ({
          mode: 'webgl2',
          resize() {},
          invalidate() {},
          draw() { fieldDraws += 1; },
          needsDraw: () => true,
          busy: () => true,
          setCalmZones() {},
          releaseBackingStore() {},
          dispose() {},
        }),
        mountBrandHorizonGlow: () => ({
          mode: 'webgl2',
          resize() {},
          invalidate() {},
          draw() {},
          clear() {},
          releaseBackingStore() {},
          dispose() {},
        }),
      };

      const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
        rippleCore: mockRc,
        isDestroyed: () => false,
        isAllowed: () => true,
        isConvAllowed: () => false,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      ctl.sync();
      // 60Hz 实测 VSync 16.5ms：绝不掉成 30fps！
      const d0 = fieldDraws;
      clock.advance(1000, 16.5);
      const fps60 = fieldDraws - d0;
      assert.ok(fps60 >= 55 && fps60 <= 62, `home-ripple-host performance 档 60Hz (16.5ms) 应保持 ~60fps 而非掉半帧 30fps，实测 ${fps60}`);

      // 120Hz (8.33ms) / 240Hz (4.17ms) / 300Hz (3.33ms)：稳锁 60fps 档
      for (const [hz, dt] of [[120, 8.333], [240, 4.167], [300, 3.333]]) {
        const before = fieldDraws;
        clock.advance(1000, dt);
        const fps = fieldDraws - before;
        assert.ok(fps >= 45 && fps <= 62, `home-ripple-host performance 档 ${hz}Hz 应稳锁 ~60fps，实测 ${fps}`);
      }

      // balanced / quality 档在 240Hz 下满血无节流
      for (const mode of ['balanced', 'quality']) {
        html.setAttribute('data-ag-cs-perf-mode', mode);
        assert.equal(sb.__agPrismRippleWorker.getPerfMinGapMs(doc), 0);
        const before = fieldDraws;
        clock.advance(1000, 4.167);
        const fps = fieldDraws - before;
        assert.ok(fps >= 200, `home-ripple-host ${mode} 档 240Hz 必须满血不变，实测 ${fps}`);
      }
      ctl.unmount();
    }

    // 4) conv-aura 在 60Hz (16.5ms) 不跳帧成 30fps，300Hz 仍 <=60fps
    {
      const clock = makeClock(1000);
      const doc = { hidden: false, hasFocus: () => true };
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', 'performance');
      const seat = makeFakeEl('div', doc, { w: 900, h: 600 });
      const convView = makeFakeEl('div', doc, { w: 900, h: 600 });
      convView.setAttribute('data-testid', 'conversation-view');
      const stopBtn = makeFakeEl('button', doc);
      stopBtn.setAttribute('data-testid', 'stop-button');
      seat.appendChild(convView);
      convView.appendChild(stopBtn);
      doc.documentElement = html;
      doc.createElement = (t) => makeFakeEl(t, doc);
      doc.querySelector = () => null;
      doc.querySelectorAll = (sel) => (sel.includes('conversation-view') ? [convView] : sel.includes('stop-button') ? [stopBtn] : []);
      doc.addEventListener = () => {};
      doc.removeEventListener = () => {};

      const sb = {
        document: doc,
        devicePixelRatio: 2,
        performance: clock.performance,
        requestAnimationFrame: clock.requestAnimationFrame,
        cancelAnimationFrame: clock.cancelAnimationFrame,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        ResizeObserver: class { observe() {} disconnect() {} },
        MutationObserver: class { observe() {} disconnect() {} },
        addEventListener() {},
        removeEventListener() {},
        WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean, Date,
      };
      sb.window = sb;
      sb.globalThis = sb;
      vm.runInNewContext(workerSrc, sb);
      vm.runInNewContext(auraSrc, sb);

      let glowDraws = 0;
      const ctl = sb.__agPrismConvAura.createConvAuraController({
        isDestroyed: () => false,
        isHomeRippleEnabled: () => true,
        isMotionStandardOrUltra: () => true,
        isDarkTheme: () => true,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        getSpectrumMode: () => 'default',
        isWindowFocused: () => true,
        rippleCore: {
          resolveHorizonDpr: (raw, sc) => Math.min(raw, 2) * sc,
          mountBrandHorizonGlow: (cv) => ({
            mode: 'webgl2',
            resize(w, h, dpr) { cv.width = Math.max(1, Math.round(w * dpr)); cv.height = Math.max(1, Math.round(h * dpr)); },
            releaseBackingStore() { cv.width = cv.height = 0; },
            invalidate() {},
            clear() {},
            draw() { glowDraws += 1; },
            drawStaticSnapshot() { glowDraws += 1; },
            dispose() {},
          }),
        },
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
        runGuardedMut: (fn) => fn(),
      });
      ctl.sync();

      const d60 = glowDraws;
      clock.advance(1000, 16.5);
      const fps60 = glowDraws - d60;
      assert.ok(fps60 >= 55 && fps60 <= 62, `conv-aura performance 档 60Hz (16.5ms) 应保持 ~60fps 而非掉半帧 30fps，实测 ${fps60}`);

      const d300 = glowDraws;
      clock.advance(1000, 3.333);
      const fps300 = glowDraws - d300;
      assert.ok(fps300 <= 60 && fps300 >= 50, `conv-aura performance 档 300Hz 应封顶 <=60fps，实测 ${fps300}`);
      ctl.unmount();
    }
  });

  // ── Bug 2: 热切 performanceMode 立刻触发 optics / ripple / aura / rim 重同步 + CdpClient.cs 无 domBus 兜底 ──
  test('Bug 2: hot-switching performanceMode immediately syncs ripple/aura/rim/optics without restart and CdpClient.cs has no-domBus fallback', () => {
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const domBusSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'), 'utf8');
    const i18nCoreSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/i18n-core.js'), 'utf8');
    const clock = makeClock(1000);
    const lsMap = new Map();
    const doc = { hidden: false, readyState: 'complete', hasFocus: () => true };
    const html = makeFakeEl('html', doc);
    const head = makeFakeEl('head', doc);
    const body = makeFakeEl('body', doc, { className: 'theme-dark' });
    html.appendChild(head);
    html.appendChild(body);
    doc.documentElement = html;
    doc.head = head;
    doc.body = body;
    doc.createElement = (t) => makeFakeEl(t, doc);
    doc.getElementById = (id) => html.querySelector(`#${id}`);
    doc.querySelector = (s) => html.querySelector(s);
    doc.querySelectorAll = (s) => html.querySelectorAll(s);
    doc.addEventListener = () => {};
    doc.removeEventListener = () => {};

    const calls = { rippleSync: 0, rippleRefresh: 0, auraSync: 0, auraRefresh: 0, rimInvalidate: 0, caretBump: 0 };
    const sb = {
      document: doc,
      devicePixelRatio: 2,
      performance: clock.performance,
      requestAnimationFrame: clock.requestAnimationFrame,
      cancelAnimationFrame: clock.cancelAnimationFrame,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      setInterval: () => 1,
      clearInterval() {},
      addEventListener() {},
      removeEventListener() {},
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      localStorage: {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
      },
      navigator: { language: 'en-US', deviceMemory: 16, hardwareConcurrency: 16 },
      MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
      ResizeObserver: class { observe() {} disconnect() {} },
      WeakSet, WeakMap, Set, Map, Array, Object, Math, Number, String, Boolean, Date, JSON, RegExp, Promise, Error,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(domBusSrc, sb);
    vm.runInNewContext(i18nCoreSrc, sb);
    sb.__agPrismHomeRippleHost = {
      createHomeRippleController: () => ({
        sync() { calls.rippleSync += 1; },
        park() {},
        unmount() {},
        refreshTheme() { calls.rippleRefresh += 1; },
        triggerLiftoffBurst() {},
        triggerTideSwell() {},
        getMount: () => null,
      }),
    };
    sb.__agPrismConvAura = {
      createConvAuraController: () => ({
        prime() {},
        sync() { calls.auraSync += 1; },
        park() {},
        unmount() {},
        refreshTheme() { calls.auraRefresh += 1; },
        triggerStart() {},
        triggerLiftoffEbb() {},
        advancePhase: () => 'off',
        getInstance: () => null,
      }),
    };
    sb.__agPrismRimCanvas = {
      createPrismRimCanvasController: () => ({
        onPointerMove() {},
        cancelPendingRaf() {},
        pauseForOverlay() {},
        teardown() {},
        markDirty() {},
        invalidateMetrics() { calls.rimInvalidate += 1; },
        mountNewBoxes() {},
        rescanNow() {},
        getLastPointerPos: () => ({ x: -9999, y: -9999 }),
      }),
    };
    sb.__agPrismSmoothCaret = {
      createSmoothCaretController: () => ({
        measureSnapshot: () => [],
        applyMutations() {},
        sync() {},
        queue() {},
        teardown() {},
        bumpMetricsEpoch() { calls.caretBump += 1; },
      }),
    };
    vm.runInNewContext(uiSrc, sb);
    sb.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, performanceMode: 'balanced', language: 'en', codeHash: cdp.resolveCurrentBundleCodeHash() });
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');

    // 热切 balanced -> performance（设置面板 saveSettingsBatch 路径）
    const snap1 = { ...calls };
    sb.__agPrism.saveSettingsBatch({ performanceMode: 'performance' });
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
    assert.ok(calls.rippleSync > snap1.rippleSync, '热切 performance 必须立即触发 rippleCtl.sync()');
    assert.ok(calls.rippleRefresh > snap1.rippleRefresh, '热切 performance 必须立即触发 rippleCtl.refreshTheme()');
    assert.ok(calls.auraSync > snap1.auraSync, '热切 performance 必须立即触发 convAuraCtl.sync()');
    assert.ok(calls.auraRefresh > snap1.auraRefresh, '热切 performance 必须立即触发 convAuraCtl.refreshTheme()');
    assert.ok(calls.rimInvalidate > snap1.rimInvalidate, '热切 performance 必须立即触发 prismRimCtl.invalidateMetrics()');
    assert.ok(calls.caretBump > snap1.caretBump, '热切 performance 必须立即触发 smoothCaretCtl.bumpMetricsEpoch()');

    // 热切回 balanced -> 同样立即重同步回血
    const snap2 = { ...calls };
    sb.__agPrism.saveSettingsBatch({ performanceMode: 'balanced' });
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');
    assert.ok(calls.rippleSync > snap2.rippleSync && calls.rippleRefresh > snap2.rippleRefresh);
    assert.ok(calls.auraSync > snap2.auraSync && calls.auraRefresh > snap2.auraRefresh);
    assert.ok(calls.rimInvalidate > snap2.rimInvalidate);

    // configRefresh 在无 domBus 时也能设置 data-ag-cs-perf-mode 且表达式 < 4,000 B
    delete sb.__agDomBus;
    delete sb.__agPrismDomBus;
    const refreshExpr = cdp.buildConfigRefreshExpression({ performanceMode: 'performance' });
    assert.ok(Buffer.byteLength(refreshExpr, 'utf8') < 4000, `configRefresh 体积必须 < 4,000 B，实测 ${Buffer.byteLength(refreshExpr, 'utf8')}`);
    const rr = vm.runInNewContext(refreshExpr, sb);
    assert.equal(rr.refreshed, true);
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
    sb.__agPrism.destroy();

    // CdpClient.cs BuildConfigRefreshExpression 包含缺失 domBus 时的 data-ag-cs-perf-mode 兜底
    const cdpCs = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
    const refIdx = cdpCs.indexOf('public static string BuildConfigRefreshExpression(');
    const endIdx = cdpCs.indexOf('public static string BuildOmniClientExpression(', refIdx);
    assert.ok(refIdx > 0 && endIdx > refIdx);
    const refBlock = cdpCs.slice(refIdx, endIdx);
    assert.ok(refBlock.includes('applyPerformanceMode') && refBlock.includes('data-ag-cs-perf-mode'), 'CdpClient.cs 热刷新必须含 domBus.applyPerformanceMode 与无 domBus 时的 data-ag-cs-perf-mode 兜底');
  });

  // ── Bug 3: performance/eco 档下 WebGL2 失败或 contextlost 严禁落 CPU 逐像素 2D 软渲染，优雅 0 CPU 静态停绘 ──
  test('Bug 3: performance/eco blocks CPU 2D fallback on WebGL2 failure or contextlost across ripple-core, worker, host & conv-aura while balanced/quality keep 2D fallback', () => {
    // 1) ripple-core 直接验证
    for (const perfMode of ['performance', 'eco']) {
      const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
      const doc = { hidden: false };
      doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', perfMode);
      doc.documentElement = html;
      const cv = doc.createElement('canvas');
      const waves = rippleCore.createWaveField(10, 8);

      const field = rippleCore.createGlyphField(cv, 10, 8, waves, {});
      assert.equal(field.mode, 'none', `ripple-core createGlyphField 在 ${perfMode} 档 WebGL2 失败时必须返回 mode='none'`);
      const fieldPrefer2D = rippleCore.createGlyphField(cv, 10, 8, waves, { prefer2D: true });
      assert.equal(fieldPrefer2D.mode, 'none', `ripple-core createGlyphField 在 ${perfMode} 档 prefer2D 恢复时也严禁落入 CPU 2D`);

      const glow = rippleCore.mountBrandHorizonGlow(cv, { width: 640, height: 240 });
      assert.equal(glow.mode, 'none', `ripple-core mountBrandHorizonGlow 在 ${perfMode} 档 WebGL2 失败时必须返回 mode='none'`);
      const glowPrefer2D = rippleCore.mountBrandHorizonGlow(cv, { width: 640, height: 240, prefer2D: true });
      assert.equal(glowPrefer2D.mode, 'none', `ripple-core mountBrandHorizonGlow 在 ${perfMode} 档 prefer2D 恢复时也严禁落入 CPU 2D`);
      assert.equal(counters.putImageData, 0, `${perfMode} 档必须保持 0 putImageData`);
      assert.equal(counters.createImageData, 0, `${perfMode} 档必须保持 0 createImageData`);
    }

    // balanced / quality 保持原有 2D 优雅降级不变
    for (const richMode of ['balanced', 'quality']) {
      const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
      const doc = { hidden: false };
      doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', richMode);
      doc.documentElement = html;
      const cv = doc.createElement('canvas');
      const field = rippleCore.createGlyphField(cv, 8, 6, rippleCore.createWaveField(8, 6), {});
      const glow = rippleCore.mountBrandHorizonGlow(cv, { width: 320, height: 120 });
      assert.equal(field.mode, '2d', `${richMode} 档 WebGL2 失败仍需保持 2D 优雅降级`);
      assert.equal(glow.mode, '2d', `${richMode} 档 glow WebGL2 失败仍需保持 2D 优雅降级`);
      field.dispose();
      glow.dispose();
    }

    // 1b) ripple-worker mountManagedField / mountManagedGlow 在 performance 档拒绝二次强降 2D
    {
      const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
      const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
      const doc = { hidden: false };
      doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', 'performance');
      doc.documentElement = html;
      const sb = { document: doc, Math, Number, String, Boolean, Array, Object, Map, Set };
      sb.window = sb;
      sb.globalThis = sb;
      vm.runInNewContext(workerSrc, sb);
      let cv = doc.createElement('canvas');
      let swaps = 0;
      const sw = () => { swaps += 1; cv = doc.createElement('canvas'); return cv; };
      const mf = sb.__agPrismRippleWorker.mountManagedField({
        getCanvas: () => cv, swapCanvas: sw, cols: 8, rows: 6, dpr: 1, waves: rippleCore.createWaveField(8, 6),
        rippleCore, doc, prefer2D: false, allowWorker: false,
      });
      const mg = sb.__agPrismRippleWorker.mountManagedGlow({
        getCanvas: () => cv, swapCanvas: sw, rippleCore, doc, prefer2D: false, allowWorker: false,
      });
      assert.equal(mf.mode, 'none', 'ripple-worker mountManagedField 在 performance 档必须保持 mode=none');
      assert.equal(mg.mode, 'none', 'ripple-worker mountManagedGlow 在 performance 档必须保持 mode=none');
      assert.equal(swaps, 0, 'performance 档 WebGL2 失败后严禁再 swapCanvas 强降 2D');
    }

    // 2) home-ripple-host + 真实 ripple-core：WebGL2 失败 -> 0 CPU 静态停绘；热切 balanced <-> performance 自动淘汰/恢复 2D
    {
      const hostSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/home-ripple-host.js'), 'utf8');
      const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
      const coreSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ripple-core.js'), 'utf8');
      const clock = makeClock(1000);
      const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
      const doc = { hidden: false };
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', 'performance');
      const body = makeFakeEl('body', doc);
      const home = makeFakeEl('div', doc, { className: 'agy-home', w: 800, h: 600 });
      html.appendChild(body);
      body.appendChild(home);
      doc.documentElement = html;
      doc.body = body;
      doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
      doc.querySelector = (s) => (s === '.agy-home' ? home : null);
      doc.querySelectorAll = () => [];
      doc.addEventListener = () => {};
      doc.removeEventListener = () => {};

      const sb = {
        document: doc,
        devicePixelRatio: 2,
        performance: clock.performance,
        requestAnimationFrame: clock.requestAnimationFrame,
        cancelAnimationFrame: clock.cancelAnimationFrame,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        getComputedStyle: () => ({ getPropertyValue: () => '' }),
        ResizeObserver: class { observe() {} disconnect() {} },
        MutationObserver: class { observe() {} disconnect() {} },
        addEventListener() {},
        removeEventListener() {},
        Math, Number, String, Boolean, Array, Object, Map, Set, Float32Array, Uint8Array, Uint8ClampedArray, Uint32Array,
      };
      sb.window = sb;
      sb.globalThis = sb;
      vm.runInNewContext(coreSrc, sb);
      vm.runInNewContext(workerSrc, sb);
      vm.runInNewContext(hostSrc, sb);

      const ctl = sb.__agPrismHomeRippleHost.createHomeRippleController({
        rippleCore: sb.__agCsRippleCore,
        isDestroyed: () => false,
        isAllowed: () => true,
        isConvAllowed: () => false,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      ctl.sync();
      clock.advance(100, 16);
      const m = ctl.getMount();
      assert.equal(m.field.mode, 'none', 'home-ripple-host performance 档 WebGL2 不可用必须保持 field.mode=none');
      assert.equal(m.glow.mode, 'none', 'home-ripple-host performance 档 WebGL2 不可用必须保持 glow.mode=none');
      assert.equal(m.canvas.style.display, 'none', '无渲染器时 field canvas 必须隐藏');
      assert.equal(m.glowCanvas.style.display, 'none', '无渲染器时 glow canvas 必须隐藏');
      assert.equal(m.sleeping, true, '无渲染器时必须立即进入 0fps 休眠');
      assert.equal(clock.rafs.size, 0, '休眠后必须 0 待执行 rAF');
      assert.equal(counters.putImageData, 0, 'performance 档全程 0 putImageData');

      // 热切到 balanced -> 恢复 2D 优雅降级；再热切回 performance -> 立即丢弃 2D 回归 0 CPU 静态
      html.setAttribute('data-ag-cs-perf-mode', 'balanced');
      ctl.refreshTheme();
      assert.equal(m.field.mode, '2d');
      assert.equal(m.glow.mode, '2d');

      html.setAttribute('data-ag-cs-perf-mode', 'performance');
      ctl.refreshTheme();
      assert.equal(m.field.mode, 'none');
      assert.equal(m.glow.mode, 'none');
      assert.equal(m.sleeping, true);
      assert.equal(clock.rafs.size, 0);
      ctl.unmount();

      // 2b) performance 档下 WebGL2 初次成功但随后连续 2 次 webglcontextlost -> 严禁落 2D，直接 0fps 停绘
      let lostF = null, lostG = null;
      const lostRc = {
        ...sb.__agCsRippleCore,
        createGlyphField(cv, cols, rows, waves, opts) {
          if (opts?.prefer2D) return sb.__agCsRippleCore.createGlyphField(cv, cols, rows, waves, opts);
          lostF = opts?.onContextLost || null;
          return { mode: 'webgl2', resize() {}, invalidate() {}, draw() {}, needsDraw: () => false, busy: () => false, setCalmZones() {}, releaseBackingStore() {}, dispose() {} };
        },
        mountBrandHorizonGlow(cv, opts) {
          if (opts?.prefer2D) return sb.__agCsRippleCore.mountBrandHorizonGlow(cv, opts);
          lostG = opts?.onContextLost || null;
          return { mode: 'webgl2', resize() {}, invalidate() {}, draw() {}, clear() {}, releaseBackingStore() {}, dispose() {} };
        },
      };
      const ctlLost = sb.__agPrismHomeRippleHost.createHomeRippleController({
        rippleCore: lostRc,
        isDestroyed: () => false,
        isAllowed: () => true,
        isConvAllowed: () => false,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      });
      ctlLost.sync();
      assert.equal(ctlLost.getMount().field.mode, 'webgl2');
      lostF?.(); lostG?.();
      clock.advance(40, 16);
      lostF?.(); lostG?.();
      clock.advance(40, 16);
      assert.equal(ctlLost.getMount().field.mode, 'none', 'performance 档连续 contextlost 绝不可降级 CPU 2D');
      assert.equal(ctlLost.getMount().glow.mode, 'none', 'performance 档 glow 连续 contextlost 绝不可降级 CPU 2D');
      assert.equal(ctlLost.getMount().sleeping, true);
      assert.equal(clock.rafs.size, 0);
      ctlLost.unmount();
    }

    // 3) conv-aura + 真实 ripple-core：performance 档 WebGL2 失败直接停绘 0fps；balanced 档正常 2D
    {
      const auraSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/conv-aura.js'), 'utf8');
      const workerSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'), 'utf8');
      const coreSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ripple-core.js'), 'utf8');
      const clock = makeClock(1000);
      const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
      const doc = { hidden: false, hasFocus: () => true };
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-perf-mode', 'performance');
      const seat = makeFakeEl('div', doc, { w: 800, h: 600 });
      const convView = makeFakeEl('div', doc, { w: 800, h: 600 });
      convView.setAttribute('data-testid', 'conversation-view');
      const stopBtn = makeFakeEl('button', doc);
      stopBtn.setAttribute('data-testid', 'stop-button');
      seat.appendChild(convView);
      convView.appendChild(stopBtn);
      doc.documentElement = html;
      doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters, getContext: (type) => (type === '2d' ? createSpy2dContext(counters) : null) });
      doc.querySelector = () => null;
      doc.querySelectorAll = (sel) => (sel.includes('conversation-view') ? [convView] : sel.includes('stop-button') ? [stopBtn] : []);
      doc.addEventListener = () => {};
      doc.removeEventListener = () => {};

      const sb = {
        document: doc,
        devicePixelRatio: 2,
        performance: clock.performance,
        requestAnimationFrame: clock.requestAnimationFrame,
        cancelAnimationFrame: clock.cancelAnimationFrame,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        ResizeObserver: class { observe() {} disconnect() {} },
        MutationObserver: class { observe() {} disconnect() {} },
        addEventListener() {},
        removeEventListener() {},
        WeakSet, Set, Map, Array, Object, Math, Number, String, Boolean, Date, Float32Array, Uint8Array, Uint8ClampedArray, Uint32Array,
      };
      sb.window = sb;
      sb.globalThis = sb;
      vm.runInNewContext(coreSrc, sb);
      vm.runInNewContext(workerSrc, sb);
      vm.runInNewContext(auraSrc, sb);

      const ctl = sb.__agPrismConvAura.createConvAuraController({
        isDestroyed: () => false,
        isHomeRippleEnabled: () => true,
        isMotionStandardOrUltra: () => true,
        isDarkTheme: () => true,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        getSpectrumMode: () => 'default',
        isWindowFocused: () => true,
        rippleCore: sb.__agCsRippleCore,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
        runGuardedMut: (fn) => fn(),
      });
      ctl.sync();
      clock.advance(200, 16);
      const inst = ctl.getInstance();
      assert.equal(inst.glow.mode, 'none', 'conv-aura performance 档 WebGL2 不可用必须保持 glow.mode=none');
      assert.equal(inst.canvas.style.display, 'none');
      assert.equal(inst.sleeping, true);
      assert.equal(clock.rafs.size, 0);
      assert.equal(clock.timers.size, 0);
      assert.equal(counters.putImageData, 0);
      ctl.unmount();
    }
  });

  // ── Bug 4: performance 档专属漏网降载（prism-rim-canvas 停绘归零、dual-mascot-rig DPR<=1、style.css 聚焦降载），0 影响 balanced/quality ──
  test('Bug 4: performance-only drains disable prism-rim-canvas, cap dual-mascot-rig DPR to 1, and scope style.css decorations while leaving balanced/quality intact', () => {
    // 1) prism-rim-canvas：balanced/quality 正常绘制；performance/eco 立即停绘归零释放；切回 balanced 恢复
    {
      const rimSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'), 'utf8');
      const clock = makeClock(1000);
      const doc = { hidden: false };
      const html = makeFakeEl('html', doc);
      html.setAttribute('data-ag-cs-ambient', '1');
      html.setAttribute('data-ag-cs-motion', 'ultra');
      html.setAttribute('data-ag-cs-theme', 'dark');
      html.setAttribute('data-ag-cs-perf-mode', 'balanced');
      const box = makeFakeEl('div', doc, {
        className: 'surface-composer-card',
        rect: { left: 100, top: 100, width: 400, height: 80, right: 500, bottom: 180 },
      });
      box.setAttribute('data-ag-cs-prism-box', '1');
      const counters = { createImageData: 0, putImageData: 0, fillRect: 0, fillText: 0, clearRect: 0, fill: 0, stroke: 0 };
      doc.documentElement = html;
      doc.createElement = (t) => makeFakeEl(t, doc, { counters2d: counters });
      doc.getElementById = () => null;
      doc.querySelectorAll = (sel) => {
        if (sel.includes('data-ag-cs-prism-box')) return [box];
        if (sel.includes('ag-cs-prism-rim-cv')) return box.children.filter((c) => c.classList.contains('ag-cs-prism-rim-cv'));
        return [];
      };
      doc.addEventListener = () => {};
      doc.removeEventListener = () => {};

      const sb = {
        document: doc,
        devicePixelRatio: 2,
        performance: clock.performance,
        requestAnimationFrame: clock.requestAnimationFrame,
        cancelAnimationFrame: clock.cancelAnimationFrame,
        setTimeout: clock.setTimeout,
        clearTimeout: clock.clearTimeout,
        getComputedStyle: () => ({ borderRadius: '14px', getPropertyValue: () => '' }),
        addEventListener() {},
        removeEventListener() {},
        Math, Number, String, Boolean, Array, Object, Map, Set,
      };
      sb.window = sb;
      sb.globalThis = sb;
      vm.runInNewContext(rimSrc, sb);

      const ctl = sb.__agPrismRimCanvas.createPrismRimCanvasController({
        isDestroyed: () => false,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getAmbientIntensity: () => 1,
        canMountRealCanvas: () => true,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
        runGuardedMut: (fn) => fn(),
      });
      ctl.onPointerMove({ clientX: 220, clientY: 140, target: box });
      clock.advance(40, 16);
      const cv = box.querySelector('.ag-cs-prism-rim-cv');
      assert.ok(cv && cv.width > 0 && cv.height > 0, 'balanced 档必须完整绘制指针跟随棱镜 Canvas');
      assert.ok(counters.stroke > 0 || counters.fill > 0, 'balanced 档必须实际绘制棱镜光晕');

      // 切入 performance -> invalidateMetrics 立即停绘归零释放
      html.setAttribute('data-ag-cs-perf-mode', 'performance');
      ctl.invalidateMetrics();
      assert.equal(cv.width, 0, 'performance 档必须将棱镜 Canvas 宽度归零释放');
      assert.equal(cv.height, 0, 'performance 档必须将棱镜 Canvas 高度归零释放');
      const drawsAtPerf = counters.stroke + counters.fill;
      ctl.onPointerMove({ clientX: 260, clientY: 140, target: box });
      clock.advance(80, 16);
      assert.equal(counters.stroke + counters.fill, drawsAtPerf, 'performance 档移动指针严格 0 棱镜重绘');
      assert.equal(clock.rafs.size, 0, 'performance 档移动指针严格 0 rAF 调度');

      // 切回 quality -> 完整恢复指针跟随棱镜
      html.setAttribute('data-ag-cs-perf-mode', 'quality');
      ctl.invalidateMetrics();
      ctl.onPointerMove({ clientX: 280, clientY: 140, target: box });
      clock.advance(40, 16);
      assert.ok(cv.width > 0 && cv.height > 0, '切回 quality 档必须恢复棱镜 Canvas');
      assert.ok(counters.stroke + counters.fill > drawsAtPerf, '切回 quality 档必须恢复棱镜绘制');
      ctl.teardown();
    }

    // 2) dual-mascot-rig：2x 高分屏下 performance 封顶 DPR=1 (96x84)，balanced/quality 保持 DPR=2 (192x168)，热切同步缩放
    {
      const rigSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/dual-mascot-rig.js'), 'utf8');
      const mountAt = (perfMode) => {
        const clock = makeClock(1000);
        const mos = [];
        const doc = { hidden: false };
        const html = makeFakeEl('html', doc);
        html.setAttribute('data-ag-cs-perf-mode', perfMode);
        const body = makeFakeEl('body', doc);
        const host = makeFakeEl('div', doc, { w: 480, h: 120 });
        html.appendChild(body);
        body.appendChild(host);
        doc.documentElement = html;
        doc.body = body;
        doc.createElement = (t) => makeFakeEl(t, doc);
        doc.querySelector = () => null;
        doc.querySelectorAll = () => [];
        doc.addEventListener = () => {};
        doc.removeEventListener = () => {};

        const sb = {
          document: doc,
          devicePixelRatio: 2,
          performance: clock.performance,
          requestAnimationFrame: clock.requestAnimationFrame,
          cancelAnimationFrame: clock.cancelAnimationFrame,
          setTimeout: clock.setTimeout,
          clearTimeout: clock.clearTimeout,
          setInterval: () => 1,
          clearInterval() {},
          addEventListener() {},
          removeEventListener() {},
          matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
          MutationObserver: class { constructor(cb) { this.cb = cb; mos.push(this); } observe() {} disconnect() {} },
          ResizeObserver: class { observe() {} disconnect() {} },
          Math, Number, String, Boolean, Array, Object, Map, Set, WeakMap, WeakSet, Date, encodeURIComponent,
        };
        sb.window = sb;
        sb.globalThis = sb;
        doc.defaultView = sb;
        vm.runInNewContext(rigSrc, sb);
        const rig = sb.__agDualMascotRig.mountDualMascotStage(host, { mode: 'crab' });
        const actorCvs = host.querySelectorAll('canvas').filter((c) => c.width > 0);
        return { rig, html, mos, actorCvs };
      };

      const perf = mountAt('performance');
      assert.ok(perf.actorCvs.length >= 2);
      assert.equal(perf.actorCvs[0].width, 96, 'performance 档 2x 屏主宠 Canvas 宽度必须锁 DPR=1 (96)');
      assert.equal(perf.actorCvs[0].height, 84, 'performance 档 2x 屏主宠 Canvas 高度必须锁 DPR=1 (84)');
      perf.rig.dispose();

      for (const mode of ['balanced', 'quality']) {
        const rich = mountAt(mode);
        assert.equal(rich.actorCvs[0].width, 192, `${mode} 档 2x 屏主宠 Canvas 必须保持 DPR=2 (192)`);
        assert.equal(rich.actorCvs[0].height, 168, `${mode} 档 2x 屏主宠 Canvas 必须保持 DPR=2 (168)`);
        // 热切到 performance -> 通过属性监听自动降载 DPR 至 1
        rich.html.setAttribute('data-ag-cs-perf-mode', 'performance');
        for (const mo of rich.mos) mo.cb([{ type: 'attributes', attributeName: 'data-ag-cs-perf-mode', target: rich.html }]);
        assert.equal(rich.actorCvs[0].width, 96, `${mode} -> performance 热切必须实时将主宠 Canvas 降至 96`);
        assert.equal(rich.actorCvs[0].height, 84, `${mode} -> performance 热切必须实时将主宠 Canvas 降至 84`);
        rich.rig.dispose();
      }
    }

    // 3) style.css 扁平化产物精准校验：仅在 performance 作用域关纯装饰模糊/滚动合成/流光，保留加载状态语义且 0 影响默认档
    {
      const rawCss = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
      const flatCss = cssPack.minifyCss(cssFlatten.flattenNestedCss(cssPack.minifyCss(rawCss)));
      assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] [data-testid="conversation-view"]::before{animation:none!important;animation-timeline:auto!important;opacity:0!important}'));
      assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] :is(.ag-cs-model-glyph,[data-ag-cs-sonar="1"]){filter:none!important;animation:none!important}'));
      assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] .ag-cs-liftoff-veil{display:none!important}'));
      assert.ok(flatCss.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"] :is([data-ag-overview-running="1"],[data-ag-sp-running="1"],[data-ag-cs-caustic="1"],[data-ag-cs-fiber-camp])::after{animation:none!important}'));

      // 聚焦态 performance 规则不得隐藏或暂停状态加载环语义
      const perfLine = rawCss
        .split('\n')
        .find((l) => l.includes('html[data-ag-cs-style][data-ag-cs-perf-mode="performance"]') && l.includes('.ag-cs-liftoff-veil')) || '';
      assert.ok(perfLine, '必须存在聚焦态 performance 降载规则行');
      assert.equal(perfLine.includes('status-loading-spinner'), false, '聚焦态 performance 规则必须保留加载环状态语义可见');
      assert.equal(perfLine.includes('input-cancel-button'), false, '聚焦态 performance 规则必须保留停止按钮语义可见');

      // 默认 balanced/quality 的 @supports 滚动驱动顶栏与 model-glyph 规则完好未破坏
      assert.ok(rawCss.includes('@supports (animation-timeline:scroll()){html[data-ag-cs-style] [data-testid="conversation-view"]::before{opacity:0;animation:ag-cs-top-fade linear both;animation-timeline:scroll(nearest block);animation-range:0px 28px}}'));
    }
  });
});

describe("runtime-bus-and-reflow-guards", () => {
  // 模块域单测：Wave P3-C 运行时总线零放大、PR #120 同步回流清除、alert.css RTL :has 剥离、thought-client 切页零同步批测与 Worker 零 MSAA 守护

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');
  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
  const rippleWorkerMod = require(path.join(ROOT, 'src', 'runtime', 'ripple-worker.js'));
  const homeRippleMod = require(path.join(ROOT, 'src/frontend/home-ripple-host.js'));
  const streamChoreoMod = require(path.join(ROOT, 'src/frontend/stream-choreography.js'));
  const cdp = require(path.join(ROOT, 'cdp.js'));

  const HAS_TOK = ':h' + 'as(';

  function createRichMockDom() {
    let now = 1000;
    let nextTimerId = 1;
    let nextRafId = 1;
    const timers = new Map();
    const rafs = new Map();
    const mos = [];
    const ios = [];
    const winListeners = new Map();
    const docListeners = new Map();

    function matchesSimple(el, rawSel) {
      if (!el || el.nodeType !== 1) return false;
      const parts = String(rawSel || '').split(',').map((s) => s.trim()).filter(Boolean);
      for (const part of parts) {
        const tokens = part.split(/\s+/).filter(Boolean);
        const matchAtom = (node, atom) => {
          if (!node || node.nodeType !== 1) return false;
          let rest = atom;
          const tagM = rest.match(/^[a-zA-Z0-9_-]+/);
          if (tagM) {
            if (node.tagName !== tagM[0].toUpperCase()) return false;
            rest = rest.slice(tagM[0].length);
          }
          const notMatches = [...rest.matchAll(/:not\(([^)]+)\)/g)];
          rest = rest.replace(/:not\([^)]+\)/g, '');
          for (const nm of notMatches) {
            if (matchAtom(node, nm[1])) return false;
          }
          const idM = rest.match(/#([a-zA-Z0-9_-]+)/);
          if (idM && node.id !== idM[1]) return false;
          for (const cm of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
            if (!node.classList.contains(cm[1])) return false;
          }
          for (const am of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
            const k = am[1].trim();
            if (am[2] !== undefined) {
              if (node.getAttribute(k) !== am[2]) return false;
            } else if (!node.hasAttribute(k)) return false;
          }
          return true;
        };
        if (tokens.length === 1) {
          if (matchAtom(el, tokens[0])) return true;
        } else if (tokens.length >= 2) {
          if (!matchAtom(el, tokens[tokens.length - 1])) continue;
          let cur = el.parentElement;
          let ti = tokens.length - 2;
          while (cur && ti >= 0) {
            if (matchAtom(cur, tokens[ti])) ti -= 1;
            cur = cur.parentElement;
          }
          if (ti < 0) return true;
        }
      }
      return false;
    }

    function makeText(v) {
      return {
        nodeType: 3,
        nodeValue: String(v ?? ''),
        get data() { return this.nodeValue; },
        set data(x) { this.nodeValue = String(x ?? ''); },
        isConnected: true,
        parentElement: null,
        parentNode: null,
      };
    }

    function makeEl(tag = 'div', attrs = {}) {
      const attrMap = new Map();
      const styleProps = new Map();
      const children = [];
      const listeners = new Map();
      const el = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        id: '',
        className: '',
        dir: '',
        hidden: false,
        disabled: false,
        media: '',
        decoding: '',
        loading: '',
        isConnected: true,
        clientWidth: 900,
        clientHeight: 600,
        offsetHeight: 40,
        scrollTop: 0,
        width: 0,
        height: 0,
        dataset: {},
        sheet: { disabled: false },
        parentElement: null,
        parentNode: null,
        ownerDocument: null,
        children,
        childNodes: children,
        classList: {
          add(...cs) {
            const s = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
            for (const c of cs) if (c) s.add(c);
            el.className = [...s].join(' ');
            attrMap.set('class', el.className);
          },
          remove(...cs) {
            const s = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
            for (const c of cs) s.delete(c);
            el.className = [...s].join(' ');
            attrMap.set('class', el.className);
          },
          contains(c) { return String(el.className || '').split(/\s+/).includes(c); },
        },
        style: {
          cssText: '',
          display: '',
          visibility: '',
          position: '',
          width: '',
          height: '',
          setProperty(k, v) { styleProps.set(k, String(v)); },
          removeProperty(k) { styleProps.delete(k); },
          getPropertyValue(k) { return styleProps.get(k) || ''; },
        },
        get textContent() {
          if (this._rawText !== undefined) return this._rawText;
          return children.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
        },
        set textContent(v) {
          this._rawText = undefined;
          children.length = 0;
          const s = String(v ?? '');
          if (s) {
            const tn = makeText(s);
            tn.parentElement = this;
            tn.parentNode = this;
            children.push(tn);
          }
        },
        get firstChild() { return children[0] || null; },
        get firstElementChild() { return children.find((c) => c.nodeType === 1) || null; },
        get lastElementChild() {
          for (let i = children.length - 1; i >= 0; i -= 1) if (children[i].nodeType === 1) return children[i];
          return null;
        },
        get nextSibling() {
          const p = this.parentElement;
          if (!p) return null;
          const idx = p.childNodes.indexOf(this);
          return idx >= 0 ? p.childNodes[idx + 1] || null : null;
        },
        get nextElementSibling() {
          const p = this.parentElement;
          if (!p) return null;
          const idx = p.childNodes.indexOf(this);
          for (let i = idx + 1; i < p.childNodes.length; i += 1) if (p.childNodes[i].nodeType === 1) return p.childNodes[i];
          return null;
        },
        get previousElementSibling() {
          const p = this.parentElement;
          if (!p) return null;
          const idx = p.childNodes.indexOf(this);
          for (let i = idx - 1; i >= 0; i -= 1) if (p.childNodes[i].nodeType === 1) return p.childNodes[i];
          return null;
        },
        getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
        setAttribute(k, v) {
          const sv = String(v);
          attrMap.set(k, sv);
          if (k === 'id') this.id = sv;
          if (k === 'class') this.className = sv;
          if (k === 'dir') this.dir = sv;
          if (k === 'media') this.media = sv;
        },
        hasAttribute(k) { return attrMap.has(k); },
        removeAttribute(k) {
          attrMap.delete(k);
          if (k === 'dir') this.dir = '';
          if (k === 'media') this.media = '';
        },
        appendChild(c) {
          if (!c) return c;
          if (c.parentNode && c.parentNode !== this) c.parentNode.removeChild?.(c);
          c.parentElement = this;
          c.parentNode = this;
          children.push(c);
          return c;
        },
        insertBefore(c, ref) {
          if (!c) return c;
          if (c.parentNode) c.parentNode.removeChild?.(c);
          c.parentElement = this;
          c.parentNode = this;
          const idx = ref ? children.indexOf(ref) : -1;
          if (idx >= 0) children.splice(idx, 0, c);
          else children.push(c);
          return c;
        },
        removeChild(c) {
          const idx = children.indexOf(c);
          if (idx >= 0) {
            children.splice(idx, 1);
            c.parentElement = null;
            c.parentNode = null;
          }
          return c;
        },
        remove() { this.parentNode?.removeChild?.(this); },
        contains(other) {
          for (let cur = other; cur; cur = cur.parentElement || cur.parentNode) if (cur === this) return true;
          return false;
        },
        matches(sel) { return matchesSimple(this, sel); },
        closest(sel) {
          for (let cur = this; cur; cur = cur.parentElement) if (matchesSimple(cur, sel)) return cur;
          return null;
        },
        querySelectorAll(sel) {
          const out = [];
          const walk = (node) => {
            for (const ch of node.children || []) {
              if (ch.nodeType !== 1) continue;
              if (matchesSimple(ch, sel)) out.push(ch);
              walk(ch);
            }
          };
          walk(this);
          return out;
        },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
        getElementsByTagName(t) {
          const up = String(t).toUpperCase();
          const out = [];
          const walk = (node) => {
            for (const ch of node.children || []) {
              if (ch.nodeType !== 1) continue;
              if (up === '*' || ch.tagName === up) out.push(ch);
              walk(ch);
            }
          };
          walk(this);
          return out;
        },
        getBoundingClientRect() { return { left: 10, top: 20, width: 240, height: 48, right: 250, bottom: 68 }; },
        checkVisibility() { return !this.hidden && this.style.display !== 'none'; },
        addEventListener(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, new Set());
          listeners.get(ev).add(fn);
        },
        removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
        dispatchEvent(ev) { for (const fn of listeners.get(ev?.type) || []) fn(ev); },
        getContext() { return null; },
      };
      for (const [k, v] of Object.entries(attrs || {})) {
        if (k === 'text') el.textContent = v;
        else if (k === 'className') el.setAttribute('class', v);
        else el.setAttribute(k, v);
      }
      return el;
    }

    const html = makeEl('html');
    const head = makeEl('head');
    const body = makeEl('body');
    html.appendChild(head);
    html.appendChild(body);

    const doc = {
      nodeType: 9,
      documentElement: html,
      head,
      body,
      hidden: false,
      activeElement: null,
      hasFocus: () => true,
      createElement: (t) => { const e = makeEl(t); e.ownerDocument = doc; return e; },
      createElementNS: (_ns, t) => { const e = makeEl(t); e.ownerDocument = doc; return e; },
      createTextNode: makeText,
      getElementById: (id) => html.querySelector(`#${id}`),
      querySelector: (sel) => html.querySelector(sel),
      querySelectorAll: (sel) => html.querySelectorAll(sel),
      getElementsByClassName: (cls) => html.querySelectorAll(`.${cls}`),
      addEventListener(ev, fn) {
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev).add(fn);
      },
      removeEventListener(ev, fn) { docListeners.get(ev)?.delete(fn); },
      dispatchEvent(ev) { for (const fn of docListeners.get(ev?.type) || []) fn(ev); },
    };
    html.ownerDocument = head.ownerDocument = body.ownerDocument = doc;

    class MockMO {
      constructor(cb) { this.cb = cb; this.active = false; this.target = null; this.opts = null; mos.push(this); }
      observe(target, opts) { this.active = true; this.target = target; this.opts = opts; }
      disconnect() { this.active = false; }
      takeRecords() { return []; }
      emit(recs) { if (this.active) this.cb(recs); }
    }

    class MockIO {
      constructor(cb, opts) { this.cb = cb; this.opts = opts || {}; this.observed = new Set(); this.active = true; ios.push(this); }
      observe(el) { this.observed.add(el); }
      unobserve(el) { this.observed.delete(el); }
      disconnect() { this.observed.clear(); this.active = false; }
      emit(entries) { if (this.active) this.cb(entries); }
    }

    const perfObj = { now: () => now };
    const setTimerFn = (fn, ms = 0) => {
      const id = nextTimerId++;
      timers.set(id, { fn, due: now + Math.max(0, Number(ms) || 0) });
      return id;
    };
    const clearTimerFn = (id) => { timers.delete(id); };
    const rafFn = (fn) => {
      const id = nextRafId++;
      rafs.set(id, fn);
      return id;
    };
    const cafFn = (id) => { rafs.delete(id); };

    const lsMap = new Map();
    const win = {
      document: doc,
      performance: perfObj,
      navigator: { language: 'zh-CN', languages: ['zh-CN'] },
      location: { pathname: '/c/11111111-1111-1111-1111-111111111111', href: 'http://localhost/' },
      innerWidth: 1440,
      innerHeight: 900,
      devicePixelRatio: 2,
      MutationObserver: MockMO,
      IntersectionObserver: MockIO,
      CSS: { supports: () => true },
      Event: class MockEvent { constructor(type) { this.type = type; } },
      CustomEvent: class MockCustomEvent { constructor(type, o) { this.type = type; this.detail = o?.detail; } },
      localStorage: {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
      },
      getComputedStyle: () => ({ getPropertyValue: () => '', display: 'block', visibility: 'visible', position: 'static' }),
      setTimeout: setTimerFn,
      clearTimeout: clearTimerFn,
      setInterval: () => 1,
      clearInterval: () => {},
      requestAnimationFrame: rafFn,
      cancelAnimationFrame: cafFn,
      addEventListener(ev, fn) {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev).add(fn);
      },
      removeEventListener(ev, fn) { winListeners.get(ev)?.delete(fn); },
      dispatchEvent(ev) { for (const fn of winListeners.get(ev?.type) || []) fn(ev); },
    };
    win.window = win;
    win.globalThis = win;
    win.self = win;
    doc.defaultView = win;

    const flushRafs = (stepMs = 16) => {
      now += stepMs;
      const batch = [...rafs.entries()];
      rafs.clear();
      for (const [, fn] of batch) fn(now);
    };
    const advance = (ms) => {
      const target = now + ms;
      while (true) {
        let earliestId = null;
        let earliest = null;
        for (const [id, t] of timers.entries()) {
          if (t.due <= target && (!earliest || t.due < earliest.due)) { earliestId = id; earliest = t; }
        }
        if (!earliest) break;
        timers.delete(earliestId);
        now = Math.max(now, earliest.due);
        earliest.fn();
      }
      now = target;
    };

    return { win, doc, html, head, body, makeEl, makeText, mos, ios, flushRafs, advance, getNow: () => now, setNow: (v) => { now = v; } };
  }

  test('v2.42 isolated and wrapped ephemeral tool statuses translate on mutation without a manual scan', () => {
    const env = createRichMockDom();
    delete env.win.IntersectionObserver;
    let translations = 0;
    env.win.__agPrismThoughtBridge = { call: async () => ({}), translateStream: async () => { translations++; return {}; } };
    const conv = env.body.appendChild(env.makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-1' }));
    const list = conv.appendChild(env.makeEl('div', { 'data-testid': 'autoscroll-viewport' }));
    for (const file of ['vendor/thought-translator/tool-step-verbs.js', 'vendor/thought-translator/thought-client.js',
      'src/frontend/stream-choreography.js', 'src/frontend/ui-runtime.js']) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), env.win);
    }
    const cfg = { ...cdp.DEFAULT_CONFIG, mascot: 'off', language: 'zh-CN', thoughtTranslate: 'ai', translateToolSummaries: true };
    env.win.__agCsUiMain(cfg);
    env.win.__agPrismThought.sync(cfg);
    const drain = () => { for (let i = 0; i < 4; i++) { env.flushRafs(); env.advance(150); } };
    try {
      drain();
      const root = env.mos.find(m => m.active && m.target === env.html);
      for (const wrap of [false, true]) {
        const label = env.makeEl('span', { 'data-testid': 'ephemeral-tool-status', text: 'Preparing tool calls' });
        const node = wrap ? env.makeEl('div') : label;
        if (wrap) node.appendChild(label);
        list.appendChild(node);
        drain();
        assert.equal(label.textContent, 'Preparing tool calls');
        root.emit([{ type: 'childList', target: list, addedNodes: [node], removedNodes: [] }]);
        drain();
        assert.equal(label.textContent, '正在准备工具调用');
      }
      assert.equal(translations, 0);
    } finally { env.win.__agPrismThought.destroy(); env.win.__agPrism.destroy(); }
  });

  test('v2.42 send icons launch for both IDs and Enter ignores active typeahead completions', () => {
    const env = createRichMockDom();
    let sends = 0;
    env.win.__agAnimatedIcons = { renderIcon: () => '<svg></svg>' };
    env.win.__agPrismConvAura = {
      createConvAuraController: () => ({
        sync() {}, refreshTheme() {}, unmount() {}, setActiveView() {}, setSemanticState() {}, prime() {}, wake() {},
        getInstance: () => null, advancePhase: () => 'off', triggerStart() { sends++; },
      }),
    };
    const box = env.makeEl('div', { 'data-testid': 'agent-input-box' });
    const editor = env.makeEl('div', { role: 'combobox', contenteditable: 'true' });
    box.appendChild(editor);
    const buttons = ['send-button', 'input-send-button', 'input-cancel-button', 'stop-button'].map((id) => {
      const button = env.makeEl('button', { 'data-testid': id });
      button.appendChild(env.makeEl('svg'));
      return box.appendChild(button);
    });
    env.body.appendChild(box);
    for (const file of ['stream-choreography.js', 'ui-runtime.js']) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/frontend', file), 'utf8'), env.win);
    }
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off' });
    env.flushRafs();
    assert.deepEqual(buttons.map((b) => b.getAttribute('data-ag-cs-icon-injected')), ['arrow-up-launch', 'arrow-up-launch', null, null]);
    const enter = () => env.win.dispatchEvent({ type: 'keydown', target: editor, key: 'Enter' });
    editor.setAttribute('aria-expanded', 'true');
    enter();
    editor.setAttribute('aria-expanded', 'false');
    editor.setAttribute('aria-activedescendant', 'typeahead-item-0');
    enter();
    editor.removeAttribute('aria-activedescendant');
    const menu = env.makeEl('div', { 'data-mention-menu': '' });
    env.body.appendChild(menu);
    enter();
    menu.removeAttribute('data-mention-menu');
    menu.setAttribute('role', 'listbox');
    enter();
    assert.equal(sends, 0);
    menu.setAttribute('data-state', 'closed');
    enter();
    assert.equal(sends, 1);
    menu.removeAttribute('data-state');
    menu.hidden = true;
    enter();
    assert.equal(sends, 2);
    const pre = env.makeEl('pre', { 'data-ag-cs-rich-pre': '1', 'data-ag-cs-code-sticky': '1' });
    env.body.appendChild(pre);
    env.win.__agPrism.destroy();
    assert.equal(pre.hasAttribute('data-ag-cs-rich-pre'), false, 'core fallback cleans markers even without a mounted enhancer');
    assert.equal(pre.hasAttribute('data-ag-cs-code-sticky'), false);
  });

  test('v2.42 running sheet sends overlay updates for portal mount, status changes and close', () => {
    const env = createRichMockDom();
    const shell = env.makeEl('div', { 'data-ag-cs-overview-shell': '1' });
    shell.appendChild(env.makeEl('div', { 'data-testid': 'overview-panel' }));
    env.body.appendChild(shell);
    for (const file of ['stream-choreography.js', 'host-workbench-enhancer.js', 'ui-runtime.js']) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/frontend', file), 'utf8'), env.win);
    }
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off' });
    const flush = () => { env.flushRafs(); env.flushRafs(); };
    flush();
    const observer = env.mos.find((m) => m.active && m.target === env.html);
    const card = env.makeEl('div', { 'data-testid': 'running-items-card' });
    const status = env.makeEl('span', { 'data-testid': 'status-task-running' });
    card.appendChild(status);
    env.body.appendChild(card);
    observer.emit([{ type: 'childList', target: env.body, addedNodes: [card], removedNodes: [] }]);
    flush();
    assert.equal(shell.getAttribute('data-ag-overview-running'), '1');
    assert.equal(card.style.getPropertyValue('margin-bottom'), '');
    status.remove();
    observer.emit([{ type: 'childList', target: card, addedNodes: [], removedNodes: [status] }]);
    flush();
    assert.equal(shell.hasAttribute('data-ag-overview-running'), false);
    card.appendChild(status);
    observer.emit([{ type: 'childList', target: card, addedNodes: [status], removedNodes: [] }]);
    flush();
    assert.equal(shell.getAttribute('data-ag-overview-running'), '1');
    card.setAttribute('data-state', 'closed');
    observer.emit([{ type: 'attributes', target: card, attributeName: 'data-state' }]);
    flush();
    assert.equal(shell.hasAttribute('data-ag-overview-running'), false);
    env.win.__agPrism.destroy();
  });

  // ── 1) ui-runtime: isConvRunning(true) 透传 + onRootMutations 批量上限保护 (bS >= 40) + 编辑器光标保护 ──
  test('1) ui-runtime: forwards skipSyncVis=true to convAuraMod.isConvRunning on hot paths & caps bulk mutation classification at 40 while preserving inEditor caretDirty', () => {
    const env = createRichMockDom();
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');

    const convRunCalls = [];
    const caretQueueCalls = [];
    env.win.__agPrismConvAura = {
      isConvRunning(skipSyncVis, view) {
        convRunCalls.push({ skipSyncVis, view });
        return false;
      },
      createConvAuraController: () => ({
        sync() {}, refreshTheme() {}, unmount() {}, getInstance: () => null,
        setActiveView() {}, setSemanticState() {}, prime() {}, wake() {}, triggerStart() {}, advancePhase: () => 'off',
      }),
    };
    env.win.__agPrismSmoothCaret = {
      createSmoothCaretController: () => ({
        queue(...args) { caretQueueCalls.push(args); },
        sync() {}, applyMutations() {}, measureSnapshot: () => null,
        bumpMetricsEpoch() {}, invalidateSelection() {}, teardown() {},
      }),
    };

    const conv = env.makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-1' });
    const msgList = env.makeEl('div', { 'data-testid': 'autoscroll-viewport' });
    const inputBox = env.makeEl('div', { 'data-testid': 'agent-input-box' });
    const card = env.makeEl('div', { className: 'surface-composer-card' });
    const editor = env.makeEl('div', { contenteditable: 'true' });
    card.appendChild(editor);
    inputBox.appendChild(card);
    conv.appendChild(msgList);
    conv.appendChild(inputBox);
    env.body.appendChild(conv);

    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    vm.runInNewContext(scSrc, env.win);
    vm.runInNewContext(uiSrc, env.win);
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: true });
    env.flushRafs(16);
    env.advance(50);

    // 校验所有增量热路径（scheduleSync / runSync / scheduleHostEnhancerSync）调用 isConvRunning 均传递 skipSyncVis === true（0 同步 checkVisibility 风险）
    const rootMo = env.mos.find((m) => m.active && m.target === env.html);
    assert.ok(rootMo, 'ui-runtime root MutationObserver must be active');

    // 触发非 full 的 low-pri 变更（flags.l）以及主题属性变更（flags.t），覆盖 scheduleSync + runSync + scheduleHostEnhancerSync 三处热路径
    const preBlock = env.makeEl('pre', { text: 'console.log(1)' });
    msgList.appendChild(preBlock);
    rootMo.emit([{ type: 'childList', target: msgList, addedNodes: [preBlock], removedNodes: [] }]);
    env.flushRafs(16);
    env.advance(50);
    rootMo.emit([{ type: 'attributes', target: env.body, attributeName: 'class' }]);
    env.flushRafs(16);
    env.advance(50);

    assert.ok(convRunCalls.length >= 2, `ui-runtime must invoke convAuraMod.isConvRunning on incremental scheduleSync/runSync/enhancer paths (got ${convRunCalls.length})`);
    assert.ok(convRunCalls.every((c) => c.skipSyncVis === true), `Every hot-path isConvRunning call must pass skipSyncVis=true, got ${JSON.stringify(convRunCalls)}`);

    // 校验 onRootMutations 批量上限保护：一次切页挂入 80 个复杂子树时，bS >= 40 后短路不再逐节点跑 classifyDirtySubtree
    let qsCount = 0;
    const bulkNodes = [];
    for (let i = 0; i < 80; i += 1) {
      const n = env.makeEl('div', { className: 'turn-block' });
      n.appendChild(env.makeEl('span', { text: `msg-${i}` }));
      const origQs = n.querySelector.bind(n);
      n.querySelector = (s) => { qsCount += 1; return origQs(s); };
      msgList.appendChild(n);
      bulkNodes.push(n);
    }
    const syncBefore = env.win.__agPrism.getState().perf.syncCount;
    rootMo.emit([{ type: 'childList', target: msgList, addedNodes: bulkNodes, removedNodes: [] }]);
    assert.ok(qsCount <= 40 * 3, `Bulk mutation cap (bS>=40) must cap subtree querySelector probes (got ${qsCount} for 80 nodes)`);

    env.flushRafs(16);
    env.advance(120);
    env.flushRafs(16);
    assert.ok(env.win.__agPrism.getState().perf.syncCount > syncBefore, 'Bulk mutation short-circuit must still schedule a sync');
    assert.ok(convRunCalls.every((c) => c.skipSyncVis === true), 'Post-mutation scheduleSync/runSync must still pass skipSyncVis=true');

    // 校验编辑器内打字增删节点保持 caretDirty（平滑光标正常排队），且绝不误置 dirtyFlags.c 导致全量 sync
    caretQueueCalls.length = 0;
    const syncBeforeType = env.win.__agPrism.getState().perf.syncCount;
    const typedSpan = env.makeEl('span', { text: 'a' });
    editor.appendChild(typedSpan);
    rootMo.emit([{ type: 'childList', target: editor, addedNodes: [typedSpan], removedNodes: [] }]);
    assert.ok(caretQueueCalls.length >= 1, 'inEditor DOM mutation must still queue smoothCaretCtl');
    env.flushRafs(16);
    env.advance(120);
    env.flushRafs(16);
    assert.equal(env.win.__agPrism.getState().perf.syncCount, syncBeforeType, 'inEditor plain text/span mutation must NOT dirty composer sync');

    env.win.__agPrism.destroy();
  });

  // ── 2) stream-choreography: veil & sidebar glide pill 迁入 #ag-prism-overlay-portal + isConvRunning(true) ──
  test('2) stream-choreography: mounts liftoff veil & sidebar glide pill inside #ag-prism-overlay-portal (0 body direct append) and calls isConvRunning(true)', () => {
    const env = createRichMockDom();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevPerf = globalThis.performance;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    globalThis.document = env.doc;
    globalThis.window = env.win;
    globalThis.performance = env.win.performance;
    globalThis.requestAnimationFrame = env.win.requestAnimationFrame;
    globalThis.cancelAnimationFrame = env.win.cancelAnimationFrame;

    try {
      const runningArgs = [];
      const ctl = streamChoreoMod.createStreamChoreographyController({
        motionEngine: { spring() {}, stagger() {}, glideIndicator() {} },
        isDestroyed: () => false,
        isMotionStandardOrUltra: () => true,
        isMotionUltra: () => true,
        isConvRunning: (skip) => { runningArgs.push(skip); return false; },
        isThoughtIsolatedNode: () => false,
        isThoughtMutationRecord: () => false,
        isManagedThoughtPanel: () => false,
        setAttrIfChanged: (el, k, v) => { if (el && el.getAttribute(k) !== v) el.setAttribute(k, v); },
        runGuardedMut: (fn) => fn(),
        cloneCachedSvgElement: () => null,
        buildBrandMarkSvg: () => '',
        applySingleHostIcon: () => {},
        rippleCtl: null,
        convAuraCtl: null,
        notifyMascot: () => {},
      });

      // 1. Home -> FormalConv 触发 liftoff veil
      const home = env.makeEl('div', { className: 'agy-home' });
      const homeIb = env.makeEl('div', { 'data-testid': 'agent-input-box' });
      home.appendChild(homeIb);
      env.body.appendChild(home);
      ctl.syncHeroRouteChoreography({ inHome: true, formalConv: null, checkCaustics: false });

      home.remove();
      const conv = env.makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-2' });
      const convIb = env.makeEl('div', { 'data-testid': 'agent-input-box' });
      conv.appendChild(convIb);
      env.body.appendChild(conv);
      ctl.syncHeroRouteChoreography({ inHome: false, formalConv: conv, checkCaustics: false });

      const portal = env.doc.getElementById('ag-prism-overlay-portal');
      assert.ok(portal, '#ag-prism-overlay-portal must be created lazily');
      assert.equal(portal.getAttribute('data-ag-owned'), '1');
      assert.ok(portal.style.cssText.includes('contain:layout style'), 'Portal must enable contain:layout style');
      const veil = env.doc.querySelector('.ag-cs-liftoff-veil');
      assert.ok(veil && veil.parentElement === portal, 'Liftoff veil must mount inside #ag-prism-overlay-portal, NOT document.body');

      // 2. 侧边栏切换触发 sidebar glide pill
      const list = env.makeEl('div', { 'data-testid': 'conversation-list-sidebar' });
      const row1 = env.makeEl('div', { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': 'c1', 'data-selected': 'true' });
      const row2 = env.makeEl('div', { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': 'c2', 'data-selected': 'false' });
      list.appendChild(row1);
      list.appendChild(row2);
      env.body.appendChild(list);

      const snap1 = ctl.measureSidebarSelectionSnapshot();
      ctl.syncSidebarSelectionGlide(snap1);
      row1.setAttribute('data-selected', 'false');
      row2.setAttribute('data-selected', 'true');
      const snap2 = ctl.measureSidebarSelectionSnapshot();
      ctl.syncSidebarSelectionGlide(snap2);

      const pill = env.doc.querySelector('.ag-cs-sidebar-glide-pill');
      assert.ok(pill && pill.parentElement === portal, 'Sidebar glide pill must mount inside #ag-prism-overlay-portal, NOT document.body');
      assert.equal(env.body.children.filter((c) => c.classList.contains('ag-cs-liftoff-veil') || c.classList.contains('ag-cs-sidebar-glide-pill')).length, 0, '0 direct veil/pill children on document.body');

      // 3. syncHeroCCaustics + syncDualStreamEngine 均传 isConvRunning(true)
      runningArgs.length = 0;
      ctl.syncHeroCCaustics([]);
      ctl.syncDualStreamEngine();
      assert.ok(runningArgs.length >= 2, 'Both syncHeroCCaustics and syncDualStreamEngine must call isConvRunning');
      assert.ok(runningArgs.every((a) => a === true), `stream-choreography must always pass skipSyncVis=true to isConvRunning, got ${JSON.stringify(runningArgs)}`);

      ctl.clearTransientTimers();
      ctl.disconnectStreamObserver();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.performance = prevPerf;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCaf;
    }
  });

  // ── 3) home-ripple-host: isCB() 250ms 缓存 + isConvRunning(true) + conv DPR<=1.25 + conv minGap>=16ms + noRen() ──
  test('3) home-ripple-host: caches isCB() within 250ms, passes isConvRunning(true), caps conv DPR<=1.25 & cadence>=16ms while keeping home crisp, and preserves noRen()', () => {
    const env = createRichMockDom();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevPerf = globalThis.performance;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const prevSt = globalThis.setTimeout;
    const prevCt = globalThis.clearTimeout;
    globalThis.document = env.doc;
    globalThis.window = env.win;
    globalThis.performance = env.win.performance;
    globalThis.requestAnimationFrame = env.win.requestAnimationFrame;
    globalThis.cancelAnimationFrame = env.win.cancelAnimationFrame;
    globalThis.setTimeout = env.win.setTimeout;
    globalThis.clearTimeout = env.win.clearTimeout;

    try {
      env.html.setAttribute('data-ag-cs-perf-mode', 'quality');
      const mainBody = env.makeEl('div', { 'data-main-content-body': '1' });
      const conv = env.makeEl('div', { 'data-testid': 'conversation-view' });
      mainBody.appendChild(conv);
      env.body.appendChild(mainBody);

      let holeQsCount = 0;
      const origDocQs = env.doc.querySelector.bind(env.doc);
      env.doc.querySelector = (sel) => {
        if (String(sel).includes('data-has-browser-hole')) holeQsCount += 1;
        return origDocQs(sel);
      };

      const runArgs = [];
      let drawCalls = 0;
      const mockRc = {
        RIPPLE: { cellWidth: 7, cellHeight: 15 },
        parseCssColorToRgb: () => null,
        createWaveField: () => ({ active: () => true, disturb() {}, advance() {}, skimmer() {} }),
        createGlyphField: () => ({
          mode: 'webgl2',
          draw() { drawCalls += 1; },
          resize() {},
          dispose() {},
          invalidate() {},
          setCalmZones() {},
          needsDraw: () => true,
          busy: () => true,
        }),
      };

      const ctl = homeRippleMod.createHomeRippleController({
        rippleCore: mockRc,
        isDestroyed: () => false,
        isAllowed: () => true,
        isConvAllowed: () => true,
        getConvLevel: () => 'full',
        isConvRunning: (skip) => { runArgs.push(skip); return false; },
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        getAccentTone: () => 'follow',
        setAttrIfChanged: (el, k, v) => { if (el && el.getAttribute(k) !== v) el.setAttribute(k, v); },
      });

      ctl.sync();
      const mount = ctl.getMount();
      assert.ok(mount && mount.mode === 'conv', 'Should mount in conv mode');
      assert.ok(mount.dpr <= 1.25, `conv mode DPR must be capped <= 1.25 even on DPR=2 quality mode (got ${mount.dpr})`);

      // 多次热帧和 pointermove（在 250ms 窗口内）应命中 isCB() 缓存（0 次额外 browser-hole querySelector）
      const holeAfterMount = holeQsCount;
      for (let i = 0; i < 6; i += 1) {
        env.flushRafs(4); // 仅前进 4ms（< 16ms conv 封顶，同时 < 250ms 缓存窗口）
        mount.onMove({ clientX: 50 + i * 5, clientY: 60 });
      }
      assert.equal(holeQsCount, holeAfterMount, `isCB() must stay cached within 250ms window (extra queries: ${holeQsCount - holeAfterMount})`);
      assert.ok(runArgs.length > 0 && runArgs.every((a) => a === true), `home-ripple-host must always pass skipSyncVis=true to isConvRunning, got ${JSON.stringify(runArgs)}`);

      // 在 24ms 窗口内（6x 4ms），由于 conv minGap >= 16ms，实际重绘次数必须受限（不会每 4ms 重绘一次）
      assert.ok(drawCalls <= 3, `conv active frame cadence must be capped >= 16ms (got ${drawCalls} draws in 24ms)`);

      // 切回 home 模式时恢复完整 DPR (2.0 in quality)
      mainBody.remove();
      const home = env.makeEl('div', { className: 'agy-home' });
      env.body.appendChild(home);
      ctl.sync();
      env.flushRafs(16);
      assert.equal(ctl.getMount().mode, 'home');
      assert.equal(ctl.getMount().dpr, 2, 'home mode must keep full quality DPR=2.0 without degradation');
      ctl.unmount();

      // 验证 noRen() 完整保留：当 WebGL2/2D 都返回 mode:'none' 时立刻进入 sleeping
      const noneCtl = homeRippleMod.createHomeRippleController({
        rippleCore: {
          ...mockRc,
          createGlyphField: () => ({ mode: 'none', draw() {}, resize() {}, dispose() {}, invalidate() {}, setCalmZones() {}, needsDraw: () => true, busy: () => true }),
        },
        isDestroyed: () => false,
        isAllowed: () => true,
        isConvAllowed: () => false,
        getConvLevel: () => 'off',
        isConvRunning: () => false,
        isDarkTheme: () => true,
        motionReduced: () => false,
        getMinFrameGapMs: () => 0,
        getAmbientIntensity: () => 1,
        getAccentTone: () => 'follow',
        setAttrIfChanged: (el, k, v) => { if (el && el.getAttribute(k) !== v) el.setAttribute(k, v); },
      });
      noneCtl.sync();
      assert.equal(noneCtl.getMount().sleeping, true, 'noRen() must immediately put ripple host into idle sleep');
      noneCtl.unmount();
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.performance = prevPerf;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCaf;
      globalThis.setTimeout = prevSt;
      globalThis.clearTimeout = prevCt;
    }
  });

  // ── 4) ui-runtime: #ag-prism-host-alert-css 在 LTR 默认页彻底剥离 6 条 RTL-has 规则，插入 RTL 时按需恢复，destroy 完整复原 ──
  test('4) ui-runtime: strips all 6 RTL-has rules from #ag-prism-host-alert-css on LTR pages, lazily restores on RTL insertion/attr, and restores original CSS on destroy', () => {
    const env = createRichMockDom();
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');

    const alertCssWith6Rtl = [
      '/* remark-github-blockquote-alert/alert.css */',
      '.markdown-alert{padding:8px;border-left:4px solid currentColor}',
      `.markdown-alert-note${HAS_TOK}:dir(rtl)){border-left:none;border-right:4px solid blue}`,
      `:is(.markdown-alert-tip,.markdown-alert-important)${HAS_TOK}:dir(rtl)){border-left:none;border-right:4px solid green}`,
      `.keep-ltr, .markdown-alert-warning${HAS_TOK}:dir(rtl)){color:orange}`,
      `@layer components{ .markdown-alert-caution${HAS_TOK}:dir(rtl)){border-right:4px solid red} }`,
      `:is(.markdown-alert)${HAS_TOK}:is(p,div):dir(rtl)){text-align:right}`,
      `.markdown-alert-title${HAS_TOK}:dir(rtl)){flex-direction:row-reverse}`,
    ].join('\n');

    const hostSt1 = env.makeEl('style', { text: alertCssWith6Rtl });
    const hostSt2 = env.makeEl('style', { text: alertCssWith6Rtl });
    env.body.appendChild(hostSt1);
    env.body.appendChild(hostSt2);

    vm.runInNewContext(uiSrc, env.win);
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: false });

    const singleton = env.doc.getElementById('ag-prism-host-alert-css');
    assert.ok(singleton, 'Singleton #ag-prism-host-alert-css must exist');
    assert.equal(singleton.textContent.includes(HAS_TOK), false, `Default LTR singleton must contain 0 ${HAS_TOK} rules, got:\n${singleton.textContent}`);
    assert.ok(singleton.textContent.includes('.markdown-alert{padding:8px;border-left:4px solid currentColor}'), 'Normal LTR alert rules must remain intact');
    assert.ok(singleton.textContent.includes('.keep-ltr{color:orange}'), 'Mixed selector rule must retain its non-RTL selector .keep-ltr');
    assert.equal(/^\s*\//.test(singleton.textContent.replace(/\/\*[\s\S]*?\*\//g, '')), false, 'Leading CSS comment must NOT leave dangling "/" corruption');

    // 动态插入带 dir="rtl" 的内容后，按需恢复完整 RTL alert.css
    const rootMo = env.mos.find((m) => m.active && m.target === env.html);
    const rtlDiv = env.makeEl('div', { dir: 'rtl', text: 'مرحبا' });
    env.body.appendChild(rtlDiv);
    rootMo.emit([{ type: 'childList', target: env.body, addedNodes: [rtlDiv], removedNodes: [] }]);
    env.flushRafs(16);
    env.advance(120);
    env.flushRafs(16);
    assert.equal(singleton.textContent, alertCssWith6Rtl, 'Singleton must lazily restore full alert.css once an RTL element enters DOM');

    // destroy() 必须把原始完整 CSS 复原回全部被去重的宿主 <style>
    env.win.__agPrism.destroy();
    assert.equal(env.doc.getElementById('ag-prism-host-alert-css'), null);
    assert.equal(hostSt1.textContent, alertCssWith6Rtl);
    assert.equal(hostSt2.textContent, alertCssWith6Rtl);

    // 初始 LTR -> 属性变更 dir="rtl" 也必须触发恢复
    const env2 = createRichMockDom();
    const stOnly = env2.makeEl('style', { text: alertCssWith6Rtl });
    env2.body.appendChild(stOnly);
    vm.runInNewContext(uiSrc, env2.win);
    env2.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: false });
    const s2 = env2.doc.getElementById('ag-prism-host-alert-css');
    assert.equal(s2.textContent.includes(HAS_TOK), false);
    const mo2 = env2.mos.find((m) => m.active && m.target === env2.html);
    env2.html.setAttribute('dir', 'rtl');
    mo2.emit([{ type: 'attributes', target: env2.html, attributeName: 'dir' }]);
    env2.flushRafs(16);
    env2.advance(120);
    env2.flushRafs(16);
    assert.equal(s2.textContent, alertCssWith6Rtl, 'Attribute mutation dir="rtl" must lazily restore full alert.css');
    env2.win.__agPrism.destroy();
  });

  // ── 5) dom-bus: 全局 characterData 变更零广播放大（非 characterData 订阅者 0 回调、0 filter 扫描、混合批次剔除 characterData） ──
  test('5) dom-bus: prevents characterData broadcast amplification to non-characterData subscribers on pure & mixed batches', () => {
    const env = createRichMockDom();
    const bus = domBusMod.createInstance(env.doc, env.win);

    const i18nBatches = [];
    const uiBatches = [];
    const enhBatches = [];
    let enhFilterCalls = 0;

    const u1 = bus.subscribe('host-i18n-dom', (m) => i18nBatches.push(m), {
      doc: env.doc, win: env.win,
      observeOptions: { childList: true, subtree: true, characterData: true },
    });
    const u2 = bus.subscribe('ui-runtime-root', (m) => uiBatches.push(m), {
      doc: env.doc, win: env.win, priority: 'high',
      observeOptions: { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'dir'] },
    });
    const u3 = bus.subscribe('host-workbench-enhancer', (m) => enhBatches.push(m), {
      doc: env.doc, win: env.win,
      observeOptions: { childList: true, subtree: true },
      filter: (m) => { enhFilterCalls += 1; return m.type === 'childList'; },
    });

    const rootMo = env.mos.find((m) => m.active && m.target === env.html);
    assert.ok(rootMo && rootMo.opts.characterData === true, 'rootMo must enable characterData for host-i18n-dom');

    // 1. 纯流式吐字 characterData 洪峰（50 条）：ui-runtime 与 enhancer 必须 0 回调、0 filter 调用
    const cdBurst = Array.from({ length: 50 }, (_, i) => ({ type: 'characterData', target: env.makeText(`tok-${i}`) }));
    rootMo.emit(cdBurst);
    assert.equal(i18nBatches.length, 1);
    assert.equal(i18nBatches[0].length, 50);
    assert.equal(uiBatches.length, 0, 'ui-runtime-root must NOT be woken by pure characterData streaming burst');
    assert.equal(enhBatches.length, 0, 'host-workbench-enhancer must NOT be woken by pure characterData streaming burst');
    assert.equal(enhFilterCalls, 0, 'Non-characterData subscriber filter must NOT be evaluated on pure characterData burst');

    // 2. 混合批次（characterData + childList + attributes）：非 characterData 订阅者严禁收到任何 characterData 记录
    const dummyDiv = env.makeEl('div');
    rootMo.emit([
      { type: 'characterData', target: env.makeText('stream-1') },
      { type: 'characterData', target: env.makeText('stream-2') },
      { type: 'childList', target: env.body, addedNodes: [dummyDiv], removedNodes: [] },
      { type: 'attributes', target: dummyDiv, attributeName: 'class' },
    ]);
    assert.equal(uiBatches.length, 1);
    assert.equal(uiBatches[0].length, 2, 'ui-runtime-root must receive only childList + matching attribute');
    assert.equal(uiBatches[0].some((r) => r.type === 'characterData'), false, 'ui-runtime-root must NEVER receive characterData records');
    assert.equal(enhBatches.length, 1);
    assert.equal(enhBatches[0].length, 1, 'host-workbench-enhancer must receive only childList');
    assert.equal(enhFilterCalls, 1, 'enhancer filter must only inspect the 1 childList record (characterData & attributes skipped)');

    u1(); u2(); u3();
    bus.dispose(env.doc, env.win);
  });

  // ── 6) thought-client: 切页首帧 hasVisIo() 下 0 同步 getBoundingClientRect / checkVisibility 批测 + 无 IO 回退单批上限 32 ──
  test('6) thought-client: defers unobserved page-switch targets to shared IO (0 sync getBoundingClientRect/checkVisibility) and caps sync probe fallback at 32', async () => {
    const env = createRichMockDom();
    const bus = domBusMod.createInstance(env.doc, env.win);
    env.win.__agDomBus = env.win.__agPrismDomBus = bus;

    const thoughtSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'thought-translator', 'thought-client.js'), 'utf8');
    const conv = env.makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': 'long-conv' });
    const sidebar = env.makeEl('div', { 'data-testid': 'conversation-list-sidebar' });
    env.body.appendChild(sidebar);
    env.body.appendChild(conv);

    let rectCount = 0;
    let visCount = 0;
    const instrument = (el) => {
      const origRect = el.getBoundingClientRect.bind(el);
      const origVis = el.checkVisibility.bind(el);
      el.getBoundingClientRect = () => { rectCount += 1; return origRect(); };
      el.checkVisibility = () => { visCount += 1; return origVis(); };
      return el;
    };

    // 构造 10 个历史展开思考块 + 1 个最新思考块（仅最新块允许即时处理，历史块须交给 IO 零同步回流）
    const histPanels = [];
    for (let i = 0; i < 10; i += 1) {
      const wrap = env.makeEl('div');
      const trig = instrument(env.makeEl('button', { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true', text: `Thought for ${i + 1}s` }));
      const body = instrument(env.makeEl('div', { text: `Analyzing module ${i} architecture and verifying layout boundaries carefully.` }));
      wrap.appendChild(trig);
      wrap.appendChild(body);
      conv.appendChild(wrap);
      histPanels.push(body);
    }
    // 1 个最新块（未展开不阻塞）
    const latestWrap = env.makeEl('div');
    latestWrap.appendChild(env.makeEl('button', { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'false', text: 'Thought for 2s' }));
    latestWrap.appendChild(env.makeEl('div', { text: 'Latest thought body.' }));
    conv.appendChild(latestWrap);

    // 构造 8 个展开工具组（内含嵌套 tool-call-row）
    const toolBodies = [];
    const nestedRows = [];
    for (let i = 0; i < 8; i += 1) {
      const grp = env.makeEl('div');
      const tBtn = env.makeEl('button', { 'data-testid': 'tool-group-collapsible', 'aria-expanded': 'true', text: `Ran ${i + 1} tools` });
      const tBody = instrument(env.makeEl('div'));
      const row = instrument(env.makeEl('div', { 'data-testid': 'tool-call-row', text: `Searched files in workspace directory ${i}` }));
      tBody.appendChild(row);
      grp.appendChild(tBtn);
      grp.appendChild(tBody);
      conv.appendChild(grp);
      toolBodies.push(tBody);
      nestedRows.push(row);
    }

    // 构造 8 条侧边栏标题
    const titleRows = [];
    for (let i = 0; i < 8; i += 1) {
      const r = instrument(env.makeEl('div', { 'data-testid': 'conversation-row-sidebar', text: `Refactor runtime bus ${i}` }));
      sidebar.appendChild(r);
      titleRows.push(r);
    }

    // mock fetch 拦截翻译请求（本地零外网）
    const fetchedTexts = [];
    env.win.fetch = async (_url, init) => {
      const bodyObj = JSON.parse(String(init?.body || '{}'));
      const arr = Array.isArray(bodyObj.texts) ? bodyObj.texts : [bodyObj.text || ''];
      fetchedTexts.push(...arr);
      return { ok: true, json: async () => ({ ok: true, translations: arr.map((t) => `[译]${t}`), text: `[译]${arr[0] || ''}` }) };
    };

    vm.runInNewContext(thoughtSrc, env.win);
    assert.ok(env.win.__agPrismThought, 'thought-client must mount global API');
    env.win.__agPrismThought.sync({
      thoughtTranslate: 'machine',
      thoughtTrigger: 'expand',
      thoughtView: 'immersive',
      language: 'zh-CN',
    });
    env.win.__agPrismThought.setTranslateTitles?.(true);
    env.win.__agPrismThought.setTranslateToolSummaries?.(true);

    rectCount = 0;
    visCount = 0;
    env.win.__agPrismThought.scanImmediate?.();
    env.advance(100);
    env.flushRafs(16);

    // 首帧扫描：所有未观测的历史思考块/工具容器/嵌套工具行/侧边栏标题均 0 同步 getBoundingClientRect & 0 checkVisibility
    assert.equal(rectCount, 0, `First-frame page-switch scan with hasVisIo() must execute 0 sync getBoundingClientRect on unobserved targets (got ${rectCount})`);
    assert.equal(visCount, 0, `First-frame page-switch scan with hasVisIo() must execute 0 sync checkVisibility on unobserved targets (got ${visCount})`);

    // 校验 IO 已注册历史思考块与工具容器，且未重复观测工具容器内部的嵌套 tool-call-row
    const io = env.ios.find((x) => x.active);
    assert.ok(io, 'Shared IntersectionObserver must be active');
    assert.ok(io.observed.has(histPanels[0]), 'Historical thought panel must be registered on shared IO');
    assert.ok(io.observed.has(toolBodies[0]), 'Tool group container must be registered on shared IO');
    assert.equal(io.observed.has(nestedRows[0]), false, 'Nested tool-call-row inside observed tool container must NOT be double-observed');

    // 触发 IO 首回调：仅目标进入视口后按需处理，且仍为 0 同步 getBoundingClientRect
    io.emit([
      { target: histPanels[0], isIntersecting: true },
      { target: toolBodies[0], isIntersecting: true },
      { target: titleRows[0], isIntersecting: true },
    ]);
    env.advance(50);
    env.flushRafs(16);
    assert.equal(rectCount, 0, `IO visibility callback path must also avoid sync getBoundingClientRect (got ${rectCount})`);

    env.win.__agPrismThought.destroy();
    bus.dispose(env.doc, env.win);

    // 无 IO 环境降级校验：单批同步 rect 探测上限严格 <= 32
    const envNoIo = createRichMockDom();
    delete envNoIo.win.IntersectionObserver;
    const conv2 = envNoIo.makeEl('div', { 'data-testid': 'conversation-view', 'data-cascade-id': 'no-io-conv' });
    envNoIo.body.appendChild(conv2);
    let noIoRects = 0;
    for (let i = 0; i < 60; i += 1) {
      const w = envNoIo.makeEl('div');
      const b = envNoIo.makeEl('button', { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true', text: `Thought ${i}` });
      const p = envNoIo.makeEl('div', { text: `Long fallback thought block number ${i} checking batch cap.` });
      p.getBoundingClientRect = () => { noIoRects += 1; return { left: 0, top: 5000, width: 200, height: 40, right: 200, bottom: 5040 }; };
      w.appendChild(b); w.appendChild(p); conv2.appendChild(w);
    }
    envNoIo.win.fetch = async () => ({ ok: true, json: async () => ({ ok: true, translations: [] }) });
    vm.runInNewContext(thoughtSrc, envNoIo.win);
    envNoIo.win.__agPrismThought.sync({ thoughtTranslate: 'machine', thoughtTrigger: 'expand', language: 'zh-CN' });
    noIoRects = 0;
    envNoIo.win.__agPrismThought.scanImmediate?.();
    assert.ok(noIoRects > 0 && noIoRects <= 32, `Without IO, sync getBoundingClientRect probes per scan must be capped at 32 (got ${noIoRects})`);
    envNoIo.win.__agPrismThought.destroy();
  });

  // ── 7) ripple-worker: Worker WebGL2 显式禁 MSAA/depth/stencil + quality 模式下柔和光晕 DPR<=1.5（同时保留主页点阵 2.0 锐利度） ──
  test('7) ripple-worker: disables MSAA/depth/stencil on Worker WebGL2 contexts and caps quality glow DPR <= 1.5 while preserving crisp home ripple DPR 2.0', () => {
    const expectedGlOpts = 'antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false';
    assert.ok(rippleWorkerMod.PROBE_WORKER_SRC.includes(expectedGlOpts), 'PROBE_WORKER_SRC must explicitly disable MSAA/depth/stencil');
    assert.ok(rippleWorkerMod.RENDER_WORKER_SRC.includes(expectedGlOpts), 'RENDER_WORKER_SRC must explicitly disable MSAA/depth/stencil');

    const qualityDoc = {
      documentElement: {
        dataset: { agCsPerfMode: 'quality' },
        getAttribute: (k) => (k === 'data-ag-cs-perf-mode' ? 'quality' : null),
      },
    };
    const glowDprDefault = rippleWorkerMod.resolveGlowDpr(2, qualityDoc);
    const glowDprScaled = rippleWorkerMod.resolveGlowDpr(2, qualityDoc, 0.7);
    assert.ok(glowDprDefault > 0.75 && glowDprDefault <= 1.5, `quality glow DPR must be capped <= 1.5 (got ${glowDprDefault})`);
    assert.ok(glowDprScaled > 0.75 && glowDprScaled <= 1.5, `quality scaled glow DPR must be capped <= 1.5 (got ${glowDprScaled})`);
    assert.equal(rippleWorkerMod.resolveRippleDpr(2, qualityDoc), 2.0, 'quality home glyph field DPR must remain crisp at 2.0');
    assert.equal(rippleWorkerMod.getPerfProfile(qualityDoc).msaa, true, 'PERF_PROFILES.quality.msaa contract for 3D crystal must remain intact');
  });
});

describe("dom-bus-mo-isolation", () => {
  // 模块域单测：dom-bus 静默 discardMutations / 根属性 MO 隔离 / omni 悬停局部化 / host-i18n 静态外壳白名单与阻塞容器剪枝 / thought-client IO 增量追踪

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');
  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
  const hostI18nMod = require(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'));
  const omniMod = require(path.join(ROOT, 'vendor', 'omni-viewer', 'omni-client.js'));

  async function waitFor(predicate, timeoutMs = 2000, stepMs = 15) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate()) return true;
      await new Promise((r) => setTimeout(r, stepMs));
    }
    return Boolean(predicate());
  }

  function makeMockEl(tag = 'div', attrs = {}) {
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    const children = [];
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      className: attrs.class || '',
      hidden: false,
      isConnected: true,
      parentElement: null,
      parentNode: null,
      children,
      childNodes: children,
      dataset: {},
      classList: {
        add(...cs) {
          const s = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
          for (const c of cs) if (c) s.add(c);
          el.className = [...s].join(' ');
          attrMap.set('class', el.className);
        },
        remove(...cs) {
          const s = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
          for (const c of cs) s.delete(c);
          el.className = [...s].join(' ');
          attrMap.set('class', el.className);
        },
        contains(c) { return String(el.className || '').split(/\s+/).includes(c); },
      },
      style: {
        setProperty() {},
        removeProperty() {},
        getPropertyValue() { return ''; },
      },
      get textContent() {
        if (this._text !== undefined) return this._text;
        return children.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
      },
      set textContent(v) {
        children.length = 0;
        const s = String(v ?? '');
        if (s) {
          const tn = makeMockText(s);
          tn.parentElement = this;
          tn.parentNode = this;
          children.push(tn);
        }
      },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children.find((c) => c.nodeType === 1) || null; },
      get childElementCount() { return children.filter((c) => c.nodeType === 1).length; },
      get nextSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const idx = p.childNodes.indexOf(this);
        return idx >= 0 ? p.childNodes[idx + 1] || null : null;
      },
      get nextElementSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const idx = p.childNodes.indexOf(this);
        for (let i = idx + 1; i < p.childNodes.length; i++) if (p.childNodes[i].nodeType === 1) return p.childNodes[i];
        return null;
      },
      get previousSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const idx = p.childNodes.indexOf(this);
        return idx > 0 ? p.childNodes[idx - 1] || null : null;
      },
      get previousElementSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const idx = p.childNodes.indexOf(this);
        for (let i = idx - 1; i >= 0; i--) if (p.childNodes[i].nodeType === 1) return p.childNodes[i];
        return null;
      },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
      },
      hasAttribute(k) { return attrMap.has(k); },
      removeAttribute(k) { attrMap.delete(k); },
      appendChild(c) {
        if (!c) return c;
        if (c.parentNode) c.parentNode.removeChild?.(c);
        c.parentElement = this;
        c.parentNode = this;
        children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (!c) return c;
        if (c.parentNode) c.parentNode.removeChild?.(c);
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) { children.splice(i, 1); c.parentElement = c.parentNode = null; }
        return c;
      },
      remove() { if (this.parentNode) this.parentNode.removeChild?.(this); },
      contains(other) {
        let cur = other;
        while (cur) { if (cur === this) return true; cur = cur.parentElement || cur.parentNode; }
        return false;
      },
      matches(sel) {
        const matchSimple = (node, s) => {
          if (!node || node.nodeType !== 1) return false;
          let rest = s.trim();
          if (!rest) return false;
          const attrsRe = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
          for (const m of rest.matchAll(attrsRe)) {
            const [, k, v] = m;
            if (!node.hasAttribute(k)) return false;
            if (v !== undefined && node.getAttribute(k) !== v) return false;
          }
          rest = rest.replace(attrsRe, '');
          if (!rest) return true;
          const cls = String(node.className || '').split(/\s+/).filter(Boolean);
          for (const part of rest.match(/#[a-z0-9_-]+|\.[a-z0-9_-]+|^[a-z0-9_-]+/gi) || []) {
            if (part.startsWith('#')) { if (node.id !== part.slice(1)) return false; }
            else if (part.startsWith('.')) { if (!cls.includes(part.slice(1))) return false; }
            else if (node.tagName !== part.toUpperCase()) return false;
          }
          return true;
        };
        const matchOne = (s) => {
          const parts = s.trim().split(/\s+/).filter(Boolean);
          if (!parts.length) return false;
          if (!matchSimple(this, parts[parts.length - 1])) return false;
          let cur = this.parentElement;
          for (let i = parts.length - 2; i >= 0; i--) {
            while (cur && !matchSimple(cur, parts[i])) cur = cur.parentElement;
            if (!cur) return false;
            cur = cur.parentElement;
          }
          return true;
        };
        return sel.split(',').map((x) => x.trim()).filter(Boolean).some(matchOne);
      },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              if (c.matches(sel)) out.push(c);
              walk(c);
            }
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(type, fn, opts) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push({ fn, opts });
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (!arr) return;
        const idx = arr.findIndex((x) => x.fn === fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
      dispatchEvent(ev) {
        const e = { target: this, preventDefault() {}, stopPropagation() {}, ...ev };
        for (const rec of [...(listeners.get(e.type) || [])]) rec.fn(e);
        if (e.bubbles) {
          if (this.parentElement) this.parentElement.dispatchEvent(e);
          else if (this._doc) this._doc.dispatchEvent(e);
        }
        return true;
      },
      getBoundingClientRect() {
        return this._rect || { left: 0, top: 40, right: 600, bottom: 160, width: 600, height: 120 };
      },
    };
    return el;
  }

  function makeMockText(val) {
    return {
      nodeType: 3,
      nodeValue: String(val ?? ''),
      isConnected: true,
      parentElement: null,
      parentNode: null,
      get nextSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const i = p.childNodes.indexOf(this);
        return i >= 0 ? p.childNodes[i + 1] || null : null;
      },
      get previousSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const i = p.childNodes.indexOf(this);
        return i > 0 ? p.childNodes[i - 1] || null : null;
      },
    };
  }

  function createEnv() {
    const html = makeMockEl('html');
    const head = makeMockEl('head');
    const body = makeMockEl('body');
    html.appendChild(head);
    html.appendChild(body);
    const mos = [];
    const ios = [];
    const docListeners = [];
    const winListeners = [];

    class MockMO {
      constructor(cb) {
        this.cb = cb;
        this.connected = false;
        this.target = null;
        this.opts = null;
        this.pending = [];
        mos.push(this);
      }
      observe(target, opts) {
        this.connected = true;
        this.target = target;
        this.opts = opts;
      }
      disconnect() {
        this.connected = false;
        this.pending.length = 0;
      }
      takeRecords() {
        return this.pending.splice(0, this.pending.length);
      }
      emit(recs) {
        if (this.connected) this.cb(recs);
      }
    }

    class MockIO {
      constructor(cb, opts) {
        this.cb = cb;
        this.opts = opts || {};
        this.observed = new Set();
        this.connected = true;
        ios.push(this);
      }
      observe(el) { this.observed.add(el); }
      unobserve(el) { this.observed.delete(el); }
      disconnect() { this.connected = false; this.observed.clear(); }
      emit(entries) { if (this.connected) this.cb(entries); }
    }

    const doc = {
      documentElement: html,
      head,
      body,
      hidden: false,
      readyState: 'complete',
      createElement: (tag, attrs) => { const e = makeMockEl(tag, attrs); e._doc = doc; return e; },
      createDocumentFragment: () => { const f = makeMockEl('fragment'); f.nodeType = 11; f._doc = doc; return f; },
      createTextNode: (txt) => makeMockText(txt),
      getElementById: (id) => html.querySelector(`#${id}`),
      querySelector: (s) => html.querySelector(s),
      querySelectorAll: (s) => html.querySelectorAll(s),
      addEventListener(type, fn, opts) { docListeners.push({ type, fn, opts, active: true }); },
      removeEventListener(type, fn) {
        const rec = docListeners.find((x) => x.active && x.type === type && x.fn === fn);
        if (rec) rec.active = false;
      },
      dispatchEvent(ev) {
        for (const rec of [...docListeners]) if (rec.active && rec.type === ev.type) rec.fn(ev);
      },
    };
    html._doc = doc; head._doc = doc; body._doc = doc;

    const win = {
      document: doc,
      location: { protocol: 'http:', hostname: '127.0.0.1', href: 'http://127.0.0.1:4000/swarm', pathname: '/swarm' },
      innerWidth: 1440,
      innerHeight: 900,
      MutationObserver: MockMO,
      IntersectionObserver: MockIO,
      addEventListener(type, fn, opts) { winListeners.push({ type, fn, opts, active: true }); },
      removeEventListener(type, fn) {
        const rec = winListeners.find((x) => x.active && x.type === type && x.fn === fn);
        if (rec) rec.active = false;
      },
      dispatchEvent(ev) {
        for (const rec of [...winListeners]) if (rec.active && rec.type === ev.type) rec.fn(ev);
      },
    };
    doc.defaultView = win;
    return { html, head, body, doc, win, mos, ios, docListeners, winListeners };
  }

  test('dom-bus: silent discardMutations() drops records with 0 broadcast, rootAttrMo isolates subtree:false, and perfBusy is pure in-memory', async () => {
    const { html, body, doc, win, mos } = createEnv();
    const bus = domBusMod.createInstance(doc, win);

    const subTreeHits = [];
    const rootAttrHits = [];
    const bodyAttrHits = [];

    const uTree = bus.subscribe('sub-tree', (m) => subTreeHits.push(m), {
      priority: 'high',
      observeOptions: { childList: true, subtree: true },
    });
    const uAttr = bus.subscribe('sub-root-attr', (m) => rootAttrHits.push(m), {
      priority: 'high',
      observeOptions: { childList: false, subtree: false, attributes: true, attributeFilter: ['data-ag-cs-win-blur'] },
    });
    const uBody = bus.subscribe('home-ripple-root', (m) => bodyAttrHits.push(m), {
      priority: 'high',
      observeBody: true,
      observeOptions: { childList: false, subtree: false, attributes: true, attributeFilter: ['data-ag-cs-win-blur', 'data-has-browser-hole'] },
    });

    const active = mos.filter((m) => m.connected);
    const rootMo = active.find((m) => m.opts.subtree === true);
    const rootAttrMo = active.find((m) => m.opts.subtree === false && m.target === html);
    const bodyAttrMo = active.find((m) => m.opts.subtree === false && m.target === body);

    assert.ok(rootMo, 'Global subtree rootMo must exist');
    assert.equal(Boolean(rootMo.opts.attributes), false, 'Global subtree rootMo must NOT be polluted by root-attribute subscribers');
    assert.ok(rootAttrMo && rootAttrMo.opts.childList === false && rootAttrMo.opts.attributes === true, 'rootAttrMo must observe <html> with subtree:false');
    assert.ok(bodyAttrMo && bodyAttrMo.opts.childList === false && bodyAttrMo.opts.attributes === true, 'bodyAttrMo must observe <body> with subtree:false');

    // 1) Silent discardMutations() consumes ONLY slots[0] (rootMo) with ZERO dispatch,
    //    while preserving slots[1] (rootAttrMo <html>) and slots[2] (bodyAttrMo <body>) records
    rootMo.pending.push({ type: 'childList', target: body });
    html.setAttribute('data-ag-cs-win-blur', '1');
    rootAttrMo.pending.push({ type: 'attributes', target: html, attributeName: 'data-ag-cs-win-blur' });
    body.setAttribute('data-has-browser-hole', '1');
    bodyAttrMo.pending.push({ type: 'attributes', target: body, attributeName: 'data-has-browser-hole' });
    const discarded = bus.discardMutations();
    assert.equal(discarded.length, 1, 'discardMutations() must ONLY drain slots[0] (rootMo)');
    assert.equal(subTreeHits.length, 0, 'discardMutations() must NEVER broadcast to subtree subscribers');
    assert.equal(rootAttrMo.pending.length, 1, 'discardMutations() must preserve slots[1] (<html> rootAttrMo) pending records');
    assert.equal(bodyAttrMo.pending.length, 1, 'discardMutations() must preserve slots[2] (<body> bodyAttrMo) pending records');
    assert.equal(bus.discardMutations().length, 0);

    // Preserved rootAttrMo & bodyAttrMo records deliver normally to external root-attr subscribers
    rootAttrMo.emit(rootAttrMo.takeRecords());
    bodyAttrMo.emit(bodyAttrMo.takeRecords());
    assert.equal(subTreeHits.length, 0, 'rootMo must stay silent after root-attr delivery');
    assert.equal(rootAttrHits.length, 1, '<html> root-attr subscriber must receive preserved data-ag-cs-win-blur="1" record');
    assert.equal(rootAttrHits[0][0].target.getAttribute('data-ag-cs-win-blur'), '1');
    assert.equal(bodyAttrHits.length, 2, 'observeBody subscriber must receive preserved <html> and <body> attr records');

    // 2) Legacy drainMutations() continues dispatching records per channel
    subTreeHits.length = 0; rootAttrHits.length = 0; bodyAttrHits.length = 0;
    rootMo.pending.push({ type: 'childList', target: body });
    rootAttrMo.pending.push({ type: 'attributes', target: html, attributeName: 'data-ag-cs-win-blur' });
    bodyAttrMo.pending.push({ type: 'attributes', target: body, attributeName: 'data-has-browser-hole' });
    const drained = bus.drainMutations();
    assert.equal(drained.length, 3);
    assert.equal(subTreeHits.length, 1);
    assert.equal(rootAttrHits.length, 1, 'html-only subscriber must receive html attr and NOT body attr');
    assert.equal(bodyAttrHits.length, 2, 'observeBody subscriber receives both html and body attrs');

    // 3) Pure in-memory perfBusy never mutates html[data-ag-perf-busy]
    bus.bumpScrollBusy(60);
    assert.equal(bus.isBusy(), true);
    assert.equal(bus.isPerfBusy(), true);
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false);
    await waitFor(() => !bus.isPerfBusy(), 1000, 15);
    assert.equal(bus.isPerfBusy(), false);
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false);

    bus.setStreaming(true);
    assert.equal(bus.isPerfBusy(), true);
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false);
    bus.setStreaming(false);
    assert.equal(bus.isPerfBusy(), false);

    // 4) Static check: home-ripple-host.js subscribes home-ripple-root with subtree: false
    const rippleSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/home-ripple-host.js'), 'utf8');
    assert.match(rippleSrc, /home-ripple-root[\s\S]{0,280}subtree:\s*false/, 'home-ripple-host.js must subscribe home-ripple-root with subtree: false');

    uTree(); uAttr(); uBody();
    assert.equal(mos.filter((m) => m.connected).length, 0, 'All MOs disconnect when subscribers drop to 0');
    bus.dispose(doc, win);
  });

  test('omni-client: hover token cursor scopes to local hit element and never writes data-ag-omni-hover-token onto <html>', () => {
    const { html, doc, win } = createEnv();
    const makeHl = () => {
      const s = new Set();
      return s;
    };
    win.CSS = { highlights: new Map() };
    win.Highlight = class MockHighlight extends Set {};
    doc.createRange = () => ({
      setStart(n, o) { this.startContainer = n; this.startOffset = o; },
      setEnd(n, o) { this.endContainer = n; this.endOffset = o; },
      getClientRects() { return [{ left: 0, top: 0, right: 400, bottom: 30 }]; },
    });

    let caretNode = null;
    let caretOffset = 0;
    doc.caretPositionFromPoint = () => (caretNode ? { offsetNode: caretNode, offset: caretOffset } : null);

    const resp = doc.createElement('div', { 'data-testid': 'planner-response-text' });
    const p1 = doc.createElement('p');
    const t1 = doc.createTextNode('Visit https://example.com/one now');
    p1.appendChild(t1);
    const p2 = doc.createElement('p');
    const t2 = doc.createTextNode('Visit https://example.com/two now');
    p2.appendChild(t2);
    resp.appendChild(p1);
    resp.appendChild(p2);
    doc.body.appendChild(resp);

    const client = omniMod.createOmniClient({ window: win, document: doc });
    client.sync({ omniModule: 'on', linkTarget: 'builtin' });

    const styleEl = doc.getElementById('ag-prism-omni-css');
    assert.ok(styleEl, 'Omni CSS style element must mount');
    assert.equal(styleEl.textContent.includes('html[data-ag-omni-hover-token'), false, 'OMNI_CSS must not use html[data-ag-omni-hover-token] root selector');
    assert.ok(styleEl.textContent.includes('[data-ag-omni-hover-token="1"]{cursor:pointer}'));

    // Hover p1 -> only p1 gets attribute, <html> untouched
    caretNode = t1; caretOffset = 12;
    p1.dispatchEvent({ type: 'mousemove', bubbles: true, clientX: 50, clientY: 12 });
    assert.equal(p1.getAttribute('data-ag-omni-hover-token'), '1');
    assert.equal(html.hasAttribute('data-ag-omni-hover-token'), false);

    // Move directly to p2 -> p1 cleared, p2 marked, <html> still untouched
    caretNode = t2; caretOffset = 12;
    p2.dispatchEvent({ type: 'mousemove', bubbles: true, clientX: 50, clientY: 12 });
    assert.equal(p1.hasAttribute('data-ag-omni-hover-token'), false);
    assert.equal(p2.getAttribute('data-ag-omni-hover-token'), '1');
    assert.equal(html.hasAttribute('data-ag-omni-hover-token'), false);

    // Destroy clears local element attribute
    client.destroy();
    assert.equal(p2.hasAttribute('data-ag-omni-hover-token'), false);
    assert.equal(html.hasAttribute('data-ag-omni-hover-token'), false);
  });

  test('host-i18n: v2.38 static-shell runtime translates whitelisted chrome, blocks chat/prose/code/overlays, attaches 0 hover listeners, and restores cleanly', () => {
    const { doc, win, docListeners } = createEnv();
    const bus = domBusMod.createInstance(doc, win);
    win.__agDomBus = bus;
    win.__agPrismDomBus = bus;

    const nav = doc.createElement('div', { 'data-testid': 'sidebar-navigation-items' });
    const navSpan = doc.createElement('span');
    navSpan.appendChild(doc.createTextNode('Settings'));
    nav.appendChild(navSpan);

    const conv = doc.createElement('div', { 'data-testid': 'conversation-view' });
    const prose = doc.createElement('div', { class: 'prose' });
    const proseSpan = doc.createElement('span');
    proseSpan.appendChild(doc.createTextNode('Settings'));
    prose.appendChild(proseSpan);
    const pre = doc.createElement('pre');
    pre.appendChild(doc.createTextNode('Settings'));
    const tooltip = doc.createElement('div', { role: 'tooltip' });
    tooltip.appendChild(doc.createTextNode('Settings'));
    conv.appendChild(prose);
    conv.appendChild(pre);
    doc.body.appendChild(nav);
    doc.body.appendChild(conv);
    doc.body.appendChild(tooltip);

    const inst = hostI18nMod.mountHostI18n({
      root: win,
      doc,
      dict: { Settings: '设置' },
      mode: 'on',
    });

    // 1) Whitelisted static shell translates; blocked regions (conversation/prose/pre/tooltip) remain untouched
    assert.equal(navSpan.textContent, '设置', 'Whitelisted sidebar navigation text must translate');
    assert.equal(proseSpan.textContent, 'Settings', 'Chat prose inside conversation-view must stay blocked');
    assert.equal(pre.textContent, 'Settings', 'Code pre block must stay blocked');
    assert.equal(tooltip.textContent, 'Settings', 'Floating tooltip overlay must stay blocked');
    assert.equal(hostI18nMod.isBlockedContainer(prose), true);
    assert.equal(hostI18nMod.isBlockedContainer(pre), true);
    assert.equal(hostI18nMod.isBlockedContainer(tooltip), true);
    assert.equal(hostI18nMod.isStaticShellAllowed(navSpan), true);
    assert.equal(hostI18nMod.isStaticShellAllowed(proseSpan), false);

    // 2) Zero pointerenter/click/contextmenu listeners attached (v2.38 conservative runtime)
    const interactiveListeners = docListeners.filter(
      (l) => l.active && (l.type === 'pointerenter' || l.type === 'click' || l.type === 'contextmenu')
    );
    assert.equal(interactiveListeners.length, 0, 'v2.38 host-i18n must attach 0 pointerenter/click/contextmenu listeners');

    // 3) Static contract check & reversible destroy()
    const hiSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'), 'utf8');
    assert.ok(hiSrc.includes('STATIC_SHELL_SELECTORS') && hiSrc.includes('BLOCKED_SELECTORS'));
    assert.equal(hiSrc.includes("addEventListener('pointerenter'"), false);

    inst.destroy();
    assert.equal(navSpan.textContent, 'Settings', 'destroy() must restore original text via WeakMap');
    bus.dispose(doc, win);
  });

  test('thought-client: scroll with dom-bus/IntersectionObserver performs 0 getBoundingClientRect & 0 full scans; IO reveal incrementally hydrates', async () => {
    const { doc, win, ios } = createEnv();
    const bus = domBusMod.createInstance(doc, win);
    win.__agDomBus = bus;
    win.__agPrismDomBus = bus;

    let rectReads = 0;
    const conv = doc.createElement('div', { 'data-testid': 'conversation-view' });

    const makeThought = (text, rect) => {
      const wrap = doc.createElement('div');
      const btn = doc.createElement('button', { 'data-testid': 'thinking-collapsible-trigger', 'aria-expanded': 'true' });
      btn.textContent = 'Thought for 2s';
      const panel = doc.createElement('div');
      const p = doc.createElement('p');
      p.textContent = text;
      panel.appendChild(p);
      panel._rect = rect;
      panel.getBoundingClientRect = () => { rectReads++; return panel._rect; };
      wrap.appendChild(btn);
      wrap.appendChild(panel);
      conv.appendChild(wrap);
      return { btn, panel };
    };

    const far1 = makeThought('Historical thought block far offscreen above viewport for IO test.', { left: 0, top: -2400, right: 600, bottom: -2200, width: 600, height: 200 });
    const latest = makeThought('Latest visible thought block inside viewport.', { left: 0, top: 100, right: 600, bottom: 260, width: 600, height: 160 });

    const toolTrig = doc.createElement('button', { 'data-testid': 'tool-group-collapsible', 'aria-expanded': 'true' });
    toolTrig.textContent = 'Analyzed 4 files';
    toolTrig._rect = { left: 0, top: -2000, right: 600, bottom: -1970, width: 600, height: 30 };
    toolTrig.getBoundingClientRect = () => { rectReads++; return toolTrig._rect; };
    conv.appendChild(toolTrig);
    doc.body.appendChild(conv);

    let qsaCalls = 0;
    const origQsa = conv.querySelectorAll.bind(conv);
    conv.querySelectorAll = (sel) => { qsaCalls++; return origQsa(sel); };

    let cacheWarmCalled = false;
    const sb = {
      window: null,
      globalThis: null,
      document: doc,
      innerHeight: 900,
      innerWidth: 1440,
      IntersectionObserver: win.IntersectionObserver,
      __agDomBus: bus,
      __agPrismDomBus: bus,
      setTimeout,
      clearTimeout,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      __agPrismThoughtBridge: {
        call: async (payload) => {
          if (payload?.action === 'get-cache') cacheWarmCalled = true;
          return { ok: true };
        },
        translateStream: async (payload) => {
          if (String(payload.mode || '').startsWith('tool-batch')) return { ok: true, items: ['已分析 4 个文件'] };
          return { ok: true, text: '远端历史思考块增量译文' };
        },
      },
      Set, WeakSet, Map, WeakMap, Array, Object, Number, Math, String, Boolean, JSON, Promise, RegExp,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'vendor', 'thought-translator', 'thought-client.js'), 'utf8'), sb);

    const api = sb.window.__agPrismThought;
    try {
      api.sync({ thoughtTranslate: 'machine', thoughtTrigger: 'expand', language: 'zh-CN', translateToolSummaries: true, translateTitles: false });
      api.scanImmediate();
      // Flush microtasks so ensureInitialized()'s get-cache .then() queues its deferred scheduleScan(20)
      // onto dom-bus before we wait for all boot/warmup tasks to drain (on Windows 15.625ms timer ticks,
      // dom-bus two-hop fallback timers for delay=20ms can fire at ~31-47ms rather than ~21ms).
      await Promise.resolve();
      await Promise.resolve();
      const settled = await waitFor(
        () =>
          cacheWarmCalled &&
          bus.getDebugState().pendingTasks === 0 &&
          latest.panel.getAttribute('data-op-zh-ready') === '1',
        2000,
        15
      );
      assert.equal(settled, true, 'Initial sync + get-cache warmup scan must settle before scroll baseline');

      // Offscreen thought panel & offscreen tool trigger must be registered on shared IO (rootMargin 800px 0px)
      const io800 = ios.find((x) => x.connected && x.opts?.rootMargin === '800px 0px');
      assert.ok(io800, 'Offscreen thought/tool blocks must register on IntersectionObserver with 800px 0px rootMargin');
      assert.ok(io800.observed.has(far1.panel), 'Offscreen thought panel must be IO-observed');
      assert.ok(io800.observed.has(toolTrig), 'Offscreen tool trigger must be IO-observed');
      assert.equal(far1.panel.getAttribute('data-op-zh-ready'), null, 'Offscreen thought panel remains deferred');

      // Burst 20 scroll events across 140ms -> ZERO getBoundingClientRect & ZERO full qsa scans!
      const rectsBeforeScroll = rectReads;
      const qsaBeforeScroll = qsaCalls;
      for (let i = 0; i < 20; i++) doc.dispatchEvent({ type: 'scroll' });
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(rectReads, rectsBeforeScroll, 'Scrolling with IO active must incur 0 getBoundingClientRect calls');
      assert.equal(qsaCalls, qsaBeforeScroll, 'Scrolling with IO active must incur 0 full qsa scans');

      // IO notifies far1.panel + toolTrig entered viewport -> incremental hydrate with 0 extra getBoundingClientRect!
      io800.emit([
        { target: far1.panel, isIntersecting: true },
        { target: toolTrig, isIntersecting: true },
      ]);
      await waitFor(
        () => far1.panel.getAttribute('data-op-zh-ready') === '1' && toolTrig.textContent === '已分析 4 个文件',
        2000,
        15
      );
      assert.equal(rectReads, rectsBeforeScroll, 'IO-driven incremental hydration must incur 0 getBoundingClientRect reflows');
      assert.equal(far1.panel.getAttribute('data-op-zh-ready'), '1', 'IO reveal must incrementally translate revealed thought panel');
      assert.equal(toolTrig.textContent, '已分析 4 个文件', 'IO reveal must incrementally translate revealed tool summary');
    } finally {
      api.destroy();
      bus.dispose(doc, win);
    }
    assert.equal(ios.filter((x) => x.connected).length, 0, 'destroy() must disconnect all IntersectionObservers');
  });

  test('dom-bus & ui-runtime: runGuardedMut replays pre-existing host [role="dialog"] mutations to ui-runtime & host-i18n while dropping fn() mutations with 0 drainMutations, and dialog click heals settings mount', async () => {
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const { html, body, doc, win, mos } = createEnv();

    // Part A: dom-bus.replayRecords routes records to subtree subscribers without waking root-attr channel
    const unitBus = domBusMod.createInstance(doc, win);
    const uiSeen = [];
    const i18nSeen = [];
    const rootAttrSeen = [];
    const u1 = unitBus.subscribe('ui-runtime-root', (rs) => uiSeen.push(...rs), {
      priority: 'high',
      observeOptions: { childList: true, subtree: true, attributes: true },
    });
    const u2 = unitBus.subscribe('host-i18n', (rs) => i18nSeen.push(...rs), {
      priority: 'high',
      observeOptions: { childList: true, subtree: true },
    });
    const u3 = unitBus.subscribe('root-attr-only', (rs) => rootAttrSeen.push(...rs), {
      priority: 'high',
      observeOptions: { childList: false, subtree: false, attributes: true, attributeFilter: ['data-ag-cs-win-blur'] },
    });
    const unitRootMo = mos.find((m) => m.connected && m.opts.subtree === true);
    assert.ok(unitRootMo);
    const sampleDlg = doc.createElement('div', { role: 'dialog' });
    const sampleRec = { type: 'childList', target: body, addedNodes: [sampleDlg], removedNodes: [] };
    unitRootMo.pending.push(sampleRec);
    const taken = unitBus.discardMutations();
    assert.equal(taken.length, 1);
    assert.equal(uiSeen.length, 0, 'discardMutations() remains silent before replayRecords()');
    assert.equal(i18nSeen.length, 0);
    unitBus.replayRecords(taken);
    assert.deepEqual(uiSeen, [sampleRec], 'replayRecords() must deliver pre-existing host records to ui-runtime subscriber');
    assert.deepEqual(i18nSeen, [sampleRec], 'replayRecords() must deliver pre-existing host records to host-i18n subscriber');
    assert.equal(rootAttrSeen.length, 0, 'replayRecords() must NOT broadcast subtree records to root-attr channel');
    unitBus.replayRecords([]);
    unitBus.replayRecords(null);
    assert.equal(uiSeen.length, 1);
    u1(); u2(); u3();
    unitBus.dispose(doc, win);

    // Part B: Full ui-runtime integration verifying pre-existing [role="dialog"] insert + fn() self-mutation isolation
    const env2 = createEnv();
    const rafQueue = [];
    let rafSeq = 0;
    const flushRafs = () => {
      const batch = rafQueue.splice(0, rafQueue.length);
      for (const item of batch) if (!item.cancelled) item.fn(Date.now());
    };
    const bus = domBusMod.createInstance(env2.doc, env2.win);
    let drainCalls = 0;
    let replayCalls = 0;
    const origDrain = bus.drainMutations;
    const origReplay = bus.replayRecords;
    bus.drainMutations = (...args) => { drainCalls += 1; return origDrain(...args); };
    bus.replayRecords = (...args) => { replayCalls += 1; return origReplay(...args); };

    const hostI18nHits = [];
    const unsubHostI18n = bus.subscribe('host-i18n', (rs) => hostI18nHits.push(...rs), {
      priority: 'high',
      observeOptions: { childList: true, subtree: true },
    });

    let settingsMountCalls = 0;
    let capturedRunGuardedMut = null;
    const storageMap = new Map();
    const sb = env2.win;
    sb.window = sb;
    sb.globalThis = sb;
    sb.document = env2.doc;
    sb.performance = { now: () => Date.now() };
    sb.setTimeout = setTimeout;
    sb.clearTimeout = clearTimeout;
    sb.setInterval = () => 1;
    sb.clearInterval = () => {};
    sb.requestAnimationFrame = (fn) => { const item = { id: ++rafSeq, fn, cancelled: false }; rafQueue.push(item); return item.id; };
    sb.cancelAnimationFrame = (id) => { const item = rafQueue.find((x) => x.id === id); if (item) item.cancelled = true; };
    sb.localStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: (k) => { storageMap.delete(k); },
    };
    sb.navigator = { language: 'zh-CN', languages: ['zh-CN'] };
    sb.getComputedStyle = () => ({ getPropertyValue: () => '' });
    sb.CSS = { supports: () => false };
    sb.Event = class MockEvent { constructor(type) { this.type = type; } };
    sb.CustomEvent = class MockCustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
    sb.__agDomBus = bus;
    sb.__agPrismDomBus = bus;
    sb.__agCsLocales = { __isFullLocales: true, getUiStrings: () => ({}) };
    sb.__agPrismSettingsPanel = {
      mountOrSyncSettingsSection: () => { settingsMountCalls += 1; },
    };
    sb.__agPrismSmoothCaret = {
      createSmoothCaretController(deps) {
        capturedRunGuardedMut = deps.runGuardedMut;
        return {
          queue() {},
          sync() {},
          applyMutations() {},
          measureSnapshot() { return null; },
          bumpMetricsEpoch() {},
          invalidateSelection() {},
          teardown() {},
        };
      },
    };
    Object.assign(sb, {
      Object, Array, Set, Map, WeakSet, WeakMap, Promise, Math, Date, Number, String, Boolean, RegExp, JSON, Error,
    });

    vm.runInNewContext(uiSrc, sb);
    sb.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: true });
    flushRafs();

    try {
      assert.equal(typeof capturedRunGuardedMut, 'function', 'ui-runtime must pass runGuardedMut to smoothCaret controller');
      const rootMo = env2.mos.find((m) => m.connected && m.opts.subtree === true);
      assert.ok(rootMo, 'dom-bus shared rootMo must be connected');

      // Reset counters after boot sync
      settingsMountCalls = 0;
      hostI18nHits.length = 0;
      drainCalls = 0;
      replayCalls = 0;

      // 1) Normal typing path (no pre-existing host records): 0 replayRecords, 0 drainMutations, self mutation discarded
      const composerCard = env2.doc.createElement('div', { class: 'surface-composer-card' });
      env2.body.appendChild(composerCard);
      const typingOwnMut = { type: 'attributes', target: composerCard, attributeName: 'data-ag-cs-caret-visible' };
      capturedRunGuardedMut(() => {
        composerCard.setAttribute('data-ag-cs-caret-visible', '1');
        rootMo.pending.push(typingOwnMut);
      });
      await Promise.resolve();
      await Promise.resolve();
      flushRafs();
      assert.equal(replayCalls, 0, 'Empty pre-queue must schedule 0 replayRecords calls (zero microtask overhead)');
      assert.equal(drainCalls, 0, 'drainMutations must NEVER be called');
      assert.equal(hostI18nHits.length, 0, 'Own caret attribute mutation must be silently discarded');
      assert.equal(settingsMountCalls, 0);

      // 2) Live P0 regression scenario: host inserts [role="dialog"] BEFORE focusin -> smoothCaret -> runGuardedMut(fn)
      const dlg = env2.doc.createElement('div', { role: 'dialog' });
      const h2 = env2.doc.createElement('h2');
      h2.textContent = 'Appearance';
      dlg.appendChild(h2);
      env2.body.appendChild(dlg);

      const hostDlgMut = { type: 'childList', target: env2.body, addedNodes: [dlg], removedNodes: [] };
      const ownCaretHideMut = { type: 'attributes', target: composerCard, attributeName: 'data-ag-cs-caret-visible' };
      rootMo.pending.push(hostDlgMut);

      capturedRunGuardedMut(() => {
        composerCard.setAttribute('data-ag-cs-caret-visible', '0');
        rootMo.pending.push(ownCaretHideMut);
      });

      // Wait for async microtask replay, then flush rAF scheduled by onRootMutations -> scheduleSync()
      await Promise.resolve();
      await Promise.resolve();
      flushRafs();

      assert.equal(drainCalls, 0, 'drainMutations call count must stay strictly 0');
      assert.equal(replayCalls, 1, 'Pre-existing host mutation queue must be replayed once via domBus.replayRecords');
      assert.equal(hostI18nHits.length, 1, 'host-i18n must receive ONLY the preserved host [role="dialog"] insert');
      assert.equal(hostI18nHits[0], hostDlgMut, 'Replayed record for host-i18n must be the host dialog insertion');
      assert.ok(!hostI18nHits.includes(ownCaretHideMut), 'fn() own mutation must stay discarded and never leak to subscribers');
      assert.ok(settingsMountCalls >= 1, 'ui-runtime must automatically mount settings section via replayed [role="dialog"] mutation without manual sync()');

      // 3) Secondary healing: clicking a settings dialog button or [role="tab"] when #ag-cs-settings-sec is absent heals dirtyFlags.g
      settingsMountCalls = 0;
      const navBtn = env2.doc.createElement('button', { 'data-testid': 'settings-nav-item-Appearance' });
      const navTab = env2.doc.createElement('div', { role: 'tab' });
      dlg.appendChild(navBtn);
      dlg.appendChild(navTab);

      sb.dispatchEvent({ type: 'click', target: navBtn });
      flushRafs();
      assert.equal(settingsMountCalls, 1, 'Clicking [role="dialog"] button while #ag-cs-settings-sec is missing must trigger settings sync');

      settingsMountCalls = 0;
      sb.dispatchEvent({ type: 'click', target: navTab });
      flushRafs();
      assert.equal(settingsMountCalls, 1, 'Clicking [role="dialog"] [role="tab"] while #ag-cs-settings-sec is missing must trigger settings sync');

      // Once #ag-cs-settings-sec is mounted, clicks inside dialog do NOT trigger redundant settings sync
      const mountedSec = env2.doc.createElement('section', { id: 'ag-cs-settings-sec' });
      const innerBtn = env2.doc.createElement('button');
      mountedSec.appendChild(innerBtn);
      dlg.appendChild(mountedSec);
      settingsMountCalls = 0;
      sb.dispatchEvent({ type: 'click', target: navBtn });
      sb.dispatchEvent({ type: 'click', target: innerBtn });
      flushRafs();
      assert.equal(settingsMountCalls, 0, 'Once #ag-cs-settings-sec exists, dialog clicks must incur 0 redundant settings syncs');
      assert.equal(drainCalls, 0, 'drainMutations must remain 0 throughout');
    } finally {
      unsubHostI18n();
      sb.__agPrism?.destroy?.();
      bus.dispose(env2.doc, env2.win);
    }
  });
});

describe("typing-scroll-zero-thrash", () => {
  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1'), '..');

  // 通用轻量 DOM 模拟器（零外部依赖，严格支持 closest/contains/querySelectorAll/MutationObserver/IntersectionObserver）
  function createMiniDom() {
    const docListeners = new Map();
    const winListeners = new Map();
    let nowMs = 1000;
    let nextTimer = 1;
    let nextRaf = 1;
    const timers = new Map();
    const rafs = new Map();
    const mos = [];
    const ios = [];
    let activeElement = null;
    let selection = null;
    let docRef = null;

    const parseAttrSel = (sel) => {
      const out = [];
      for (const part of String(sel).split(',').map((s) => s.trim()).filter(Boolean)) {
        const tokens = [];
        let rem = part;
        const tagM = /^[a-zA-Z0-9_-]+/.exec(rem);
        if (tagM) { tokens.push({ type: 'tag', val: tagM[0].toUpperCase() }); rem = rem.slice(tagM[0].length); }
        const idM = /#([a-zA-Z0-9_-]+)/g;
        for (const m of rem.matchAll(idM)) tokens.push({ type: 'id', val: m[1] });
        const clsM = /\.([a-zA-Z0-9_-]+)/g;
        for (const m of rem.matchAll(clsM)) tokens.push({ type: 'cls', val: m[1] });
        const notAttrM = /:not\(\[([a-zA-Z0-9_-]+)\]\)/g;
        const notSet = new Set();
        for (const m of rem.matchAll(notAttrM)) { notSet.add(m[1]); tokens.push({ type: 'notAttr', val: m[1] }); }
        const remNoNot = rem.replace(/:not\([^)]*\)/g, '');
        const attrM = /\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
        for (const m of remNoNot.matchAll(attrM)) tokens.push({ type: 'attr', key: m[1], val: m[2] });
        out.push(tokens);
      }
      return out;
    };

    const matchSimple = (el, sel) => {
      if (!el || el.nodeType !== 1) return false;
      const raw = String(sel).trim();
      if (raw.includes(',')) {
        return raw.split(',').some((branch) => matchSimple(el, branch));
      }
      // 支持简单后代组合（如 "A B"）
      if (/\s+/.test(raw)) {
        const segs = raw.split(/\s+/);
        if (!matchSimple(el, segs[segs.length - 1])) return false;
        let cur = el.parentElement;
        for (let i = segs.length - 2; i >= 0; i--) {
          let hit = false;
          while (cur) {
            if (matchSimple(cur, segs[i])) { hit = true; cur = cur.parentElement; break; }
            cur = cur.parentElement;
          }
          if (!hit) return false;
        }
        return true;
      }
      for (const tokens of parseAttrSel(raw)) {
        if (!tokens.length) continue;
        let ok = true;
        for (const tk of tokens) {
          if (tk.type === 'tag' && el.tagName !== tk.val) { ok = false; break; }
          if (tk.type === 'id' && el.id !== tk.val) { ok = false; break; }
          if (tk.type === 'cls' && !el.classList.contains(tk.val)) { ok = false; break; }
          if (tk.type === 'notAttr' && el.hasAttribute(tk.val)) { ok = false; break; }
          if (tk.type === 'attr') {
            if (tk.val === undefined) { if (!el.hasAttribute(tk.key)) { ok = false; break; } }
            else if (el.getAttribute(tk.key) !== tk.val) { ok = false; break; }
          }
        }
        if (ok) return true;
      }
      return false;
    };

    const makeText = (val) => {
      const node = {
        nodeType: 3,
        nodeValue: String(val ?? ''),
        get data() { return this.nodeValue; },
        set data(v) { this.nodeValue = String(v ?? ''); },
        parentNode: null,
        parentElement: null,
        isConnected: false,
        remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      };
      return node;
    };

    const makeEl = (tag, opts = {}) => {
      const attrs = new Map(Object.entries(opts.attrs || {}));
      const clsSet = new Set(String(opts.className || '').split(/\s+/).filter(Boolean));
      const childNodes = [];
      const styleProps = Object.create(null);
      let textVal = opts.text ?? '';
      let rect = opts.rect || { left: 100, top: 400, right: 600, bottom: 480, width: 500, height: 80 };
      const listeners = new Map();
      const upperTag = String(tag).toUpperCase();

      const styleObj = new Proxy(styleProps, {
        set(target, prop, val) {
          target[prop] = String(val ?? '');
          return true;
        },
        get(target, prop) {
          if (prop === 'setProperty') return (k, v) => { target[k] = String(v ?? ''); };
          if (prop === 'getPropertyValue') return (k) => target[k] || '';
          if (prop === 'removeProperty') return (k) => { delete target[k]; };
          return target[prop] || '';
        },
      });

      const el = {
        nodeType: 1,
        tagName: upperTag,
        id: opts.id || attrs.get('id') || '',
        hidden: false,
        disabled: false,
        media: attrs.get('media') || '',
        sheet: upperTag === 'STYLE' ? { disabled: false, cssRules: [] } : null,
        dataset: Object.create(null),
        parentNode: null,
        parentElement: null,
        get ownerDocument() { return docRef; },
        set ownerDocument(_v) {},
        isConnected: false,
        scrollTop: 0,
        scrollLeft: 0,
        scrollHeight: 800,
        clientHeight: 400,
        clientWidth: 500,
        offsetHeight: opts.offsetHeight ?? 80,
        offsetWidth: opts.offsetWidth ?? 500,
        width: upperTag === 'CANVAS' ? 300 : 0,
        height: upperTag === 'CANVAS' ? 150 : 0,
        childNodes,
        style: styleObj,
        classList: {
          add: (...cs) => cs.forEach((c) => { c && clsSet.add(c); }),
          remove: (...cs) => cs.forEach((c) => { clsSet.delete(c); }),
          contains: (c) => clsSet.has(c),
          toggle: (c, f) => { const on = f === undefined ? !clsSet.has(c) : !!f; on ? clsSet.add(c) : clsSet.delete(c); return on; },
        },
        get className() { return Array.from(clsSet).join(' '); },
        set className(v) { clsSet.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => { clsSet.add(c); }); },
        get children() { return childNodes.filter((n) => n.nodeType === 1); },
        get firstChild() { return childNodes[0] || null; },
        get lastChild() { return childNodes[childNodes.length - 1] || null; },
        get firstElementChild() { return childNodes.find((n) => n.nodeType === 1) || null; },
        get lastElementChild() { for (let i = childNodes.length - 1; i >= 0; i--) if (childNodes[i].nodeType === 1) return childNodes[i]; return null; },
        get nextSibling() {
          if (!this.parentNode) return null;
          const i = this.parentNode.childNodes.indexOf(this);
          return i >= 0 && i + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[i + 1] : null;
        },
        get previousElementSibling() {
          if (!this.parentNode) return null;
          const list = this.parentNode.children;
          const i = list.indexOf(this);
          return i > 0 ? list[i - 1] : null;
        },
        get textContent() {
          if (childNodes.length) return childNodes.map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent)).join('');
          return textVal;
        },
        set textContent(v) {
          childNodes.length = 0;
          textVal = String(v ?? '');
        },
        get isContentEditable() { return attrs.get('contenteditable') === 'true'; },
        getAttribute(k) {
          if (k === 'id') return this.id || null;
          if (k === 'class') return this.className || null;
          return attrs.has(k) ? attrs.get(k) : null;
        },
        setAttribute(k, v) {
          const sv = String(v ?? '');
          attrs.set(k, sv);
          if (k === 'id') this.id = sv;
          if (k === 'class') this.className = sv;
          if (k === 'media') this.media = sv;
        },
        hasAttribute(k) { return k === 'id' ? Boolean(this.id) : attrs.has(k); },
        removeAttribute(k) {
          attrs.delete(k);
          if (k === 'id') this.id = '';
          if (k === 'media') this.media = '';
        },
        appendChild(c) {
          if (c.parentNode) c.parentNode.removeChild(c);
          c.parentNode = c.parentElement = this;
          const markConn = (n, on) => { n.isConnected = on; if (n.childNodes) for (const k of n.childNodes) markConn(k, on); };
          markConn(c, this.isConnected);
          childNodes.push(c);
          return c;
        },
        insertBefore(c, ref) {
          if (!ref) return this.appendChild(c);
          if (c.parentNode) c.parentNode.removeChild(c);
          c.parentNode = c.parentElement = this;
          const markConn = (n, on) => { n.isConnected = on; if (n.childNodes) for (const k of n.childNodes) markConn(k, on); };
          markConn(c, this.isConnected);
          const idx = childNodes.indexOf(ref);
          if (idx >= 0) childNodes.splice(idx, 0, c); else childNodes.push(c);
          return c;
        },
        removeChild(c) {
          const i = childNodes.indexOf(c);
          if (i >= 0) childNodes.splice(i, 1);
          c.parentNode = c.parentElement = null;
          const markConn = (n, on) => { n.isConnected = on; if (n.childNodes) for (const k of n.childNodes) markConn(k, on); };
          markConn(c, false);
          return c;
        },
        remove() { if (this.parentNode) this.parentNode.removeChild(this); },
        contains(other) {
          for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
          return false;
        },
        matches(sel) { return matchSimple(this, sel); },
        closest(sel) {
          for (let cur = this; cur && cur.nodeType === 1; cur = cur.parentElement) {
            if (matchSimple(cur, sel)) return cur;
          }
          return null;
        },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
        querySelectorAll(sel) {
          const out = [];
          const walk = (n) => {
            for (const c of n.childNodes || []) {
              if (c.nodeType !== 1) continue;
              if (matchSimple(c, sel)) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
        getElementsByTagName(t) {
          const up = String(t).toUpperCase();
          const out = [];
          const walk = (n) => {
            for (const c of n.childNodes || []) {
              if (c.nodeType !== 1) continue;
              if (up === '*' || c.tagName === up) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
        getBoundingClientRect() { return { ...rect }; },
        setRect(r) { rect = { ...r }; },
        getClientRects() { return [this.getBoundingClientRect()]; },
        checkVisibility() { return !this.hidden && this.style.display !== 'none'; },
        addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
        removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
        dispatchEvent(ev) { for (const fn of [...(listeners.get(ev.type) || [])]) fn(ev); },
        getContext(kind) {
          if (upperTag !== 'CANVAS' || kind !== '2d') return null;
          if (!el._ctx2d) {
            const stats = { clearRect: 0, fillRect: 0, drawImage: 0 };
            el._ctxStats = stats;
            el._ctx2d = {
              imageSmoothingEnabled: false, fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '',
              save() {}, restore() {}, translate() {}, scale() {}, rotate() {}, setTransform() {},
              clearRect() { stats.clearRect += 1; },
              fillRect() { stats.fillRect += 1; },
              strokeRect() {}, fillText() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
              arc() {}, ellipse() {}, roundRect() {}, quadraticCurveTo() {}, bezierCurveTo() {}, clip() {}, fill() {}, stroke() {},
              drawImage() { stats.drawImage += 1; },
              createLinearGradient: () => ({ addColorStop() {} }),
              createRadialGradient: () => ({ addColorStop() {} }),
            };
          }
          return el._ctx2d;
        },
      };
      return el;
    };

    const html = makeEl('html');
    html.isConnected = true;
    const head = makeEl('head');
    const body = makeEl('body');
    html.appendChild(head);
    html.appendChild(body);

    const doc = {
      nodeType: 9,
      documentElement: html,
      head,
      body,
      hidden: false,
      readyState: 'complete',
      title: 'Antigravity',
      get activeElement() { return activeElement || body; },
      set activeElement(v) { activeElement = v; },
      hasFocus: () => true,
      getSelection: () => selection,
      createElement(tag) { const e = makeEl(tag); e.ownerDocument = doc; return e; },
      createElementNS(_ns, tag) { const e = makeEl(tag); e.ownerDocument = doc; return e; },
      createTextNode: makeText,
      getElementById(id) { if (html.id === id) return html; return html.querySelector('#' + id); },
      querySelector: (sel) => html.querySelector(sel),
      querySelectorAll: (sel) => html.querySelectorAll(sel),
      getElementsByClassName: (c) => html.querySelectorAll('.' + c),
      addEventListener(t, fn) { if (!docListeners.has(t)) docListeners.set(t, new Set()); docListeners.get(t).add(fn); },
      removeEventListener(t, fn) { docListeners.get(t)?.delete(fn); },
      dispatch(t, ev = {}) { for (const fn of [...(docListeners.get(t) || [])]) fn({ type: t, ...ev }); },
    };
    docRef = doc;
    html.ownerDocument = head.ownerDocument = body.ownerDocument = doc;

    class MockMO {
      constructor(cb) { this.cb = cb; this.active = false; this.target = null; this.opts = null; this._queue = []; mos.push(this); }
      observe(target, opts) { this.active = true; this.target = target; this.opts = opts; }
      disconnect() { this.active = false; this._queue.length = 0; }
      takeRecords() { return this._queue.splice(0, this._queue.length); }
      emit(records) { if (this.active) this.cb(records, this); }
    }

    class MockIO {
      constructor(cb, opts) { this.cb = cb; this.opts = opts; this.targets = new Set(); this.disconnected = false; ios.push(this); }
      observe(el) { this.targets.add(el); }
      unobserve(el) { this.targets.delete(el); }
      disconnect() { this.disconnected = true; this.targets.clear(); }
      emit(entries) { if (!this.disconnected) this.cb(entries, this); }
    }

    const win = {
      document: doc,
      location: { href: 'vscode-file://vscode-app/index.html', pathname: '/c/11111111-2222-3333-4444-555555555555' },
      navigator: { language: 'zh-CN' },
      devicePixelRatio: 2,
      innerWidth: 1440,
      innerHeight: 900,
      performance: { now: () => nowMs },
      Date: Object.assign(function FakeDate(...a) { return new Date(...a); }, { now: () => nowMs }),
      setTimeout(fn, ms = 0) { const id = nextTimer++; timers.set(id, { fn, runAt: nowMs + Math.max(0, Number(ms) || 0) }); return id; },
      clearTimeout(id) { timers.delete(id); },
      setInterval: () => 9999,
      clearInterval() {},
      requestAnimationFrame(fn) { const id = nextRaf++; rafs.set(id, fn); return id; },
      cancelAnimationFrame(id) { rafs.delete(id); },
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      getComputedStyle: (el) => ({ display: el?.style?.display || 'block', visibility: el?.style?.visibility || 'visible', position: el?.style?.position || 'static', borderRadius: '16px', paddingLeft: '0px', paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', fontSize: '14px', lineHeight: '20px', getPropertyValue: (k) => el?.style?.getPropertyValue?.(k) || '' }),
      MutationObserver: MockMO,
      IntersectionObserver: MockIO,
      ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
      Event: class { constructor(t) { this.type = t; } },
      addEventListener(t, fn) { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(fn); },
      removeEventListener(t, fn) { winListeners.get(t)?.delete(fn); },
      dispatch(t, ev = {}) { for (const fn of [...(winListeners.get(t) || [])]) fn({ type: t, ...ev }); },
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Promise, RegExp, JSON, Error, Proxy, Symbol, Float32Array, Uint8Array,
    };
    win.window = win;
    win.globalThis = win;
    win.self = win;
    doc.defaultView = win;

    const advance = (ms) => {
      nowMs += ms;
      for (const [id, item] of [...timers.entries()]) {
        if (item.runAt <= nowMs) { timers.delete(id); item.fn(); }
      }
    };
    const flushRafs = (stepMs = 16) => {
      nowMs += stepMs;
      const list = [...rafs.entries()];
      rafs.clear();
      for (const [, fn] of list) fn(nowMs);
      return list.length;
    };

    return {
      win, doc, html, head, body, makeEl, makeText, mos, ios, timers, rafs,
      setSelection: (s) => { selection = s; },
      getNow: () => nowMs,
      setNow: (v) => { nowMs = v; },
      advance, flushRafs,
    };
  }

  // ── 1: dual-mascot-rig 打字 0 重绘 GPU 点头 + 单帧 rAF 合并 + 末 4 字符标点识别 ──
  test('1) dual-mascot-rig: typing keeps Canvas rc frame cache 100% hit (0 redraws), coalesces burst keys in 1 rAF, GPU-nods via translate3d, and reads <=4 tail chars for ?/!', () => {
    const env = createMiniDom();
    const rigSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/dual-mascot-rig.js'), 'utf8');
    vm.runInNewContext(rigSrc, env.win);
    const host = env.makeEl('div', { rect: { left: 0, top: 0, width: 420, height: 60, right: 420, bottom: 60 } });
    env.body.appendChild(host);

    const stage = env.win.__agDualMascotRig.mountDualMascotStage(host, {
      camp: 'gemini', mascot: 'crab', streaming: false, miniPileEnabled: false, reducedMotion: false,
    });
    // 首帧建立 Canvas 帧缓存
    env.flushRafs(16);
    env.flushRafs(16);
    const snap0 = stage.getLayoutSnapshot();
    const drawsBefore = snap0.perf.canvasDraws;
    const skipsBefore = snap0.perf.canvasSkips;

    // 同帧连敲 5 键普通字符：必须合并为单帧 rAF，且 GPU translate3d 点头，绝不击穿 Canvas 帧缓存
    const rafsBefore = env.rafs.size;
    stage.onUserType('h');
    stage.onUserType('e');
    stage.onUserType('l');
    stage.onUserType('l');
    stage.onUserType('o');
    assert.ok(env.rafs.size - rafsBefore <= 1, `Burst typing in same frame must coalesce into <=1 rAF (queued ${env.rafs.size - rafsBefore})`);

    const actorEl = host.querySelector('.ag-v2-mascot-actor');
    assert.ok(actorEl, 'Primary actor wrapper must exist');

    // 执行合并 rAF 后：GPU translate3d 下沉点头且 Canvas 帧缓存 0 击穿（canvasDraws 增量 === 0，canvasSkips 递增）
    env.flushRafs(16);
    assert.match(actorEl.style.transform, /translate3d\([^,]+,\s*[1-9]\d*(?:\.\d+)?px,\s*0\)/, `Typing nod must drive GPU translate3d Y offset, got: ${actorEl.style.transform}`);
    const snap1 = stage.getLayoutSnapshot();
    assert.equal(snap1.perf.canvasDraws, drawsBefore, `Typing nod must NOT break Canvas rc cache (draws ${drawsBefore} -> ${snap1.perf.canvasDraws})`);
    assert.ok(snap1.perf.canvasSkips > skipsBefore, `Typing frame must hit rc cache (skips ${skipsBefore} -> ${snap1.perf.canvasSkips})`);

    // 超长字符串末尾 ? / ! 仅看末尾 <=4 字符即可触发同步倾斜 / 惊讶
    stage.onUserType('a'.repeat(5000) + '?');
    const cv = host.querySelector('.ag-v2-mascot-canvas');
    assert.equal(cv.style.transform, 'rotate(-9deg)', 'Tail "?" must synchronously tilt actor canvas');
    stage.dispose();
  });

  // ── 2: ui-runtime 打字 0 读整段 ed.textContent + 输入框内纯打字 0 触发 measureCrabClearanceAll + 切页整棵挂载 0 微任务回流 ──
  test('2) ui-runtime: typing reads <=4 tail chars with 0 full ed.textContent reads, pure editor mutations skip measureCrabClearanceAll, and conv-view mount skips microtask syncTakeoverNow', async () => {
    const env = createMiniDom();
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');

    const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
    const ib = env.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const sibSlot = env.makeEl('div', { className: 'composer-sib-slot' });
    const card = env.makeEl('div', { className: 'surface-composer-card' });
    const ed = env.makeEl('div', { attrs: { contenteditable: 'true' } });
    const pNode = env.makeEl('p');
    const txtNode = env.makeText('Hello world?');
    pNode.appendChild(txtNode);
    ed.appendChild(pNode);
    card.appendChild(ed);
    ib.appendChild(sibSlot);
    ib.appendChild(card);
    conv.appendChild(ib);
    env.body.appendChild(conv);

    let fullTextReads = 0;
    Object.defineProperty(ed, 'textContent', {
      configurable: true,
      get() { fullTextReads += 1; return 'Hello world?'; },
      set() {},
    });

    let checkVisCalls = 0;
    let offsetHCalls = 0;
    sibSlot.checkVisibility = () => { checkVisCalls += 1; return true; };
    Object.defineProperty(card, 'offsetHeight', {
      configurable: true,
      get() { offsetHCalls += 1; return 80; },
    });

    const typedPayloads = [];
    env.win.__agDualMascotRig = {
      mountDualMascotStage: () => ({
        setState() {},
        notify() {},
        syncPowerState() {},
        onUserType(s) { typedPayloads.push(s); },
        dispose() {},
      }),
    };

    vm.runInNewContext(uiSrc, env.win);
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'crab', smoothCaret: true });
    env.flushRafs(16);

    // 初始 sync 完成后清零计数器
    fullTextReads = 0;
    checkVisCalls = 0;
    offsetHCalls = 0;

    // 2a) input 事件：带 ev.data 或 Selection 锚点，严禁读取 ed.textContent
    env.doc.activeElement = ed;
    env.setSelection({ rangeCount: 1, getRangeAt: () => ({ endContainer: txtNode, endOffset: txtNode.nodeValue.length }), focusNode: txtNode, focusOffset: txtNode.nodeValue.length });
    env.doc.dispatch('input', { target: ed, data: '?' });
    env.doc.dispatch('input', { target: ed });
    assert.equal(fullTextReads, 0, 'ui-runtime onDocCaretEvent must NEVER read full ed.textContent on input');
    assert.deepEqual(typedPayloads, ['?', 'rld?'], 'ui-runtime must pass <=4 tail chars to mascot.onUserType');

    // 2b) 输入框内纯打字节点变化（换行插入 <p>/<span>）：0 触发 measureCrabClearanceAll
    const rootMo = env.mos.find((m) => m.active && m.target === env.html);
    assert.ok(rootMo, 'ui-runtime root MO must be active');
    const newPara = env.makeEl('p');
    ed.appendChild(newPara);
    rootMo.emit([{ type: 'childList', target: ed, addedNodes: [newPara], removedNodes: [] }]);
    env.flushRafs(16);
    env.advance(120);
    env.flushRafs(16);
    assert.equal(checkVisCalls, 0, 'Pure typing inside [contenteditable="true"] must NOT invoke checkVisibility via measureCrabClearanceAll');
    assert.equal(offsetHCalls, 0, 'Pure typing inside [contenteditable="true"] must NOT read card.offsetHeight via measureCrabClearanceAll');

    // 2c) 输入区外部插入排队卡：必须正常触发 measureCrabClearanceAll
    const qCard = env.makeEl('div', { attrs: { 'data-testid': 'queued-messages-card' }, text: 'Queued prompt' });
    sibSlot.appendChild(qCard);
    rootMo.emit([{ type: 'childList', target: sibSlot, addedNodes: [qCard], removedNodes: [] }]);
    await Promise.resolve();
    env.flushRafs(16);
    assert.ok(offsetHCalls > 0 || checkVisCalls > 0, 'External queued-messages-card insertion must still trigger clearance measurement');

    // 2d) 对话切换挂载整棵 conversation-view（内含 queued-messages-card）：convMount 必须抑制微任务 syncTakeoverNow() 提前回流
    const conv2 = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': '22222222-3333-4444-5555-666666666666' } });
    const vp2 = env.makeEl('div', { attrs: { 'data-testid': 'autoscroll-viewport' } });
    const ib2 = env.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card2 = env.makeEl('div', { className: 'surface-composer-card' });
    const qCard2 = env.makeEl('div', { attrs: { 'data-testid': 'queued-messages-card' }, text: 'Swap queued' });
    let conv2OffsetH = 0;
    Object.defineProperty(card2, 'offsetHeight', { configurable: true, get() { conv2OffsetH += 1; return 80; } });
    ib2.appendChild(qCard2);
    ib2.appendChild(card2);
    conv2.appendChild(vp2);
    conv2.appendChild(ib2);
    conv.remove();
    env.body.appendChild(conv2);
    offsetHCalls = 0;
    checkVisCalls = 0;
    rootMo.emit([{ type: 'childList', target: env.body, addedNodes: [conv2], removedNodes: [conv] }]);
    await Promise.resolve();
    assert.equal(conv2OffsetH, 0, 'Whole conversation-view mount must set convMount and suppress microtask syncTakeoverNow() offsetHeight reflow');

    env.win.__agPrism.destroy();
  });

  // ── 3: smooth-caret 0 qsa('p, div') + 0 全框 textContent + 0 caret.getAnimations() ──
  test('3) smooth-caret: 0 querySelectorAll(p,div), 0 full ed.textContent reads, and 0 caret.getAnimations() during rapid typing', () => {
    const env = createMiniDom();
    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/smooth-caret.js'), 'utf8');
    vm.runInNewContext(scSrc, env.win);

    const ib = env.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = env.makeEl('div', { className: 'surface-composer-card', rect: { left: 100, top: 400, width: 500, height: 80, right: 600, bottom: 480 } });
    const ed = env.makeEl('div', { attrs: { contenteditable: 'true' }, rect: { left: 112, top: 412, width: 476, height: 40, right: 588, bottom: 452 } });
    const p = env.makeEl('p');
    const tn = env.makeText('abc');
    p.appendChild(tn);
    ed.appendChild(p);
    card.appendChild(ed);
    ib.appendChild(card);
    env.body.appendChild(ib);

    let qsaCalls = 0;
    let fullTextReads = 0;
    let getAnimCalls = 0;
    const origQsa = ed.querySelectorAll.bind(ed);
    ed.querySelectorAll = (sel) => { qsaCalls += 1; return origQsa(sel); };
    Object.defineProperty(ed, 'textContent', {
      configurable: true,
      get() { fullTextReads += 1; return 'abc'; },
      set() {},
    });
    const origCreate = env.doc.createElement.bind(env.doc);
    env.doc.createElement = (tag) => {
      const el = origCreate(tag);
      el.getAnimations = () => { getAnimCalls += 1; return [{ currentTime: 0 }]; };
      return el;
    };

    env.doc.activeElement = ed;
    let curOffset = 1;
    env.setSelection({
      rangeCount: 1,
      anchorNode: tn,
      anchorOffset: 1,
      focusNode: tn,
      focusOffset: 1,
      getRangeAt: () => ({
        collapsed: true,
        startContainer: tn,
        startOffset: curOffset,
        endContainer: tn,
        endOffset: curOffset,
        cloneRange() { return this; },
        getClientRects: () => [{ left: 120 + curOffset * 8, top: 416, width: 0, height: 18, right: 120 + curOffset * 8, bottom: 434 }],
        getBoundingClientRect: () => ({ left: 120 + curOffset * 8, top: 416, width: 0, height: 18, right: 120 + curOffset * 8, bottom: 434 }),
      }),
    });

    const ctl = env.win.__agPrismSmoothCaret.createSmoothCaretController({
      isDestroyed: () => false,
      isEnabled: () => true,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });

    for (let i = 0; i < 10; i += 1) {
      curOffset = (i % 3) + 1;
      tn.nodeValue = 'abc' + 'x'.repeat(i);
      ctl.sync(true, false);
      env.advance(16);
    }

    assert.equal(qsaCalls, 0, 'smooth-caret must execute strictly 0 ed.querySelectorAll("p, div") scans');
    assert.equal(fullTextReads, 0, 'smooth-caret must execute strictly 0 full ed.textContent reads');
    assert.equal(getAnimCalls, 0, 'smooth-caret must execute strictly 0 caret.getAnimations() calls');
    const caretEl = card.querySelector('.ag-cs-smooth-caret');
    assert.ok(caretEl, 'Smooth caret element must be mounted and active');
    assert.equal(caretEl.getAttribute('data-ag-cs-caret-typing'), '1', 'Typing hold state must be driven by timestamp');
    ctl.teardown();
  });

  // ── 4: prism-rim-canvas 滚聊天/侧栏容器 0 唤醒底部输入框测距，无关动画 0 唤醒 ──
  test('4) prism-rim-canvas: scrolling unrelated chat/sidebar containers and unrelated transitionend/animationend trigger 0 rect resets or rAF wakeups', () => {
    const env = createMiniDom();
    const rimSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'), 'utf8');
    vm.runInNewContext(rimSrc, env.win);

    const chatVp = env.makeEl('div', { attrs: { 'data-testid': 'autoscroll-viewport' } });
    const msgNode = env.makeEl('div', { className: 'chat-msg' });
    chatVp.appendChild(msgNode);
    const sidebar = env.makeEl('aside');
    const composerWrap = env.makeEl('div', { className: 'composer-outer' });
    const box = env.makeEl('div', {
      className: 'surface-composer-card',
      attrs: { 'data-ag-cs-prism-box': '1' },
      rect: { left: 200, top: 700, width: 600, height: 90, right: 800, bottom: 790 },
    });
    composerWrap.appendChild(box);
    env.body.appendChild(chatVp);
    env.body.appendChild(sidebar);
    env.body.appendChild(composerWrap);

    let busMeasureCalls = 0;
    env.win.__agDomBus = {
      measure(_k, fn) { busMeasureCalls += 1; fn(); },
    };

    let rectReads = 0;
    const origRect = box.getBoundingClientRect.bind(box);
    box.getBoundingClientRect = () => { rectReads += 1; return origRect(); };

    const ctl = env.win.__agPrismRimCanvas.createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      canMountRealCanvas: () => true,
      setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    env.html.setAttribute('data-ag-cs-ambient', '1');
    ctl.onPointerMove({ clientX: 400, clientY: 740, target: box });
    env.flushRafs(16);
    env.flushRafs(16);

    // 稳定后清零计数器
    busMeasureCalls = 0;
    rectReads = 0;
    env.rafs.clear();

    // 滚聊天记录与侧栏列表：不包含 box -> 0 唤醒、0 测距
    env.win.dispatch('scroll', { target: chatVp });
    env.win.dispatch('scroll', { target: sidebar });
    assert.equal(busMeasureCalls, 0, 'Scrolling chat viewport or sidebar must NOT trigger prism-rim-canvas bus.measure');
    assert.equal(env.rafs.size, 0, 'Scrolling unrelated container must NOT schedule prism-rim-canvas rAF');
    assert.equal(rectReads, 0, 'Scrolling unrelated container must NOT re-read composer bounding rect');

    // 无关消息节点 transitionend / animationend：0 唤醒
    env.doc.dispatch('transitionend', { target: msgNode });
    env.doc.dispatch('animationend', { target: msgNode });
    assert.equal(env.rafs.size, 0, 'Unrelated transitionend/animationend must NOT wake prism-rim-canvas');

    // 包含 box 的祖先容器滚动 -> 正常唤醒测距
    env.win.dispatch('scroll', { target: composerWrap });
    assert.ok(busMeasureCalls > 0 || env.rafs.size > 0, 'Scrolling ancestor of registered prism box must refresh metrics');

    // 正常消费上一次 scroll 的 rAF，使 prismRaf 归零后再验证 box 自身 transitionend 唤醒
    env.flushRafs(16);
    env.doc.dispatch('transitionend', { target: box });
    assert.ok(env.rafs.size > 0, 'transitionend on registered box must wake rim canvas');
    ctl.teardown();
  });

  // ── 5: 静默 discardMutations + 共享 IO 离屏暂停 + streamMutating 真置位 + 侧栏批量扫描 ──
  test('5) ui-runtime & stream-choreography: runGuardedMut prefers discardMutations(), shared IO toggles data-ag-offscreen="1", streamMutating sets true, and sidebar snapshot avoids per-row qsa(button)', () => {
    const env = createMiniDom();
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');

    let discardCalls = 0;
    let drainCalls = 0;
    let subUnsubCalls = 0;
    env.win.__agDomBus = {
      attach() {},
      subscribe() { return () => { subUnsubCalls += 1; }; },
      discardMutations() { discardCalls += 1; return []; },
      drainMutations() { drainCalls += 1; return []; },
      applyPerformanceMode() {},
      dispose() {},
    };

    // 3 类运行指示器
    const rowRunning = env.makeEl('div', { attrs: { 'data-testid': 'conversation-row-sidebar', 'data-ag-cs-row-running': '1' } });
    const subRunning = env.makeEl('div', { attrs: { 'data-ag-sub-running': '1' } });
    const spinner = env.makeEl('span', { attrs: { 'data-testid': 'status-loading-spinner' } });
    env.body.appendChild(rowRunning);
    env.body.appendChild(subRunning);
    env.body.appendChild(spinner);

    vm.runInNewContext(uiSrc, env.win);
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: false });

    // 5a) runGuardedMut 优先调用 discardMutations，绝不误调 drainMutations
    assert.ok(discardCalls > 0, 'ui-runtime runGuardedMut must call domBus.discardMutations()');
    assert.equal(drainCalls, 0, 'ui-runtime must NOT fall back to domBus.drainMutations() when discardMutations() exists');

    // 5b) 单一共享 IntersectionObserver 监控 3 类运行指示器并切换 data-ag-offscreen="1"
    assert.equal(env.ios.length, 1, 'ui-runtime must use 1 shared IntersectionObserver for offscreen running indicators');
    const io = env.ios[0];
    assert.equal(io.targets.has(rowRunning), true);
    assert.equal(io.targets.has(subRunning), true);
    assert.equal(io.targets.has(spinner), true);

    io.emit([
      { target: rowRunning, isIntersecting: false },
      { target: subRunning, isIntersecting: false },
      { target: spinner, isIntersecting: false },
    ]);
    assert.equal(rowRunning.getAttribute('data-ag-offscreen'), '1');
    assert.equal(subRunning.getAttribute('data-ag-offscreen'), '1');
    assert.equal(spinner.getAttribute('data-ag-offscreen'), '1');

    io.emit([{ target: rowRunning, isIntersecting: true }]);
    assert.equal(rowRunning.getAttribute('data-ag-offscreen'), null, 'Visible row must clear data-ag-offscreen immediately');

    env.win.__agPrism.destroy();
    assert.equal(io.disconnected, true, 'destroy() must disconnect shared offscreen IO');
    assert.equal(subRunning.getAttribute('data-ag-offscreen'), null, 'destroy() must clean up all data-ag-offscreen attributes');
    assert.equal(subUnsubCalls, 1);

    // 5c) stream-choreography: streamMutating 真实置位 + 侧栏批量扫描避免逐行 qsa('button')
    const env2 = createMiniDom();
    vm.runInNewContext(scSrc, env2.win);
    let sawStreamMutatingTrue = false;
    let guardedMutCalls = 0;
    let scCtl = null;
    scCtl = env2.win.__agPrismStreamChoreography.createStreamChoreographyController({
      motionEngine: null,
      isDestroyed: () => false,
      isComposerRestyleEnabled: () => true,
      isMotionStandardOrUltra: () => true,
      isMotionUltra: () => true,
      isConvRunning: () => true,
      isThoughtIsolatedNode: () => false,
      isThoughtMutationRecord: () => false,
      isManagedThoughtPanel: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => {
        guardedMutCalls += 1;
        if (scCtl?.isStreamMutating()) sawStreamMutatingTrue = true;
        return fn();
      },
      cloneCachedSvgElement: () => null,
      buildBrandMarkSvg: () => '',
      applySingleHostIcon() {},
      rippleCtl: {},
      convAuraCtl: {},
      notifyMascot() {},
    });

    const dummy = env2.makeEl('div');
    env2.body.appendChild(dummy);
    scCtl.scheduleTransient(() => {
      dummy.setAttribute('data-ag-cs-sonar', '1');
    }, 10);
    env2.advance(20);
    assert.ok(guardedMutCalls > 0, 'stream-choreography transient writes must route through runGuardedMut');
    assert.equal(sawStreamMutatingTrue, true, 'streamMutating must be true during stream-choreography guarded mutations');
    assert.equal(scCtl.isStreamMutating(), false, 'streamMutating must reset to false after mutation completes');

    // 20 个共享 listP 的侧栏行：逐行 row.querySelectorAll('button') 必须为 0
    const listP = env2.makeEl('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
    let perRowBtnQsa = 0;
    for (let i = 0; i < 20; i += 1) {
      const row = env2.makeEl('div', { attrs: { 'data-testid': 'conversation-row-sidebar' } });
      if (i === 5) {
        row.setAttribute('data-selected', 'true');
        row.appendChild(env2.makeEl('span', { attrs: { 'data-testid': 'status-loading-spinner' } }));
      }
      const origRowQsa = row.querySelectorAll.bind(row);
      row.querySelectorAll = (sel) => {
        if (String(sel).includes('button')) perRowBtnQsa += 1;
        return origRowQsa(sel);
      };
      listP.appendChild(row);
    }
    env2.body.appendChild(listP);
    const snap = scCtl.measureSidebarSelectionSnapshot();
    assert.equal(perRowBtnQsa, 0, `Shared-parent sidebar scan must avoid per-row qsa('button'), got ${perRowBtnQsa}`);
    const runningRows = (snap.st || []).filter(([, run]) => run);
    assert.equal(runningRows.length, 1, 'Batched sidebar scan must still detect the exact running row');
    scCtl.disconnectStreamObserver();
    scCtl.clearTransientTimers();
  });

  // ── 6: host-workbench-enhancer + inline-diff-client: 被动滚屏 0 写 scope[data-ag-scrolling]，增量作用域跳过已封存代码块并透传给 inline-diff ──
  test('6) host-workbench-enhancer & inline-diff-client: passive scroll never sets scope[data-ag-scrolling], and incremental sync scopes code blocks & inline-diff chips', () => {
    const env = createMiniDom();
    const enhSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/host-workbench-enhancer.js'), 'utf8');
    const diffSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-client.js'), 'utf8');
    vm.runInNewContext(diffSrc, env.win);
    vm.runInNewContext(enhSrc, env.win);

    const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-1' } });
    const vp = env.makeEl('div', { attrs: { 'data-testid': 'autoscroll-viewport' } });

    // 构造标准宿主代码卡 (<pre><div class="code-card"><div class="header"><button>Copy</button></div><div class="body"><code>...</code></div></div></pre>)
    const makeCodePre = (lineText) => {
      const pre = env.makeEl('pre');
      const card = env.makeEl('div', { className: 'code-card' });
      const hdr = env.makeEl('div', { className: 'code-hdr justify-between border-b' });
      hdr.appendChild(env.makeEl('span', { text: 'javascript' }));
      hdr.appendChild(env.makeEl('button', { attrs: { 'aria-label': 'Copy' }, text: 'Copy' }));
      const body = env.makeEl('div', { className: 'code-body' });
      const code = env.makeEl('code', { text: `${lineText}\n`.repeat(30) });
      body.appendChild(code);
      card.appendChild(hdr);
      card.appendChild(body);
      pre.appendChild(card);
      return { pre, hdr };
    };

    // 历史响应代码块 + 历史 diff chip
    const oldTurn = env.makeEl('div', { attrs: { 'data-testid': 'planner-response-text' }, className: 'turn-old' });
    const { pre: oldPre, hdr: oldHdr } = makeCodePre('const oldLine = 1;');
    const oldChip = env.makeEl('span', { attrs: { 'data-testid': 'diff-line-count' }, text: '+2 -1' });
    oldTurn.appendChild(oldPre);
    oldTurn.appendChild(oldChip);

    // 新增响应代码块 + 新增 diff chip
    const newTurn = env.makeEl('div', { attrs: { 'data-testid': 'planner-response-text' }, className: 'turn-new' });
    const { pre: newPre, hdr: newHdr } = makeCodePre('const newLine = 2;');
    const newChip = env.makeEl('span', { attrs: { 'data-testid': 'diff-line-count' }, text: '+5 -0' });
    newTurn.appendChild(newPre);
    newTurn.appendChild(newChip);

    vp.appendChild(oldTurn);
    conv.appendChild(vp);
    env.body.appendChild(conv);

    const enh = env.win.__agPrismHostEnhancer.createHostEnhancerController({
      doc: env.doc,
      win: env.win,
      getLang: () => 'zh-CN',
      t: () => '',
      isDestroyed: () => false,
      isConvRunning: () => false,
      runGuardedMut: (fn) => fn(),
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      getConfig: () => ({ sidebarNavFold: 'off', scrollBottomMotion: 'smooth' }),
    });

    // 首轮同步让历史代码块完成增强，随后追加新回合
    enh.sync();
    assert.equal(oldHdr.getAttribute('data-ag-cs-code-sticky'), '1', 'Historical code block should be enhanced first');
    vp.appendChild(newTurn);

    // 6a) 被动滚动绝不向 viewport/conv 写 data-ag-scrolling="1"
    env.win.dispatch('scroll', { target: vp });
    env.doc.dispatch('scroll', { target: vp });
    assert.equal(vp.hasAttribute('data-ag-scrolling'), false, 'Passive scroll must NEVER set data-ag-scrolling on viewport');
    assert.equal(conv.hasAttribute('data-ag-scrolling'), false, 'Passive scroll must NEVER set data-ag-scrolling on conversation');

    // 6b) 监控全文档 doc.querySelectorAll('[data-testid="diff-line-count"]') 与 oldTurn.querySelectorAll
    let docFullDiffQsa = 0;
    let oldTurnQsa = 0;
    const origDocQsa = env.doc.querySelectorAll.bind(env.doc);
    env.doc.querySelectorAll = (sel) => {
      if (String(sel).includes('diff-line-count')) docFullDiffQsa += 1;
      return origDocQsa(sel);
    };
    const origOldQsa = oldTurn.querySelectorAll.bind(oldTurn);
    oldTurn.querySelectorAll = (sel) => { oldTurnQsa += 1; return origOldQsa(sel); };

    // 记录传给 inlineDiff.sync 的 scope 参数
    const origDiffSync = env.win.__agPrismInlineDiff.sync.bind(env.win.__agPrismInlineDiff);
    let receivedScopes = null;
    env.win.__agPrismInlineDiff.sync = (nextCfg, hooks) => {
      receivedScopes = hooks?.scope || null;
      return origDiffSync(nextCfg, hooks);
    };

    // 增量作用域同步仅传 newTurn
    enh.sync({ l: true, dirtyAddedRoots: [newTurn], activeConv: conv });
    assert.ok(Array.isArray(receivedScopes) && receivedScopes.includes(newTurn), 'host-workbench-enhancer must forward incremental scope to inline-diff-client');
    assert.equal(docFullDiffQsa, 0, 'Incremental inline-diff syncChips(scope) must perform 0 full-document diff-line-count queries');
    assert.equal(oldTurnQsa, 0, 'Incremental sync must NOT re-scan untouched historical turns');
    assert.equal(newHdr.getAttribute('data-ag-cs-code-sticky'), '1', 'Newly added code block inside dirty scope must still be enhanced');
    assert.equal(newPre.getAttribute('data-ag-cs-rich-pre'), '1', 'Newly added rich code block must be stamped');

    enh.destroy();
  });

  // ── 7: ui-runtime 彻底静音 7 份重复 alert.css <style> 且不破坏 React 协调，destroy 100% 复原 ──
  test('7) ui-runtime: silences 7 duplicate alert.css <style> tags (empty textContent + media=not all + disabled=true) in place without DOM removal and restores 100% on destroy', () => {
    const env = createMiniDom();
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    const alertCss = '/* remark-github-blockquote-alert/alert.css */\n.markdown-alert{padding:8px}' + ' /*x*/'.repeat(1000);

    const dupStyles = [];
    for (let i = 0; i < 7; i += 1) {
      const msg = env.makeEl('div', { className: 'msg-bubble' });
      const st = env.makeEl('style', { text: alertCss });
      msg.appendChild(st);
      env.body.appendChild(msg);
      dupStyles.push(st);
    }

    vm.runInNewContext(uiSrc, env.win);
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: false });

    const singleton = env.doc.getElementById('ag-prism-host-alert-css');
    assert.ok(singleton && singleton.textContent === alertCss, 'Singleton #ag-prism-host-alert-css must preserve full alert.css');
    for (let i = 0; i < 7; i += 1) {
      const st = dupStyles[i];
      assert.ok(st.parentNode, `Duplicate style #${i} must stay in parent DIV (React DOM reconciliation safe)`);
      assert.equal(st.getAttribute('data-ag-turbo-dedup'), '1');
      assert.equal(st.textContent, '', `Duplicate style #${i} textContent must be emptied to eliminate 47KB duplicate CSS`);
      assert.equal(st.media, 'not all');
      assert.equal(st.getAttribute('media'), 'not all');
      assert.equal(st.disabled, true);
      assert.equal(st.sheet.disabled, true);
    }

    // 模拟 React 重渲染重新向第 3 份 <style> 写入文本并触发 childList mutation
    const rootMo = env.mos.find((m) => m.active && m.target === env.html);
    dupStyles[2].textContent = alertCss;
    rootMo.emit([{ type: 'childList', target: dupStyles[2], addedNodes: [env.makeText(alertCss)], removedNodes: [] }]);
    env.flushRafs(16);
    env.advance(120);
    env.flushRafs(16);
    assert.equal(dupStyles[2].textContent, '', 'Re-hydrated duplicate alert.css <style> must be re-silenced automatically');

    // destroy() 完整复原全部 7 份
    env.win.__agPrism.destroy();
    assert.equal(env.doc.getElementById('ag-prism-host-alert-css'), null);
    for (let i = 0; i < 7; i += 1) {
      const st = dupStyles[i];
      assert.equal(st.textContent, alertCss, `destroy() must restore textContent on style #${i}`);
      assert.equal(st.disabled, false);
      assert.equal(st.sheet.disabled, false);
      assert.equal(st.media, '');
      assert.equal(st.hasAttribute('data-ag-turbo-dedup'), false);
    }
  });

  // ── 8: dom-bus 精确 filter 隔离流式正文字段（0 游离 doc.body MO），且已移除废弃 periodic-picker-stub ──
  test('8) dom-bus precise filter isolates streaming mutations (0 stray doc.body MO) & retired periodic-picker-stub is absent', () => {
    const stubPath = path.join(ROOT, 'vendor', 'periodic-picker', 'periodic-picker-stub.js');
    assert.equal(fs.existsSync(stubPath), false, 'retired periodic-picker-stub.js must not exist');

    const env = createMiniDom();
    const domBusSrc = fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'), 'utf8');
    vm.runInNewContext(domBusSrc, env.win);
    env.win.__agDomBus.attach(env.doc, env.win);

    let matchedCount = 0;
    let qsaCount = 0;
    const origQsa = env.doc.querySelectorAll.bind(env.doc);
    env.doc.querySelectorAll = (sel) => { qsaCount += 1; return origQsa(sel); };

    const unsub = env.win.__agDomBus.subscribe('test-trigger-filter', () => { matchedCount += 1; }, {
      childList: true,
      filter: (rec) => {
        if (rec.type !== 'childList') return false;
        for (const n of rec.addedNodes || []) {
          if (n?.getAttribute?.('data-testid') === 'model-selector-trigger' || n?.querySelector?.('[data-testid="model-selector-trigger"]')) {
            return true;
          }
        }
        return false;
      },
    });

    const bodyMos = env.mos.filter((m) => m.active && m.target === env.body);
    assert.equal(bodyMos.length, 0, 'dom-bus must NOT attach any stray MutationObserver to doc.body');
    const busMo = env.mos.find((m) => m.active && m.target === env.html);
    assert.ok(busMo, 'dom-bus unified root MO must be active');

    for (let i = 0; i < 30; i += 1) {
      const sp = env.makeEl('span', { text: 'token-' + i });
      env.body.appendChild(sp);
      busMo.emit([{ type: 'childList', target: env.body, addedNodes: [sp], removedNodes: [] }]);
    }
    assert.equal(matchedCount, 0, 'Streaming non-trigger mutations must not fire filtered subscriber');
    assert.equal(qsaCount, 0, 'Streaming non-trigger mutations must execute 0 document querySelectorAll scans');

    const composer = env.makeEl('div', { className: 'surface-composer-card' });
    const trig = env.makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Carbon' });
    composer.appendChild(trig);
    env.body.appendChild(composer);
    busMo.emit([{ type: 'childList', target: env.body, addedNodes: [composer], removedNodes: [] }]);
    assert.equal(matchedCount, 1, 'Trigger insertion must notify filtered subscriber once');

    unsub();
    assert.equal(env.mos.filter((m) => m.active).length, 0, 'Unsubscribing last dom-bus consumer must disconnect root MO cleanly');
  });

  // ── 9: 纯绘制 transitionend 0 强制重排（prism-rim-canvas + ui-runtime）& 非滚动光标 sync 0 读 scrollLeft/Top ──
  test('9) prism-rim-canvas & ui-runtime: paint-only transitionend triggers 0 forced layout/rAF, geometric transform/width refreshes via rAF, and non-scroll caret sync skips scrollLeft/Top reads', () => {
    // 9a) prism-rim-canvas: 纯绘制属性过滤 + 几何属性保留 pDirty 刷新
    const rimEnv = createMiniDom();
    const rimSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'), 'utf8');
    vm.runInNewContext(rimSrc, rimEnv.win);

    const box = rimEnv.makeEl('div', {
      className: 'surface-composer-card',
      attrs: { 'data-ag-cs-prism-box': '1' },
      rect: { left: 200, top: 700, width: 600, height: 90, right: 800, bottom: 790 },
    });
    const btn = rimEnv.makeEl('button', { className: 'composer-btn' });
    box.appendChild(btn);
    rimEnv.body.appendChild(box);

    let rimRectReads = 0;
    const origBoxRect = box.getBoundingClientRect.bind(box);
    box.getBoundingClientRect = () => { rimRectReads += 1; return origBoxRect(); };

    const rimCtl = rimEnv.win.__agPrismRimCanvas.createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      canMountRealCanvas: () => true,
      setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    rimEnv.html.setAttribute('data-ag-cs-ambient', '1');
    rimCtl.onPointerMove({ clientX: 400, clientY: 740, target: box });
    rimEnv.flushRafs(16);
    rimEnv.flushRafs(16);

    rimRectReads = 0;
    rimEnv.rafs.clear();

    for (const prop of ['color', 'background-color', 'border-color', 'opacity', 'box-shadow', 'filter', 'outline-color', 'fill', 'stroke']) {
      rimEnv.doc.dispatch('transitionend', { target: btn, propertyName: prop });
      rimEnv.doc.dispatch('transitionend', { target: box, propertyName: prop });
    }
    assert.equal(rimEnv.rafs.size, 0, 'Paint-only transitionend must schedule 0 prism-rim-canvas rAFs');
    assert.equal(rimRectReads, 0, 'Paint-only transitionend must trigger 0 getBoundingClientRect calls');

    for (const prop of ['transform', 'width']) {
      rimRectReads = 0;
      rimEnv.rafs.clear();
      rimEnv.doc.dispatch('transitionend', { target: box, propertyName: prop });
      assert.ok(rimEnv.rafs.size > 0, `Geometric transitionend (${prop}) must wake prism-rim-canvas`);
      rimEnv.flushRafs(16);
      assert.ok(rimRectReads > 0, `Geometric transitionend (${prop}) must refresh box rect on rAF`);
    }
    rimCtl.teardown();

    // 9b) ui-runtime + smooth-caret: 纯绘制 transitionend 0 布局/rAF，transform/width 走 rAF 异步刷新，非滚动 sync 0 读 scrollLeft/Top
    const env = createMiniDom();
    const cdp = require(path.join(ROOT, 'cdp.js'));
    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/smooth-caret.js'), 'utf8');
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    vm.runInNewContext(scSrc, env.win);

    const syncCalls = [];
    const origCreateCaret = env.win.__agPrismSmoothCaret.createSmoothCaretController;
    env.win.__agPrismSmoothCaret.createSmoothCaretController = (opts) => {
      const ctl = origCreateCaret(opts);
      const origSync = ctl.sync;
      ctl.sync = (...args) => { syncCalls.push(args); return origSync(...args); };
      return ctl;
    };

    const conv = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
    const ib = env.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
    const card = env.makeEl('div', { className: 'surface-composer-card', rect: { left: 100, top: 400, width: 500, height: 80, right: 600, bottom: 480 } });
    const ed = env.makeEl('div', { attrs: { contenteditable: 'true' }, rect: { left: 112, top: 412, width: 476, height: 40, right: 588, bottom: 452 } });
    const hoverBtn = env.makeEl('button', { className: 'composer-action-btn' });
    const p = env.makeEl('p');
    const tn = env.makeText('hello');
    p.appendChild(tn);
    ed.appendChild(p);
    card.appendChild(ed);
    card.appendChild(hoverBtn);
    ib.appendChild(card);
    conv.appendChild(ib);
    env.body.appendChild(conv);

    let caretRectReads = 0;
    let scrollReads = 0;
    const origCardRect = card.getBoundingClientRect.bind(card);
    const origEdRect = ed.getBoundingClientRect.bind(ed);
    card.getBoundingClientRect = () => { caretRectReads += 1; return origCardRect(); };
    ed.getBoundingClientRect = () => { caretRectReads += 1; return origEdRect(); };

    let edSL = 0, edST = 0, cardSL = 0, cardST = 0;
    Object.defineProperties(ed, {
      scrollLeft: { configurable: true, get() { scrollReads += 1; return edSL; }, set(v) { edSL = v; } },
      scrollTop: { configurable: true, get() { scrollReads += 1; return edST; }, set(v) { edST = v; } },
    });
    Object.defineProperties(card, {
      scrollLeft: { configurable: true, get() { scrollReads += 1; return cardSL; }, set(v) { cardSL = v; } },
      scrollTop: { configurable: true, get() { scrollReads += 1; return cardST; }, set(v) { cardST = v; } },
    });

    env.doc.activeElement = ed;
    let caretLeft = 140;
    env.setSelection({
      rangeCount: 1,
      anchorNode: tn,
      anchorOffset: 3,
      focusNode: tn,
      focusOffset: 3,
      getRangeAt: () => ({
        collapsed: true,
        startContainer: tn,
        startOffset: 3,
        endContainer: tn,
        endOffset: 3,
        getClientRects: () => {
          caretRectReads += 1;
          return [{ left: caretLeft, top: 416, width: 0, height: 18, right: caretLeft, bottom: 434 }];
        },
        getBoundingClientRect: () => {
          caretRectReads += 1;
          return { left: caretLeft, top: 416, width: 0, height: 18, right: caretLeft, bottom: 434 };
        },
      }),
    });

    vm.runInNewContext(uiSrc, env.win);
    env.win.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: true, language: 'zh-CN' });
    env.flushRafs(16);

    // 语言切换走 refreshOpenUiForLanguage() -> syncComposers(null) -> smoothCaretCtl.sync(false, false, false)
    syncCalls.length = 0;
    scrollReads = 0;
    env.win.__agPrism.refreshConfig({ language: 'en' });
    env.flushRafs(16);
    assert.ok(
      syncCalls.some((a) => a.length >= 3 && a[0] === false && a[1] === false && a[2] === false),
      'ui-runtime non-scroll syncComposers fallback must call smoothCaretCtl.sync(false, false, false)'
    );

    // 建立 sigCache 后清零计数器
    caretRectReads = 0;
    scrollReads = 0;
    env.rafs.clear();

    // 纯绘制 transitionend（color/opacity/box-shadow/filter/outline-color）：0 同步布局、0 rAF
    for (const prop of ['color', 'background-color', 'opacity', 'box-shadow', 'filter', 'outline-color', 'fill', 'stroke']) {
      env.doc.dispatch('transitionend', { target: hoverBtn, propertyName: prop });
    }
    assert.equal(caretRectReads, 0, 'Paint-only transitionend inside agent-input-box must trigger 0 caret layout reads');
    assert.equal(scrollReads, 0, 'Paint-only transitionend inside agent-input-box must trigger 0 scrollLeft/Top reads');
    assert.equal(env.rafs.size, 0, 'Paint-only transitionend inside agent-input-box must schedule 0 rAFs');

    // 几何 transitionend（transform / width）：不触发同步强制布局，改为走 rAF 异步刷新
    for (const prop of ['transform', 'width']) {
      caretRectReads = 0;
      scrollReads = 0;
      env.rafs.clear();
      caretLeft += 12;
      tn.nodeValue = prop === 'transform' ? 'hello!' : 'hello!!';
      env.doc.dispatch('transitionend', { target: card, propertyName: prop });
      assert.equal(caretRectReads, 0, `Geometric transitionend (${prop}) must NOT force synchronous layout read`);
      assert.ok(env.rafs.size > 0, `Geometric transitionend (${prop}) must queue caret refresh on rAF`);
      env.flushRafs(16);
      assert.ok(caretRectReads > 0, `Geometric transitionend (${prop}) must refresh caret layout on rAF`);
    }

    // 非滚动 sync(false, false, false) 在签名未变时 0 读 scrollLeft/scrollTop
    caretRectReads = 0;
    scrollReads = 0;
    const directCaretCtl = origCreateCaret({
      isDestroyed: () => false,
      isEnabled: () => true,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    directCaretCtl.sync(false, false, false);
    scrollReads = 0;
    caretRectReads = 0;
    directCaretCtl.sync(false, false, false);
    assert.equal(scrollReads, 0, 'Non-scroll smoothCaretCtl.sync(false, false, false) with unchanged signature must read 0 scrollLeft/Top');
    assert.equal(caretRectReads, 0, 'Non-scroll smoothCaretCtl.sync(false, false, false) with unchanged signature must read 0 rects');
    edST = 24;
    directCaretCtl.sync(false, false, true);
    assert.ok(scrollReads > 0, 'Scroll-checked smoothCaretCtl.sync(false, false, true) must still inspect scrollLeft/Top');

    directCaretCtl.teardown();
    env.win.__agPrism.destroy();
  });
});

describe("conv-entry-scroll-pin", () => {
  // 领域回归测试：会话进入贴底锚定（PR #172 清晰移植）与 Ch14 归位 crystal-prism-core.js

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');
  const cdp = require(path.join(ROOT, 'cdp.js'));

  function createStreamPinHarness() {
    const src = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    const rafs = [];
    const timers = new Map();
    let nextTimerId = 1;
    let now = 1000;
    let roInstances = [];
    const vpListeners = new Map();
    const listenerOptsLog = [];
    const orderLog = [];

    const vp = {
      tagName: 'DIV',
      nodeType: 1,
      isConnected: true,
      clientHeight: 600,
      scrollHeight: 2400,
      scrollTop: 1800,
      firstElementChild: { tagName: 'DIV', nodeType: 1, isConnected: true },
      getAttribute: (k) => (k === 'data-testid' ? 'autoscroll-viewport' : null),
      getBoundingClientRect: () => {
        orderLog.push('read:vp');
        return { top: 0, bottom: 600, height: 600 };
      },
      addEventListener(type, fn, opts) {
        listenerOptsLog.push({ type, opts });
        if (!vpListeners.has(type)) vpListeners.set(type, new Set());
        vpListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        vpListeners.get(type)?.delete(fn);
      },
    };

    const fakeDoc = {
      documentElement: { getAttribute: () => 'ultra' },
      body: {},
      activeElement: null,
      querySelectorAll: () => [],
    };

    const mkBtn = (id, tid, expanded, growBy, topY, { stealFocus = false } = {}) => {
      const attrs = new Map([['data-testid', tid], ['aria-expanded', expanded]]);
      let blurred = 0;
      const btn = {
        id,
        tagName: 'BUTTON',
        nodeType: 1,
        isConnected: true,
        get blurred() { return blurred; },
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        removeAttribute: (k) => attrs.delete(k),
        hasAttribute: (k) => attrs.has(k),
        closest: (s) => (s.includes('autoscroll-viewport') ? vp : null),
        getBoundingClientRect: () => {
          orderLog.push(`read:${id}`);
          return { top: topY, bottom: topY + 24, height: 24 };
        },
        blur() {
          blurred++;
          if (fakeDoc.activeElement === btn) fakeDoc.activeElement = null;
        },
        click() {
          orderLog.push(`click:${id}`);
          attrs.set('aria-expanded', 'true');
          vp.scrollHeight += growBy;
          if (stealFocus) fakeDoc.activeElement = btn;
        },
        querySelectorAll: () => [],
      };
      return btn;
    };

    const convEl = {
      tagName: 'DIV',
      nodeType: 1,
      isConnected: true,
      getAttribute: (k) => (k === 'data-testid' ? 'conversation-view' : null),
      querySelector: (s) => (s.includes('autoscroll-viewport') ? vp : null),
    };

    class FakeResizeObserver {
      constructor(cb) {
        this.cb = cb;
        this.observed = [];
        this.disconnected = false;
        roInstances.push(this);
      }
      observe(el) { this.observed.push(el); }
      disconnect() { this.disconnected = true; this.cb = null; }
    }

    const sb = {
      document: fakeDoc,
      window: {},
      performance: { now: () => now },
      requestAnimationFrame: (fn) => { rafs.push(fn); return rafs.length; },
      cancelAnimationFrame: (id) => { if (id > 0 && rafs[id - 1]) rafs[id - 1] = null; },
      setTimeout: (fn, ms) => {
        const id = nextTimerId++;
        timers.set(id, { fn, due: now + (ms || 0) });
        return id;
      },
      clearTimeout: (id) => { timers.delete(id); },
      ResizeObserver: FakeResizeObserver,
      addEventListener() {},
      removeEventListener() {},
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(src, sb);

    let destroyed = false;
    const ctl = sb.__agPrismStreamChoreography.createStreamChoreographyController({
      isDestroyed: () => destroyed,
      isMotionStandardOrUltra: () => true,
      isMotionUltra: () => true,
      isConvRunning: () => false,
      isThoughtIsolatedNode: () => false,
      isThoughtMutationRecord: () => false,
      isManagedThoughtPanel: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });

    const flushRafs = () => {
      let guard = 0;
      while (rafs.length && guard++ < 64) {
        const fn = rafs.shift();
        if (typeof fn === 'function') fn();
      }
    };
    const advanceTime = (ms) => {
      now += ms;
      for (const [id, item] of [...timers.entries()]) {
        if (item.due <= now) {
          timers.delete(id);
          item.fn();
        }
      }
    };
    const totalVpListeners = () => {
      let n = 0;
      for (const s of vpListeners.values()) n += s.size;
      return n;
    };

    return {
      ctl, vp, convEl, fakeDoc, mkBtn, vpListeners, listenerOptsLog, orderLog,
      roInstances, flushRafs, advanceTime, totalVpListeners,
      setDestroyed: (v) => { destroyed = v; },
    };
  }

  test('stream-choreography: entry bottom pin across ResizeObserver + multi-frame auto-unfold + blur focus guard + read-before-write', () => {
    const h = createStreamPinHarness();
    const innerBtns = [
      h.mkBtn('hist-0', 'tool-group-collapsible', 'false', 900, -1200),
      h.mkBtn('hist-1', 'tool-group-collapsible', 'false', 800, -400),
      h.mkBtn('last-0', 'tool-group-collapsible', 'false', 500, 460, { stealFocus: true }),
      h.mkBtn('last-1', 'tool-group-collapsible', 'false', 400, 520),
    ];
    const scope = { nodeType: 1, isConnected: true, querySelectorAll: (s) => (s.includes('tool-group-collapsible') ? innerBtns : []) };
    const outer = h.mkBtn('outer', 'worked-for-collapsible', 'true', 0, 420);
    outer.nextElementSibling = scope;
    h.fakeDoc.querySelectorAll = (s) => (s.includes('worked-for-collapsible') ? [outer] : []);

    assert.equal(h.ctl.armConvEntryBottomPin(h.convEl), true);
    assert.equal(h.ctl.isConvEntryPinActive(h.vp), true);
    assert.equal(h.roInstances.length, 1);
    assert.equal(h.roInstances[0].observed[0], h.vp.firstElementChild);

    // 验证 3 类用户打断监听均采用 { passive: true, once: true }
    assert.deepEqual(
      h.listenerOptsLog.map((x) => x.type).sort(),
      ['pointerdown', 'touchstart', 'wheel']
    );
    for (const item of h.listenerOptsLog) {
      assert.equal(item.opts?.passive, true);
      assert.equal(item.opts?.once, true);
    }

    // ResizeObserver 撑高后自动保持贴底
    h.vp.scrollHeight += 350;
    h.roInstances[0].cb?.();
    assert.equal(h.vp.scrollTop, h.vp.scrollHeight - h.vp.clientHeight);

    // 多帧自动展开保持贴底、批量内严格先读后写、且新获焦触发器立即 blur 防抢滚
    h.orderLog.length = 0;
    h.ctl.syncWorkedForAutoUnfold();
    const firstBatchReadsDoneBeforeClick = (() => {
      const firstClick = h.orderLog.findIndex((x) => x.startsWith('click:'));
      const lastRead = h.orderLog.reduce((acc, x, idx) => (x.startsWith('read:') ? idx : acc), -1);
      return firstClick > 0 && lastRead < firstClick;
    })();
    assert.equal(firstBatchReadsDoneBeforeClick, true, `Expected read-before-write in unfold batch, got ${h.orderLog.join(',')}`);

    h.flushRafs();
    assert.equal(h.vp.scrollTop, h.vp.scrollHeight - h.vp.clientHeight);
    assert.equal(innerBtns[2].blurred, 1, 'Focus-stealing auto-unfold trigger must be blurred immediately');
    assert.equal(h.fakeDoc.activeElement, null);

    // 静默窗口超时后自动释放 ResizeObserver 与全部事件监听
    h.advanceTime(1500);
    assert.equal(h.ctl.isConvEntryPinActive(h.vp), false);
    assert.equal(h.roInstances[0].disconnected, true);
    assert.equal(h.totalVpListeners(), 0);
  });

  test('stream-choreography: wheel / pointerdown / touchstart yield immediately and never yank scroll back', () => {
    for (const evType of ['wheel', 'pointerdown', 'touchstart']) {
      const h = createStreamPinHarness();
      assert.equal(h.ctl.armConvEntryBottomPin(h.convEl), true);
      const ro = h.roInstances[0];
      assert.equal(h.ctl.isConvEntryPinActive(h.vp), true);

      for (const fn of [...(h.vpListeners.get(evType) || [])]) fn({});
      assert.equal(h.ctl.isConvEntryPinActive(h.vp), false, `${evType} must abort bottom pin immediately`);
      assert.equal(ro.disconnected, true, `${evType} must disconnect ResizeObserver immediately`);
      assert.equal(h.totalVpListeners(), 0, `${evType} must detach all entry-pin listeners`);

      h.vp.scrollTop = 1200;
      h.vp.scrollHeight += 500;
      h.flushRafs();
      assert.equal(h.vp.scrollTop, 1200, `After ${evType}, pending rAF/growth must not pull viewport back to bottom`);
    }
  });

  test('stream-choreography: mid-history open never jumps to bottom, above-fold unfold compensates exact delta, below-fold does not shift', () => {
    const h = createStreamPinHarness();
    h.vp.scrollHeight = 5000;
    h.vp.scrollTop = 2000;
    assert.equal(h.ctl.armConvEntryBottomPin(h.convEl), false, 'Mid-history position must not arm bottom pin');
    assert.equal(h.roInstances.length, 0, 'Mid-history open must not allocate ResizeObserver');

    const histAbove = h.mkBtn('hist-above', 'tool-group-collapsible', 'false', 600, -300);
    const belowFold = h.mkBtn('below-fold', 'tool-group-collapsible', 'false', 450, 420);
    const scope = { nodeType: 1, isConnected: true, querySelectorAll: () => [histAbove] };
    const outer = h.mkBtn('outer', 'worked-for-collapsible', 'true', 0, -350);
    outer.nextElementSibling = scope;
    h.fakeDoc.querySelectorAll = (s) => (s.includes('worked-for-collapsible') ? [outer] : []);

    h.ctl.syncWorkedForAutoUnfold();
    assert.equal(h.vp.scrollTop, 2600, 'Above-viewport (<0.45) unfold must compensate scrollTop by exact delta');

    // 下一帧无新增高度时，即使期间用户滚走也绝不覆写
    h.vp.scrollTop = 2450;
    h.flushRafs();
    assert.equal(h.vp.scrollTop, 2450);

    // 视口下半区 (>=0.45) 展开不应移动当前阅读位置
    const scope2 = { nodeType: 1, isConnected: true, querySelectorAll: () => [belowFold] };
    const outer2 = h.mkBtn('outer2', 'worked-for-collapsible', 'true', 0, 400);
    outer2.nextElementSibling = scope2;
    h.fakeDoc.querySelectorAll = (s) => (s.includes('worked-for-collapsible') ? [outer2] : []);
    h.ctl.syncWorkedForAutoUnfold();
    h.flushRafs();
    assert.equal(h.vp.scrollTop, 2450, 'Below-fold (>=0.45) unfold must preserve current scrollTop');
  });

  test('ui-runtime integration: route jump arms bottom pin, syncBleedTables compensates new wide tables with 0 hot-path scrollHeight reads, and teardownCore releases RO/listeners', () => {
    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');

    class FakeEl {
      constructor(tag, cls = '', attrs = {}) {
        this.tagName = tag.toUpperCase();
        this.nodeType = 1;
        this.className = cls;
        this.attrs = new Map(Object.entries(attrs));
        this.children = [];
        this.parentElement = null;
        this.parentNode = null;
        this.isConnected = true;
        this.listeners = new Map();
        this.style = {
          props: new Map(),
          setProperty: (k, v) => this.style.props.set(k, String(v)),
          getPropertyValue: (k) => this.style.props.get(k) || '',
          removeProperty: (k) => this.style.props.delete(k),
        };
        this.classList = {
          contains: (c) => this.className.split(/\s+/).includes(c),
          add: (...cs) => {
            const s = new Set(this.className.split(/\s+/).filter(Boolean));
            for (const c of cs) s.add(c);
            this.className = [...s].join(' ');
          },
          remove: (...cs) => {
            const s = new Set(this.className.split(/\s+/).filter(Boolean));
            for (const c of cs) s.delete(c);
            this.className = [...s].join(' ');
          },
        };
      }
      get firstChild() { return this.children[0] || null; }
      get firstElementChild() { return this.children[0] || null; }
      get childNodes() { return this.children; }
      get previousElementSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const idx = p.children.indexOf(this);
        return idx > 0 ? p.children[idx - 1] : null;
      }
      get nextElementSibling() {
        const p = this.parentElement;
        if (!p) return null;
        const idx = p.children.indexOf(this);
        return idx >= 0 && idx + 1 < p.children.length ? p.children[idx + 1] : null;
      }
      appendChild(c) {
        c.parentElement = this;
        c.parentNode = this;
        this.children.push(c);
        return c;
      }
      remove() {
        if (this.parentElement) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx >= 0) this.parentElement.children.splice(idx, 1);
        }
        this.parentElement = this.parentNode = null;
        this.isConnected = false;
      }
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
      setAttribute(k, v) { this.attrs.set(k, String(v)); }
      removeAttribute(k) { this.attrs.delete(k); }
      hasAttribute(k) { return this.attrs.has(k); }
      matches(sel) {
        return sel.split(',').some((part) => {
          const s = part.trim();
          if (!s) return false;
          if (s.startsWith('.')) return this.classList.contains(s.slice(1));
          const mAttr = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
          if (mAttr) return mAttr[2] === undefined ? this.hasAttribute(mAttr[1]) : this.getAttribute(mAttr[1]) === mAttr[2];
          return false;
        });
      }
      closest(sel) {
        for (let cur = this; cur; cur = cur.parentElement) if (cur.matches(sel)) return cur;
        return null;
      }
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (c.matches(sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      }
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
      }
      removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
      getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }; }
    }

    const html = new FakeEl('html');
    const body = new FakeEl('body');
    html.appendChild(body);
    const conv = new FakeEl('div', '', { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-1' });
    const vp = new FakeEl('div', '', { 'data-testid': 'autoscroll-viewport' });
    const content = new FakeEl('div', 'flex flex-col');
    let vpScrollHeight = 2000;
    let scrollHeightReads = 0;
    Object.defineProperty(vp, 'clientHeight', { value: 600, configurable: true });
    Object.defineProperty(vp, 'scrollHeight', {
      get() { scrollHeightReads++; return vpScrollHeight; },
      set(v) { vpScrollHeight = v; },
      configurable: true,
    });
    vp.scrollTop = 1400;
    vp.appendChild(content);
    conv.appendChild(vp);
    body.appendChild(conv);

    const fakeDoc = {
      documentElement: html,
      body,
      hidden: false,
      hasFocus: () => true,
      createElement: (t) => new FakeEl(t),
      getElementById: () => null,
      getElementsByClassName: (cls) => body.querySelectorAll(`.${cls}`),
      querySelector: (sel) => html.querySelector(sel),
      querySelectorAll: (sel) => html.querySelectorAll(sel),
      addEventListener() {},
      removeEventListener() {},
    };

    const roList = [];
    class FakeRO {
      constructor(cb) { this.cb = cb; this.disconnected = false; roList.push(this); }
      observe() {}
      disconnect() { this.disconnected = true; this.cb = null; }
    }

    const sb = {
      document: fakeDoc,
      window: {},
      performance: { now: () => 1000 },
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval: () => {},
      ResizeObserver: FakeRO,
      addEventListener() {},
      removeEventListener() {},
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(scSrc, sb);
    vm.runInNewContext(uiSrc, sb);

    // 初次进入正式会话 -> actualRouteJump 自动开启贴底锚定
    sb.__agCsUiMain({ motionLevel: 'standard', homeLayout: 'off', telemetryModule: 'off' });
    assert.equal(roList.length, 1, 'Entering formal conversation via ui-runtime must arm entry bottom pin');
    assert.equal(roList[0].disconnected, false);

    // 新宽表格写入 data-ag-cs-bleed="1" 时模拟撑高 -> 贴底态自动贴至新底部
    const bleedWrap = new FakeEl('div', 'flex items-start');
    const origSetAttr = bleedWrap.setAttribute.bind(bleedWrap);
    bleedWrap.setAttribute = (k, v) => {
      const first = !bleedWrap.hasAttribute(k);
      origSetAttr(k, v);
      if (k === 'data-ag-cs-bleed' && first) vpScrollHeight += 420;
    };
    const tableHost = new FakeEl('div', 'md-table-host');
    bleedWrap.appendChild(tableHost);
    content.appendChild(bleedWrap);

    sb.window.__agPrism.sync();
    assert.equal(bleedWrap.getAttribute('data-ag-cs-bleed'), '1');
    assert.equal(vp.scrollTop, vpScrollHeight - vp.clientHeight, 'New bleed table while pinned must keep viewport at bottom');

    // 无新宽表格再次 sync -> syncBleedTables 热路径 0 次 scrollHeight 读取
    scrollHeightReads = 0;
    sb.window.__agPrism.sync();
    assert.equal(scrollHeightReads, 0, 'syncBleedTables must perform 0 scrollHeight reads when no new wide tables exist');

    // 历史中段态出现新宽表格 -> 精准补偿 prevTop + delta
    for (const fn of [...(vp.listeners.get('wheel') || [])]) fn({});
    vpScrollHeight = 5000;
    vp.scrollTop = 1800;
    const bleedWrap2 = new FakeEl('div', 'flex items-start');
    const origSetAttr2 = bleedWrap2.setAttribute.bind(bleedWrap2);
    bleedWrap2.setAttribute = (k, v) => {
      const first = !bleedWrap2.hasAttribute(k);
      origSetAttr2(k, v);
      if (k === 'data-ag-cs-bleed' && first) vpScrollHeight += 300;
    };
    bleedWrap2.appendChild(new FakeEl('div', 'md-table-host'));
    content.appendChild(bleedWrap2);
    sb.window.__agPrism.sync();
    assert.equal(vp.scrollTop, 2100, 'New bleed table in mid-history view must compensate scrollTop by delta');

    // 重新武装贴底后调用 destroy() -> teardownCore 彻底释放 ResizeObserver 与全部监听
    // 模拟切回主页再切进会话重新武装 RO
    conv.remove();
    const home = new FakeEl('div', 'agy-home');
    body.appendChild(home);
    sb.window.__agPrism.sync();
    home.remove();
    conv.isConnected = true;
    body.appendChild(conv);
    vp.scrollTop = vpScrollHeight - vp.clientHeight;
    sb.window.__agPrism.sync();
    assert.ok(roList.length >= 2);
    const activeRo = roList[roList.length - 1];
    assert.equal(activeRo.disconnected, false);

    sb.window.__agPrism.destroy();
    assert.equal(activeRo.disconnected, true, 'teardownCore must disconnect entry-pin ResizeObserver');
    let remainingListeners = 0;
    for (const s of vp.listeners.values()) remainingListeners += s.size;
    assert.equal(remainingListeners, 0, 'teardownCore must remove all entry-pin viewport listeners');
  });

  test('Ch14 (effortSlider) hosts crystal-prism-core.js with late-arrival syncMP, off=0B, clean teardown, and Ch1/Ch14 budgets', () => {
    // 1) 清单归位校验：移出 Ch1 RUNTIME_PARTS，保留在 DEFERRED_ROOT_MODULES 与 SYNC_ROOT_FILES
    assert.equal(cdp.RUNTIME_PARTS.includes('src/frontend/crystal-prism-core.js'), false);
    assert.equal(cdp.DEFERRED_ROOT_MODULES.includes('src/frontend/crystal-prism-core.js'), true);
    assert.equal(cdp.SYNC_ROOT_FILES.includes('src/frontend/crystal-prism-core.js'), true);

    // 2) Ch14 注册表与关闭态 0 B
    const ch14 = cdp.findChannel('effortSlider');
    assert.ok(ch14);
    assert.equal(ch14.files[0], 'src/frontend/crystal-prism-core.js');
    assert.equal(ch14.budgetBytes, 128 * 1024);

    const offCfg = { ...cdp.DEFAULT_CONFIG, effortSliderModule: 'off' };
    assert.equal(ch14.shouldEnable(offCfg), false);
    assert.equal(ch14.build(offCfg, { noDiskCache: true }), '');

    // 3) 开启态编译体积 <= 128 KiB 且静态预编译通道包含 __agCrystalPrismCore
    const onCfg = { ...cdp.DEFAULT_CONFIG, effortSliderModule: 'on' };
    const ch14Expr = ch14.build(onCfg, { noDiskCache: true });
    const ch14Bytes = Buffer.byteLength(ch14Expr, 'utf8');
    assert.ok(ch14Bytes > 0 && ch14Bytes <= 128 * 1024, `Ch14 bytes ${ch14Bytes} must be within 128 KiB`);
    assert.ok(ch14Expr.includes('__agCrystalPrismCore'), 'Ch14 bundle must include crystal-prism-core.js');

    const staticEntries = collectStaticRuntimeChannelEntries();
    const effortStatic = staticEntries.find((e) => e.name === 'runtime-channels/effortSlider.js');
    assert.ok(effortStatic && effortStatic.data.toString('utf8').includes('__agCrystalPrismCore'));

    // 4) 沙盒验证 Ch14 晚到挂载 __agCrystalPrismCore -> 触发 syncAbsorbed -> model-glyph-crystal 动态挂载水晶条 & 卸载清理
    const mgSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/model-glyph-crystal.js'), 'utf8');
    const sb = {
      document: {
        readyState: 'complete',
        title: 'Antigravity',
        hidden: false,
        documentElement: {
          getAttribute: () => null,
          setAttribute() {},
          removeAttribute() {},
          hasAttribute: () => false,
          style: { setProperty() {}, removeProperty() {} },
        },
        body: { classList: { contains: () => true } },
        head: { appendChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({ style: {}, setAttribute() {}, remove() {}, appendChild() {} }),
        addEventListener() {},
        removeEventListener() {},
      },
      location: { protocol: 'vscode-file:', href: 'vscode-file://antigravity' },
      performance: { now: () => 1000 },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      MutationObserver: class { observe() {} disconnect() {} },
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON, Float32Array,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(mgSrc, sb);

    let syncAbsorbedCalls = 0;
    let mountedCount = 0;
    const fakeCanvas = { isConnected: true, getContext: () => ({}), setAttribute() {}, getAttribute: () => null };
    const fakeTrack = { isConnected: true, className: 'ag-cs-orch-track', querySelector: () => fakeCanvas, appendChild() {} };
    const fakeBar = {
      isConnected: true,
      parentElement: null,
      getAttribute: () => null,
      setAttribute() {},
      removeAttribute() {},
      querySelector: (s) => (s.includes('ag-cs-orch-track') ? fakeTrack : fakeCanvas),
      appendChild() {},
    };
    const fakePanel = {
      isConnected: true,
      getAttribute: (k) => (k === 'data-testid' ? 'model-selector-panel' : null),
      setAttribute() {},
      removeAttribute() {},
      hasAttribute: () => false,
      closest: () => null,
      querySelector: (s) => (s.includes('orchestrator-effort-bar') ? fakeBar : null),
      querySelectorAll: () => [],
      appendChild(el) { el.parentElement = fakePanel; },
    };
    fakeBar.parentElement = fakePanel;
    sb.document.querySelector = (s) => (s.includes('model-selector-panel') ? fakePanel : null);

    const ctl = sb.__agPrismModelGlyphCrystal.createModelGlyphCrystalController({
      animatedIcons: null,
      getCrystalPrismCore: () => sb.globalThis.__agCrystalPrismCore || sb.window.__agCrystalPrismCore || null,
      isDestroyed: () => false,
      isComposerRestyleEnabled: () => true,
      isZh: () => true,
      isDarkTheme: () => true,
      motionReduced: () => true,
      getMinFrameGapMs: () => 16,
      canMountRealCanvas: () => true,
      getLastPointerPos: () => ({ x: -9999, y: -9999 }),
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      getCfg: () => onCfg,
    });

    // Ch14 尚未到达时打开面板：不崩溃且尚未挂载
    ctl.syncModelSelectorPanel({ isOrchestrator: true });
    assert.equal(sb.globalThis.__agCrystalPrismCore, undefined);

    // Ch14 到达时通过 syncAbsorbed 回调补刷 syncModelSelectorPanel
    sb.window.__agPrism = {
      getState: () => ({ cfg: onCfg }),
      syncAbsorbed: () => {
        syncAbsorbedCalls++;
        const realCore = sb.globalThis.__agCrystalPrismCore;
        if (realCore && !realCore.__wrappedForTest) {
          const origMount = realCore.mountCrystalPrismBar;
          realCore.mountCrystalPrismBar = (...args) => {
            mountedCount++;
            return { setReduceMotion() {}, setPointerClient() {}, wake() {}, step() {}, isIdle: () => true, dispose() {}, _orig: origMount };
          };
          realCore.__wrappedForTest = true;
        }
        ctl.syncModelSelectorPanel({ isOrchestrator: true });
      },
    };

    const mountRes = vm.runInNewContext(ch14Expr, sb);
    assert.equal(mountRes.ok, true);
    assert.ok(sb.globalThis.__agCrystalPrismCore && typeof sb.globalThis.__agCrystalPrismCore.mountCrystalPrismBar === 'function');
    assert.ok(syncAbsorbedCalls >= 1, 'Ch14 mount must notify ui-runtime syncAbsorbed');
    assert.equal(mountedCount, 1, 'Late-arriving Ch14 must mount crystal prism bar on open Orchestrator panel');

    // 卸载表达式必须彻底清理 __agCrystalPrismCore 与 __agPrismEffortSlider
    const rmRes = vm.runInNewContext(ch14.teardown, sb);
    assert.equal(rmRes.ok, true);
    assert.equal(sb.globalThis.__agCrystalPrismCore, undefined);
    assert.equal(sb.window.__agCrystalPrismCore, undefined);
    assert.equal(sb.globalThis.__agPrismEffortSlider, undefined);

    // 5) Ch1 全 9 语 + auto 体积远低于 W6 目标 (389,200 B) 与 Law 4 硬上限 (390,000 B)
    for (const locale of ['auto', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'tr']) {
      const ch1Expr = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: locale }, { noDiskCache: true });
      const bytes = Buffer.byteLength(ch1Expr, 'utf8');
      assert.ok(bytes < 389200, `Ch1[${locale}] (${bytes} B) expected below W6 target 389,200 B after offloading crystal-prism-core.js`);
      assert.equal(ch1Expr.includes('__agCrystalPrismCore = factory'), false);
    }
  });

  test('Wave 6: strict-input-focus guard & PR #297 mascot-scroll-yield runtime + lossless cleanup', () => {
    const strictFocus = require(path.join(ROOT, 'src', 'runtime', 'strict-input-focus.js'));
    const sbYield = require(path.join(ROOT, 'src', 'runtime', 'mascot-scroll-yield.js'));

    // 1) strict-input-focus blocks unauthorized programmatic .focus(), allows pointer auth & allowReturnFocus, restores prototype on destroy()
    let now = 1000;
    const docLs = new Map();
    const winLs = new Map();
    const addL = (m) => (e, fn) => { if (!m.has(e)) m.set(e, new Set()); m.get(e).add(fn); };
    const remL = (m) => (e, fn) => { m.get(e)?.delete(fn); };
    const emitL = (m, e, ev) => { for (const fn of [...(m.get(e) || [])]) fn(ev); };

    let focusCalls = 0;
    function FakeHTMLElement(tag, attrs = {}) {
      this.nodeType = 1;
      this.tagName = tag;
      this._attrs = { ...attrs };
      this.parentElement = null;
      this.isConnected = true;
    }
    FakeHTMLElement.prototype.getAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; };
    FakeHTMLElement.prototype.setAttribute = function (k, v) { this._attrs[k] = String(v); };
    FakeHTMLElement.prototype.removeAttribute = function (k) { delete this._attrs[k]; };
    FakeHTMLElement.prototype.hasAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); };
    FakeHTMLElement.prototype.focus = function () { focusCalls += 1; doc.activeElement = this; };
    const origFocus = FakeHTMLElement.prototype.focus;

    const box = new FakeHTMLElement('DIV', { 'data-testid': 'agent-input-box' });
    const ed = new FakeHTMLElement('DIV', { contenteditable: 'true' });
    ed.parentElement = box;
    const outside = new FakeHTMLElement('DIV');
    const doc = {
      activeElement: outside,
      body: outside,
      addEventListener: addL(docLs),
      removeEventListener: remL(docLs),
    };
    const win = {
      HTMLElement: FakeHTMLElement,
      Date: { now: () => now },
      addEventListener: addL(winLs),
      removeEventListener: remL(winLs),
    };

    const guard = strictFocus.mountStrictInputFocus({ win, doc, now: () => now, enabled: true });
    try {
      assert.equal(strictFocus.isComposerInputElement(ed), true);
      // Unauthorized programmatic focus is blocked
      ed.focus();
      assert.equal(focusCalls, 0, 'Unauthorized programmatic focus must be blocked');
      assert.equal(guard.getStats().blockedCount, 1);

      // allowReturnFocus (used by Wave 5 /compact pill) permits one focus
      assert.equal(strictFocus.allowReturnFocus(doc, ed, 200), true);
      ed.focus();
      assert.equal(focusCalls, 1, 'allowReturnFocus must authorize composer focus');

      // Explicit pointerdown outside revokes auth; programmatic focus blocked again
      now += 1500;
      emitL(docLs, 'pointerdown', { target: outside });
      ed.focus();
      assert.equal(focusCalls, 1, 'After outside pointerdown, programmatic focus must be blocked');

      // Explicit pointerdown inside composer grants auth
      emitL(docLs, 'pointerdown', { target: ed });
      ed.focus();
      assert.equal(focusCalls, 2, 'Pointerdown inside composer must authorize focus');

      for (const action of ['selection-quote-button', 'selection-btw-button', 'selection-quote-popup', 'agy-selection-pill']) {
        const popup = new FakeHTMLElement('DIV');
        const button = new FakeHTMLElement('BUTTON');
        const label = new FakeHTMLElement('SPAN');
        if (action.endsWith('-button')) button.setAttribute('data-testid', action);
        else popup.className = action;
        label.parentElement = button;
        button.parentElement = popup;
        emitL(docLs, 'keydown', { key: 'Enter' });
        assert.equal(guard.getStats().postSendBlocking, true);
        doc.activeElement = outside;
        emitL(docLs, 'pointerdown', { target: popup });
        ed.focus();
        assert.equal(doc.activeElement, outside, 'Popup padding must not authorize focus');
        emitL(docLs, 'pointerdown', { target: label });
        doc.activeElement = button;
        emitL(docLs, 'focusin', { target: button });
        ed.focus();
        assert.equal(doc.activeElement, ed, action);
      }
      now += 1200;
      doc.activeElement = outside;
      ed.focus();
      assert.equal(doc.activeElement, outside, 'Selection focus authorization must expire');
    } finally {
      guard.destroy();
    }
    assert.equal(FakeHTMLElement.prototype.focus, origFocus, 'destroy() must restore HTMLElement.prototype.focus');
    assert.equal([...docLs.values()].reduce((a, s) => a + s.size, 0), 0, 'destroy() must remove all doc listeners');
    assert.equal([...winLs.values()].reduce((a, s) => a + s.size, 0), 0, 'destroy() must remove all win listeners');

    // 2) PR #297 mascot-scroll-yield: sets data-ag-mascot-sb-yield="1" over .agy-scroll-bottom & cleans up
    const syDocLs = new Map(), syWinLs = new Map();
    const styles = new Map();
    const crab = new FakeHTMLElement('DIV');
    crab.getBoundingClientRect = () => ({ left: 100, right: 260, top: 400, bottom: 484, width: 160, height: 84 });
    const sbBtn = new FakeHTMLElement('BUTTON');
    sbBtn.getBoundingClientRect = () => ({ left: 170, right: 204, top: 440, bottom: 474, width: 34, height: 34 });
    const pane = { querySelectorAll: (s) => (s === '.agy-scroll-bottom' ? [sbBtn] : []) };
    crab.closest = () => pane;
    const syDoc = {
      hidden: false,
      head: { appendChild: (el) => { styles.set(el.id, el); el.remove = () => styles.delete(el.id); } },
      createElement: (tag) => ({ tagName: tag.toUpperCase(), id: '', textContent: '' }),
      getElementById: (id) => styles.get(id) || null,
      querySelectorAll: (s) => (s.includes('.ag-cs-crab') ? [crab] : []),
      addEventListener: addL(syDocLs),
      removeEventListener: remL(syDocLs),
    };
    const syWin = {
      getComputedStyle: () => ({ display: 'flex', visibility: 'visible', pointerEvents: 'auto', opacity: '1' }),
      addEventListener: addL(syWinLs),
      removeEventListener: remL(syWinLs),
    };
    const syInst = sbYield.mountMascotScrollYield({ win: syWin, doc: syDoc });
    try {
      assert.ok(styles.has('ag-prism-sb-yield-css'), 'Must inject yield CSS');
      emitL(syDocLs, 'pointermove', { clientX: 185, clientY: 455 });
      assert.equal(crab.getAttribute('data-ag-mascot-sb-yield'), '1', 'Pointer over scroll-to-bottom must yield mascot');
      emitL(syDocLs, 'pointermove', { clientX: 10, clientY: 10 });
      assert.equal(crab.getAttribute('data-ag-mascot-sb-yield'), null, 'Pointer away must clear yield');
    } finally {
      syInst.destroy();
    }
    assert.equal(styles.has('ag-prism-sb-yield-css'), false, 'destroy() must remove yield CSS');
    assert.equal([...syDocLs.values()].reduce((a, s) => a + s.size, 0), 0, 'destroy() must clear all doc listeners');
    assert.equal([...syWinLs.values()].reduce((a, s) => a + s.size, 0), 0, 'destroy() must clear all win listeners');
  });
});

