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
const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
const motionEngine = require(path.join(ROOT, 'src/frontend/motion-engine.js'));
const rmGuard = require(path.join(ROOT, 'src/runtime/reduced-motion-guard.js'));
const fontCustomizer = require(path.join(ROOT, 'src/runtime/font-customizer.js'));
const telemetryMod = require(path.join(ROOT, 'vendor/pulse-dashboard/telemetry-bar.js'));
const sliderCoexist = require(path.join(ROOT, 'vendor/effort-slider/slider-coexist.js'));
const upstreamSlider = require(path.join(ROOT, 'vendor/effort-slider/upstream-client.js'));
const { PrismDaemon } = await import('../sidecars/daemon/main.mjs');

/**
 * Unified zero-dependency MiniDOM harness shared across settings-panel, font/reduced-motion,
 * canvas-detach perf, multi-card layout, and footer-metrics tests.
 */
function createSettingsHarness({
  theme = 'dark',
  open = true,
  heading = 'Appearance',
  htmlAttrs = {},
} = {}) {
  let fakeNow = 1000;
  let canvasRectCalls = 0;
  const winListeners = new Map();
  const docListeners = new Map();
  const moInstances = [];
  const canvasBindOpts = [];
  const clipboardWrites = [];

  const storeMap = new Map(open ? [['ag-prism:settings-open', '1']] : []);
  const localStorage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k),
  };

  function matchSingle(el, raw) {
    if (!el || el.nodeType !== 1) return false;
    let rem = String(raw || '').trim();
    if (!rem) return false;
    if (rem.startsWith('#')) return el.id === rem.slice(1);
    const tm = rem.match(/^[a-zA-Z0-9-]+/);
    if (tm) {
      if (el.tagName !== tm[0].toUpperCase()) return false;
      rem = rem.slice(tm[0].length);
    }
    for (const cm of rem.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!el.classList.contains(cm[1])) return false;
    }
    for (const am of rem.matchAll(/\[([^\]=]+)(?:=["']?([^"'\]]*)["']?)?\]/g)) {
      if (!el.hasAttribute(am[1])) return false;
      if (am[2] !== undefined && el.getAttribute(am[1]) !== am[2]) return false;
    }
    return true;
  }

  function matchChain(el, selList) {
    return String(selList || '')
      .split(',')
      .some((raw) => {
        const parts = raw.trim().split(/\s+/).filter(Boolean);
        if (!parts.length) return false;
        let cur = el;
        for (let i = parts.length - 1; i >= 0; i--) {
          if (!cur) return false;
          if (i === parts.length - 1) {
            if (!matchSingle(cur, parts[i])) return false;
            cur = cur.parentElement;
          } else {
            while (cur && !matchSingle(cur, parts[i])) cur = cur.parentElement;
            if (!cur) return false;
            cur = cur.parentElement;
          }
        }
        return true;
      });
  }

  const noopCtx2d = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    save() {},
    restore() {},
    translate() {},
    scale() {},
    rotate() {},
    setTransform() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    roundRect() {},
    clip() {},
    fill() {},
    stroke() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };

  function makeEl(tag, ownerDoc) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const children = [];
    let text = '';
    const style = {
      setProperty(k, v) {
        style[k] = String(v);
      },
      removeProperty(k) {
        delete style[k];
      },
      getPropertyValue(k) {
        return style[k] || '';
      },
    };
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      ownerDocument: ownerDoc,
      parentNode: null,
      parentElement: null,
      shadowRoot: null,
      children,
      childNodes: children,
      hidden: false,
      disabled: false,
      open: false,
      value: '',
      files: null,
      innerHTML: '',
      dataset: {},
      width: tag === 'canvas' ? 640 : 0,
      height: tag === 'canvas' ? 360 : 0,
      style,
      classList: {
        contains: (c) => classes.has(c),
        add: (...cs) => {
          for (const c of cs) if (c) classes.add(c);
          attrs.set('class', [...classes].join(' '));
        },
        remove: (...cs) => {
          for (const c of cs) classes.delete(c);
          attrs.set('class', [...classes].join(' '));
        },
        toggle: (c, force) => {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c);
          else classes.delete(c);
          attrs.set('class', [...classes].join(' '));
          return on;
        },
      },
      get id() {
        return attrs.get('id') || '';
      },
      set id(v) {
        if (v) attrs.set('id', String(v));
        else attrs.delete('id');
      },
      get className() {
        return [...classes].join(' ');
      },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
        if (classes.size) attrs.set('class', [...classes].join(' '));
        else attrs.delete('class');
      },
      get isConnected() {
        let cur = el;
        while (cur) {
          if (cur === ownerDoc.documentElement) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      get firstChild() {
        return children[0] || null;
      },
      get nextSibling() {
        const p = el.parentNode;
        if (!p) return null;
        const i = p.children.indexOf(el);
        return i >= 0 ? p.children[i + 1] || null : null;
      },
      get textContent() {
        return children.length && !text ? children.map((c) => c.textContent).join('') : text;
      },
      set textContent(v) {
        children.length = 0;
        text = String(v ?? '');
      },
      setAttribute(k, v) {
        const s = String(v);
        attrs.set(k, s);
        if (k === 'class') el.className = s;
        if (k === 'hidden') el.hidden = true;
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'hidden') el.hidden = false;
      },
      toggleAttribute(k, force) {
        const on = force === undefined ? !attrs.has(k) : Boolean(force);
        if (on) attrs.set(k, '');
        else attrs.delete(k);
        return on;
      },
      appendChild(c) {
        if (!c) return c;
        if (c.parentNode) c.remove();
        c.parentNode = el;
        c.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        children.push(c);
        if (el.tagName === 'SELECT' && c.tagName === 'OPTION' && !el.value) el.value = c.value;
        return c;
      },
      insertBefore(c, ref) {
        if (!ref) return el.appendChild(c);
        if (c.parentNode) c.remove();
        c.parentNode = el;
        c.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        const i = children.indexOf(ref);
        if (i >= 0) children.splice(i, 0, c);
        else children.push(c);
        return c;
      },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) children.splice(i, 1);
        c.parentNode = null;
        c.parentElement = null;
        return c;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
      },
      attachShadow({ mode }) {
        const sr = makeEl('#shadow-root', ownerDoc);
        sr.mode = mode;
        sr.host = el;
        el.shadowRoot = sr;
        return sr;
      },
      matches: (sel) => matchChain(el, sel),
      contains(other) {
        let cur = other;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      closest(sel) {
        let cur = el;
        while (cur && cur.tagName !== '#SHADOW-ROOT') {
          if (matchChain(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            if (matchChain(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      getElementById: (id) => el.querySelector(`#${id}`),
      addEventListener(type, fn, opts) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
        if (el.tagName === 'CANVAS') canvasBindOpts.push({ type, opts });
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      },
      dispatchEvent(ev) {
        const evt = { type: 'click', target: el, preventDefault() {}, stopPropagation() {}, ...(ev || {}) };
        for (const fn of [...(listeners.get(evt.type) || [])]) fn(evt);
        return true;
      },
      click() {
        if (!el.disabled) el.dispatchEvent({ type: 'click' });
      },
      getBoundingClientRect() {
        if (el.tagName === 'CANVAS') canvasRectCalls += 1;
        return { left: 100, top: 80, width: 640, height: 360, right: 740, bottom: 440 };
      },
      getContext: (kind) => (el.tagName === 'CANVAS' && kind === '2d' ? noopCtx2d : null),
    };
    return el;
  }

  class SpyMO {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      this.disconnected = false;
      moInstances.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts: { ...opts } });
    }
    disconnect() {
      this.disconnected = true;
    }
  }

  const doc = {
    hidden: false,
    documentElement: null,
    head: null,
    body: null,
    defaultView: null,
    createElement: (t) => makeEl(t, doc),
    getElementById: (id) => doc.documentElement.querySelector(`#${id}`),
    querySelector: (s) => doc.documentElement.querySelector(s),
    querySelectorAll: (s) => doc.documentElement.querySelectorAll(s),
    addEventListener(t, fn) {
      if (!docListeners.has(t)) docListeners.set(t, new Set());
      docListeners.get(t).add(fn);
    },
    removeEventListener(t, fn) {
      docListeners.get(t)?.delete(fn);
    },
    dispatchEvent(ev) {
      for (const fn of [...(docListeners.get(ev.type) || [])]) fn(ev);
      return true;
    },
  };
  doc.documentElement = makeEl('html', doc);
  doc.documentElement.setAttribute('data-ag-cs-theme', theme);
  for (const [k, v] of Object.entries(htmlAttrs)) doc.documentElement.setAttribute(k, v);
  doc.head = makeEl('head', doc);
  doc.body = makeEl('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const dialog = makeEl('div', doc);
  dialog.setAttribute('role', 'dialog');
  const panel = makeEl('div', doc);
  panel.className = 'p-6';
  const h2 = makeEl('h2', doc);
  h2.textContent = heading;
  const hostSpace = makeEl('div', doc);
  hostSpace.className = 'space-y-2';
  panel.appendChild(h2);
  panel.appendChild(hostSpace);
  dialog.appendChild(panel);
  doc.body.appendChild(dialog);

  const win = {
    document: doc,
    localStorage,
    devicePixelRatio: 1,
    location: {
      href: 'http://localhost/c/aaaaaaaa-1111-4222-8333-444444444444',
      pathname: '/c/aaaaaaaa-1111-4222-8333-444444444444',
      hash: '',
    },
    navigator: {
      clipboard: {
        writeText: (txt) => {
          clipboardWrites.push(String(txt));
          return Promise.resolve();
        },
      },
    },
    performance: { now: () => fakeNow },
    MutationObserver: SpyMO,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout,
    clearTimeout,
    addEventListener(t, fn, opts) {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push({ fn, opts });
    },
    removeEventListener(t, fn) {
      const arr = winListeners.get(t);
      if (!arr) return;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].fn === fn) arr.splice(i, 1);
      }
    },
    dispatchWin(t, ev = {}) {
      for (const rec of [...(winListeners.get(t) || [])]) rec.fn(ev);
    },
    Map,
    Set,
    WeakMap,
    WeakSet,
    Array,
    Object,
    Math,
    Number,
    String,
    Boolean,
    Date,
    Promise,
    RegExp,
    JSON,
    Error,
  };
  win.window = win;
  win.globalThis = win;
  doc.defaultView = win;

  return {
    doc,
    win,
    html: doc.documentElement,
    head: doc.head,
    body: doc.body,
    dialog,
    panel,
    h2,
    localStorage,
    clipboardWrites,
    moInstances,
    canvasBindOpts,
    winListeners,
    makeEl: (t) => makeEl(t, doc),
    advanceTime: (ms) => {
      fakeNow += ms;
    },
    getCanvasRectCalls: () => canvasRectCalls,
  };
}

