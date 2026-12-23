import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import { ThoughtTranslatorService } from '../vendor/thought-translator/translator-service.mjs';
import { handleStorageAction } from '../src/daemon/storage-guard-actions.mjs';
import { handleRestoreArchiveAction } from '../src/daemon/storage-guard-coordinator.mjs';
import { invokeRendererLsRpc } from '../src/daemon/telemetry-scope.mjs';
import * as conversationArchive from '../sidecars/daemon/conversation-archive.mjs';
import { PrismDaemon } from '../sidecars/daemon/main.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const cdp = require(path.join(ROOT, 'cdp.js'));
const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
const telemetryBar = require(path.join(ROOT, 'vendor/pulse-dashboard/telemetry-bar.js'));
const hostI18nRuntime = require(path.join(ROOT, 'vendor/host-i18n/host-i18n-runtime.js'));
const revPack = require(path.join(ROOT, 'vendor/host-i18n/reverse-patterns.js'));
const serviceLocale = require(path.join(ROOT, 'src/utils/service-locale.cjs'));
const messagesCore = require(path.join(ROOT, 'src/utils/service-messages-core.cjs'));
const messagesStorage = require(path.join(ROOT, 'src/utils/service-messages-storage.cjs'));
const installSummaryI18n = require(path.join(ROOT, 'src/utils/install-summary-i18n.cjs'));
const installPlugin = require(path.join(ROOT, 'tools/install-plugin.cjs'));

const CANONICAL_4 = ['zh-CN', 'en', 'ja', 'de'];
const NON_CJK = ['en', 'de'];
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const HOST_ZH_DICT = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'zh-CN.json'), 'utf8'));

