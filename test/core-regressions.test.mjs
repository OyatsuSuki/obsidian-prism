import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { PrismDaemon, readSafeInlineDiff } from '../sidecars/daemon/main.mjs';
import {
  isSensitiveInlineDiffPath,
  resolveInlineDiffCandidatePath,
} from '../src/daemon/inline-diff-filter.mjs';
import {
  DEFAULT_WALLPAPER_CONFIG,
  createWallpaperService,
} from '../vendor/wallpaper/wallpaper-service.mjs';
import { collectNativePluginEntries } from '../scripts/build-common.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

globalThis.__agCodexEffortSliderDisableAutoBoot = true;

const cdp = require(path.join(ROOT, 'cdp.js'));
const { minifyCss, flattenNestedCss, splitCssIntoBuckets } = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));
const { minifySingleSource } = require(path.join(ROOT, 'src', 'compiler', 'js-string-pool.cjs'));
const { tokenizeJs } = require(path.join(ROOT, 'src', 'compiler', 'js-tokenizer.cjs'));
const { mangleSafeLocals } = require(path.join(ROOT, 'src', 'compiler', 'js-mangler.cjs'));
const { serializeTokens } = require(path.join(ROOT, 'src', 'compiler', 'js-serializer.cjs'));
const installTool = require(path.join(ROOT, 'tools', 'install-plugin.cjs'));

const uiRuntimeFactory = require(path.join(ROOT, 'src', 'frontend', 'ui-runtime.js'));
const i18nCore = require(path.join(ROOT, 'src', 'frontend', 'i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'src', 'frontend', 'i18n-locales.js'));
const rippleCore = require(path.join(ROOT, 'src', 'frontend', 'ripple-core.js'));
const homeRippleHost = require(path.join(ROOT, 'src', 'frontend', 'home-ripple-host.js'));
const dualMascotRig = require(path.join(ROOT, 'src', 'frontend', 'dual-mascot-rig.js'));
const enhancerMod = require(path.join(ROOT, 'src', 'frontend', 'host-workbench-enhancer.js'));
const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
const sliderCoexist = require(path.join(ROOT, 'vendor', 'effort-slider', 'slider-coexist.js'));
const upstreamSlider = require(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'));
const hostI18n = require(path.join(ROOT, 'vendor', 'host-i18n', 'host-i18n-runtime.js'));
const hostDict = require(path.join(ROOT, 'vendor', 'host-i18n', 'zh-CN.json'));

const SUPPORTED_4 = ['zh-CN', 'en', 'ja', 'de'];

function mkTmp(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function loadFreshCdp(cdpFilePath) {
  const dir = path.dirname(path.resolve(cdpFilePath));
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(dir)) delete require.cache[k];
  }
  return require(cdpFilePath);
}

function assertBalancedDelimiters(src, label) {
  let braces = 0, parens = 0, brackets = 0;
  for (const ch of src) {
    if (ch === '{') braces++;
    else if (ch === '}') braces--;
    else if (ch === '(') parens++;
    else if (ch === ')') parens--;
    else if (ch === '[') brackets++;
    else if (ch === ']') brackets--;
    assert.ok(braces >= 0 && parens >= 0 && brackets >= 0, `${label}: unmatched closing delimiter`);
  }
  assert.equal(braces, 0, `${label}: unbalanced {}`);
  assert.equal(parens, 0, `${label}: unbalanced ()`);
  assert.equal(brackets, 0, `${label}: unbalanced []`);
}

function extractRulesForSelector(cssText, token) {
  const matched = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < cssText.length; i++) {
    const ch = cssText[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const rule = cssText.slice(start, i + 1);
        const braceIdx = rule.indexOf('{');
        if (braceIdx > 0 && rule.slice(0, braceIdx).includes(token)) {
          matched.push({ selector: rule.slice(0, braceIdx), body: rule.slice(braceIdx + 1, -1), raw: rule });
        }
        start = i + 1;
      }
    }
  }
  return matched;
}

function createRichDom() {
  const attrsMap = new WeakMap();
  const docListeners = new Map();
  const winListeners = new Map();
  const bodyDirectAppends = [];

  function matchSingle(el, raw) {
    const s = String(raw || '').trim();
    if (!s || !el || el.nodeType !== 1) return false;
    if (s.includes(' ')) {
      const parts = s.split(/\s+/).filter(Boolean);
      if (!matchSingle(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        let found = false;
        while (cur) {
          if (matchSingle(cur, parts[i])) { found = true; cur = cur.parentElement; break; }
          cur = cur.parentElement;
        }
        if (!found) return false;
      }
      return true;
    }
    let rest = s;
    const tagMatch = /^[a-zA-Z0-9-]+/.exec(rest);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest) {
      if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !el.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || el.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([a-zA-Z0-9_-]+)(?:(\^=|=)["']?([^\]"']*)["']?)?\]/.exec(rest);
        if (!m) return false;
        const [, ak, op, av] = m;
        const cur = el.getAttribute(ak);
        if (!op) { if (!el.hasAttribute(ak)) return false; }
        else if (op === '=') { if (cur !== av) return false; }
        else if (op === '^=') { if (!cur || !cur.startsWith(av)) return false; }
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    return String(sel || '').split(',').some((part) => matchSingle(el, part));
  }

  class FakeNode {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.tagName = tagName ? tagName.toUpperCase() : '';
      this.childNodes = [];
      this.parentNode = null;
      this.ownerDocument = null;
      this._listeners = new Map();
      this._qsCalls = 0;
      this.dataset = {};
      this.hidden = false;
      this.disabled = false;
      this.isContentEditable = false;
      this.style = {
        cssText: '',
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, String(v)); this[k] = String(v); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
        removeProperty(k) { this._props.delete(k); delete this[k]; },
      };
      this.classList = {
        _set: new Set(),
        add: (...cs) => cs.forEach((c) => { if (c) this.classList._set.add(c); this._syncClass(); }),
        remove: (...cs) => cs.forEach((c) => { this.classList._set.delete(c); this._syncClass(); }),
        toggle: (c, f) => {
          const on = f === undefined ? !this.classList._set.has(c) : Boolean(f);
          if (on) this.classList._set.add(c); else this.classList._set.delete(c);
          this._syncClass();
          return on;
        },
        contains: (c) => this.classList._set.has(c),
      };
      attrsMap.set(this, new Map());
    }
    _syncClass() { attrsMap.get(this).set('class', [...this.classList._set].join(' ')); }
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
    get children() { return this.childNodes.filter((c) => c.nodeType === 1); }
    get firstChild() { return this.childNodes[0] || null; }
    get firstElementChild() { return this.children[0] || null; }
    get lastElementChild() { const ch = this.children; return ch[ch.length - 1] || null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
    }
    get nextElementSibling() {
      let cur = this.nextSibling;
      while (cur && cur.nodeType !== 1) cur = cur.nextSibling;
      return cur || null;
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get className() { return this.getAttribute('class') || ''; }
    set className(v) {
      this.classList._set.clear();
      for (const c of String(v || '').split(/\s+/).filter(Boolean)) this.classList._set.add(c);
      this._syncClass();
    }
    get id() { return this.getAttribute('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue || '';
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      if (this.nodeType === 3) { this.nodeValue = String(v ?? ''); return; }
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      const s = String(v ?? '');
      if (s) this.appendChild(doc.createTextNode(s));
    }
    setAttribute(k, v) {
      const val = String(v);
      attrsMap.get(this).set(k, val);
      if (k === 'disabled') this.disabled = true;
      if (k === 'class') {
        this.classList._set.clear();
        for (const c of val.split(/\s+/).filter(Boolean)) this.classList._set.add(c);
      }
    }
    getAttribute(k) { const m = attrsMap.get(this); return m.has(k) ? m.get(k) : null; }
    hasAttribute(k) { return attrsMap.get(this).has(k); }
    removeAttribute(k) {
      attrsMap.get(this).delete(k);
      if (k === 'disabled') this.disabled = false;
    }
    append(...nodes) {
      for (const n of nodes) this.appendChild(typeof n === 'string' ? doc.createTextNode(n) : n);
      return this;
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      child.ownerDocument = doc;
      this.childNodes.push(child);
      if (this === doc.body) bodyDirectAppends.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(ref);
      child.parentNode = this;
      child.ownerDocument = doc;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      if (this === doc.body) bodyDirectAppends.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) { this.childNodes.splice(idx, 1); child.parentNode = null; }
      return child;
    }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    contains(other) {
      let cur = other;
      while (cur) { if (cur === this) return true; cur = cur.parentNode; }
      return false;
    }
    addEventListener(type, fn, capture = false) {
      const cap = typeof capture === 'object' ? Boolean(capture?.capture) : Boolean(capture);
      const key = `${type}:${cap ? 1 : 0}`;
      if (!this._listeners.has(key)) this._listeners.set(key, []);
      this._listeners.get(key).push(fn);
    }
    removeEventListener(type, fn, capture = false) {
      const cap = typeof capture === 'object' ? Boolean(capture?.capture) : Boolean(capture);
      const key = `${type}:${cap ? 1 : 0}`;
      const arr = this._listeners.get(key);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    }
    dispatchEvent(ev) {
      ev.target = ev.target || this;
      ev.preventDefault = ev.preventDefault || (() => { ev.defaultPrevented = true; });
      ev.stopPropagation = ev.stopPropagation || (() => {});
      const pathNodes = [];
      let cur = this;
      while (cur) { pathNodes.push(cur); cur = cur.parentNode; }
      pathNodes.push(doc);
      for (let i = pathNodes.length - 1; i >= 0; i--) {
        const arr = (pathNodes[i]._listeners.get(`${ev.type}:1`) || []).slice();
        for (const fn of arr) fn.call(pathNodes[i], ev);
      }
      for (let i = 0; i < pathNodes.length; i++) {
        const arr = (pathNodes[i]._listeners.get(`${ev.type}:0`) || []).slice();
        for (const fn of arr) fn.call(pathNodes[i], ev);
      }
      return !ev.defaultPrevented;
    }
    matches(sel) { return matchesSelector(this, sel); }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (matchesSelector(c, sel)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      this._qsCalls += 1;
      return this.querySelectorAll(sel)[0] || null;
    }
    getElementsByTagName(tag) {
      const want = String(tag || '').toUpperCase();
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (want === '*' || c.tagName === want) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
      return out;
    }
    getBoundingClientRect() { return { left: 0, top: 0, width: 240, height: 28, right: 240, bottom: 28 }; }
    getContext() {
      return {
        clearRect() {}, fillRect() {}, save() {}, restore() {},
        createLinearGradient() { return { addColorStop() {} }; },
      };
    }
  }

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    hidden: false,
    title: 'Antigravity',
    _listeners: docListeners,
    hasFocus: () => true,
    createElement(tag, opts = {}) {
      const n = new FakeNode(1, tag);
      n.ownerDocument = doc;
      if (opts.id) n.id = opts.id;
      if (opts.className) n.className = opts.className;
      if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) n.setAttribute(k, v);
      if (opts.text !== undefined) n.textContent = opts.text;
      return n;
    },
    createElementNS(_ns, tag) { return doc.createElement(tag); },
    createTextNode(txt) {
      const n = new FakeNode(3);
      n.nodeValue = String(txt ?? '');
      n.ownerDocument = doc;
      return n;
    },
    getElementById(id) { return doc.documentElement.querySelector(`#${id}`); },
    querySelector(sel) { return doc.documentElement.querySelector(sel); },
    querySelectorAll(sel) { return doc.documentElement.querySelectorAll(sel); },
    addEventListener(type, fn, capture = false) {
      const cap = typeof capture === 'object' ? Boolean(capture?.capture) : Boolean(capture);
      const key = `${type}:${cap ? 1 : 0}`;
      if (!docListeners.has(key)) docListeners.set(key, []);
      docListeners.get(key).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const cap = typeof capture === 'object' ? Boolean(capture?.capture) : Boolean(capture);
      const key = `${type}:${cap ? 1 : 0}`;
      const arr = docListeners.get(key);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
  };
  doc.documentElement = doc.createElement('html');
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  bodyDirectAppends.length = 0;

  const store = new Map();
  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    navigator: { language: 'en' },
    location: { origin: 'https://127.0.0.1:7020', href: 'vscode-file://vscode-app/index.html', pathname: '/' },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    addEventListener(type, fn, capture = false) {
      const cap = typeof capture === 'object' ? Boolean(capture?.capture) : Boolean(capture);
      const key = `${type}:${cap ? 1 : 0}`;
      if (!winListeners.has(key)) winListeners.set(key, []);
      winListeners.get(key).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const cap = typeof capture === 'object' ? Boolean(capture?.capture) : Boolean(capture);
      const key = `${type}:${cap ? 1 : 0}`;
      const arr = winListeners.get(key);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    AntigravityCodexEffortSlider: upstreamSlider,
  };
  doc.defaultView = win;
  return { doc, win, html: doc.documentElement, head: doc.head, body: doc.body, bodyDirectAppends };
}