function withGlobalDom(env, fn) {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    localStorage: globalThis.localStorage,
  };
  globalThis.document = env.doc;
  globalThis.window = env.win;
  globalThis.localStorage = env.localStorage;
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (err) {
    restore();
    throw err;
  }
}

function makePanelMount(state, overrides = {}) {
  const resolveLang = () => (state.language === 'auto' ? 'zh-CN' : state.language);
  const remount = () =>
    settingsPanel.mountOrSyncSettingsSection({
      version: cdp.PLUGIN_VERSION,
      getLang: resolveLang,
      uiText: (l) => i18nLocales.getUiStrings(l),
      isZh: () => {
        const l = resolveLang();
        return l !== 'en' && l !== 'ja' && l !== 'de';
      },
      i18nCore,
      formatSettingsSummary: (l, u) => `${l}:${state.palette}:${u.optLinkBuiltin}`,
      resolveSettingRowActiveValue: (k) => (k === 'language' ? resolveLang() : state[k]),
      isSettingButtonMatch: (_k, valJson, cur) => JSON.parse(valJson) === cur,
      saveSetting: (k, v) => {
        const prevLang = resolveLang();
        state[k] = v;
        if (k === 'language' && resolveLang() !== prevLang) remount();
      },
      saveSettingsBatch: (patch) => {
        const prevLang = resolveLang();
        Object.assign(state, patch);
        if (patch.language && resolveLang() !== prevLang) remount();
      },
      getThoughtTranslateMode: () => state.thoughtTranslate,
      handledGroupClicks: new WeakSet(),
      runSettingsGroupGlide: () => {},
      runGuardedMut: (fn) => fn(),
      ...overrides,
    });
  return remount;
}