function createHostI18nEnv(initialTime = 1000) {
  let now = initialTime;
  let nextTimerId = 1;
  const timers = new Map();
  const observerInstances = [];
  const docListeners = new Map();
  const winListeners = new Map();

  function notifyObservers(mutation) {
    for (const obs of observerInstances) {
      if (!obs.connected) continue;
      if (mutation.type === 'attributes') {
        if (!obs.options.attributes || obs.target !== mutation.target) continue;
        if (obs.options.attributeFilter && !obs.options.attributeFilter.includes(mutation.attributeName)) continue;
      } else if (!obs.options[mutation.type]) continue;
      obs.queue.push(mutation);
    }
  }
  function flushObservers() {
    for (const obs of observerInstances) {
      if (!obs.connected || obs.queue.length === 0) continue;
      obs.cb(obs.queue.splice(0));
    }
  }

  function matchSimple(node, simple) {
    if (!node || node.nodeType !== 1) return false;
    let rest = simple.trim();
    if (rest === '*') return true;
    const tagM = /^[a-zA-Z0-9_-]+/.exec(rest);
    if (tagM) {
      if (node.tagName !== tagM[0].toUpperCase()) return false;
      rest = rest.slice(tagM[0].length);
    }
    while (rest) {
      if (rest.startsWith(':not(')) {
        const closeIdx = rest.indexOf(')');
        if (closeIdx < 0) return false;
        if (matchSimple(node, rest.slice(5, closeIdx))) return false;
        rest = rest.slice(closeIdx + 1);
      } else if (rest[0] === '#') {
        const m = /^#([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '.') {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
        if (!m || !node.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === '[') {
        const m = /^\[([^\]=]+)(?:=["']?([^\]"']*)["']?)?\]/.exec(rest);
        if (!m) return false;
        const ok = m[2] === undefined ? node.hasAttribute(m[1]) : node.getAttribute(m[1]) === m[2];
        if (!ok) return false;
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchSelector(node, sel) {
    return String(sel || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .some((part) => {
        const tokens = part.split(/\s+/).filter(Boolean);
        if (!tokens.length || !matchSimple(node, tokens[tokens.length - 1])) return false;
        let cur = node.parentElement;
        for (let ti = tokens.length - 2; ti >= 0; ti -= 1) {
          while (cur && !matchSimple(cur, tokens[ti])) cur = cur.parentElement;
          if (!cur) return false;
          cur = cur.parentElement;
        }
        return true;
      });
  }

  function makeText(val) {
    return {
      nodeType: 3,
      _nodeValue: String(val),
      parentElement: null,
      parentNode: null,
      isConnected: true,
      get nodeValue() { return this._nodeValue; },
      set nodeValue(v) {
        const next = String(v);
        if (this._nodeValue === next) return;
        this._nodeValue = next;
        notifyObservers({ type: 'characterData', target: this });
      },
      get textContent() { return this._nodeValue; },
      set textContent(v) { this.nodeValue = v; },
      get previousSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i > 0 ? this.parentNode.childNodes[i - 1] : null;
      },
      get nextSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i >= 0 && i + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[i + 1] : null;
      },
    };
  }

  function makeEl(tag, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const childNodes = [];
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      isContentEditable: Boolean(opts.isContentEditable || attrs.get('contenteditable') === 'true'),
      parentElement: null,
      parentNode: null,
      isConnected: true,
      dataset: {},
      clientWidth: 900,
      clientHeight: 700,
      width: 0,
      height: 0,
      childNodes,
      style: {
        _props: {},
        setProperty(k, v) { this._props[k] = String(v); },
        getPropertyValue(k) { return this._props[k] || ''; },
        removeProperty(k) { delete this._props[k]; },
      },
      classList: {
        contains: (c) => classes.has(c),
        add: (...cs) => { for (const c of cs) if (c) classes.add(c); },
        remove: (...cs) => { for (const c of cs) classes.delete(c); },
        toggle: (c, f) => {
          const on = f === undefined ? !classes.has(c) : Boolean(f);
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
      },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      get children() { return childNodes.filter((c) => c.nodeType === 1); },
      get firstChild() { return childNodes[0] || null; },
      get firstElementChild() { return this.children[0] || null; },
      get lastElementChild() { const ch = this.children; return ch[ch.length - 1] || null; },
      get previousSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i > 0 ? this.parentNode.childNodes[i - 1] : null;
      },
      get previousElementSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.children.indexOf(this);
        return i > 0 ? this.parentNode.children[i - 1] : null;
      },
      get nextSibling() {
        if (!this.parentNode) return null;
        const i = this.parentNode.childNodes.indexOf(this);
        return i >= 0 && i + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[i + 1] : null;
      },
      get textContent() { return childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(''); },
      set textContent(v) {
        childNodes.length = 0;
        const txt = makeText(v);
        txt.parentElement = this;
        txt.parentNode = this;
        childNodes.push(txt);
        notifyObservers({ type: 'childList', target: this, addedNodes: [txt], removedNodes: [] });
      },
      append(...nodes) {
        for (const n of nodes) {
          const item = typeof n === 'string' ? makeText(n) : n;
          if (item.parentNode) item.parentNode.removeChild?.(item);
          item.parentElement = this;
          item.parentNode = this;
          childNodes.push(item);
          notifyObservers({ type: 'childList', target: this, addedNodes: [item], removedNodes: [] });
        }
        return this;
      },
      appendChild(n) { this.append(n); return n; },
      insertBefore(c, ref) {
        if (!ref) return this.appendChild(c);
        if (c.parentNode) c.parentNode.removeChild?.(c);
        const i = childNodes.indexOf(ref);
        c.parentElement = this;
        c.parentNode = this;
        if (i < 0) childNodes.push(c); else childNodes.splice(i, 0, c);
        return c;
      },
      removeChild(c) {
        const i = childNodes.indexOf(c);
        if (i >= 0) { childNodes.splice(i, 1); c.parentNode = null; c.parentElement = null; }
        return c;
      },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        notifyObservers({ type: 'attributes', target: this, attributeName: k });
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
        if (k === 'contenteditable') this.isContentEditable = String(v) === 'true';
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) {
        if (attrs.delete(k)) notifyObservers({ type: 'attributes', target: this, attributeName: k });
      },
      toggleAttribute(k, f) {
        const on = f === undefined ? !attrs.has(k) : Boolean(f);
        if (on) attrs.set(k, ''); else attrs.delete(k);
        return on;
      },
      addEventListener() {},
      removeEventListener() {},
      matches(sel) { return matchSelector(this, sel); },
      contains(o) { let c = o; while (c) { if (c === this) return true; c = c.parentNode; } return false; },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (matchSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchSelector(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 80, right: 400, bottom: 80 }),
      getContext: () => null,
    };
    if (opts.text !== undefined) {
      const txt = makeText(opts.text);
      txt.parentElement = el;
      txt.parentNode = el;
      childNodes.push(txt);
    }
    return el;
  }

  class MockMutationObserver {
    constructor(cb) { this.cb = cb; this.connected = false; this.queue = []; observerInstances.push(this); }
    observe(target, options) { this.target = target; this.options = options; this.connected = true; }
    disconnect() { this.connected = false; }
    takeRecords() { return []; }
  }

  const setTimeoutFn = (fn, ms = 0) => { const id = nextTimerId++; timers.set(id, { fn, runAt: now + ms }); return id; };
  const clearTimeoutFn = (id) => { timers.delete(id); };
  const rafFn = (fn) => setTimeoutFn(fn, 16);
  const cancelRafFn = (id) => clearTimeoutFn(id);
  const advanceTime = (ms) => {
    const targetTime = now + ms;
    while (true) {
      flushObservers();
      let earliest = null;
      for (const [id, entry] of timers.entries()) {
        if (entry.runAt <= targetTime && (!earliest || entry.runAt < earliest.entry.runAt)) earliest = { id, entry };
      }
      if (!earliest) break;
      now = Math.max(now, earliest.entry.runAt);
      timers.delete(earliest.id);
      earliest.entry.fn();
    }
    now = targetTime;
    flushObservers();
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  html.append(head, body);

  const addMapL = (m, ev, fn, opts) => {
    const key = `${ev}:${Boolean(opts && (opts === true || opts.capture))}`;
    if (!m.has(key)) m.set(key, new Set());
    m.get(key).add(fn);
  };
  const remMapL = (m, ev, fn, opts) => {
    const key = `${ev}:${Boolean(opts && (opts === true || opts.capture))}`;
    m.get(key)?.delete(fn);
  };
  const emitMapL = (m, ev) => {
    for (const cap of [true, false]) {
      for (const fn of [...(m.get(`${ev.type}:${cap}`) || [])]) fn(ev);
    }
  };

  const doc = {
    nodeType: 9,
    readyState: 'complete',
    hidden: false,
    documentElement: html,
    head,
    body,
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    createTextNode: (t) => makeText(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener: (ev, fn, opts) => addMapL(docListeners, ev, fn, opts),
    removeEventListener: (ev, fn, opts) => remMapL(docListeners, ev, fn, opts),
    dispatchEvent: (ev) => emitMapL(docListeners, ev),
  };

  const win = {
    document: doc,
    location: { href: 'vscode-file://vscode-app/workbench.html', pathname: '/' },
    MutationObserver: MockMutationObserver,
    requestAnimationFrame: rafFn,
    cancelAnimationFrame: cancelRafFn,
    addEventListener: (ev, fn, opts) => addMapL(winListeners, ev, fn, opts),
    removeEventListener: (ev, fn, opts) => remMapL(winListeners, ev, fn, opts),
    dispatchEvent: (ev) => emitMapL(winListeners, ev),
  };
  doc.defaultView = win;

  return { win, doc, html, head, body, makeEl, makeText, docListeners, winListeners, observerInstances, setTimeoutFn, clearTimeoutFn, advanceTime };
}

// ==================== 1. i18n-core & Auto Language Resolution ====================

test('i18n-core: LANG_OPTIONS labels, normalizeLanguage edge cases, isCjkLanguage, createDomTranslator=null, RUNTIME_UI_KEYS isolation & VM auto resolution', () => {
  assert.deepEqual(
    i18nCore.LANG_OPTIONS.map((o) => [o.id, o.label]),
    [['zh-CN', '简体中文'], ['en', 'English'], ['ja', '日本語'], ['de', 'Deutsch']]
  );
  assert.equal(i18nCore.normalizeLanguage('zh-MO'), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage('cantonese'), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage('ko-KR'), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage(true), 'zh-CN');
  assert.equal(i18nCore.normalizeLanguage(false), 'en');
  assert.equal(i18nCore.isCjkLanguage('zh-CN'), true);
  assert.equal(i18nCore.isCjkLanguage('ja'), true);
  assert.equal(i18nCore.isCjkLanguage('en'), false);
  assert.equal(i18nCore.isCjkLanguage('de'), false);

  assert.deepEqual(i18nLocales.DICT_ROWS, []);
  assert.deepEqual(i18nLocales.resolveLocaleBundle('zh-CN').rules, []);
  assert.equal(i18nLocales.resolveLocaleBundle('en'), null);
  assert.equal(i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle), null, 'Host DOM translation belongs exclusively to Channel 4');

  // Obsolete perm* keys removed; RUNTIME_UI_KEYS excludes settings-only keys and includes homeScope*/homeLocal*
  const runtimeKeySet = new Set(i18nLocales.RUNTIME_UI_KEYS);
  for (const ck of ['setConvRippleTitle', 'setDarkAuraStyleLabel', 'setDarkAuraLabel']) {
    assert.equal(runtimeKeySet.has(ck), false);
  }
  const homeKeys = ['homeScopeAll', 'homeScopeActive', 'homeScopeActiveCount', 'homeScopeArchivedCount', 'homeLocalOnlyTag', 'homeLocalScopeNote'];
  const ch1Expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  for (const k of homeKeys) {
    assert.equal(i18nLocales.getRuntimeUiSlice('en').strings[k], i18nLocales.getUiStrings('en')[k]);
    assert.ok(ch1Expr.includes(`"${k}"`));
  }
  for (const removedKey of ['permPolicyTitle', 'permAskLabel', 'permAutoLabel', 'permTurboLabel']) {
    assert.equal(i18nLocales.getUiStrings('zh-CN')[removedKey], undefined);
  }
  assert.equal(cdp.DEFAULT_CONFIG.language, 'auto');
  assert.equal(telemetryBar.resolveLang('zh-TW'), 'zh-CN');
  assert.equal(telemetryBar.resolveLang('de-DE'), 'de');
  assert.equal(telemetryBar.resolveLang('ko-KR'), 'en');

  // VM runtime auto language resolution prioritizes navigator.languages[0] with en fallback
  const ch9Expr = cdp.buildSettingsChannelExpression();
  const runRuntime = (cfgOverride, navObj) => {
    const env = createHostI18nEnv();
    const home = env.makeEl('div', { className: 'agy-home' });
    const greeting = env.makeEl('div', { attrs: { 'data-testid': 'home-greeting' } });
    const h1 = env.makeEl('h1', { text: 'Welcome back' });
    greeting.append(h1);
    home.append(greeting);
    const dlg = env.makeEl('div', { attrs: { role: 'dialog' } });
    const pane = env.makeEl('div', { className: 'p-6' });
    pane.append(env.makeEl('h2', { text: 'Appearance' }), env.makeEl('div', { className: 'space-y-2' }));
    dlg.append(pane);
    env.body.append(home, dlg);

    const timers = new Set();
    const store = new Map();
    const sb = {
      document: env.doc,
      navigator: navObj,
      location: { pathname: '/' },
      innerWidth: 1200,
      innerHeight: 800,
      devicePixelRatio: 1,
      addEventListener() {},
      removeEventListener() {},
      localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', getPropertyValue: () => '' }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      MutationObserver: env.win.MutationObserver,
      ResizeObserver: class { observe() {} disconnect() {} },
      HTMLElement: Object,
      Element: Object,
      Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
      requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 4); timers.add(id); return id; },
      cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
      setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
      clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
      setInterval: () => 1,
      clearInterval: () => {},
      performance: { now: () => Date.now() },
      Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    };
    sb.window = sb;
    sb.globalThis = sb;
    env.doc.defaultView = sb;

    const cfg = { ...cdp.DEFAULT_CONFIG, ...(cfgOverride || {}) };
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), sb).status, 'ok');
    vm.runInNewContext(cdp.buildHomeStudioChannelExpression(cfg), sb);
    vm.runInNewContext(ch9Expr, sb);
    const sec = env.doc.getElementById('ag-cs-settings-sec');
    sec?.__ensureFoldBody?.();
    const out = {
      langAttr: env.html.getAttribute('data-ag-cs-lang'),
      hasCjkAttr: env.html.hasAttribute('data-ag-cs-cjk'),
      langTitle: sec?.querySelector('[data-ag-cs-row="language"] [data-k="t"]')?.textContent || '',
      overviewTab: home.querySelector('.ag-cs-home-tab[data-tab="overview"]')?.textContent || '',
    };
    sb.__agPrism?.destroy?.();
    for (const id of timers) clearTimeout(id);
    return out;
  };

  const enRes = runRuntime(null, { language: 'en-US', languages: ['en-US', 'zh-Hans-CN'] });
  assert.equal(enRes.langAttr, 'en');
  assert.equal(enRes.hasCjkAttr, false);
  assert.equal(enRes.langTitle, 'UI Language');
  assert.equal(enRes.overviewTab, 'Overview');
  assert.equal(runRuntime(null, { language: 'pt-BR' }).langAttr, 'en');
  assert.equal(runRuntime(null, { language: 'de-DE' }).langAttr, 'de');
  assert.equal(runRuntime(null, { language: 'ja-JP' }).langAttr, 'ja');
  assert.equal(runRuntime(null, { language: 'zh-HK' }).langAttr, 'zh-CN');
  assert.equal(runRuntime({ language: 'zh-CN', lang: 'zh-CN' }, { language: 'en-US' }).langAttr, 'zh-CN');

  // validateImportedConfigJson({ language: 'auto' }) prioritizes navigator.languages[0]
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'zh-CN', languages: ['en-US', 'zh-CN'] } });
    assert.equal(settingsPanel.validateImportedConfigJson('{"language":"auto"}').settings.language, 'en');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'de-DE' } });
    assert.equal(settingsPanel.validateImportedConfigJson('{"language":"auto"}').settings.language, 'de');
    assert.equal(settingsPanel.buildSanitizedConfigExport({ language: 'AUTO' }).settings.language, 'auto');
  } finally {
    if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    else delete globalThis.navigator;
  }
});