function make2DMockCanvas(width, height) {
  let lastImage = null;
  const ctx2d = {
    setTransform() {},
    clearRect() {},
    fillText() {},
    getImageData(_x, _y, w, h) {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let i = 3; i < buf.length; i += 4) buf[i] = 255;
      return { width: w, height: h, data: buf };
    },
    createImageData(w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    },
    putImageData(img) { lastImage = img; },
  };
  return {
    width,
    height,
    get lastImage() { return lastImage; },
    ownerDocument: {
      hidden: false,
      createElement: () => make2DMockCanvas(1, 1),
    },
    getContext: (type) => (type === '2d' ? ctx2d : null),
  };
}

// ============================================================================
// 1. CSS 300Hz Redlines, Select Dark Contrast, Split-View & 12-Channel Budgets
// ============================================================================
test('CSS 300Hz redlines: frosted-glass overlays, 0 steps(), decoupled blur-p, bleed guards, split-view & 12-channel budgets across 4 locales', () => {
  const cssPath = path.join(ROOT, 'src', 'frontend', 'style.css');
  const rawBuf = fs.readFileSync(cssPath);
  const rawCss = rawBuf.toString('utf8');
  const cssLines = rawCss.split('\n');
  const flatCss = minifyCss(flattenNestedCss(minifyCss(rawCss)));

  // Hygiene invariants
  assert.equal(rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf, false, 'style.css must have 0 UTF-8 BOM');
  assert.equal(/\r\n/.test(rawCss), false, 'style.css must use LF only (0 CRLF)');
  assert.equal(/:has\(/.test(rawCss), false, 'style.css must have 0 :has() selectors');
  assert.equal(rawBuf.some((b) => b > 0x7f), false, 'style.css must be 100% pure ASCII');
  assert.equal(/(?:^|[\s,{])&/.test(flatCss), false, 'flattened CSS must contain 0 residual & selectors');
  assert.equal(/:is\([^)]*::(?:before|after)/.test(rawCss), false, 'style.css must never put ::before or ::after inside :is(...)');

  let balance = 0;
  for (let i = 0; i < rawCss.length; i++) {
    if (rawCss[i] === '{') balance++;
    else if (rawCss[i] === '}') balance--;
    assert.ok(balance >= 0, `unmatched closing brace at offset ${i}`);
  }
  assert.equal(balance, 0, 'style.css braces must be strictly balanced');

  // Smooth GPU animations (0 steps()) & decoupled win-blur pause
  assert.equal(cssLines.filter((l) => /steps\(/i.test(l)).length, 0, 'style.css must have strictly 0 steps() usages');
  assert.equal(rawCss.includes('data-ag-cs-win-blur'), false, 'style.css must not match data-ag-cs-win-blur directly');
  const winBlurLine = cssLines.find((l) => l.includes('[data-ag-cs-blur-p="1"]') && l.includes('animation-play-state:paused'));
  assert.ok(winBlurLine, 'style.css must bind performance/eco animation pause to data-ag-cs-blur-p="1"');

  // Frosted-glass overlays & zero transient scroll/stream blur stripping
  for (const token of [
    '[data-ag-cs-overview-shell="1"]',
    '.animate-overview-panel',
    '.aux-drawer-popup',
    '.agy-toast',
    '[data-testid="slash-command-menu"]',
    '.quick-input-widget',
  ]) {
    const rules = extractRulesForSelector(flatCss, token);
    assert.ok(rules.some((r) => /backdrop-filter\s*:\s*blur\(16px\)/i.test(r.body)), `core overlay ${token} must keep backdrop-filter:blur(16px)`);
  }
  const blurDegradeLine = cssLines.find(
    (l) => l.includes(':is([data-ag-cs-perf-mode="performance"],[data-ag-cs-motion="off"])') && l.includes('backdrop-filter:none!important')
  );
  assert.ok(blurDegradeLine, 'style.css must degrade backdrop-filter only in performance or motion="off"');
  for (const line of cssLines.filter((l) => /backdrop-filter\s*:\s*none/i.test(l))) {
    assert.equal(line.includes('data-ag-perf-busy'), false);
    assert.equal(line.includes('data-ag-cs-stream-active'), false);
    assert.equal(line.includes('data-ag-scrolling'), false);
    assert.equal(line.includes('data-ag-cs-win-blur'), false);
  }

  // Sticky-safe content-visibility guards
  assert.equal(rawCss.includes('contain-intrinsic-block-size'), false, 'must not use sticky-breaking contain-intrinsic-block-size');
  const cvLines = cssLines.filter((l) => l.includes('content-visibility:auto'));
  assert.ok(cvLines.length >= 2);
  for (const line of cvLines) {
    assert.ok(line.includes(':not([data-ag-cs-bleed="1"])'), `every content-visibility:auto line must exclude bleed: ${line.slice(0, 120)}`);
  }
  assert.equal(cssLines.filter((l) => l.includes('conversation-row-sidebar') && l.includes('content-visibility')).length, 0);

  // Split-view tiling-splitter & fullscreen aux-pane-split guard
  assert.ok(rawCss.includes('[data-testid="tiling-splitter"]'), 'style.css must style tiling-splitter');
  assert.ok(rawCss.includes('[data-testid="aux-pane-split"][data-ag-cs-aux-dual="1"]') && rawCss.includes(':not([data-split-overlaid="true"])'));

  // Tight size & 12-channel budgets across all 5 language modes (auto + 4 locales)
  assert.ok(rawBuf.length <= 208800, `style.css raw size ${rawBuf.length} B exceeds 208,800 B`);
  assert.ok(cssLines.length <= 860, `style.css line count ${cssLines.length} exceeds 860`);
  const buckets = splitCssIntoBuckets(flatCss);
  const darkChatActive = Buffer.byteLength(buckets.core + buckets.viewSidebar + buckets.motionFull, 'utf8');
  assert.ok(darkChatActive <= 183800, `darkChatActive ${darkChatActive} B exceeds 183,800 B`);

  for (const lang of ['auto', ...SUPPORTED_4]) {
    const ch1Bytes = Buffer.byteLength(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: lang }, { noDiskCache: true }), 'utf8');
    assert.ok(ch1Bytes < 390000, `Ch1[${lang}] ${ch1Bytes} B exceeds 390,000 B`);
  }

  const report = cdp.getChannelBudgetReport(
    { ...cdp.DEFAULT_CONFIG, omniModule: 'on', hostLocalization: 'on', thoughtTranslate: 'ai' },
    { noDiskCache: true }
  );
  assert.equal(report.channels.length, 12, 'Channel registry must expose exactly 12 channels');
  assert.equal(report.ok, true, `Over-budget channels: ${report.overBudgetChannels.join(', ')}`);
});

// ============================================================================
// 2. Select Dark Contrast & Host Color-Scheme (Issue #15)
// ============================================================================
test('Issue #15 select dark contrast: host color-scheme, opaque select/option rules & home-studio-panel fallback survive minification', () => {
  const rawCss = fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'style.css'), 'utf8');
  const minCss = cdp.minifyCss(cdp.readCss());
  assert.ok(minCss.includes('&[data-ag-cs-palette="host"]{color-scheme:dark;'), 'Minified CSS must keep host dark color-scheme');
  assert.match(minCss, /\[data-ag-cs-theme="light"\][^{]*\{[^}]*color-scheme:light[;}]/, 'Minified CSS must keep host light color-scheme');
  assert.ok(
    minCss.includes(':is(.ag-cs-home-ws-select,.ag-cs-thought-select){color-scheme:inherit;& :is(option,optgroup){background-color:color-mix(in srgb,var(--background,#141418) 68%,var(--card,#141418));color:var(--foreground,#F2F2F5)}}'),
    'Minified CSS must preserve shared select color-scheme:inherit and opaque option/optgroup contrast'
  );
  assert.equal(
    /\.ag-cs-home-ws-select[\s\S]{0,200}transparent/.test(rawCss),
    false,
    'select option background must remain opaque'
  );

  const studioSrc = fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'home-studio-panel.js'), 'utf8');
  assert.ok(studioSrc.includes('.ag-cs-home-ws-select{') && studioSrc.includes('color-scheme:inherit'));
  assert.ok(studioSrc.includes('.ag-cs-home-ws-select option{background:var(--card,#141418);color:var(--foreground,#F2F2F5);}'));
  const minStudio = cdp.minifyJs(studioSrc);
  assert.ok(minStudio.includes('.ag-cs-home-ws-select option{background:var(--card,#141418);color:var(--foreground,#F2F2F5);}'));
});

// ============================================================================
// 3. Overlay Portal & dom-bus Guards (preserved from context-menu-portal Test 2)
// ============================================================================
test('ui-runtime overlay portal isolation, streaming prose querySelector pruning, destroy cleanup, and dom-bus scheduler/alias contract', async () => {
  // Part A: ui-runtime portal isolation & streaming prose probe pruning
  const env = createRichDom();
  env.html.setAttribute('data-ag-cs-lang', 'zh-CN');
  env.html.setAttribute('data-ag-cs-motion', 'ultra');
  const convView = env.doc.createElement('div', { attrs: { 'data-testid': 'conversation-view' } });
  env.body.appendChild(convView);
  const dlg = env.doc.createElement('div', { attrs: { role: 'dialog' } });
  env.body.appendChild(dlg);
  env.bodyDirectAppends.length = 0;

  let rootMoCb = null;
  let capturedGlide = null;
  const sb = {
    document: env.doc,
    location: env.win.location,
    navigator: { language: 'zh-CN' },
    devicePixelRatio: 1,
    performance: { now: () => 1000 },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe(target) { if (target === env.html || target === env.body) rootMoCb = this.cb; }
      disconnect() {}
    },
    ResizeObserver: class { observe() {} disconnect() {} },
    addEventListener: env.win.addEventListener,
    removeEventListener: env.win.removeEventListener,
    __agPrismI18nCore: i18nCore,
    __agPrismI18nLocales: i18nLocales,
    __agCsLocales: i18nLocales,
    __agMotionEngine: { glideIndicator() {} },
    __agPrismSettingsPanel: {
      mountOrSyncSettingsSection(ctx) { capturedGlide = ctx.runSettingsGroupGlide; },
    },
    Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, Promise, RegExp, JSON, Proxy, Error,
  };
  sb.window = sb;
  sb.globalThis = sb;

  vm.runInNewContext(
    `(${uiRuntimeFactory.toString()})(${JSON.stringify({ ...cdp.DEFAULT_CONFIG, mascot: 'off', smoothCaret: false })}, { version: '2.38.0', codeHash: 'portal-dom-test' });`,
    sb
  );
  assert.ok(rootMoCb, 'ui-runtime root MutationObserver must be active');
  assert.equal(typeof capturedGlide, 'function', 'ui-runtime must pass runSettingsGroupGlide to settings panel');

  const grp = env.doc.createElement('div');
  const b1 = env.doc.createElement('button');
  const b2 = env.doc.createElement('button');
  capturedGlide(grp, b1, b2, { left: 10, top: 10, width: 60, height: 24 }, { left: 80, top: 10, width: 60, height: 24 });
  const portal = env.doc.getElementById('ag-prism-overlay-portal');
  const pill = env.doc.querySelector('.ag-cs-pill-glide');
  assert.ok(portal && pill, 'runSettingsGroupGlide must create #ag-prism-overlay-portal and .ag-cs-pill-glide');
  assert.equal(pill.parentElement, portal, '.ag-cs-pill-glide must mount inside #ag-prism-overlay-portal');
  assert.equal(env.bodyDirectAppends.length, 1, 'only #ag-prism-overlay-portal is appended directly to <body>');

  const proseBlock = env.doc.createElement('p');
  proseBlock.appendChild(env.doc.createElement('span', { text: 'Streaming markdown token chunk' }));
  convView.appendChild(proseBlock);
  proseBlock._qsCalls = 0;
  rootMoCb([{ type: 'childList', target: convView, addedNodes: [proseBlock], removedNodes: [] }]);
  assert.ok(
    proseBlock._qsCalls <= 2,
    `Non-leaf prose block in conversation stream should use single merged probe (<=2 querySelector calls), got ${proseBlock._qsCalls}`
  );

  sb.__agPrism.destroy();
  assert.equal(env.doc.getElementById('ag-prism-overlay-portal'), null, 'ui-runtime.destroy() must clean up #ag-prism-overlay-portal');

  const css = fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'style.css'), 'utf8');
  assert.ok(css.includes('#ag-prism-overlay-portal{position:fixed;inset:0;pointer-events:none;z-index:9990;contain:layout style}'));
  assert.equal(/data-ag-scrolling="1"[^}]*backdrop-filter\s*:\s*none/.test(css), false);
  assert.equal(/data-ag-cs-resizing="1"[^}]*backdrop-filter\s*:\s*none/.test(css), false);

  // Part B: dom-bus global alias & Chrome 152 scheduler.postTask + TaskController
  assert.equal(globalThis.__agDomBus, globalThis.__agPrismDomBus);
  assert.equal(domBusMod.destroy, domBusMod.dispose);

  const busEnv = createRichDom();
  const posted = [];
  const controllers = [];
  busEnv.win.MutationObserver = class { observe() {} disconnect() {} };
  busEnv.win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  busEnv.win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  busEnv.win.AbortController = AbortController;
  busEnv.win.MessageChannel = MessageChannel;
  busEnv.win.TaskController = class {
    constructor(opts = {}) {
      this.priority = opts.priority || 'user-visible';
      this.aborted = false;
      this.signal = { aborted: false, priority: this.priority };
      this.priorityHistory = [this.priority];
      controllers.push(this);
    }
    setPriority(p) { this.priority = p; this.signal.priority = p; this.priorityHistory.push(p); }
    abort() { this.aborted = true; this.signal.aborted = true; }
  };
  busEnv.win.scheduler = {
    postTask(cb, opts = {}) {
      return new Promise((resolve, reject) => { posted.push({ cb, opts, resolve, reject }); });
    },
    yield: () => Promise.resolve(),
  };

  const nativeBus = domBusMod.createInstance(busEnv.doc, busEnv.win);
  const p1 = nativeBus.scheduleTask('conv:scan', () => 1, { priority: 'background', delay: 40 });
  const p2 = nativeBus.scheduleTask('conv:scan', () => 2, { priority: 'background' });
  assert.equal(controllers[0].aborted, true, 'Duplicate key must abort previous TaskController');
  posted[0].reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  assert.equal(await p1, undefined);
  assert.equal(nativeBus.reprioritizeTask('conv:scan', 'user-visible'), true);
  assert.deepEqual(controllers[1].priorityHistory, ['background', 'user-visible']);
  const pKeep = nativeBus.scheduleTask('ui:keep', () => 'ok', { priority: 'user-visible' });
  assert.equal(nativeBus.cancelGroup('conv:'), 1);
  assert.equal(controllers[1].aborted, true);
  assert.equal(controllers[2].aborted, false);
  posted[1].reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  posted[2].resolve(posted[2].cb());
  assert.equal(await p2, undefined);
  assert.equal(await pKeep, 'ok');
  nativeBus.destroy(busEnv.doc, busEnv.win);
  assert.equal(nativeBus.getDebugState().pendingTasks, 0);
});