test('Settings panel mounts all 40 rows, syncs presets & modules, async export/import/reset, dynamic lightPreset hints, and anchor/Turkish mounting', async () => {
  const env = createSettingsHarness({ theme: 'dark', open: true });
  const prevBlob = globalThis.Blob;
  delete globalThis.Blob;

  const state = settingsPanel.getDefaultSettingsPatch();
  let reloadConfigCalls = 0;
  const savedThoughtPayloads = [];
  const mockSkPrefix = `${'sk'}-`;

  globalThis.__agPrismThoughtSettingsUi = {
    createThoughtAiConfigBox({ mkEl, getMode }) {
      const box = mkEl('div', 'mock-thought-ai-box');
      box.setAttribute('data-testid', 'prism-thought-ai-config');
      box.hidden = getMode() !== 'ai';
      return {
        box,
        onViewSwitched: () => {},
        onModeSwitched: (m) => {
          box.hidden = m !== 'ai';
        },
        reloadConfig: () => {
          reloadConfigCalls += 1;
        },
        ensureLoaded: () => {},
      };
    },
  };

  env.win.__agPrismThought = {
    getConfig: () =>
      new Promise((resolve) =>
        setTimeout(
          () =>
            resolve({
              ok: true,
              stylePreset: 'tech',
              customPrompt: `Preserve file links without ${mockSkPrefix}SECRETKEY1234567890`,
              activeProfileId: 'p-local',
              profiles: [
                {
                  id: 'p-local',
                  name: 'Ollama',
                  baseUrl: 'http://127.0.0.1:11434/v1',
                  model: 'qwen2.5',
                  apiKey: `${mockSkPrefix}PRIVATE999888777666`,
                },
              ],
            }),
          5
        )
      ),
    saveConfig: (payload) => {
      savedThoughtPayloads.push(payload);
      return Promise.resolve({ ok: true });
    },
  };

  try {
    await withGlobalDom(env, async () => {
      const remount = makePanelMount(state);
      remount();
      let sec = env.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.ok(sec, 'Settings section must mount into Appearance dialog');

      // 1. No-translate markers & row structure
      for (const [k, v] of [
        ['translate', 'no'],
        ['data-no-translate', 'true'],
        ['data-ag-localization-skip', 'true'],
        ['data-agy-no-translate', 'true'],
        ['data-antigravity-zh-skip', '1'],
      ]) {
        assert.equal(sec.getAttribute(k), v);
      }
      assert.equal(sec.querySelectorAll('[data-ag-cs-row]').length, 41, 'Must render all 41 setting rows');
      const interactionKeys = sec
        .querySelector('[data-ag-cs-group="interaction"]')
        .querySelectorAll('[data-ag-cs-row]')
        .map((r) => r.getAttribute('data-ag-cs-row'));
      assert.ok(interactionKeys.includes('scrollBottomMotion'));
      assert.equal(interactionKeys.includes('sidebarNavFold'), false);
      assert.deepEqual(
        sec
          .querySelector('[data-ag-cs-group="modules"]')
          .querySelectorAll('[data-ag-cs-row]')
          .map((r) => r.getAttribute('data-ag-cs-row')),
        ['telemetryModule', 'telemetryMetrics', 'telemetryPopoverStyle', 'effortSliderModule', 'effortMemory', 'omniModule', 'linkTarget']
      );
      assert.deepEqual(
        sec.querySelector('[data-ag-cs-group="beta"]').querySelectorAll('[data-ag-cs-row]'),
        []
      );

      // 2. omniModule dimming, linkTarget & updateChannel toggles
      const findSegBtn = (key, val) =>
        sec.querySelectorAll(`button[data-ag-cs-key="${key}"]`).find((b) => b.getAttribute('data-ag-cs-val') === JSON.stringify(val));
      const linkRow = sec.querySelector('[data-ag-cs-row="linkTarget"]');
      findSegBtn('omniModule', 'off').click();
      assert.equal(state.omniModule, 'off');
      assert.equal(linkRow.style.opacity, '0.55');
      findSegBtn('linkTarget', 'external').click();
      assert.equal(state.linkTarget, 'external');
      findSegBtn('omniModule', 'on').click();
      assert.equal(linkRow.style.opacity, '');

      findSegBtn('updateChannel', 'beta').click();
      assert.equal(state.updateChannel, 'beta');
      findSegBtn('updateChannel', 'stable').click();
      assert.equal(state.updateChannel, 'stable');

      // 3. Scene presets: focus enables sidebarCompact; ultra resets it
      sec.querySelector('button[data-ag-cs-preset="focus"]').click();
      assert.equal(state.sidebarCompact, true);
      assert.equal(sec.querySelector('button[data-ag-cs-preset="focus"]').getAttribute('data-active'), '1');
      sec.querySelector('button[data-ag-cs-preset="ultra"]').click();
      assert.equal(state.sidebarCompact, false);
      assert.equal(sec.querySelector('button[data-ag-cs-preset="ultra"]').getAttribute('data-active'), '1');
      assert.equal(sec.querySelector('button[data-ag-cs-preset="focus"]').getAttribute('data-active'), '0');

      // 4. Async Export JSON awaits __agPrismThought.getConfig(), normalizes tech -> technical, strips secrets
      sec.querySelector('button[data-ag-cs-cfg-action="export"]').click();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(env.clipboardWrites.length, 1);
      const exportedObj = JSON.parse(env.clipboardWrites[0]);
      assert.equal(Object.keys(exportedObj.settings).length, 45);
      assert.equal(exportedObj.settings.homeGlow, true);
      assert.equal(exportedObj.settings.darkAura, 'balanced');
      assert.equal(exportedObj.settings.darkAuraStyle, 'prism');
      assert.equal(exportedObj.settings.convRipple, 'off');
      assert.equal(exportedObj.settings.effortMemory, 'on');
      assert.equal(exportedObj.settings.scrollBottomMotion, 'smooth');
      assert.equal(exportedObj.settings.hostLocalization, 'auto');
      assert.equal(exportedObj.settings.linkTarget, 'external');
      assert.equal(exportedObj.settings.periodicModelPicker, undefined);
      assert.equal(exportedObj.settings.sidebarNavFold, undefined);
      assert.equal(exportedObj.settings.sidebarStudio, undefined);
      assert.equal(exportedObj.thought.stylePreset, 'technical');
      assert.equal(env.clipboardWrites[0].includes('SECRETKEY123'), false);
      assert.equal(env.clipboardWrites[0].includes('PRIVATE999'), false);

      // 5. Cross-language Import JSON (zh-CN -> en) rebuilds panel, preserves green toast & calls reloadConfig()
      const fileInput = sec.querySelector('input');
      const importPayload = JSON.stringify({
        settings: { language: 'en', omniModule: 'off', linkTarget: 'builtin', thoughtTranslate: 'ai', thoughtView: 'bilingual' },
        thought: { stylePreset: 'concise', customPrompt: 'Be concise' },
      });
      fileInput.files = [{ text: () => Promise.resolve(importPayload) }];
      fileInput.dispatchEvent({ type: 'change' });
      await new Promise((r) => setTimeout(r, 15));

      sec = env.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.equal(sec.getAttribute('data-ag-cs-lang'), 'en');
      assert.equal(state.omniModule, 'off');
      assert.equal(state.linkTarget, 'builtin');
      assert.ok(reloadConfigCalls >= 1);
      assert.equal(savedThoughtPayloads.length, 1);
      assert.equal(sec.querySelector('[data-ag-cs-cfg-status]').getAttribute('data-tone'), 'ok');
      assert.equal(sec.querySelector('[data-ag-cs-cfg-status]').textContent, i18nLocales.getUiStrings('en').cfgImportOk);

      // 6. Cross-language Reset Defaults (en -> auto -> zh-CN)
      sec.querySelector('button[data-ag-cs-cfg-action="reset"]').click();
      sec = env.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.equal(state.language, 'auto');
      assert.equal(sec.getAttribute('data-ag-cs-lang'), 'zh-CN');
      assert.equal(state.omniModule, 'on');
      assert.equal(sec.querySelector('[data-ag-cs-cfg-status]').getAttribute('data-tone'), 'ok');
      assert.equal(sec.querySelector('[data-ag-cs-cfg-status]').textContent, i18nLocales.getUiStrings('zh-CN').cfgResetOk);

      // 7. Dynamic lightPreset context hints across dark, light+warm, light+host, light+obsidian
      const getLpDesc = () =>
        env.doc.getElementById(settingsPanel.SETTINGS_SEC_ID).querySelector('[data-ag-cs-row="lightPreset"] [data-k="d"]').textContent;
      const zhUi = i18nLocales.getUiStrings('zh-CN');
      assert.equal(getLpDesc(), zhUi.lightPresetHintDark);
      env.html.setAttribute('data-ag-cs-theme', 'light');
      state.palette = 'warm';
      remount();
      assert.equal(getLpDesc(), zhUi.lightPresetHintWarm);
      state.palette = 'host';
      remount();
      assert.equal(getLpDesc(), zhUi.lightPresetHintHost);
      state.palette = 'obsidian';
      remount();
      assert.equal(getLpDesc(), zhUi.setLightPresetDesc);
    });

    // 8. Turkish Görünüm fallback & data-prism-anchor="appearance" priority
    const trEnv = createSettingsHarness({ theme: 'dark', open: true, heading: 'Görünüm' });
    withGlobalDom(trEnv, () => {
      makePanelMount({ ...settingsPanel.getDefaultSettingsPatch(), language: 'en' })();
      assert.ok(trEnv.doc.getElementById(settingsPanel.SETTINGS_SEC_ID), 'Must mount on Turkish Görünüm heading');
    });

    const ancEnv = createSettingsHarness({ theme: 'dark', open: true, heading: 'Appearance' });
    const secondPanel = ancEnv.makeEl('div');
    secondPanel.className = 'p-6';
    secondPanel.id = 'anchored-target-panel';
    const anchoredH2 = ancEnv.makeEl('h2');
    anchoredH2.textContent = 'Custom Renamed Appearance';
    anchoredH2.setAttribute('data-prism-anchor', 'appearance');
    const space = ancEnv.makeEl('div');
    space.className = 'space-y-2';
    secondPanel.appendChild(anchoredH2);
    secondPanel.appendChild(space);
    ancEnv.dialog.appendChild(secondPanel);
    withGlobalDom(ancEnv, () => {
      makePanelMount({ ...settingsPanel.getDefaultSettingsPatch(), language: 'en' })();
      const mounted = ancEnv.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.ok(mounted);
      assert.equal(mounted.closest('div.p-6')?.id, 'anchored-target-panel', 'data-prism-anchor must beat title fallback');
    });
  } finally {
    delete globalThis.__agPrismThoughtSettingsUi;
    if (prevBlob !== undefined) globalThis.Blob = prevBlob;
  }
});

test('Settings multi-card layout splits Appearance (4) & Workspace (3), hides theme-irrelevant rows, and dims child rows', () => {
  const env = createSettingsHarness({ theme: 'dark', open: true });
  env.dialog.setAttribute('data-prism-anchor', 'appearance');
  const state = {
    ...settingsPanel.getDefaultSettingsPatch(),
    language: 'zh-CN',
    ambientIntensity: '0',
    motionLevel: 'off',
    sidebarRestyle: false,
  };

  withGlobalDom(env, () => {
    const syncPanel = makePanelMount(state, { lazyFold: false });
    syncPanel();
    const sec = env.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    assert.ok(sec && sec.getAttribute('data-ag-cs-active-subtab'));

    const appGrp = sec.querySelector('[data-ag-cs-group="appearance"]');
    const wsGrp = sec.querySelector('[data-ag-cs-group="interaction"]');
    assert.equal(appGrp.querySelectorAll('[data-ag-cs-split-card]').length, 4);
    assert.equal(wsGrp.querySelectorAll('[data-ag-cs-split-card]').length, 3);

    const effectsCard = appGrp.querySelector('[data-ag-cs-split-card="effects"]');
    assert.ok(effectsCard.querySelector('[data-ag-cs-row="homeGlow"]'));
    assert.ok(effectsCard.querySelector('[data-ag-cs-row="convAura"]'));
    assert.equal(sec.querySelector('[data-ag-cs-row="projectPartitions"]'), null);

    // Dark theme hides lightPreset & shows darkAura; parent-off dims child rows
    const lpRow = sec.querySelector('[data-ag-cs-row="lightPreset"]');
    const daRow = sec.querySelector('[data-ag-cs-row="darkAura"]');
    assert.equal(lpRow.hidden, true);
    assert.equal(daRow.hidden, false);
    assert.equal(daRow.getAttribute('data-ag-cs-dimmed'), '1');
    assert.equal(sec.querySelector('[data-ag-cs-row="targetFps"]').getAttribute('data-ag-cs-dimmed'), '1');
    assert.equal(sec.querySelector('[data-ag-cs-row="sidebarCompact"]').getAttribute('data-ag-cs-dimmed'), '1');
    assert.equal(sec.querySelector('[data-ag-cs-row="telemetryPopoverStyle"]').getAttribute('data-ag-cs-dimmed'), null);

    // Telemetry off dims telemetryMetrics and telemetryPopoverStyle
    state.telemetryModule = 'off';
    syncPanel();
    assert.equal(sec.querySelector('[data-ag-cs-row="telemetryMetrics"]').getAttribute('data-ag-cs-dimmed'), '1');
    assert.equal(sec.querySelector('[data-ag-cs-row="telemetryPopoverStyle"]').getAttribute('data-ag-cs-dimmed'), '1');
    state.telemetryModule = 'auto';
    syncPanel();
    assert.equal(sec.querySelector('[data-ag-cs-row="telemetryPopoverStyle"]').getAttribute('data-ag-cs-dimmed'), null);

    // Light theme flips visibility
    env.html.setAttribute('data-ag-cs-theme', 'light');
    syncPanel();
    assert.equal(lpRow.hidden, false);
    assert.equal(daRow.hidden, true);
  });
});