// ==================== 2. Backend Service i18n ====================

test('Backend service-locale.cjs, 4-locale catalogs, ThoughtTranslatorService, storage/telemetry/archive & install-plugin summaries', async (t) => {
  // 1) service-locale normalization & priority
  assert.deepEqual([...serviceLocale.SUPPORTED_SERVICE_LOCALES], CANONICAL_4);
  assert.equal(serviceLocale.normalizeServiceLocale('zh_CN.UTF-8'), 'zh-CN');
  assert.equal(serviceLocale.normalizeServiceLocale('zh-Hant-TW'), 'zh-CN');
  assert.equal(serviceLocale.normalizeServiceLocale('yue'), 'zh-CN');
  assert.equal(serviceLocale.normalizeServiceLocale('ja_JP.UTF-8'), 'ja');
  assert.equal(serviceLocale.normalizeServiceLocale('de-DE'), 'de');
  assert.equal(serviceLocale.normalizeServiceLocale('ko-KR'), 'en');
  assert.equal(serviceLocale.resolveServiceLocale(null), 'en');
  assert.equal(serviceLocale.resolveServiceLocale({ lang: 'de', config: { language: 'zh-CN' } }), 'de');
  assert.equal(serviceLocale.resolveServiceLocale({ config: { language: 'auto' }, env: { LANG: 'de_DE.UTF-8' }, skipIntl: true }), 'de');
  assert.equal(serviceLocale.resolveServiceLocale({ config: { language: 'auto' }, env: { LC_ALL: 'C', LANG: 'en_US.UTF-8' }, skipIntl: true }), 'en');

  // 2) Backend catalogs: 4-locale parity, 0 CJK in en/de, cmd-safe banners
  for (const [name, cat] of [
    ['TRANSLATOR_MESSAGES', messagesCore.TRANSLATOR_MESSAGES],
    ['STORAGE_MESSAGES', messagesStorage.STORAGE_MESSAGES],
    ['INSTALL_SUMMARY_I18N', installSummaryI18n.INSTALL_SUMMARY_I18N],
  ]) {
    assert.equal(cat.yue, undefined);
    assert.deepEqual(Object.keys(cat).sort(), [...CANONICAL_4].sort(), name);
    const zhKeys = Object.keys(cat['zh-CN']).sort();
    for (const loc of CANONICAL_4) {
      assert.deepEqual(Object.keys(cat[loc]).sort(), zhKeys);
      for (const k of zhKeys) {
        const val = cat[loc][k];
        assert.ok(typeof val === 'string' && val.length > 0);
        if (NON_CJK.includes(loc)) assert.equal(CJK_RE.test(val), false, `${name}[${loc}].${k}`);
      }
    }
  }
  for (const loc of CANONICAL_4) {
    for (const k of ['cmdQuitReminder', 'cmdArchiveOldMainTitle', 'cmdArchiveTitle', 'cmdRestoreTitle']) {
      assert.equal(/[&|<>^%!"]/.test(messagesStorage.STORAGE_MESSAGES[loc][k]), false);
    }
  }

  // 3) ThoughtTranslatorService localized defaults & testConnection errors
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-svc-i18n-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  for (const loc of ['en', 'de']) {
    let seenPrompt = '';
    const svc = new ThoughtTranslatorService({
      configDir: path.join(tmp, `t-${loc}`),
      language: loc,
      fetchImpl: async (_url, init) => {
        seenPrompt = JSON.parse(init.body)?.messages?.[0]?.content || '';
        return { ok: true, status: 200, text: async () => 'not-json' };
      },
    });
    assert.equal(CJK_RE.test(svc.loadStore().profiles[0].name), false);
    const noKey = await svc.testConnection({ model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', apiKey: '' });
    assert.equal(noKey.code, 'MISSING_API_KEY');
    assert.equal(CJK_RE.test(noKey.error), false);
    const badJson = await svc.testConnection({ model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' });
    assert.equal(badJson.code, 'INVALID_JSON');
    assert.equal(CJK_RE.test(badJson.error) || CJK_RE.test(seenPrompt), false);
    svc.dispose();
  }
  const jaSvc = new ThoughtTranslatorService({
    configDir: path.join(tmp, 't-ja'),
    language: 'ja',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '' } }] }) }),
  });
  const jaLen = await jaSvc.testConnection({ model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-test' });
  assert.ok(jaLen.code === 'EMPTY_REPLY_LENGTH' && jaLen.error.includes('出力トークン上限'));
  jaSvc.dispose();

  // 4) storage-guard, telemetry-scope & conversation-archive localization + ASCII helpers
  const convDir = path.join(tmp, 'conversations');
  const archiveDir = path.join(tmp, 'archives');
  fs.mkdirSync(convDir, { recursive: true });
  fs.mkdirSync(archiveDir, { recursive: true });
  for (const loc of ['en', 'de']) {
    const upd = { rootDir: ROOT, _archiveActionInFlight: true, _archiveScheduledAt: 0, getCdp: () => ({ readConfig: () => ({ language: loc }) }), getSessions: () => new Map(), invalidateStorageHealthCache() {} };
    assert.equal(CJK_RE.test((await handleStorageAction(upd, 'archive-and-restart', {}, { confirm: true })).error), false);
    assert.equal(CJK_RE.test((await handleRestoreArchiveAction(upd, { confirm: true }, { convDir, archiveDir })).error), false);
    assert.equal(CJK_RE.test(conversationArchive.archiveConversations({ convDir, archiveDir, lang: loc, checkRunning: () => false }).error), false);
    assert.equal(CJK_RE.test((await conversationArchive.requestGracefulHostQuit(0, '', 'win32', { detailed: true, lang: loc })).message), false);
  }
  for (const [loc, want] of [['ja', 'メインウィンドウ'], ['zh-CN', '等待 Antigravity 主窗口连接']]) {
    await assert.rejects(
      () => invokeRendererLsRpc({ _getCdp: () => ({ readConfig: () => ({ language: loc }) }), getRendererRpcCandidates: () => [] }, 'GetUserStatus', {}),
      (e) => e.message.includes(want)
    );
  }
  const helpersEn = conversationArchive.writeHelperScripts({ scriptPath: path.join(ROOT, 'sidecars/daemon/conversation-archive.mjs'), archiveDir, lang: 'en' });
  assert.equal(CJK_RE.test(path.basename(helpersEn.archiveScriptPath)), false);
  assert.equal(CJK_RE.test(path.basename(helpersEn.restoreScriptPath)), false);

  // 5) tools/install-plugin.cjs localized summary & macOS launcher
  const sampleRes = {
    targetDir: '/tmp/obsidian-prism',
    registrySynced: false,
    daemon: { pidVerified: true, pid: 1234 },
    live: { attachedPages: ['p1'] },
    shortcuts: { patched: ['a'], alreadySet: ['b'], skipped: ['c'], shadowCreated: ['d'], error: 'warn-msg' },
    launcher: { created: true, desktopPath: '/tmp/prism.desktop' },
    selfCheck: { hasThoughtTranslator: true, hasWallpaperChannel: true, watcherInstalled: false, thoughtTranslateMode: 'off', bareAntigravityRunning: true },
  };
  for (const loc of ['en', 'de']) {
    const out = installPlugin.formatInstallSelfCheckSummary(sampleRes, { lang: loc });
    assert.equal(CJK_RE.test(out), false);
    assert.ok(out.includes('/tmp/obsidian-prism') && out.includes('warn-msg'));
  }
  assert.ok(installPlugin.formatInstallSelfCheckSummary(sampleRes, { env: { LANG: 'zh_CN.UTF-8' } }).includes('安装自检摘要'));
  assert.ok(installPlugin.formatInstallSelfCheckSummary(sampleRes, { lang: 'ja' }).includes('インストール自己診断サマリー'));
  const bilingual = installPlugin.formatInstallSelfCheckSummary(sampleRes);
  assert.ok(bilingual.includes('权限不足跳过 1 个') && bilingual.includes('skipped 1 due to permissions'));
  const macScript = installPlugin.generateMacosLauncherScript({ antigravityAppPath: '/Applications/Antigravity.app' });
  assert.equal(macScript.includes('Antigravity.app was not found in /Applications or ~/Applications.\\n\\n未在'), false);
});

// ==================== 3. v2.38 Static-Shell host-i18n ====================

test('host-i18n dictionary hygiene: 4806 exact + 466 patterns, compact JSON, engine safety, 0 private terms & safe regexes', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'vendor', 'host-i18n', 'zh-CN.json'), 'utf8');
  assert.equal(raw.includes('\n  '), false, 'zh-CN.json must be compact JSON');
  const exactKeys = Object.keys(HOST_ZH_DICT.exact || {});
  assert.equal(exactKeys.length, 4806);
  assert.equal((HOST_ZH_DICT.patterns || []).length, 466);
  assert.equal(HOST_ZH_DICT.exact['Unlock the power of agent swarms.'], '解锁智能体 Swarm 协作的强大能力。');
  assert.equal(HOST_ZH_DICT.exact['Select Environment'], '选择环境');
  assert.equal(HOST_ZH_DICT.exact['Prevent sleep'], '阻止系统休眠');
  assert.equal(HOST_ZH_DICT.exact['Instructions and tools'], '指令与工具');
  assert.equal(HOST_ZH_DICT.exact['Scroll to Top'], '滚动到顶部');

  const eng = hostI18nRuntime.createHostI18nEngine({ dict: HOST_ZH_DICT });
  assert.equal(eng.translateText('Settings'), '设置');
  assert.equal(eng.translateText('  Settings  '), '  设置  ');
  assert.equal(eng.translateText('settings'), '设置');
  assert.equal(eng.translateText('__proto__'), null);
  assert.equal(eng.translateText('constructor'), null);
  assert.equal(eng.translateText('A'.repeat(185)), null);
  assert.equal(eng.reverseText('设置'), 'Settings');
  assert.equal(eng.reverseText('5 分钟前'), '5 minutes ago');

  const privRe = /ema-persona|emoji_emma|C:\\Users\\Administrator|\/Users\/|\/home\/|\.hermes|obsidian-prism/i;
  for (const k of exactKeys) assert.equal(privRe.test(k) || privRe.test(HOST_ZH_DICT.exact[k]), false);
  const nestedRe = /\((?:[^()\\]|\\.)*[+*](?:[^()\\]|\\.)*\)[+*{]/;
  for (const p of HOST_ZH_DICT.patterns) {
    assert.equal(privRe.test(p.regex) || privRe.test(p.replacement), false);
    assert.equal(nestedRe.test(p.regex), false, `Nested quantifier ReDoS risk: ${p.regex}`);
    assert.doesNotThrow(() => new RegExp(p.regex));
  }
});