// ============================================================================
// 4. GPU Shaders, WebGL2 Redlines, Canvas Slimming & VRAM Reclaim
// ============================================================================
test('GPU shaders, repo-wide WebGL2 preserveDrawingBuffer:false redline, mascot canvas slimming & 0x0 hidden VRAM reclaim', () => {
  // 1) Repo-wide WebGL2 redline
  for (const rel of [
    'src/frontend/ripple-core.js',
    'src/runtime/ripple-worker.js',
    'src/frontend/crystal-prism-core.js',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/preserveDrawingBuffer\s*:\s*true/.test(src), false, `${rel} must NEVER use preserveDrawingBuffer: true`);
    assert.ok(/preserveDrawingBuffer\s*:\s*false/.test(src), `${rel} must explicitly specify preserveDrawingBuffer: false`);
  }
  const scanDir = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'test') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) scanDir(full);
      else if (/\.(?:js|mjs|cjs)$/.test(ent.name)) {
        const s = fs.readFileSync(full, 'utf8');
        assert.equal(/preserveDrawingBuffer\s*:\s*true/.test(s), false, `${path.relative(ROOT, full)} must NEVER use preserveDrawingBuffer: true`);
      }
    }
  };
  scanDir(ROOT);

  // 2) Core GLSL shader syntax balance & ALU/early-out guards
  const hFrag = rippleCore.HORIZON_FRAGMENT_SHADER;
  assert.ok(hFrag.startsWith('#version 300 es'));
  assertBalancedDelimiters(hFrag, 'HORIZON_FRAGMENT_SHADER');
  assert.ok(hFrag.indexOf('glowUpper * topFeather < 0.0008') > 0 && hFrag.indexOf('glowUpper * topFeather < 0.0008') < hFrag.indexOf('fbm3(p * 2.0'));

  const gFrag = rippleCore.FRAGMENT_SHADER;
  assert.ok(gFrag.startsWith('#version 300 es'));
  assertBalancedDelimiters(gFrag, 'GlyphField FRAGMENT_SHADER');
  assert.ok(gFrag.includes('inversesqrt(') && gFrag.includes('fastAtan2Turns('));
  assert.equal(/\batan\s*\(/.test(gFrag), false);

  const crystalSrc = fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'crystal-prism-core.js'), 'utf8');
  const cMatch = crystalSrc.match(/const FS_SRC = `([\s\S]*?)`;/);
  assert.ok(cMatch, 'crystal-prism-core.js FS_SRC must exist');
  assertBalancedDelimiters(cMatch[1], 'crystal-prism-core FS_SRC');
  assert.equal(/ox\s*<=\s*2|oy\s*<=\s*2/.test(cMatch[1]), false);

  // 3) DeepSeek whale & cat loafShut eyes + lazy miniCrabs canvas slimming + 0 innerHTML
  const rigSrc = fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'dual-mascot-rig.js'), 'utf8');
  assert.equal(/\.innerHTML\s*=/.test(rigSrc), false);
  for (const [species, layerIndices] of [['whale', [1, 3]], ['cat', [4]]]) {
    const sleepBase = dualMascotRig.buildClipLayers(species, 'sleep', 0, {}).map((l) => JSON.stringify(l.rows));
    for (let tick = 0; tick < 32; tick++) {
      const loafRows = dualMascotRig.buildClipLayers(species, 'loaf', tick, {}).map((l) => JSON.stringify(l.rows));
      for (const idx of layerIndices) {
        assert.deepEqual(loafRows[idx], sleepBase[idx], `${species} loaf layer[${idx}] tick=${tick} must stay loafShut`);
      }
    }
  }

  let ctx2dAcquired = 0;
  const makeMiniEl = (tag) => {
    const attrs = new Map();
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '', style: {}, dataset: {}, width: 0, height: 0, children, parentNode: null,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { children.push(c); c.parentNode = el; return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentNode = null; },
      remove() { el.parentNode?.removeChild(el); },
      addEventListener() {}, removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 96, bottom: 84, width: 96, height: 84 }),
      getContext(kind) {
        if (kind !== '2d') return null;
        ctx2dAcquired++;
        return { setTransform() {}, clearRect() {}, fillRect() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, drawImage() {} };
      },
    };
    return el;
  };
  const busSubs = [];
  const rigWin = {
    devicePixelRatio: 1,
    addEventListener() {}, removeEventListener() {},
    __agDomBus: { subscribe(id, fn, opts) { busSubs.push({ id, fn, opts }); return () => busSubs.push({ unsub: id }); } },
  };
  const rigDoc = {
    hidden: false, documentElement: makeMiniEl('html'), defaultView: rigWin,
    createElement(t) { const n = makeMiniEl(t); n.ownerDocument = rigDoc; return n; },
    addEventListener() {}, removeEventListener() {},
  };
  const rigHost = rigDoc.createElement('div');
  const stage = dualMascotRig.mountDualMascotStage(rigHost, { miniPileEnabled: false, reducedMotion: true });
  const miniGroup = rigHost.children.find((n) => n.className === 'ag-v2-mini-pile');
  const habEl = rigHost.children.find((n) => n.className === 'ag-v2-habitat-prop');
  assert.equal(miniGroup.children.length, 0, '!miniPileEnabled must create 0 mini canvases');
  assert.equal(habEl.tagName, 'DIV', 'habitat prop must be a pure CSS <div>');
  assert.equal(ctx2dAcquired, 2);
  stage.setState({ miniPileEnabled: true });
  assert.equal(miniGroup.children.length, 3);
  const minis = [...miniGroup.children];
  stage.setState({ miniPileEnabled: false });
  assert.equal(miniGroup.children.length, 0);
  assert.ok(minis.every((c) => c.width === 0 && c.height === 0), 'disabling miniPile must zeroCv all 3 mini canvases');
  stage.dispose();
  assert.ok(busSubs.some((s) => s.unsub === 'dual-mascot-root'));

  // 4) home-ripple-host document.hidden VRAM 0x0 shrink & lossless restore
  const docVisListeners = new Set();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevRO = globalThis.ResizeObserver;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevPerf = globalThis.performance;
  try {
    const fakeHome = {
      tagName: 'DIV', className: 'agy-home', clientWidth: 640, clientHeight: 360, isConnected: true,
      children: [], style: {},
      get firstChild() { return this.children[0] || null; },
      setAttribute() {}, getAttribute: () => null, hasAttribute: () => false, removeAttribute() {},
      appendChild(c) { this.children.push(c); c.isConnected = true; return c; },
      insertBefore(c) { this.children.unshift(c); c.isConnected = true; return c; },
      querySelector: () => null, addEventListener() {}, removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
    };
    const fakeDoc = {
      hidden: false,
      documentElement: { getAttribute: () => null, setAttribute() {}, removeAttribute() {} },
      createElement(tag) {
        if (tag === 'canvas') {
          const cv = make2DMockCanvas(300, 150);
          cv.tagName = 'CANVAS'; cv.className = ''; cv.style = {}; cv.isConnected = true;
          cv.setAttribute = () => {}; cv.remove = () => { cv.isConnected = false; };
          cv.addEventListener = () => {}; cv.removeEventListener = () => {};
          return cv;
        }
        return {
          tagName: tag.toUpperCase(), className: '', style: {}, isConnected: true, children: [],
          setAttribute() {}, getAttribute: () => null, appendChild(c) { this.children.push(c); return c; },
          remove() { this.isConnected = false; }, addEventListener() {}, removeEventListener() {},
        };
      },
      querySelector: (s) => (s.includes('.agy-home') ? fakeHome : null),
      addEventListener: (t, fn) => { if (t === 'visibilitychange') docVisListeners.add(fn); },
      removeEventListener: (t, fn) => { if (t === 'visibilitychange') docVisListeners.delete(fn); },
    };
    const fakeWin = {
      devicePixelRatio: 1,
      addEventListener() {}, removeEventListener() {},
      setTimeout: () => 1, clearTimeout() {},
      requestAnimationFrame: () => 1, cancelAnimationFrame() {},
      performance: { now: () => 1000 },
    };
    globalThis.document = fakeDoc;
    globalThis.window = fakeWin;
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    globalThis.requestAnimationFrame = fakeWin.requestAnimationFrame;
    globalThis.cancelAnimationFrame = fakeWin.cancelAnimationFrame;
    globalThis.performance = fakeWin.performance;

    const ctl = homeRippleHost.createHomeRippleController({
      rippleCore,
      isDestroyed: () => false,
      isAllowed: () => true,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      setAttrIfChanged: (el, k, v) => el?.setAttribute?.(k, v),
    });
    ctl.sync();
    const mount = ctl.getMount();
    assert.ok(mount && mount.canvas.width > 0 && mount.canvas.height > 0);
    fakeDoc.hidden = true;
    for (const fn of docVisListeners) fn();
    assert.equal(mount.canvas.width, 0, 'hidden document must shrink ripple canvas backing store to 0');
    assert.equal(mount.canvas.height, 0);
    fakeDoc.hidden = false;
    assert.doesNotThrow(() => { for (const fn of docVisListeners) fn(); });
    assert.ok(mount.canvas.width > 0 && mount.canvas.height > 0, 'visible restore must reallocate backing store cleanly');
    ctl.unmount();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.ResizeObserver = prevRO;
    globalThis.requestAnimationFrame = prevRAF;
    globalThis.cancelAnimationFrame = prevCAF;
    globalThis.performance = prevPerf;
  }
});

