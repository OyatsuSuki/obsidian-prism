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

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const cdp = require(path.join(ROOT, 'cdp.js'));
const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
const telemetryBar = require(path.join(ROOT, 'vendor/pulse-dashboard/telemetry-bar.js'));
const serviceLocale = require(path.join(ROOT, 'src/utils/service-locale.cjs'));
const messagesCore = require(path.join(ROOT, 'src/utils/service-messages-core.cjs'));
const messagesStorage = require(path.join(ROOT, 'src/utils/service-messages-storage.cjs'));
const installSummaryI18n = require(path.join(ROOT, 'src/utils/install-summary-i18n.cjs'));
const installPlugin = require(path.join(ROOT, 'tools/install-plugin.cjs'));

const CANONICAL_4 = ['zh-CN', 'en', 'ja', 'de'];
const NON_CJK = ['en', 'de'];
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;

function createPrismEnv(initialTime = 1000) {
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
  assert.equal(i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle), null, 'Prism must leave host DOM translation to Antigravity');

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

  // Exercise the compiled runtime, settings and dashboard with a controlled DOM clock.
  const ch9Expr = cdp.buildSettingsChannelExpression();
  const runRuntime = (cfgOverride, navObj, { lang, owned, changes = [], beforeSettings = false, locales, hiddenChanges, withoutCore, refreshLanguage } = {}) => {
    const env = createPrismEnv();
    if (lang) env.html.setAttribute('lang', lang);
    if (owned) env.html.setAttribute('data-ag-prism-lang-owned', '1');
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
      requestAnimationFrame: env.win.requestAnimationFrame,
      cancelAnimationFrame: env.win.cancelAnimationFrame,
      setTimeout: env.setTimeoutFn,
      clearTimeout: env.clearTimeoutFn,
      setInterval: () => 1,
      clearInterval: () => {},
      performance: { now: () => Date.now() },
      Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
    };
    sb.window = sb;
    sb.globalThis = sb;
    env.doc.defaultView = sb;

    const cfg = { ...cdp.DEFAULT_CONFIG, ...(cfgOverride || {}) };
    if (withoutCore) Object.defineProperty(sb, '__agCsI18nCore', { get: () => undefined, set() {} });
    if (locales) sb.__agCsLocales = locales;
    assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cfg), sb).status, 'ok');
    if (locales?.__isLiteShim) assert.notEqual(sb.__agCsLocales, locales);
    else if (locales) assert.equal(sb.__agCsLocales, locales);
    vm.runInNewContext(cdp.buildHomeStudioChannelExpression(cfg), sb);
    if (!beforeSettings) vm.runInNewContext(ch9Expr, sb);
    const sec = env.doc.getElementById('ag-cs-settings-sec');
    sec?.__ensureFoldBody?.();
    if (hiddenChanges) {
      const initial = env.html.getAttribute('data-ag-cs-lang');
      env.doc.hidden = true;
      env.doc.dispatchEvent({ type: 'visibilitychange' });
      for (const next of hiddenChanges) {
        env.html.setAttribute('lang', next);
        env.advanceTime(100);
        assert.equal(env.html.getAttribute('data-ag-cs-lang'), initial);
      }
      env.doc.hidden = false;
      env.doc.dispatchEvent({ type: 'visibilitychange' });
      env.advanceTime(100);
      assert.equal(env.html.getAttribute('data-ag-cs-lang'), 'en');
      sb.__agPrism.sync();
      assert.equal(env.html.getAttribute('data-ag-cs-lang'), 'en');
    }
    for (const [next, expected] of changes) {
      env.html.setAttribute('lang', next);
      env.advanceTime(100);
      assert.equal(env.html.getAttribute('data-ag-cs-lang'), expected, 'native lang changed to ' + next);
      assert.equal(env.html.getAttribute('lang'), next);
      if (!beforeSettings) assert.equal(env.doc.getElementById('ag-cs-settings-sec')?.getAttribute('data-ag-cs-lang'), expected);
      const copy = i18nLocales.getUiStrings(expected);
      assert.equal(home.querySelector('.ag-cs-home-tab[data-tab="overview"]')?.textContent, copy.tabOverview);
      assert.equal(sb.__agCsLocales.getUiStrings(expected).tabOverview, copy.tabOverview);
      assert.equal(sb.__agCsLocales.getUiStrings(expected).studioPlaceholder, copy.studioPlaceholder);
    }
    if (locales?.__isLiteShim) {
      sb.__agPrism.refreshConfig({ __uiSlice: { byLang: { ja: { optWarm: 'updated' } } } });
      const merged = sb.__agCsLocales.getUiStrings('ja');
      assert.equal(merged.optWarm, 'updated');
      assert.equal(merged.studioPlaceholder, i18nLocales.getUiStrings('ja').studioPlaceholder);
      assert.equal(merged.tabOverview, i18nLocales.getUiStrings('ja').tabOverview);
    }
    if (refreshLanguage) sb.__agPrism.refreshConfig({ language: refreshLanguage });
    const out = {
      langAttr: env.html.getAttribute('data-ag-cs-lang'),
      hasCjkAttr: env.html.hasAttribute('data-ag-cs-cjk'),
      langTitle: sec?.querySelector('[data-ag-cs-row="language"] [data-k="t"]')?.textContent || '',
      overviewTab: home.querySelector('.ag-cs-home-tab[data-tab="overview"]')?.textContent || '',
    };
    sb.__agPrism?.destroy?.();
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

  const nav = { language: 'de-DE' };
  for (const [lang, expected] of [['en', 'de'], ['en-US', 'de'], ['fr', 'de'], ['zh-TW', 'zh-CN'], ['ja', 'ja'], ['de', 'de']]) {
    assert.equal(runRuntime(null, nav, { lang }).langAttr, expected);
  }
  assert.equal(runRuntime(null, nav, { lang: 'ja', owned: true }).langAttr, 'de');
  runRuntime({ language: 'auto' }, nav, { lang: 'en', changes: [['ja', 'ja'], ['zh-CN', 'zh-CN'], ['en', 'en']] });
  runRuntime(null, nav, { lang: 'en', beforeSettings: true, changes: [['ja', 'ja'], ['zh-CN', 'zh-CN'], ['de', 'de']] });
  runRuntime({ language: 'en' }, nav, { lang: 'de', changes: [['ja', 'en']] });

  for (const lang of [undefined, 'en']) runRuntime(null, nav, { lang, changes: [['en', 'de']] });
  runRuntime(null, nav, { lang: 'en', changes: [['ja', 'ja'], ['en', 'en']] });
  runRuntime(null, nav, { lang: 'ja', hiddenChanges: ['en'] });
  runRuntime(null, nav, { lang: 'en', hiddenChanges: ['ja', 'en'] });
  runRuntime({ language: 'zh-CN' }, nav, { lang: 'ja', changes: [['en', 'zh-CN'], ['de', 'zh-CN']] });
  const backToAuto = runRuntime({ language: 'zh-CN' }, nav, {
    lang: 'en', changes: [['ja', 'zh-CN'], ['en', 'zh-CN']], refreshLanguage: 'auto',
  });
  const legacy = runRuntime(null, nav, { withoutCore: true, beforeSettings: true, refreshLanguage: 'jp' });
  assert.equal(backToAuto.langAttr, 'en');
  assert.equal(legacy.langAttr, 'ja');
  const stale = { __isLiteShim: true, getUiStrings: () => i18nLocales.getUiStrings('en') };
  runRuntime(null, { language: 'en-US' }, { beforeSettings: true, locales: stale, changes: [['ja', 'ja']] });
  for (const marker of [{ __isFullLocales: true }, { UI_TABLE: {} }]) {
    runRuntime(null, nav, { beforeSettings: true, locales: { ...marker, getUiStrings: i18nLocales.getUiStrings } });
  }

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

