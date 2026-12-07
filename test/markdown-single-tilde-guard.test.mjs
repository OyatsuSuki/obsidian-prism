import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { collectNativePluginEntries } from '../scripts/build-common.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const GUARD_PATH = path.join(ROOT, 'src', 'runtime', 'markdown-single-tilde-guard.js');

function makeMiniEl(tag, text = '') {
  const attrs = new Map();
  const children = [];
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    parentElement: null,
    children,
    _text: text,
    get textContent() {
      if (!children.length) return this._text;
      return children.map((c) => c.textContent || '').join('');
    },
    set textContent(v) {
      this._text = String(v ?? '');
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    appendChild(child) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    remove() {
      if (!el.parentElement) return;
      const arr = el.parentElement.children;
      const idx = arr.indexOf(el);
      if (idx >= 0) arr.splice(idx, 1);
      el.parentElement = null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (sel === 'del' && c.tagName === 'DEL') out.push(c);
          else if (sel === 'del[data-ag-st]' && c.tagName === 'DEL' && c.hasAttribute('data-ag-st')) out.push(c);
          else if (sel === '[data-ag-st]' && c.hasAttribute('data-ag-st')) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

function makeMiniDoc() {
  const html = makeMiniEl('html');
  const head = makeMiniEl('head');
  const body = makeMiniEl('body');
  html.appendChild(head);
  html.appendChild(body);
  return {
    documentElement: html,
    head,
    body,
    createElement(tag) {
      return makeMiniEl(tag);
    },
    getElementById(id) {
      const stack = [html];
      while (stack.length) {
        const cur = stack.shift();
        if (cur.id === id) return cur;
        stack.push(...cur.children);
      }
      return null;
    },
    querySelector(sel) {
      return html.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      return html.querySelectorAll(sel);
    },
  };
}

function attachMarkdownFiber(blockEl, delEls, rawMd, hastNode) {
  const caFiber = {
    type: function Ca() {},
    stateNode: null,
    memoizedProps: { children: rawMd, remarkPlugins: [() => {}] },
    return: null,
  };
  const wrapperFiber = {
    type: function P() {},
    stateNode: null,
    memoizedProps: { node: hastNode },
    return: caFiber,
  };
  const blockHostFiber = {
    type: blockEl.tagName.toLowerCase(),
    stateNode: blockEl,
    memoizedProps: {},
    return: wrapperFiber,
  };
  const staggerFiber = {
    type: function ALb() {},
    stateNode: null,
    memoizedProps: { animate: false },
    return: blockHostFiber,
  };
  for (const { delEl, parentEl } of delEls) {
    let parentFiber = staggerFiber;
    if (parentEl && parentEl !== blockEl) {
      parentFiber = {
        type: parentEl.tagName.toLowerCase(),
        stateNode: parentEl,
        memoizedProps: {},
        return: staggerFiber,
      };
    }
    delEl.__reactFiber$test = {
      type: 'del',
      stateNode: delEl,
      memoizedProps: {},
      return: parentFiber,
    };
  }
}

test('Layer 1 pre-boot trap wraps remark-gfm on fresh Antigravity host load and forces singleTilde:false', () => {
  assert.ok(fs.existsSync(GUARD_PATH), 'src/runtime/markdown-single-tilde-guard.js must exist');
  assert.ok(
    cdp.RUNTIME_PARTS.includes('src/runtime/markdown-single-tilde-guard.js'),
    'RUNTIME_PARTS must include src/runtime/markdown-single-tilde-guard.js'
  );
  assert.ok(
    cdp.SYNC_ROOT_FILES.includes('src/runtime/markdown-single-tilde-guard.js'),
    'SYNC_ROOT_FILES must include src/runtime/markdown-single-tilde-guard.js'
  );
  const pluginEntries = collectNativePluginEntries(null);
  assert.ok(
    pluginEntries.some((e) => e.name === 'native-plugin/src/runtime/markdown-single-tilde-guard.js'),
    'collectNativePluginEntries must package native-plugin/src/runtime/markdown-single-tilde-guard.js'
  );

  const expr = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN' });
  const listeners = new Map();
  const doc = {
    readyState: 'loading',
    documentElement: null,
    head: null,
    body: null,
    title: 'Antigravity',
    addEventListener(ev, fn) {
      listeners.set(ev, fn);
    },
    removeEventListener(ev) {
      listeners.delete(ev);
    },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const win = {
    location: { href: 'https://127.0.0.1:36913/c/test-conv' },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  win.window = win;
  win.top = win;
  const ctx = vm.createContext({
    window: win,
    document: doc,
    console,
    setTimeout,
    clearTimeout,
  });
  ctx.globalThis = ctx;

  // Simulate Page.addScriptToEvaluateOnNewDocument executing BEFORE main.js
  vm.runInContext(expr, ctx);

  // Simulate Antigravity main.js assigning esbuild module with non-configurable getter default
  const seenCalls = [];
  function origRemarkGfm(opts) {
    seenCalls.push({ self: this, opts });
    return 'ok';
  }
  const esbuildMod = { __esModule: true };
  Object.defineProperty(esbuildMod, 'default', {
    get: () => origRemarkGfm,
    enumerable: true,
    configurable: false,
  });

  ctx['remark-gfm'] = esbuildMod;
  const QRb = ctx['remark-gfm'];
  assert.equal(ctx.__agStGfm, 2, 'pre-boot patch flag must be set to 2 when remark-gfm is assigned after hook');

  const fakeProcessor = { tag: 'proc' };
  QRb.default.call(fakeProcessor);
  QRb.default.call(fakeProcessor, {});
  QRb.default.call(fakeProcessor, { tablePipeAlign: false });
  QRb.default.call(fakeProcessor, { singleTilde: true });

  assert.equal(seenCalls.length, 4);
  assert.equal(seenCalls[0].self, fakeProcessor);
  assert.deepEqual({ ...seenCalls[0].opts }, { singleTilde: false });
  assert.deepEqual({ ...seenCalls[1].opts }, { singleTilde: false });
  assert.deepEqual({ ...seenCalls[2].opts }, { tablePipeAlign: false, singleTilde: false });
  assert.deepEqual({ ...seenCalls[3].opts }, { singleTilde: true });
});

test('Layer 1 does not mark pre-boot patched when remark-gfm already existed before injection', () => {
  const expr = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'zh-CN' });
  const doc = {
    readyState: 'loading',
    documentElement: null,
    head: null,
    body: null,
    title: 'Antigravity',
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const win = {
    location: { href: 'https://127.0.0.1:36913/c/test-conv' },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  win.window = win;
  win.top = win;
  const ctx = vm.createContext({
    window: win,
    document: doc,
    console,
    setTimeout,
    clearTimeout,
  });
  ctx.globalThis = ctx;
  ctx['remark-gfm'] = { default: function orig() {} };

  vm.runInContext(expr, ctx);
  assert.equal(ctx.__agStGfm, 1, 'already-loaded page must leave state at 1 (not 2) so Layer 2 activates');
});

test('Layer 2 distinguishes single-tilde false strikethrough from double-tilde and raw HTML <del> accurately', () => {
  const guard = require(GUARD_PATH);
  const raw1 = '多包采样（比如每节点发 20~50 个探测包）单个节点只需要 1~2 秒';
  const s1 = raw1.indexOf('~50');
  const e1 = raw1.indexOf('~2') + 1;
  assert.equal(guard.isSingleTildeSlice(raw1, { start: { offset: s1 }, end: { offset: e1 } }), true);

  const raw2 = '原价 ~~100~~ 现价 20~50 元（约 1~2 折）';
  const sReal = raw2.indexOf('~~100~~');
  const eReal = sReal + '~~100~~'.length;
  const sFake = raw2.indexOf('~50');
  const eFake = raw2.indexOf('~2') + 1;
  assert.equal(guard.isSingleTildeSlice(raw2, { start: { offset: sReal }, end: { offset: eReal } }), false);
  assert.equal(guard.isSingleTildeSlice(raw2, { start: { offset: sFake }, end: { offset: eFake } }), true);

  const rawHtml = '保留 <del>手工删除</del> 标签';
  assert.equal(
    guard.isSingleTildeSlice(rawHtml, { start: { offset: rawHtml.indexOf('<del>') }, end: { offset: rawHtml.indexOf('</del>') + 6 } }),
    false
  );

  // Mixed paragraph with both genuine ~~100~~ and broken single-tilde range
  const doc = makeMiniDoc();
  const p = makeMiniEl('p');
  const delReal = makeMiniEl('del', '100');
  const delFake = makeMiniEl('del', '50 元（约 1');
  p.appendChild(delReal);
  p.appendChild(delFake);
  doc.body.appendChild(p);

  const hastP = {
    type: 'element',
    tagName: 'p',
    children: [
      { type: 'element', tagName: 'del', position: { start: { offset: sReal }, end: { offset: eReal } }, children: [{ type: 'text', value: '100' }] },
      { type: 'element', tagName: 'del', position: { start: { offset: sFake }, end: { offset: eFake } }, children: [{ type: 'text', value: '50 元（约 1' }] },
    ],
  };
  attachMarkdownFiber(p, [{ delEl: delReal }, { delEl: delFake }], raw2, hastP);

  // Nested <strong><del>...</del></strong>
  const rawNested = '**是的，2%~10% 恰好~核心**';
  const sn = rawNested.indexOf('~10%');
  const en = rawNested.indexOf('~核心') + 1;
  const p2 = makeMiniEl('p');
  const strong = makeMiniEl('strong');
  const delNested = makeMiniEl('del', '10% 恰好');
  strong.appendChild(delNested);
  p2.appendChild(strong);
  doc.body.appendChild(p2);
  attachMarkdownFiber(
    p2,
    [{ delEl: delNested, parentEl: strong }],
    rawNested,
    {
      type: 'element',
      tagName: 'p',
      children: [
        {
          type: 'element',
          tagName: 'strong',
          children: [
            { type: 'element', tagName: 'del', position: { start: { offset: sn }, end: { offset: en } }, children: [{ type: 'text', value: '10% 恰好' }] },
          ],
        },
      ],
    }
  );

  // Mock __agDomBus to verify live mutation subscription and unsubscribe on destroy
  let subCb = null;
  let subOpts = null;
  let unsubCount = 0;
  const prevBus = globalThis.__agDomBus;
  globalThis.__agDomBus = {
    subscribe(id, cb, opts) {
      assert.equal(id, 'ag-st');
      subCb = cb;
      subOpts = opts;
      return () => {
        unsubCount += 1;
        subCb = null;
      };
    },
  };

  try {
    const res = guard.start(doc, { force: true });
    assert.equal(res.active, true);
    assert.equal(res.fixed, 2);
    assert.equal(delReal.getAttribute(guard.ATTR), null, 'genuine ~~100~~ must stay struck through');
    assert.equal(delFake.getAttribute(guard.ATTR), '1', 'single-tilde range must be unmarked');
    assert.equal(delNested.getAttribute(guard.ATTR), '1', 'nested single-tilde inside <strong> must be unmarked');
    assert.ok(doc.getElementById(guard.STYLE_ID), 'CSS style element must be mounted');
    assert.equal(typeof subCb, 'function', 'must subscribe to __agDomBus');
    assert.equal(subOpts.ignoreEditor, true, 'must ignore editor mutations');

    // Simulate dynamically streamed paragraph containing single-tilde false strikethrough
    const p3 = makeMiniEl('p');
    const delLate = makeMiniEl('del', '50 个探测包）单个节点只需要 1');
    p3.appendChild(delLate);
    doc.body.appendChild(p3);
    attachMarkdownFiber(
      p3,
      [{ delEl: delLate }],
      raw1,
      {
        type: 'element',
        tagName: 'p',
        children: [
          { type: 'element', tagName: 'del', position: { start: { offset: s1 }, end: { offset: e1 } }, children: [{ type: 'text', value: '50 个探测包）单个节点只需要 1' }] },
        ],
      }
    );
    subCb([{ type: 'childList', target: doc.body, addedNodes: [p3] }]);
    assert.equal(delLate.getAttribute(guard.ATTR), '1', 'dynamically inserted single-tilde <del> must be unmarked');

    guard.destroy(doc);
    assert.equal(unsubCount, 1, 'destroy must unsubscribe from __agDomBus');
    assert.equal(doc.getElementById(guard.STYLE_ID), null, 'destroy must remove injected style');
    assert.equal(delFake.getAttribute(guard.ATTR), null, 'destroy must clean attributes');
    assert.equal(delNested.getAttribute(guard.ATTR), null, 'destroy must clean nested attributes');
    assert.equal(delLate.getAttribute(guard.ATTR), null, 'destroy must clean late-streamed attributes');
  } finally {
    if (prevBus === undefined) delete globalThis.__agDomBus;
    else globalThis.__agDomBus = prevBus;
  }

  // When Layer 1 already patched pre-boot, Layer 2 start() must be a zero-cost no-op
  const prevFlag = globalThis.__agStGfm;
  try {
    globalThis.__agStGfm = 2;
    const noopRes = guard.start(doc);
    assert.equal(noopRes.active, false);
    assert.equal(noopRes.pre, true);
    assert.equal(doc.getElementById(guard.STYLE_ID), null);
  } finally {
    if (prevFlag === undefined) delete globalThis.__agStGfm;
    else globalThis.__agStGfm = prevFlag;
  }
});

test('Teardown expression cleans up single-tilde guard artifacts and globals', () => {
  assert.ok(
    cdp.REMOVE_EXPRESSION.includes('__agPrismStGuard'),
    'REMOVE_EXPRESSION must tear down __agPrismStGuard'
  );
  assert.ok(
    cdp.REMOVE_EXPRESSION.includes('#ag-prism-st-css'),
    'REMOVE_EXPRESSION must include #ag-prism-st-css fallback removal'
  );
  assert.ok(
    cdp.REMOVE_EXPRESSION.includes('data-ag-st'),
    'REMOVE_EXPRESSION must include data-ag-st fallback attribute cleanup'
  );

  // Execute REMOVE_EXPRESSION in an isolated VM to verify runtime teardown works cleanly
  const doc = makeMiniDoc();
  const styleEl = doc.createElement('style');
  styleEl.id = 'ag-prism-st-css';
  doc.head.appendChild(styleEl);
  const del = makeMiniEl('del', '50');
  del.setAttribute('data-ag-st', '1');
  doc.body.appendChild(del);

  let destroyCalled = 0;
  const win = {
    document: doc,
    __agPrismStGuard: {
      destroy(d) {
        destroyCalled += 1;
        d?.getElementById?.('ag-prism-st-css')?.remove?.();
        for (const el of d?.querySelectorAll?.('del[data-ag-st]') || []) el.removeAttribute('data-ag-st');
      },
    },
  };
  win.window = win;
  const sb = vm.createContext({
    window: win,
    document: doc,
    console,
  });
  sb.globalThis = sb;
  sb.__agPrismStGuard = win.__agPrismStGuard;

  vm.runInContext(cdp.REMOVE_EXPRESSION, sb);
  assert.equal(destroyCalled, 1, 'REMOVE_EXPRESSION must invoke __agPrismStGuard.destroy(document)');
  assert.equal(doc.getElementById('ag-prism-st-css'), null, 'style element must be removed on teardown');
  assert.equal(del.getAttribute('data-ag-st'), null, 'data-ag-st must be removed on teardown');
  assert.equal(Object.hasOwn(win, '__agPrismStGuard'), false, 'window.__agPrismStGuard must be deleted');
  assert.equal(Object.hasOwn(sb, '__agPrismStGuard'), false, 'globalThis.__agPrismStGuard must be deleted');
});