test('Lazy foldBody deferral, memoized syncRootState, Channel 9 CSS/hot-reload & PrismDaemon hash self-heal', async () => {
  const env = createSettingsHarness({ theme: 'dark', open: false });
  const mainCss = env.makeEl('style');
  mainCss.id = 'ag-prism-css';
  env.head.appendChild(mainCss);

  const state = settingsPanel.getDefaultSettingsPatch();
  let matchCalls = 0;

  withGlobalDom(env, () => {
    const mountOrSync = makePanelMount(state, {
      getLang: () => state.language,
      formatSettingsSummary: (l) => `${l}:${state.palette}:${state.motionLevel}`,
      resolveSettingRowActiveValue: (k) => state[k],
      isSettingButtonMatch: (_k, valJson, cur) => {
        matchCalls += 1;
        return JSON.parse(valJson) === cur;
      },
    });

    mountOrSync();
    assert.equal(env.doc.getElementById('ag-prism-settings-v101-css'), null, 'Skip extra style while collapsed');
    const sec = env.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    const foldHead = sec.querySelector('[data-ag-cs-fold-toggle="1"]');
    const foldBody = sec.querySelector('.ag-cs-settings-fold-body');
    const summaryEl = sec.querySelector('[data-ag-cs-fold-summary]');
    assert.equal(sec.getAttribute('data-open'), '0');
    assert.equal(foldBody.children.length, 0);
    assert.equal(matchCalls, 0);

    // State update while collapsed updates summary in O(1)
    state.palette = 'warm';
    mountOrSync();
    assert.equal(summaryEl.textContent, 'auto:warm:ultra');
    assert.equal(matchCalls, 0);

    // First expand builds 41 rows / 6 groups & injects Channel 9 CSS
    foldHead.click();
    assert.equal(sec.getAttribute('data-open'), '1');
    assert.equal(sec.getAttribute('data-body-built'), '1');
    assert.equal(sec.querySelectorAll('[data-ag-cs-row]').length, 41);
    assert.equal(sec.querySelectorAll('.ag-cs-settings-group').length, 6);
    assert.equal(sec.querySelector('button[data-ag-cs-repo-sync]')?.getAttribute('data-tone'), 'secondary');
    assert.equal(sec.querySelector('button[data-ag-cs-update-check]')?.getAttribute('data-tone'), null);
    assert.equal(sec.querySelector('button[data-ag-cs-archive-restart]')?.getAttribute('data-tone'), 'amber');
    assert.ok(sec.querySelector('.ag-cs-credit-top .ag-cs-credit-repo') && sec.querySelector('.ag-cs-credit-meta'));
    assert.equal(sec.querySelector('.ag-cs-about-credits .shrink-0'), null);

    const storageCard = sec.querySelector('[data-ag-cs-storage-card="1"]');
    const policyRow = sec.querySelector('[data-ag-cs-storage-policy-row="1"]');
    const advDrawer = sec.querySelector('[data-ag-cs-storage-adv="1"]');
    assert.ok(storageCard && policyRow && advDrawer);
    assert.ok(storageCard.children.indexOf(policyRow) < storageCard.children.indexOf(advDrawer));
    assert.equal(
      advDrawer.querySelector('button[data-ag-cs-archive-restart]'),
      sec.querySelector('button[data-ag-cs-archive-restart]')
    );

    const ch9Style = env.doc.getElementById('ag-prism-settings-v101-css');
    assert.ok(ch9Style && ch9Style.textContent.includes('.ag-cs-settings-topdeck') && ch9Style.textContent.includes('[data-tone="amber"]'));
    assert.equal(ch9Style.textContent.includes(':has('), false);
    assert.equal(
      Array.from(ch9Style.textContent).some((ch) => {
        const cp = ch.charCodeAt(0);
        return cp !== 0x09 && cp !== 0x0a && cp !== 0x0d && (cp < 0x20 || cp > 0x7e);
      }),
      false,
      'Channel 9 CSS must be pure ASCII'
    );

    // Memoized syncRootState skips button scan when unchanged
    const callsAfterExpand = matchCalls;
    assert.ok(callsAfterExpand > 0);
    mountOrSync();
    mountOrSync();
    assert.equal(matchCalls, callsAfterExpand);

    // State mutation invalidates memoization
    state.motionLevel = 'subtle';
    mountOrSync();
    assert.ok(matchCalls > callsAfterExpand);
    const subtleBtn = sec
      .querySelectorAll('button[data-ag-cs-key="motionLevel"]')
      .find((b) => b.getAttribute('data-ag-cs-val') === '"subtle"');
    assert.equal(subtleBtn.getAttribute('aria-pressed'), 'true');
  });

  // Channel 9 hot-reload destroys stale settings node and PrismDaemon self-heals settings & wallpaper hashes
  const ch9Expr = cdp.buildSettingsChannelExpression();
  const expectedHash = /const targetHash = "([^"]+)"/.exec(ch9Expr)?.[1];
  assert.ok(expectedHash);

  const hrEnv = createSettingsHarness({ theme: 'dark', open: true });
  const staleSec = hrEnv.makeEl('div');
  staleSec.id = 'ag-cs-settings-sec';
  let mascotDisposed = false;
  let wpDestroyed = false;
  let sgDestroyed = false;
  staleSec.__agMascotStageApi = { dispose: () => { mascotDisposed = true; } };
  staleSec.__prismThoughtUiHandle = { box: {} };
  const wpSlot = hrEnv.makeEl('div');
  wpSlot.setAttribute('data-testid', 'prism-wallpaper-slot');
  wpSlot.__agPrismWpUiHandle = { destroy: () => { wpDestroyed = true; } };
  const sgSlot = hrEnv.makeEl('div');
  sgSlot.setAttribute('data-testid', 'prism-suggester-slot');
  sgSlot.__agPrismSgUiHandle = { destroy: () => { sgDestroyed = true; } };
  staleSec.appendChild(wpSlot);
  staleSec.appendChild(sgSlot);
  hrEnv.panel.appendChild(staleSec);

  let syncCalled = false;
  let remountedThought = false;
  let remountedWp = false;
  let remountedSg = false;
  const sandbox = {
    document: hrEnv.doc,
    setTimeout,
    clearTimeout,
    console,
    Map,
    Set,
    WeakMap,
    WeakSet,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Math,
    Date,
    Promise,
    Error,
    __agPrismSettingsPanel: { __prismCodeHash: 'stale-old-hash' },
    __agCsLocales: { __isFullLocales: true },
    __agPrism: {
      sync() {
        syncCalled = true;
        assert.equal(hrEnv.doc.getElementById('ag-cs-settings-sec'), null);
        const freshSec = hrEnv.makeEl('div');
        freshSec.id = 'ag-cs-settings-sec';
        freshSec.__prismMountThoughtUi = () => { remountedThought = true; };
        freshSec.__prismMountWp = () => { remountedWp = true; };
        freshSec.__prismMountSg = () => { remountedSg = true; };
        hrEnv.panel.appendChild(freshSec);
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.top = sandbox;

  const res = vm.runInNewContext(ch9Expr, sandbox);
  assert.equal(res.ok, true);
  assert.equal(res.codeHash, expectedHash);
  assert.equal(res.reused, undefined);
  assert.equal(mascotDisposed && wpDestroyed && sgDestroyed, true);
  assert.equal(staleSec.__prismThoughtUiHandle, null);
  assert.equal(syncCalled && remountedThought && remountedWp && remountedSg, true);

  const daemon = new PrismDaemon({
    rootDir: ROOT,
    enableStorageGuardTimer: false,
    enableAutoUpdateTimer: false,
    silent: true,
  });
  try {
    daemon.cdp = {
      ...cdp,
      readConfig: () => ({
        ...cdp.DEFAULT_CONFIG,
        mascot: 'off',
        homeLayout: 'off',
        telemetryModule: 'off',
        omniModule: 'off',
        hostLocalization: 'off',
        thoughtTranslate: 'off',
      }),
    };
    daemon.codeHash = 'ch1-same-hash';
    daemon.injectExpr = '(() => ({ status: "ok" }))()';

    const makeEntry = (probeResult, extra = {}) => {
      const events = [];
      return {
        events,
        entry: {
          wsUrl: 'ws://127.0.0.1/page/1',
          pageId: 'p1',
          title: 'Antigravity',
          url: 'https://127.0.0.1:13605/c/1',
          sidebarHostVerified: true,
          inlineDiffSkipped: true,
          wallpaperSkipped: true,
          suggesterSkipped: true,
          ...extra,
          session: {
            closed: false,
            evaluate: async (expr) => {
              if (typeof expr === 'string' && expr.includes('__agPrismWallpaper') && !expr.includes('hasWallpaperUi')) {
                events.push('wp-eval');
                return { ok: true, status: 'mounted' };
              }
              return probeResult;
            },
            send: async (method, params) => {
              if (method === 'Page.removeScriptToEvaluateOnNewDocument') {
                events.push(`rm:${params.identifier}`);
                return {};
              }
              if (method === 'Page.addScriptToEvaluateOnNewDocument') {
                events.push('add-doc-script');
                return { identifier: 'wp-script-new' };
              }
              if (method === 'Runtime.evaluate' && params?.expression?.includes('__agPrismSettingsPanel')) {
                events.push('ch9-deliver');
                return { result: { value: { ok: true, codeHash: expectedHash } } };
              }
              return { result: { value: null } };
            },
          },
        },
      };
    };

    const baseProbe = {
      ready: true,
      isHostDom: true,
      prismAttr: cdp.PLUGIN_VERSION,
      hasPrism: true,
      hasRepoBridge: true,
      hasThoughtBridge: true,
      hasUsageBridge: true,
      hasLegacyCss: false,
      codeHash: 'ch1-same-hash',
    };

    // Fresh page, up-to-date hash, and non-settings dialog -> 0 Ch9 deliveries; stale closed -> 1 delivery
    for (const [probe, want] of [
      [{ ...baseProbe, hasSettingsPanel: false, hasSettingsDialog: false, settingsCodeHash: '', needsSettingsChannel: false }, 0],
      [{ ...baseProbe, hasSettingsPanel: true, hasSettingsDialog: false, settingsCodeHash: 'stale', needsSettingsChannel: false }, 1],
      [{ ...baseProbe, hasSettingsPanel: true, hasSettingsDialog: true, settingsCodeHash: expectedHash, needsSettingsChannel: false }, 0],
      [{ ...baseProbe, hasSettingsPanel: false, hasSettingsDialog: true, settingsCodeHash: '', needsSettingsChannel: false }, 0],
    ]) {
      const m = makeEntry(probe);
      await daemon.verifyAndHealEntry(m.entry, true);
      assert.equal(m.events.filter((e) => e === 'ch9-deliver').length, want);
    }

    // Stale wallpaper + stale settings -> wallpaper hot-reload runs BEFORE Ch9, then settles
    daemon.wallpaperExpr = '(() => { const targetHash = "wp-hash-new"; window.__agPrismWallpaper = { __prismCodeHash: targetHash }; return { ok: true }; })()';
    daemon._wallpaperHashSource = daemon.wallpaperExpr;
    daemon.wallpaperCodeHash = 'wp-hash-new';
    const wpHeal = makeEntry(
      {
        ...baseProbe,
        hasWallpaper: true,
        hasWallpaperUi: true,
        wallpaperCodeHash: 'wp-hash-old',
        hasSettingsPanel: true,
        hasSettingsDialog: true,
        settingsCodeHash: 'stale',
        needsSettingsChannel: false,
      },
      { wallpaperSkipped: false, wallpaperMounted: true, wallpaperScriptId: 'wp-script-old', lastWallpaperScriptHash: 'wp-hash-old' }
    );
    await daemon.verifyAndHealEntry(wpHeal.entry, true);
    assert.ok(wpHeal.events.includes('rm:wp-script-old'));
    assert.ok(wpHeal.events.indexOf('wp-eval') > -1 && wpHeal.events.indexOf('wp-eval') < wpHeal.events.indexOf('ch9-deliver'));

    wpHeal.events.length = 0;
    wpHeal.entry.session.evaluate = async () => ({
      ...baseProbe,
      hasWallpaper: true,
      hasWallpaperUi: true,
      wallpaperCodeHash: 'wp-hash-new',
      hasSettingsPanel: true,
      hasSettingsDialog: true,
      settingsCodeHash: expectedHash,
      needsSettingsChannel: false,
    });
    await daemon.verifyAndHealEntry(wpHeal.entry, true);
    assert.equal(wpHeal.events.length, 0);
  } finally {
    await daemon.stop(false, { skipAutoArchive: true });
  }
});

test('Settings schema, export/import sanitization, prototype-pollution defense, secret stripping, and roundtrip', () => {
  const { PRISM_SETTINGS_SCHEMA, SCENE_PRESETS, buildSanitizedConfigExport, validateImportedConfigJson, getDefaultSettingsPatch } =
    settingsPanel;

  assert.equal(Object.keys(PRISM_SETTINGS_SCHEMA).length, 45);
  const defaults = getDefaultSettingsPatch();
  assert.equal(Object.keys(defaults).length, 45);
  assert.equal(defaults.telemetryPopoverStyle, 'classic');
  assert.equal(defaults.telemetryQuotaMode, undefined);
  assert.equal(defaults.projectPartitions, undefined);
  assert.equal(defaults.periodicModelPicker, undefined);
  assert.equal(defaults.performanceMode, 'balanced');
  assert.equal(defaults.ignoreReducedMotion, false);
  assert.equal(defaults.chatFont, 'default');
  assert.equal(defaults.codeFont, 'default');
  assert.equal(SCENE_PRESETS.focus.sidebarCompact, true);
  assert.equal(SCENE_PRESETS.ultra.sidebarCompact, false);
  assert.equal(SCENE_PRESETS.eco.sidebarCompact, false);

  // Roundtrip telemetryMetrics & performanceMode
  for (const metricsVal of ['auto', 'speed,cache', 'tokens']) {
    const exp = buildSanitizedConfigExport({ telemetryMetrics: metricsVal, performanceMode: 'performance' }, null, '1.0.8');
    const imp = validateImportedConfigJson(JSON.stringify(exp));
    assert.equal(imp.ok, true);
    assert.equal(imp.settings.telemetryMetrics, metricsVal);
    assert.equal(imp.settings.performanceMode, 'performance');
  }

  // Legacy coercion, control-char stripping, 160-char clamp & unawaited Promise guard
  const overlong = 'A'.repeat(180);
  const norm = buildSanitizedConfigExport(
    {
      performanceMode: 'eco',
      ignoreReducedMotion: 'on',
      convRipple: true,
      chatFont: 'custom',
      chatFontCustom: `Inter\0\r\n,${overlong}`,
      codeFont: 'custom',
      codeFontCustom: `Fira\0Code\r\n${overlong}`,
    },
    Promise.resolve({ stylePreset: 'technical' }),
    '1.0.8'
  );
  assert.equal(norm.thought, undefined, 'Must ignore unawaited Promise');
  assert.equal(norm.settings.performanceMode, 'performance');
  assert.equal(norm.settings.ignoreReducedMotion, true);
  assert.equal(norm.settings.convRipple, 'medium');
  assert.equal(norm.settings.chatFontCustom, `Inter,${'A'.repeat(154)}`);
  assert.equal(norm.settings.codeFontCustom, `FiraCode${'A'.repeat(152)}`);

  // Prototype pollution, secret stripping & legacy aliases on import
  const sk = `${'sk'}-`;
  const imported = validateImportedConfigJson(
    JSON.stringify({
      __proto__: { polluted: true },
      constructor: { prototype: { polluted: true } },
      settings: {
        palette: 'claude',
        performanceMode: 'auto',
        ignoreReducedMotion: 'true',
        omniModule: false,
        mascot: 'dual',
        cornerStyle: 'invalid-corner',
        unknownHackKey: 'evil',
        apiKey: `${sk}EVILKEY1234567890`,
      },
      thought: {
        stylePreset: 'tech',
        profiles: [{ id: 'p1', name: 'Local', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen', apiKey: `${sk}INJECTED` }],
      },
    })
  );
  assert.equal(imported.ok, true);
  assert.equal(({}).polluted, undefined);
  assert.equal(imported.settings.palette, 'warm');
  assert.equal(imported.settings.performanceMode, 'balanced');
  assert.equal(imported.settings.ignoreReducedMotion, true);
  assert.equal(imported.settings.omniModule, 'off');
  assert.equal(imported.settings.mascot, 'crab');
  assert.equal(imported.settings.cornerStyle, undefined);
  assert.equal(imported.thought.stylePreset, 'technical');
  assert.equal(imported.thought.profiles[0].apiKey, '');
  assert.equal(imported.thought.profiles[0].keepExistingKey, true);

  // Invalid inputs rejected cleanly
  assert.equal(validateImportedConfigJson('not-json').ok, false);
  const bad = validateImportedConfigJson(
    JSON.stringify({
      settings: {
        telemetryQuotaMode: 'full',
        performanceMode: 'turbo',
        ignoreReducedMotion: 'yes',
        chatFont: 'comic-sans',
        chatFontCustom: 999,
        codeFont: 'unknown-font',
      },
    })
  );
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'no-valid-keys');
});

test('Issue #98 + #101: font sanitizer, scoped custom fonts (#200 xterm isolation), opt-in local fonts, reduced-motion guard, beta.4 UI, configRefresh & teardown', async () => {
  // 1. Schema validators
  assert.equal(cdp.validateConfigEntry('ignoreReducedMotion', true), true);
  assert.equal(cdp.validateConfigEntry('chatFont', 'harmony'), true);
  assert.equal(cdp.validateConfigEntry('chatFont', 'comic-invalid'), false);
  assert.equal(cdp.validateConfigEntry('chatFontCustom', 'A'.repeat(160)), true);
  assert.equal(cdp.validateConfigEntry('chatFontCustom', 'A'.repeat(161)), false);
  assert.equal(cdp.validateConfigEntry('chatFontCustom', 'Bad\nLine'), false);
  assert.equal(cdp.validateConfigEntry('codeFontCustom', 42), false);

  // 2. CSS injection sanitizer
  for (const payload of [
    'Evil; } body { display: none !important; }',
    'url(https://evil.example/a.woff2)',
    'expression(alert(1))',
    '@import url("https://evil.example/x.css")',
    'Foo </style><script>alert(1)</script>',
    'Bad\\22Font',
    'Line1\nLine2',
    'Bad"Inner"Quote',
    'javascript:alert(1)',
    'inherit',
  ]) {
    assert.equal(fontCustomizer.sanitizeFontFamilyInput(payload, 'chat'), '', `Must reject: ${payload}`);
  }
  const mixed = fontCustomizer.sanitizeFontFamilyInput(
    '"LXGW WenKai", Evil; } body{background:red}, \'PingFang SC\', @import "x", Noto Sans JP 2.0',
    'chat'
  );
  assert.ok(mixed.startsWith('"LXGW WenKai", "PingFang SC", "Noto Sans JP 2.0", ') && mixed.includes('sans-serif'));
  const codeStack = fontCustomizer.sanitizeFontFamilyInput('Maple Mono NF CN, Fira Code', 'code');
  assert.ok(codeStack.startsWith('"Maple Mono NF CN", "Fira Code", ') && codeStack.includes('monospace'));
  assert.equal(codeStack.includes('var(--editor-font-family'), false);

  // 3. Scoped <style> isolates chat vs code, protects .codicon & .xterm (#200), cleans up on reset
  const env = createSettingsHarness({ htmlAttrs: { 'data-ag-cs-style': '1', 'data-ag-cs-motion': 'ultra' } });
  assert.equal(fontCustomizer.applyCustomFonts({ chatFont: 'default', chatFontCustom: '', codeFont: 'default', codeFontCustom: '' }, env.doc).active, false);
  assert.equal(env.doc.getElementById(fontCustomizer.STYLE_ID), null);

  const resCustom = fontCustomizer.applyCustomFonts(
    { chatFont: 'custom', chatFontCustom: 'LXGW WenKai, PingFang SC', codeFont: 'custom', codeFontCustom: 'Maple Mono, JetBrains Mono' },
    env.doc
  );
  assert.equal(resCustom.active, true);
  assert.equal(env.html.getAttribute('data-ag-cs-chat-font'), 'custom');
  const css = env.doc.getElementById(fontCustomizer.STYLE_ID).textContent;
  assert.ok(css.includes('"LXGW WenKai", "PingFang SC"') && css.includes('"Maple Mono", "JetBrains Mono"'));
  assert.ok(css.includes('[data-testid="conversation-view"]') && css.includes('[data-testid="agent-input-box"]'));
  assert.ok(css.includes('var(--ag-cs-mono-stack) !important') && css.includes('font-variant-ligatures:var(--_fvl) !important'));
  assert.equal(css.includes('.codicon'), false);
  assert.equal(css.includes('.xterm'), false, 'Issue #200: custom fonts must never override .xterm');
  assert.equal(css.includes('*{') || css.includes('* {'), false);

  const mainCssText = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
  for (const line of mainCssText.split('\n').filter((l) => l.includes('font-family:') && l.includes('var(--ag-cs-mono-stack) !important'))) {
    assert.equal(/\.xterm(?:-rows)?\b/.test(line), false);
  }
  assert.ok(mainCssText.includes('@media (prefers-reduced-motion:reduce){:root:not([data-ag-cs-ignore-rm="1"]){'));

  fontCustomizer.applyCustomFonts({ chatFont: 'default', chatFontCustom: '', codeFont: 'default', codeFontCustom: '' }, env.doc);
  assert.equal(env.doc.getElementById(fontCustomizer.STYLE_ID), null);
  assert.equal(env.html.hasAttribute('data-ag-cs-chat-font'), false);

  // 4. listLocalFontFamilies opt-in, dedup/sort, graceful degrade
  assert.deepEqual((await fontCustomizer.listLocalFontFamilies({})).families, []);
  assert.equal(
    (await fontCustomizer.listLocalFontFamilies({ queryLocalFonts: async () => { throw new Error('denied'); } })).denied,
    true
  );
  const okFonts = await fontCustomizer.listLocalFontFamilies({
    queryLocalFonts: async () => [
      { family: 'JetBrains Mono' },
      { family: 'Inter' },
      { family: 'inter' },
      { family: 'Evil; } body{}' },
      { family: 'LXGW WenKai' },
    ],
  });
  assert.deepEqual(okFonts.families, ['Inter', 'JetBrains Mono', 'LXGW WenKai']);

  // 5. ignoreReducedMotion honors motionLevel="off" priority, dispatches live event, syncs motion-engine.js
  const winEvents = [];
  const rmWin = {
    document: env.doc,
    matchMedia: () => ({ matches: true }),
    dispatchEvent: (ev) => { winEvents.push(ev); return true; },
  };
  env.doc.defaultView = rmWin;
  assert.equal(rmGuard.isReducedMotion(env.doc, rmWin), true);
  rmGuard.applyIgnoreReducedMotion(true, env.doc, rmWin);
  assert.equal(env.html.getAttribute('data-ag-cs-ignore-rm'), '1');
  assert.equal(rmGuard.isReducedMotion(env.doc, rmWin), false);
  assert.equal(winEvents[0].type, 'ag-prism-rm-change');

  env.html.setAttribute('data-ag-cs-motion', 'off');
  assert.equal(rmGuard.isReducedMotion(env.doc, rmWin), true, 'motionLevel="off" overrides ignoreReducedMotion');
  env.html.setAttribute('data-ag-cs-motion', 'standard');
  assert.equal(rmGuard.isReducedMotion(env.doc, rmWin), false);
  rmGuard.applyIgnoreReducedMotion(false, env.doc, rmWin);
  assert.equal(env.html.hasAttribute('data-ag-cs-ignore-rm'), false);

  const prevMatch = globalThis.matchMedia;
  const prevGuard = globalThis.__agPrismReducedMotion;
  try {
    withGlobalDom(env, () => {
      globalThis.matchMedia = () => ({ matches: true });
      globalThis.__agPrismReducedMotion = rmGuard.isReducedMotion;
      env.html.setAttribute('data-ag-cs-motion', 'ultra');
      assert.equal(motionEngine.getMotionTier(), 'off');
      rmGuard.applyIgnoreReducedMotion(true, env.doc, rmWin);
      assert.equal(motionEngine.getMotionTier(), 'ultra');
      env.html.setAttribute('data-ag-cs-motion', 'off');
      assert.equal(motionEngine.getMotionTier(), 'off');
    });
  } finally {
    if (prevMatch === undefined) delete globalThis.matchMedia; else globalThis.matchMedia = prevMatch;
    if (prevGuard === undefined) delete globalThis.__agPrismReducedMotion; else globalThis.__agPrismReducedMotion = prevGuard;
  }

  // 6. Settings panel beta.4 extension controls + opt-in local font probe
  const uiEnv = createSettingsHarness({ open: true });
  let localFontCalls = 0;
  uiEnv.win.matchMedia = () => ({ matches: true });
  uiEnv.win.queryLocalFonts = async () => {
    localFontCalls += 1;
    return [{ family: 'LXGW WenKai' }, { family: 'Maple Mono' }];
  };
  uiEnv.win.__agPrismFontCustomizer = fontCustomizer;
  uiEnv.win.__agPrismApplyIgnoreReducedMotion = (flag) => rmGuard.applyIgnoreReducedMotion(flag, uiEnv.doc, uiEnv.win);
  const prevFc = globalThis.__agPrismFontCustomizer;
  const prevApplyRm = globalThis.__agPrismApplyIgnoreReducedMotion;
  globalThis.__agPrismFontCustomizer = fontCustomizer;
  globalThis.__agPrismApplyIgnoreReducedMotion = uiEnv.win.__agPrismApplyIgnoreReducedMotion;
  try {
    await withGlobalDom(uiEnv, async () => {
      const st = { ...settingsPanel.getDefaultSettingsPatch(), language: 'zh-CN' };
      const syncPanel = makePanelMount(st, { lazyFold: false });
      syncPanel();
      assert.equal(localFontCalls, 0, 'Must never auto-probe local fonts on mount');

      const sec = uiEnv.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      sec.querySelector('[data-ag-cs-row="ignoreReducedMotion"] button[data-ag-cs-ext-role="on"]').click();
      assert.equal(st.ignoreReducedMotion, true);
      assert.equal(uiEnv.html.getAttribute('data-ag-cs-ignore-rm'), '1');

      const chatRow = sec.querySelector('[data-ag-cs-row="chatFont"]');
      const chatSel = chatRow.querySelector('select[data-ag-cs-ext-select="chatFont"]');
      chatSel.value = 'custom';
      chatSel.dispatchEvent({ type: 'change' });
      assert.equal(st.chatFont, 'custom');

      chatRow.querySelector('button[data-ag-cs-ext-action="load-local-fonts"]').click();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(localFontCalls, 1);

      const chatInp = chatRow.querySelector('input[data-ag-cs-ext-input="chatFontCustom"]');
      chatInp.value = 'LXGW WenKai';
      chatInp.dispatchEvent({ type: 'change' });
      assert.ok(uiEnv.doc.getElementById(fontCustomizer.STYLE_ID)?.textContent.includes('"LXGW WenKai"'));

      chatRow.querySelector('button[data-ag-cs-ext-action="reset-chat-font"]').click();
      assert.equal(st.chatFont, 'default');
      assert.equal(st.chatFontCustom, '');

      const codeRow = sec.querySelector('[data-ag-cs-row="codeFont"]');
      codeRow.querySelector('button[data-ag-cs-code-custom="1"]').click();
      const codeInp = codeRow.querySelector('input[data-ag-cs-ext-input="codeFontCustom"]');
      codeInp.value = 'Maple Mono';
      codeInp.dispatchEvent({ type: 'change' });
      assert.ok(uiEnv.doc.getElementById(fontCustomizer.STYLE_ID)?.textContent.includes('"Maple Mono"'));

      st.language = 'en';
      syncPanel();
      const secEn = uiEnv.doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.equal(secEn.querySelector('[data-ag-cs-row="ignoreReducedMotion"] [data-k="t"]').textContent, 'Ignore System Reduced Motion');
      assert.equal(secEn.querySelector('[data-ag-cs-row="chatFont"] [data-k="t"]').textContent, 'Chat Body Font');
    });
  } finally {
    if (prevFc === undefined) delete globalThis.__agPrismFontCustomizer; else globalThis.__agPrismFontCustomizer = prevFc;
    if (prevApplyRm === undefined) delete globalThis.__agPrismApplyIgnoreReducedMotion; else globalThis.__agPrismApplyIgnoreReducedMotion = prevApplyRm;
  }

  // 7. Live incremental configRefresh + REMOVE_EXPRESSION teardown + packaging coverage
  const refEnv = createSettingsHarness({ htmlAttrs: { 'data-ag-cs-style': '1' } });
  const refreshExpr = cdp.buildConfigRefreshExpression({
    ignoreReducedMotion: true,
    chatFont: 'custom',
    chatFontCustom: 'Inter',
    codeFont: 'custom',
    codeFontCustom: 'Maple Mono',
  });
  const codeHash = refreshExpr.match(/"codeHash":"([^"]+)"/)?.[1] || '';
  const refWin = {
    document: refEnv.doc,
    navigator: { language: 'en' },
    __agPrism: {
      version: cdp.PLUGIN_VERSION,
      codeHash,
      refreshConfig(next) { this._cfg = next; return true; },
      getState() { return { cfg: this._cfg }; },
    },
    __agPrismApplyIgnoreReducedMotion: (v) => rmGuard.applyIgnoreReducedMotion(v, refEnv.doc, refWin),
    __agPrismFontCustomizer: { applyCustomFonts: (c, d) => fontCustomizer.applyCustomFonts(c, d) },
  };
  const refRes = vm.runInNewContext(refreshExpr, { document: refEnv.doc, window: refWin, globalThis: refWin, navigator: refWin.navigator });
  assert.equal(refRes.refreshed, true);
  assert.equal(refEnv.html.getAttribute('data-ag-cs-ignore-rm'), '1');
  assert.ok(refEnv.doc.getElementById(fontCustomizer.STYLE_ID));

  const remWin = {
    document: refEnv.doc,
    __agPrismReducedMotion: rmGuard.isReducedMotion,
    __agPrismApplyIgnoreReducedMotion: rmGuard.applyIgnoreReducedMotion,
    __agPrismReducedMotionGuard: rmGuard,
    __agPrismFontCustomizer: fontCustomizer,
  };
  remWin.window = remWin;
  remWin.globalThis = remWin;
  const extCss = refEnv.makeEl('style');
  extCss.id = 'ag-prism-settings-ext-beta4-css';
  refEnv.head.appendChild(extCss);
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, remWin);
  assert.equal(refEnv.doc.getElementById(fontCustomizer.STYLE_ID), null);
  assert.equal(refEnv.doc.getElementById('ag-prism-settings-ext-beta4-css'), null);
  assert.equal(refEnv.html.hasAttribute('data-ag-cs-ignore-rm'), false);
  assert.equal(refEnv.html.hasAttribute('data-ag-cs-chat-font'), false);
  assert.equal(remWin.__agPrismFontCustomizer, undefined);

  const nativeEntries = new Set(collectNativePluginEntries().map((e) => e.name));
  assert.ok(nativeEntries.has('native-plugin/src/runtime/reduced-motion-guard.js'));
  assert.ok(nativeEntries.has('native-plugin/src/runtime/font-customizer.js'));
});