test('Prism respects POSIX and Windows display language priority for relaunch dialogs', () => {
  const prevEnv = { LC_ALL: process.env.LC_ALL, LC_MESSAGES: process.env.LC_MESSAGES, LANG: process.env.LANG };
  const origIntl = Intl.DateTimeFormat;
  try {
    process.env.LC_ALL = 'C.UTF-8';
    process.env.LC_MESSAGES = 'POSIX';
    process.env.LANG = 'C';
    Intl.DateTimeFormat = function () { return { resolvedOptions: () => ({ locale: 'zh-CN' }) }; };
    cdp._setWindowsUiLocaleReaderForTest(() => '');
    assert.equal(cdp.resolveSystemLangNode(), 'zh-CN');

    cdp._setWindowsUiLocaleReaderForTest(() => 'en-US');
    assert.equal(cdp.resolveSystemLangNode(), 'en');
    assert.equal(cdp.buildRelaunchDialogCopy('auto').relaunchBtn, 'Relaunch Now');

    cdp._setWindowsUiLocaleReaderForTest(() => 'zh-Hans-CN');
    assert.equal(cdp.resolveSystemLangNode(), 'zh-CN');
    assert.equal(cdp.buildRelaunchDialogCopy('auto').relaunchBtn, '立即重开');
  } finally {
    Intl.DateTimeFormat = origIntl;
    cdp._setWindowsUiLocaleReaderForTest(null);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});