test('host-i18n v2.38 static-shell runtime: whitelisted regions, 0 pointer/click/contextmenu listeners, 0 attr mutation, data-prism-anchor & lossless destroy()', () => {
  const env = createHostI18nEnv();
  const navItems = env.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
  const navBtn = env.makeEl('button', { text: 'Settings', attrs: { title: 'Open Settings', 'aria-label': 'Settings', 'data-tooltip': 'Settings' } });
  navBtn.setAttribute('data-testid', 'settings-button');
  const list = env.makeEl('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
  const projects = env.makeEl('div', { attrs: { 'data-testid': 'section-header' } });
  projects.append(env.makeEl('span', { text: 'Projects' }));
  const projectTitle = env.makeEl('button', { attrs: { 'data-testid': 'project-header' }, text: 'Projects' });
  const chatTitle = env.makeEl('div', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: 'Conversations' });
  const secHdr = env.makeEl('div', { attrs: { 'data-testid': 'section-header' }, text: 'Conversations' });
  const menuItem = env.makeEl('button', { attrs: { 'data-testid': 'title-menu-bar-item' }, text: 'File' });
  const dlg = env.makeEl('div', { attrs: { role: 'dialog' } });
  const dlgH2 = env.makeEl('h2', { text: 'Appearance' });
  const dlgBtn = env.makeEl('button', { text: 'Save' });
  dlg.append(dlgH2, dlgBtn);
  const home = env.makeEl('div', { className: 'agy-home' });
  const homeLbl = env.makeEl('span', { text: 'Cancel' });
  home.append(homeLbl);
  const bareDiv = env.makeEl('div', { text: 'Settings' });
  list.append(projects, projectTitle, secHdr, chatTitle);
  env.body.append(navItems, list, navBtn, menuItem, dlg, home, bareDiv);

  const inst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict: HOST_ZH_DICT, mode: 'auto' });
  try {
    const st = inst.getStatus();
    assert.equal(st.active, true);
    assert.equal(st.status, 'active');
    assert.equal(st.translatedCount, 7);
    assert.equal(projects.textContent, '项目列表');
    assert.equal(secHdr.textContent, '会话列表');
    assert.equal(projectTitle.textContent, 'Projects');
    assert.equal(chatTitle.textContent, 'Conversations');
    assert.equal(env.html.getAttribute('data-ag-prism-host-i18n'), 'active');
    assert.equal(navBtn.textContent, '设置');
    assert.equal(dlgH2.textContent, HOST_ZH_DICT.exact.Appearance);
    assert.equal(dlgH2.getAttribute('data-prism-anchor'), 'appearance');
    assert.equal(bareDiv.textContent, 'Settings');
    assert.equal(navBtn.getAttribute('aria-label'), 'Settings');
    assert.equal(navBtn.getAttribute('title'), 'Open Settings');
    assert.equal(navBtn.getAttribute('data-tooltip'), 'Settings');
    assert.equal(Object.keys(navBtn).some((k) => k.startsWith('_agy')), false);
    for (const ev of ['pointerenter:true', 'pointerenter:false', 'click:true', 'click:false', 'contextmenu:true', 'contextmenu:false']) {
      assert.equal(env.docListeners.get(ev)?.size || 0, 0, `Must register 0 ${ev} listeners`);
    }
    assert.ok((env.winListeners.get('blur:false')?.size || 0) >= 1);

    inst.setMode('off');
    assert.equal(dlgH2.textContent, 'Appearance');
    assert.equal(dlgH2.getAttribute('data-prism-anchor'), null);
    inst.setMode('on');
    assert.equal(dlgH2.getAttribute('data-prism-anchor'), 'appearance');
  } finally {
    inst.destroy();
  }
  assert.equal(inst.getStatus().translatedCount, 0);
  assert.equal(env.html.getAttribute('data-ag-prism-host-i18n'), null);
  assert.equal(dlgH2.getAttribute('data-prism-anchor'), null);
  assert.equal(navBtn.textContent, 'Settings');
  assert.equal(env.winListeners.get('blur:false')?.size || 0, 0);
  assert.ok(fs.readFileSync(path.join(ROOT, 'src/channels/teardown.cjs'), 'utf8').includes('data-prism-anchor'));
  assert.ok(fs.readFileSync(path.join(ROOT, 'src/channels/channel-teardowns.cjs'), 'utf8').includes('data-prism-anchor'));
});