test('UX-A2 Effort Slider Prism integration: motion=off, accent colors, Fixed label, .ces-set suppression & off-mode cleanup', () => {
  const env = createSettingsHarness({
    htmlAttrs: { 'data-ag-cs-motion': 'ultra', 'data-ag-cs-accent': 'follow', 'data-ag-cs-lang': 'en' },
  });

  withGlobalDom(env, () => {
    assert.equal(upstreamSlider.motionMode({ document: env.doc }, null, env.doc), 'fast');
    env.html.setAttribute('data-ag-cs-motion', 'off');
    assert.equal(upstreamSlider.motionMode({ document: env.doc }, null, env.doc), 'quick');

    env.html.setAttribute('data-ag-cs-accent', 'mono');
    assert.equal(upstreamSlider.valueColorFor('High', 2, 3, true, false, false), '');
    assert.equal(upstreamSlider.fillColorFor(1, 0, 0.5, false), '#d4d4d8');
    env.html.setAttribute('data-ag-cs-accent', 'amber');
    assert.equal(upstreamSlider.valueColorFor('High', 2, 3, true, false, false), '#f59e0b');
    env.html.setAttribute('data-ag-cs-accent', 'iris');
    assert.equal(upstreamSlider.valueColorFor('High', 2, 3, true, false, false), '#a78bfa');
    env.html.setAttribute('data-ag-cs-accent', 'cobalt');
    assert.equal(upstreamSlider.valueColorFor('High', 2, 3, true, false, false), '#38bdf8');

    const singleProf = upstreamSlider.resolveModelEffortProfile(
      { selectedModel: { label: 'Gemini 4 Flash' }, effortIndex: new Map(), modelOptions: [{ label: 'Gemini 4 Flash' }] },
      { label: 'Gemini 4 Flash' },
      new Map()
    );
    assert.equal(singleProf.locked, true);
    assert.equal(singleProf.currentLabel, 'Fixed');

    // motion="off" forces data-energy="0" & English/Japanese aria-labels
    const box = env.makeEl('div');
    const mounted = upstreamSlider.mountCodexEffortSlider({
      container: box,
      document: env.doc,
      window: env.win,
      seat: { getLevels: () => ['low', 'medium', 'high'], getIndex: () => 2, setIndex() {} },
    });
    assert.equal(box.children[0].getAttribute('data-energy'), '0');
    assert.equal(box.children[0].getAttribute('aria-label'), 'Reasoning Effort');
    mounted.unmount();

    env.html.setAttribute('data-ag-cs-lang', 'ja');
    const boxJa = env.makeEl('div');
    const mountedJa = upstreamSlider.mountCodexEffortSlider({
      container: boxJa,
      document: env.doc,
      window: env.win,
      seat: { getLevels: () => ['low', 'medium', 'high'], getIndex: () => 1, setIndex() {} },
    });
    assert.equal(boxJa.children[0].getAttribute('aria-label'), '推論レベル');
    mountedJa.unmount();

    // slider-coexist off-mode cleans trigger tint, panel class, and injects .ces-set hide CSS
    const effortSpan = env.makeEl('span');
    effortSpan.setAttribute('data-ces-part', 'trigger-effort');
    effortSpan.style.color = 'rgb(245, 158, 11)';
    effortSpan.style.fontWeight = '600';
    const enhancedPanel = env.makeEl('div');
    enhancedPanel.className = 'ces-ag-panel-enhanced';
    env.body.appendChild(effortSpan);
    env.body.appendChild(enhancedPanel);

    const ctl = sliderCoexist.createEffortSliderController({ window: env.win, document: env.doc });
    try {
      ctl.sync({ effortSliderModule: 'off' });
      assert.equal(effortSpan.style.color, '');
      assert.equal(effortSpan.style.fontWeight, '');
      assert.equal(effortSpan.hasAttribute('data-ces-part'), false);
      assert.equal(enhancedPanel.classList.contains('ces-ag-panel-enhanced'), false);
      const hideCss = env.doc.getElementById('ag-prism-effort-slider-hide')?.textContent || '';
      assert.ok(hideCss.includes('.ces-set') && hideCss.includes('.ces-ag-section'));
    } finally {
      ctl.destroy();
    }
  });
});