// ============================================================================
// 5. Compiler V8 IC Safety, Sharded Bundle Cache & readConfig Cache
// ============================================================================
test('Compiler V8 IC (allowMemberProps=false), js-mangler LHS/RHS safety, sharded .bundle-cache/ hit + tamper invalidation & readConfig cache', async () => {
  // 1) V8 .prop IC preservation
  const sample = `
    function hotLoop(el, list) {
      for (let i = 0; i < 6; i++) {
        const a = el.querySelector('.ag-prism-long-selector-alpha-beta');
        const b = el.querySelector('.ag-prism-long-selector-alpha-beta');
        const c = el?.classList?.contains('--ag-prism-long-token-gamma');
        el.addEventListener('pointerdown', () => list.push('--ag-prism-long-token-gamma', a, b, c));
        el.addEventListener('pointerup', () => list.push('.ag-prism-long-selector-alpha-beta'));
      }
    }
  `;
  const icPacked = minifySingleSource(sample, { allowMemberProps: false });
  assert.ok(icPacked.includes('.querySelector(') && icPacked.includes('.addEventListener(') && icPacked.includes('?.classList'));
  assert.equal((icPacked.match(/\.ag-prism-long-selector-alpha-beta/g) || []).length, 1);
  assert.doesNotThrow(() => new vm.Script(icPacked));

  // 2) js-mangler LHS/RHS object shorthand & export name preservation
  const srcMangle = `
    function run() {
      const res = { freeGlobalVar, use: () => freeGlobalVar };
      const { a = { anotherFreeVar }, b } = { a: undefined, b: 2 };
      return { res, a, b };
    }
    run();
  `;
  const mangled = serializeTokens(mangleSafeLocals(tokenizeJs(srcMangle)));
  assert.ok(mangled.includes('freeGlobalVar') && mangled.includes('anotherFreeVar'));
  const out = vm.runInNewContext(mangled, { freeGlobalVar: 'G_OK', anotherFreeVar: 'D_OK' });
  assert.equal(out.res.freeGlobalVar, 'G_OK');
  assert.equal(out.a.anotherFreeVar, 'D_OK');

  // 3) Sharded .bundle-cache/ + legacy cleanup + fast-stat hit + 1-byte same-mtime tamper detection + readConfig cache
  const tmpRoot = mkTmp('prism-core-reg-cache-');
  const pluginDir = path.join(tmpRoot, 'plugin');
  const origReadFileSync = fs.readFileSync;
  try {
    const installRes = await installTool.installPlugin({
      sourceDir: ROOT,
      targetDir: pluginDir,
      startDaemon: false,
      syncShortcuts: false,
    });
    assert.equal(installRes.ok, true);

    const shardDir = path.join(pluginDir, '.bundle-cache');
    const legacyFile = path.join(pluginDir, '.bundle-cache.json');
    fs.writeFileSync(legacyFile, '{"legacy":true}\n', 'utf8');

    const dCold = new PrismDaemon({
      rootDir: pluginDir,
      bundleCachePath: shardDir,
      silent: true,
      enableAutoUpdateTimer: false,
      enableStorageGuardTimer: false,
    });
    const coldExpr = dCold.rebuildBundle();
    assert.equal(fs.existsSync(path.join(shardDir, 'ch1.json')), true);
    assert.equal(fs.existsSync(path.join(shardDir, 'ch-omni.json')), true);
    assert.equal(fs.existsSync(legacyFile), false, 'sharded cache must clean up legacy .bundle-cache.json');

    // Warm reload hits disk cache byte-identically with 0 compiles
    const cdpHit = loadFreshCdp(path.join(pluginDir, 'cdp.js'));
    const hitExpr = cdpHit.buildInjectExpression(cdpHit.DEFAULT_CONFIG, { cachePath: shardDir });
    const st = cdpHit.getBundleCacheStats();
    assert.equal(hitExpr, coldExpr);
    assert.equal(st.diskHits, 1);
    assert.equal(st.compileUnifiedRuns, 0);

    // Corrupted shard JSON gracefully fails open and self-heals
    fs.writeFileSync(path.join(shardDir, 'ch1.json'), '{broken-json', 'utf8');
    const cdpHeal = loadFreshCdp(path.join(pluginDir, 'cdp.js'));
    const healedExpr = cdpHeal.buildInjectExpression(cdpHeal.DEFAULT_CONFIG, { cachePath: shardDir });
    assert.equal(healedExpr, coldExpr);

    // readConfig mtimeMs:size cache + shallow-copy isolation + writeConfig immediate invalidation
    const cdpCfg = loadFreshCdp(path.join(pluginDir, 'cdp.js'));
    const cfgPath = path.resolve(cdpCfg.CONFIG_FILE);
    cdpCfg.writeConfig({ ...cdpCfg.DEFAULT_CONFIG, palette: 'warm' });
    let cfgReads = 0;
    fs.readFileSync = function spyRead(p, ...rest) {
      if (typeof p === 'string' && path.resolve(p) === cfgPath) cfgReads += 1;
      return origReadFileSync.call(this, p, ...rest);
    };
    const c1 = cdpCfg.readConfig();
    const c2 = cdpCfg.readConfig();
    assert.equal(cfgReads, 1, 'second readConfig with unchanged mtimeMs:size must hit cache');
    assert.notEqual(c1, c2, 'readConfig must return shallow copies to isolate callers');
    c1.palette = 'mutated';
    assert.equal(cdpCfg.readConfig().palette, 'warm');
    cdpCfg.writeConfig({ ...cdpCfg.DEFAULT_CONFIG, palette: 'obsidian' });
    assert.equal(cdpCfg.readConfig().palette, 'obsidian', 'writeConfig must invalidate readConfig cache immediately');
  } finally {
    fs.readFileSync = origReadFileSync;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 6. Conv-Ripple 4-Tier Optics & Config Normalization (Issue #63)
// ============================================================================
test('Issue #63 conv-ripple: 4-tier optics (subtle < medium < full === home) & boolean config normalization', () => {
  assert.equal(cdp.reconcileConfigAliases({ convRipple: true }).convRipple, 'medium');
  assert.equal(cdp.reconcileConfigAliases({ convRipple: false }).convRipple, 'off');
  assert.equal(cdp.reconcileConfigAliases({ convRipple: 'subtle' }).convRipple, 'subtle');

  const cols = 32, rows = 16;
  const { cellWidth, cellHeight } = rippleCore.RIPPLE;
  const W = cols * cellWidth, H = rows * cellHeight;
  const sumAlpha = (cv) => {
    const d = cv.lastImage.data;
    let sum = 0;
    for (let i = 3; i < d.length; i += 4) sum += d[i];
    return sum;
  };
  const tiers = [
    { name: 'subtle', alphaScale: 0.60, nebulaLiftScale: 0.40, auraLiftScale: 0.45 },
    { name: 'medium', alphaScale: 0.85, nebulaLiftScale: 0.75, auraLiftScale: 0.75 },
    { name: 'full', alphaScale: 1.00, nebulaLiftScale: 1.00, auraLiftScale: 1.00 },
  ];
  for (const dark of [true, false]) {
    const base = {
      dark,
      ink: dark ? [146, 148, 156] : [104, 114, 134],
      wave: dark ? [214, 218, 228] : [37, 99, 235],
      aura: null,
      ambientIntensity: 1,
    };
    const cvHome = make2DMockCanvas(W, H);
    const fHome = rippleCore.createGlyphField(cvHome, cols, rows, rippleCore.createWaveField(cols, rows, () => 0.5));
    fHome.draw(1000, base, false);
    const homeSum = sumAlpha(cvHome);
    fHome.dispose();

    const sums = {};
    for (const t of tiers) {
      const cv = make2DMockCanvas(W, H);
      const f = rippleCore.createGlyphField(cv, cols, rows, rippleCore.createWaveField(cols, rows, () => 0.5));
      f.draw(1000, { ...base, conv: true, alphaScale: t.alphaScale, nebulaLiftScale: t.nebulaLiftScale, auraLiftScale: t.auraLiftScale }, false);
      sums[t.name] = sumAlpha(cv);
      f.dispose();
    }
    assert.ok(sums.subtle > 0 && sums.subtle < sums.medium && sums.medium < sums.full);
    assert.equal(sums.full, homeSum);
  }
});

// ============================================================================
// 7. Effort Memory & Locked Model/Permissions Selectors (v2.35)
// ============================================================================
test('v2.35 effortMemory restore, locked model trigger slider lock/unlock, and host-enhancer locked permissions guard', async () => {
  const { doc, win } = createRichDom();
  const neonLow = { label: 'Gemini 4 Neon (Low)', value: 1534 };
  const neonMed = { label: 'Gemini 4 Neon (Medium)', value: 1533 };
  const neonHigh = { label: 'Gemini 4 Neon (High)', value: 1532 };
  const opusHigh = { label: 'Claude Opus 5.5 (High)', value: 1402 };
  const effortIndex = new Map([
    ['Gemini 4 Neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh]])],
    ['Claude Opus 5.5', new Map([['high', opusHigh]])],
  ]);

  const committed = [];
  const allOpts = [neonLow, neonMed, neonHigh, opusHigh];
  const fiberProps = {
    selectedModel: neonMed,
    modelOptions: allOpts,
    effortIndex,
    setModelConfigByLabelForConversation(lbl) {
      const hit = allOpts.find((o) => o.label === lbl);
      if (hit) fiberProps.selectedModel = hit;
      committed.push(lbl);
    },
  };

  const trig = doc.createElement('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  const providerFiber = { memoizedProps: { value: fiberProps }, return: null };
  trig.__reactFiber$v235 = { memoizedProps: fiberProps, return: providerFiber };
  doc.body.appendChild(trig);

  const ctl = sliderCoexist.createEffortSliderController({ window: win, document: doc });
  ctl.sync({ effortSliderModule: 'off', effortMemory: 'on' });

  // Switch away, click Neon where host defaults to High -> restores remembered Medium
  fiberProps.selectedModel = opusHigh;
  const panel = doc.createElement('div', { attrs: { 'data-testid': 'model-selector-panel' } });
  panel.__reactFiber$v235 = { memoizedProps: fiberProps, return: providerFiber };
  const neonItem = doc.createElement('div', { attrs: { role: 'menuitem' } });
  const neonGrp = doc.createElement('span', {
    attrs: { 'data-testid': 'model-selector-effort-group', 'data-model-base': 'Gemini 4 Neon' },
    text: 'Gemini 4 Neon',
  });
  const neonSib = doc.createElement('span', { text: 'High' });
  neonItem.appendChild(neonGrp);
  neonItem.appendChild(neonSib);
  panel.appendChild(neonItem);
  doc.body.appendChild(panel);
  ctl.sync({ effortSliderModule: 'off', effortMemory: 'on' });
  assert.equal(neonSib.textContent, 'Medium');

  committed.length = 0;
  neonItem.dispatchEvent({ type: 'click', target: neonGrp });
  fiberProps.selectedModel = neonHigh;
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(committed, ['Gemini 4 Neon (Medium)']);
  ctl.destroy();

  // Locked trigger blocks slider commits and unlocks on data-disabled="false"
  const lockEnv = createRichDom();
  const lockCommits = [];
  const lockProps = {
    selectedModel: neonHigh,
    modelOptions: [neonLow, neonHigh],
    effortIndex: new Map([['Gemini 4 Neon', new Map([['low', neonLow], ['high', neonHigh]])]]),
    setModelConfigByLabelForConversation(lbl) { lockCommits.push(lbl); },
  };
  const lockTrig = lockEnv.doc.createElement('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
  const lockProv = { memoizedProps: { value: lockProps }, return: null };
  lockTrig.__reactFiber$l = { memoizedProps: lockProps, return: lockProv };
  lockEnv.body.appendChild(lockTrig);
  const lockPanel = lockEnv.doc.createElement('div', { attrs: { 'data-testid': 'model-selector-panel' } });
  lockPanel.appendChild(lockEnv.doc.createElement('div'));
  lockPanel.__reactFiber$l = { memoizedProps: lockProps, return: lockProv };
  lockEnv.body.appendChild(lockPanel);

  const inst = upstreamSlider.installAntigravityObserver({
    document: lockEnv.doc,
    window: lockEnv.win,
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
  });
  try {
    const sliderRoot = lockPanel.querySelector('.ces-root');
    const track = lockPanel.querySelector('.ces-track');
    assert.ok(sliderRoot && track);
    lockTrig.setAttribute('aria-disabled', 'true');
    inst.rescan();
    assert.equal(sliderRoot.getAttribute('aria-disabled'), 'true');
    assert.equal(track.classList.contains('is-locked'), true);
    sliderRoot.dispatchEvent({ type: 'keydown', key: 'ArrowLeft' });
    assert.deepEqual(lockCommits, []);

    lockTrig.removeAttribute('aria-disabled');
    lockTrig.setAttribute('data-disabled', 'false');
    inst.rescan();
    assert.equal(sliderRoot.getAttribute('aria-disabled'), 'false');
    sliderRoot.dispatchEvent({ type: 'keydown', key: 'ArrowLeft' });
    assert.deepEqual(lockCommits, ['Gemini 4 Neon (Low)']);
  } finally {
    inst.stop();
  }

  // host-workbench-enhancer ignores clicks on locked permissions-selector-trigger
  const permEnv = createRichDom();
  let rafCalls = 0;
  const clickListeners = [];
  const permWin = {
    document: permEnv.doc,
    requestAnimationFrame() { rafCalls += 1; return 1; },
    cancelAnimationFrame() {},
    addEventListener(type, fn, cap) { if (type === 'click' && cap) clickListeners.push(fn); },
    removeEventListener() {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  const enhCtl = enhancerMod.createHostEnhancerController({ doc: permEnv.doc, win: permWin });
  try {
    const pBtn = permEnv.doc.createElement('button', {
      attrs: { 'data-testid': 'permissions-selector-trigger', 'aria-disabled': 'true' },
    });
    permEnv.body.appendChild(pBtn);
    for (const fn of clickListeners) fn({ target: pBtn });
    assert.equal(rafCalls, 0);
    pBtn.removeAttribute('aria-disabled');
    pBtn.setAttribute('data-disabled', 'false');
    for (const fn of clickListeners) fn({ target: pBtn });
    assert.equal(rafCalls, 1);
  } finally {
    enhCtl.destroy();
  }
});

// ============================================================================
// 8. Sidecar Iframe Theme Sync (v2.35.1)
// ============================================================================
test('v2.35.1 sidecar theme sync: host-workbench-enhancer pushes theme on sync({ l: true }) and deduplicates unchanged frames', () => {
  const { doc } = createRichDom();
  doc.documentElement.setAttribute('data-ag-cs-theme', 'dark');
  doc.documentElement.setAttribute('data-ag-cs-palette', 'obsidian');
  const vars = {
    '--background': '#0B0B0E',
    '--foreground': '#F2F2F5',
    '--primary': '#669DF6',
    'color-scheme': 'dark',
  };
  const win = {
    document: doc,
    location: { origin: 'https://127.0.0.1:7020' },
    getComputedStyle: () => ({ getPropertyValue: (k) => vars[k] || '' }),
    addEventListener() {},
    removeEventListener() {},
  };
  doc.defaultView = win;

  const ctl = enhancerMod.createHostEnhancerController({
    doc,
    win,
    getConfig: () => ({ palette: 'obsidian', lightPreset: 'crystal', accentTone: 'follow' }),
  });
  try {
    ctl.sync();
    assert.equal(ctl.getDebugState().postMessageCount, 0);

    const slot = doc.createElement('div', { attrs: { 'data-testid': 'sidecar-iframe-slot' } });
    const iframe = doc.createElement('iframe', {
      attrs: { 'data-testid': 'sidecar-iframe', src: 'plugin://partner-analytics--panel/' },
    });
    const posted = [];
    iframe.contentWindow = { postMessage(msg, targetOrigin) { posted.push({ msg, targetOrigin }); } };
    slot.appendChild(iframe);
    doc.body.appendChild(slot);

    ctl.sync({ l: true });
    assert.equal(posted.length, 1);
    assert.equal(posted[0].msg.type, 'theme-change');
    assert.equal(posted[0].msg.payload.themeType, 'dark');
    assert.equal(posted[0].msg.payload.cssVariables['--background'], '#0B0B0E');

    // Unchanged frame is deduped
    ctl.sync({ l: true });
    assert.equal(posted.length, 1);
  } finally {
    ctl.destroy();
  }
});

// ============================================================================
// 9. Host-i18n Monaco/Diff Skip (Issue #112) & Inline-Diff .gemini Security
// ============================================================================
test('Issue #112 host-i18n skips Monaco/Diff/Code viewers 100%, and inline-diff allows .gemini code/docs while blocking sensitive secrets', async () => {
  // 1) host-i18n (ADR-007 conservative static-shell): blocks Monaco/Diff/Overlays/Chat while translating whitelisted static shell nav
  const env = createRichDom();
  const codeWords = ['System', 'Edit', 'Delete', 'View', 'Run'];
  const protectedContainers = [
    ...['monaco-diff-editor', 'monaco-editor', 'agy-overlay', 'ag-cs-inline-diff-box', 'prose', 'markdown-body'].map(
      (className) => env.doc.createElement('div', { className })
    ),
    ...['conversation-view', 'agent-input-box', 'model-selector-panel'].map(
      (tid) => env.doc.createElement('div', { attrs: { 'data-testid': tid } })
    ),
  ];
  const protectedSpans = [];
  for (const box of protectedContainers) {
    for (const w of codeWords) {
      const sp = env.doc.createElement('span', { text: w });
      box.appendChild(sp);
      protectedSpans.push({ sp, orig: w });
    }
    env.body.appendChild(box);
  }
  const nav = env.doc.createElement('nav', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
  const navBtns = codeWords.map((w) => {
    const b = env.doc.createElement('button', { text: w });
    nav.appendChild(b);
    return { b, orig: w };
  });
  env.body.appendChild(nav);

  const inst = hostI18n.mountHostI18n({
    root: env.win,
    doc: env.doc,
    mode: 'on',
    dict: hostDict.exact,
    rafFn: (fn) => { fn(16); return 1; },
    cancelRafFn() {},
    setTimeoutFn: (fn) => { fn(); return 1; },
    clearTimeoutFn() {},
  });
  try {
    inst.scan();
    for (const { sp, orig } of protectedSpans) {
      assert.equal(hostI18n.isBlockedContainer(sp), true);
      assert.equal(sp.textContent, orig);
    }
    for (const { b, orig } of navBtns) {
      assert.equal(hostI18n.isBlockedContainer(b), false);
      assert.equal(hostI18n.isStaticShellAllowed(b), true);
      assert.equal(b.textContent, hostDict.exact[orig]);
    }
  } finally {
    inst.destroy();
  }

  // 2) inline-diff filter: allows .gemini code/doc subtrees, blocks credentials/config/db/transcript/worktree .git
  for (const p of [
    '/home/alice/.gemini/config/skills/demo/SKILL.md',
    '/home/alice/.gemini/config/rules/AGENTS.md',
    '/home/alice/.gemini/antigravity/brain/conv-1/report.md',
  ]) {
    assert.equal(isSensitiveInlineDiffPath(p), false, `Expected allowed: ${p}`);
  }
  for (const p of [
    '/home/alice/.gemini/config.json',
    '/home/alice/.gemini/oauth_creds.json',
    '/home/alice/.gemini/antigravity/conversations/a.db',
    '/home/alice/.gemini/antigravity/brain/conv-1/transcript.jsonl',
    '/home/alice/.gemini/antigravity/worktrees/proj/.git',
    '/home/alice/.gemini/config/obsidian-prism-thought.json',
  ]) {
    assert.equal(isSensitiveInlineDiffPath(p), true, `Expected blocked: ${p}`);
    if (process.platform !== 'win32') {
      const r = resolveInlineDiffCandidatePath(p);
      assert.equal(r.ok, false);
      assert.equal(r.error, 'blocked_sensitive');
    }
  }

  // Real Git repo test under .gemini/config/skills
  const tmpDir = mkTmp('prism-core-reg-diff-');
  try {
    const skillRepo = path.join(tmpDir, '.gemini', 'config', 'skills', 'demo');
    fs.mkdirSync(skillRepo, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Prism Test',
      GIT_AUTHOR_EMAIL: 'prism-test@example.invalid',
      GIT_COMMITTER_NAME: 'Prism Test',
      GIT_COMMITTER_EMAIL: 'prism-test@example.invalid',
    };
    const runGit = (args) => execFileSync('git', ['-C', skillRepo, ...args], { encoding: 'utf8', windowsHide: true, env: gitEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    runGit(['init']);
    runGit(['config', 'user.name', 'Prism Test']);
    runGit(['config', 'user.email', 'prism-test@example.invalid']);
    const skillMd = path.join(skillRepo, 'SKILL.md');
    const secretCfg = path.join(skillRepo, 'config.json');
    fs.writeFileSync(skillMd, '# Demo\nold\n', 'utf8');
    fs.writeFileSync(secretCfg, '{"secret":"x"}\n', 'utf8');
    runGit(['add', '.']);
    runGit(['commit', '-m', 'init']);
    fs.writeFileSync(skillMd, '# Demo\nnew\n', 'utf8');

    const okRes = await readSafeInlineDiff(pathToFileURL(skillMd).href);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.mode, 'git-diff');
    const blkRes = await readSafeInlineDiff(pathToFileURL(secretCfg).href);
    assert.equal(blkRes.ok, false);
    assert.equal(blkRes.error, 'blocked_sensitive');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 3) Zero innerHTML and anti-translation markers across active UI modules
  for (const rel of [
    'src/frontend/home-studio-panel.js',
    'src/frontend/host-workbench-enhancer.js',
    'vendor/thought-translator/thought-client.js',
    'vendor/thought-translator/thought-settings-ui.js',
    'vendor/inline-diff/inline-diff-client.js',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/\.innerHTML\s*=/.test(src), false, `${rel} must contain 0 innerHTML assignments`);
  }
});

// ============================================================================
// 10. Channel 1 Reflow & GPU Blur Guards
// ============================================================================
test('Channel 1 reflow guards: upstream-client skips checkVisibility/sidebar mutations, conv-aura zero-init, crystal-prism rect cache', () => {
  const upSrc = fs.readFileSync(path.join(ROOT, 'vendor/effort-slider/upstream-client.js'), 'utf8');
  let moCb = null;
  let queries = 0;
  let trigCheckVis = 0;
  const singleTrig = {
    nodeType: 1, isConnected: true, hidden: false, style: {},
    matches: () => true, closest: () => null, getAttribute: () => null, hasAttribute: () => false,
    checkVisibility() { trigCheckVis++; return true; },
  };
  const fakeDoc = {
    body: { nodeType: 1, querySelector: () => { queries++; return null; }, querySelectorAll: () => [], appendChild() {} },
    head: { appendChild() {} },
    documentElement: { getAttribute: () => null },
    getElementById: () => null,
    createElement: () => ({ id: '', textContent: '', style: {}, setAttribute() {}, appendChild() {}, classList: { add() {}, remove() {} } }),
    querySelector: () => { queries++; return null; },
    querySelectorAll: (sel) => (String(sel).includes('model-selector-trigger') ? [singleTrig] : []),
    addEventListener() {}, removeEventListener() {},
  };
  const sb = {
    window: null, document: fakeDoc, __agCodexEffortSliderDisableAutoBoot: true,
    MutationObserver: class { constructor(cb) { moCb = cb; } observe() {} disconnect() {} },
    Set, Map, WeakMap, Array, Object, Math, Number, String, Boolean, Date, Promise, RegExp, JSON,
  };
  sb.window = sb; sb.globalThis = sb;
  vm.runInNewContext(upSrc, sb);

  assert.equal(sb.AntigravityCodexEffortSlider.findAntigravityTrigger(fakeDoc), singleTrig);
  assert.equal(trigCheckVis, 0, 'Single-trigger findAntigravityTrigger must skip synchronous checkVisibility() reflow');

  const obs = sb.AntigravityCodexEffortSlider.installEffortMemoryGuard({ document: fakeDoc, window: sb, MutationObserver: sb.MutationObserver });
  const baseQ = queries;
  const hoverCard = { nodeType: 1, closest: (s) => (s.includes('data-hover-card-popup') ? {} : null) };
  const asideRow = { nodeType: 1, closest: (s) => (s.includes('aside') ? {} : null) };
  moCb([{ type: 'childList', target: hoverCard }, { type: 'childList', target: asideRow }]);
  assert.equal(queries, baseQ, 'installEffortMemoryGuard must skip hover-card and aside mutations with 0 scan() queries');
  obs.stop();

  const convAuraSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/conv-aura.js'), 'utf8');
  assert.ok(
    convAuraSrc.includes('mountBrandHorizonGlow(glowCanvas, { width: 0, height: 0 })'),
    'conv-aura.js must pass zero initial dimensions to mountBrandHorizonGlow'
  );

  const crystalCore = require(path.join(ROOT, 'src/frontend/crystal-prism-core.js'));
  let rectCalls = 0;
  const mockCv = {
    width: 240, height: 28,
    getBoundingClientRect() { rectCalls++; return { left: 100, top: 200, width: 240, height: 28 }; },
    getContext: (t) => (t === '2d' ? { save() {}, restore() {}, clearRect() {}, beginPath() {}, roundRect() {}, clip() {}, fillRect() {}, stroke() {}, moveTo() {}, lineTo() {}, arc() {}, setTransform() {}, createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }) } : null),
    addEventListener() {}, removeEventListener() {},
  };
  const bar = crystalCore.mountCrystalPrismBar(mockCv, { force2D: true, getState: () => ({ isDark: true }) });
  const baseRectCalls = rectCalls;
  for (let i = 0; i < 20; i++) bar.setPointerClient(120 + i * 2, 210);
  assert.equal(rectCalls, baseRectCalls, 'mountCrystalPrismBar.setPointerClient must reuse cached rect across rapid pointer moves');
  bar.dispose();
});

// ============================================================================
// 11. Light-Theme Overlay Contrast & Channel 1 Size Budget
// ============================================================================
test('light-theme overlays avoid specificity inversion and dark fallback leaks across palettes', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
  const lightBlockIdx = css.indexOf('html[data-ag-cs-style][data-ag-cs-theme="light"]');
  assert.ok(lightBlockIdx > 0, 'style.css must contain light-theme override block');

  const baseSection = css.slice(0, lightBlockIdx);
  const lightSection = css.slice(lightBlockIdx);

  const darkMenuSurfaceLine = baseSection.split(/\r?\n/).find((l) => l.includes('var(--ag-cs-menu-bg,rgba(14,16,22,.94))'));
  assert.ok(darkMenuSurfaceLine, 'dark menu surface rule should remain intact for dark themes');
  assert.equal(darkMenuSurfaceLine.includes('[data-testid="conversation-navigator-group-card"]'), false);

  const lightMenuOverrideLine = lightSection.split(/\r?\n/).find((l) => l.includes('var(--ag-cs-menu-bg-l,rgba(252,253,255,.95))'));
  assert.ok(lightMenuOverrideLine, 'light-theme overlay override rule must exist');
  assert.ok(
    lightMenuOverrideLine.includes('.agy-overlay[data-hover-card-popup],.agy-overlay:not([data-hover-card-popup]):not([data-testid="model-selector-panel"])')
  );
  assert.equal(lightMenuOverrideLine.includes(':is(.agy-overlay,'), false);
  assert.ok(lightMenuOverrideLine.includes('.agy-toast'));
  assert.ok(lightMenuOverrideLine.includes('.toast-root'));

  const hostLightVarsLine = baseSection.split(/\r?\n/).find((l) => l.includes('&[data-ag-cs-palette="host"]{color-scheme:dark;'));
  assert.ok(hostLightVarsLine, 'palette="host" light variable override line must exist');
  assert.match(hostLightVarsLine, /--ag-cs-panel-bg:color-mix\(in srgb,var\(--vscode-editorWidget-background,var\(--card,#(?:FFF|FFFFFF)\)\) 96%,transparent\);?/);
  assert.match(hostLightVarsLine, /--ag-cs-popover-bg:color-mix\(in srgb,var\(--vscode-editorWidget-background,var\(--card,#FCFDFF\)\) 94%,transparent\);?/);

  const outlineBridgeLine = baseSection.split(/\r?\n/).find((l) => l.includes('.ag-cs-nav-outline-popover::before{'));
  assert.ok(outlineBridgeLine && outlineBridgeLine.includes('left:-6px;top:0;bottom:0;width:8px'));

  const hostLightLine = lightSection.split(/\r?\n/).find((l) => l.includes('&[data-ag-cs-palette="host"]') && l.includes('[data-testid="permissions-menu"]'));
  assert.ok(hostLightLine && hostLightLine.includes('[data-testid="side-question-panel"]') && hostLightLine.includes('var(--ag-cs-popover-bg'));

  const nestedMenuResetLine = baseSection.split(/\r?\n/).find((l) => l.includes('& .agy-overlay [role="menu"]') && l.includes('background:transparent'));
  assert.ok(nestedMenuResetLine && nestedMenuResetLine.includes(':not(.agy-overlay)'));

  const expr = cdp.buildInjectExpression({});
  assert.ok(Buffer.byteLength(expr, 'utf8') < 685000, `Channel 1 payload must stay < 685,000 B (got ${Buffer.byteLength(expr, 'utf8')})`);
});

// ============================================================================
// 12. Overlay Scrollbar Clip Guard & Channel 15 Wiring
// ============================================================================
function createClipTestEnv() {
  const matchesSingle = (el, sel) => {
    let rest = sel.trim();
    if (!rest) return false;
    const tm = rest.match(/^[a-zA-Z0-9-]+/);
    if (tm) {
      if (el.tagName !== tm[0].toUpperCase()) return false;
      rest = rest.slice(tm[0].length);
    }
    for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) if (!el.classList.contains(m[1])) return false;
    for (const m of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
      if (!el.hasAttribute(m[1])) return false;
      if (m[2] !== undefined && el.getAttribute(m[1]) !== m[2]) return false;
    }
    return true;
  };
  const matchesSel = (el, selList) => String(selList || '').split(',').some((s) => matchesSingle(el, s));
  const walkTree = (root, out = []) => {
    for (const ch of root.children) { out.push(ch); walkTree(ch, out); }
    return out;
  };

  const winListeners = new Map();
  const rafQueue = [];
  let rafId = 1;
  let now = 1000;
  let bodyMoCb = null;
  let bodyMoDisconnected = false;
  let hitStackFn = () => [];

  const makeEl = (tag, opts) => {
    const { attrs = {}, classes = [], rect = { top: 0, left: 0, width: 0, height: 0 } } = opts || {};
    const attrMap = new Map(Object.entries(attrs));
    const clsSet = new Set(classes);
    let curRect = { ...rect };
    const el = {
      tagName: tag.toUpperCase(), nodeType: 1, isConnected: true, parentElement: null, children: [],
      style: { clipPath: '' },
      classList: { add: (c) => clsSet.add(c), remove: (c) => clsSet.delete(c), contains: (c) => clsSet.has(c) },
      getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
      hasAttribute: (k) => attrMap.has(k),
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      removeAttribute: (k) => attrMap.delete(k),
      appendChild(ch) {
        ch.parentElement = el; ch.isConnected = true; el.children.push(ch);
        if (el === doc.body && bodyMoCb && !bodyMoDisconnected) bodyMoCb([{ type: 'childList', addedNodes: [ch] }]);
        return ch;
      },
      removeChild(ch) {
        const idx = el.children.indexOf(ch);
        if (idx >= 0) el.children.splice(idx, 1);
        ch.parentElement = null; ch.isConnected = false;
        return ch;
      },
      closest(sel) { for (let cur = el; cur; cur = cur.parentElement) if (matchesSel(cur, sel)) return cur; return null; },
      contains(target) { for (let cur = target; cur; cur = cur.parentElement) if (cur === el) return true; return false; },
      getBoundingClientRect: () => ({
        top: curRect.top, left: curRect.left, width: curRect.width, height: curRect.height,
        right: curRect.left + curRect.width, bottom: curRect.top + curRect.height,
      }),
      setRect(next) { curRect = { ...curRect, ...next }; },
    };
    return el;
  };

  const doc = {
    body: null,
    querySelectorAll: (sel) => walkTree(doc.body).filter((n) => matchesSel(n, sel)),
    elementsFromPoint: (x, y) => hitStackFn(x, y),
  };
  doc.body = makeEl('body', { rect: { top: 0, left: 0, width: 1400, height: 910 } });

  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; }
    observe(target) { if (target === doc.body) { bodyMoCb = this.cb; bodyMoDisconnected = false; } }
    disconnect() { bodyMoDisconnected = true; }
  }

  const win = {
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame(cb) { const id = rafId++; rafQueue.push({ id, cb }); return id; },
    cancelAnimationFrame(id) { const i = rafQueue.findIndex((r) => r.id === id); if (i >= 0) rafQueue.splice(i, 1); },
    addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, new Set()); winListeners.get(type).add(fn); },
    removeEventListener: (type, fn) => winListeners.get(type)?.delete(fn),
    dispatch: (type, ev) => { for (const fn of [...(winListeners.get(type) || [])]) fn(ev); },
  };

  return {
    doc, win, makeEl,
    flushRaf: () => { for (const item of rafQueue.splice(0, rafQueue.length)) item.cb(); },
    setHitStack: (fn) => { hitStackFn = fn; },
    nowFn: () => now,
    notifyStyle: (el) => { if (bodyMoCb && !bodyMoDisconnected) bodyMoCb([{ type: 'attributes', target: el }]); },
    isMoDisconnected: () => bodyMoDisconnected,
    listenerCount: (type) => winListeners.get(type)?.size || 0,
  };
}

test('overlay-scrollbar-clip clips overflowing viewport bars, ignores sidebar/composer/dialog bars, and wires cleanly in Ch15', () => {
  const clipMod = require(path.join(ROOT, 'src', 'runtime', 'overlay-scrollbar-clip.js'));
  const env = createClipTestEnv();

  const vp = env.makeEl('div', { attrs: { 'data-testid': 'autoscroll-viewport' }, rect: { top: 70, left: 260, width: 1140, height: 726 } });
  const stepList = env.makeEl('div', { classes: ['overflow-y-auto', 'bleed-contain'], rect: { top: 380, left: 450, width: 730, height: 500 } });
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

  // Exempt regions: sidebar, composer, dialog
  const dialog = env.makeEl('div', { attrs: { role: 'dialog' }, rect: { top: 120, left: 400, width: 600, height: 740 } });
  const composer = env.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' }, rect: { top: 796, left: 445, width: 768, height: 98 } });
  env.doc.body.appendChild(dialog);
  env.doc.body.appendChild(composer);

  const sidebarBar = env.makeEl('div', { attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' }, classes: ['fixed'], rect: { top: 200, left: 242, width: 9, height: 650 } });
  env.doc.body.appendChild(sidebarBar);
  assert.equal(sidebarBar.style.clipPath, '');

  env.setHitStack(() => [composer]);
  const composerBar = env.makeEl('div', { attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' }, classes: ['fixed'], rect: { top: 804, left: 1198, width: 9, height: 50 } });
  env.doc.body.appendChild(composerBar);
  assert.equal(composerBar.style.clipPath, '');

  env.setHitStack(() => [dialog, vp]);
  const dialogBar = env.makeEl('div', { attrs: { 'data-testid': 'overlay-scrollbar', 'data-orientation': 'vertical' }, classes: ['fixed'], rect: { top: 160, left: 990, width: 9, height: 690 } });
  env.doc.body.appendChild(dialogBar);
  assert.equal(dialogBar.style.clipPath, '');

  guard.destroy();
  assert.equal(bar.style.clipPath, '');
  assert.equal(bar.hasAttribute('data-ag-sb-clip'), false);
  assert.equal(env.isMoDisconnected(), true);
  assert.equal(env.listenerCount('scroll'), 0);
  assert.equal(env.listenerCount('resize'), 0);

  // Ch15 registry, bundle, and teardown wiring
  const registry = require(path.join(ROOT, 'src', 'channels', 'registry.cjs'));
  const teardown = require(path.join(ROOT, 'src', 'channels', 'channel-teardowns.cjs'));
  const ch15 = registry.CHANNEL_STATIC_SPECS.find((c) => c.id === 'workbenchEnhancer');
  assert.deepEqual([...ch15.files], ['src/runtime/overlay-scrollbar-clip.js', 'src/runtime/permission-icons.js', 'src/runtime/strict-input-focus.js', 'src/frontend/host-workbench-enhancer.js']);
  const expr = cdp.buildWorkbenchEnhancerChannelExpression({ workbenchEnhancer: 'on' });
  assert.ok(expr.includes('__agPrismScrollbarClip'));
  assert.ok(expr.includes('__agPrismPermIcons'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-sb-clip'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('data-ag-perm-preset'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('__agPrismScrollbarClip'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('__agPrismPermIcons'));
  assert.ok(teardown.WORKBENCH_ENHANCER_REMOVE_EXPRESSION.includes('data-ag-sb-clip'));
  assert.ok(teardown.WORKBENCH_ENHANCER_REMOVE_EXPRESSION.includes('data-ag-perm-preset'));
});

// ============================================================================
// 13. TitleBarOverlay Sync (Cold Boot, Race, Palettes, Destroy, #129 Focus/Resize)
// ============================================================================
function createTitleBarOverlaySandbox(opts = {}) {
  const {
    bodyClass = 'theme-standalone dark dark-theme',
    customWindowControls = false,
    throwOnSet = false,
    hasPrismSheet = false,
    cssVars = null,
    initialConfig = {},
  } = opts;

  const makeEl = (tag, doc) => {
    const attrs = new Map();
    const classes = new Set();
    const inlineProps = new Map();
    const children = [];
    const el = {
      nodeType: 1, tagName: String(tag).toUpperCase(), id: '', ownerDocument: doc,
      parentElement: null, parentNode: null, children, hidden: false, sheet: null,
      get isConnected() { let p = el; while (p) { if (p === doc.documentElement) return true; p = p.parentElement; } return false; },
      get className() { return [...classes].join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      classList: {
        add(...cs) { for (const c of cs) if (c) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
        contains: (c) => classes.has(c),
        toggle(c, f) { const on = f === undefined ? !classes.has(c) : Boolean(f); if (on) classes.add(c); else classes.delete(c); return on; },
      },
      style: {
        setProperty(k, v) { inlineProps.set(String(k), String(v)); },
        getPropertyValue: (k) => inlineProps.get(String(k)) || '',
        removeProperty(k) { inlineProps.delete(String(k)); },
      },
      setAttribute(k, v) {
        const sk = String(k), sv = String(v);
        attrs.set(sk, sv);
        if (sk === 'id') el.id = sv;
        if (sk === 'class') el.className = sv;
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute: (k) => attrs.delete(k),
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      appendChild(c) { c.parentElement = c.parentNode = el; children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = c.parentNode = null; return c; },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      closest: () => null, matches: () => false, querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
    };
    return el;
  };

  const doc = {
    readyState: 'complete', hidden: false, location: { pathname: '/', href: 'app://antigravity/' },
    hasFocus: () => true, addEventListener() {}, removeEventListener() {},
  };
  const html = makeEl('html', doc);
  const head = makeEl('head', doc);
  const body = makeEl('body', doc);
  body.className = bodyClass;
  html.appendChild(head);
  html.appendChild(body);
  doc.documentElement = html;
  doc.head = head;
  doc.body = body;

  const prismStyle = makeEl('style', doc);
  prismStyle.id = cdp.STYLE_ID;
  if (hasPrismSheet) prismStyle.sheet = { cssRules: [] };
  head.appendChild(prismStyle);

  const byIdMap = new Map([[cdp.STYLE_ID, prismStyle]]);
  doc.getElementById = (id) => { const el = byIdMap.get(id); return el && el.isConnected ? el : null; };
  doc.createElement = (tag) => makeEl(tag, doc);
  doc.querySelector = (sel) => (String(sel).includes(cdp.STYLE_ID) ? byIdMap.get(cdp.STYLE_ID) || null : null);
  doc.querySelectorAll = (sel) => (String(sel).includes(cdp.STYLE_ID) && byIdMap.get(cdp.STYLE_ID)?.isConnected ? [byIdMap.get(cdp.STYLE_ID)] : []);

  const moInstances = [];
  class FakeMutationObserver {
    constructor(cb) { this.cb = cb; this.targets = []; moInstances.push(this); }
    observe(target, opts) { this.targets.push({ target, opts }); }
    disconnect() {}
    takeRecords() { return []; }
  }

  const overlayCalls = [];
  const electronNative = {
    customWindowControls,
    setTitleBarOverlay(payload) {
      if (throwOnSet) throw new Error('overlay unsupported');
      overlayCalls.push(payload);
    },
  };

  const rafQueue = [];
  let timerSeq = 1;
  const activeTimers = new Map();
  const winListeners = new Map();
  const computedVars = new Map(Object.entries(cssVars || {}));

  const sb = {
    document: doc, location: doc.location, navigator: { language: 'zh-CN', languages: ['zh-CN'] },
    electronNative, MutationObserver: FakeMutationObserver, performance: { now: () => 1000 },
    setTimeout(fn, ms) { const id = timerSeq++; activeTimers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => activeTimers.delete(id),
    setInterval: () => 0, clearInterval() {},
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame() {},
    addEventListener(ev, fn) { if (!winListeners.has(ev)) winListeners.set(ev, new Set()); winListeners.get(ev).add(fn); },
    removeEventListener: (ev, fn) => winListeners.get(ev)?.delete(fn),
    dispatchWindowEvent(ev) { for (const fn of [...(winListeners.get(ev) || [])]) fn({ type: ev }); },
    getComputedStyle(el) {
      if (el !== html) return { getPropertyValue: () => '' };
      return { getPropertyValue: (prop) => computedVars.get(String(prop)) || el.style.getPropertyValue(prop) || '' };
    },
    Set, WeakSet, Map, WeakMap, Array, Object, Number, Math, String, Boolean, JSON, Promise, Date, RegExp, Error,
  };
  sb.window = sb;
  sb.globalThis = sb;

  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src', 'runtime', 'titlebar-overlay.js'), 'utf8'), sb);
  const bootCfg = { ...cdp.DEFAULT_CONFIG, ...initialConfig };
  vm.runInNewContext(`(${uiRuntimeFactory.toString()})(${JSON.stringify(bootCfg)})`, sb);

  return { sb, doc, html, body, overlayCalls, moInstances, rafQueue, activeTimers, winListeners, computedVars, prismStyle };
}

const plainOverlay = (o) => (o && typeof o === 'object' ? { ...o } : o);

test('titleBarOverlay: cold boot, Dark->Light race, 4 optical palettes + host CSSOM, error safety, destroy/remove restore, and #129 focus/resize debounce', () => {
  // 1) Cold boot & synchronous host Dark->Light race
  const ctx = createTitleBarOverlaySandbox({ bodyClass: 'theme-standalone dark dark-theme', initialConfig: { palette: 'obsidian', lightPreset: 'crystal' } });
  const api = ctx.sb.__agPrism;
  try {
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#09090b', symbolColor: '#c4c4ce' });
    assert.equal(Object.hasOwn(ctx.overlayCalls.at(-1), 'height'), false);
    assert.deepEqual(plainOverlay(api.getState().titleBarOverlay), { color: '#09090b', symbolColor: '#c4c4ce' });

    ctx.body.className = 'theme-standalone theme-light';
    ctx.sb.electronNative.setTitleBarOverlay({ color: '#09090b', symbolColor: '#c4c4ce' });
    const countBeforeMo = ctx.overlayCalls.length;
    const rootMo = ctx.moInstances.find((m) => m.targets.some((t) => t.target === ctx.html));
    assert.ok(rootMo);
    rootMo.cb([{ type: 'attributes', target: ctx.body, attributeName: 'class' }]);
    assert.equal(ctx.html.getAttribute('data-ag-cs-theme'), 'light');
    assert.equal(ctx.overlayCalls.length, countBeforeMo + 1);
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#e8eef6', symbolColor: '#334155' });

    // 2) All 4 optical palettes + host CSSOM + alpha-compositing
    api.refreshConfig({ palette: 'obsidian', lightPreset: 'alabaster' });
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#ebe6dc', symbolColor: '#3f3830' });
    api.refreshConfig({ palette: 'warm', lightPreset: 'crystal' });
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#ebe6dc', symbolColor: '#3f3830' });
    ctx.body.className = 'theme-standalone dark dark-theme';
    rootMo.cb([{ type: 'attributes', target: ctx.body, attributeName: 'class' }]);
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#10100f', symbolColor: '#cec8bc' });
    api.refreshConfig({ palette: 'obsidian' });
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#09090b', symbolColor: '#c4c4ce' });

    ctx.body.className = 'theme-standalone theme-light';
    ctx.computedVars.set('--background', '#FFFFFF');
    ctx.computedVars.set('--sidebar', '#FAFAFA');
    ctx.computedVars.set('--secondary-foreground', '#3F3F46');
    api.refreshConfig({ palette: 'host' });
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#fafafa', symbolColor: '#3f3f46' });

    ctx.computedVars.set('--background', '#ffffff');
    ctx.computedVars.set('--sidebar', 'rgb(10 10 12 / 0.5)');
    ctx.computedVars.set('--secondary-foreground', 'rgb(51, 65, 85)');
    api.refreshConfig({ palette: 'host', accentTone: 'cobalt' });
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#858586', symbolColor: '#334155' });

    // 3) #129 focus re-assert & 180ms burst resize debounce
    api.refreshConfig({ palette: 'obsidian', lightPreset: 'crystal' });
    ctx.sb.electronNative.setTitleBarOverlay({ color: '#ffffff', symbolColor: '#000000' });
    const afterHostReset = ctx.overlayCalls.length;
    ctx.sb.dispatchWindowEvent('focus');
    assert.equal(ctx.overlayCalls.length, afterHostReset + 1);
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#e8eef6', symbolColor: '#334155' });

    ctx.sb.electronNative.setTitleBarOverlay({ color: '#ffffff', symbolColor: '#000000' });
    const countBeforeBurst = ctx.overlayCalls.length;
    for (let i = 0; i < 6; i++) ctx.sb.dispatchWindowEvent('resize');
    const rzTimers = [...ctx.activeTimers.entries()].filter(([, t]) => t.ms === 180);
    assert.equal(rzTimers.length, 1);
    assert.equal(ctx.overlayCalls.length, countBeforeBurst);
    const [tid, entry] = rzTimers[0];
    ctx.activeTimers.delete(tid);
    entry.fn();
    assert.equal(ctx.overlayCalls.length, countBeforeBurst + 1);
    assert.deepEqual(plainOverlay(ctx.overlayCalls.at(-1)), { color: '#e8eef6', symbolColor: '#334155' });
  } finally {
    api.destroy();
  }

  // 4) customWindowControls === true & throwing setTitleBarOverlay safety
  const customCtrlCtx = createTitleBarOverlaySandbox({ bodyClass: 'theme-standalone theme-light', customWindowControls: true });
  try { assert.equal(customCtrlCtx.overlayCalls.length, 0); } finally { customCtrlCtx.sb.__agPrism.destroy(); }

  const throwCtx = createTitleBarOverlaySandbox({ bodyClass: 'theme-standalone theme-light', throwOnSet: true });
  try {
    assert.equal(throwCtx.html.getAttribute('data-ag-cs-theme'), 'light');
    assert.doesNotThrow(() => throwCtx.sb.__agPrism.refreshConfig({ palette: 'warm' }));
  } finally {
    assert.doesNotThrow(() => throwCtx.sb.__agPrism.destroy());
  }

  // 5) destroy() and REMOVE_EXPRESSION restore host native overlay + packaging coverage
  const dCtx = createTitleBarOverlaySandbox({
    bodyClass: 'theme-standalone theme-light', hasPrismSheet: true,
    cssVars: { '--background': '#ffffff', '--sidebar': '#FAFAFA', '--secondary-foreground': '#3F3F46' },
    initialConfig: { palette: 'obsidian', lightPreset: 'crystal' },
  });
  dCtx.computedVars.set('--sidebar', '#E8EEF6');
  dCtx.computedVars.set('--secondary-foreground', '#334155');
  dCtx.sb.__agPrism.refreshConfig({ accentTone: 'cobalt' });
  const origRemoveAttr = dCtx.html.removeAttribute.bind(dCtx.html);
  dCtx.html.removeAttribute = (k) => {
    origRemoveAttr(k);
    if (k === 'data-ag-cs-style') {
      dCtx.computedVars.set('--sidebar', '#FAFAFA');
      dCtx.computedVars.set('--secondary-foreground', '#3F3F46');
    }
  };
  dCtx.sb.__agPrism.destroy();
  assert.equal(dCtx.sb.__agPrism.getState().titleBarOverlay, null);
  assert.deepEqual(plainOverlay(dCtx.overlayCalls.at(-1)), { color: '#fafafa', symbolColor: '#3f3f46' });
  assert.equal(dCtx.winListeners.get('focus')?.size || 0, 0);
  assert.equal(dCtx.winListeners.get('resize')?.size || 0, 0);

  const rmCtx = createTitleBarOverlaySandbox({
    bodyClass: 'theme-standalone theme-light', hasPrismSheet: true,
    cssVars: { '--background': '#ffffff', '--sidebar': '#FAFAFA', '--secondary-foreground': '#3F3F46' },
    initialConfig: { palette: 'obsidian', lightPreset: 'crystal' },
  });
  rmCtx.overlayCalls.length = 0;
  rmCtx.computedVars.set('--sidebar', '#E8EEF6');
  rmCtx.computedVars.set('--secondary-foreground', '#334155');
  const origRemove = rmCtx.prismStyle.remove.bind(rmCtx.prismStyle);
  rmCtx.prismStyle.remove = () => {
    origRemove();
    rmCtx.computedVars.set('--sidebar', '#FAFAFA');
    rmCtx.computedVars.set('--secondary-foreground', '#3F3F46');
  };
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, rmCtx.sb);
  assert.equal(rmCtx.doc.getElementById(cdp.STYLE_ID), null);
  assert.equal(Object.hasOwn(rmCtx.sb, '__agPrismTitleBarOverlay'), false);
  assert.deepEqual(plainOverlay(rmCtx.overlayCalls.at(-1)), { color: '#fafafa', symbolColor: '#3f3f46' });
  assert.equal(rmCtx.winListeners.get('focus')?.size || 0, 0);
  assert.equal(rmCtx.winListeners.get('resize')?.size || 0, 0);

  assert.ok(cdp.RUNTIME_PARTS.includes('src/runtime/titlebar-overlay.js'));
  const pluginEntries = collectNativePluginEntries(null);
  assert.ok(pluginEntries.some((e) => e.name === 'native-plugin/src/runtime/titlebar-overlay.js'));
});

// ============================================================================
// 14. Wallpaper HTTP Video/Range Security & Conversation Scrim (convOverlay)
// ============================================================================
test('Wallpaper HTTP server security guards and conversation scrim (convOverlay) persistence, CSS sinking, and 4-locale UI', async () => {
  const wallpaperClientMod = require(path.join(ROOT, 'vendor', 'wallpaper', 'wallpaper-client.js'));
  const wallpaperSettingsUiMod = require(path.join(ROOT, 'vendor', 'wallpaper', 'wallpaper-settings-ui.js'));

  const makeValidMp4Buffer = (len = 256) => {
    const head = Buffer.alloc(24, 0);
    head.writeUInt32BE(24, 0);
    head.write('ftyp', 4, 'ascii');
    head.write('isom', 8, 'ascii');
    head.writeUInt32BE(0x200, 12);
    head.write('isom', 16, 'ascii');
    head.write('mp41', 20, 'ascii');
    const body = Buffer.alloc(len);
    for (let i = 0; i < len; i++) body[i] = (i * 7) & 0xff;
    return Buffer.concat([head, body]);
  };
  const httpRequestRaw = (urlStr, opts = {}) =>
    new Promise((resolve, reject) => {
      const u = new URL(urlStr);
      const req = http.request(
        { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: opts.method || 'GET', headers: opts.headers || {} },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        }
      );
      req.on('error', reject);
      req.end();
    });

  // 1) HTTP server security & no-cors Range 206
  const tmpDir = mkTmp('prism-wp-sec-');
  const mp4Buf = makeValidMp4Buffer(256);
  const mp4Path = path.join(tmpDir, 'loop.mp4');
  const pngPath = path.join(tmpDir, 'bg.png');
  fs.writeFileSync(mp4Path, mp4Buf);
  fs.writeFileSync(pngPath, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 0x5a)]));

  const svc = createWallpaperService({ configPath: path.join(tmpDir, 'wp.json') });
  try {
    const saved = await svc.handleAction('save-config', { enabled: true, mediaPath: mp4Path });
    assert.equal(saved.ok, true);
    const url = saved.config.mediaUrl;
    assert.ok(url.startsWith('http://127.0.0.1:'));

    const rVideoRange = await httpRequestRaw(url, { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'video', Range: 'bytes=0-63' } });
    assert.equal(rVideoRange.statusCode, 206);
    assert.equal(rVideoRange.headers['content-type'], 'video/mp4');
    assert.equal(rVideoRange.headers['content-range'], `bytes 0-63/${mp4Buf.length}`);
    assert.deepEqual(rVideoRange.body, mp4Buf.subarray(0, 64));

    const rLoopbackHttps = await httpRequestRaw(url, { headers: { Origin: 'https://127.0.0.1:8798', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'video' } });
    assert.equal(rLoopbackHttps.statusCode, 200);
    assert.equal(rLoopbackHttps.headers['access-control-allow-origin'], 'https://127.0.0.1:8798');

    const rLocalhost = await httpRequestRaw(url, { headers: { Origin: 'http://localhost:5173', 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(rLocalhost.statusCode, 200);
    assert.equal(rLocalhost.headers['access-control-allow-origin'], 'http://localhost:5173');

    assert.equal((await httpRequestRaw(url, { headers: { Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'video' } })).statusCode, 403);
    assert.equal((await httpRequestRaw(url, { headers: { Origin: 'null', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'video' } })).statusCode, 403);
    for (const dest of ['', 'empty', 'document', 'script']) {
      const hdrs = { 'Sec-Fetch-Site': 'cross-site' };
      if (dest) hdrs['Sec-Fetch-Dest'] = dest;
      assert.equal((await httpRequestRaw(url, { headers: hdrs })).statusCode, 403);
    }
    const badTokenUrl = url.replace(/\/wallpaper\/[a-f0-9]+\//, `/wallpaper/${'0'.repeat(64)}/`);
    assert.equal((await httpRequestRaw(badTokenUrl, { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'video' } })).statusCode, 403);
    assert.equal((await httpRequestRaw(url, { headers: { Host: 'evil.example:80', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'video' } })).statusCode, 403);

    const savedImg = await svc.handleAction('save-config', { enabled: true, mediaPath: pngPath });
    assert.equal(savedImg.ok, true);
    const rImg = await httpRequestRaw(savedImg.config.mediaUrl, { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'image' } });
    assert.equal(rImg.statusCode, 200);
    assert.equal(rImg.headers['content-type'], 'image/png');
  } finally {
    await svc.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 2) convOverlay persistence + clamping + null reset
  assert.equal(DEFAULT_WALLPAPER_CONFIG.convOverlay, null);
  const tmpScrim = mkTmp('prism-wp-scrim-');
  const cfgPath = path.join(tmpScrim, 'wp.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ version: 1, enabled: false, opacity: 0.3, blurPx: 4, dimOverlay: 0.45, fit: 'cover' }), 'utf8');
  const svc2 = createWallpaperService({ configPath: cfgPath });
  try {
    assert.equal(svc2.getConfigSync().convOverlay, null);
    assert.equal((await svc2.handleAction('save-config', { convOverlay: 0 })).config.convOverlay, 0);
    assert.equal((await svc2.handleAction('save-config', { convOverlay: 0.25 })).config.convOverlay, 0.25);
    assert.equal((await svc2.handleAction('save-config', { convOverlay: 1.8 })).config.convOverlay, 1);
    assert.equal((await svc2.handleAction('save-config', { convOverlay: -0.5 })).config.convOverlay, 0);
    assert.equal((await svc2.handleAction('save-config', { convOverlay: null })).config.convOverlay, null);
  } finally {
    await svc2.dispose();
    fs.rmSync(tmpScrim, { recursive: true, force: true });
  }

  // 3) Client CSS & runtime variable sinking + 4-locale settings UI slider
  const css = wallpaperClientMod.WALLPAPER_CSS;
  assert.equal([...css].some((ch) => ch.charCodeAt(0) > 127), false);
  assert.equal(css.includes(':has('), false);
  assert.equal(/@property\s+--ag-prism-wp-conv-scrim\b/.test(css), false);
  assert.ok(css.includes('var(--ag-prism-wp-conv-scrim,52%)') && css.includes('var(--ag-prism-wp-conv-scrim,66%)'));

  const env = createRichDom();
  const client = wallpaperClientMod.createWallpaperClient({ window: env.win, document: env.doc });
  client.applyConfig({
    enabled: true, mediaPath: 'C:/wp.png', mediaType: 'image', mediaUrl: 'http://127.0.0.1:45555/wallpaper/aa/1',
    opacity: 0.35, blurPx: 4, dimOverlay: 0.45, convOverlay: null, fit: 'cover', rev: 1,
  });
  assert.equal(env.html.style.getPropertyValue('--ag-prism-wp-conv-scrim'), '');
  assert.equal(env.body.style.getPropertyValue('--ag-prism-wp-conv-scrim'), '');
  client.previewVisualVars({ convOverlay: 0 });
  assert.equal(env.body.style.getPropertyValue('--ag-prism-wp-conv-scrim'), '0%');
  assert.equal(env.html.style.getPropertyValue('--ag-prism-wp-conv-scrim'), '');
  client.applyConfig({ enabled: true, mediaPath: 'C:/wp.png', mediaType: 'image', mediaUrl: 'http://127.0.0.1:45555/wallpaper/aa/1', convOverlay: 0.18, rev: 1 });
  assert.equal(env.body.style.getPropertyValue('--ag-prism-wp-conv-scrim'), '18%');

  const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  for (const loc of SUPPORTED_4) {
    const pack = wallpaperSettingsUiMod.WALLPAPER_I18N[loc];
    assert.ok(pack && typeof pack.convOverlayLabel === 'string' && pack.convOverlayLabel.length > 0);
    if (loc === 'en' || loc === 'de') assert.equal(CJK_RE.test(pack.convOverlayLabel), false);
  }

  const savedPatches = [];
  env.win.__agPrismWallpaper = client;
  env.win.__agPrismWallpaperCall = (raw) => {
    const req = JSON.parse(raw);
    if (req.action === 'save-config') savedPatches.push(req.payload);
    setTimeout(() => env.win.__agPrismWallpaperResolve(req.id, { ok: true, config: { ...client.getState(), ...(req.payload || {}) } }), 0);
  };
  const slot = env.doc.createElement('div', { attrs: { 'data-testid': 'prism-wallpaper-slot' } });
  env.body.appendChild(slot);
  const ui = wallpaperSettingsUiMod.mountWallpaperUi(slot, { window: env.win, document: env.doc, lang: 'zh-CN' });
  const slider = ui.root.querySelector('[data-testid="prism-wp-conv-overlay"]');
  assert.ok(slider && slider.min === '0' && slider.max === '1');
  slider.value = '0';
  slider.dispatchEvent({ type: 'input' });
  assert.equal(env.body.style.getPropertyValue('--ag-prism-wp-conv-scrim'), '0%');
  slider.dispatchEvent({ type: 'change' });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(savedPatches.some((p) => p.convOverlay === 0));

  ui.destroy();
  client.destroy();
  assert.equal(env.body.style.getPropertyValue('--ag-prism-wp-conv-scrim'), '');
});

test('upstream PRs (#186/#209/#250/#259/#274/#275/#277/#284): permission icons, xterm fontFamily sync, + local path & host guards', async () => {
  // #186: permission-icons 4 presets (dark/light palette), fiber/testid/locale resolution, CSS & teardown
  const permMod = require(path.join(ROOT, 'src', 'runtime', 'permission-icons.js'));
  assert.deepEqual(Object.keys(permMod.PERM_PRESET_PALETTE), ['request_review', 'default', 'auto', 'turbo']);
  assert.equal(permMod.normPermPreset('Request Review'), 'request_review');
  assert.equal(permMod.normPermPreset('极速'), 'turbo');
  assert.equal(permMod.normPermPreset('İnceleme İste'), 'request_review');
  assert.equal(permMod.normPermPreset('unknown-mode'), '');
  assert.equal(permMod.PERM_ICONS_CSS.includes(':has('), false);
  const env = createRichDom();
  const trig = env.doc.createElement('button', { attrs: { 'data-testid': 'permissions-selector-trigger', 'aria-label': 'Turbo' } });
  env.body.appendChild(trig);
  permMod.sync(env.doc);
  assert.equal(trig.getAttribute('data-ag-perm-preset'), 'turbo');
  assert.ok(env.doc.getElementById(permMod.STYLE_ID));
  permMod.destroy(env.doc);
  assert.equal(trig.hasAttribute('data-ag-perm-preset'), false);
  assert.equal(env.doc.getElementById(permMod.STYLE_ID), null);

  // #209: xterm.js native options.fontFamily sync & restore on default
  const fontMod = require(path.join(ROOT, 'src', 'runtime', 'font-customizer.js'));
  const xHost = env.doc.createElement('div');
  const xEl = env.doc.createElement('div', { className: 'xterm' });
  const fakeTerm = { options: { fontFamily: 'Menlo, monospace' }, element: xEl, resize() {}, refresh() {} };
  xEl.__reactFiber$test = { stateNode: null, memoizedState: { memoizedState: { current: fakeTerm }, next: null }, return: null };
  xHost.appendChild(xEl);
  env.body.appendChild(xHost);
  fontMod.applyCustomFonts({ codeFont: 'jetbrains' }, env.doc);
  assert.ok(fakeTerm.options.fontFamily.includes('JetBrains Mono'));
  fontMod.applyCustomFonts({ codeFont: 'default' }, env.doc);
  assert.equal(fakeTerm.options.fontFamily, 'Menlo, monospace');
  fontMod.dispose(env.doc);

  // #277: local paths containing '+' remain in local scope
  const scopeMod = await import(pathToFileURL(path.join(ROOT, 'src', 'daemon', 'telemetry-scope.mjs')).href);
  assert.equal(scopeMod.extractScopeKeyFromUri('file:///home/dev/c++_proj/app'), '');
  assert.equal(scopeMod.extractScopeKeyFromUri('vscode-remote://ssh-remote+host/app'), 'ssh:host');

  // #284, #275, #274, #250, #259 static contracts
  const css = fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'style.css'), 'utf8');
  assert.ok(css.includes('& .surface-composer-card{z-index:auto!important}'));
  assert.ok(fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'smooth-caret.js'), 'utf8').includes('M.min(rawX, sl + visibleW - caretW - 1)'));
  assert.ok(fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'ui-runtime.js'), 'utf8').includes('prefers-color-scheme: light'));
  assert.ok(fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'dual-mascot-rig.js'), 'utf8').includes('lostpointercapture'));
  assert.ok(fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Watcher', 'main.swift'), 'utf8').includes('autoreleasepool'));
});

test('BOM config survives transient parse failures and only retired keys leave runtime payloads', t => {
  const { createConfigStore } = require('../src/config/store.cjs');
  const { projectRuntimeConfig } = require('../src/compiler/bundle-cache.cjs');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-config-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const store = createConfigStore({ rootDir });
  const retired = ['telemetryQuotaMode', 'periodicModelPicker', 'sidebarNavFold', 'projectPartitions',
    'contextMenu', 'sidebarStudio'];
  const raw = { palette: 'warm', futureOption: 'future-kept',
    ...Object.fromEntries(retired.map(k => [k, 'retired-probe-' + k])) };
  fs.writeFileSync(store.CONFIG_FILE, '\uFEFF' + JSON.stringify(raw));
  const cfg = store.readConfig({ strict: true });
  store.writeConfig({ ...cfg, language: 'de' });
  assert.deepEqual(projectRuntimeConfig(raw), { palette: 'warm', futureOption: 'future-kept' });
  const disk = JSON.parse(fs.readFileSync(store.CONFIG_FILE, 'utf8'));
  for (const k of retired) assert.equal(disk[k], raw[k]);
  const cdp = require('../cdp.js');
  for (const expr of [cdp.buildInjectExpression(cfg), cdp.buildConfigRefreshExpression(cfg)]) {
    assert.ok(expr.includes('future-kept'));
    assert.ok(!expr.includes('retired-probe-'));
  }
  for (const broken of ['{', 'null', '[]']) {
    fs.writeFileSync(store.CONFIG_FILE, broken);
    assert.equal(store.readConfig().language, 'de');
    assert.throws(() => store.writeConfig({ language: 'en' }));
    assert.equal(fs.readFileSync(store.CONFIG_FILE, 'utf8'), broken);
  }
  fs.unlinkSync(store.CONFIG_FILE);
  fs.mkdirSync(store.CONFIG_FILE);
  assert.equal(store.readConfig().futureOption, 'future-kept');
  assert.throws(() => store.readConfig({ strict: true }));
  fs.rmdirSync(store.CONFIG_FILE);
  assert.equal(store.readConfig({ strict: true }).futureOption, undefined);
});

test('stat epochs reuse shared source stats across real hits and a missed shard only within the pass', t => {
  const root = mkTmp('prism-stat-epoch-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cachePath = path.join(root, '.bundle-cache');
  const opts = { cachePath };
  const build = name => cdp.findChannel(name).build(cdp.DEFAULT_CONFIG, opts);
  for (const name of ['omni', 'inlineDiff', 'wallpaper']) build(name);
  fs.unlinkSync(path.join(cachePath, 'ch-inlineDiff.json'));
  cdp.resetBundleCacheStats();
  const shared = path.join(ROOT, 'cdp.js');
  const stat = fs.statSync;
  let reads = 0;
  fs.statSync = (file, ...args) => {
    if (file === shared) reads++;
    return stat(file, ...args);
  };
  try {
    cdp.beginStatEpoch();
    try {
      build('omni');
      cdp.beginStatEpoch();
      try { build('inlineDiff'); } finally { cdp.endStatEpoch(); }
      build('wallpaper');
      assert.equal(cdp.getBundleCacheStats().channelFastStatHits, 2);
      assert.equal(reads, 1);
    } finally { cdp.endStatEpoch(); }
    build('omni');
    assert.equal(reads, 2, 'a later check must read fresh stats');
  } finally { fs.statSync = stat; }
});