test('host-i18n auto-yield detection, false-yield guards & strict isolation boundaries', () => {
  const dict = { exact: { Settings: '设置', Cancel: '取消', Save: '保存', Auto: '自动', Copy: '复制' }, patterns: [] };

  // 1) All 12 external provider globals + 4 external DOM attrs trigger yield; explicit mode="on" overrides
  const providers = [
    ['__agySidebarDragFixInstalled', 'antigravity-cn-community'],
    ['__antigravityZhPatchInstalled', 'yuexps/Antigravity-Hans'],
    ['__AGY_I18N_INITIALIZED__', 'yiheng8023'],
    ['__agyI18n', '3169657175'],
    ['__antigravity_i18n_runner_active', 'renkeshui'],
    ['__ag_hanhua_engine__', 'nianshou555qiansui'],
    ['__AGY_ZHCN__', 'Ace2025001'],
    ['__antigravityZh', 'Zero-Touch'],
    ['__AG_ZH__', 'yunjuanyunshu'],
    ['__agyLocalization', 'agy-powertools'],
    ['__ANTIGRAVITY_CN__', 'generic-external'],
    ['__I18N_PATCHED__', 'generic-external'],
  ];
  for (const [flag, expectedProvider] of providers) {
    const env = createHostI18nEnv();
    env.win[flag] = true;
    const nav = env.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
    const btn = env.makeEl('button', { text: 'Settings' });
    nav.append(btn);
    env.body.append(nav);
    const inst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict, mode: 'auto' });
    assert.equal(inst.getStatus().status, 'yielded');
    assert.equal(inst.getStatus().detectedProvider, expectedProvider);
    inst.destroy();
    const onInst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict, mode: 'on' });
    assert.equal(onInst.getStatus().status, 'active');
    assert.equal(btn.textContent, '设置');
    onInst.destroy();
  }
  for (const extAttr of ['data-agy-i18n', 'data-ag-cn', 'data-i18n-patched', 'data-translated']) {
    const env = createHostI18nEnv();
    env.body.append(env.makeEl('div', { attrs: { [extAttr]: '1' } }));
    const inst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict, mode: 'auto' });
    assert.equal(inst.getStatus().status, 'yielded');
    inst.destroy();
  }

  // 2) >=3 Chinese chrome anchors yield; sidebar Chinese history/project/tabs/title do NOT false-yield
  const envChrome = createHostI18nEnv();
  const navC = envChrome.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
  navC.append(envChrome.makeEl('button', { text: '偏好设置' }), envChrome.makeEl('button', { text: '新建对话' }), envChrome.makeEl('button', { text: '自动化' }));
  envChrome.body.append(navC);
  const instC = hostI18nRuntime.mountHostI18n({ root: envChrome.win, doc: envChrome.doc, dict, mode: 'auto' });
  assert.equal(instC.getStatus().reason, 'external-ui-zh');
  instC.destroy();

  const envHist = createHostI18nEnv();
  envHist.head.append(envHist.makeEl('title', { text: '修复前端架构问题 - Antigravity' }));
  const convList = envHist.makeEl('div', { attrs: { 'data-testid': 'conversation-list-sidebar' } });
  for (const t of ['修复登录逻辑', '优化构建性能', '重构路由系统', '自动模型测试']) {
    convList.append(envHist.makeEl('button', { attrs: { 'data-testid': 'conversation-row-sidebar' }, text: t }));
  }
  const navH = envHist.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
  const navHBtn = envHist.makeEl('button', { text: 'Settings' });
  navH.append(navHBtn);
  envHist.body.append(convList, navH);
  const instH = hostI18nRuntime.mountHostI18n({ root: envHist.win, doc: envHist.doc, dict, mode: 'auto' });
  assert.equal(instH.getStatus().status, 'active');
  assert.equal(navHBtn.textContent, '设置');
  instH.destroy();

  // 3) Strict isolation boundaries
  const envIso = createHostI18nEnv();
  const dlg = envIso.makeEl('div', { attrs: { role: 'dialog' } });
  const safeBtn = envIso.makeEl('button', { text: 'Save' });
  const protectedNodes = [
    envIso.makeEl('div', { id: 'ag-cs-settings-sec', text: 'Settings' }),
    envIso.makeEl('div', { className: 'ag-prism-panel', text: 'Save' }),
    envIso.makeEl('div', { attrs: { 'data-ag-prism-ui': '1' }, text: 'Copy' }),
    envIso.makeEl('div', { id: 'ag-usage-monitor-capsule', text: 'Settings' }),
    envIso.makeEl('div', { className: 'ces-panel', text: 'Settings' }),
    envIso.makeEl('code', { text: 'Settings' }),
    envIso.makeEl('pre', { text: 'Save' }),
    envIso.makeEl('div', { className: 'monaco-editor', text: 'Copy' }),
    envIso.makeEl('div', { attrs: { contenteditable: 'true' }, text: 'Settings' }),
    envIso.makeEl('span', { attrs: { 'data-uri': 'file:///tmp/a.ts' }, text: 'Settings' }),
  ];
  dlg.append(...protectedNodes, safeBtn);
  const overlays = [
    envIso.makeEl('div', { className: 'agy-overlay', attrs: { role: 'dialog' }, text: 'Settings' }),
    envIso.makeEl('div', { attrs: { 'data-hover-card-popup': '', role: 'dialog' }, text: 'Settings' }),
    envIso.makeEl('div', { attrs: { role: 'menu' }, text: 'Copy' }),
    envIso.makeEl('div', { attrs: { role: 'tooltip' }, text: 'Settings' }),
    envIso.makeEl('div', { attrs: { 'data-testid': 'model-selector-panel' }, text: 'Auto' }),
    envIso.makeEl('div', { attrs: { 'data-testid': 'conversation-view' }, text: 'Settings' }),
    envIso.makeEl('div', { attrs: { 'data-testid': 'commentable-content' }, text: 'Settings' }),
  ];
  envIso.body.append(dlg, ...overlays);
  const instIso = hostI18nRuntime.mountHostI18n({ root: envIso.win, doc: envIso.doc, dict, mode: 'on' });
  try {
    assert.equal(safeBtn.textContent, '保存');
    for (const n of [...protectedNodes, ...overlays]) {
      assert.equal(CJK_RE.test(n.textContent), false, `Protected boundary leaked translation: ${n.textContent}`);
    }
  } finally {
    instIso.destroy();
  }
});