test('Settings canvas-detach VRAM cleanup: 250ms rect cache, passive listeners, ancestor-spine MO without subtree:true, and dialog unmount teardown', () => {
  const env = createSettingsHarness({ open: true, htmlAttrs: { 'data-ag-cs-motion': 'off' } });
  const chatStream = env.makeEl('div');
  chatStream.setAttribute('data-testid', 'conversation-view');
  env.body.appendChild(chatStream);

  const src = fs.readFileSync(path.join(ROOT, 'src/frontend/settings-panel.js'), 'utf8');
  vm.runInNewContext(src, env.win);
  const api = env.win.__agPrismSettingsPanel;
  const state = api.getDefaultSettingsPatch();

  api.mountOrSyncSettingsSection({
    version: cdp.PLUGIN_VERSION,
    lazyFold: false,
    getLang: () => 'en',
    uiText: (l) => i18nLocales.getUiStrings(l),
    isZh: () => false,
    i18nCore,
    formatSettingsSummary: () => 'Obsidian',
    resolveSettingRowActiveValue: (k) => state[k],
    isSettingButtonMatch: (_k, valJson, cur) => JSON.parse(valJson) === cur,
    saveSetting: (k, v) => { state[k] = v; },
    saveSettingsBatch: (p) => Object.assign(state, p),
    getThoughtTranslateMode: () => 'off',
    handledGroupClicks: new WeakSet(),
    runSettingsGroupGlide: () => {},
    runGuardedMut: (fn) => fn(),
  });

  const openBtn = env.doc.querySelector('[data-ag-mascot-stage-open="1"]');
  const stageView = env.doc.querySelector('[data-ag-mascot-stage-view="1"]');
  const canvas = stageView?.querySelector('canvas');
  assert.ok(openBtn && stageView && canvas);

  assert.equal(env.canvasBindOpts.find((b) => b.type === 'pointermove')?.opts?.passive, true);
  assert.equal(env.canvasBindOpts.find((b) => b.type === 'pointerleave')?.opts?.passive, true);

  openBtn.click();
  assert.equal(stageView.hidden, false);

  // 20 rapid pointermoves within 250ms -> strictly 1 getBoundingClientRect()
  const baseRects = env.getCanvasRectCalls();
  for (let i = 0; i < 20; i++) {
    env.advanceTime(10);
    canvas.dispatchEvent({ type: 'pointermove', clientX: 140 + i * 15, clientY: 220 });
  }
  assert.equal(env.getCanvasRectCalls() - baseRects, 1);

  env.advanceTime(260);
  canvas.dispatchEvent({ type: 'pointermove', clientX: 280, clientY: 220 });
  assert.equal(env.getCanvasRectCalls() - baseRects, 2);

  const resizeListeners = env.winListeners.get('resize') || [];
  assert.equal(resizeListeners.length, 1);
  assert.equal(resizeListeners[0]?.opts?.passive, true);
  env.win.dispatchWin('resize');
  canvas.dispatchEvent({ type: 'pointermove', clientX: 310, clientY: 220 });
  assert.equal(env.getCanvasRectCalls() - baseRects, 3);

  canvas.dispatchEvent({ type: 'click', clientX: 310, clientY: 220 });
  assert.equal(env.getCanvasRectCalls() - baseRects, 4);

  // Ancestor-spine MO never uses subtree:true and never observes conversation-view
  assert.ok(env.moInstances.length >= 2);
  const observedTargets = new Set();
  for (const mo of env.moInstances) {
    assert.equal(mo.disconnected, false);
    for (const rec of mo.observed) {
      assert.equal(rec.opts.childList, true);
      assert.notEqual(rec.opts.subtree, true);
      observedTargets.add(rec.target);
    }
  }
  assert.equal(observedTargets.has(env.body), true);
  assert.equal(observedTargets.has(env.dialog), true);
  assert.equal(observedTargets.has(chatStream), false);

  // Removing dialog triggers detachMo -> closes stage, disconnects MOs, removes resize listener
  env.dialog.remove();
  assert.equal(stageView.isConnected, false);
  const bodyMo = env.moInstances.find((m) => m.observed.some((r) => r.target === env.body));
  bodyMo.cb([{ type: 'childList', target: env.body, removedNodes: [env.dialog] }]);
  assert.equal(stageView.hidden, true);
  for (const mo of env.moInstances) assert.equal(mo.disconnected, true);
  assert.equal((env.winListeners.get('resize') || []).length, 0);
});