test('host-i18n 0fps hibernation via __agPrismDomBus, detached node pruning & React 19 multi-HostText safety', () => {
  // 1) 0fps hibernation on hidden/blur & resume on visible/focus + detached node pruning
  const env = createHostI18nEnv(1000);
  const dict = { exact: { Settings: '设置', Save: '保存', Cancel: '取消' }, patterns: [] };
  const busSubs = [];
  let busUnsub = false;
  env.win.__agPrismDomBus = {
    subscribe(name, cb, opts) { busSubs.push({ name, cb, opts }); return () => { busUnsub = true; }; },
  };
  const nav = env.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
  const btn1 = env.makeEl('button', { text: 'Settings' });
  nav.append(btn1);
  env.body.append(nav);

  const inst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict, mode: 'on' });
  try {
    assert.equal(btn1.textContent, '设置');
    assert.equal(busSubs[0].opts?.throttleMs, 350);
    assert.equal(busSubs[0].opts.priority, 'low');

    env.doc.hidden = true;
    env.doc.dispatchEvent({ type: 'visibilitychange' });
    const btn2 = env.makeEl('button', { text: 'Save' });
    nav.append(btn2);
    busSubs[0].cb();
    env.advanceTime(100);
    assert.equal(btn2.textContent, 'Save');

    env.doc.hidden = false;
    env.doc.dispatchEvent({ type: 'visibilitychange' });
    env.advanceTime(32);
    assert.equal(btn2.textContent, '保存');

    env.win.dispatchEvent({ type: 'blur' });
    const btn3 = env.makeEl('button', { text: 'Cancel' });
    nav.append(btn3);
    busSubs[0].cb();
    env.advanceTime(100);
    assert.equal(btn3.textContent, 'Cancel');
    env.win.dispatchEvent({ type: 'focus' });
    env.advanceTime(32);
    assert.equal(btn3.textContent, '取消');

    btn2.firstChild.nodeValue = 'Cancel';
    busSubs[0].cb();
    env.advanceTime(32);
    assert.equal(btn2.textContent, '取消');
    btn3.firstChild.nodeValue = 'New host value';
    busSubs[0].cb();
    env.advanceTime(32);
    // Detach btn1 -> pruned from translatedCount
    btn1.isConnected = false;
    btn1.firstChild.isConnected = false;
    busSubs[0].cb();
    env.advanceTime(32);
    assert.equal(inst.getStatus().translatedCount, 1);
    btn3.firstChild.nodeValue = 'Still owned by host';
  } finally {
    inst.destroy();
  }
  assert.equal(nav.children[1].textContent, 'Cancel');
  assert.equal(nav.children[2].textContent, 'Still owned by host');
  assert.equal(busUnsub, true);

  // 2) React 19 multi-HostText interpolation updates cleanly without tearing sibling text nodes
  const envR = createHostI18nEnv(1000);
  const resetDiv = envR.makeEl('div');
  const r1 = envR.makeText('Resets in ');
  const r2 = envR.makeText('5');
  const r3 = envR.makeText(' minutes');
  resetDiv.append(r1, r2, r3);
  envR.body.append(resetDiv);
  const instR = hostI18nRuntime.mountHostI18n({ root: envR.win, doc: envR.doc, dict: HOST_ZH_DICT, mode: 'on' });
  try {
    r2.nodeValue = '4';
    envR.advanceTime(50);
    assert.equal(r2.nodeValue, '4');
    assert.equal(resetDiv.textContent.includes('5 分钟后重置4'), false);
  } finally {
    instR.destroy();
  }
  assert.equal(r1.nodeValue, 'Resets in ');
  assert.equal(r2.nodeValue, '4');
});