test('Footer metrics pill-chip sub-panel toggles telemetryMetrics, hides when telemetryModule=off, and updates Shadow DOM chips', async () => {
  // 1. Settings panel pill-chip sub-panel
  const uiEnv = createSettingsHarness({ open: true });
  withGlobalDom(uiEnv, () => {
    const cfg = { ...settingsPanel.getDefaultSettingsPatch(), telemetryModule: 'on', telemetryMetrics: '', language: 'en' };
    const syncNow = makePanelMount(cfg, { lazyFold: false });
    syncNow();

    const row = uiEnv.doc.getElementById(settingsPanel.SETTINGS_SEC_ID).querySelector('[data-ag-cs-row="telemetryMetrics"]');
    assert.ok(row, 'telemetryMetrics row must mount');
    assert.equal(row.querySelector('[role="group"]'), null, 'pill-chip container must not use role="group"');
    const chips = row.querySelectorAll('button[data-ag-cs-ext-metric]');
    assert.deepEqual(
      chips.map((c) => c.getAttribute('data-ag-cs-ext-metric')),
      ['auto', 'speed', 'cache', 'tokens']
    );

    row.querySelector('button[data-ag-cs-ext-metric="tokens"]').click();
    assert.equal(cfg.telemetryMetrics, 'tokens');

    cfg.telemetryModule = 'off';
    syncNow();
    assert.equal(row.hidden, true);
  });

  // 2. telemetry-bar.js Shadow DOM chip toggling
  const barEnv = createSettingsHarness();
  const cv = barEnv.makeEl('div');
  cv.setAttribute('data-testid', 'conversation-view');
  cv.setAttribute('data-cascade-id', 'aaaaaaaa-1111-4222-8333-444444444444');
  const footer = barEnv.makeEl('div');
  footer.className = 'agy-composer-footer';
  cv.appendChild(footer);
  barEnv.body.appendChild(cv);

  const ctrl = telemetryMod.createTelemetryController({ win: barEnv.win, doc: barEnv.doc });
  try {
    barEnv.win.__agPrismMetricsCall = (raw) => {
      const req = JSON.parse(raw);
      barEnv.win.__agPrismMetricsResolve(req.id, {
        connection: 'ok',
        speed: {
          model: 'Claude Sonnet',
          tps: 65.4,
          latestTps: 65.4,
          ttftSeconds: 0.42,
          rounds: 3,
          cache: { hitRate: 0.94 },
          tokens: { totalTokens: 48200 },
        },
      });
    };

    ctrl.sync({ telemetryModule: 'on', telemetryMetrics: 'tokens,speed', language: 'zh-CN' });
    await ctrl.refresh();
    const bar = barEnv.doc.getElementById('ag-prism-pulse-bar');
    assert.ok(bar && bar.shadowRoot);
    const barText = bar.shadowRoot.querySelector('.bar').textContent;
    assert.ok(barText.includes('65.4 tok/s') && barText.includes('48.2K'));
    assert.equal(barText.includes('94%'), false);

    ctrl.sync({ telemetryModule: 'on', telemetryMetrics: 'cache', language: 'zh-CN' });
    const cacheOnly = bar.shadowRoot.querySelector('.bar').textContent;
    assert.ok(cacheOnly.includes('94%'));
    assert.equal(cacheOnly.includes('tok/s'), false);
    assert.equal(cacheOnly.includes('48.2K'), false);
  } finally {
    ctrl.destroy();
  }
});