test('host-i18n Channel 4 gating, POSIX/Windows locale priority, subframe/non-host/live-cfg guards, PR #50 daemon heal & off-mode reverse restore + ReDoS', async () => {
  // 1) Main bundle excludes Ch4 runtime & dict; shouldEnableHostI18n gating
  const mainExpr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  assert.equal(mainExpr.includes('mountHostI18n'), false);
  assert.equal(mainExpr.includes('浏览器子智能体已被您的管理员禁用'), false);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'off', language: 'en' }), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'on', language: 'en' }), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'zh-CN' }), true);
  assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'en' }), false);
  assert.equal(cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'en' }), '');
  assert.equal(cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'auto' }, 'en-US'), '');

  // 2) Channel 4 VM end-to-end + subframe, foreign localhost & live localStorage English override
  const ch4Expr = cdp.buildHostI18nExpression({ hostLocalization: 'auto', language: 'zh-CN' });
  const envOk = createHostI18nEnv();
  const nav = envOk.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
  const btn = envOk.makeEl('button', { text: 'Settings' });
  nav.append(btn);
  envOk.body.append(nav);
  envOk.win.window = envOk.win;
  envOk.win.globalThis = envOk.win;
  const sbOk = { window: envOk.win, globalThis: envOk.win, document: envOk.doc, MutationObserver: envOk.win.MutationObserver, setTimeout: envOk.setTimeoutFn, clearTimeout: envOk.clearTimeoutFn };
  assert.equal(vm.runInNewContext(ch4Expr, sbOk).status, 'active');
  assert.equal(btn.textContent, '设置');
  vm.runInNewContext(cdp.HOST_I18N_REMOVE_EXPRESSION, sbOk);
  assert.equal(btn.textContent, 'Settings');

  const subEnv = createHostI18nEnv();
  const subWin = { ...subEnv.win, top: {} };
  subWin.self = subWin;
  subWin.window = subWin;
  assert.equal(vm.runInNewContext(ch4Expr, { window: subWin, globalThis: subWin, document: subEnv.doc, MutationObserver: subEnv.win.MutationObserver }).status, 'skipped-subframe');

  const foreignEnv = createHostI18nEnv();
  foreignEnv.win.location.href = 'http://127.0.0.1:3000/';
  foreignEnv.win.window = foreignEnv.win; foreignEnv.win.self = foreignEnv.win; foreignEnv.win.top = foreignEnv.win;
  assert.equal(vm.runInNewContext(ch4Expr, { window: foreignEnv.win, globalThis: foreignEnv.win, document: foreignEnv.doc, MutationObserver: foreignEnv.win.MutationObserver }).status, 'skipped-non-host');

  const liveEn = createHostI18nEnv();
  liveEn.win.window = liveEn.win; liveEn.win.self = liveEn.win; liveEn.win.top = liveEn.win;
  liveEn.win.__agPrism = { getState: () => ({ cfg: { hostLocalization: 'auto', language: 'en' } }) };
  const liveRes = vm.runInNewContext(ch4Expr, { window: liveEn.win, globalThis: liveEn.win, document: liveEn.doc, MutationObserver: liveEn.win.MutationObserver });
  assert.equal(liveRes.skippedByLiveCfg, true);

  // 3) POSIX LANG / LC_ALL=C.UTF-8 & Windows UI Display Language priority + buildConfigRefreshExpression + PrismDaemon skippedByLiveCfg guard
  const prevEnv = { LC_ALL: process.env.LC_ALL, LC_MESSAGES: process.env.LC_MESSAGES, LANG: process.env.LANG };
  const origIntl = Intl.DateTimeFormat;
  try {
    process.env.LC_ALL = 'C.UTF-8';
    process.env.LC_MESSAGES = 'POSIX';
    process.env.LANG = 'C';
    Intl.DateTimeFormat = function () { return { resolvedOptions: () => ({ locale: 'zh-CN' }) }; };
    cdp._setWindowsUiLocaleReaderForTest(() => '');
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), true);

    cdp._setWindowsUiLocaleReaderForTest(() => 'en-US');
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), false);
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'off', language: 'auto' }), true);
    assert.equal(cdp.buildRelaunchDialogCopy('auto').relaunchBtn, 'Relaunch Now');

    cdp._setWindowsUiLocaleReaderForTest(() => 'zh-Hans-CN');
    assert.equal(cdp.shouldEnableHostI18n({ hostLocalization: 'auto', language: 'auto' }), true);
    assert.equal(cdp.buildRelaunchDialogCopy('auto').relaunchBtn, '立即重开');

    const runRefresh = (cfg, navObj) => {
      const calls = [];
      const refExpr = cdp.buildConfigRefreshExpression(cfg);
      const hash = refExpr.match(/"codeHash":"([^"]+)"/)[1];
      const sb = {
        navigator: navObj,
        document: { documentElement: { setAttribute() {}, removeAttribute() {} }, querySelectorAll: () => [] },
        __agPrism: { version: cdp.PLUGIN_VERSION, codeHash: hash, refreshConfig: () => true, getState: () => ({ cfg }) },
        __agPrismHostI18n: { setMode: (m) => calls.push(['setMode', m]), destroy: () => calls.push(['destroy']) },
      };
      sb.window = sb; sb.globalThis = sb;
      assert.equal(vm.runInNewContext(refExpr, sb).refreshed, true);
      return calls;
    };
    assert.deepEqual(runRefresh({ ...cdp.DEFAULT_CONFIG, hostLocalization: 'off', language: 'auto' }, { language: 'en-US', languages: ['en-US'] }), [['setMode', 'off']]);
    assert.deepEqual(runRefresh({ ...cdp.DEFAULT_CONFIG, hostLocalization: 'auto', language: 'auto' }, { language: 'zh-CN', languages: ['en-US', 'zh-CN'] }), [['destroy']]);

    // PrismDaemon skippedByLiveCfg anti-churn
    let evalCount = 0;
    let currentCfg = { ...cdp.DEFAULT_CONFIG, hostLocalization: 'auto', language: 'auto', omniModule: 'off', thoughtTranslate: 'off', mascot: 'off', homeLayout: 'off', homeMode: 'off' };
    const daemon = new PrismDaemon({ rootDir: ROOT, silent: true, enableStorageGuardTimer: false, enableAutoUpdateTimer: false });
    daemon.cdp = { ...cdp, readConfig: () => ({ ...currentCfg }), shouldEnableHostI18n: () => true, buildHostI18nExpression: () => '(() => ({ ok: true, status: "off", skippedByLiveCfg: true }))()' };
    daemon.injectExpr = '(() => ({ ok: true }))()';
    daemon.hostI18nExpr = '(() => ({ ok: true, status: "off", skippedByLiveCfg: true }))()';
    const entry = {
      wsUrl: 'ws://skip', pageId: 'p1', url: 'vscode-file://vscode-app/workbench.html', title: 'Antigravity',
      mainFrameId: 'MAIN', contextFrames: new Map(), isolatedHostI18nPaused: false, isolatedHostI18nNoExtCtxs: new Set(),
      scriptId: 'm1', hostI18nScriptId: 'hi-1', hostI18nMounted: false, hostI18nSkippedByLiveCfg: false, lastHostI18nSig: '', lastHostI18nScriptSig: 'auto:auto',
      inlineDiffSkipped: true, wallpaperSkipped: true, suggesterSkipped: true,
      session: {
        closed: false,
        send: async (m) => (m === 'Page.addScriptToEvaluateOnNewDocument' ? { identifier: 'hi-2' } : {}),
        evaluate: async (expr) => {
          if (expr.includes('hasHostI18n')) return { ready: true, isHostDom: true, hasStyle: true, hasRuntime: true, hasHostI18n: false, codeHash: '', href: 'vscode-file://vscode-app/workbench.html' };
          if (expr.includes('off-enforced')) return { ok: true, status: 'off-enforced' };
          if (expr === daemon.hostI18nExpr) { evalCount += 1; return { ok: true, status: 'off', skippedByLiveCfg: true }; }
          return { ok: true };
        },
      },
    };
    await daemon._verifyAndHealEntryUnlocked(entry);
    await daemon._verifyAndHealEntryUnlocked(entry);
    assert.equal(evalCount, 1, 'Repeated checks under same skippedByLiveCfg sig must not churn');
    currentCfg = { ...currentCfg, hostLocalization: 'off' };
    daemon.hostI18nExpr = '(() => ({ ok: true, status: "off-enforced" }))()';
    await daemon._verifyAndHealEntryUnlocked(entry);
    assert.equal(entry.hostI18nMounted, true);
  } finally {
    Intl.DateTimeFormat = origIntl;
    cdp._setWindowsUiLocaleReaderForTest(null);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }

  // 4) settings-panel hostLocalization yield hint (shown only when mode=auto) + session-heal checks
  for (const [mode, expectHint] of [['auto', true], ['off', false]]) {
    const sEnv = createHostI18nEnv();
    const dlg = sEnv.makeEl('div', { attrs: { role: 'dialog' } });
    const p = sEnv.makeEl('div', { className: 'p-6' });
    p.append(sEnv.makeEl('h2', { text: 'Appearance' }), sEnv.makeEl('div', { className: 'space-y-2' }));
    dlg.append(p);
    sEnv.body.append(dlg);
    sEnv.html.setAttribute('data-ag-prism-host-i18n', 'yielded');
    const origDoc = globalThis.document;
    globalThis.document = sEnv.doc;
    try {
      settingsPanel.mountOrSyncSettingsSection({
        version: cdp.PLUGIN_VERSION,
        getLang: () => 'zh-CN',
        uiText: (l) => i18nLocales.getUiStrings(l),
        isZh: () => true,
        i18nCore,
        formatSettingsSummary: () => 'summary',
        resolveSettingRowActiveValue: (k) => (k === 'hostLocalization' ? mode : undefined),
        isSettingButtonMatch: (_k, vJson, cur) => vJson === JSON.stringify(cur),
        saveSetting() {},
        saveSettingsBatch() {},
        getThoughtTranslateMode: () => 'off',
        handledGroupClicks: new WeakSet(),
        runSettingsGroupGlide() {},
        runGuardedMut: (fn) => fn(),
      });
      sEnv.doc.getElementById('ag-cs-settings-sec')?.__ensureFoldBody?.();
    } finally {
      globalThis.document = origDoc;
    }
    const desc = sEnv.doc.querySelector('[data-ag-cs-row="hostLocalization"] [data-k="d"]').textContent;
    assert.equal(desc.includes('自动礼让'), expectHint);
  }
  const healSrc = fs.readFileSync(path.join(ROOT, 'src/daemon/session-heal.mjs'), 'utf8') + fs.readFileSync(path.join(ROOT, 'src/daemon/session-heal-channels.mjs'), 'utf8');
  assert.ok(healSrc.includes('!probe.hasHostI18n || !entry.hostI18nScriptId') && healSrc.includes('if (evalRes && evalRes.ok)'));

  // 5) off-mode reverse English restore + MODEL_PANEL_RULES ReDoS hardening
  const revEnv = createHostI18nEnv();
  const rNav = revEnv.makeEl('div', { attrs: { 'data-testid': 'sidebar-navigation-items' } });
  const zhBtn = revEnv.makeEl('button', { text: '设置' });
  const zhTime = revEnv.makeEl('span', { text: '5 分钟前' });
  rNav.append(zhBtn, zhTime);
  const prismSec = revEnv.makeEl('div', { id: 'ag-cs-settings-sec', text: '设置' });
  const convView = revEnv.makeEl('div', { attrs: { 'data-testid': 'conversation-view' }, text: '设置' });
  revEnv.body.append(rNav, prismSec, convView);
  const revInst = hostI18nRuntime.mountHostI18n({ root: revEnv.win, doc: revEnv.doc, dict: HOST_ZH_DICT, mode: 'off' });
  try {
    assert.equal(revInst.getStatus().status, 'off-enforced');
    assert.equal(zhBtn.textContent, 'Settings');
    assert.equal(zhTime.textContent, '5 minutes ago');
    assert.equal(prismSec.textContent, '设置');
    assert.equal(convView.textContent, '设置');
    assert.equal(revInst.setMode('on').status, 'active');
    assert.equal(zhBtn.textContent, '设置');
  } finally {
    revInst.destroy();
  }

  const rules = revPack.MODEL_PANEL_RULES;
  for (const okText of ['Model', 'Leaving Soon', '查看用量明细', '5h limit', '65% left', 'Resets in 5d 23h', '5 天 23 小时后重置']) {
    assert.equal(rules.isSafeText(okText), true);
  }
  for (const badText of ['Gemini 4 Argon', 'Claude Opus 5.5', 'Save', 'Settings', `Resets in ${'1'.repeat(255)}`]) {
    assert.equal(rules.isSafeText(badText), false);
  }
  for (const input of [`a${' '.repeat(50000)}b`, `${'1天'.repeat(25000)}x`, `use ${' '.repeat(50000)}for better quality`]) {
    const t0 = performance.now();
    assert.equal(rules.isSafeText(input), false);
    assert.equal(rules.safeRe.test(input), false);
    assert.ok(performance.now() - t0 < 10);
  }
});

test('v2.43 native localization yields in auto mode and allows explicit translation', () => {
  for (const lang of ['zh-CN', 'zh-TW', 'ja', 'de', 'ko', 'fr', '']) {
    const env = createHostI18nEnv();
    env.html.lang = lang;
    if (!lang) env.body.append(env.makeEl('div', { attrs: { 'data-testid': 'auto-locale-butter-bar' } }));
    const btn = env.makeEl('button', { attrs: { 'data-testid': 'settings-button' }, text: 'Settings' });
    env.body.append(btn);
    assert.deepEqual(hostI18nRuntime.detectExternalLocalization(env.win, env.doc), {
      detected: true, provider: 'native-host-i18n', reason: 'native-host-i18n',
    });
    const inst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict: HOST_ZH_DICT, mode: 'auto' });
    try {
      assert.equal(inst.getStatus().detectedProvider, 'native-host-i18n');
      assert.equal(inst.getStatus().yielded, true);
      assert.equal(inst.getStatus().translatedCount, 0);
      assert.equal(btn.textContent, 'Settings');
      assert.equal(inst.setMode('on').active, true);
      assert.equal(btn.textContent, '设置');
    } finally { inst.destroy(); }
  }
  for (const lang of ['', 'en', 'EN-US', 'en-GB', 'ja']) {
    const env = createHostI18nEnv();
    env.html.setAttribute('lang', lang);
    if (lang === 'ja') env.html.setAttribute('data-ag-prism-lang-owned', '1');
    assert.equal(hostI18nRuntime.detectExternalLocalization(env.win, env.doc).detected, false);
  }
});

test('native locale bar mounted after boot stops auto translation without overwriting host updates', () => {
  const env = createHostI18nEnv();
  const btn = env.makeEl('button', { attrs: { 'data-testid': 'settings-button' }, text: 'Settings' });
  env.body.append(btn);
  const inst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict: HOST_ZH_DICT, mode: 'auto' });
  try {
    assert.equal(btn.textContent, '设置');
    btn.firstChild.nodeValue = 'Einstellungen';
    env.body.append(env.makeEl('div', { attrs: { 'data-testid': 'auto-locale-butter-bar' } }));
    env.advanceTime(100);
    assert.equal(inst.getStatus().reason, 'native-host-i18n');
    assert.equal(btn.textContent, 'Einstellungen');
  } finally { inst.destroy(); }
});

test('late html lang alone yields only after Prism ownership clears, with or without the DOM bus', () => {
  for (const useBus of [false, true]) for (const owned of [false, true]) {
    const env = createHostI18nEnv();
    if (useBus) {
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/runtime/dom-bus.js'), 'utf8'), env.win);
    }
    const bus = env.win.__agPrismDomBus;
    const btn = env.makeEl('button', { attrs: { 'data-testid': 'settings-button' }, text: 'Settings' });
    env.body.append(btn);
    const inst = hostI18nRuntime.mountHostI18n({ root: env.win, doc: env.doc, dict: HOST_ZH_DICT, mode: 'auto' });
    try {
      assert.equal(btn.textContent, '设置');
      if (owned) env.html.setAttribute('data-ag-prism-lang-owned', '1');
      env.html.setAttribute('lang', 'ja');
      env.advanceTime(100);
      if (owned) {
        assert.equal(inst.getStatus().active, true);
        assert.equal(btn.textContent, '设置');
        env.html.removeAttribute('data-ag-prism-lang-owned');
        env.advanceTime(100);
      }
      assert.equal(inst.getStatus().reason, 'native-host-i18n');
      assert.equal(btn.textContent, 'Settings');
      if (useBus) assert.equal(bus.getDebugState().subscriberCount, 0);
      assert.ok(env.observerInstances.every(obs => !obs.connected));
    } finally { inst.destroy(); bus?.dispose(); }
  }
});
