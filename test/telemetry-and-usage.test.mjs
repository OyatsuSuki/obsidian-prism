import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { AntigravityClient } from '../vendor/pulse-dashboard/sidecars/panel/client.mjs';
import { MetricsStore } from '../vendor/pulse-dashboard/sidecars/panel/store.mjs';
import { TrajectoryReader } from '../vendor/pulse-dashboard/sidecars/panel/trajectory-reader.mjs';
import { trajectoryMetrics } from '../vendor/pulse-dashboard/sidecars/panel/metrics.mjs';
import { platformPaths } from '../vendor/pulse-dashboard/compat/platform.mjs';
import {
  discoverProcesses,
  discoverWindowsPorts,
  extractHubPort,
  parseTasklistCsv,
  selectServerByCdpLineage,
} from '../vendor/pulse-dashboard/sidecars/panel/discovery.mjs';
import {
  buildRendererRpcExpression,
  normalizeRendererQuotaSummary,
  normalizeRendererSummaries,
  normalizeRendererTrajectory,
  protoTimestampToIso,
} from '../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs';
import { ensureMetricsCollector, getUsageDiskCacheScope, putUsageDiskCache, flushUsageDiskCache, flushUsageDiskCacheAsync } from '../src/daemon/telemetry-cache.mjs';
import { QuotaForceRefreshGuard, quotaContextKey } from '../src/daemon/quota-guard.mjs';
import { createScopedRendererClient, rendererCacheOwner } from '../src/daemon/telemetry-scope.mjs';
import { USAGE_CACHE_MAX_PER_SCOPE, USAGE_CACHE_MAX_TOTAL_RECORDS } from '../src/daemon/constants.mjs';
import { TelemetrySubsystem } from '../src/daemon/telemetry-subsystem.mjs';
import {
  PrismDaemon,
  extractScopeKeyFromTitle,
  extractScopeKeyFromUri,
  isMainEntry as mainIsEntry,
  normalizeUsageScopeKey,
  resolveUsageCachePath,
  resolveUsageScopeKey,
} from '../sidecars/daemon/main.mjs';
import * as conversationArchive from '../sidecars/daemon/conversation-archive.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');

const cdp = require(path.join(ROOT, 'cdp.js'));
const usageCore = require(path.join(ROOT, 'src/frontend/usage-core.js'));
const homeStorage = require(path.join(ROOT, 'src/runtime/home-studio-storage.js'));
const homeStudioPanel = require(path.join(ROOT, 'src/frontend/home-studio-panel.js'));
const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
const modelGlyphMod = require(path.join(ROOT, 'src/frontend/model-glyph-crystal.js'));
const telemetryBar = require(path.join(ROOT, 'vendor/pulse-dashboard/telemetry-bar.js'));

const CID_1 = '11111111-2222-4333-8444-555555555555';
const CID_2 = '22222222-3333-4444-8555-666666666666';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ==================== Shared Local DOM & Storage Fixtures ====================

function createFusionDom({ lang = 'en', withShadow = true, title = 'obsidian-prism — Antigravity' } = {}) {
  const docListeners = new Map();
  const svgCreated = [];
  const innerHtmlWrites = [];
  const addL = (m, t, f) => {
    if (!m.has(t)) m.set(t, new Set());
    m.get(t).add(f);
  };
  const remL = (m, t, f) => { m.get(t)?.delete(f); };

  function matchSingle(el, rawSel) {
    if (!el || el.nodeType !== 1) return false;
    let rem = String(rawSel || '').trim();
    if (!rem) return false;
    const tagM = rem.match(/^[a-zA-Z0-9-]+/);
    if (tagM) {
      if (el.tagName.toLowerCase() !== tagM[0].toLowerCase()) return false;
      rem = rem.slice(tagM[0].length);
    }
    const idM = rem.match(/#([a-zA-Z0-9_-]+)/);
    if (idM) {
      if (el.id !== idM[1]) return false;
      rem = rem.replace(idM[0], '');
    }
    for (const cm of rem.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!el.classList.contains(cm[1])) return false;
    }
    rem = rem.replace(/\.[a-zA-Z0-9_-]+/g, '');
    for (const am of rem.matchAll(/\[([a-zA-Z0-9_-]+)(?:(\^)?=["']?([^"'\]]*)["']?)?\]/g)) {
      if (!el.hasAttribute(am[1])) return false;
      const got = el.getAttribute(am[1]) || '';
      if (am[3] !== undefined && (am[2] === '^' ? !got.startsWith(am[3]) : got !== am[3])) return false;
    }
    return true;
  }

  function matchesAny(el, selList) {
    return String(selList || '')
      .split(',')
      .some((part) => {
        const segs = part.trim().split(/\s+/).filter(Boolean);
        if (!segs.length || !matchSingle(el, segs[segs.length - 1])) return false;
        let cur = el.parentElement;
        for (let i = segs.length - 2; i >= 0; i -= 1) {
          while (cur && !matchSingle(cur, segs[i])) cur = cur.parentElement;
          if (!cur) return false;
          cur = cur.parentElement;
        }
        return true;
      });
  }

  function makeNode(tag, init = {}) {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const children = [];
    const styleProps = new Map();
    let text = init.text || '';
    const style = new Proxy(
      {
        cssText: '',
        setProperty(k, v) { styleProps.set(k, String(v)); },
        removeProperty(k) { styleProps.delete(k); },
        getPropertyValue(k) { return styleProps.get(k) || ''; },
      },
      {
        get(target, prop) {
          if (prop in target) return target[prop];
          return typeof prop === 'string' ? styleProps.get(prop) || '' : undefined;
        },
        set(target, prop, value) {
          if (prop === 'cssText') target.cssText = String(value);
          else if (typeof prop === 'string') styleProps.set(prop, String(value));
          return true;
        },
      }
    );
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      namespaceURI: init.ns || '',
      parentElement: null,
      parentNode: null,
      children,
      childNodes: children,
      isConnected: true,
      hidden: false,
      disabled: false,
      title: '',
      type: '',
      value: '',
      shadowRoot: null,
      style,
      classList: {
        contains: (c) => classes.has(c),
        add: (...cs) => { for (const c of cs) if (c) classes.add(c); attrs.set('class', [...classes].join(' ')); },
        remove: (...cs) => { for (const c of cs) classes.delete(c); attrs.set('class', [...classes].join(' ')); },
      },
      get id() { return attrs.get('id') || ''; },
      set id(v) { if (v) attrs.set('id', String(v)); else attrs.delete('id'); },
      get className() { return [...classes].join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
        if (classes.size) attrs.set('class', [...classes].join(' '));
        else attrs.delete('class');
      },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      get previousSibling() {
        if (!el.parentElement) return null;
        const i = el.parentElement.children.indexOf(el);
        return i > 0 ? el.parentElement.children[i - 1] : null;
      },
      get nextSibling() {
        if (!el.parentElement) return null;
        const i = el.parentElement.children.indexOf(el);
        return i >= 0 ? el.parentElement.children[i + 1] || null : null;
      },
      get textContent() { return text + children.map((c) => c.textContent).join(''); },
      set textContent(v) { children.length = 0; text = String(v ?? ''); },
      get innerHTML() { return ''; },
      set innerHTML(v) {
        if (v !== '') innerHtmlWrites.push(String(v));
        for (const c of children) { c.parentElement = null; c.parentNode = null; c.isConnected = false; }
        children.length = 0;
        text = '';
      },
      setAttribute(k, v) {
        const sv = String(v);
        attrs.set(k, sv);
        if (k === 'class') el.className = sv;
        if (k === 'hidden') el.hidden = true;
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); if (k === 'hidden') el.hidden = false; },
      appendChild(ch) {
        if (!ch) return ch;
        if (ch.tagName === '#FRAGMENT') {
          for (const sub of ch.children.slice()) el.appendChild(sub);
          ch.children.length = 0;
          return ch;
        }
        if (ch.parentNode && ch.parentNode !== el) ch.parentNode.removeChild(ch);
        ch.parentNode = el;
        ch.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        ch.isConnected = el.isConnected;
        children.push(ch);
        return ch;
      },
      insertBefore(ch, ref) {
        if (!ref) return el.appendChild(ch);
        if (ch.parentNode) ch.parentNode.removeChild(ch);
        ch.parentNode = el;
        ch.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        ch.isConnected = el.isConnected;
        const idx = children.indexOf(ref);
        if (idx >= 0) children.splice(idx, 0, ch);
        else children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const idx = children.indexOf(ch);
        if (idx >= 0) children.splice(idx, 1);
        ch.parentElement = null;
        ch.parentNode = null;
        ch.isConnected = false;
        return ch;
      },
      remove() {
        if (el.parentNode) el.parentNode.removeChild(el);
        el.isConnected = false;
      },
      replaceChildren(...nodes) {
        for (const c of [...children]) el.removeChild(c);
        for (const n of nodes) if (n) el.appendChild(n);
      },
      cloneNode(deep) {
        const cp = makeNode(tag, { text });
        for (const [k, v] of attrs.entries()) cp.setAttribute(k, v);
        if (deep) for (const c of children) cp.appendChild(c.cloneNode(true));
        return cp;
      },
      contains(target) {
        let cur = target;
        while (cur) { if (cur === el) return true; cur = cur.parentNode || cur.parentElement; }
        return false;
      },
      matches: (sel) => matchesAny(el, sel),
      closest(sel) {
        let cur = el;
        while (cur && cur.tagName !== '#SHADOW-ROOT') {
          if (matchesAny(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesAny(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      getElementById: (id) => el.querySelector(`#${id}`),
      addEventListener(t, fn) { addL(listeners, t, fn); },
      removeEventListener(t, fn) { remL(listeners, t, fn); },
      dispatchEvent(ev) {
        for (const fn of [...(listeners.get(ev?.type) || [])]) {
          fn({ target: el, currentTarget: el, preventDefault() {}, stopPropagation() {}, ...ev });
        }
        return true;
      },
      click() { el.dispatchEvent({ type: 'click' }); },
      focus() { doc.activeElement = el; },
      getBoundingClientRect: () => ({ width: 960, height: 32, left: 0, top: 0, right: 960, bottom: 32 }),
    };
    if (withShadow) {
      el.attachShadow = () => {
        const sr = makeNode('#shadow-root');
        sr.host = el;
        el.shadowRoot = sr;
        return sr;
      };
    }
    if (init.id) el.id = init.id;
    if (init.className) el.className = init.className;
    if (init.attrs) for (const [k, v] of Object.entries(init.attrs)) el.setAttribute(k, v);
    return el;
  }

  const html = makeNode('html', { attrs: { 'data-ag-cs-lang': lang } });
  const head = makeNode('head');
  const body = makeNode('body');
  html.appendChild(head);
  html.appendChild(body);

  const doc = {
    title,
    documentElement: html,
    head,
    body,
    hidden: false,
    activeElement: null,
    createElement: (t) => makeNode(t),
    createElementNS: (ns, t) => { svgCreated.push(t); return makeNode(t, { ns }); },
    createDocumentFragment: () => makeNode('#FRAGMENT'),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener: (t, fn) => addL(docListeners, t, fn),
    removeEventListener: (t, fn) => remL(docListeners, t, fn),
  };

  return { html, head, body, doc, makeNode, docListeners, svgCreated, innerHtmlWrites };
}

function createStudioDom(title = 'obsidian-prism — Antigravity') {
  const env = createFusionDom({ title, withShadow: false });
  const home = env.makeNode('div', { className: 'agy-home' });
  const greeting = env.makeNode('div', { attrs: { 'data-testid': 'home-greeting' } });
  greeting.appendChild(env.makeNode('h1', { text: 'Good evening' }));
  home.appendChild(greeting);
  env.body.appendChild(home);
  return { ...env, home, greeting };
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  let setCount = 0;
  return {
    get length() { return map.size; },
    getItem: (k) => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => { setCount += 1; map.set(String(k), String(v)); },
    removeItem: (k) => { map.delete(String(k)); },
    clear: () => { map.clear(); },
    getSetItemCount: () => setCount,
    resetSetItemCount: () => { setCount = 0; },
  };
}

function createMemoryIndexedDB() {
  const stores = new Map();
  let putCount = 0;
  const open = (name) => {
    const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      let dbStores = stores.get(name);
      const needUpgrade = !dbStores;
      if (!dbStores) { dbStores = new Map(); stores.set(name, dbStores); }
      req.result = {
        objectStoreNames: { contains: (s) => dbStores.has(s) },
        createObjectStore: (s) => { if (!dbStores.has(s)) dbStores.set(s, new Map()); return {}; },
        transaction: (storeName) => {
          const tx = { oncomplete: null, onerror: null, onabort: null };
          const stMap = dbStores.get(storeName) || new Map();
          tx.objectStore = () => ({
            put: (val, key) => {
              putCount += 1;
              stMap.set(String(key), JSON.parse(JSON.stringify(val)));
              queueMicrotask(() => tx.oncomplete?.());
            },
            get: (key) => {
              const gr = { result: undefined, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                const hit = stMap.get(String(key));
                gr.result = hit ? JSON.parse(JSON.stringify(hit)) : undefined;
                gr.onsuccess?.();
              });
              return gr;
            },
          });
          return tx;
        },
      };
      if (needUpgrade) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  };
  return {
    open,
    getPutCount: () => putCount,
    readRaw: (dbName, storeName, key) => stores.get(dbName)?.get(storeName)?.get(String(key)) || null,
  };
}

function makeChatGen(stepIdx, createdIso, usedTokens, maxTokens = 512000, respId = 'r-1', usageOverride = {}) {
  return {
    stepIndices: [stepIdx],
    chatModel: {
      model: 1427,
      modelDisplayName: 'Gemini 4 Carbon (High)',
      responseModel: 'gemini-4-carbon',
      timeToFirstToken: { seconds: 1, nanos: 100000000 },
      streamingDuration: { seconds: 3, nanos: 0 },
      usage: {
        model: 1427,
        inputTokens: '4000',
        outputTokens: '500',
        responseOutputTokens: '350',
        thinkingOutputTokens: '150',
        cacheReadTokens: '28000',
        cacheWriteTokens: '0',
        apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
        responseId: respId,
        ...usageOverride,
      },
      chatStartMetadata: {
        createdAt: createdIso,
        startStepIndex: Math.max(0, stepIdx - 1),
        contextWindowMetadata: { estimatedTokensUsed: usedTokens, maxContextTokens: maxTokens },
      },
    },
  };
}

function makeTrajectory(cid, {
  status = 'CASCADE_RUN_STATUS_IDLE',
  numTotalSteps = 4,
  usedTokens = 460800,
  maxTokens = 512000,
  createdIso = '2026-11-26T10:00:00.000Z',
  completedIso = '2026-11-26T10:00:05.000Z',
  checkpoint = null,
  cwu = null,
} = {}) {
  const steps = [
    { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { createdAt: createdIso } },
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      metadata: { createdAt: createdIso, completedAt: completedIso },
      plannerResponse: { response: 'ok', toolCalls: [] },
    },
  ];
  if (checkpoint) steps.push(checkpoint);
  return {
    status,
    numTotalSteps,
    numTotalGeneratorMetadata: 1,
    ...(cwu ? { contextWindowUsage: cwu } : {}),
    trajectory: { cascadeId: cid, steps, generatorMetadata: [makeChatGen(1, createdIso, usedTokens, maxTokens)] },
  };
}

function makeBloatedLegacyRecords(count, { daysPerRecord = 2, modelsPerDay = 2, baseDate = new Date() } = {}) {
  const out = {};
  const baseSec = Math.floor(baseDate.getTime() / 1000);
  const wsPool = ['obsidian-prism', 'alpha-app', 'beta-core'];
  const modelPool = ['Gemini 4 Carbon', 'Claude 4.5 Sonnet', 'Gemini 4 Hydrogen', 'GPT-5 Codex'];
  for (let i = 0; i < count; i++) {
    const id = `conv-legacy-${String(i).padStart(4, '0')}`;
    const isArchived = i % 5 === 0;
    const isSubagent = !isArchived && i % 7 === 0;
    const days = {};
    let totalCalls = 0;
    for (let d = 0; d < daysPerRecord; d++) {
      const dk = usageCore.homeDayKey(new Date(baseDate.getTime() - ((i % 150) + d) * 86400000));
      const hours = new Array(24).fill(0);
      hours[(i + d) % 24] = 2;
      const models = {};
      let dayTotal = 0;
      let dayInput = 0;
      let dayOutput = 0;
      let dayCacheRead = 0;
      let dayCacheWrite = 0;
      let dayCalls = 0;
      for (let m = 0; m < modelsPerDay; m++) {
        const mName = modelPool[(i + m) % modelPool.length];
        const inp = 400 + m * 100;
        const outTok = 200 + m * 50;
        const cr = 300;
        const cw = 50;
        const tot = inp + outTok + cr + cw;
        models[mName] = { input: inp, output: outTok, cacheRead: cr, cacheWrite: cw, total: tot, calls: 1 };
        dayTotal += tot;
        dayInput += inp;
        dayOutput += outTok;
        dayCacheRead += cr;
        dayCacheWrite += cw;
        dayCalls += 1;
      }
      totalCalls += dayCalls;
      days[dk] = { calls: dayCalls, input: dayInput, output: dayOutput, cacheRead: dayCacheRead, cacheWrite: dayCacheWrite, total: dayTotal, hours, models };
    }
    out[id] = {
      cascadeId: id,
      stepCount: 12,
      lastModifiedSec: baseSec - i * 600,
      gmCount: totalCalls,
      subagent: isSubagent,
      parentId: isSubagent ? 'conv-legacy-0001' : '',
      workspace: wsPool[i % wsPool.length],
      calls: totalCalls,
      dbMtimeSec: 0,
      dbSize: 0,
      days,
      ...(isArchived ? { archived: true } : {}),
    };
  }
  return out;
}

// ==================== 1. v2.38 Telemetry-Bar Fusion & Orchestrator Dedup ====================

test('v2.38 telemetry-bar helpers, includeQuota:false, popover fusion, >=80% /compact, off-mode & destroy cleanup', async () => {
  // Pure helpers
  assert.deepEqual(telemetryBar.parseMetricsPref('auto'), ['speed', 'cache']);
  assert.deepEqual(telemetryBar.parseMetricsPref('context,five,week'), ['speed', 'cache']);
  assert.deepEqual(telemetryBar.parseMetricsPref('context,speed,five,week,tokens'), ['speed', 'tokens']);
  assert.equal(telemetryBar.formatCompactTokens(0), '0');
  assert.equal(telemetryBar.formatCompactTokens(1500), '1.5K');
  assert.equal(telemetryBar.formatCompactTokens(2_500_000), '2.5M');
  assert.equal(telemetryBar.formatCompactTokens(-5), '');
  assert.equal(telemetryBar.formatTtft(0.42), '420ms');
  assert.equal(telemetryBar.formatTtft(1.25), '1.25s');
  assert.equal(telemetryBar.formatTps(48.34), '48.3 tok/s');
  assert.equal(telemetryBar.formatTps(142.8), '143 tok/s');
  assert.equal(telemetryBar.formatPct(0.875), '87.5%');
  assert.equal(telemetryBar.formatPct(120), '100%');

  const env = createFusionDom({ lang: 'en', withShadow: true });
  const convView = env.makeNode('div', { attrs: { 'data-testid': 'conversation-view' } });
  const inputBox = env.makeNode('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const textarea = env.makeNode('textarea');
  inputBox.appendChild(textarea);

  const footer = env.makeNode('div', { className: 'agy-composer-footer' });
  let nativeTriggerClicks = 0;
  const nativeTrigger = env.makeNode('button', {
    attrs: {
      'data-testid': 'context-usage-indicator',
      'aria-label': 'Context usage: 65%',
      'aria-expanded': 'true',
      'aria-controls': 'native-ctx-popover',
    },
  });
  nativeTrigger.addEventListener('click', () => { nativeTriggerClicks += 1; });
  footer.appendChild(env.makeNode('div', { className: 'footer-left' }));
  footer.appendChild(nativeTrigger);
  convView.appendChild(inputBox);
  convView.appendChild(footer);
  env.body.appendChild(convView);

  assert.equal(telemetryBar.readNativeContextPct(env.doc, { speed: { context: { usedPercent: 20 } } }), 65);
  assert.equal(telemetryBar.readNativeContextPct(createFusionDom().doc, { speed: { context: { ratio: 0.5 } } }), 50);

  const nativePopover = env.makeNode('div', { id: 'native-ctx-popover', attrs: { role: 'dialog', 'data-open': '' } });
  nativePopover.appendChild(env.makeNode('div', { text: '65% used · Instructions and tools' }));
  env.body.appendChild(nativePopover);

  const rpcCalls = [];
  const sampleSnap = {
    speed: {
      ttftSeconds: 0.68,
      latestTps: 74.2,
      peakTps: 118.4,
      cache: { hitRate: 0.86 },
      tokens: { totalTokens: 48200 },
      context: { usedPercent: 65 },
      taskUsage: { subagents: 3, ownTokens: 32000, subagentTokens: 16200, tokens: { totalTokens: 48200 } },
    },
  };
  const win = {
    location: { href: `vscode-file://vscode-app/c/${CID_1}` },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    cancelAnimationFrame() {},
    __agPrismMetricsCall(rawJson) {
      const parsed = JSON.parse(rawJson);
      rpcCalls.push(parsed.input);
      queueMicrotask(() => win.__agPrismMetricsResolve?.(parsed.id, sampleSnap));
    },
  };

  const ctl = telemetryBar.createTelemetryController({ win, doc: env.doc });
  try {
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache,tokens', telemetryPopoverStyle: 'native', language: 'en' });
    await ctl.refresh(true);

    assert.ok(rpcCalls.length >= 1);
    for (const input of rpcCalls) {
      assert.equal(input.includeQuota, false);
      assert.equal(input.quotaRefresh, false);
      assert.equal(input.conversationId, CID_1);
    }

    const barHost = env.doc.getElementById('ag-prism-pulse-bar');
    assert.ok(barHost && barHost.parentElement === footer && !barHost.hidden);
    const barBtn = barHost.shadowRoot.querySelector('button.bar');
    assert.ok(barBtn.textContent.includes('74.2 tok/s') && barBtn.textContent.includes('86%') && barBtn.textContent.includes('48.2K'));

    barBtn.click();
    assert.equal(nativeTriggerClicks, 1);

    const fused = nativePopover.querySelector('[data-ag-prism-native-telemetry="1"]');
    assert.ok(fused && fused.textContent.includes('680ms') && fused.textContent.includes('118') && fused.textContent.includes('3 · 16.2K/48.2K (34%)'));
    assert.equal(fused.querySelector('[data-ag-prism-compact-btn="1"]'), null, 'No /compact button below 80%');

    nativeTrigger.setAttribute('aria-label', 'Context 82%');
    ctl.__test.syncNativePopover();
    assert.equal(fused.querySelector('[data-ag-prism-compact-btn="1"]'), null, '/compact button removed even at >=80%');

    ctl.sync({ telemetryModule: 'off' });
    assert.equal(env.doc.getElementById('ag-prism-pulse-bar'), null);
  } finally {
    ctl.destroy();
  }
  assert.equal(env.doc.getElementById('ag-prism-pulse-bar'), null);
  assert.equal(env.doc.querySelector('[data-ag-prism-native-telemetry="1"]'), null);
  assert.equal([...env.docListeners.values()].reduce((a, s) => a + s.size, 0), 0);
});

test('v2.38 telemetry-bar 2-column popover layout + pure click-to-toggle & lossless cleanup', async () => {
  const env = createFusionDom({ lang: 'zh-CN', withShadow: true });
  const win = {
    location: { href: `https://127.0.0.1:41621/c/${CID_2}` },
    __agPrismMetricsBridge: {
      async getMetrics() {
        return { connection: 'ok', speed: { latestTps: 133, peakTps: 903, ttftSeconds: 8.65, cache: { hitRate: 0.958 } } };
      },
    },
  };
  const convView = env.makeNode('div', { attrs: { 'data-testid': 'conversation-view' } });
  const footer = env.makeNode('div', { className: 'agy-composer-footer' });
  const trigger = env.makeNode('button', {
    attrs: { 'data-testid': 'context-usage-indicator', 'aria-label': 'Context window 60% full', 'aria-expanded': 'false' },
  });
  let triggerClicks = 0;
  trigger.click = () => {
    triggerClicks += 1;
    trigger.setAttribute('aria-expanded', trigger.getAttribute('aria-expanded') === 'true' ? 'false' : 'true');
  };
  footer.appendChild(env.makeNode('div', { className: 'left' }));
  footer.appendChild(trigger);
  convView.appendChild(footer);
  env.body.appendChild(convView);

  const popover = env.makeNode('div', { attrs: { role: 'dialog', 'data-open': '', 'data-popover-popup': '' }, className: 'agy-overlay', text: 'Context Window 60% used' });
  const inner = env.makeNode('div', { className: 'overflow-y-auto' });
  inner.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'context-usage-panel' }, text: 'Context Window 60% used' }));
  const usageCol = env.makeNode('div', { className: 'border-t' });
  usageCol.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' }, text: 'Usage 84% left' }));
  inner.appendChild(usageCol);
  popover.appendChild(inner);
  env.body.appendChild(popover);

  const ctl = telemetryBar.createTelemetryController({ win, doc: env.doc });
  try {
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'native', language: 'zh-CN' });
    await ctl.refresh(true);

    const barBtn = env.doc.getElementById('ag-prism-pulse-bar').shadowRoot.querySelector('button.bar');
    barBtn.dispatchEvent({ type: 'pointerenter' });
    await sleep(320);
    assert.equal(triggerClicks, 0, 'Hovering telemetry bar must NOT auto-open popover (click-only)');

    barBtn.click();
    assert.equal(triggerClicks, 1, 'Clicking telemetry bar opens native popover');
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    ctl.__test.syncNativePopover();
    assert.equal(popover.getAttribute('data-ag-prism-popover-2col'), '1');
    assert.equal(inner.getAttribute('data-ag-prism-popover-inner'), '1');
    assert.equal(usageCol.getAttribute('data-ag-prism-usage-col'), '1');

    barBtn.click();
    assert.equal(triggerClicks, 2, 'Clicking telemetry bar again closes native popover');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  } finally {
    ctl.destroy();
  }
  assert.equal(popover.getAttribute('data-ag-prism-popover-2col'), null);
  assert.equal(inner.getAttribute('data-ag-prism-popover-inner'), null);
  assert.equal(usageCol.getAttribute('data-ag-prism-usage-col'), null);
});

test('v2.38 Orchestrator icon dedup & style.css empty-spacer + 2-column popover rules', () => {
  const env = createFusionDom({ lang: 'en', withShadow: false });
  const prevDoc = globalThis.document;
  const prevPerf = globalThis.performance;
  globalThis.document = env.doc;
  globalThis.performance = { now: () => 1000 };

  try {
    const ctl = modelGlyphMod.createModelGlyphCrystalController({
      animatedIcons: null,
      crystalPrismCore: null,
      isDestroyed: () => false,
      isComposerRestyleEnabled: () => true,
      isZh: () => false,
      isDarkTheme: () => true,
      motionReduced: () => true,
      getMinFrameGapMs: () => 16,
      canMountRealCanvas: () => false,
      getLastPointerPos: () => null,
      setAttrIfChanged: (el, k, v) => el?.setAttribute?.(k, v),
      getCfg: () => ({ effortSliderModule: 'auto' }),
    });

    for (const label of ['Gemini 4 Carbon (High)', 'Claude Sonnet 4.6 (Medium)', 'GPT-5.4 (High)', 'DeepSeek V3.2 (High)', 'GLM-5 ZCode (Medium)']) {
      const btn = env.makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
      btn.appendChild(env.makeNode('span', { className: 'ag-cs-model-glyph' }));
      btn.appendChild(env.makeNode('span', { text: label }));
      env.body.appendChild(btn);
      ctl.syncModelGlyphOnButton(btn);
      assert.equal(btn.querySelectorAll('.ag-cs-model-glyph').length, 0);
    }

    const orchBtn = env.makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
    orchBtn.appendChild(env.makeNode('span', { text: 'Orchestrator' }));
    env.body.appendChild(orchBtn);
    ctl.syncModelGlyphOnButton(orchBtn);
    const orchGlyphs = orchBtn.querySelectorAll('.ag-cs-model-glyph');
    assert.equal(orchGlyphs.length, 1);
    assert.equal(orchGlyphs[0].getAttribute('data-brand'), 'antigravity');
    assert.ok(orchGlyphs[0].querySelector('svg'));

    const orchNative = env.makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' } });
    orchNative.appendChild(env.makeNode('span', { attrs: { 'data-testid': 'model-selector-icon' } }));
    orchNative.appendChild(env.makeNode('span', { text: 'Orchestrator' }));
    env.body.appendChild(orchNative);
    ctl.syncModelGlyphOnButton(orchNative);
    assert.equal(orchNative.querySelectorAll('.ag-cs-model-glyph').length, 0);

    const panel = env.makeNode('div', { attrs: { 'data-testid': 'model-selector-panel' } });
    const specs = [
      { label: 'Gemini 4 Carbon', nativeIcon: false, want: 0 },
      { label: 'Claude Opus 4.7', nativeIcon: false, want: 0 },
      { label: 'Orchestrator', nativeIcon: false, want: 1 },
      { label: 'Orchestrator', nativeIcon: true, want: 0 },
    ];
    const rows = specs.map((spec) => {
      const row = env.makeNode('div', { attrs: { role: 'menuitem' } });
      if (spec.nativeIcon) row.appendChild(env.makeNode('span', { attrs: { 'data-testid': 'model-selector-icon' } }));
      row.appendChild(env.makeNode('span', { text: spec.label }));
      panel.appendChild(row);
      return { row, spec };
    });
    env.body.appendChild(panel);
    ctl.syncPanelRowGlyphs(panel);
    for (const { row, spec } of rows) {
      assert.equal(row.querySelectorAll('.ag-cs-panel-row-glyph').length, spec.want);
    }

    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(css.includes('.ag-cs-model-glyph+span[data-icon]:empty{display:none!important}'));
    assert.ok(css.includes('[data-ag-prism-popover-2col="1"]') && css.includes('[data-ag-prism-usage-col="1"]'));
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevPerf === undefined) delete globalThis.performance; else globalThis.performance = prevPerf;
  }
});

// ==================== 2. Backend Compact/Refresh, Metrics & Quota Classification ====================

test('MetricsStore includeQuota:false vs true, PR #217 TTL guard, freshContext cache bust & ensureMetricsCollector forwarding', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-tel-store-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // 1) includeQuota:false makes 0 quota RPCs; includeQuota:true populates groups
  const calls = [];
  const fakeClient = {
    server: { pid: 4242, port: 0, csrf: '', mode: 'renderer-proxy', scopeKey: 'local' },
    async discover() { return this.server; },
    async call(method) {
      calls.push(method);
      if (method === 'GetUserStatus') return { userStatus: { email: 'dev@example.com' } };
      if (method === 'RetrieveUserQuotaSummary') {
        return { fetchedAt: Date.now(), groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.92 }] }] };
      }
      return { trajectorySummaries: {} };
    },
    async trajectory(id) { return makeTrajectory(id, { usedTokens: 12000 }); },
    dispose() {},
  };
  const storeQ = new MetricsStore(fakeClient, { dataDir: tmpDir, background: null });
  t.after(() => storeQ.dispose());
  let refreshQuotaCount = 0;
  const origRQ = storeQ.refreshQuota.bind(storeQ);
  storeQ.refreshQuota = async (...a) => { refreshQuotaCount += 1; return origRQ(...a); };

  const noQ = await storeQ.snapshot({ conversationId: CID_1, includeQuota: false, quotaRefresh: false, includeConversations: false });
  assert.equal(refreshQuotaCount, 0);
  assert.equal(calls.includes('GetUserStatus'), false);
  assert.equal(noQ.connection, 'live');
  assert.ok(noQ.speed);

  const withQ = await storeQ.snapshot({ conversationId: CID_1, includeQuota: true, includeConversations: false });
  assert.equal(refreshQuotaCount, 1);
  assert.ok(Array.isArray(withQ.groups) && withQ.groups.length > 0);

  // 2) freshContext bypasses 4.5s store cache & 3.5s client peek gate without forcing quota/listConversations
  let getUserStatusCalls = 0;
  let listConvCalls = 0;
  let peekCalls = 0;
  let getTrajCalls = 0;
  let compacted = false;
  const storeFresh = new MetricsStore({
    dataDir: tmpDir,
    rendererRpc: async (method) => {
      if (method === 'GetUserStatus') {
        getUserStatusCalls += 1;
        return { userStatus: { cascadeModelConfigData: { clientModelConfigs: [{ label: 'Gemini 4 Carbon', modelOrAlias: { model: 'gemini-4-carbon' }, quotaInfo: { remainingFraction: 0.82 } }] } } };
      }
      if (method === 'GetAllCascadeTrajectories') {
        listConvCalls += 1;
        return { trajectorySummaries: { [CID_1]: { cascadeId: CID_1, status: 'CASCADE_RUN_STATUS_IDLE', stepCount: compacted ? 5 : 4, lastModifiedTime: compacted ? '2026-11-26T10:01:00.000Z' : '2026-11-26T10:00:05.000Z' } } };
      }
      if (method === 'PeekContextState') {
        peekCalls += 1;
        return compacted
          ? { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 5, lastModifiedTime: '2026-11-26T10:01:00.000Z', contextWindowUsage: { estimatedTokensUsed: 26000, maxContextTokens: 512000, estimatedAfterCompaction: true, lastStepIndex: 4 } }
          : { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 4, lastModifiedTime: '2026-11-26T10:00:05.000Z', contextWindowUsage: { estimatedTokensUsed: 460800, maxContextTokens: 512000, estimatedAfterCompaction: false, lastStepIndex: 1 } };
      }
      if (method === 'GetCascadeTrajectory') {
        getTrajCalls += 1;
        return compacted
          ? makeTrajectory(CID_1, {
              numTotalSteps: 5,
              usedTokens: 460800,
              checkpoint: { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: 'CORTEX_STEP_STATUS_DONE', metadata: { createdAt: '2026-11-26T10:01:00.000Z', completedAt: '2026-11-26T10:01:00.000Z' }, checkpoint: { checkpointIndex: 1, intentOnly: false, summaryTokens: 26000 } },
              cwu: { estimatedTokensUsed: 26000, maxContextTokens: 512000, estimatedAfterCompaction: true, lastStepIndex: 4 },
            })
          : makeTrajectory(CID_1, { numTotalSteps: 4, usedTokens: 460800 });
      }
      return null;
    },
  });
  storeFresh.client.server = { mode: 'renderer-proxy', pid: 0, port: 0, csrf: '' };
  storeFresh.client.discoveredAt = storeFresh.client.now();
  t.after(() => storeFresh.dispose());

  const s1 = await storeFresh.snapshot({ conversationId: CID_1 });
  assert.equal(s1.speed.context.usedTokens, 460800);
  const initListCalls = listConvCalls;
  compacted = true;
  await sleep(30);
  assert.equal((await storeFresh.snapshot({ conversationId: CID_1, force: false })).speed.context.usedTokens, 460800);
  const sFresh = await storeFresh.snapshot({ conversationId: CID_1, freshContext: true });
  assert.equal(sFresh.speed.context.usedTokens, 26000);
  assert.equal(sFresh.speed.context.compacted, true);
  assert.equal(peekCalls, 1);
  assert.equal(getTrajCalls, 2);
  assert.equal(getUserStatusCalls, 1);
  assert.equal(listConvCalls, initListCalls);

  // 3) PR #217 TTL guard: 0 GetUserStatus inside 60s TTL; quotaRefresh replaces quota on account switch
  let email = 'first@example.test';
  let remaining = 0.2;
  let uCalls = 0;
  let qReads = 0;
  const fetchedAt = Date.now() - 10_000;
  const storeTtl = new MetricsStore({
    async discover() { return { pid: 1 }; },
    async call(method) {
      if (method === 'GetUserStatus') { uCalls += 1; return { userStatus: { email } }; }
      qReads += 1;
      return { fetchedAt, response: { groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'weekly', window: 'weekly', remainingFraction: remaining }] }] } };
    },
  }, { background: null, transcripts: null });
  t.after(() => storeTtl.dispose());

  const a = await storeTtl.snapshot({ selectLatest: false });
  assert.equal((await storeTtl.snapshot({ selectLatest: false })).quotaContext, a.quotaContext);
  assert.equal(uCalls, 1);
  assert.equal(qReads, 1);
  email = 'second@example.test';
  remaining = 0.8;
  const b = await storeTtl.snapshot({ selectLatest: false, quotaRefresh: true });
  assert.equal(uCalls, 2);
  assert.equal(b.groups[0].windows.weekly.remaining, 0.8);
  assert.notEqual(a.quotaContext, b.quotaContext);
  assert.equal(b.quotaUpdatedAt, new Date(fetchedAt).toISOString());

  // 4) ensureMetricsCollector forwards freshContext without escalating force
  const forwarded = [];
  const collect = await ensureMetricsCollector({
    _lazyStore: { async snapshot(input) { forwarded.push(input); return { groups: [], speed: null }; } },
  });
  await collect({ conversationId: CID_1, force: false, freshContext: true });
  assert.equal(forwarded[0].freshContext, true);
  assert.equal(forwarded[0].force, false);
});

test('Usage summaries report observed tokens and requests for the current quota window', async t => {
  const { UsageLedger } = await import('../vendor/pulse-dashboard/sidecars/panel/usage.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ledger = new UsageLedger(dir), account = 'a'.repeat(64), now = Date.now();
  const groups = [{ id: 'gemini', windows: { '5h': { available: true, remaining: .75, resetAt: new Date(now + 9e6).toISOString() } } }];
  await ledger.ingestRows(account, CID_1, [{ id: '1'.repeat(64), at: now, model: 'Gemini',
    uncached: 100, cacheRead: 10, cacheWrite: 0, output: 2 }]);
  const summary = await ledger.summary(account, now, { groups, quotaAccount: account });
  assert.deepEqual(summary.quotaWindows['gemini:5h'], { observedTokens: 112, requests: 1, usedFraction: .25 });
});

function sharedUsageCollector(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tel = new TelemetrySubsystem();
  const dir = tel._telemetryDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-shared-usage-'));
  t.after(async () => {
    await tel.disposeAll();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const identity = 'a'.repeat(64);
  const entry = { _usageScopeVerified: true, quotaAccountHash: identity, session: {} };
  const raw = { trajectory: { generatorMetadata: [{ chatModel: { usage: { responseId: 'live', outputTokens: 8 } } }] } };
  tel._lazyStore = { identity, epoch: 1, client: {}, sessions: new Map(), async snapshot() {
    await this.onTrajectory?.(identity, CID_1, raw);
    if (this.jobDb) await this.onBackgroundResult?.(identity, CID_2, this.jobDb);
    return { groups: [], queued: tel._lazyUsage?.liveRows ?? 0 };
  } };
  return { tel, entry };
}

test('First usage request can ingest live rows during the snapshot while ordinary polling stays lazy', async t => {
  const { tel, entry } = sharedUsageCollector(t);
  const collect = await tel.ensureMetricsCollector(entry);
  await collect({ includeUsage: false });
  assert.equal(tel._lazyUsage, null);
  const snap = await collect({ includeUsage: true });
  assert.equal(snap.queued, 1);
});

test('A shared collector rejects both live and background ingestion from another renderer account', async t => {
  const { tel, entry } = sharedUsageCollector(t);
  const collect = await tel.ensureMetricsCollector(entry);
  const usage = await tel.ensureLazyDesktopUsage();
  const disk = t.mock.method(usage.ledger, 'ingestDisk', async () => {});
  tel._lazyStore.jobDb = 'usage-job.sqlite';
  entry.quotaAccountHash = 'b'.repeat(64);
  assert.equal((await collect({})).stale, true);
  assert.deepEqual([usage.liveRows, disk.mock.callCount()], [0, 0]);
  entry.quotaAccountHash = tel._lazyStore.identity;
  assert.equal((await collect({})).queued, 1);
  assert.equal(disk.mock.callCount(), 1);
});

test('Cold renderers verify local scope, isolate SSH and withhold a different account’s quota and usage', async t => {
  const account = 'a'.repeat(64), other = 'b'.repeat(64);
  const entry = scopeHint => ({
    pageId: scopeHint, sidebarDocument: 1, quotaAccountHash: account,
    session: { closed: false, evaluate: async () => ({ ok: true, data: { scopeHint, trajectorySummaries: {} } }) },
  });
  const local = entry('local'), remote = entry('ssh:remote-box');
  const tel = new TelemetrySubsystem({ getSessions: () => [local, remote] });
  t.after(() => tel.disposeAll());
  const groups = [{ id: 'gemini', windows: { '5h': { remaining: .9 } } }];
  tel._lazyStore = { identity: account, snapshot: async () => ({ groups, quotaContext: quotaContextKey('local', account) }) };
  tel._lazyUsage = { snapshot: async ({ groups }) => ({ groups }) };
  const collect = await tel.ensureMetricsCollector(local);
  assert.equal(local._usageScopeVerified, true);
  assert.equal(tel._entryStores.has(local), false);
  const snap = await collect({ includeUsage: true });
  assert.deepEqual(snap.groups, groups);
  assert.deepEqual(snap.usage.groups, groups);
  local.quotaAccountHash = other;
  const mismatch = await collect({ includeUsage: true });
  assert.equal(mismatch.stale, true);
  assert.deepEqual(mismatch.groups, []);
  assert.equal(mismatch.usage, null);
  assert.equal(mismatch.quotaContext, quotaContextKey('local', other));
  await tel.ensureMetricsCollector(remote);
  assert.equal(remote._usageScopeVerified, true);
  assert.equal(remote.detectedScopeKey, 'ssh:remote-box');
  assert.equal(tel._entryStores.has(remote), true);
});

const quotaBucket = remainingFraction => ({ bucketId: 'gemini-5h', window: '5h', remainingFraction });

function remoteRenderer(t, ls, provider) {
  const root = { __reactFiber$1: { memoizedProps: { value: ls } } };
  const anchor = { __reactFiber$1: { memoizedProps: provider } };
  const ctx = vm.createContext({ document: { getElementById: () => root, querySelectorAll: () => [anchor] } });
  const entry = { pageId: 'main', detectedScopeKey: 'ssh:home', sidebarDocument: 1, session: {
    evaluate: expr => vm.runInContext(expr, ctx),
  } };
  const tel = new TelemetrySubsystem({ rootDir: ROOT });
  t.after(() => tel.disposeAll());
  return tel.ensureMetricsCollector(entry);
}

test('same-document account replacement drops the cached Redux provider on the fast dispatcher path', async t => {
  let email = 'a@example.org';
  const makeStore = summary => ({ getState: () => ({ trajectorySummaries: { summaries: { [CID_1]: { summary } } } }) });
  const provider = { store: makeStore('private A') };
  const collect = await remoteRenderer(t, {
    getUserStatus: () => ({ userStatus: { email } }),
    getCascadeTrajectory: () => makeTrajectory(CID_1),
    retrieveUserQuotaSummary: () => ({ buckets: [quotaBucket(0.42)] }),
  }, provider);
  const a = await collect({});
  assert.equal(a.conversations[0].title, 'private A');
  email = 'b@example.org';
  provider.store = makeStore('private B');
  const b = await collect({ force: true, selectLatest: false });
  assert.notEqual(b.quotaContext, a.quotaContext);
  assert.deepEqual(b.conversations, []);
  assert.equal((await collect({})).conversations[0].title, 'private B');
});

test('remote list and trajectory failures cannot fall through to another account on the same host', async t => {
  let offline = true;
  const entries = ['A', 'B'].map(account => ({
    pageId: account, quotaAccountHash: account, detectedScopeKey: 'ssh:home', _usageScopeVerified: true,
    session: { async evaluate(expr) {
      if (account === 'B' && offline) return { ok: false, error: 'offline' };
      return { ok: true, data: expr.includes('"method":"GetCascadeTrajectory"')
        ? { unchanged: true, numTotalSteps: account === 'A' ? 1 : 2 }
        : { trajectorySummaries: { [CID_1]: { summary: `private ${account}` } } } };
    } },
  }));
  const tel = new TelemetrySubsystem({ rootDir: ROOT, getSessions: () => entries });
  t.after(() => tel.disposeAll());
  const entry = entries[1];
  const list = () => tel.fetchUsageRollupBatch([], { entry, action: 'list-summaries' });
  const client = tel.createScopedRendererClient(entry, 'ssh:home');
  assert.deepEqual((await list()).summaries, []);
  await assert.rejects(client.trajectory(CID_1), /offline/);
  offline = false;
  assert.equal((await client.call('GetAllCascadeTrajectories')).trajectorySummaries[CID_1].summary, 'private B');
  assert.equal((await client.trajectory(CID_1)).numTotalSteps, 2);
});

test('Pulse drops warm quota on an opted-out switch and verifies the next hover', async t => {
  let account = 'A', reads = 0;
  const collect = await remoteRenderer(t, {
    getUserStatus() { reads++; return { userStatus: { email: `${account}@example.org` } }; },
    getCascadeTrajectory: ({ cascadeId }) => makeTrajectory(cascadeId, { usedTokens: account === 'A' ? 120000 : 90000 }),
    retrieveUserQuotaSummary() { reads++; return { buckets: [quotaBucket(account === 'A' ? 0.23 : 0.95)] }; },
  }, {});
  const { doc } = createFusionDom();
  const win = { location: { href: `/c/${CID_1}` }, __agPrismMetricsBridge: { getMetrics: collect } };
  const ctl = telemetryBar.createTelemetryController({ win, doc });
  t.after(() => ctl.destroy());
  const a = await ctl.refresh({ conversationId: CID_1, includeQuota: true });
  assert.equal(a.groups[0].windows['5h'].remaining, 0.23);
  account = 'B';
  win.location.href = `/c/${CID_2}`;
  const switched = await ctl.refresh({ conversationId: CID_2, immediate: true, includeQuota: false });
  assert.equal(reads, 2);
  assert.equal(switched.speed.context.usedTokens, 90000);
  assert.deepEqual(switched.groups, []);
  assert.notEqual(switched.quotaContext, a.quotaContext);
  const hover = await ctl.refresh({ conversationId: CID_2, includeQuota: true });
  assert.equal(hover.groups[0].windows['5h'].remaining, 0.95);
  assert.equal(reads, 4);
});

test('Redux pending and rejected retries cannot lift the account freshness barrier', async t => {
  let email = 'a@example.org';
  const query = { status: 'fulfilled', fulfilledTimeStamp: Date.now() - 5000, data: { buckets: [quotaBucket(0.23)] } };
  const provider = { store: { getState: () => ({ modelQuotaApi: { queries: { all: query } } }) } };
  const collect = await remoteRenderer(t, {
    getUserStatus: () => ({ userStatus: { email, cascadeModelConfigData: {
      clientModelConfigs: [{ label: 'Gemini', quotaInfo: { remainingFraction: 0.95 } }],
    } } }),
    getCascadeTrajectory() {},
  }, provider);
  const read = async () => (await collect({ quotaRefresh: true, selectLatest: false })).groups[0].windows['5h'].remaining;
  assert.equal(await read(), 0.23);
  email = 'b@example.org';
  for (const status of ['rejected', 'pending', 'rejected', 'fulfilled']) {
    query.status = status;
    assert.equal(await read(), 0.95, status);
  }
  query.data.buckets = [quotaBucket(0.72)];
  query.fulfilledTimeStamp = Date.now() + 1;
  assert.equal(await read(), 0.72);
});

test('direct invalid quota timestamps remain unknown through renderer, guard and store', async t => {
  let stamp;
  const collect = await remoteRenderer(t, {
    getUserStatus: () => ({ userStatus: { email: 'a@example.org' } }),
    getCascadeTrajectory() {},
    retrieveUserQuotaSummary: () => ({ buckets: [quotaBucket(0.25)], ...stamp }),
  }, {});
  const read = () => collect({ force: true, selectLatest: false });
  for (stamp of [{ sourceUpdatedAt: Number.MAX_SAFE_INTEGER }, { sourceUpdatedAt: null }, { fetchedAt: null }]) {
    const invalid = await read();
    assert.equal(invalid.quotaUpdatedAt, null);
    assert.equal(invalid.stale, true);
  }
  stamp = {};
  const valid = await read();
  assert.ok(Date.parse(valid.quotaUpdatedAt) > 0);
  assert.equal(valid.stale, false);
});

test('A quota-only account switch invalidates remote summaries and trajectories and rejects retained failed quota', async t => {
  let email = 'a@example.test', failed = false, remaining = 0.23, summary;
  const client = {
    server: { pid: 0, scopeKey: 'ssh:home' },
    discover() { return this.server; },
    resetTrajectories() { summary = null; },
    async call(method) {
      if (method === 'GetUserStatus') return { userStatus: { email, cascadeModelConfigData: {
        clientModelConfigs: [{ label: 'Gemini', quotaInfo: { remainingFraction: 0.95, resetTime: Number.MAX_SAFE_INTEGER } }],
      } } };
      if (method === 'GetAllCascadeTrajectories') {
        summary ||= { trajectorySummaries: { [CID_1]: { summary: email } } };
        return summary;
      }
      return normalizeRendererQuotaSummary({ buckets: [quotaBucket(remaining)], quotaSource: 'redux-cache',
        refreshCapable: false, readFailed: failed, fulfilled: !failed, fulfilledTimeStamp: Date.now() + 1 });
    },
    async trajectory(id) { return makeTrajectory(id, { usedTokens: email.startsWith('a') ? 120000 : 90000 }); },
  };
  const store = new MetricsStore(client, { background: null, history: { load() {}, save() {} } });
  t.after(() => store.dispose());
  const read = () => store.snapshot({ selectLatest: false, quotaRefresh: true });
  const a = await store.snapshot();
  assert.equal(a.groups[0].windows['5h'].remaining, 0.23);
  assert.equal(a.conversations[0].title, email);
  assert.equal(a.speed.context.usedTokens, 120000);
  email = 'b@example.test';
  failed = true;
  for (const b of [await read(), await read()]) {
    assert.notEqual(b.quotaContext, a.quotaContext);
    assert.deepEqual(b.conversations, []);
    assert.equal(b.groups[0].windows['5h'].remaining, 0.95);
    assert.equal(b.quotaSource, 'user-status');
  }
  const selected = await store.snapshot({ includeQuota: false });
  assert.equal(selected.conversations[0].title, email);
  assert.equal(selected.speed.context.usedTokens, 90000);
  failed = false;
  remaining = 0.72;
  assert.equal((await read()).groups[0].windows['5h'].remaining, 0.72);
  client.server.scopeKey = 'ssh:other';
  failed = true;
  assert.equal((await read()).groups[0].windows['5h'].remaining, 0.95);
});

test('Conversation switches reuse fulfilled Redux quota only for the same account and server scope', async t => {
  const cached = normalizeRendererQuotaSummary({
    quotaSource: 'redux-cache', refreshCapable: false, fulfilled: true, fulfilledTimeStamp: Date.now() - 10000,
    buckets: [quotaBucket(.23), { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: .74 }],
  });
  for (const [nextEmail, nextScope, reuse] of [
    ['a@example.test', 'local', true],
    ['b@example.test', 'local', false],
    ['a@example.test', 'ssh:other', false],
  ]) {
    let email = 'a@example.test', scopeKey = 'local';
    const store = new MetricsStore({
      discover: () => ({ pid: 1, scopeKey }),
      call(method) {
        if (method === 'GetUserStatus') return { userStatus: { email, cascadeModelConfigData: {
          clientModelConfigs: [{ label: 'Gemini', quotaInfo: { remainingFraction: .95, window: '5h' } }],
        } } };
        if (method === 'RetrieveUserQuotaSummary') return cached;
      },
      trajectory: async id => makeTrajectory(id),
    }, { background: null, history: { load() {}, save() {} } });
    t.after(() => store.dispose());
    const read = conversationId => store.snapshot({ conversationId, quotaRefresh: true });
    const a = await read(CID_1);
    assert.equal(a.quotaSource, 'redux-cache');
    assert.equal(a.groups[0].windows.weekly.remaining, .74);
    email = nextEmail;
    scopeKey = nextScope;
    const b = await read(CID_2);
    assert.equal(b.quotaContext === a.quotaContext, reuse);
    assert.equal(b.quotaSource, reuse ? 'redux-cache' : 'user-status', email + ' ' + scopeKey);
    assert.equal(b.groups[0].windows['5h'].remaining, reuse ? .23 : .95);
    assert.equal(b.groups[0].windows.weekly.available, reuse);
    if (reuse) assert.equal(b.groups[0].windows.weekly.remaining, .74);
  }
});

test('Scope reset detaches pending quota reads and a late reply cannot clear the replacement request', async t => {
  const pending = [];
  const store = new MetricsStore({
    call(method) {
      if (method === 'GetUserStatus') return { userStatus: { email: 'a@example.test' } };
      return new Promise(resolve => pending.push(resolve));
    },
  }, { background: null });
  t.after(() => store.dispose());
  const old = store.refreshQuota(true);
  await Promise.resolve();
  store.resetScope();
  const current = store.refreshQuota(true);
  await Promise.resolve();
  assert.equal(pending.length, 2);
  pending.shift()({ buckets: [quotaBucket(0.23)] });
  await assert.rejects(old);
  const joined = store.refreshQuota(true);
  await Promise.resolve();
  assert.equal(pending.length, 1);
  pending.shift()({ buckets: [quotaBucket(0.95)] });
  await Promise.all([current, joined]);
  assert.equal(store.quota[0].windows['5h'].remaining, 0.95);
});

test('Redux quota freshness stays unknown for missing or out-of-range source time even with a fresh fetch time', async t => {
  let sourceUpdatedAt;
  const store = new MetricsStore({
    discover: () => ({ pid: 1 }),
    call: method => method === 'GetUserStatus' ? { userStatus: {} } : {
      buckets: [quotaBucket(0.5)], quotaSource: 'redux-cache', refreshCapable: false, sourceUpdatedAt, fetchedAt: Date.now(),
    },
  }, { background: null });
  t.after(() => store.dispose());
  for (sourceUpdatedAt of [0, undefined, -1, NaN, Number.MAX_SAFE_INTEGER, 8.64e15]) {
    const snap = await store.snapshot({ selectLatest: false, force: true });
    assert.equal(snap.quotaUpdatedAt, sourceUpdatedAt === 8.64e15 ? '+275760-09-13T00:00:00.000Z' : null);
    assert.equal(snap.groups[0].windows['5h'].remaining, 0.5);
  }
});

test('Backend trajectory caching: >=200-step 20s TTL + compaction/sharp-drop bust, settled cache invalidation, HTTP TrajectoryReader rewind & ScopedRenderer race guard', async (t) => {
  // 1) Long running conversation (>=200 steps) keeps 20s TTL on normal growth, breaks on compaction or >=30% & >=10k drop
  let trajCalls = 0;
  let trajCwu = null;
  let peekState = {
    status: 'CASCADE_RUN_STATUS_RUNNING',
    stepCount: 220,
    lastModifiedTime: '2026-11-26T10:05:00.000Z',
    contextWindowUsage: { estimatedTokensUsed: 395000, maxContextTokens: 512000, estimatedAfterCompaction: false, lastStepIndex: 219 },
  };
  const client = new AntigravityClient({
    rendererRpc: async (method) => {
      if (method === 'PeekContextState') return peekState;
      if (method === 'GetCascadeTrajectory') {
        trajCalls += 1;
        return makeTrajectory(CID_1, { status: peekState.status, numTotalSteps: peekState.stepCount, usedTokens: 380000, cwu: trajCwu });
      }
      return null;
    },
  });
  client.server = { mode: 'renderer-proxy', pid: 0, port: 0, csrf: '' };
  client.discoveredAt = client.now();

  await client.trajectory(CID_1);
  assert.equal(trajCalls, 1);
  const cacheKey = `local::${CID_1.toLowerCase()}`;
  const entry = client._proxyTrajCache.get(cacheKey);
  entry.at = Date.now() - 5000;
  entry.peekAt = Date.now() - 5000;
  const t2 = await client.trajectory(CID_1);
  assert.equal(trajCalls, 1, 'Normal growth reuses cached trajectory in-place');
  assert.equal(t2.contextWindowUsage.estimatedTokensUsed, 395000);

  trajCwu = { estimatedTokensUsed: 28000, maxContextTokens: 512000, estimatedAfterCompaction: true, lastStepIndex: 220 };
  peekState = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 221, lastModifiedTime: '2026-11-26T10:05:08.000Z', contextWindowUsage: trajCwu };
  await client.trajectory(CID_1, { freshContext: true });
  assert.equal(trajCalls, 2);

  const entry2 = client._proxyTrajCache.get(cacheKey);
  entry2.ctxSig.used = 300000;
  entry2.ctxSig.afterCompact = false;
  entry2.at = Date.now() - 4000;
  entry2.peekAt = Date.now() - 4000;
  trajCwu = { estimatedTokensUsed: 32000, maxContextTokens: 512000, estimatedAfterCompaction: false, lastStepIndex: 221 };
  peekState = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 222, lastModifiedTime: '2026-11-26T10:05:15.000Z', contextWindowUsage: trajCwu };
  await client.trajectory(CID_1);
  assert.equal(trajCalls, 3, 'Sharp token drop (>=30% & >=10k) must bust 20s TTL');

  // 2) Settled cache detects first lastModifiedTime change & IDLE -> RUNNING transition
  let settledCalls = 0;
  let settledPeek = { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 4, lastModifiedTime: '2026-11-26T10:00:05.000Z', contextWindowUsage: null };
  const settledClient = new AntigravityClient({
    rendererRpc: async (method) => {
      if (method === 'PeekContextState') return settledPeek;
      if (method === 'GetCascadeTrajectory') {
        settledCalls += 1;
        return makeTrajectory(CID_1, { status: settledPeek.status, numTotalSteps: settledPeek.stepCount });
      }
      return null;
    },
  });
  settledClient.server = { mode: 'renderer-proxy', pid: 0, port: 0, csrf: '' };
  settledClient.discoveredAt = settledClient.now();
  await settledClient.trajectory(CID_1);
  settledPeek = { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 4, lastModifiedTime: '2026-11-26T10:00:20.000Z', contextWindowUsage: null };
  await settledClient.trajectory(CID_1, { freshContext: true });
  assert.equal(settledCalls, 2);
  settledPeek = { status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 4, lastModifiedTime: '2026-11-26T10:00:20.000Z', contextWindowUsage: null };
  await settledClient.trajectory(CID_1, { freshContext: true });
  assert.equal(settledCalls, 3);

  // 3) HTTP Direct TrajectoryReader freshContext bypasses throttle & rewinds pending CHECKPOINT + backgroundOnly cooldown bypass
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-http-tr-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  let summaryCalls = 0;
  let checkpointDone = false;
  let nowMs = 1795600000000;
  const stepsOffsets = [];
  const reader = new TrajectoryReader({
    now: () => nowMs,
    async discover() { return { pid: 100, port: 43210, csrf: 'tok' }; },
    async call(method, body) {
      if (method === 'GetAllCascadeTrajectories') {
        summaryCalls += 1;
        return { trajectorySummaries: { [CID_1]: { cascadeId: CID_1, stepCount: 4, status: checkpointDone ? 'CASCADE_RUN_STATUS_IDLE' : 'CASCADE_RUN_STATUS_RUNNING', lastModifiedTime: checkpointDone ? '2026-11-26T10:02:10.000Z' : '2026-11-26T10:02:00.000Z' } } };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        const offset = Number(body?.stepOffset || 0);
        stepsOffsets.push(offset);
        const all = [
          { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { createdAt: '2026-11-26T10:00:00.000Z' } },
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-11-26T10:00:02.000Z', completedAt: '2026-11-26T10:00:05.000Z' }, plannerResponse: { response: 'hi', toolCalls: [] } },
          { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: checkpointDone ? 'CORTEX_STEP_STATUS_DONE' : 'CORTEX_STEP_STATUS_RUNNING', metadata: { createdAt: '2026-11-26T10:02:00.000Z' }, checkpoint: { checkpointIndex: 1, intentOnly: false, summaryTokens: 18000 } },
          { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-11-26T10:02:05.000Z', completedAt: '2026-11-26T10:02:06.000Z' }, plannerResponse: { response: 'next', toolCalls: [] } },
        ];
        return { steps: all.slice(offset), numTotalSteps: all.length };
      }
      if (method === 'GetCascadeTrajectoryGeneratorMetadata') {
        const offset = Number(body?.generatorMetadataOffset || 0);
        return { generatorMetadata: [makeChatGen(3, '2026-11-26T10:02:05.000Z', 420000)].slice(offset), numTotalGeneratorMetadata: 1 };
      }
      return {};
    },
  });
  const r1 = await reader.read(CID_1, { force: false });
  assert.equal(r1.trajectory.steps[2].status, 'CORTEX_STEP_STATUS_RUNNING');
  checkpointDone = true;
  nowMs += 500;
  const r2 = await reader.read(CID_1, { force: false, freshContext: true });
  assert.equal(summaryCalls, 2);
  assert.ok(stepsOffsets.includes(2));
  assert.equal(r2.trajectory.steps[2].status, 'CORTEX_STEP_STATUS_DONE');

  const bgStore = new MetricsStore({ dataDir: tmpDir });
  t.after(() => bgStore.dispose());
  let bgStarted = 0;
  bgStore.client.server = { pid: 100, port: 43210, csrf: 'tok' };
  bgStore.client.reader.summary = async () => ({ stepCount: 1801, lastModifiedTime: '2026-11-26T10:03:00.000Z', status: 'CASCADE_RUN_STATUS_IDLE' });
  bgStore.background = { state: () => ({ state: 'idle' }), request: () => { bgStarted += 1; return true; }, dispose: () => {} };
  bgStore.sessions.set(CID_1, {
    data: { context: { usedTokens: 450000, maxTokens: 512000, usedFraction: 0.88 } },
    updatedAt: Date.now() - 5000,
    backgroundOnly: true,
    backgroundReady: true,
    backgroundCompletedAt: Date.now() - 1000,
    backgroundCheckedAt: Date.now() - 100,
    backgroundRevision: JSON.stringify([1800, '2026-11-26T10:00:00.000Z', 'CASCADE_RUN_STATUS_IDLE', null]),
    pending: null,
  });
  await bgStore.session(CID_1, false, { freshContext: true });
  assert.equal(bgStarted, 1);

  // 4) createScopedRendererClient keeps newer force/freshContext response against out-of-order completion
  const pending = [];
  const scoped = createScopedRendererClient({ invokeRendererLsRpc: () => new Promise((r) => pending.push(r)) }, { pageId: 'p1' }, 'local');
  const older1 = scoped.trajectory(CID_1);
  const fresh1 = scoped.trajectory(CID_1, { freshContext: true });
  const v2 = { version: 2, status: 'CASCADE_RUN_STATUS_IDLE' };
  const v1 = { version: 1, status: 'CASCADE_RUN_STATUS_IDLE' };
  pending[1](v2);
  assert.equal(await fresh1, v2);
  pending[0](v1);
  assert.equal(await older1, v1);
  assert.equal(await scoped.trajectory(CID_1), v2);

  const older2 = scoped.trajectory(CID_2);
  const force2 = scoped.trajectory(CID_2, { force: true });
  const stale2 = { version: 10, status: 'CASCADE_RUN_STATUS_IDLE' };
  const fresh2 = { version: 11, status: 'CASCADE_RUN_STATUS_IDLE' };
  pending[2](stale2);
  assert.equal(await older2, stale2);
  const joined = scoped.trajectory(CID_2);
  pending[3](fresh2);
  assert.equal(await force2, fresh2);
  assert.equal(await joined, fresh2);
});

test('trajectoryMetrics: cwuSharpDrop recovery & Issue #221 multimodal PDF 512K calibration with checkpoint isolation', () => {
  const t0 = '2026-11-30T10:00:00.000Z';
  const t1 = '2026-11-30T10:00:10.000Z';
  const tCp = '2026-11-30T10:01:00.000Z';

  // cwuSharpDrop recovers without estimatedAfterCompaction flag
  const dropped = trajectoryMetrics(makeTrajectory(CID_1, {
    usedTokens: 460800,
    createdIso: t0,
    completedIso: t0,
    cwu: { estimatedTokensUsed: 25600, maxContextTokens: 512000, estimatedAfterCompaction: false, lastStepIndex: 1 },
  }));
  assert.equal(dropped.context.usedTokens, 25600);
  assert.equal(dropped.context.compacted, true);

  // Issue #221: PDF usage = 3278 + 154065 + 0 + 5657 = 163000 calibrates under-reported 30.6K
  const pdfUsage = { inputTokens: '3278', cacheReadTokens: '154065', cacheWriteTokens: '0', outputTokens: '6000', responseOutputTokens: '5657', thinkingOutputTokens: '343' };
  const pdfBranch3 = trajectoryMetrics({
    status: 'CASCADE_RUN_STATUS_IDLE',
    numTotalSteps: 2,
    numTotalGeneratorMetadata: 1,
    trajectory: {
      cascadeId: CID_1,
      steps: [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { createdAt: t0 } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: t1, completedAt: t1 }, plannerResponse: { response: 'summary', toolCalls: [] } },
      ],
      generatorMetadata: [makeChatGen(1, t0, 30600, 512000, 'pdf-1', pdfUsage)],
    },
  });
  assert.equal(pdfBranch3.context.usedTokens, 163000);

  // Post-compaction pass-through keeps 26K despite prior 163K PDF usage
  const postCompact = trajectoryMetrics({
    status: 'CASCADE_RUN_STATUS_IDLE',
    numTotalSteps: 3,
    numTotalGeneratorMetadata: 1,
    contextWindowUsage: { estimatedTokensUsed: 26000, maxContextTokens: 512000, estimatedAfterCompaction: true, lastStepIndex: 2 },
    trajectory: {
      cascadeId: CID_1,
      steps: [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { createdAt: t0 } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: t1, completedAt: t1 }, plannerResponse: { response: 'summary', toolCalls: [] } },
        { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: 'CORTEX_STEP_STATUS_DONE', metadata: { createdAt: tCp, completedAt: tCp }, checkpoint: { checkpointIndex: 1, intentOnly: false, summaryTokens: 26000 } },
      ],
      generatorMetadata: [makeChatGen(1, t0, 30600, 512000, 'pdf-1', pdfUsage)],
    },
  });
  assert.equal(postCompact.context.usedTokens, 26000);
  assert.equal(postCompact.context.compacted, true);

  // Non-main CHECKPOINT generator must NOT pollute main PLANNER_RESPONSE calibration
  const cpIsolated = trajectoryMetrics({
    status: 'CASCADE_RUN_STATUS_IDLE',
    numTotalSteps: 3,
    numTotalGeneratorMetadata: 2,
    trajectory: {
      cascadeId: CID_1,
      steps: [
        { type: 'CORTEX_STEP_TYPE_USER_INPUT', metadata: { createdAt: t0 } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: t1, completedAt: t1 }, plannerResponse: { response: 'summary', toolCalls: [] } },
        { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: 'CORTEX_STEP_STATUS_DONE', metadata: { createdAt: tCp, completedAt: tCp }, checkpoint: { checkpointIndex: 1, intentOnly: true } },
      ],
      generatorMetadata: [
        makeChatGen(1, t0, 30600, 512000, 'pdf-1', pdfUsage),
        {
          stepIndices: [2],
          chatModel: {
            model: 1427,
            usage: { inputTokens: '900000', cacheReadTokens: '0', cacheWriteTokens: '0', outputTokens: '500', responseOutputTokens: '500', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', responseId: 'cp-2' },
            chatStartMetadata: { createdAt: tCp, startStepIndex: 2 },
          },
        },
      ],
    },
  });
  assert.equal(cpIsolated.context.usedTokens, 163000);
});

test('Quota classification, pool selection, uniform pace status', () => {
  const nowMs = Date.parse('2026-11-18T06:00:00.000Z');
  const unifiedGemini = {
    id: 'gemini',
    name: 'Gemini Models',
    description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Argon, Gemini 3.8 Flash',
    windows: {
      '5h': { available: true, id: 'gemini-5h', remaining: 0.72, resetAt: new Date(nowMs + 2.5 * 3600 * 1000).toISOString() },
      weekly: { available: true, id: 'gemini-weekly', remaining: 0.84, resetAt: new Date(nowMs + 4 * 86400 * 1000).toISOString() },
    },
  };
  const dedicatedArgon = {
    id: 'gemini-argon-wtu',
    name: 'Gemini (Argon)',
    description: 'Models within this group: Gemini 4 Argon',
    windows: {
      '5h': { available: false },
      weekly: { available: true, id: 'gemini-argon-wtu-weekly', remaining: 0.2, resetAt: new Date(nowMs + 5 * 86400 * 1000).toISOString() },
    },
  };
  const claudePool = {
    id: 'claude',
    name: 'Claude / GPT',
    description: 'Models within this group: Claude Opus 4.6, GPT-OSS',
    windows: { '5h': { available: true, id: 'claude-5h', remaining: 0.9, resetAt: new Date(nowMs + 4 * 3600 * 1000).toISOString() } },
  };

  assert.equal(usageCore.quotaGroupKind(unifiedGemini), 'gemini');
  assert.equal(usageCore.quotaGroupLabel(unifiedGemini, 'en'), 'Gemini');
  assert.equal(usageCore.quotaGroupKind(dedicatedArgon), 'gemini-argon');
  assert.equal(usageCore.quotaGroupKind(claudePool), 'claude');
  assert.equal(usageCore.quotaGroupKind({ id: 'group-2', name: 'Quota Group 3', windows: { weekly: { available: true, id: 'gemini-argon-wtu-weekly' } } }), 'gemini-argon');
  assert.equal(usageCore.quotaGroupKind({ id: '3p', name: 'Third-party Models', description: 'Claude Sonnet 4.6, GPT-5.2' }), 'claude');
  assert.equal(usageCore.quotaGroupKind({ id: 'group-0', name: 'Quota Group 1', description: 'Gemini 4 Carbon, Gemini 4 Argon' }), 'gemini');
  assert.equal(usageCore.quotaGroupKind({ id: 'group-9', name: 'Special Pool', description: 'Weekly WTU allowance for Argon preview' }), 'gemini-argon');
  assert.equal(usageCore.quotaGroupKind(null), 'other');

  // Unified vs legacy split selection
  assert.equal(usageCore.chooseQuotaGroup([claudePool, unifiedGemini], 'Gemini 4 Argon (High)')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup([dedicatedArgon, unifiedGemini, claudePool], 'Gemini 4 Argon (High)')?.id, 'gemini-argon-wtu');
  assert.equal(usageCore.chooseQuotaGroup([dedicatedArgon, unifiedGemini, claudePool], 'Gemini 4 Carbon (High)')?.id, 'gemini');
  assert.equal(usageCore.chooseQuotaGroup([dedicatedArgon, unifiedGemini, claudePool], 'Claude Sonnet 4.6')?.id, 'claude');

  assert.equal(usageCore.uniformPace(unifiedGemini.windows['5h'], '5h', nowMs).paceStatus, 'slow');
  assert.equal(usageCore.uniformPace(dedicatedArgon.windows.weekly, 'weekly', nowMs).paceStatus, 'critical');
});

// ==================== 3. Home Studio Model Colors, SVG Chart, Shell Decoupling & Storage Budget ====================

test('Home Studio returns an empty expression when the quota module is missing', t => {
  const { createStudioChannelBuilders } = require('../src/channels/builders-studio.cjs');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-incomplete-studio-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const frontend = path.join(rootDir, 'src', 'frontend');
  fs.mkdirSync(frontend, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'src/frontend/home-studio-panel.js'), path.join(frontend, 'home-studio-panel.js'));
  const bundleCache = { getChannelMemCache: () => null, resolveChannelAssetsWithDiskCache: opts => opts.compileFn() };
  const studio = createStudioChannelBuilders({ rootDir, bundleCache, loadLocalesModuleFresh: () => null });
  assert.equal(studio.buildHomeStudioChannelExpression({ homeLayout: 'studio' }), '');
});

test('Home Studio model colors (10/16/32 unique), Models tab swatches/SVG chart, shell/body decoupling & prism rim preservation', () => {
  const models10 = [
    'Gemini 4 Carbon', 'Gemini 4 Neon', 'Gemini 4 Hydrogen', 'Gemini 3.1 Pro',
    'Claude Opus 4.5', 'Claude Sonnet 4.5', 'GPT-5', 'o3-mini', 'DeepSeek R1', 'Qwen 2.5 Max',
  ];
  const mapA = homeStudioPanel.resolveHomeModelColours(models10);
  const mapB = homeStudioPanel.resolveHomeModelColours([...models10].reverse());
  assert.deepEqual(mapA, mapB, 'Color assignment must be order-independent');
  assert.equal(new Set(models10.map((id) => mapA[id].dark)).size, 10);
  assert.equal(new Set(models10.map((id) => mapA[id].light)).size, 10);
  assert.equal(mapA['Gemini 4 Carbon'].camp, 'gemini');
  assert.equal(mapA['Claude Opus 4.5'].camp, 'claude');
  assert.equal(mapA['GPT-5'].camp, 'gpt');
  assert.equal(mapA['DeepSeek R1'].camp, 'deepseek');

  const models32 = Array.from({ length: 32 }, (_, i) => `Custom-Model-${i + 1}`);
  const map32 = homeStudioPanel.resolveHomeModelColours(models32);
  assert.equal(new Set(models32.map((id) => map32[id].dark)).size, 32);
  assert.equal(new Set(models32.map((id) => map32[id].light)).size, 32);

  // CSS & runtime shell/body decoupling + 12-model legend/bar matching + pure SVG area-line chart
  const styleCss = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
  const homePanelLine = styleCss.split('\n').find((l) => l.startsWith('.ag-cs-home-panel{')) || '';
  assert.ok(homePanelLine.includes('overflow:hidden;') && !homePanelLine.includes('overflow-y:auto'));
  const homePanelSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/home-studio-panel.js'), 'utf8');
  assert.equal(homePanelSrc.includes('repeating-linear-gradient'), false);
  assert.equal(homePanelSrc.includes('ag-cs-qbar-hatch'), false);
  assert.equal(cdp.RUNTIME_PARTS.includes('home-studio-panel.js'), false);

  const dom = createStudioDom('obsidian-prism — Antigravity');
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLs = globalThis.localStorage;
  const prevRaf = globalThis.requestAnimationFrame;
  const modelList = [...models10, 'Gemini 3 Flash', 'Claude Haiku 4.5'];
  const dayModels = Object.fromEntries(modelList.map((id, idx) => [id, (12 - idx) * 1000]));
  const stubUsageCore = {
    ...usageCore,
    HOME_MODEL_ROWS: 20,
    aggregateUsageRollup: () => ({
      workspaces: [],
      sessions: 12,
      calls: 48,
      tokens: 78000,
      subagentTokens: 0,
      cacheHitRate: 0.5,
      activeDays: 3,
      model: modelList[0],
      grid: { cells: [] },
      models: modelList.map((id, idx) => ({ id, tokens: (12 - idx) * 1000, sessions: 1, input: (12 - idx) * 700, output: (12 - idx) * 300, cacheHitRate: 0.5 })),
      modelDays: [
        { date: '2026-11-23', models: { [modelList[0]]: 4000 } },
        { date: '2026-11-24', models: { [modelList[0]]: 12000 } },
        { date: '2026-11-25', models: dayModels },
      ],
    }),
  };

  try {
    globalThis.localStorage = createMemoryStorage();
    globalThis.document = dom.doc;
    globalThis.window = { document: dom.doc };
    globalThis.requestAnimationFrame = () => 1;

    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore: stubUsageCore,
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => 'en',
      uiText: () => ({}),
      getDisplayName: () => '',
      ensureHooks: () => null,
      canMountRealCanvas: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    try {
      ctl.renderHomePanel(true);
      const panel = dom.home.querySelector('.ag-cs-home-panel');
      const panelBody = panel?.querySelector('.ag-cs-home-panel-body');
      assert.ok(panel && panelBody && panelBody.parentElement === panel);

      const heatTip = dom.home.querySelector('.ag-cs-home-heat-hint');
      assert.equal(heatTip?.getAttribute('translate'), 'no');
      assert.equal(heatTip?.getAttribute('data-ag-no-i18n'), '');

      const rimCv = dom.makeNode('canvas', { className: 'ag-cs-prism-rim-cv' });
      panel.appendChild(rimCv);

      dom.home.querySelector('[data-tab="models"]').click();
      assert.equal(rimCv.parentElement, panel, 'Tab switch must preserve .ag-cs-prism-rim-cv on outer shell');
      assert.equal(dom.innerHtmlWrites.length, 0);

      const swatches = dom.home.querySelectorAll('.ag-cs-home-model-swatch');
      const segs = dom.home.querySelectorAll('.ag-cs-home-chart-seg');
      assert.equal(swatches.length, 12);
      assert.equal(new Set(swatches.map((s) => s.style.getPropertyValue('--_mc-d'))).size, 12);
      assert.ok(segs.length >= 12);
      assert.equal(dom.home.querySelector('.ag-cs-home-chart-svg')?.namespaceURI, 'http://www.w3.org/2000/svg');
      assert.ok(dom.svgCreated.includes('linearGradient') && dom.svgCreated.includes('path'));

      dom.home.querySelector('[data-tab="quotas"]').click();
      assert.equal(rimCv.parentElement, panel);
      ctl.unmountPanelSeat();
      assert.equal(dom.home.querySelector('.ag-cs-home-panel'), null);
    } finally {
      ctl.dispose();
    }
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
  }
});

test('Home Studio tiered storage budget: >700KB -> <80KB lossless, 2MB+ stress, async IndexedDB hydration, Ch12 VM & prototype-pollution block', async () => {
  const nowDate = new Date();
  const makeCtl = (ls, idb = null) => {
    const prev = { ls: globalThis.localStorage, idb: globalThis.indexedDB, win: globalThis.window, doc: globalThis.document };
    homeStorage.resetIdbHandle();
    globalThis.localStorage = ls;
    if (idb) globalThis.indexedDB = idb;
    else delete globalThis.indexedDB;
    globalThis.window = globalThis;
    globalThis.document = {
      title: 'obsidian-prism - Antigravity',
      documentElement: { setAttribute() {}, removeAttribute() {}, getAttribute: () => null },
      body: null,
      head: null,
      querySelector: () => null,
      getElementById: () => null,
    };
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore,
      storageUsageCacheKey: 'ag-prism:trajRollup.v1',
      getHomeLayout: () => 'studio',
      getLang: () => 'zh-CN',
      uiText: () => ({}),
      getDisplayName: () => '',
      ensureHooks: () => null,
      canMountRealCanvas: () => false,
      setAttrIfChanged: () => {},
      runGuardedMut: (fn) => fn(),
    });
    return {
      ctl,
      restore() {
        try { ctl.dispose(); } catch {}
        homeStorage.resetIdbHandle();
        if (prev.ls === undefined) delete globalThis.localStorage; else globalThis.localStorage = prev.ls;
        if (prev.idb === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = prev.idb;
        if (prev.win === undefined) delete globalThis.window; else globalThis.window = prev.win;
        if (prev.doc === undefined) delete globalThis.document; else globalThis.document = prev.doc;
      },
    };
  };

  // 1) 1200-record >700KB shrinks to <80KB with 100% lossless stats & dirty-bit guard
  const legacyObj = makeBloatedLegacyRecords(1200, { daysPerRecord: 2, modelsPerDay: 2, baseDate: nowDate });
  const legacyJson = JSON.stringify(legacyObj);
  assert.ok(legacyJson.length > 700000);
  const expectedAll = usageCore.aggregateUsageRollup(Object.values(legacyObj), 'all', 0.07, 'zh-CN', nowDate, { includeArchived: true });
  const expectedAct = usageCore.aggregateUsageRollup(Object.values(legacyObj), 'all', 0.07, 'zh-CN', nowDate, { includeArchived: false });

  const ls1 = createMemoryStorage({ 'ag-prism:trajRollup.v1': legacyJson });
  const h1 = makeCtl(ls1, null);
  try {
    assert.equal(h1.ctl.getUsageRecordsCount(), 1200);
    assert.equal(h1.ctl.flushUsageCacheNow(), true);
    const compactJson = ls1.getItem('ag-prism:trajRollup.v1');
    assert.ok(compactJson.length <= homeStorage.LS_CHAR_BUDGET && compactJson.length < 80 * 1024);
    const recAll = usageCore.aggregateUsageRollup(Object.values(JSON.parse(compactJson)), 'all', 0.07, 'zh-CN', nowDate, { includeArchived: true });
    const recAct = usageCore.aggregateUsageRollup(Object.values(JSON.parse(compactJson)), 'all', 0.07, 'zh-CN', nowDate, { includeArchived: false });
    assert.equal(recAll.tokens, expectedAll.tokens);
    assert.equal(recAll.sessions, expectedAll.sessions);
    assert.equal(recAll.archivedSessions, expectedAll.archivedSessions);
    assert.equal(recAll.subagentTokens, expectedAll.subagentTokens);
    assert.equal(recAct.tokens, expectedAct.tokens);

    ls1.resetSetItemCount();
    assert.equal(h1.ctl.flushUsageCacheNow(), false);
    h1.ctl.dispose();
    assert.equal(ls1.getSetItemCount(), 0);
  } finally {
    h1.restore();
  }

  // 2) 2MB+ stress stays <= 72,000 chars losslessly
  const hugeObj = makeBloatedLegacyRecords(1200, { daysPerRecord: 8, modelsPerDay: 4, baseDate: nowDate });
  const expHuge = usageCore.aggregateUsageRollup(Object.values(hugeObj), 'all', 0.07, 'zh-CN', nowDate, { includeArchived: true });
  const tiered = homeStorage.buildTieredLocalPayload(hugeObj);
  assert.ok(tiered.json.length <= homeStorage.LS_CHAR_BUDGET && tiered.hasColdBuckets);
  const recHuge = usageCore.aggregateUsageRollup(Object.values(JSON.parse(tiered.json)), 'all', 0.07, 'zh-CN', nowDate, { includeArchived: true });
  assert.equal(recHuge.tokens, expHuge.tokens);
  assert.equal(recHuge.archivedSessions, expHuge.archivedSessions);

  // 3) Async IndexedDB full ledger write + cold-start hydration without clobbering IDB
  const legacy300 = makeBloatedLegacyRecords(300, { daysPerRecord: 2, modelsPerDay: 2, baseDate: nowDate });
  const ls2 = createMemoryStorage({ 'ag-prism:trajRollup.v1': JSON.stringify(legacy300) });
  const idb = createMemoryIndexedDB();
  const c1 = makeCtl(ls2, idb);
  try {
    assert.equal(c1.ctl.flushUsageCacheNow(), true);
    await sleep(25);
    assert.equal(Object.keys(idb.readRaw('ag-prism-usage-v1', 'scopes', 'ag-prism:trajRollup.v1')?.records || {}).length, 300);
  } finally {
    c1.restore();
  }
  const putsBefore = idb.getPutCount();
  const c2 = makeCtl(ls2, idb);
  try {
    assert.equal(c2.ctl.getUsageRecordsCount(), 300);
    c2.ctl.flushUsageCacheNow();
    assert.equal(idb.getPutCount(), putsBefore, 'Un-hydrated cold state must never overwrite full IDB ledger');
    await sleep(30);
    assert.equal(c2.ctl.getUsageRecordsCount(), 300);
  } finally {
    c2.restore();
  }

  // 4) Ch12 VM mount/reuse & prototype-pollution defense
  const ch12Expr = cdp.buildHomeStudioChannelExpression({ ...cdp.DEFAULT_CONFIG, homeLayout: 'studio' }, { noDiskCache: true });
  assert.match(ch12Expr, /const targetHash = "([^"]+)"/);
  const ctx = {
    setTimeout, clearTimeout, console,
    document: { documentElement: { removeAttribute() {} }, getElementById: () => null, querySelectorAll: () => [] },
    location: { href: 'vscode-file://vscode-app/index.html' },
  };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx; ctx.top = ctx;
  const first = vm.runInNewContext(ch12Expr, ctx);
  assert.equal(first.ok, true);
  assert.equal(first.status, 'mounted');
  const second = vm.runInNewContext(ch12Expr, ctx);
  assert.equal(second.reused, true);

  const malDay = '{"days":{"__proto__":{"calls":7,"total":99},"2026-01-01":{"models":{"__proto__":{"calls":3,"total":55}}}}}';
  const malMap = `{"__proto__":${malDay},"constructor":${malDay},"conv-safe":${malDay}}`;
  const lsMal = createMemoryStorage({ 'ag-prism:trajRollup.v1': malMap });
  const hMal = makeCtl(lsMal, null);
  try {
    homeStorage.compactRecord('conv-direct', JSON.parse(malDay));
    homeStorage.buildTieredLocalPayload(JSON.parse(malMap));
    assert.equal(hMal.ctl.getUsageRecordsCount(), 1);
    assert.equal(Object.prototype.calls, undefined);
  } finally {
    hMal.restore();
  }
});

// ==================== 4. usage-core, BigInt, Sidecar/Discovery, Deleted/Self-Root & Remote-SSH Isolation ====================

test('usage-core analyzers, delta merge, Swarm subagent inheritance, heatGrid, chartTicks & BigInt safety', () => {
  assert.equal(usageCore.formatCompactTokens(0), '0');
  assert.equal(usageCore.formatCompactTokens(1540), '1.5k');
  assert.equal(usageCore.formatCompactTokens(2500000000), '2.5B');
  assert.equal(usageCore.formatHomeHour(15, true), '下午 3 点');
  assert.equal(usageCore.formatHomeHour(14, false), '2 PM');

  // retryInfos fallback + chatModel + Swarm subagent workspace inheritance
  const isoDay = '2026-11-15T10:30:00.000Z';
  const mainRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [{ metadata: { createdAt: isoDay } }],
        generatorMetadata: [{ stepIndices: [0], chatModel: { modelDisplayName: 'Gemini 4 Carbon (High)', usage: { inputTokens: 2000, cacheReadTokens: 18000, outputTokens: 1000 } } }],
      },
    },
    { stepCount: 1, lastModifiedTime: isoDay, workspaces: [{ workspaceFolderAbsoluteUri: 'file:///c%3A/projects/obsidian-prism/' }] },
    'conv-main'
  );
  const subRec = usageCore.analyzeTrajectoryForUsage(
    {
      trajectory: {
        steps: [{ metadata: { createdAt: isoDay } }],
        generatorMetadata: [{
          stepIndices: [0],
          metadata: { value: { responseModel: 'claude-opus-5.5', retryInfos: [{ usage: { inputTokens: '100', outputTokens: '10' } }, { usage: { inputTokens: '5000', cacheReadTokens: '15000', outputTokens: '2000' } }] } },
        }],
      },
    },
    { stepCount: 1, lastModifiedTime: isoDay, trajectoryMetadata: { parentConversationId: 'conv-main', nestingDepth: 1 } },
    'conv-sub-1'
  );
  assert.equal(mainRec.workspace, 'obsidian-prism');
  assert.equal(subRec.subagent, true);
  assert.equal(subRec.parentId, 'conv-main');

  const rollup = usageCore.aggregateUsageRollup([mainRec, subRec], 'all', 0, 'zh-CN', new Date('2026-11-16T12:00:00.000Z'), { workspace: 'obsidian-prism' });
  assert.equal(rollup.sessions, 1);
  assert.equal(rollup.subagentSessions, 1);
  assert.equal(rollup.tokens, 43000);
  assert.equal(rollup.subagentTokens, 22000);
  assert.ok(rollup.funBook.length > 0);

  // Heat grid & non-overlapping chart ticks
  const now = new Date(2026, 10, 14, 12, 0, 0);
  const dToday = usageCore.homeDayKey(now);
  const grid = usageCore.homeHeatGrid({ [dToday]: 10000 }, now);
  assert.ok(grid.cells.length >= 26 * 7 && grid.cells.at(-1).level === 5);
  const ticks = usageCore.homeChartTicks(new Array(30).fill(42), 420, 8, 2);
  for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i - 1].left + 50 <= ticks[i].left);

  // BigInt safety across analyzeTrajectoryForUsage, mergeUsageRecordDelta, aggregateUsageRollup & formatters
  const stepSec = 1763400900;
  const expectedDay = usageCore.homeDayKey(BigInt(stepSec * 1000));
  const bigRec = usageCore.analyzeTrajectoryForUsage(
    {
      numTotalSteps: 8n,
      numTotalGeneratorMetadata: 1n,
      trajectory: {
        cascadeId: 'cid-big',
        steps: [{ metadata: { createdAt: { seconds: BigInt(stepSec), nanos: 500000000n } } }],
        generatorMetadata: [{ stepIndices: [0n], chatModel: { modelDisplayName: 'Gemini 4 Carbon', usage: { inputTokens: 1200n, outputTokens: 300n, cacheReadTokens: 500n, cacheWriteTokens: 100n } } }],
      },
    },
    { stepCount: 8n, createdTime: BigInt(stepSec - 60), lastModifiedTime: { seconds: BigInt(stepSec + 30), nanos: 0n }, trajectoryMetadata: { nestingDepth: 1n } },
    'cid-big'
  );
  assert.doesNotThrow(() => JSON.stringify(bigRec));
  assert.equal(bigRec.days[expectedDay].total, 2100);

  const merged = usageCore.mergeUsageRecordDelta(
    { cascadeId: 'cid-big', stepCount: 4n, lastModifiedSec: BigInt(stepSec), gmCount: 1n, calls: 1n, days: { [expectedDay]: { calls: 1n, input: 100n, output: 50n, cacheRead: 25n, cacheWrite: 0n, total: 175n, hours: new Array(24).fill(0n), models: {} } } },
    { calls: 2n, days: { [expectedDay]: { calls: 2n, input: 200n, output: 100n, cacheRead: 75n, cacheWrite: 25n, total: 400n, hours: new Array(24).fill(0n), models: {} } } },
    { stepCount: 9n, lastModifiedSec: BigInt(stepSec + 90), gmCount: 3n }
  );
  assert.doesNotThrow(() => JSON.stringify(merged));
  assert.equal(merged.days[expectedDay].total, 575);
  assert.equal(usageCore.shortEta(3600000n, 'en'), '1h 0m');
  assert.equal(usageCore.uniformPace({ remaining: .5, resetAt: { seconds: BigInt(stepSec), nanos: 500000000n } }, '5h').resetAtMs, stepSec * 1000 + 500);
  assert.equal(usageCore.axisMax(12500n), 20000);
});

test('renderer-rpc-adapter merge-before-1024-cap, BigInt timestamps, WeakRef store cache, prototype-pollution block & numeric durations', async () => {
  const mkGuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const baseSec = 1763500000;
  const reduxSums = Object.create(null);
  for (let i = 0; i < 1030; i += 1) {
    reduxSums[mkGuid(i)] = {
      summary: i === 1029 ? '' : `Redux #${i}`,
      stepCount: BigInt(i + 1),
      status: 1n,
      lastModifiedTime: i % 2 === 0 ? BigInt(baseSec + i) : (baseSec + i) * 1000,
      workspaces: [{ workspaceFolderAbsoluteUri: 'file:///d:/proj/main' }],
    };
  }
  reduxSums.__proto__ = { summary: 'evil', lastModifiedTime: BigInt(baseSec + 999999) };
  reduxSums['not-a-guid'] = { summary: 'evil', lastModifiedTime: BigInt(baseSec + 999999) };

  const activeNew = mkGuid(9001);
  const lsMock = {
    getUserStatus: async () => ({}),
    getCascadeTrajectory: async () => ({
      status: 1,
      numTotalSteps: 1,
      numTotalGeneratorMetadata: 1,
      trajectory: {
        cascadeId: activeNew,
        steps: [{ type: 14, step: { case: 'userInput', value: {} }, metadata: { createdAt: BigInt(baseSec + 50000) } }],
        generatorMetadata: [{ stepIndices: [0], chatModel: { model: 1427, timeToFirstToken: 1.25, streamingDuration: 4, usage: { inputTokens: '100', outputTokens: '200', apiProvider: 24, responseId: 'd1' }, chatStartMetadata: { createdAt: BigInt((baseSec + 50000) * 1000) } } }],
      },
    }),
    searchConversations: async () => ({
      results: [
        { cascadeId: activeNew.toUpperCase(), title: 'Brand New Active', workspaceName: 'ws-live', lastModifiedTime: BigInt(baseSec + 50000) },
        { cascadeId: mkGuid(1029), title: 'Backfilled Latest', workspaceName: 'ws-ignored', lastModifiedTime: BigInt(baseSec + 1029) },
        { cascadeId: '__proto__', title: 'polluted', lastModifiedTime: BigInt(baseSec + 999999) },
      ],
    }),
  };

  const unrelatedStore = { getState: () => ({ ui: { theme: 'dark' } }) };
  const realStore = { getState: () => ({ trajectorySummaries: { summaries: reduxSums } }) };
  const anchor = {
    __reactFiber$1: {
      memoizedProps: { store: unrelatedStore },
      return: { dependencies: { firstContext: { memoizedValue: { store: realStore }, next: null } }, return: null },
    },
  };
  const rootEl = { __reactContainer$1: { memoizedProps: { value: lsMock }, child: null, sibling: null } };

  let queryCalls = 0;
  let currentAnchors = [anchor];
  const sandbox = vm.createContext({
    document: { getElementById: (id) => (id === 'root' ? rootEl : null), querySelectorAll: () => { queryCalls += 1; return currentAnchors; }, body: rootEl },
    WeakRef: globalThis.WeakRef,
    Promise,
  });
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const expr = buildRendererRpcExpression('GetAllCascadeTrajectories', {});
  const res = await vm.runInContext(expr, sandbox);
  assert.equal(res.ok, true);
  assert.doesNotThrow(() => JSON.stringify(res));
  const map = res.data.trajectorySummaries;
  assert.equal(Object.getPrototypeOf(map), null);
  assert.equal(Object.keys(map).length, 1024);
  assert.equal(map[activeNew]?.summary, 'Brand New Active');
  assert.equal(map[mkGuid(1029)]?.summary, 'Backfilled Latest');
  assert.equal(map[activeNew].lastModifiedTime, protoTimestampToIso(BigInt(baseSec + 50000)));
  assert.equal(normalizeRendererSummaries(res.data).trajectorySummaries[activeNew].lastModifiedTime, new Date((baseSec + 50000) * 1000).toISOString());

  // Second invocation hits WeakRef store cache without re-scanning DOM
  currentAnchors = [];
  assert.equal((await vm.runInContext(expr, sandbox)).ok, true);
  assert.equal(queryCalls, 1);

  // Numeric durations stay numeric (not 1970 ISO timestamps)
  const trajRes = await vm.runInContext(buildRendererRpcExpression('GetCascadeTrajectory', { cascadeId: activeNew }), sandbox);
  const normTraj = normalizeRendererTrajectory(trajRes.data, activeNew);
  assert.equal(normTraj.trajectory.generatorMetadata[0].chatModel.timeToFirstToken, 1.25);
  assert.equal(normTraj.trajectory.generatorMetadata[0].chatModel.streamingDuration, 4);
});

test('Sidecar isolation, multi-instance CDP lineage, #209 zero-PowerShell Windows discovery & PR #19 symlinked isMainEntry', async (t) => {
  const defaultPaths = platformPaths();
  assert.ok(defaultPaths.data.includes('obsidian-prism') && !defaultPaths.data.includes('antigravity-pulse'));

  const allRows = [
    { ProcessId: 1000, ParentProcessId: 100, Name: 'Antigravity.exe', CommandLine: 'Antigravity.exe --remote-debugging-port=9222' },
    { ProcessId: 1050, ParentProcessId: 1000, Name: 'language_server.exe', CommandLine: 'language_server.exe --standalone --hub-port 51111' },
    { ProcessId: 2000, ParentProcessId: 100, Name: 'Antigravity.exe', CommandLine: 'Antigravity.exe --remote-debugging-port=9223' },
    { ProcessId: 2050, ParentProcessId: 2000, Name: 'language_server.exe', CommandLine: 'language_server.exe --standalone --hub-port=52222' },
  ];
  const matched = selectServerByCdpLineage([allRows[1], allRows[3]], allRows, new Map([[9222, new Set([1000])], [9223, new Set([2000])]]), 9223);
  assert.equal(matched[0].ProcessId, 2050);
  assert.equal(extractHubPort(matched[0].CommandLine), 52222);

  // #209 Windows native tasklist + netstat + loopback probe (0 PowerShell)
  const csvRows = parseTasklistCsv('"language_server_windows_x64.exe","113040","Console","1","120,000 K"\r\n');
  assert.equal(csvRows[0].ProcessId, 113040);
  const calls = [];
  const winRes = await discoverProcesses({
    platform: 'win32',
    cdpPort: 3014,
    run: async (bin, args) => {
      calls.push({ bin, args });
      if (/tasklist/i.test(bin)) return { stdout: '"language_server_windows_x64.exe","113040","Console","1","120,000 K"\r\n' };
      if (/netstat/i.test(bin)) return { stdout: '  TCP    127.0.0.1:5506         0.0.0.0:0              LISTENING       113040\r\n' };
      return { stdout: '' };
    },
  });
  assert.deepEqual(winRes[0].Ports, [5506]);
  assert.equal(calls.some((c) => /powershell|pwsh/i.test(c.bin)), false);
  const recovered = await discoverWindowsPorts([2001], { expectedPorts: new Map([[2001, [6123]]]), run: async () => ({ stdout: '' }), probe: async (p) => p === 6123 });
  assert.deepEqual(recovered.get(2001), [6123]);

  // PR #19 symlinked CLI entrypoint
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-pr19-'));
  t.after(() => fs.rmSync(tmpBase, { recursive: true, force: true }));
  const daemonDir = path.join(ROOT, 'sidecars', 'daemon');
  const linkDir = path.join(tmpBase, 'daemon-link');
  fs.symlinkSync(daemonDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(mainIsEntry(path.join(linkDir, 'main.mjs'), pathToFileURL(path.join(daemonDir, 'main.mjs')).href), true);
  assert.equal(conversationArchive.isMainEntry(path.join(linkDir, 'conversation-archive.mjs'), pathToFileURL(path.join(daemonDir, 'conversation-archive.mjs')).href), true);
  const cliOut = execFileSync(process.execPath, [path.join(linkDir, 'conversation-archive.mjs'), '--list-batches', '--json'], {
    encoding: 'utf8',
    timeout: 8000,
    env: { ...process.env, USERPROFILE: tmpBase, HOME: tmpBase },
  });
  assert.deepEqual(JSON.parse(cliOut), []);
});

test('PR #22 disk cache security, deleted conversations, self-referential rootConversationId healing & PR #41/#49 Home Studio scope toggle', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-usage-heal-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const nowSec = Math.floor(Date.now() / 1000);
  const dKey = usageCore.homeDayKey(new Date(nowSec * 1000));
  const mainId = '37df370c-2a64-4ad4-a9d6-9fd7429ea757';
  const deletedId = 'bbbbbbbb-2222-4222-8222-222222222222';
  const subId = 'd17837e3-f5b2-4220-9d1b-5bf39df8979d';

  const makeRec = (id, total, extra = {}) => ({
    cascadeId: id,
    stepCount: 10,
    lastModifiedSec: nowSec,
    gmCount: 2,
    calls: 2,
    subagent: false,
    parentId: '',
    workspace: 'obsidian-prism',
    days: { [dKey]: { calls: 2, input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, hours: new Array(24).fill(0), models: { 'Gemini 4': { input: total, output: 0, cacheRead: 0, cacheWrite: 0, total, calls: 2 } } } },
    ...extra,
  });

  // 1) Self-referential rootConversationId auto-healing across usage-core, daemon & archive catalog
  assert.equal(usageCore.isSubagentSummary({ cascadeId: mainId, subagent: true, parentId: '', rootId: mainId.toUpperCase() }), false);
  const poisonedMain = makeRec(mainId, 2000, { subagent: true, parentId: '', rootId: mainId.toUpperCase() });
  const realSub = makeRec(subId, 500, { subagent: true, parentId: mainId });
  const agg = usageCore.aggregateUsageRollup([poisonedMain, realSub], 'all', 0.1, true, new Date(nowSec * 1000));
  assert.equal(agg.sessions, 1);
  assert.equal(agg.subagentSessions, 1);
  assert.equal(agg.mainTokens, 2000);
  assert.equal(agg.subagentTokens, 500);

  const archDir = path.join(tmpDir, 'archive');
  conversationArchive.saveCatalogIndex(archDir, { [mainId]: { summary: 'Main', parentId: mainId.toUpperCase(), rootConversationId: mainId.toUpperCase(), subagent: true } });
  const cat = conversationArchive.loadCatalogIndex(archDir);
  assert.equal(cat.entries[mainId]?.subagent, false);
  assert.equal(cat.entries[mainId]?.parentId, undefined);
  assert.equal(cat.entries[mainId]?.rootId, undefined);

  // 2) PR #22 disk cache: 0o600, symlink refusal, >4MB ignore, cold restart 0-RPC hit + archived deleted preservation + self-root heal
  const cachePath = path.join(tmpDir, 'usage-cache.json');
  assert.equal(resolveUsageCachePath(cachePath), path.resolve(cachePath));
  const d1 = new PrismDaemon({ rootDir: ROOT, usageCachePath: cachePath, silent: true });
  d1._discoverLocalAppConversations = () => [];
  d1._putUsageDiskCache(mainId, 10, nowSec, poisonedMain, 'local');
  d1._putUsageDiskCache(deletedId, 6, nowSec - 60, makeRec(deletedId, 42000), 'local');
  d1._putUsageDiskCache(subId, 4, nowSec, realSub, 'local');
  d1._flushUsageDiskCache();
  if (process.platform !== 'win32') assert.equal(fs.lstatSync(cachePath).mode & 0o777, 0o600);

  const d2 = new PrismDaemon({ rootDir: ROOT, usageCachePath: cachePath, silent: true });
  d2._discoverLocalAppConversations = () => [];
  let trajRpcCalls = 0;
  d2._lazyLsClient = {
    server: { port: 0, mode: 'renderer-proxy' },
    call: async (m) => (m === 'GetAllCascadeTrajectories'
      ? { trajectorySummaries: { [mainId]: { stepCount: 10, lastModifiedTime: { seconds: String(nowSec) }, rootId: mainId.toUpperCase() } } }
      : {}),
    trajectory: async () => { trajRpcCalls += 1; throw new Error('Should hit disk cache'); },
  };
  const listRes = await d2.fetchUsageRollupBatch(null, { action: 'list-summaries', scopeKey: 'local' });
  const byId = new Map(listRes.records.map((r) => [r.id, r]));
  assert.equal(byId.get(mainId)?.record?.subagent, false, 'Daemon disk cache must heal self-rootId');
  assert.equal(byId.get(deletedId)?.archived, true, 'Deleted real-usage conversation must be emitted as archived: true');
  await d2.fetchUsageRollupBatch([{ id: mainId, stepCount: 10, lastModifiedSec: nowSec }], { action: 'fetch-batch', scopeKey: 'local' });
  assert.equal(trajRpcCalls, 0);

  // Oversize (>4MB) & symlink cache paths refused
  const bigPath = path.join(tmpDir, 'big.json');
  fs.writeFileSync(bigPath, ' '.repeat(4 * 1024 * 1024 + 64));
  assert.equal(new PrismDaemon({ rootDir: ROOT, usageCachePath: bigPath, silent: true })._loadUsageDiskCache().size, 0);
  const victim = path.join(tmpDir, 'victim.txt');
  fs.writeFileSync(victim, 'KEEP');
  const symPath = path.join(tmpDir, 'sym.json');
  fs.symlinkSync(victim, symPath);
  const dSym = new PrismDaemon({ rootDir: ROOT, usageCachePath: symPath, silent: true });
  assert.equal(dSym._loadUsageDiskCache().size, 0);
  dSym._putUsageDiskCache(mainId, 1, nowSec, makeRec(mainId, 100), 'local');
  dSym._flushUsageDiskCache();
  assert.equal(fs.readFileSync(victim, 'utf8'), 'KEEP');

  // 3) PR #41/#49 Home Studio session scope toggle (All vs Current) + frozen Redux safety + local-only note
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLs = globalThis.localStorage;
  try {
    const ls = createMemoryStorage();
    const dom = createStudioDom('obsidian-prism — Antigravity');
    globalThis.localStorage = ls;
    globalThis.document = dom.doc;
    const frozenSums = Object.freeze({ [mainId]: Object.freeze({ stepCount: 10, lastModifiedTime: Object.freeze({ seconds: nowSec }) }) });
    globalThis.window = {
      document: dom.doc,
      location: { href: 'vscode-file://vscode-app/workbench.html' },
      __agPrismUsageBridge: {
        isOnline: () => true,
        listSummaries: async () => ({
          ok: true,
          scopeKey: 'local',
          summaries: [{ id: mainId, stepCount: 10, lastModifiedSec: nowSec, workspace: 'obsidian-prism' }],
          records: [
            { id: mainId, mode: 'full', record: makeRec(mainId, 1000) },
            { id: deletedId, mode: 'full', archived: true, record: makeRec(deletedId, 42000) },
          ],
        }),
        fetchBatch: async () => ({ ok: true, records: [] }),
      },
    };
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore,
      storageUsageCacheKey: 'test:pr41',
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => 'en',
      uiText: (l) => i18nLocales.getUiStrings(l),
      getDisplayName: () => 'Dev',
      ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: frozenSums } }) }, svc: {} }),
      canMountRealCanvas: () => false,
      setAttrIfChanged: () => {},
      runGuardedMut: (fn) => fn(),
    });
    try {
      await ctl.refreshUsageRollup(true);
      ctl.renderHomePanel(true);
      const tg1 = dom.doc.querySelector('.ag-cs-home-head-right [data-ag-scope-toggle]');
      assert.ok(tg1 && tg1.getAttribute('aria-pressed') === 'false' && tg1.textContent === 'All');
      assert.equal(dom.doc.querySelector('[data-stat="sessions"] .ag-cs-home-stat-sub')?.textContent, 'Active 1 · Archived 1');
      assert.ok(dom.doc.querySelector('.ag-cs-home-local-note')?.textContent.includes('local sessions'));
      tg1.focus();
      tg1.click();
      const tg2 = dom.doc.querySelector('.ag-cs-home-head-right [data-ag-scope-toggle]');
      assert.equal(tg2?.getAttribute('aria-pressed'), 'true');
      assert.equal(tg2?.textContent, 'Current');
      assert.equal(ls.getItem('ag-prism:homeSessionScope.v1'), 'active');
      assert.equal(dom.doc.activeElement, tg2);
    } finally {
      ctl.dispose();
    }
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
  }
});

test('Remote-SSH isolation: scopeKey parsing, daemon targeted RPC & v2 partitioned cache, frontend namespaced storage/XSS-safe badge, and TelemetrySubsystem entry store isolation', async (t) => {
  // 1) Pure scopeKey parsing & prototype-pollution rejection
  assert.equal(normalizeUsageScopeKey('local'), 'local');
  assert.equal(extractScopeKeyFromUri('vscode-remote://ssh-remote+prod-gpu/home/dev/repo'), 'ssh:prod-gpu');
  const hexAuth = Buffer.from(JSON.stringify({ hostName: 'gpu-box.internal' }), 'utf8').toString('hex');
  assert.equal(extractScopeKeyFromUri(`vscode-remote://ssh-remote+${hexAuth}/srv/app`), 'ssh:gpu-box.internal');
  assert.equal(extractScopeKeyFromTitle('ml-repo [SSH: prod-gpu] — Antigravity'), 'ssh:prod-gpu');
  assert.equal(extractScopeKeyFromTitle('proj [WSL: Ubuntu-22.04] — Antigravity'), 'remote:wsl-ubuntu-22.04');
  assert.equal(normalizeUsageScopeKey('ssh:__proto__'), '');
  assert.equal(resolveUsageScopeKey({ entry: { title: 'plain — Antigravity', url: 'vscode-file://vscode-app/workbench.html' } }), 'local');

  // 2) Daemon targeted RPC routing, fail-closed SSH error, hidden SSH dynamic upgrade & v2 partitioned cache
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-ssh-iso-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const cacheFile = path.join(tmpDir, 'usage-cache.json');
  const localCid = '33333333-3333-4333-8333-333333333301';
  const sshCid = '33333333-3333-4333-8333-333333333302';
  const hiddenSshCid = '33333333-3333-4333-8333-333333333304';
  const dSec = 1763400200;

  const makeTraj = (model, inp, out) => ({
    trajectory: {
      steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: { seconds: String(dSec), nanos: 0 } } }],
      generatorMetadata: [{ stepIndices: [0], chatModel: { model, usage: { inputTokens: String(inp), outputTokens: String(out) } } }],
    },
  });
  const makeEntry = (pageId, title, url, rpcHandler) => {
    const responses = [];
    return {
      pageId,
      wsUrl: `ws://127.0.0.1:9222/devtools/page/${pageId}`,
      title,
      url,
      mainFrameId: `f-${pageId}`,
      contextFrames: new Map([[1, { frameId: `f-${pageId}`, isDefault: true, type: 'default' }]]),
      detectedScopeKey: '',
      responses,
      session: {
        closed: false,
        evaluate: async (expr) => {
          const m = String(expr || '').match(/\}\)\((\{[\s\S]*\})\)\s*$/);
          return m ? rpcHandler(JSON.parse(m[1]).method, JSON.parse(m[1])) : null;
        },
        send: async (method, params) => {
          if (method === 'Runtime.evaluate') {
            const rm = String(params?.expression || '').match(/__agPrismUsageResolve\((\d+),\s*(\{[\s\S]*\})\)/);
            if (rm) responses.push({ id: Number(rm[1]), payload: JSON.parse(rm[2]) });
          }
          return { result: { value: true } };
        },
      },
    };
  };

  const localLog = [];
  const sshLog = [];
  let sshBroken = false;
  const localEntry = makeEntry('p-local', 'obsidian-prism — Antigravity', 'vscode-file://vscode-app/workbench.html', async (m, b) => {
    localLog.push(m);
    if (m === 'GetAllCascadeTrajectories') return { ok: true, data: { trajectorySummaries: { [localCid]: { stepCount: 5, lastModifiedTime: { seconds: String(dSec) }, workspaces: [{ workspaceFolderAbsoluteUri: 'file:///c:/proj/obsidian-prism' }] } } } };
    return b.cascadeId === localCid ? { ok: true, data: makeTraj('Gemini 4 Carbon', 40000, 10000) } : { ok: false, error: 'unknown' };
  });
  const sshEntry = makeEntry('p-ssh', 'ml-repo [SSH: prod-gpu] — Antigravity', 'vscode-file://vscode-app/workbench.html?remoteAuthority=ssh-remote%2Bprod-gpu', async (m, b) => {
    sshLog.push(m);
    if (sshBroken) return { ok: false, error: 'ssh-down' };
    if (m === 'GetAllCascadeTrajectories') return { ok: true, data: { scopeHint: 'ssh:prod-gpu', trajectorySummaries: { [sshCid]: { stepCount: 8, lastModifiedTime: { seconds: String(dSec) }, workspaces: [{ workspaceFolderAbsoluteUri: 'vscode-remote://ssh-remote+prod-gpu/home/dev/ml-repo' }] } } } };
    return b.cascadeId === sshCid ? { ok: true, data: makeTraj('Claude Opus 4.6', 100000, 20000) } : { ok: false, error: 'unknown' };
  });
  const hiddenSshEntry = makeEntry('p-hid', 'Antigravity', 'vscode-file://vscode-app/workbench.html', async (m) =>
    m === 'GetAllCascadeTrajectories'
      ? { ok: true, data: { trajectorySummaries: { [hiddenSshCid]: { stepCount: 3, lastModifiedTime: { seconds: String(dSec) }, workspaces: [{ workspaceFolderAbsoluteUri: 'vscode-remote://ssh-remote+hidden-box/srv/app' }] } } } }
      : { ok: false, error: 'not-found' }
  );

  const daemon = new PrismDaemon({ rootDir: ROOT, usageCachePath: cacheFile, externalUsageDir: path.join(tmpDir, 'external'), silent: true });
  daemon.sessions.set(localEntry.wsUrl, localEntry);
  daemon.sessions.set(sshEntry.wsUrl, sshEntry);
  daemon.sessions.set(hiddenSshEntry.wsUrl, hiddenSshEntry);
  daemon._lazyLsClient = {
    server: { port: 0, csrf: '', pid: 0, mode: 'renderer-proxy' },
    call: (m, b = {}) => daemon._invokeRendererLsRpc(m, b),
    trajectory: (cascadeId) => daemon._invokeRendererLsRpc('GetCascadeTrajectory', { cascadeId }),
  };
  let localDiskScans = 0;
  daemon._discoverLocalAppConversations = async () => { localDiskScans += 1; return { conversations: [] }; };

  const callBinding = async (entry, id, payload) => {
    await daemon.handleBindingCall(entry, { name: '__agPrismUsageCall', payload: JSON.stringify({ id, ...payload }), executionContextId: 1 });
    return entry.responses.at(-1).payload;
  };

  assert.equal((await callBinding(localEntry, 1, { action: 'list-summaries' })).scopeKey, 'local');
  await callBinding(localEntry, 2, { action: 'fetch-batch', items: [{ id: localCid, stepCount: 5, lastModifiedSec: dSec }] });
  assert.equal(sshLog.length, 0);

  const localBeforeSsh = localLog.length;
  const sshList = await callBinding(sshEntry, 3, { action: 'list-summaries' });
  assert.equal(sshList.scopeKey, 'ssh:prod-gpu');
  assert.deepEqual(sshList.summaries.map((s) => s.id), [sshCid]);
  assert.equal(localDiskScans, 1, 'SSH scope must make 0 local disk scans');
  assert.equal(localLog.length, localBeforeSsh);
  await callBinding(sshEntry, 4, { action: 'fetch-batch', items: [{ id: sshCid, stepCount: 8, lastModifiedSec: dSec }] });

  sshBroken = true;
  const failBatch = await callBinding(sshEntry, 5, { action: 'fetch-batch', items: [{ id: '33333333-3333-4333-8333-333333333303', stepCount: 3, lastModifiedSec: dSec }] });
  assert.equal(failBatch.records[0].mode, 'error');
  assert.equal(localLog.length, localBeforeSsh, 'Failed SSH RPC must never fall back to local window');

  const hidList = await callBinding(hiddenSshEntry, 6, { action: 'list-summaries' });
  assert.equal(hidList.scopeKey, 'ssh:hidden-box');
  assert.equal(localDiskScans, 1);

  daemon._flushUsageDiskCache();
  const persisted = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  assert.equal(persisted.version, 2);
  assert.ok(persisted.scopes.local[localCid] && !persisted.scopes.local[sshCid]);
  assert.ok(persisted.scopes['ssh:prod-gpu'][sshCid] && !persisted.scopes['ssh:prod-gpu'][localCid]);

  // 3) Frontend namespaced localStorage + XSS-safe scope badge
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLs = globalThis.localStorage;
  try {
    const ls = createMemoryStorage();
    globalThis.localStorage = ls;
    const xssDom = createStudioDom('repo [SSH: <img src=x onerror=alert(1)>prod] — Antigravity');
    globalThis.document = xssDom.doc;
    globalThis.window = { document: xssDom.doc, location: { href: 'vscode-file://vscode-app/workbench.html' } };
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore,
      storageUsageCacheKey: 'test:scope:v1',
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => 'en',
      uiText: () => ({}),
      getDisplayName: () => 'Dev',
      ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: {} } }) }, svc: {} }),
      canMountRealCanvas: () => false,
      setAttrIfChanged: (el, k, v) => el?.setAttribute?.(k, v),
      runGuardedMut: (fn) => fn(),
    });
    try {
      ctl.renderHomePanel(true);
      const badge = xssDom.doc.querySelector('.ag-cs-home-scope-badge');
      assert.ok(badge && !/[<>"]/.test(badge.textContent) && badge.getAttribute('translate') === 'no');
    } finally {
      ctl.dispose();
    }
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
  }

  // 4) TelemetrySubsystem entry metrics isolate SSH/remote/unverified documents from desktop store
  const tel = new TelemetrySubsystem({});
  const entries = ['ssh:host', 'remote:wsl-debian', ''].map((detectedScopeKey) => ({ detectedScopeKey, sidebarDocument: 1, session: { closed: false } }));
  tel.invokeRendererLsRpc = async (method, _body, route) => {
    assert.equal(route.strictEntry, true);
    if (method === 'GetUserStatus') return { userStatus: { email: 'same@example.test' } };
    return { response: { groups: [{ displayName: route.scopeKey, buckets: [] }] } };
  };
  const contexts = new Set();
  for (const entry of entries) {
    const [a, b] = await Promise.all([tel.ensureMetricsCollector(entry), tel.ensureMetricsCollector(entry)]);
    const [first, second] = await Promise.all([a({ selectLatest: false, includeUsage: true }), b({ selectLatest: false })]);
    assert.equal(first.transport, 'renderer-proxy');
    assert.equal(first.quotaContext, second.quotaContext);
    assert.equal(first.usage, null);
    contexts.add(first.quotaContext);
  }
  assert.equal(contexts.size, 3);
  assert.equal(tel._lazyStore, null);
  const oldStore = await tel._entryStores.get(entries[0]).storePromise;
  entries[0].sidebarDocument += 1;
  await tel.ensureMetricsCollector(entries[0]);
  assert.equal(oldStore.disposed, true);
  await tel.disposeAll();
});

test('sustained TPS spike filtering, latest TTFT, stable subagent share & multi-pane subagent/btw popover fusion', async () => {
  // 1) trajectoryMetrics computes sustainedTps / recentSustainedTps / sustainedPeakTps / latestTtftSeconds without 200+ short-burst spikes
  const gens = [
    { chatModel: { usage: { apiProvider: 'GOOGLE_GEMINI', inputTokens: 1000, outputTokens: 320, responseOutputTokens: 300, thinkingOutputTokens: 20, responseId: 'r1' }, streamingDuration: '3.0s', timeToFirstToken: '4.5s', responseModel: 'gemini-4-neon' } },
    { chatModel: { usage: { apiProvider: 'GOOGLE_GEMINI', inputTokens: 1000, outputTokens: 360, responseOutputTokens: 330, thinkingOutputTokens: 30, responseId: 'r2' }, streamingDuration: '3.0s', timeToFirstToken: '5.5s', responseModel: 'gemini-4-neon' } },
    { chatModel: { usage: { apiProvider: 'GOOGLE_GEMINI', inputTokens: 1000, outputTokens: 400, responseOutputTokens: 360, thinkingOutputTokens: 40, responseId: 'r3' }, streamingDuration: '3.0s', timeToFirstToken: '6.0s', responseModel: 'gemini-4-neon' } },
    { chatModel: { usage: { apiProvider: 'GOOGLE_GEMINI', inputTokens: 1000, outputTokens: 1100, responseOutputTokens: 1080, thinkingOutputTokens: 20, responseId: 'r4' }, streamingDuration: '1.2s', timeToFirstToken: '3.0s', responseModel: 'gemini-4-neon' } }, // 900 tok/s outlier spike
    { chatModel: { usage: { apiProvider: 'GOOGLE_GEMINI', inputTokens: 1000, outputTokens: 100, responseOutputTokens: 100, thinkingOutputTokens: 0, responseId: 'r5' }, streamingDuration: '0.25s', timeToFirstToken: '1.8s', responseModel: 'gemini-4-neon' } }, // 400 tok/s short burst
  ];
  const m = trajectoryMetrics({ trajectory: { cascadeId: CID_1, generatorMetadata: gens, steps: [] } });
  assert.ok(m.recentSustainedTps >= 110 && m.recentSustainedTps <= 136, `recentSustainedTps must ignore 400/900 spikes, got ${m.recentSustainedTps}`);
  assert.ok(m.sustainedPeakTps >= 120 && m.sustainedPeakTps <= 136, `sustainedPeakTps must ignore 900 spike, got ${m.sustainedPeakTps}`);
  assert.equal(m.latestTtftSeconds, 1.8);
  assert.equal(telemetryBar.pickDisplayTps(m), m.recentSustainedTps);
  assert.equal(telemetryBar.pickDisplayPeakTps({ tps: 110, peakTps: 1261 }), null, 'Raw 1261 spike must be suppressed when sustainedPeakTps absent');

  // 2) Multi-pane subagent & /btw side-question footers + popover fusion + stable subagent share
  const env = createFusionDom({ lang: 'zh-CN', withShadow: true });
  const mainConv = env.makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': CID_1 } });
  const mainFooter = env.makeNode('div', { className: 'agy-composer-footer' });
  const mainTrig = env.makeNode('button', { attrs: { 'data-testid': 'context-usage-indicator', 'aria-expanded': 'false' } });
  mainFooter.appendChild(env.makeNode('div', { className: 'left' }));
  mainFooter.appendChild(mainTrig);
  mainConv.appendChild(mainFooter);

  const subTab = env.makeNode('div', { attrs: { 'data-testid': 'subagent-tab-conversation', 'data-cascade-id': CID_2 } });
  const subFooter = env.makeNode('div', { className: 'agy-composer-footer' });
  const subTrig = env.makeNode('button', { attrs: { 'data-testid': 'context-usage-indicator', 'aria-expanded': 'true', 'aria-controls': 'sub-ctx-pop' } });
  subFooter.appendChild(env.makeNode('div', { className: 'left' }));
  subFooter.appendChild(subTrig);
  subTab.appendChild(subFooter);

  const btwPanel = env.makeNode('div', { attrs: { 'data-testid': 'side-question-panel' } });
  const btwFooter = env.makeNode('div', { className: 'agy-composer-footer' });
  btwFooter.appendChild(env.makeNode('div', { className: 'left' }));
  btwPanel.appendChild(btwFooter);

  const subPopover = env.makeNode('div', { id: 'sub-ctx-pop', attrs: { role: 'dialog', 'data-open': '' } });
  const inner = env.makeNode('div');
  inner.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'context-usage-panel' }, text: '40% used' }));
  const usageCol = env.makeNode('div');
  usageCol.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' }, text: '85% left' }));
  inner.appendChild(usageCol);
  subPopover.appendChild(inner);

  env.body.appendChild(mainConv);
  env.body.appendChild(subTab);
  env.body.appendChild(btwPanel);
  env.body.appendChild(subPopover);

  let taskTokens = 16200;
  const win = {
    location: { href: `https://127.0.0.1:41621/c/${CID_1}` },
    __agPrismMetricsBridge: {
      async getMetrics() {
        return {
          connection: 'live',
          speed: {
            conversationId: CID_1,
            recentSustainedTps: 112.4,
            sustainedTps: 108.0,
            sustainedPeakTps: 158.2,
            latestTtftSeconds: 2.1,
            ttftSeconds: 8.5,
            counts: { responseOutput: 32000, thinkingOutput: 12500 },
            cache: { hitRate: 0.962 },
            taskUsage: { subagents: 5, ownTokens: 32000, subagentTokens: taskTokens, tokens: { totalTokens: 32000 + taskTokens } },
          },
        };
      },
    },
  };
  const ctl = telemetryBar.createTelemetryController({ win, doc: env.doc });
  try {
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'native', language: 'zh-CN' });
    await ctl.refresh(true);
    ctl.__test.syncNativePopover();

    const allBars = env.doc.querySelectorAll('[data-ag-prism-pulse-bar="1"]');
    assert.equal(allBars.length, 3, 'Main, subagent, and /btw footers must all mount telemetry bars');
    assert.equal(mainFooter.querySelector('#ag-prism-pulse-bar')?.getAttribute('data-ag-prism-pulse-bar'), '1');
    assert.equal(subPopover.getAttribute('data-ag-prism-popover-2col'), '1', 'Subagent popover must fuse 2-col layout');
    const sec = subPopover.querySelector('[data-ag-prism-native-telemetry="1"]');
    assert.ok(sec && sec.textContent.includes('2.1s') && sec.textContent.includes('8.5s'), 'Shows latest + avg TTFT');
    assert.ok(sec.textContent.includes('112 tok/s') && sec.textContent.includes('158'), 'Shows sustained speed & peak');
    assert.ok(sec.textContent.includes('32K / 12.5K'), 'Shows response/thinking token split');
    assert.ok(sec.textContent.includes('5 · 16.2K/48.2K (34%)'), 'Shows subagent share');
    assert.equal(sec.querySelector('[data-ag-prism-compact-btn="1"]'), null, 'No /compact button');

    // Simulate momentary refresh where subagentTokens drops to 0: row must NOT disappear!
    taskTokens = 0;
    await ctl.refresh(true);
    ctl.__test.syncNativePopover();
    assert.ok(sec.textContent.includes('5 · 16.2K/48.2K (34%)'), 'Subagent share must stay visible without flickering during refresh');
  } finally {
    ctl.destroy();
  }
});

test('PR #249 telemetry accuracy: total-output decode TPS, per-model 5-step window, cache cliff data-warn & proto3 zero-input', () => {
  // 1) Thinking model total-output decode TPS + proto3 omitted inputTokens (cached-only) + cache break detection
  const gens = [
    { chatModel: { usage: { apiProvider: 'GOOGLE_GEMINI', cacheReadTokens: 100000, outputTokens: 500, responseOutputTokens: 100, thinkingOutputTokens: 400, responseId: 'p1' }, streamingDuration: '5.0s', timeToFirstToken: '3.0s', responseModel: 'gemini-4-neon' } },
    { chatModel: { usage: { apiProvider: 'GOOGLE_GEMINI', inputTokens: 80000, cacheReadTokens: 20000, outputTokens: 600, responseOutputTokens: 120, thinkingOutputTokens: 480, responseId: 'p2' }, streamingDuration: '5.0s', timeToFirstToken: '4.0s', responseModel: 'gemini-4-neon' } },
  ];
  const m = trajectoryMetrics({ trajectory: { cascadeId: CID_1, generatorMetadata: gens, steps: [] } });
  assert.equal(m.rateVersion, 3);
  assert.equal(m.rateBasis, 'total-output');
  assert.ok(Math.abs(m.windowTps - 110) < 0.1, `Expected 1100/10s = 110 tok/s, got ${m.windowTps}`);
  assert.equal(m.cache.latestHitRate, 0.2);
  assert.equal(m.cache.latestBreak, true, 'Prefix drop 100K -> 20K must flag latestBreak');
  assert.equal(m.cache.breakCount, 1);

  // 2) Popover cache row sets data-warn="2" on latestBreak and shows latest vs cumulative hit rate
  const env = createFusionDom({ lang: 'zh-CN', withShadow: true });
  const conv = env.makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': CID_1 } });
  const footer = env.makeNode('div', { className: 'agy-composer-footer' });
  const trig = env.makeNode('button', { attrs: { 'data-testid': 'context-usage-indicator', 'aria-expanded': 'true', 'aria-controls': 'p249-pop' } });
  footer.appendChild(trig);
  conv.appendChild(footer);
  env.body.appendChild(conv);
  const pop = env.makeNode('div', { id: 'p249-pop', attrs: { id: 'p249-pop', role: 'dialog' }, text: 'Context window 20% used' });
  pop.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'context-usage-panel' } }));
  env.body.appendChild(pop);
  const win = { location: { href: `https://127.0.0.1:41621/c/${CID_1}` }, __agPrismMetricsBridge: { getMetrics: async () => ({ connection: 'live', speed: { ...m } }) } };
  const ctl = telemetryBar.createTelemetryController({ win, doc: env.doc });
  ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'native', language: 'zh-CN' });
  return ctl.refresh(true).then(() => {
    ctl.__test.syncNativePopover();
    const sec = pop.querySelector('[data-ag-prism-native-telemetry="1"]');
    assert.ok(sec, 'Telemetry section must mount inside popover');
    const warn2 = sec.querySelector('[data-warn="2"]');
    assert.ok(warn2, `Cache break must mark popover cache KPI with data-warn="2", got: ${sec.textContent}`);
    assert.ok(warn2.textContent.includes('20%') && warn2.textContent.includes('60%'), `Expected 20% and 60% in ${warn2.textContent}`);
  }).finally(() => ctl.destroy());
});

test('v2.38 regressions: model panel never overflows 320px host overlay & telemetry survives cold-boot .agy-home transition + empty-snap 2-col popover', async () => {
  // 1) Guard against PR #278 width:478px!important overflow inside 320px host overlay
  const sliderSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
  assert.equal(sliderSrc.includes('width:478px!important'), false, 'model-selector-panel must NOT hardcode 478px width over v2.38 320px outer overlay');
  assert.ok(sliderSrc.includes("[data-testid='model-selector-panel'].ces-ag-panel-enhanced{width:100%;max-width:100%;box-sizing:border-box;max-height:26rem!important}"));

  // 2) Cold boot on .agy-home -> transition where URL changes while .agy-home still present -> .agy-home removed
  const env = createFusionDom({ lang: 'zh-CN', withShadow: true });
  const homeEl = env.makeNode('div', { className: 'agy-home' });
  env.body.appendChild(homeEl);
  let calls = 0;
  let onBusMut = null;
  const win = {
    location: { href: 'https://127.0.0.1:41621/', pathname: '/' },
    __agPrismDomBus: { subscribe(_id, fn) { onBusMut = fn; return () => { onBusMut = null; }; } },
    __agPrismMetricsBridge: {
      async getMetrics() {
        calls++;
        return { connection: 'live', speed: { conversationId: CID_1, recentSustainedTps: 140, cache: { latestHitRate: 0.98, hitRate: 0.96 } } };
      },
    },
  };
  const ctl = telemetryBar.createTelemetryController({ win, doc: env.doc });
  try {
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'native', language: 'zh-CN' });
    assert.equal(calls, 0, 'Must not fetch while on .agy-home');

    // URL changes to /c/<CID_1> BEFORE .agy-home unmounts: must NOT poison lastCid!
    win.location.href = `https://127.0.0.1:41621/c/${CID_1}`;
    win.location.pathname = `/c/${CID_1}`;
    onBusMut?.();
    assert.equal(calls, 0, 'Must wait until .agy-home unmounts');

    // Now .agy-home unmounts and conversation view + popover mount (before snapshot arrives)
    homeEl.remove();
    const conv = env.makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': CID_1 } });
    const footer = env.makeNode('div', { className: 'agy-composer-footer' });
    const trig = env.makeNode('button', { attrs: { 'data-testid': 'context-usage-indicator', 'aria-expanded': 'true', 'aria-controls': 'boot-pop' } });
    footer.appendChild(env.makeNode('div', { className: 'left' }));
    footer.appendChild(trig);
    conv.appendChild(footer);
    env.body.appendChild(conv);
    const pop = env.makeNode('div', { id: 'boot-pop', attrs: { role: 'dialog', 'data-open': '' } });
    const inner = env.makeNode('div');
    inner.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'context-usage-panel' }, text: '10% used' }));
    const uCol = env.makeNode('div');
    uCol.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' }, text: '90% left' }));
    inner.appendChild(uCol);
    pop.appendChild(inner);
    env.body.appendChild(pop);

    // Before RPC resolves, 2-col layout must ALREADY apply without clearLayAttrs() stripping it!
    ctl.__test.syncNativePopover();
    assert.equal(pop.getAttribute('data-ag-prism-popover-2col'), '1', '2-col popover layout must stay active even before first telemetry snapshot resolves');

    // onDom triggers recovery fetch automatically!
    onBusMut?.();
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(calls >= 1, 'Must automatically fetch telemetry after leaving .agy-home without deadlocking lastCid');
    const bar = footer.querySelector('#ag-prism-pulse-bar');
    assert.ok(bar && !bar.hidden && bar.shadowRoot.textContent.includes('140 tok/s'), 'Footer bar must populate immediately after cold-boot transition');
  } finally {
    ctl.destroy();
  }
});

test('v2.38 telemetry popover QoL: click-only toggle (zero hover popup), window-capture bar press guard & coordinated open/close CSS', async () => {
  const css = fs.readFileSync(path.join(ROOT, 'src', 'frontend', 'style.css'), 'utf8');
  assert.ok(css.includes('@keyframes ag-pt-pop-in{0%{opacity:0;transform:translate3d(0,8px,0) scale(.965)}to{opacity:1;transform:none}}'));
  assert.ok(css.includes('@keyframes ag-pt-pop-out{0%{opacity:1;transform:none}to{opacity:0;transform:translate3d(0,7px,0) scale(.965)}}'));
  assert.ok(css.includes('transform-origin:var(--transform-origin,85% 100%)!important'));
  assert.ok(css.includes('animation:ag-pt-pop-out .15s cubic-bezier(.4,0,.2,1) forwards!important;pointer-events:none!important'));

  const env = createFusionDom({ lang: 'zh-CN', withShadow: true });
  const winListeners = [];
  const win = {
    location: { href: `https://127.0.0.1:41621/c/${CID_2}` },
    addEventListener(type, fn, cap) { winListeners.push({ type, fn, cap: Boolean(cap) }); },
    removeEventListener(type, fn, cap) { const i = winListeners.findIndex((l) => l.type === type && l.fn === fn && l.cap === Boolean(cap)); if (i >= 0) winListeners.splice(i, 1); },
    __agPrismMetricsBridge: { async getMetrics() { return { connection: 'live', speed: { conversationId: CID_2, recentSustainedTps: 120, cache: { latestHitRate: 0.95, hitRate: 0.95 } } }; } },
  };
  const conv = env.makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': CID_2 } });
  const footer = env.makeNode('div', { className: 'agy-composer-footer' });
  const trig = env.makeNode('button', { attrs: { 'data-testid': 'context-usage-indicator', 'aria-expanded': 'false', 'aria-controls': 'qol-pop' } });
  let nativeClicks = 0;
  trig.click = () => {
    nativeClicks += 1;
    trig.setAttribute('aria-expanded', trig.getAttribute('aria-expanded') === 'true' ? 'false' : 'true');
  };
  footer.appendChild(env.makeNode('div', { className: 'left' }));
  footer.appendChild(trig);
  conv.appendChild(footer);
  env.body.appendChild(conv);
  const pop = env.makeNode('div', { id: 'qol-pop', attrs: { role: 'dialog', 'data-open': '', 'data-popover-popup': '' }, className: 'agy-overlay' });
  const inner = env.makeNode('div');
  inner.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'context-usage-panel' }, text: 'Context 40% used' }));
  const uCol = env.makeNode('div');
  uCol.appendChild(env.makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' }, text: 'Usage 90% left' }));
  inner.appendChild(uCol);
  pop.appendChild(inner);
  env.body.appendChild(pop);

  const ctl = telemetryBar.createTelemetryController({ win, doc: env.doc });
  try {
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'native', language: 'zh-CN' });
    await ctl.refresh(true);
    const barHost = env.doc.getElementById('ag-prism-pulse-bar');
    const barBtn = barHost.shadowRoot.querySelector('button.bar');

    // 1) Hover on native trigger or telemetry bar must never auto-open popover
    trig.dispatchEvent({ type: 'pointerenter' });
    barBtn.dispatchEvent({ type: 'pointerenter' });
    await sleep(320);
    assert.equal(nativeClicks, 0, 'Hover must never trigger popover open');

    // 2) Clicking telemetry bar opens once; while open, window-capture pointerdown stops Base UI outside-press; second click closes cleanly
    barBtn.click();
    assert.equal(nativeClicks, 1);
    assert.equal(trig.getAttribute('aria-expanded'), 'true');
    let winPdStopped = false;
    for (const l of winListeners.filter((x) => x.type === 'pointerdown' && x.cap)) {
      l.fn({ type: 'pointerdown', target: barBtn, composedPath: () => [barBtn, barHost, footer], stopPropagation() { winPdStopped = true; } });
    }
    assert.equal(winPdStopped, true, 'window capture pointerdown on bar must stopPropagation while popover is open');
    barBtn.click();
    assert.equal(nativeClicks, 2);
    assert.equal(trig.getAttribute('aria-expanded'), 'false');

    // 3) Native trigger click passes through with zero preventDefault/stopPropagation interference
    let interfered = false;
    trig.dispatchEvent({ type: 'click', preventDefault() { interfered = true; }, stopPropagation() { interfered = true; } });
    assert.equal(interfered, false, 'Native trigger click must never be intercepted');

    // 4) Single-instance generation guard + DOM deduplication: mounting a 2nd controller without destroying the 1st self-terminates the 1st and never renders 2 bars
    const staleEl = env.makeNode('div', { attrs: { 'data-ag-prism-pulse-bar': '1' } });
    footer.appendChild(staleEl);
    const ctl2 = telemetryBar.createTelemetryController({ win, doc: env.doc });
    try {
      ctl2.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'native', language: 'zh-CN' });
      await ctl2.refresh(true);
      ctl.__test.renderBar();
      assert.equal(ctl.isDestroyed(), true, 'Superseded older telemetry controller must auto-destroy on next tick');
      assert.equal(footer.querySelectorAll('[data-ag-prism-pulse-bar="1"]').length, 1, 'Footer must strictly contain exactly 1 telemetry bar');
    } finally {
      ctl2.destroy();
    }
    assert.equal(ctl2.isDestroyed(), true);
    const brSrc = fs.readFileSync(path.join(ROOT, 'src', 'channels', 'builders-runtime.cjs'), 'utf8');
    assert.ok(brSrc.includes('!existing.isDestroyed?.()'), 'builders-runtime must never reuse a destroyed telemetry controller');
  } finally {
    ctl.destroy();
  }
  assert.equal(winListeners.length, 0, 'destroy() must unregister all window capture bar listeners');
});

test('Dual-Style Telemetry Popover: classic 512K optical glass vial card (default) vs pure native 2-col fusion & live switching', async () => {
  const env = createFusionDom({ lang: 'zh-CN', withShadow: true });
  const conv = env.makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': CID_1 } });
  const inputBox = env.makeNode('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const editor = env.makeNode('div', { attrs: { contenteditable: 'true' } });
  let editorFocused = false;
  editor.focus = () => { editorFocused = true; };
  inputBox.appendChild(editor);
  const footer = env.makeNode('div', { className: 'agy-composer-footer' });
  const trig = env.makeNode('button', {
    attrs: { 'data-testid': 'context-usage-indicator', 'aria-expanded': 'true', 'aria-controls': 'dual-pop', 'aria-label': 'Context 72%' },
  });
  let trigClicks = 0;
  trig.click = () => {
    trigClicks++;
    trig.setAttribute('aria-expanded', trig.getAttribute('aria-expanded') === 'true' ? 'false' : 'true');
  };
  footer.appendChild(trig);
  conv.appendChild(inputBox);
  conv.appendChild(footer);
  env.body.appendChild(conv);

  const pop = env.makeNode('div', { id: 'dual-pop', attrs: { id: 'dual-pop', role: 'dialog' }, text: 'Context window 72% used' });
  const inner = env.makeNode('div');
  const ctxPanel = env.makeNode('div', { attrs: { 'data-testid': 'context-usage-panel' } });
  const uCol = env.makeNode('div');
  const qPanel = env.makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' } });
  qPanel.appendChild(env.makeNode('div', { text: 'Usage' }));
  const qListWrap = env.makeNode('div');
  const hostRow = text => {
    const row = env.makeNode('div');
    row.appendChild(env.makeNode('span', { text }));
    return row;
  };
  const qGrpGemini = env.makeNode('div');
  qGrpGemini.appendChild(hostRow('Gemini Models'));
  qGrpGemini.appendChild(hostRow('Weekly limit 68% left Resets in 5d'));
  qGrpGemini.appendChild(hostRow('5h limit 92% left Resets in 3h 40m'));
  qListWrap.appendChild(qGrpGemini);
  const qGrpIdle = env.makeNode('div');
  qGrpIdle.appendChild(hostRow('GPT models'));
  qGrpIdle.appendChild(hostRow('Weekly limit 100% left'));
  qGrpIdle.appendChild(hostRow('5h limit 100% left'));
  qListWrap.appendChild(qGrpIdle);
  const qGrpClaude = env.makeNode('div');
  qGrpClaude.appendChild(hostRow('Claude models'));
  qGrpClaude.appendChild(hostRow('5h limit 18% left Resets in 3h 20m'));
  qListWrap.appendChild(qGrpClaude);
  qPanel.appendChild(qListWrap);
  uCol.appendChild(qPanel);
  inner.appendChild(ctxPanel);
  inner.appendChild(uCol);
  pop.appendChild(inner);
  env.body.appendChild(pop);

  let insertedText = '';
  env.doc.execCommand = (cmd, _ui, val) => {
    if (cmd === 'insertText') { insertedText = val; editor.textContent = val; return true; }
    return false;
  };
  const nowMs = Date.now();
  const rpcCalls = [];
  let onDomBus = null;
  let usedTokens = 368000;
  const winListeners = new Map();
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    location: { href: `https://127.0.0.1:41621/c/${CID_1}`, pathname: `/c/${CID_1}` },
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add({ fn, opts });
    },
    removeEventListener(type, fn) {
      const s = winListeners.get(type);
      if (!s) return;
      for (const rec of [...s]) if (rec.fn === fn) s.delete(rec);
    },
    dispatchWin(type, ev = {}) {
      for (const rec of [...(winListeners.get(type) || [])]) rec.fn(ev);
    },
    __agPrismDomBus: { subscribe(_id, fn) { onDomBus = fn; return () => { onDomBus = null; }; } },
    __agPrismMetricsBridge: {
      async getMetrics(inp) {
        rpcCalls.push(inp);
        return {
          connection: 'live',
          speed: {
            conversationId: inp.conversationId || CID_1,
            model: 'Gemini 4 Neon High',
            recentSustainedTps: 94.5,
            sustainedPeakTps: 142.0,
            latestTtftSeconds: 1.4,
            sessionTtftSeconds: 2.3,
            cache: { latestHitRate: 0.35, hitRate: 0.88, latestBreak: true },
            counts: { responseOutput: 18000, thinkingOutput: 6500 },
            context: { usedTokens, maxTokens: 512000, usedFraction: usedTokens / 512000 },
            taskUsage: { subagents: 2, ownTokens: 30000, subagentTokens: 10000, tokens: { totalTokens: 40000 } },
          },
          groups: inp.includeQuota ? [
            {
              id: 'gemini',
              label: 'Gemini 4',
              windows: {
                '5h': { remaining: 0.78, resetAt: nowMs + 3 * 3600e3 },
                weekly: { remaining: 0.64, resetAt: nowMs + 4 * 86400e3 },
              },
            },
            {
              id: 'claude',
              label: 'Claude Opus',
              windows: {
                '5h': { remaining: 0.14, resetAt: nowMs + 3 * 3600e3 },
                weekly: { remaining: 0.42, resetAt: nowMs + 5 * 86400e3 },
              },
            },
          ] : [],
        };
      },
    },
  };

  const ctl = telemetryBar.createTelemetryController({ win, doc: env.doc });
  try {
    // 1) Default style is 'classic': native popover stays 100% untouched
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', language: 'zh-CN' });
    await ctl.refresh(true);
    ctl.__test.syncNativePopover();
    assert.equal(pop.getAttribute('data-ag-prism-popover-2col'), null, 'Classic mode must not alter native popover layout');
    assert.equal(pop.querySelector('[data-ag-prism-native-telemetry="1"]'), null, 'Classic mode must not inject rows into native popover');

    // 2) Hovering has a 340ms dwell intent delay (brushing past does NOT pop open); dwelling opens & anchors by bottom; clicking pins immediately
    const bar = footer.querySelector('#ag-prism-pulse-bar');
    const barBtn = bar?.shadowRoot?.querySelector('button.bar');
    assert.ok(bar && barBtn, 'Telemetry bar & shadow button mounted in footer');
    barBtn.dispatchEvent({ type: 'pointerenter' });
    await sleep(60);
    barBtn.dispatchEvent({ type: 'pointerleave' });
    await sleep(320);
    assert.equal(env.doc.getElementById('ag-prism-pulse-card-portal'), null, 'Brief brush past bar must NOT trigger classic card');

    barBtn.dispatchEvent({ type: 'pointerenter' });
    await sleep(380);
    const portal0 = env.doc.getElementById('ag-prism-pulse-card-portal');
    assert.ok(portal0 && portal0.hidden === false, 'Dwelling >=340ms on bar in classic mode must open classic card');
    assert.equal(portal0.style.top, 'auto', 'Classic card must anchor from bottom (top:auto) for zero vertical jump');
    assert.ok(/^\d+px$/.test(portal0.style.bottom), `Classic card must set explicit bottom px, got ${portal0.style.bottom}`);
    // Click pins the classic card
    barBtn.click();
    await sleep(15);

    assert.equal(trigClicks, 0, 'Classic mode click on bar must never click native context trigger');
    const portal = env.doc.getElementById('ag-prism-pulse-card-portal');
    assert.ok(portal && portal.getAttribute('data-ag-prism-classic-card') === '1' && portal.hidden === false, 'Classic card portal must mount and open');
    const sr = portal.shadowRoot;
    assert.ok(sr, 'Classic card must render inside Shadow DOM');
    assert.ok(sr.querySelector('canvas.vcv'), 'Classic card must render 512K optical glass liquid vial canvas');
    assert.equal(sr.querySelector('.rail')?.getAttribute('data-level'), 'warn', '72% context must render warn vial level');
    assert.ok(sr.querySelector('.pct')?.textContent === '72%', 'Classic card hero must show 72%');
    assert.ok(sr.querySelector('.tok')?.textContent.includes('368K / 512K'), 'Classic card hero must show 368K / 512K ratio');
    assert.equal(sr.querySelector('.mtxt')?.textContent, 'Gemini 4 Neon High', 'Classic card must show active model');
    assert.equal(sr.querySelectorAll('.kpi').length, 3, 'Classic card must show 3-col KPI strip');
    assert.equal(sr.querySelector('[data-kpi="cache"]')?.getAttribute('data-warn'), '2', 'Cache break must highlight cache KPI');
    assert.equal(sr.querySelectorAll('.pill').length, 2, 'Classic card must render Out/Think & Subagent pills');

    // Quota section loads with includeQuota:true, selects Gemini group, and supports tab switch to Claude (critical pace)
    assert.ok(rpcCalls.some((c) => c.includeQuota === true && !c.includeUsage), 'Opening classic card must fetch quota snapshot');
    const qTabs = sr.querySelectorAll('.qtab');
    assert.equal(qTabs.length, 2, 'Must render multi-group quota switcher tabs');
    assert.equal(qTabs[0].getAttribute('aria-pressed'), 'true', 'Active model Gemini must preselect Gemini quota tab');
    qTabs[1].click();
    assert.equal(sr.querySelectorAll('.qtab')[1].getAttribute('aria-pressed'), 'true', 'Clicking Claude tab must switch active quota group');
    const criticalBadge = sr.querySelector('.qbadge[data-status="critical"]');
    assert.equal(criticalBadge?.textContent, '5h 过快 −46%');
    // Manual refresh button forces quotaRefresh:true
    const beforeRef = rpcCalls.length;
    sr.querySelector('.rbtn').click();
    await sleep(10);
    assert.ok(rpcCalls.slice(beforeRef).some((c) => c.includeQuota === true && c.quotaRefresh === true && c.manualQuotaForceRefresh === true && !c.includeUsage), 'Refresh button must pass quotaRefresh:true');

    // >=85% reveals /compact button and inserts /compact + closes classic card
    assert.equal(sr.querySelector('[data-ag-prism-compact-btn="1"]')?.hidden, true, 'No /compact button below 85%');
    usedTokens = 450000; // 88%
    await ctl.refresh(true);
    assert.ok(!rpcCalls.at(-1).includeUsage, 'Background updates must not hydrate the usage ledger');
    const cmpBtn = sr.querySelector('[data-ag-prism-compact-btn="1"]');
    assert.ok(cmpBtn && cmpBtn.hidden === false && cmpBtn.textContent === '/compact', '/compact button must show at >=85%');
    assert.equal(sr.querySelector('.rail')?.getAttribute('data-level'), 'crit', '88% context must shift vial to crit level');
    cmpBtn.click();
    assert.equal(editorFocused, true, 'Clicking /compact must focus composer editor');
    assert.equal(insertedText, '/compact', 'Clicking /compact must insert /compact');
    assert.equal(portal.hidden, true, 'Clicking /compact must close classic card');

    // Esc key closes open classic card
    barBtn.click();
    assert.equal(portal.hidden, false);
    win.dispatchWin('keydown', { key: 'Escape' });
    assert.equal(portal.hidden, true, 'Pressing Escape must close classic card');

    // 3) Live switch classic -> native: pure b339641 2-col minimal fusion, zero vial/compact/quota badges, includeQuota:false
    const callsBeforeNative = rpcCalls.length;
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'native', language: 'zh-CN' });
    await ctl.refresh({ immediate: true });
    ctl.__test.syncNativePopover();
    assert.equal(env.doc.getElementById('ag-prism-pulse-card-portal'), null, 'Switching to native must tear down classic card portal');
    assert.equal(pop.getAttribute('data-ag-prism-popover-2col'), '1', 'Native style must apply 2-col layout');
    const nativeSec = pop.querySelector('[data-ag-prism-native-telemetry="1"]');
    assert.ok(nativeSec && nativeSec.querySelectorAll('.ag-pt-row').length >= 4, 'Native style must mount pure key-value .ag-pt-row rows');
    assert.equal(pop.querySelector('[data-ag-prism-vial-rail="1"]'), null, 'Native style must have zero vial rail');
    assert.equal(pop.querySelector('[data-ag-prism-compact-btn="1"]'), null, 'Native style must have zero /compact button');
    const nativeOk = qGrpGemini.querySelector('[data-ag-prism-quota-badge="1"]');
    assert.ok(nativeOk && nativeOk.getAttribute('data-status') === 'on_pace' && nativeOk.textContent === '匀速', `Native style must show 匀速 badge for healthy group, got ${nativeOk?.getAttribute('data-status')}/${nativeOk?.textContent}`);
    const nativeIdle = qGrpIdle.querySelector('[data-ag-prism-quota-badge="1"]');
    assert.ok(nativeIdle && nativeIdle.getAttribute('data-status') === 'idle' && nativeIdle.textContent === '待命', `Native style must show 待命 badge for untouched 100% group, got ${nativeIdle?.getAttribute('data-status')}/${nativeIdle?.textContent}`);
    const nativeCritical = qGrpClaude.querySelector('[data-ag-prism-quota-badge="1"]');
    assert.equal(nativeCritical.getAttribute('data-status'), 'critical');
    assert.equal(nativeCritical.textContent, '5h 过快 −49%');
    assert.ok(qGrpClaude.querySelector('[data-ag-prism-qrow="1"]'));
    assert.ok(rpcCalls.length > callsBeforeNative);
    assert.ok(rpcCalls.slice(callsBeforeNative).every((c) => c.includeQuota === false && !c.includeUsage), 'Native style must make zero quota RPCs');

    // 4) Live switch native -> classic: immediately strips 2-col layout, native telemetry rows & native quota badges
    ctl.sync({ telemetryModule: 'auto', telemetryMetrics: 'speed,cache', telemetryPopoverStyle: 'classic', language: 'zh-CN' });
    assert.equal(pop.getAttribute('data-ag-prism-popover-2col'), null, 'Switching back to classic must strip 2-col attribute');
    assert.equal(pop.querySelector('[data-ag-prism-native-telemetry="1"]'), null, 'Switching back to classic must remove native telemetry section');
    assert.equal(pop.querySelector('[data-ag-prism-qrow="1"]'), null);
    assert.equal(pop.querySelector('[data-ag-prism-quota-badge="1"]'), null, 'Switching back to classic must remove native quota badges');

    // 5) Instant session-switch refresh passes freshContext: true
    win.location.href = `https://127.0.0.1:41621/c/${CID_2}`;
    win.location.pathname = `/c/${CID_2}`;
    onDomBus();
    await sleep(10);
    const switchCall = rpcCalls.find((c) => c.conversationId === CID_2);
    assert.ok(switchCall && switchCall.freshContext === true && switchCall.force === true, 'Session switch must trigger immediate freshContext refresh');
  } finally {
    ctl.destroy();
  }
  assert.equal(env.doc.getElementById('ag-prism-pulse-card-portal'), null, 'destroy() must remove classic card portal');
  assert.equal(pop.querySelector('[data-ag-prism-native-telemetry="1"]'), null, 'destroy() must leave native popover clean');
});

test('Uniform quota pace has identical fallback boundaries and localized chips on both channels', () => {
  const home = require('../src/frontend/home-studio-quotas.js');
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  const now = Date.now();
  for (const [remaining, left, status, label] of [
    [1, .5, 'slow', 'Ample'], [1, .995, 'idle', 'Standby'],
    [.75, .8, 'on_pace', 'On pace'], [.74, .8, 'fast', '5h Fast −6%'],
    [.60, .8, 'critical', '5h Too fast −20%'], [.86, .8, 'slow', 'Ample'],
    [.15, .1, 'critical', '5h Low'], [0, .5, 'critical', 'Used up'],
  ]) {
    const bucket = { remaining, resetAt: now + left * 18e6 };
    const window = usageCore.uniformPace(bucket, '5h', now);
    assert.equal(window.paceStatus, status);
    assert.deepEqual(view.uniformPace(bucket, '5h', now), window);
    assert.equal(home.badgeText(home.COPY[1], '5h', window), label);
    for (let i = 0; i < 4; ++i) {
      for (const wk of ['5h', 'weekly']) {
        assert.equal(view.badgeText(view.COPY[i], wk, window), home.badgeText(home.COPY[i], wk, window));
      }
    }
  }
});

test('Quota surfaces contain no retired predictions or hatched fills', () => {
  for (const file of ['src/frontend/usage-core.js', 'src/frontend/home-studio-quotas.js', 'src/frontend/home-studio-panel.js',
    ...['quota-pace-view', 'classic-card-style', 'telemetry-popover-fusion', 'telemetry-bar'].map(f => 'vendor/pulse-dashboard/' + f + '.js')]) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /耗尽|Est\. empty|枯渇予測|erschöpft|repeating-linear-gradient/i, file);
  }
});

test('Home skips empty quota groups without losing later windows or building empty cards', () => {
  const { makeNode } = createFusionDom();
  const home = require('../src/frontend/home-studio-quotas.js');
  const mk = (tag, className, text, attrs) => makeNode(tag, typeof text === 'object' ? { className, attrs: text } : { className, text, attrs });
  const ap = (p, ...nodes) => { nodes.filter(Boolean).forEach(n => p.appendChild(n)); return p; };
  const grid = groups => home.render({ mk, ap, lang: 'en', u: usageCore, groups })[0];
  const empty = [{ id: 'missing' }, { id: 'disabled', windows: { '5h': { available: false }, weekly: { disabled: true, remaining: .3 } } }];
  assert.equal(grid(empty).children.length, 0);
  const mixed = grid([...empty, { id: 'claude', windows: { '5h': { remaining: .8 }, weekly: { remaining: .9 } } }]);
  assert.equal(mixed.querySelectorAll('.ag-cs-quota-card').length, 1);
  assert.deepEqual(mixed.querySelectorAll('.ag-cs-quota-win-val').map(n => n.textContent), ['80%', '90%']);
  assert.deepEqual(mixed.querySelectorAll('.ag-cs-quota-note').map(n => n.textContent), ['Standby', 'Standby']);
  assert.equal(mixed.querySelector('.ag-cs-qbar-mark'), null);
});

test('Home and Classic show official quota and update the weekly tick and tooltip at an even pace', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doc, makeNode } = createFusionDom();
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  const home = require('../src/frontend/home-studio-quotas.js');
  const mk = (tag, className, text, attrs) => makeNode(tag, typeof text === 'object' ? { className, attrs: text } : { className, text, attrs });
  const ap = (p, ...nodes) => { nodes.filter(Boolean).forEach(n => p.appendChild(n)); return p; };
  const weekly = { remaining: .8, resetAt: Date.now() + 6048e5 * .7 };
  const group = { id: 'claude', windows: { weekly } };
  const [grid, note] = home.render({ mk, ap, lang: 'en', u: usageCore, groups: [group] });
  assert.equal(note.textContent, 'Line: even pace');
  assert.deepEqual(grid.querySelectorAll('.ag-cs-quota-note').map(n => n.textContent), ['Even pace: 70% left']);
  assert.match(grid.querySelector('.ag-cs-qbar-solid').style.cssText, /width:80%/);
  assert.equal(grid.querySelector('.ag-cs-quota-bar').children.length, 2);
  assert.equal(grid.querySelector('.ag-cs-quota-pace').textContent, 'Ample');
  const refs = { qrows: makeNode('div'), qpace: makeNode('span') };
  const draw = () => view.renderQuotaRows(refs, group, 'en', doc);
  draw();
  const row = refs.qrows.querySelector('.qrow');
  assert.equal(row.querySelector('.qval').textContent, '80%');
  assert.equal(row.querySelector('.qs').style.width, '80%');
  assert.equal(row.querySelector('.qbar').children.length, 2);
  assert.equal(refs.qrows.children.length, 1);
  assert.equal(refs.qpace.textContent, 'Ample');
  assert.equal(row.getAttribute('aria-label'), 'Wk 80% · Even pace: 70% left');
  row.dispatchEvent({ type: 'mouseenter' });
  t.mock.timers.tick(120);
  const tip = doc.getElementById('ag-prism-quota-tip').shadowRoot.querySelector('.tip');
  assert.equal(tip.hidden, false);
  assert.match(tip.textContent, /Left80%Pace70%Resetsin /);
  assert.doesNotMatch(tip.textContent, /What would be left now at an even pace/);
  weekly.resetAt = Date.now() + 6048e5 * .72;
  draw();
  assert.equal(refs.qrows.querySelector('.qrow'), row);
  assert.match(tip.textContent, /Pace72%/);
  row.dispatchEvent({ type: 'mouseleave' });
  t.mock.timers.tick(80);
  assert.equal(tip.hidden, false);
  assert.equal(tip.hasAttribute('data-open'), false);
  t.mock.timers.tick(100);
  assert.ok(tip.hidden);
  row.dispatchEvent({ type: 'focus' });
  t.mock.timers.tick(120);
  assert.equal(tip.hidden, false);
  row.dispatchEvent({ type: 'blur' });
  t.mock.timers.tick(80);
  t.mock.timers.tick(100);
  assert.ok(tip.hidden);
  delete weekly.resetAt;
  draw();
  assert.ok(row.querySelector('.qt').hidden);
  assert.equal(refs.qpace.textContent, 'Standby');
});

function modelQuotaFixture(t, useBus = true) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doc, body, html, makeNode } = createFusionDom({ lang: 'zh-CN' });
  const win = doc.defaultView = makeNode('window');
  const observers = new Map(), subscriptions = new Map();
  win.MutationObserver = class {
    constructor(cb) { this.fire = cb; this.drains = 0; }
    observe(target, opts) { this.target = target; this.opts = opts; observers.set(target, this); }
    takeRecords() { this.drains++; return []; }
    disconnect() { observers.delete(this.target); }
  };
  if (useBus) win.__agPrismDomBus = { subscribe(id, cb, opts) {
    subscriptions.set(id, { cb, opts });
    return () => subscriptions.delete(id);
  } };
  const overlay = body.appendChild(makeNode('div', { className: 'agy-overlay' }));
  const model = overlay.appendChild(makeNode('div', { attrs: { 'data-testid': 'model-selector-panel' } }));
  const pop = makeNode('div', { className: 'agy-overlay' });
  const panel = pop.appendChild(makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' } }));
  panel.appendChild(makeNode('div', { text: 'Usage' }));
  panel.appendChild(makeNode('div', { text: 'Overages enabled' }));
  const group = panel.appendChild(makeNode('div')).appendChild(makeNode('div', { attrs: { role: 'group' } }));
  const header = group.appendChild(makeNode('div', { text: 'Gemini' }));
  const row = group.appendChild(makeNode('div'));
  const percent = row.appendChild(makeNode('span', { text: '5h limit 80% left' }));
  row.appendChild(makeNode('span', { className: 'col-span-2', text: 'Resets in 3h' }));
  const hover = () => panel.dispatchEvent({ type: 'pointerover', target: percent });
  const tip = () => doc.getElementById('ag-prism-quota-tip')?.shadowRoot.querySelector('.tip');
  const mount = () => {
    html.setAttribute('data-ag-cs-model-menu', '1');
    model.appendChild(pop);
  };
  return { doc, body, win, makeNode, observers, subscriptions, overlay, pop, panel, header, row, percent, hover, tip, mount };
}

for (const mode of ['native', 'classic']) test('Model quota follows host text through repeated ' + mode + ' refreshes and cleans up on off', async t => {
  const { doc, win, makeNode, observers, subscriptions, pop, panel, header, row, percent, hover, tip, mount } = modelQuotaFixture(t);
  win.location = { href: '/c/' + CID_1 };
  win.__agPrismMetricsBridge = { getMetrics: () => ({ speed: { latestTps: 30 } }) };
  const ctl = telemetryBar.createTelemetryController({ doc, win });
  t.after(() => ctl.destroy());
  ctl.sync({ telemetryPopoverStyle: mode });
  const { cb, opts } = subscriptions.get('quota-pace-view');
  assert.equal(opts.priority, undefined);
  assert.equal(opts.throttleMs, undefined);
  const record = { type: 'childList', addedNodes: [pop] };
  assert.equal(opts.filter(record), false, 'closed menu skips unrelated streaming mutations');
  mount();
  assert.equal(opts.filter({ addedNodes: [makeNode('div')] }), false);
  assert.equal(opts.filter(record), true);
  cb([record]);
  assert.equal(opts.filter(record), false, 'connected panel owns its own mutations');
  assert.equal(pop.getAttribute('data-ag-prism-quota-pop'), '1');
  assert.equal(row.getAttribute('data-ag-prism-qrow'), '1');
  assert.ok(header.querySelector('[data-ag-prism-quota-badge]'));
  assert.equal(row.querySelector('.qt').hidden, false);
  assert.equal(row.querySelector('[data-qp="line"]').textContent, '应余 60%');
  const sheet = doc.getElementById('ag-prism-native-qbadge-css');
  assert.match(sheet.textContent, /max-height:min\(440px,/);
  assert.match(sheet.textContent, /overscroll-behavior:contain/);
  const inner = observers.get(panel);
  assert.deepEqual(inner.opts, { childList: true, subtree: true, characterData: true });
  assert.equal(inner.drains, 1);
  hover();
  t.mock.timers.tick(120);
  const box = tip();
  assert.ok(box.hasAttribute('data-open'));
  percent.textContent = '5h limit 40% left';
  const textChange = [{ type: 'characterData', target: { nodeType: 3, parentNode: percent } }];
  inner.fire(textChange);
  assert.equal(inner.drains, 2);
  assert.equal(row.querySelector('.qs').style.width, '40%');
  assert.match(box.textContent, /过快/);
  const writes = [];
  for (const el of [pop, ...pop.querySelectorAll('*'), sheet, box]) {
    for (const key of ['setAttribute', 'removeAttribute', 'appendChild', 'remove']) writes.push(t.mock.method(el, key));
  }
  inner.fire(textChange);
  assert.ok(writes.every(fn => fn.mock.callCount() === 0), 'unchanged sync writes nothing');
  for (let i = 0; i < 3; i++) {
    await ctl.refresh();
    t.mock.timers.tick(16);
    assert.equal(tip(), box);
    assert.ok(box.hasAttribute('data-open'));
    assert.equal(doc.getElementById(sheet.id), sheet);
    assert.equal(row.querySelector('.qs').style.width, '40%');
  }
  panel.remove();
  assert.equal(opts.filter({ removedNodes: [panel] }), true);
  cb();
  assert.equal(observers.size, 0);
  assert.ok(box.hidden);
  assert.ok(!tip());
  assert.ok(!doc.getElementById(sheet.id));
  assert.equal(pop.hasAttribute('data-ag-prism-quota-pop'), false);
  pop.appendChild(panel);
  assert.equal(opts.filter({ addedNodes: [panel] }), true);
  cb();
  assert.ok(observers.has(panel));
  ctl.sync({ telemetryModule: 'off' });
  assert.equal(subscriptions.size, 0);
  assert.equal(observers.size, 0);
  assert.equal(pop.querySelector('[data-ag-prism-quota-badge]'), null);
  assert.equal(row.hasAttribute('data-ag-prism-qrow'), false);
  assert.equal(pop.hasAttribute('data-ag-prism-quota-pop'), false);
  assert.ok(!tip());
  assert.ok(!doc.getElementById(sheet.id));
});

test('Model quota watcher handles an open panel without DomBus and ignores context usage', t => {
  const { doc, body, win, makeNode, observers, pop, panel, row, mount } = modelQuotaFixture(t, false);
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  const context = body.appendChild(makeNode('div', { attrs: { role: 'dialog' } }));
  context.appendChild(makeNode('div', { attrs: { 'data-testid': 'context-usage-panel' } }));
  context.appendChild(makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' } }));
  const stop = view.watchModelQuota(doc, win);
  assert.equal(context.hasAttribute('data-ag-prism-quota-pop'), false);
  mount();
  observers.get(body).fire([{ addedNodes: [pop] }]);
  assert.ok(observers.has(panel));
  assert.ok(row.querySelector('.qt'));
  stop();
  assert.equal(observers.size, 0);
  assert.equal(row.hasAttribute('data-ag-prism-qrow'), false);
  assert.equal(pop.hasAttribute('data-ag-prism-quota-pop'), false);
  assert.ok(!doc.getElementById('ag-prism-native-qbadge-css'));
  const again = view.watchModelQuota(doc, win);
  assert.ok(row.querySelector('.qt'), 'initial sync must not wait for a mutation');
  again();
  delete win.MutationObserver;
  view.watchModelQuota(doc, win)();
  assert.equal(observers.size, 0);
});

test('Model quota tooltip avoids the model list on all four sides', t => {
  const { doc, win, overlay, pop, row, hover, tip, mount } = modelQuotaFixture(t);
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  mount();
  t.after(view.watchModelQuota(doc, win));
  win.innerHeight = 800;
  for (const [side, vw, listLeft, left, top, expectedX, expectedY] of [
    ['right', 1450, 350, 706, 250, 1034, 250],
    ['left', 1100, 680, 352, 250, 104, 250],
    ['above', 1100, 350, 706, 250, 774, 102],
    ['below', 1100, 350, 706, 60, 774, 343],
  ]) {
    win.innerWidth = vw;
    overlay.getBoundingClientRect = () => ({ left: listLeft, right: listLeft + 348, top: 30, bottom: 650 });
    pop.getBoundingClientRect = () => ({ left, right: left + 320, top, bottom: top + 275 });
    row.getBoundingClientRect = () => ({ left: left + 12, width: 296, top: top + 50, height: 40, bottom: top + 90 });
    hover();
    const box = tip();
    Object.assign(box, { offsetWidth: 252, offsetHeight: 140 });
    t.mock.timers.tick(120);
    assert.equal(box.getAttribute('data-side'), side);
    assert.deepEqual([box.style.left, box.style.top], [expectedX + 'px', expectedY + 'px']);
    assert.ok(expectedX + 252 <= listLeft || expectedX >= listLeft + 348);
  }
});

function nativeTipFixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doc, body, makeNode } = createFusionDom();
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  const win = doc.defaultView = makeNode('window');
  const pop = body.appendChild(makeNode('div'));
  const panel = pop.appendChild(makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' } }));
  panel.appendChild(makeNode('div'));
  const group = panel.appendChild(makeNode('div')).appendChild(makeNode('div'));
  group.appendChild(makeNode('div', { text: 'Gemini models' }));
  const add = text => group.appendChild(makeNode('div')).appendChild(makeNode('span', { text })).parentNode;
  const row = add('5h limit 100% left Resets in 4h 31m'), idle = add('Weekly limit 100% left');
  const sync = () => view.syncNativeQuotaAlerts(pop, 'zh-CN', doc);
  const hover = (target = row.firstChild) => panel.dispatchEvent({ type: 'pointerover', target });
  const host = () => doc.getElementById('ag-prism-quota-tip');
  const tip = () => host()?.shadowRoot.querySelector('.tip');
  const clear = () => view.clearNativeQuotaAlerts(doc);
  t.after(clear);
  sync();
  return { doc, win, pop, row, idle, sync, hover, host, tip, clear };
}

test('Native full quota with a running 5h reset shows a tick while an untouched window stays unmarked', t => {
  const { row, idle } = nativeTipFixture(t);
  assert.equal(row.hasAttribute('tabindex'), false);
  const line = row.querySelector('[data-qp="line"]');
  assert.equal(line.querySelector('.qt').hidden, false);
  assert.equal(line.textContent, '应余 90%');
  assert.ok(idle.querySelector('.qt').hidden);
  assert.equal(idle.querySelector('[data-qp="line"]').textContent, '');
});

test('Native quota tooltip waits 120ms, explains the tick and refreshes without host writes', t => {
  const { doc, hover, host, tip, sync, idle, row } = nativeTipFixture(t);
  hover();
  t.mock.timers.tick(119);
  assert.ok(tip()?.hidden);
  t.mock.timers.tick(1);
  assert.equal(tip().hidden, false);
  assert.match(tip().textContent, /充裕比应余多 10%，可以放心用.*应余90%/);
  assert.doesNotMatch(tip().textContent, /匀速用到重置时/);
  assert.doesNotMatch(tip().querySelector('.mt').textContent, / · /, 'Approximate reset must omit the wall clock');
  const root = host();
  assert.equal(root.getAttribute('aria-hidden'), 'true');
  const writes = [];
  for (const el of [doc.body, ...doc.body.querySelectorAll('*'), ...doc.head.children]) {
    for (const name of ['setAttribute', 'removeAttribute', 'appendChild', 'remove']) {
      writes.push(t.mock.method(el, name));
    }
  }
  sync();
  assert.ok(writes.every(fn => fn.mock.callCount() === 0));
  assert.equal(host(), root);
  row.firstChild.textContent = '5h limit 40% left Resets in 3h';
  sync();
  assert.match(tip().textContent, /过快比应余少 20%.*应余60%/);
  hover(idle);
  assert.match(tip().textContent, /还没开始用/);
});

test('Quota tooltip fades out, resumes mid-exit and leaves no pending timer', t => {
  const { win, row, idle, hover, tip, clear, host } = nativeTipFixture(t);
  const panel = row.parentNode.parentNode.parentNode;
  const state = () => [tip().hasAttribute('data-open'), tip().hidden];
  const leave = () => panel.dispatchEvent({ type: 'pointerleave' });
  hover();
  t.mock.timers.tick(120);
  assert.deepEqual(state(), [true, false]);
  assert.equal(tip().getAttribute('data-side'), 'right');
  leave();
  t.mock.timers.tick(80);
  assert.deepEqual(state(), [false, false]);
  leave();
  t.mock.timers.tick(60);
  hover();
  assert.deepEqual(state(), [true, false], 'Returning during the exit reopens without the 120ms wait');
  t.mock.timers.tick(1000);
  assert.deepEqual(state(), [true, false], 'The cancelled exit timer must not hide a reopened tooltip');
  win.dispatchEvent({ type: 'keydown', target: win });
  assert.equal(tip().hidden, false);
  t.mock.timers.tick(100);
  assert.ok(tip().hidden);
  hover();
  leave();
  t.mock.timers.tick(1000);
  assert.ok(tip().hidden, 'Leaving during the open delay must never show the tooltip');
  hover(idle);
  t.mock.timers.tick(120);
  leave();
  t.mock.timers.tick(80);
  const box = tip();
  clear();
  assert.ok(box.hidden);
  t.mock.timers.tick(1000);
  assert.equal(host(), null);
});

test('Quota tooltip slides only between rows and stays still when motion is off', t => {
  const { doc, win, pop, row, idle, sync, hover, tip } = nativeTipFixture(t);
  Object.assign(win, { innerWidth: 900, innerHeight: 500, getComputedStyle: () => ({ translate: '0px -12px' }) });
  pop.getBoundingClientRect = () => ({ right: 600 });
  row.getBoundingClientRect = () => ({ left: 350, top: 100, width: 240, height: 40, bottom: 140 });
  idle.getBoundingClientRect = () => ({ left: 350, top: 160, width: 240, height: 40, bottom: 200 });
  hover();
  const box = tip(), runs = [];
  Object.assign(box, { offsetWidth: 252, offsetHeight: 140 });
  box.animate = (frames, timing) => {
    const run = { frames, timing, cancelled: false, cancel() { run.cancelled = true; } };
    runs.push(run);
    return run;
  };
  t.mock.timers.tick(120);
  assert.equal(runs.length, 0, 'The first open uses the CSS transition');
  row.firstChild.textContent = '5h limit 40% left Resets in 3h';
  sync();
  assert.equal(runs.length, 0, 'A telemetry refresh must not animate');
  hover(idle);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].frames[0].translate, '0px -72px', 'An interrupted slide starts from the visible position');
  assert.ok(runs[0].timing.duration > 120 && runs[0].timing.duration <= 180);
  hover();
  assert.ok(runs[0].cancelled);
  assert.equal(runs.length, 2);
  doc.documentElement.setAttribute('data-ag-cs-motion', 'off');
  hover(idle);
  assert.equal(runs.length, 2);
  assert.ok(box.hasAttribute('data-still'));
  win.dispatchEvent({ type: 'keydown', target: win });
  assert.ok(box.hidden, 'Motion off closes in the same turn');
  doc.documentElement.setAttribute('data-ag-cs-motion', 'ultra');
  win.__agPrismReducedMotion = () => true;
  hover();
  t.mock.timers.tick(120);
  assert.ok(box.hasAttribute('data-still'), 'System reduced motion goes through the shared guard');
});

test('Quota tooltip distinguishes nine outcomes and provides all 15 entries in each locale', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doc, makeNode } = createFusionDom();
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  const refs = { qrows: makeNode('div'), qpace: makeNode('span') };
  const now = Date.now();
  for (const [remaining, left, zh, en, ja, de] of [
    [1, .5, '比应余多 50%，可以放心用', '50% more', '目安より 50% 多く', '50% über Soll'],
    [.5, .5, '和应余差不多，照常用就好', 'Right on pace', 'ほぼ目安どおり', 'Genau im Soll'],
    [.4, .5, '比应余少 10%，可以稍微放慢', '10% less', '目安より 10% 少なめ', '10% unter Soll'],
    [.25, .5, '比应余少 25%，建议放慢或换个模型', 'switch models', '別のモデルへ', 'Modell wechseln'],
    [.1, .15, '只剩 10%，留给要紧的任务', 'Only 10% left', '残り 10%', 'Nur noch 10%'],
    [0, .5, '已用完，等重置后恢复', 'Used up', '使い切りました', 'Aufgebraucht'],
    [1, null, '还没开始用，首次使用后计时', 'Not started', '未使用', 'Unbenutzt'],
    [0, -.1, '已到重置时间，等官方更新', 'Reset time passed', '更新待ち', 'Reset-Zeit vorbei'],
    [1, .995, '刚开始计时，稍后给出应余', 'Just started', '始めたばかり', 'Gerade gestartet'],
  ]) {
    const bucket = { remaining, resetAt: left == null ? null : now + left * 18e6 };
    for (const [lang, expected] of Object.entries({ 'zh-CN': zh, en, ja, de })) {
      view.renderQuotaRows(refs, { windows: { '5h': bucket } }, lang, doc);
      refs.qrows.querySelector('.qrow').dispatchEvent({ type: 'mouseenter' });
      t.mock.timers.tick(120);
      const say = doc.getElementById('ag-prism-quota-tip').shadowRoot.querySelector('.say').textContent;
      if (lang === 'zh-CN') assert.equal(say, expected);
      else assert.ok(say.includes(expected), lang + ' ' + say);
    }
  }
  view.clearNativeQuotaAlerts(doc);
  const src = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard/quota-pace-view.js'), 'utf8');
  const copy = src.match(/const TIP_COPY = `([^`]+)`/)[1].split('\n');
  assert.deepEqual(copy.map(line => line.split('|').length), [15, 15, 15, 15]);
  for (const line of [copy[1], copy[3]]) assert.doesNotMatch(line, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
});

test('Native quota tooltip prefers right, then left, then above and keeps an 8px viewport inset', t => {
  const { win, pop, row, hover, tip } = nativeTipFixture(t);
  Object.assign(win, { innerWidth: 900, innerHeight: 500 });
  hover();
  Object.assign(tip(), { offsetWidth: 252, offsetHeight: 140 });
  for (const [right, left, top, x, y] of [
    [600, 350, 240, 608, 190], [880, 500, 240, 240, 190], [880, 100, 240, 100, 92],
    [880, 0, 10, 8, 58], [600, 350, 0, 608, 8], [880, 500, 460, 240, 352],
  ]) {
    pop.getBoundingClientRect = () => ({ right });
    row.getBoundingClientRect = () => ({ left, top, height: 40, bottom: top + 40 });
    hover();
    t.mock.timers.tick(120);
    assert.deepEqual([tip().style.left, tip().style.top], [x + 'px', y + 'px']);
  }
});

test('Native quota tooltip ignores unrelated scrolling, dismisses detached targets and unbinds on cleanup', t => {
  const { win, pop, row, idle, hover, tip, host, clear } = nativeTipFixture(t);
  hover();
  t.mock.timers.tick(120);
  win.dispatchEvent({ type: 'scroll', target: idle });
  assert.equal(tip().hidden, false);
  row.remove();
  win.dispatchEvent({ type: 'pointerover', target: pop });
  assert.ok(tip().hidden);
  hover(idle);
  t.mock.timers.tick(120);
  assert.equal(tip().hidden, false);
  win.dispatchEvent({ type: 'scroll', target: pop });
  assert.ok(tip().hidden);
  clear();
  assert.equal(host(), null);
  idle.setAttribute('data-ag-prism-qrow', '1');
  hover(idle);
  assert.equal(host(), null);
});

test('Quota and Classic controls avoid OS titles and share the tooltip only for truncated model text', t => {
  for (const file of ['quota-pace-view', 'classic-card-style', 'telemetry-popover-fusion']) {
    const src = fs.readFileSync(path.join(ROOT, 'vendor/pulse-dashboard', file + '.js'), 'utf8');
    assert.doesNotMatch(src, /\.title\s*=|setAttribute\(['"]title['"]/, file);
  }
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { doc, makeNode } = createFusionDom();
  const card = require('../vendor/pulse-dashboard/telemetry-popover-fusion.js').createClassicCard({ doc, win: {} });
  t.after(() => card.destroy());
  card.open(makeNode('div'), { lang: 'en', snap: {
    speed: { model: 'Claude', context: { usedTokens: 490000, maxTokens: 512000 } },
    groups: [{ id: 'claude', windows: { '5h': { remaining: .7 } } }],
  } });
  const sr = card.getPortal().shadowRoot;
  const show = el => {
    el.dispatchEvent({ type: 'mouseenter' });
    t.mock.timers.tick(120);
    return doc.getElementById('ag-prism-quota-tip').shadowRoot.querySelector('.tip');
  };
  for (const cls of ['.rbtn', '.pv-cmp']) {
    const btn = sr.querySelector(cls);
    assert.ok(btn.getAttribute('aria-label'));
    assert.equal(show(btn).textContent, btn.getAttribute('aria-label'));
  }
  const model = sr.querySelector('.mtxt');
  model.clientWidth = model.scrollWidth = 50;
  assert.ok(show(model).hidden);
  model.scrollWidth = 100;
  const tip = show(model);
  assert.equal(tip.textContent, 'Claude');
  card.close(true);
  assert.ok(tip.hidden);
});

test('Native quota sync ignores injected text, trusts host percent, and performs no second writes', () => {
  const { doc, body, makeNode } = createFusionDom();
  const { syncNativeQuotaAlerts, clearNativeQuotaAlerts } = require('../vendor/pulse-dashboard/telemetry-popover-fusion.js');
  const pop = body.appendChild(makeNode('div'));
  const panel = pop.appendChild(makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' } }));
  panel.appendChild(makeNode('div'));
  const group = panel.appendChild(makeNode('div')).appendChild(makeNode('div'));
  const header = group.appendChild(makeNode('div'));
  header.appendChild(makeNode('span', { text: 'Claude models' }));
  const row = group.appendChild(makeNode('div'));
  const official = row.appendChild(makeNode('span', { text: '5h limit 80% left Resets in 3h' }));
  const idle = group.appendChild(makeNode('div'));
  idle.appendChild(makeNode('span', { text: 'Weekly limit 100% left' }));
  const sync = () => syncNativeQuotaAlerts(pop, 'zh-CN', doc);
  sync();
  const line = row.children.at(-1);
  assert.equal(line.getAttribute('data-qp'), 'line');
  assert.equal(line.getAttribute('data-ag-prism-quota-badge'), '1');
  assert.equal(header.children.at(-1).textContent, '待命');
  assert.equal(line.textContent, '应余 60%');
  assert.equal(line.getAttribute('aria-label'), '5h 80% · 匀速应余 60%');
  assert.equal(line.querySelector('.qs').style.width, '80%');
  assert.equal(line.querySelector('.qp-track').children.length, 2);
  const idleLine = idle.querySelector('[data-qp="line"]');
  assert.ok(idleLine);
  assert.equal(idleLine.querySelector('.qs').style.width, '100%');
  assert.ok(idleLine.querySelector('.qt').hidden);
  assert.equal(idleLine.querySelector('span'), null);
  assert.match(doc.getElementById('ag-prism-native-qbadge-css').textContent, />span>\.rounded-full\{display:none!important\}/);
  line.appendChild(makeNode('span', { text: '周 3%' }));
  let writes = 0;
  for (const el of [doc.head, ...doc.head.children, header, ...header.children, row, line, ...line.children, idle, idleLine, ...idleLine.children]) {
    for (const key of ['setAttribute', 'removeAttribute', 'appendChild', 'remove']) {
      const original = el[key];
      el[key] = (...args) => { writes++; return original.apply(el, args); };
    }
    const desc = Object.getOwnPropertyDescriptor(el, 'textContent');
    Object.defineProperty(el, 'textContent', { ...desc, set(v) { writes++; desc.set.call(el, v); } });
  }
  sync();
  assert.equal(writes, 0);
  assert.equal(row.children.at(-1), line);
  official.textContent = '5h limit 79% left Resets in 3h';
  sync();
  assert.equal(line.querySelector('.qs').style.width, '79%');
  official.textContent = '5h limit 53% left Resets in 3h';
  sync();
  assert.equal(line.getAttribute('data-sev'), '1');
  assert.equal(header.children.at(-1).textContent, '5h 偏快 −7%');
  assert.equal(line.getAttribute('aria-label'), '5h 53% · 匀速应余 60%');
  idle.children[0].textContent = 'Weekly limit 97% left';
  sync();
  assert.equal(idleLine.querySelector('.qs').style.width, '97%');
  for (const [hours, target] of [[72, '43%'], [96, '57%']]) {
    idle.children[0].textContent = 'Weekly limit 68% left Resets in ' + hours + 'h';
    sync();
    assert.equal(idleLine.textContent, '应余 ' + target);
    assert.equal(idleLine.querySelector('.qs').style.width, '68%');
  }
  clearNativeQuotaAlerts(doc);
  assert.equal(idle.getAttribute('data-ag-prism-qrow'), null);
  assert.equal(row.getAttribute('data-ag-prism-qrow'), null);
  assert.deepEqual(row.children, [official]);
});

test('Home Studio quota regression: proto3 empty window="", space/limit labels, flat buckets & Orchestrator (Neon) fallback grouping', async () => {
  const { quotaMetrics } = await import('../vendor/pulse-dashboard/sidecars/panel/metrics.mjs');
  const { MetricsStore, fallbackQuotaFromUserStatus } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const now = Date.UTC(2026, 11, 8, 11, 0, 0);
  const reset5h = new Date(now + 4 * 3600e3 + 28 * 60e3).toISOString();
  const resetWk = new Date(now + 5 * 86400e3 + 14 * 3600e3).toISOString();

  // 1) Proto3 default empty string window:"" from @bufbuild/protobuf must NOT kill bucket cadence
  const proto3Raw = {
    response: {
      groups: [
        {
          displayName: 'Gemini Models',
          description: 'Gemini 4 Neon, Gemini 4 Carbon, Gemini 3.8 Flash',
          buckets: [
            { bucketId: 'gemini-5h', displayName: '5h limit', window: '', disabled: false, remaining: { case: 'remainingFraction', value: 0.97 }, resetTime: { seconds: String(Math.floor(Date.parse(reset5h) / 1000)), nanos: 0 } },
            { bucketId: 'gemini-weekly', displayName: 'Weekly limit', window: '', disabled: false, remaining: { case: 'remainingFraction', value: 0.57 }, resetTime: { seconds: String(Math.floor(Date.parse(resetWk) / 1000)), nanos: 0 } },
          ],
        },
        {
          displayName: 'Gemini 4 Argon',
          buckets: [
            { bucketId: 'gemini-argon-weekly', displayName: 'Weekly limit', window: '', disabled: false, remaining: { case: 'remainingFraction', value: 0.57 }, resetTime: { seconds: String(Math.floor(Date.parse(resetWk) / 1000)), nanos: 0 } },
          ],
        },
        {
          displayName: 'Claude and GPT models',
          buckets: [
            { bucketId: 'claude-5h', window: '5 hours', disabled: false, remainingFraction: 1, resetTime: reset5h },
            { bucketId: 'claude-weekly', window: 'Weekly limit', disabled: false, remainingFraction: 0.61, resetTime: resetWk },
          ],
        },
      ],
    },
  };
  const normGroups = normalizeRendererQuotaSummary(proto3Raw);
  assert.equal(Object.hasOwn(normGroups.response.groups[0].buckets[0], 'window'), false, 'Empty proto3 window="" must be omitted during normalization');
  const parsed = quotaMetrics(normGroups, now);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].windows['5h'].available, true, 'Gemini 5h window must remain available when proto3 window=""');
  assert.equal(parsed[0].windows['5h'].remaining, 0.97);
  assert.equal(parsed[0].windows.weekly.available, true, 'Gemini weekly window must remain available when proto3 window=""');
  assert.equal(parsed[0].windows.weekly.remaining, 0.57);
  assert.equal(parsed[1].windows.weekly.available, true, 'Argon weekly window must remain available');
  assert.equal(parsed[1].windows.weekly.remaining, 0.57);
  assert.equal(parsed[2].windows['5h'].available, true, 'Space-separated window="5 hours" must parse as 5h');
  assert.equal(parsed[2].windows.weekly.available, true, 'Human-readable window="Weekly limit" must parse as weekly');
  assert.equal(parsed[2].windows.weekly.remaining, 0.61);

  // Also test direct quotaMetrics() receiving raw proto3 window:"" without going through normalizeRendererQuotaSummary
  const directEmptyWin = quotaMetrics({
    groups: [
      {
        displayName: 'Gemini',
        buckets: [
          { bucketId: 'gemini-5h', window: '', remaining: { case: 'remainingFraction', value: 0.84 }, resetTime: reset5h },
          { bucketId: 'opaque_wk_id', displayName: 'Weekly limit', window: '', remainingFraction: 0.52, resetTime: resetWk },
        ],
      },
      {
        displayName: 'Non-Standard Explicit',
        buckets: [
          { bucketId: 'other-5h', window: 'monthly', remainingFraction: 0.5, resetTime: reset5h },
        ],
      },
    ],
  }, now);
  assert.equal(directEmptyWin[0].windows['5h'].available, true);
  assert.equal(directEmptyWin[0].windows['5h'].remaining, 0.84);
  assert.equal(directEmptyWin[0].windows.weekly.available, true, 'Opaque bucketId with displayName="Weekly limit" and empty window="" must parse as weekly');
  assert.equal(directEmptyWin[0].windows.weekly.remaining, 0.52);
  assert.equal(directEmptyWin[1].windows['5h'].available, false, 'Explicit non-standard window="monthly" must still not be reinterpreted');

  // 2) Flat response.buckets preserved by normalizeRendererQuotaSummary & in-page renderer dispatcher
  const flatRaw = {
    response: {
      groups: [],
      buckets: [
        { bucketId: 'gemini-5h', window: '', remaining: { case: 'remainingFraction', value: 0.77 }, resetTime: reset5h },
        { bucketId: 'gemini-weekly', window: '', remaining: { remainingFraction: 0.44 }, resetTime: resetWk },
      ],
    },
  };
  const normFlat = normalizeRendererQuotaSummary(flatRaw);
  const parsedFlat = quotaMetrics(normFlat, now);
  assert.equal(parsedFlat.length, 1);
  assert.equal(parsedFlat[0].windows['5h'].remaining, 0.77);
  assert.equal(parsedFlat[0].windows.weekly.remaining, 0.44);

  const mockLs = {
    getUserStatus: async () => ({}),
    getCascadeTrajectory: async () => ({}),
    retrieveUserQuotaSummary: async () => flatRaw,
  };
  const fakeRoot = { __reactFiber$1: { memoizedProps: { value: mockLs } } };
  const rpcSb = {
    document: { getElementById: () => fakeRoot, body: fakeRoot, documentElement: { getAttribute: () => '' } },
    location: { href: 'vscode-file://vscode-app/workbench.html' },
    WeakRef, Date, Set, Map, Array, Object, Number, String, Boolean, Math, JSON, RegExp, Error, Promise,
  };
  rpcSb.globalThis = rpcSb;
  rpcSb.window = rpcSb;
  const rpcOut = await vm.runInNewContext(buildRendererRpcExpression('RetrieveUserQuotaSummary', {}), rpcSb);
  assert.equal(rpcOut.ok, true);
  const guard = new QuotaForceRefreshGuard(), direct = normalizeRendererQuotaSummary(rpcOut.data);
  assert.equal(direct.refreshCapable, true);
  assert.equal(direct.quotaSource, 'api');
  guard.recordSuccess(direct);
  assert.equal(guard.prepare({ forceRefresh: true }).action, 'cached');
  assert.equal(quotaMetrics(direct, now)[0]?.windows?.weekly?.remaining, 0.44, 'In-page renderer RPC must preserve flat buckets and omit empty window=""');

  // 3) MetricsStore must stay live (non-degraded) on proto3 empty-window RetrieveUserQuotaSummary instead of falling back to GetUserStatus
  const userStatusWithOrch = {
    userStatus: {
      email: 'dev@example.com',
      cascadeModelConfigData: {
        clientModelConfigs: [
          { label: 'Gemini 4 Neon (High)', modelOrAlias: { choice: { case: 'model', value: 1500 } }, quotaInfo: { remainingFraction: 1, resetTime: reset5h } },
          { label: 'Orchestrator (Neon)', modelOrAlias: { choice: { case: 'model', value: 1537 } }, quotaInfo: { remainingFraction: 1, resetTime: reset5h } },
          { label: 'Gemini 4 Argon (High)', modelOrAlias: { choice: { case: 'model', value: 1417 } }, quotaInfo: { remainingFraction: 1, resetTime: reset5h } },
          { label: 'Orchestrator (Argon)', modelOrAlias: { choice: { case: 'model', value: 1299 } }, quotaInfo: { remainingFraction: 0.9, resetTime: reset5h } },
          { label: 'Claude Opus 4.6', modelOrAlias: { choice: { case: 'model', value: 1600 } }, quotaInfo: { remainingFraction: 1, resetTime: reset5h } },
        ],
      },
    },
  };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-quota-proto3-'));
  try {
    const store = new MetricsStore({
      async call(method) {
        if (method === 'GetUserStatus') return userStatusWithOrch;
        if (method === 'RetrieveUserQuotaSummary') return normalizeRendererQuotaSummary(proto3Raw);
        return {};
      },
    }, { dataDir: tmpDir, transcripts: null });
    await store.refreshQuota(true);
    assert.equal(store.quotaDegraded, false, 'Proto3 empty-window quota summary must not degrade to GetUserStatus fallback');
    assert.equal(store.quota.length, 3);
    assert.equal(store.quota[0].windows.weekly.remaining, 0.57);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) Even when fallbackQuotaFromUserStatus is genuinely triggered, Orchestrator (Neon/Argon) merge into unified Gemini (no phantom Argon pool)
  const fbGroups = fallbackQuotaFromUserStatus(userStatusWithOrch, now);
  assert.deepEqual(fbGroups.map((g) => g.name).sort(), ['Claude / GPT', 'Gemini']);
  assert.equal(fbGroups.find((g) => g.id === 'gemini')?.windows?.['5h']?.remaining, 0.9, 'Unified Gemini fallback must fold Orchestrator (Argon) conservatively without creating a phantom Argon pool');

  // 4b) Antigravity v2.38+ renderer path: activeLs lacks retrieveUserQuotaSummary -> reads Redux modelQuotaApi.queries
  const v238Ls = {
    getUserStatus: async () => ({}),
    getCascadeTrajectory: async () => ({}),
  };
  const v238Store = {
    getState: () => ({
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            fulfilledTimeStamp: now,
            data: {
              groups: [
                {
                  displayName: 'Gemini Models',
                  description: 'Models within this group: Gemini 4 Neon, Gemini 4 Carbon, Gemini 4 Hydrogen, Orchestrator (Neon), Orchestrator (Carbon), Orchestrator (Argon)',
                  buckets: [
                    { bucketId: 'gemini-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', remaining: { case: 'remainingFraction', value: 0.61 }, disabled: false, resetTime: { seconds: String(Math.floor(Date.parse(resetWk) / 1000)), nanos: 0 } },
                    { bucketId: 'gemini-5h', displayName: 'Five Hour Limit Remaining', window: '5h', remaining: { case: 'remainingFraction', value: 0.97 }, disabled: false, resetTime: { seconds: String(Math.floor(Date.parse(reset5h) / 1000)), nanos: 0 } },
                  ],
                },
                {
                  displayName: 'Claude and GPT models',
                  description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
                  buckets: [
                    { bucketId: '3p-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', remaining: { case: 'remainingFraction', value: 1 }, disabled: false },
                    { bucketId: '3p-5h', displayName: 'Five Hour Limit Remaining', window: '5h', remaining: { case: 'remainingFraction', value: 1 }, disabled: false },
                  ],
                },
              ],
            },
          },
        },
      },
    }),
  };
  const v238Anchor = { __reactFiber$1: { memoizedProps: { store: v238Store }, return: null } };
  const v238Root = { __reactFiber$1: { memoizedProps: { value: v238Ls } } };
  const v238Sb = {
    document: {
      getElementById: () => v238Root,
      body: v238Root,
      documentElement: { getAttribute: () => '' },
      querySelectorAll: () => [v238Anchor],
    },
    location: { href: 'vscode-file://vscode-app/workbench.html' },
    WeakRef, Date, Set, Map, Array, Object, Number, String, Boolean, Math, JSON, RegExp, Error, Promise,
  };
  v238Sb.globalThis = v238Sb;
  v238Sb.window = v238Sb;
  const v238Out = await vm.runInNewContext(buildRendererRpcExpression('RetrieveUserQuotaSummary', { forceRefresh: true }), v238Sb);
  assert.equal(v238Out.ok, true);
  const v238Parsed = quotaMetrics(normalizeRendererQuotaSummary(v238Out.data), now);
  assert.equal(v238Parsed.length, 2, 'v2.38+ modelQuotaApi must return exactly 2 unified pools (Gemini + Claude/GPT)');
  assert.equal(usageCore.quotaGroupLabel(v238Parsed[0], 'zh-CN'), 'Gemini');
  assert.equal(v238Parsed[0].windows['5h'].remaining, 0.97);
  assert.equal(v238Parsed[0].windows.weekly.remaining, 0.61);
  assert.equal(usageCore.quotaGroupLabel(v238Parsed[1], 'zh-CN'), 'Claude / GPT');
  assert.equal(v238Parsed[1].windows['5h'].remaining, 1);
  assert.equal(v238Parsed[1].windows.weekly.remaining, 1);

  // 5) usageCore classifies Orchestrator (Neon) & Gemini 4 Neon into gemini pool
  assert.equal(usageCore.quotaGroupKind({ id: 'orchestrator-neon', name: 'Orchestrator (Neon)' }), 'gemini');
  assert.equal(usageCore.chooseQuotaGroup([
    { id: 'claude', name: 'Claude / GPT', windows: { '5h': { available: true, remaining: 0.9 } } },
    { id: 'gemini', name: 'Gemini', windows: { '5h': { available: true, remaining: 0.8 } } },
  ], 'Orchestrator (Neon)')?.id, 'gemini');
});

test('Home tiers merge aliases, rank suffixes, preserve planner names and handle prototype keys', () => {
  const ids = ['Gemini Neon', 'Gemini Neon (Low)', 'Gemini Neon (Extra High)', 'Gemini Neon (High)',
    'Gemini Neon (XHigh)', 'Gemini Neon (Extra)', 'Orchestrator (Neon)', 'Orchestrator (Carbon)',
    'GPT-OSS 120B (Medium)', '__proto__'];
  const { groups, cols } = homeStorage.groupHomeModels(ids.map(id => ({ id, tokens: 1 })), [
    { date: '2026-12-01', models: { ['__proto__']: 1 } },
  ]);
  assert.deepEqual(groups.slice(0, 2).map(g => g.id), ['Gemini Neon', 'Orchestrator']);
  assert.equal(groups.find(g => g.id === '__proto__').tokens, 1);
  assert.deepEqual(groups[0].subs.map(s => [s.tier, s.tokens]), [['XHigh', 3], ['High', 1], ['Low', 1], ['', 1]]);
  assert.equal(groups[0].subs[0].step, 1);
  assert.equal(groups[0].subs.at(-1).step, 0);
  assert.equal(groups[1].multi, true);
  assert.deepEqual(groups[1].subs.map(s => s.tier), ['Carbon', 'Neon']);
  assert.equal(groups.find(g => g.id === 'GPT-OSS 120B').multi, false);
  assert.equal(cols[0].by.get('__proto__'), 1);
  assert.ok(Object.hasOwn(homeStorage.resolveHomeModelColours(ids), '__proto__'));
});

test('Home tiers conserve daily and model totals and sum cache, input, output and subagent usage', () => {
  const { groups, cols } = homeStorage.groupHomeModels([
    { id: 'A (Extra)', tokens: 9, input: 5, cacheWrite: 2, output: 2 },
    { id: 'A (XHigh)', tokens: 3, cacheRead: 3 },
    { id: 'A (Low)', tokens: 8, cacheRead: 5, output: 3, subagentTokens: 8 },
    { id: 'B', tokens: 12 },
  ], [
    { date: '2026-12-01', models: { 'A (Extra)': 9, 'A (XHigh)': 3, B: 1 } },
    { date: '2026-12-02', models: { 'A (Low)': 8, B: 11 } },
  ]);
  const [a] = groups;
  assert.deepEqual([a.tokens, a.inp, a.cacheRead, a.output, a.subagentTokens], [20, 15, 8, 5, 8]);
  assert.deepEqual(cols.map(c => c.total), [13, 19]);
  for (const { by, total } of cols) {
    for (const g of groups) assert.equal(g.subs.reduce((n, s) => n + (by.get(s.id) || 0), 0), by.get(g.id));
    assert.equal(groups.reduce((n, g) => n + by.get(g.id), 0), total);
  }
});

function withHomeTiers(check, lang = 'en', extra = {}) {
  const { doc, home } = createStudioDom();
  const day = amounts => {
    const models = Object.fromEntries(Object.entries(amounts).map(([name, total]) =>
      [name, { total, calls: 1, input: total / 2, output: total / 4, cacheRead: total / 4 }]));
    const total = Object.values(amounts).reduce((a, b) => a + b);
    return { models, total, calls: Object.keys(models).length, input: total / 2, output: total / 4, cacheRead: total / 4 };
  };
  const now = new Date(), yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const days = {
    [usageCore.homeDayKey(yesterday)]: day({ 'Gemini Neon (High)': 100, 'Claude Opus 4.6': 700 }),
    [usageCore.homeDayKey(now)]: day({ 'Gemini Neon (High)': 500, 'Gemini Neon (Low)': 400, 'Claude Opus 4.6': 100, ...extra }),
  };
  const record = { cascadeId: CID_1, lastModifiedSec: Math.floor(now.getTime() / 1000), days };
  const globals = { document: doc, window: { document: doc }, localStorage: createMemoryStorage({ tiers: JSON.stringify({ [CID_1]: record }) }) };
  const previous = Object.fromEntries(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  let ctl;
  try {
    Object.assign(globalThis, globals);
    ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore, storageUsageCacheKey: 'tiers', isDestroyed: () => false, getHomeLayout: () => 'studio',
      getLang: () => lang, uiText: l => i18nLocales.getUiStrings(l), getDisplayName: () => '',
      ensureHooks: () => null, canMountRealCanvas: () => false,
      setAttrIfChanged: (el, key, value) => el.setAttribute(key, value), runGuardedMut: fn => fn(),
    });
    ctl.renderHomePanel(true);
    const byKey = (cls, key) => home.querySelectorAll('.ag-cs-home-' + cls).find(el => el.getAttribute('data-key') === key);
    const fire = (target, type = 'click', key) => {
      assert.ok(target, 'expected a rendered event target');
      for (let el = target; el; el = el.parentElement) el.dispatchEvent({ type, target, key });
    };
    check({ doc, home, fire, row: key => byKey('model', key), seg: key => byKey('chart-seg', key) });
  } finally {
    ctl?.dispose();
    for (const k of Object.keys(globals)) {
      if (previous[k]) Object.defineProperty(globalThis, k, previous[k]);
      else delete globalThis[k];
    }
  }
}

test('Home tiers preview without splitting, then show only the selected ramp without rebuilding columns', () => {
  withHomeTiers(({ home, row, fire }) => {
    home.querySelector('[data-tab="models"]').click();
    const model = row('Gemini Neon'), box = model.nextSibling;
    const cols = home.querySelectorAll('.ag-cs-home-chart-col');
    const stacks = cols.map(c => c.children.map(s => s.getAttribute('data-key')));
    assert.deepEqual(stacks, [['Claude Opus 4.6|', 'Gemini Neon|High'], ['Claude Opus 4.6|', 'Gemini Neon|High', 'Gemini Neon|Low']]);
    assert.equal(box.getAttribute('role'), 'group');
    assert.equal(box.hidden, true);
    assert.doesNotMatch(model.title, /sessions/i);
    assert.match(model.querySelector('.ag-cs-home-model-split').textContent, /33%/);
    fire(model, 'mouseover');
    assert.equal(home.querySelector('.ag-cs-home-chart-seg[data-ag-ramp]'), null);
    assert.match(cols[1].title, /Gemini Neon: 900 \/ 1k\nHigh 500 · Low 400/i);
    fire(model);
    assert.equal(box.hidden, false);
    assert.equal(model.getAttribute('aria-expanded'), 'true');
    assert.equal(home.querySelector('.ag-cs-home-chart-col'), cols[0]);
    for (const seg of home.querySelectorAll('.ag-cs-home-chart-seg')) {
      const selected = seg.getAttribute('data-model') === 'Gemini Neon';
      assert.equal(seg.hasAttribute('data-ag-ramp'), selected);
      assert.equal(seg.hasAttribute('data-ag-dim'), !selected);
    }
    const high = row('Gemini Neon|High');
    assert.equal(high.querySelector('.ag-cs-home-model-swatch').style.width, '60%');
    assert.equal(high.querySelector('.ag-cs-home-model-share').textContent, '33.3%');
    assert.match(high.title, /1 sessions/i);
  });
});

test('Home tiers chart clicks open a model, toggle a tier and clear on empty space', () => {
  withHomeTiers(({ home, row, seg, fire }) => {
    home.querySelector('[data-tab="models"]').click();
    const low = seg('Gemini Neon|Low'), model = row('Gemini Neon');
    fire(low);
    assert.equal(model.getAttribute('aria-expanded'), 'true');
    assert.equal(model.getAttribute('data-selected'), '1');
    fire(low);
    assert.equal(row('Gemini Neon|Low').getAttribute('aria-pressed'), 'true');
    assert.equal(seg('Gemini Neon|High').getAttribute('data-ag-dim'), '1');
    fire(low);
    assert.equal(model.getAttribute('data-selected'), '1');
    fire(home.querySelector('.ag-cs-home-chart'));
    assert.equal(model.getAttribute('aria-expanded'), 'false');
  });
});

test('Home tiers collapse in one parent click or two Escape steps with focus restored', () => {
  withHomeTiers(({ home, doc, row, fire }) => {
    home.querySelector('[data-tab="models"]').click();
    const model = row('Gemini Neon'), high = row('Gemini Neon|High');
    fire(model);
    fire(high);
    fire(model);
    assert.equal(model.nextSibling.hidden, true);
    fire(model, 'keydown', 'Enter');
    high.focus();
    fire(high, 'keydown', ' ');
    assert.equal(high.getAttribute('aria-pressed'), 'true');
    fire(high, 'keydown', 'Escape');
    assert.equal(high.getAttribute('aria-pressed'), 'false');
    assert.equal(model.getAttribute('aria-expanded'), 'true');
    fire(high, 'keydown', 'Escape');
    assert.equal(doc.activeElement, model);
    assert.equal(model.nextSibling.hidden, true);
    fire(model);
    home.querySelector('[data-range="7d"]').click();
    assert.equal(row('Gemini Neon').getAttribute('aria-expanded'), 'true');
  });
});

test('Home tiers automatically reveal and expand a seventh model clicked in the chart', () => {
  withHomeTiers(({ home, row, seg, fire }) => {
    home.querySelector('[data-tab="models"]').click();
    assert.equal(row('Orchestrator'), undefined);
    assert.equal(home.querySelectorAll('.ag-cs-home-model').filter(el => !el.classList.contains('ag-cs-home-model-sub')).length, 6);
    const carbon = seg('Orchestrator|Carbon');
    fire(carbon);
    assert.ok(seg('Orchestrator|Carbon') === carbon, 'revealing hidden models must not restart chart animations');
    assert.match(carbon.parentElement.title, /Carbon 8 · Neon 4/);
    assert.equal(row('Orchestrator').getAttribute('aria-expanded'), 'true');
    assert.equal(row('Orchestrator').nextSibling.hidden, false);
    assert.equal(row('Orchestrator|Carbon').querySelector('.ag-cs-home-model-name').textContent, 'Carbon');
    assert.equal(carbon.hasAttribute('data-cut'), false, 'tiny segments should not lose a pixel to a border');
    home.querySelector('.ag-cs-home-models-more').click();
    assert.equal(row('Orchestrator'), undefined);
    assert.equal(home.querySelector('.ag-cs-home-chart').hasAttribute('data-ag-hl'), false);
    assert.equal(row('GPT-OSS 120B').querySelector('.ag-cs-home-model-name').textContent, 'GPT-OSS 120B · Medium');
    assert.equal(row('GPT-OSS 120B').hasAttribute('aria-expanded'), false);
  }, 'en', { A: 80, B: 60, C: 40, 'GPT-OSS 120B (Medium)': 20, 'Orchestrator (Carbon)': 8, 'Orchestrator (Neon)': 4 });
});

test('Home tiers render all localized labels including unspecified in four languages', () => {
  for (const [lang, labels] of Object.entries({
    'zh-CN': '思考|最高|极高|高|中|低|极低|未标注', en: 'Thinking|Max|XHigh|High|Medium|Low|Minimal|Unspecified',
    ja: '思考|最大|極高|高|中|低|最小|未指定', de: 'Denken|Max|Sehr hoch|Hoch|Mittel|Niedrig|Minimal|Ohne Angabe',
  })) withHomeTiers(({ home, row, fire }) => {
    home.querySelector('[data-tab="models"]').click();
    const low = row('Gemini Neon|Low');
    fire(row('Gemini Neon'));
    fire(low);
    assert.ok(home.querySelectorAll('.ag-cs-home-chart-col').at(-1).title.includes('Gemini Neon · ' + labels.split('|')[5]));
    const names = row('Gemini Neon').nextSibling.querySelectorAll('.ag-cs-home-model-name').map(el => el.textContent);
    assert.deepEqual(names, labels.split('|'));
    if (lang === 'en' || lang === 'de') assert.doesNotMatch(names.join(''), /\p{Script=Han}/u);
  }, lang, { 'Gemini Neon (Thinking)': 4, 'Gemini Neon (Max)': 4, 'Gemini Neon (XHigh)': 4,
    'Gemini Neon (Medium)': 4, 'Gemini Neon (Minimal)': 4, 'Gemini Neon': 4 });
});

test('Home tiers overview renders a merged winner and leading tier from stored session records', () => {
  withHomeTiers(({ home }) => {
    // Claude wins individually (800 > 600), Gemini wins after grouping (600 + 400).
    const cell = home.querySelector('[data-stat="model"]');
    assert.ok(cell && !cell.hasAttribute('data-skeleton'));
    assert.equal(cell.querySelector('.ag-cs-home-stat-value').textContent, 'Gemini Neon');
    assert.equal(cell.querySelector('.ag-cs-home-stat-sub').textContent, '高 60%');
  }, 'zh-CN');
});

test('Home Studio Models tab: hover preview, click-to-pin, chart segment click, Escape & gray-out dimming of other models', () => {
  const dom = createStudioDom();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLs = globalThis.localStorage;
  const prevRaf = globalThis.requestAnimationFrame;
  const stubUsageCore = {
    ...usageCore,
    HOME_MODEL_ROWS: 6,
    aggregateUsageRollup: () => ({
      sessions: 4, activeSessions: 4, archivedSessions: 0, hasArchived: false, subagentSessions: 0,
      calls: 12, tokens: 90000, mainTokens: 90000, subagentTokens: 0, totalInput: 60000, cacheReadTokens: 30000,
      cacheHitRate: 0.5, activeDays: 2, peakHour: '2 PM', model: 'Gemini 4 Neon',
      grid: { cells: [{ date: '2026-12-07', tokens: 40000, level: 3 }, { date: '2026-12-08', tokens: 50000, level: 4 }], peak: 50000 },
      funBook: null,
      models: [
        { id: 'Gemini 4 Neon', tokens: 60000, input: 30000, output: 10000, cacheRead: 20000, cacheWrite: 0, calls: 8, sessions: 3, cacheHitRate: 0.4 },
        { id: 'Claude Opus 4.6', tokens: 30000, input: 15000, output: 5000, cacheRead: 10000, cacheWrite: 0, calls: 4, sessions: 1, cacheHitRate: 0.4 },
      ],
      modelDays: [
        { date: '2026-12-07', models: { 'Gemini 4 Neon': 40000 } },
        { date: '2026-12-08', models: { 'Gemini 4 Neon': 20000, 'Claude Opus 4.6': 30000 } },
      ],
      workspaces: [],
    }),
  };
  const fire = (el, type, extra = {}) => {
    for (let cur = el; cur; cur = cur.parentElement) {
      cur.dispatchEvent?.({ type, target: el, ...extra });
      if (type === 'mouseleave') break;
    }
  };
  try {
    globalThis.localStorage = createMemoryStorage();
    globalThis.document = dom.doc;
    globalThis.window = { document: dom.doc };
    globalThis.requestAnimationFrame = () => 1;
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore: stubUsageCore,
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => 'en',
      uiText: () => ({}),
      getDisplayName: () => '',
      ensureHooks: () => null,
      canMountRealCanvas: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    try {
      ctl.renderHomePanel(true);
      dom.home.querySelector('[data-tab="models"]').click();
      const chart = dom.home.querySelector('.ag-cs-home-chart');
      const list = dom.home.querySelector('.ag-cs-home-models');
      const cols = dom.home.querySelectorAll('.ag-cs-home-chart-col');
      const segs = dom.home.querySelectorAll('.ag-cs-home-chart-seg');
      const rows = dom.home.querySelectorAll('.ag-cs-home-model');
      assert.equal(cols.length, 2);
      assert.equal(segs.length, 3);
      assert.equal(rows.length, 2);
      const claudeRow = rows.find((r) => r.getAttribute('data-model') === 'Claude Opus 4.6');
      const geminiRow = rows.find((r) => r.getAttribute('data-model') === 'Gemini 4 Neon');
      const claudeSeg = segs.find((s) => s.getAttribute('data-model') === 'Claude Opus 4.6');
      const geminiSegs = segs.filter((s) => s.getAttribute('data-model') === 'Gemini 4 Neon');
      const origCol1Title = cols[1].title;

      // 1) Hover preview highlights Claude Opus 4.6 and grays out Gemini 4 Neon + day without Claude
      fire(claudeRow, 'mouseover');
      assert.equal(chart.getAttribute('data-ag-hl'), '1');
      assert.equal(list.getAttribute('data-ag-hl'), '1');
      assert.equal(claudeSeg.getAttribute('data-hl'), '1');
      assert.equal(claudeSeg.hasAttribute('data-ag-dim'), false);
      assert.ok(geminiSegs.every((s) => s.getAttribute('data-ag-dim') === '1' && !s.hasAttribute('data-hl')));
      assert.equal(cols[0].getAttribute('data-ag-dim'), '1', 'Day with 0 tokens for highlighted model must dim');
      assert.equal(cols[1].hasAttribute('data-ag-dim'), false, 'Day with tokens for highlighted model must stay bright');
      assert.ok(cols[1].title.includes('Claude Opus 4.6'), 'Column tooltip must show highlighted model breakdown');
      assert.equal(geminiRow.getAttribute('data-ag-dim'), '1');
      assert.equal(claudeRow.getAttribute('data-hl'), '1');
      assert.equal(claudeRow.getAttribute('aria-pressed'), 'false', 'Hover preview must not set aria-pressed');

      // 2) Mouseleave clears unpinned hover preview and restores tooltips
      fire(list, 'mouseleave');
      assert.equal(chart.hasAttribute('data-ag-hl'), false);
      assert.equal(geminiSegs[0].hasAttribute('data-ag-dim'), false);
      assert.equal(cols[1].title, origCol1Title);

      // 3) Click pins model, survives mouseleave & hover over other row, toggles off on second click
      fire(claudeRow, 'click');
      assert.equal(claudeRow.getAttribute('data-selected'), '1');
      assert.equal(claudeRow.getAttribute('aria-pressed'), 'true');
      fire(list, 'mouseleave');
      fire(geminiRow, 'mouseover');
      assert.equal(claudeSeg.getAttribute('data-hl'), '1', 'Pinned selection must survive mouseleave and other-row hover');
      fire(claudeRow, 'click');
      assert.equal(chart.hasAttribute('data-ag-hl'), false, 'Clicking pinned row again must clear selection');
      assert.equal(claudeRow.getAttribute('aria-pressed'), 'false');

      // 4) Clicking chart segment directly pins its model; Escape clears it
      fire(claudeSeg, 'click');
      assert.equal(claudeRow.getAttribute('data-selected'), '1');
      assert.equal(claudeSeg.getAttribute('data-hl'), '1');
      fire(claudeRow, 'keydown', { key: 'Escape' });
      assert.equal(chart.hasAttribute('data-ag-hl'), false, 'Escape must clear pinned model selection');

      // 5) Keyboard Enter toggles pin; clicking empty chart area clears pin
      fire(geminiRow, 'keydown', { key: 'Enter' });
      assert.equal(geminiRow.getAttribute('data-selected'), '1');
      assert.ok(geminiSegs.every((s) => s.getAttribute('data-hl') === '1'));
      assert.equal(claudeSeg.getAttribute('data-ag-dim'), '1');
      fire(chart, 'click');
      assert.equal(chart.hasAttribute('data-ag-hl'), false, 'Clicking empty chart area must clear pinned model');
    } finally {
      ctl.dispose();
    }
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
  }
});

test('Upstream #443: fallbackQuotaFromUserStatus classifies resetTime >6h as weekly window and <=6h as 5h', async () => {
  const { fallbackQuotaFromUserStatus } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const now = Date.UTC(2026, 11, 16, 0, 0, 0);
  const res = fallbackQuotaFromUserStatus(
    {
      userStatus: {
        cascadeModelConfigData: {
          clientModelConfigs: [
            { label: 'Gemini 4 Neon', quotaInfo: { remainingFraction: 0.72, resetTime: new Date(now + 7 * 3600 * 1000).toISOString() } },
            { label: 'Claude 5 Sonnet', quotaInfo: { remainingFraction: 0.85, resetTime: new Date(now + 4 * 3600 * 1000).toISOString() } },
          ],
        },
      },
    },
    now
  );
  const gem = res.find((g) => g.id === 'gemini');
  const cla = res.find((g) => g.id === 'claude');
  assert.ok(gem && cla, 'must produce both Gemini and Claude quota groups');
  assert.equal(gem.windows.weekly.available, true, 'reset >6h must classify as weekly');
  assert.equal(gem.windows['5h'].available, false, 'reset >6h must not populate 5h');
  assert.equal(cla.windows['5h'].available, true, 'reset <=6h must classify as 5h');
  assert.equal(cla.windows.weekly.available, false, 'reset <=6h must not populate weekly');
});

test('Pulse drains native popover mutations, replaces rows once per change and unbinds off mode', async (t) => {
  const { doc, makeNode, body, docListeners } = createFusionDom();
  const trigger = makeNode('button', { attrs: {
    'data-testid': 'context-usage-indicator', 'aria-controls': 'native', 'aria-expanded': 'true',
  } });
  const pop = makeNode('div', { id: 'native' });
  body.appendChild(trigger);
  body.appendChild(pop);
  let onDom, onQuota, tps = 45, draws = 0, latestBreak = false;
  const frames = new Map();
  const win = {
    location: { href: '/c/' + CID_1 },
    addEventListener() {}, removeEventListener() {},
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame(fn) { frames.set(fn, fn); return fn; },
    cancelAnimationFrame(fn) { frames.delete(fn); },
    __agPrismDomBus: { subscribe(id, fn, opts) {
      if (id === 'quota-pace-view') {
        assert.equal(typeof opts.filter, 'function');
        onQuota = fn;
        return () => { onQuota = null; };
      }
      assert.equal(id, 'telemetry-bar');
      assert.equal(opts.priority, 'low');
      assert.equal(opts.throttleMs, 250);
      onDom = fn;
      return () => { onDom = null; };
    } },
    __agPrismMetricsBridge: { getMetrics: () => ({ speed: { latestTps: tps, cache: { latestBreak, latestHitRate: null, hitRate: 0.8 } } }) },
  };
  const runFrame = () => {
    assert.equal(frames.size, 1);
    const fn = frames.keys().next().value;
    frames.delete(fn);
    fn();
  };
  const ctl = telemetryBar.createTelemetryController({ win, doc });
  t.after(() => ctl.destroy());
  ctl.sync({ telemetryPopoverStyle: 'native', language: 'en' });
  await ctl.refresh();
  runFrame();
  const section = pop.querySelector('[data-ag-prism-native-telemetry]');
  const initial = section.querySelector('.ag-pt-row');
  assert.equal(telemetryBar.formatPct(null), '');
  assert.equal(telemetryBar.formatPct(0), '0%');
  assert.equal(section.querySelectorAll('.ag-pt-val')[1].textContent, '80%');
  const append = section.appendChild.bind(section);
  section.appendChild = (el) => {
    if (el.className === 'ag-pt-head') draws++;
    const result = append(el);
    onDom([{ target: section }]);
    return result;
  };
  onDom([{ target: initial }]);
  assert.equal(frames.size, 0);
  onDom([{ target: pop }]);
  runFrame();
  assert.equal(section.querySelector('.ag-pt-row'), initial);
  assert.equal(frames.size, 0);
  tps = 72;
  await ctl.refresh();
  runFrame();
  assert.match(section.textContent, /72\.0 tok/);
  assert.equal(draws, 1);
  assert.equal(frames.size, 0);
  await ctl.refresh();
  runFrame();
  assert.equal(draws, 1, 'identical metric reply leaves the section intact');
  latestBreak = true;
  await ctl.refresh();
  runFrame();
  assert.equal(draws, 2, 'warning changed without changing the rate');
  assert.equal(section.querySelectorAll('.ag-pt-row')[1].getAttribute('data-warn'), '1');
  ctl.sync({ language: 'ja' });
  assert.equal(draws, 3);
  assert.match(section.textContent, /キャッシュ率/);
  assert.equal(frames.size, 0);
  section.remove();
  onDom([{ target: pop, removedNodes: [section] }]);
  runFrame();
  assert.ok(pop.querySelector('.ag-pt-row'));
  trigger.click();
  ctl.sync({ telemetryModule: 'off' });
  assert.equal(onDom, null);
  assert.equal(onQuota, null);
  assert.equal(frames.size, 0);
  assert.equal(docListeners.get('visibilitychange').size, 0);
  ctl.sync({ telemetryModule: 'auto' });
  assert.equal(typeof onDom, 'function');
  assert.equal(typeof onQuota, 'function');
});

test('Pulse mounts once on the registered test-ID footer, including when both primary anchors match', () => {
  const { doc, body, makeNode } = createFusionDom();
  const footer = makeNode('div', { attrs: { 'data-testid': 'composer-footer' } });
  body.appendChild(footer);
  const ctl = telemetryBar.createTelemetryController({ win: {}, doc });
  try {
    ctl.__test.renderBar();
    assert.equal(footer.querySelectorAll('[data-ag-prism-pulse-bar]').length, 1);
    footer.classList.add('agy-composer-footer');
    ctl.__test.renderBar();
    assert.equal(footer.querySelectorAll('[data-ag-prism-pulse-bar]').length, 1);
  } finally { ctl.destroy(); }
  assert.equal(footer.querySelectorAll('[data-ag-prism-pulse-bar]').length, 0);
});

test('Pulse and Home Studio route late baseline replies externally and restore the current resolver on last detach', async () => {
  const { doc } = createFusionDom(), ids = [], forwarded = [];
  const a = id => forwarded.push(['A', id]), b = id => forwarded.push(['B', id]);
  const win = { setTimeout, clearTimeout, __agPrismMetricsResolve: a,
    __agPrismMetricsCall(raw) { ids.push(JSON.parse(raw).id); } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'src/frontend/home-studio-panel.js'), 'utf8'), win);
  const studio = win.__agPrismHomeStudioPanel.createHomeStudioPanelController({});
  let pulse = telemetryBar.createTelemetryController({ win, doc });
  try {
    const p = pulse.refresh(true), s = studio.refreshLiveTelemetrySnapshot(true);
    const dispatch = win.__agPrismMetricsResolve;
    dispatch(700000001, { groups: ['old Pulse'] });
    dispatch(800000001, { groups: ['old Studio'] });
    assert.deepEqual(forwarded, [['A', 700000001], ['A', 800000001]]);
    assert.equal(new Set(ids).size, 2);
    assert.ok(ids.every(id => id > 0 && id <= 0x7fffffff));
    dispatch(ids[1], { groups: ['studio'] });
    assert.deepEqual((await s).groups, ['studio']);
    studio.dispose();
    assert.equal(win.__agPrismMetricsResolve, dispatch);
    dispatch(ids[0], { groups: ['pulse'] });
    assert.deepEqual((await p).groups, ['pulse']);
    const late = pulse.refresh(true);
    pulse.destroy();
    await late;
    assert.equal(win.__agPrismMetricsResolve, a);
    assert.equal(win.__agPrismMetricsHub, undefined);
    win.__agPrismMetricsResolve = b;
    pulse = telemetryBar.createTelemetryController({ win, doc });
    const next = pulse.refresh(true);
    win.__agPrismMetricsResolve(ids[2], { groups: ['old'] });
    win.__agPrismMetricsResolve(ids[3], { groups: ['new'] });
    assert.deepEqual((await next).groups, ['new']);
    assert.deepEqual(forwarded.at(-1), ['B', ids[2]]);
  } finally { studio.dispose(); pulse.destroy(); }
  assert.equal(win.__agPrismMetricsResolve, b);
  assert.equal(win.__agPrismMetricsHub, undefined);
});

test('Pulse shares one metrics dispatcher and isolates replies across requests, accounts and reinjection', async () => {
  const { doc } = createFusionDom();
  const ids = [], prev = [];
  const win = {
    location: { href: '/c/' + CID_1 },
    __agPrismMetricsCall(raw) { ids.push(JSON.parse(raw).id); },
    __agPrismMetricsResolve(id) { prev.push(id); },
  };
  let ctl = telemetryBar.createTelemetryController({ win, doc });
  const request = () => ctl.refresh({ immediate: true });
  try {
    const first = request(), second = request(), dispatch = win.__agPrismMetricsResolve;
    dispatch(ids[1], { quotaContext: 'A', groups: ['A'], speed: { tps: 42 } });
    await second;
    dispatch(ids[0], { quotaContext: 'A', groups: ['old'] });
    await first;
    const same = request();
    dispatch(ids[2], { quotaContext: 'A', groups: [] });
    assert.deepEqual((await same).groups, ['A']);
    const changed = request();
    dispatch(ids[3], { quotaContext: 'B', groups: [] });
    assert.deepEqual((await changed).groups, []);
    dispatch(55, {});
    assert.deepEqual(prev, [55]);
    const late = request();
    const hub = win.__agPrismMetricsHub;
    hub.map.set(800000100, () => { hub.map.delete(800000100); prev.push('studio'); });
    ctl.destroy();
    await late;
    assert.deepEqual([...hub.map.keys()], [800000100]);
    ctl = telemetryBar.createTelemetryController({ win, doc });
    const fresh = request();
    assert.equal(win.__agPrismMetricsResolve, dispatch);
    assert.ok(ids[5] > ids[4] && ids[5] <= 0x7fffffff);
    dispatch(ids[4], { groups: ['late'] });
    dispatch(800000100, {});
    dispatch(ids[5], { groups: ['new'] });
    assert.deepEqual((await fresh).groups, ['new']);
    assert.equal(prev.at(-1), 'studio');
    const oldAccount = ctl.refresh({ immediate: true, conversationId: CID_1 });
    const newAccount = ctl.refresh({ immediate: true, conversationId: CID_2 });
    dispatch(ids[7], { quotaContext: 'C', groups: ['current'] });
    await newAccount;
    dispatch(ids[6], { quotaContext: 'B', groups: ['late'] });
    assert.deepEqual((await oldAccount).groups, ['current']);
  } finally { ctl.destroy(); }
});

test('Pulse remote summaries respect reset, forced refresh and 32-scope limits even when replies arrive late', async (t) => {
  const pending = [];
  const client = new AntigravityClient({ rendererRpc: () => new Promise(resolve => pending.push(resolve)) });
  t.after(() => client.dispose());
  const read = (scope, force = false) => client._callRendererProxy('GetAllCascadeTrajectories', { force }, scope);
  const late = read('ssh:one');
  client.resetTrajectories();
  const current = read('ssh:one');
  pending.shift()('old');
  await late;
  assert.equal(client._proxySumsCache.size, 0);
  assert.equal(client._proxySumsInFlight.size, 1);
  pending.shift()('current');
  assert.equal(await current, 'current');
  const calls = Array.from({ length: 40 }, (_, i) => read('ssh:' + i));
  assert.equal(client._proxySumsInFlight.size, 32);
  pending.splice(0).forEach(resolve => resolve('done'));
  await Promise.all(calls);
  assert.equal(client._proxySumsCache.size, 32);
  const last = read('ssh:39', true);
  client.dispose();
  pending.shift()('disposed');
  await last;
  assert.equal(client._proxySumsCache.size + client._proxySumsInFlight.size, 0);
});

test('2.42 Redux quota keeps exact scope, failure and source time through the store', async (t) => {
  const stamp = Date.now() - 120000;
  const quota = name => ({ groups: [{ displayName: name, buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.8 }] }] });
  const queries = {
    all: { fulfilledTimeStamp: stamp, data: { ...quota('Gemini'), readFailed: true } },
    'scope:flat': { fulfilledTimeStamp: stamp, data: { groups: [], buckets: [quotaBucket(0.37)] } },
    'scope:other': { fulfilledTimeStamp: stamp + 50, data: quota('Other') },
  };
  const root = { __reactFiber$1: { memoizedProps: { value: { getUserStatus() {}, getCascadeTrajectory() {} } } } };
  const storeRef = { getState: () => ({ modelQuotaApi: { queries } }) };
  const anchor = { __reactFiber$1: { memoizedProps: { store: storeRef } } };
  const sb = { document: { getElementById: () => root, querySelectorAll: () => [anchor] } };
  const read = async scope => normalizeRendererQuotaSummary((await vm.runInNewContext(
    buildRendererRpcExpression('RetrieveUserQuotaSummary', { scope, forceRefresh: true }), sb)).data);
  assert.equal((await read('other')).response.groups[0].displayName, 'Other');
  assert.equal((await read('scope:other')).quotaScope, 'other');
  const flat = await read('flat');
  assert.equal(flat.response.buckets[0].remainingFraction, 0.37);
  assert.equal(flat.quotaSource, 'redux-cache');
  assert.equal(flat.quotaScope, 'flat');
  assert.equal(flat.sourceUpdatedAt, stamp);
  assert.equal(flat.quotaReadFailed, false);
  assert.equal(flat.refreshCapable, false);
  const guard = new QuotaForceRefreshGuard();
  guard.recordSuccess(flat);
  assert.equal(guard.prepare({ forceRefresh: true }).action, 'forward');
  assert.equal((await read('missing')).response.groups.length, 0);
  const cached = await read();
  assert.equal(cached.quotaScope, 'all');
  assert.equal(cached.sourceUpdatedAt, stamp);
  assert.equal(cached.quotaReadFailed, true);
  assert.equal(cached.refreshCapable, false);
  let forced = false;
  const client = {
    discover: async () => ({ pid: 123 }),
    async call(method, input) {
      if (method === 'GetUserStatus') return { userStatus: { email: 'tester@example.org' } };
      if (method === 'RetrieveUserQuotaSummary') return { ...cached, fetchedAt: Date.now() };
      forced = input.force;
      return { trajectorySummaries: {} };
    },
  };
  const store = new MetricsStore(client, { background: null, quotaScopeKey: 'ssh:xyz' });
  t.after(() => store.dispose());
  const snap = await store.snapshot({ force: true });
  assert.equal(snap.quotaUpdatedAt, new Date(stamp).toISOString());
  assert.equal(snap.quotaSource, 'redux-cache');
  assert.equal(snap.quotaDegraded, true);
  assert.equal(snap.stale, true);
  assert.equal(forced, true);
});

test('2.42 sidebar cannot cache an agent lookup miss across conversation mount and running cards signal activity', async () => {
  const { doc, body, makeNode } = createFusionDom();
  const sb = { document: doc };
  const idle = async () => (await vm.runInNewContext(buildRendererRpcExpression('CheckHostIdleState'), sb)).data;
  body.appendChild(makeNode('div', { attrs: { 'data-testid': 'conversation-row-sidebar', 'data-cascade-id': CID_1 } }));
  assert.equal((await idle()).idle, true);
  const view = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': CID_2 } });
  view.__reactFiber$1 = { memoizedProps: { value: { peek() {}, getAgentStates: () => [{ status: 'RUNNING' }] } } };
  body.appendChild(view);
  assert.equal((await idle()).runningCount, 1);
  const card = makeNode('div', { attrs: { 'data-testid': 'running-items-card' } });
  card.appendChild(makeNode('span', { attrs: { 'data-testid': 'status-loading-spinner' } }));
  body.appendChild(card);
  assert.equal((await idle()).domBusy, true);
});

test('cold-boot list-summaries retries renderer_context_replaced once and reports degraded failures honestly', async t => {
  const archivedId = '33333333-4444-4555-8666-777777777777';
  const nowSec = Math.floor(Date.now() / 1000);
  let calls = 0;
  let failMode = 'race-once';
  const entry = {
    pageId: 'cold-main',
    sidebarDocument: 1,
    quotaAccountHash: null,
    _usageScopeVerified: false,
    session: {
      closed: false,
      async evaluate(expr) {
        calls += 1;
        if (failMode === 'race-once' && calls === 1) {
          rendererCacheOwner(tel, entry, true);
          return { ok: true, data: { scopeHint: 'local', trajectorySummaries: { [CID_1]: { stepCount: 5, lastModifiedTime: { seconds: String(nowSec) } } } } };
        }
        if (failMode === 'offline') return { ok: false, error: 'offline' };
        return { ok: true, data: { scopeHint: 'local', trajectorySummaries: { [CID_1]: { stepCount: 5, lastModifiedTime: { seconds: String(nowSec) } } } } };
      },
    },
  };
  const tmpCache = path.join(os.tmpdir(), `prism-cold-list-${process.pid}-${Date.now()}.json`);
  const tel = new TelemetrySubsystem({ rootDir: ROOT, usageCachePath: tmpCache, getSessions: () => [entry] });
  t.after(async () => { await tel.disposeAll(); try { fs.unlinkSync(tmpCache); } catch {} });
  tel._discoverLocalAppConversations = async () => ({ conversations: [] });
  tel.putUsageDiskCache(archivedId, 12, nowSec - 3600, {
    cascadeId: archivedId, stepCount: 12, lastModifiedSec: nowSec - 3600, calls: 3,
    days: { '2026-12-19': { total: 42000, calls: 3 } },
  }, 'local');

  const recovered = await tel.fetchUsageRollupBatch([], { entry, action: 'list-summaries' });
  assert.equal(calls, 2, 'list-summaries must retry after cold-boot renderer_context_replaced');
  assert.equal(entry._usageScopeVerified, true);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.degraded, undefined);
  assert.ok(recovered.summaries.some((s) => s.id === CID_1));
  assert.ok(recovered.records.some((r) => r.id === archivedId && r.archived === true));

  failMode = 'offline';
  const entry2 = {
    pageId: 'offline-main', sidebarDocument: 1, quotaAccountHash: null, _usageScopeVerified: true,
    session: { closed: false, async evaluate() { return { ok: false, error: 'offline' }; } },
  };
  const tel2 = new TelemetrySubsystem({ rootDir: ROOT, usageCachePath: tmpCache, getSessions: () => [entry2] });
  t.after(() => tel2.disposeAll());
  tel2._discoverLocalAppConversations = async () => ({ conversations: [] });
  tel2.putUsageDiskCache(archivedId, 12, nowSec - 3600, {
    cascadeId: archivedId, stepCount: 12, lastModifiedSec: nowSec - 3600, calls: 3,
    days: { '2026-12-19': { total: 42000, calls: 3 } },
  }, 'local');
  const failed = await tel2.fetchUsageRollupBatch([], { entry: entry2, action: 'list-summaries' });
  assert.equal(failed.ok, false);
  assert.equal(failed.degraded, true);
  assert.deepEqual(failed.summaries, []);
  assert.ok(failed.records.some((r) => r.id === archivedId && r.archived !== true), 'degraded list-summaries must return cached record without archived: true');
  assert.equal(failed.records.some((r) => r.archived === true), false, 'degraded list-summaries must not label disk records archived');
});

test('home-studio-panel refuses to prune, drop cold cache, or flip archived flags on degraded listSummaries and recovers on next refresh', async () => {
  const archivedId = '44444444-5555-4666-8777-888888888888';
  const missingId = '55555555-6666-4777-8888-999999999999';
  const coldKey = `${homeStorage.COLD_PREFIX}0`;
  const nowSec = Math.floor(Date.now() / 1000);
  const activeRec = {
    cascadeId: CID_1, stepCount: 4, lastModifiedSec: nowSec, calls: 1,
    days: { '2026-12-20': { total: 5000, calls: 1 } },
  };
  const archRec = {
    cascadeId: archivedId, stepCount: 9, lastModifiedSec: nowSec - 7200, calls: 2, archived: true,
    days: { '2026-12-18': { total: 91000, calls: 2 } },
  };
  const missingRec = {
    cascadeId: missingId, stepCount: 3, lastModifiedSec: nowSec - 1800, calls: 1,
    days: { '2026-12-19': { total: 7000, calls: 1 } },
  };
  const coldBucket = {
    cascadeId: coldKey, lastModifiedSec: nowSec - 86400, subagent: true, workspace: '', calls: 4, _cold: 1, _sc: 2,
    days: { '2026-11-25': { total: 12000, calls: 4 } },
  };
  const ls = createMemoryStorage({ 'ag-prism:trajRollup.v1': JSON.stringify({ [CID_1]: activeRec, [archivedId]: archRec, [coldKey]: coldBucket }) });
  const prev = { ls: globalThis.localStorage, win: globalThis.window, doc: globalThis.document };
  let listCalls = 0;
  let recover = false;
  try {
    globalThis.localStorage = ls;
    globalThis.document = { title: 'obsidian-prism - Antigravity', body: null, head: null, querySelector: () => null, getElementById: () => null };
    globalThis.window = {
      document: globalThis.document,
      location: { href: 'http://127.0.0.1:12345/' },
      __agPrismUsageBridge: {
        isOnline: () => true,
        listSummaries: async () => {
          listCalls += 1;
          if (!recover) {
            return {
              ok: false, degraded: true, scopeKey: 'local',
              records: [
                { id: CID_1, mode: 'full', archived: true, record: { ...activeRec, archived: true } },
                { id: missingId, mode: 'full', archived: true, record: { ...missingRec, archived: true } },
              ],
              summaries: [],
            };
          }
          return {
            ok: true, scopeKey: 'local',
            records: [
              { id: archivedId, mode: 'full', archived: true, record: { ...archRec, days: { '2026-12-18': { total: 91000, calls: 2 } } } },
              { id: missingId, mode: 'full', archived: true, record: { ...missingRec, days: { '2026-12-19': { total: 7000, calls: 1 } } } },
            ],
            summaries: [{ id: CID_1, stepCount: 4, lastModifiedSec: nowSec }],
          };
        },
        fetchBatch: async () => ({ ok: true, scopeKey: 'local', records: [{ id: CID_1, mode: 'full', record: activeRec }] }),
      },
    };
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore, storageUsageCacheKey: 'ag-prism:trajRollup.v1',
      getHomeLayout: () => 'studio', getLang: () => 'en', uiText: () => ({}), getDisplayName: () => '',
      ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: { [CID_1]: { stepCount: 4, lastModifiedTime: { seconds: String(nowSec) } } } } }) }, svc: {} }),
      canMountRealCanvas: () => false, setAttrIfChanged: () => {}, runGuardedMut: (fn) => fn(),
    });
    await ctl.refreshUsageRollup(false);
    assert.equal(listCalls, 1);
    ctl.flushUsageCacheNow();
    const afterDeg = JSON.parse(ls.getItem('ag-prism:trajRollup.v1'));
    assert.ok(afterDeg[coldKey], 'degraded listSummaries must not clear cold cache buckets');
    assert.equal(!!afterDeg[CID_1]?.archived, false, 'degraded listSummaries must not mark active record archived');
    assert.equal(afterDeg[missingId], undefined, 'degraded listSummaries must defer missing records while cold buckets remain');

    recover = true;
    await ctl.refreshUsageRollup(false);
    assert.equal(listCalls, 2, 'degraded listSummaries must not stamp lastUsageFetchAt cooldown');
    ctl.flushUsageCacheNow();
    const saved = JSON.parse(ls.getItem('ag-prism:trajRollup.v1'));
    const agg = usageCore.aggregateUsageRollup(Object.values(saved), 'all', 0.07, 'en', new Date(), { includeArchived: true });
    assert.equal(agg.tokens, 103000);
    assert.equal(agg.archivedSessions, 2);
    assert.equal(!!saved[CID_1]?.archived, false);
    ctl.dispose();
  } finally {
    if (prev.ls === undefined) delete globalThis.localStorage; else globalThis.localStorage = prev.ls;
    if (prev.win === undefined) delete globalThis.window; else globalThis.window = prev.win;
    if (prev.doc === undefined) delete globalThis.document; else globalThis.document = prev.doc;
  }
});

test('home-studio-panel refuses to prune cache on empty {} or malformed [null] listSummaries response', async () => {
  const coldKey = `${homeStorage.COLD_PREFIX}0`;
  const nowSec = Math.floor(Date.now() / 1000);
  const existingRec = {
    cascadeId: CID_1, stepCount: 4, lastModifiedSec: nowSec, calls: 1,
    days: { '2026-12-20': { total: 5000, calls: 1 } },
  };
  const coldBucket = {
    cascadeId: coldKey, lastModifiedSec: nowSec - 86400, subagent: true, workspace: '', calls: 2, _cold: 1, _sc: 1,
    days: { '2026-11-25': { total: 9000, calls: 2 } },
  };
  const ls = createMemoryStorage({ 'ag-prism:trajRollup.v1': JSON.stringify({ [CID_1]: existingRec, [coldKey]: coldBucket }) });
  const prev = { ls: globalThis.localStorage, win: globalThis.window, doc: globalThis.document };
  const payloads = [{}, { ok: true, summaries: [null] }, { ok: true, summaries: [{ stepCount: 1 }] }, { ok: true, summaries: { bad: null } }];
  let listCalls = 0;
  try {
    globalThis.localStorage = ls;
    globalThis.document = { title: 'obsidian-prism - Antigravity', body: null, head: null, querySelector: () => null, getElementById: () => null };
    globalThis.window = {
      document: globalThis.document,
      location: { href: 'http://127.0.0.1:12345/' },
      __agPrismUsageBridge: {
        isOnline: () => true,
        listSummaries: async () => payloads[Math.min(listCalls++, payloads.length - 1)],
        fetchBatch: async () => ({ ok: true, scopeKey: 'local', records: [] }),
      },
    };
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore, storageUsageCacheKey: 'ag-prism:trajRollup.v1',
      getHomeLayout: () => 'studio', getLang: () => 'en', uiText: () => ({}), getDisplayName: () => '',
      ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: {} } }) }, svc: {} }),
      canMountRealCanvas: () => false, setAttrIfChanged: () => {}, runGuardedMut: (fn) => fn(),
    });
    for (let i = 0; i < payloads.length; i += 1) {
      await ctl.refreshUsageRollup(false);
      assert.equal(listCalls, i + 1, `malformed payload #${i} must not stamp lastUsageFetchAt cooldown`);
      ctl.flushUsageCacheNow();
      const after = JSON.parse(ls.getItem('ag-prism:trajRollup.v1'));
      assert.ok(after[coldKey], `malformed payload #${i} must not prune cold cache buckets`);
      assert.ok(after[CID_1], `malformed payload #${i} must not prune existing records`);
      assert.equal(!!after[CID_1]?.archived, false);
    }
    ctl.dispose();
  } finally {
    if (prev.ls === undefined) delete globalThis.localStorage; else globalThis.localStorage = prev.ls;
    if (prev.win === undefined) delete globalThis.window; else globalThis.window = prev.win;
    if (prev.doc === undefined) delete globalThis.document; else globalThis.document = prev.doc;
  }
});

test('usage cache caps retain >1200 records without eviction while staying inside localStorage budget', () => {
  assert.ok(USAGE_CACHE_MAX_PER_SCOPE >= 4000);
  assert.ok(USAGE_CACHE_MAX_TOTAL_RECORDS >= 8000);
  const recs = makeBloatedLegacyRecords(1500, { daysPerRecord: 1, modelsPerDay: 1, baseDate: new Date('2026-12-20T00:00:00Z') });
  const tiered = homeStorage.buildTieredLocalPayload(recs);
  assert.equal(tiered.evictedIds.length, 0);
  assert.equal(tiered.fullEntries.length, 1500);
  assert.ok(tiered.json.length <= homeStorage.LS_CHAR_BUDGET);
});

const cacheGuid = (n) => `aaaa1111-2222-4333-8444-${String(n).padStart(12, '0')}`;

test('Unreadable usage cache preserves disk and pending records across sync and async flushes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-cache-load-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const read = fs.readFileSync;
  let locked = true;
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (locked && typeof file === 'string' && path.dirname(file) === dir) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return read(file, ...args);
  });
  for (const flush of [flushUsageDiskCacheAsync, flushUsageDiskCache]) {
    const file = path.join(dir, flush.name + '.json'), tel = { _usageCacheFile: file };
    t.after(() => clearTimeout(tel._usageCacheTimer));
    const entry = { stepCount: 3, lastModifiedSec: 100, record: { days: { '2026-12-01': { total: 5 } } } };
    const original = JSON.stringify({ version: 2, scopes: { local: { [cacheGuid(1)]: entry, [cacheGuid(2)]: entry } } });
    fs.writeFileSync(file, original);
    locked = true;
    assert.equal(getUsageDiskCacheScope(tel).size, 0);
    putUsageDiskCache(tel, cacheGuid(2), 4, 200, { days: {} });
    putUsageDiskCache(tel, cacheGuid(3), 4, 200, entry.record);
    await flush(tel);
    assert.equal(read(file, 'utf8'), original);
    assert.equal(tel._usageCacheDirty, true);
    if (flush === flushUsageDiskCacheAsync) assert.ok(tel._usageCacheTimer);
    locked = false;
    await flush(tel);
    const saved = JSON.parse(read(file, 'utf8')).scopes.local;
    assert.deepEqual(Object.keys(saved).sort(), [1, 2, 3].map(cacheGuid));
    assert.equal(saved[cacheGuid(2)].record.days['2026-12-01'].total, 5);
    assert.equal(tel._usageCacheDirty, false);
  }
});

test('Malformed or unsupported usage cache stays untouched and read retries stop', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-cache-invalid-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'usage.json');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const raw of ['{', '{"version":3,"scopes":{}}', '{"version":2,"scopes":[]}']) {
    fs.writeFileSync(file, raw);
    const tel = { _usageCacheFile: file };
    putUsageDiskCache(tel, cacheGuid(4), 1, 50, { days: {} });
    await flushUsageDiskCacheAsync(tel);
    for (const delay of [3000, 6000, 12000]) {
      assert.ok(tel._usageCacheTimer);
      t.mock.timers.tick(delay);
    }
    assert.equal(tel._usageCacheTimer, null);
    assert.equal(tel._usageCacheDirty, true);
    flushUsageDiskCache(tel);
    assert.equal(fs.readFileSync(file, 'utf8'), raw);
  }
});
test('safe usage cache retries transient failures and does not spin on persistent failures', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-cache-retry-'));
  const file = path.join(tmp, 'cache.json');
  const tel = new TelemetrySubsystem({ rootDir: ROOT, usageCachePath: file });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { clearTimeout(tel._usageCacheTimer); fs.rmSync(tmp, { recursive: true, force: true }); });
  putUsageDiskCache(tel, cacheGuid(50), 1, 100, { days: { '2026-12-01': { total: 2 } } });
  const mkdir = fs.promises.mkdir;
  let attempts = 0;
  const fail = t.mock.method(fs.promises, 'mkdir', async (dir, ...args) => {
    if (dir === tmp) { attempts++; throw new Error('EIO'); }
    return mkdir(dir, ...args);
  });
  await flushUsageDiskCacheAsync(tel);
  assert.equal(tel._usageCacheDirty, true);
  assert.ok(tel._usageCacheTimer);
  for (const delay of [3000, 6000, 12000]) {
    t.mock.timers.tick(delay - 1);
    assert.equal(tel._usageCacheFlushPromise, null);
    t.mock.timers.tick(1);
    assert.ok(tel._usageCacheFlushPromise);
    await tel._usageCacheFlushPromise;
  }
  t.mock.timers.tick(60000);
  assert.equal(attempts, 4);
  assert.equal(tel._usageCacheTimer, null);
  assert.equal(tel._usageCacheDirty, true);
  fail.mock.restore();
  await flushUsageDiskCacheAsync(tel);
  assert.equal(tel._usageCacheDirty, false);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).scopes.local[cacheGuid(50)].stepCount, 1);
});

test('model routing recognizes renamed labels, suffixes and cross-family swaps', async () => {
  const { extractCoreModelKey, detectRouteMismatch } = await import('../vendor/pulse-dashboard/sidecars/panel/metrics.mjs');
  const { formatModelName, modelContextCapacity } = await import('../vendor/pulse-dashboard/sidecars/panel/context.mjs');
  const known242 = new Map([
    ['1535', 'gemini-4-neon-xhigh'],
    ['MODEL_PLACEHOLDER_M535', 'gemini-4-neon-xhigh'],
    ['1427', 'gemini-4-carbon-high'],
    ['MODEL_PLACEHOLDER_M427', 'gemini-4-carbon-high'],
    ['1559', 'gemini-helium-xhigh'],
    ['MODEL_PLACEHOLDER_M559', 'gemini-helium-xhigh'],
    ['1537', 'gemini-pro-orchestrator-neon'],
  ]);

  // Core key extraction is generation-agnostic and neutral to effort, -tiered, bare elements & single-letter suffixes
  assert.equal(extractCoreModelKey('Gemini Neon (XHigh)'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-tiered'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-s'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-b'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-n'), 'gemini:neon');
  assert.equal(extractCoreModelKey('gemini-4-neon-r'), 'gemini:neon');
  assert.equal(extractCoreModelKey('neon'), 'gemini:neon');
  assert.equal(extractCoreModelKey('carbon'), 'gemini:carbon');
  assert.equal(extractCoreModelKey('hydrogen'), 'gemini:hydrogen');
  assert.equal(extractCoreModelKey('helium'), 'gemini:helium');
  assert.equal(extractCoreModelKey('gemini-pro-orchestrator-helium'), 'gemini:orchestrator');
  assert.equal(formatModelName('gemini-pro-orchestrator-helium'), 'Orchestrator (Helium)');
  assert.equal(formatModelName('gemini-4-neon-xhigh'), 'Gemini Neon (XHigh)');
  assert.equal(formatModelName('gemini-4-carbon-high'), 'Gemini Carbon (High)');
  assert.equal(formatModelName('gemini-4-hydrogen-tiered'), 'Gemini Hydrogen');

  // 1M reference capacity preserved for -tiered and single-letter suffixes (-s/-b/-n/-r)
  for (const m of ['gemini-4-neon-s', 'gemini-4-neon-b', 'gemini-4-neon-n', 'gemini-4-neon-r', 'gemini-4-neon-tiered', 'gemini-4-neon-high-s', 'gemini-4-neon-s-high', 'gemini-helium-s', 'gemini-pro-orchestrator-helium']) {
    assert.equal(modelContextCapacity(m), 1048576, `${m} must retain 1M context capacity`);
  }

  // Zero false positives across live 2.42.0 samples, renamed UI labels, bare names, -tiered, Orchestrator, and single-letter suffixes
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon', modelEnum: 'MODEL_PLACEHOLDER_M535', knownModelEnums: known242 }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Renamed Marketing Label (XHigh)', routedModel: 'gemini-4-neon', modelEnum: 'MODEL_PLACEHOLDER_M535', requestedEnum: '1535', knownModelEnums: known242 }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Carbon (High)', routedModel: 'gemini-4-carbon' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'neon', routedModel: 'gemini-4-neon' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'carbon', routedModel: 'gemini-4-carbon' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Hydrogen (High)', routedModel: 'gemini-4-hydrogen-tiered' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Helium (XHigh)', routedModel: 'gemini-helium' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Neon)', routedModel: 'gemini-4-hydrogen' }), false);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Helium)', routedModel: 'gemini-helium-xhigh' }), false);
  for (const suf of ['s', 'b', 'n', 'r']) {
    assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: `gemini-4-neon-${suf}`, modelEnum: 'MODEL_PLACEHOLDER_M535', knownModelEnums: known242 }), false);
  }

  // Ironclad true mismatches MUST still flag true
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-3.8-flash' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-carbon' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'claude-opus-5-5' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-canary' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Neon)', routedModel: 'gemini-4-neon-canary' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Orchestrator (Neon)', routedModel: 'claude-sonnet-5-5' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-exp' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-preview' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'gemini-4-neon-internal' }), true);
  assert.equal(detectRouteMismatch({ selectedModel: 'Gemini Neon (XHigh)', routedModel: 'rev19-uic3-internal' }), true);
});

test('Gemini aliases and Helium are normalized in rollups, quota families and routed metrics', async () => {
  const { quotaModelFamily } = await import('../vendor/pulse-dashboard/sidecars/panel/usage-keys.mjs');
  const { normalizeApiProvider } = await import('../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs');
  const { formatModelName, modelContextCapacity } = await import('../vendor/pulse-dashboard/sidecars/panel/context.mjs');
  const labels = {
    MODEL_PLACEHOLDER_M427: 'Gemini Carbon (High)', MODEL_PLACEHOLDER_M535: 'Gemini Neon (XHigh)',
    'gemini-helium-default': 'Gemini Helium', 'gemini-helium-tiered': 'Gemini Helium',
  };
  for (const [raw, label] of Object.entries(labels)) {
    assert.equal(formatModelName(raw), label);
    assert.equal(modelContextCapacity(raw), 1048576);
    assert.equal(quotaModelFamily(raw), 'gemini');
    assert.equal(normalizeApiProvider(null, { responseModel: raw }), 'API_PROVIDER_GOOGLE_GEMINI');
  }
  assert.equal(quotaModelFamily('Helium'), 'gemini');
  assert.equal(modelGlyphMod.parseModelLabelInfo('Antigravity Helium').brand, 'gemini');
  const models = Object.fromEntries(Object.keys(labels).map(key => [key, { total: 10, calls: 1 }]));
  const record = { cascadeId: CID_1, days: { '2026-12-01': { total: 40, calls: 4, models } } };
  const agg = usageCore.aggregateUsageRollup([record], 'all', 0, 'en', new Date('2026-12-02'));
  assert.equal(agg.models.length, 3);
  assert.equal(agg.models.find(m => m.id === 'Gemini Helium').tokens, 20);
  const chatModel = { modelDisplayName: 'Gemini Neon (XHigh)', responseModel: 'gemini-helium', usage: { inputTokens: 1, outputTokens: 9 } };
  const speed = trajectoryMetrics({ trajectory: { generatorMetadata: [{ chatModel }] } });
  assert.equal(speed.routeMismatch, true);
  assert.equal(speed.model, 'Gemini Helium');
});

test('manual quota refresh reaches the renderer, respects cooldown and bypasses delta replies', async t => {
  const { buildMetricsBindingReply } = await import('../src/daemon/metrics-delta.mjs');
  const { isValidQuotaSuccess } = await import('../src/daemon/quota-guard.mjs');
  const groups = [{ buckets: [quotaBucket(0.42)] }];
  assert.equal(isValidQuotaSuccess({ userStatus: {}, quotaSummary: { groups } }), true);
  assert.equal(isValidQuotaSuccess({ userStatus: {}, quotaSummary: { groups: [] } }), false);
  const calls = [];
  const collect = await remoteRenderer(t, {
    getUserStatus(opts) { calls.push(opts.forceRefresh === true); return { userStatus: { email: 'test@example.org' } }; },
    getCascadeTrajectory() {},
    retrieveUserQuotaSummary() { return { groups }; },
  }, {});
  const manual = { manualQuotaForceRefresh: true, selectLatest: false };
  await collect({ selectLatest: false });
  const snap = await collect(manual);
  assert.equal(snap.groups[0].windows['5h'].remaining, 0.42);
  const second = await collect(manual);
  assert.ok(second.quotaCooldownMs > 0);
  await collect({ quotaRefresh: true, selectLatest: false });
  assert.deepEqual(calls, [false, true, false, false]);
  const { sig } = buildMetricsBindingReply(snap, { lastSig: '' });
  const same = { lastSig: sig, quotaContext: snap.quotaContext };
  assert.equal(buildMetricsBindingReply(snap, same).unchanged, true);
  assert.equal(buildMetricsBindingReply(snap, { ...same, ...manual }).unchanged, undefined);
});

test('status quota groups render without a second request, and local API keys stay passive', async t => {
  const calls = [];
  const collect = await remoteRenderer(t, {
    getUserStatus(opts) {
      calls.push(opts.forceRefresh === true);
      return {
        userStatus: { email: 'local@example.org', isUsingLocalGeminiApiKey: true },
        quotaSummary: { groups: [{ displayName: 'Gemini', buckets: [quotaBucket(0.5)] }] },
      };
    },
    getCascadeTrajectory() {},
    retrieveUserQuotaSummary() { calls.push('unexpected'); },
  }, {});
  for (const manualQuotaForceRefresh of [false, true]) {
    const snap = await collect({ manualQuotaForceRefresh, quotaRefresh: true, selectLatest: false });
    assert.equal(snap.groups[0].windows['5h'].remaining, 0.5);
  }
  assert.deepEqual(calls, [false, false]);
});

test('unusable embedded quota buckets fall through to the quota RPC', async t => {
  const calls = [];
  let buckets;
  const store = new MetricsStore({
    async call(method) {
      calls.push(method);
      if (method === 'GetUserStatus') return { userStatus: {}, quotaSummary: { groups: [{ buckets }] } };
      return { groups: [{ buckets: [quotaBucket(0.42)] }] };
    },
  }, { background: null, history: {} });
  t.after(() => store.dispose());
  for (buckets of [[], [{ ...quotaBucket(0.8), disabled: true }], [{ bucketId: 'unknown', remainingFraction: 0.7 }]]) {
    await store.refreshQuota(true);
    assert.deepEqual(calls.splice(0), ['GetUserStatus', 'RetrieveUserQuotaSummary']);
    assert.equal(store.quota[0].windows['5h'].remaining, 0.42);
    assert.equal(store.quotaDegraded, false);
  }
});

test('cold manual quota refresh learns key mode passively on startup and after a scope reset', async t => {
  const calls = [];
  let local = true;
  const store = new MetricsStore({
    async call(method, body) {
      calls.push([method, body]);
      if (method === 'GetUserStatus') return { userStatus: { isUsingLocalGeminiApiKey: local } };
      return { groups: [{ buckets: [quotaBucket(0.6)] }] };
    },
  }, { background: null, history: {} });
  t.after(() => store.dispose());
  await store.refreshQuota(true, true);
  assert.deepEqual(calls.splice(0), [['GetUserStatus', {}], ['RetrieveUserQuotaSummary', {}]]);
  assert.equal(store.localApiKey, true);
  store.resetScope();
  assert.equal(store.localApiKey, null);
  local = false;
  await store.refreshQuota(true, true);
  assert.deepEqual(calls[0], ['GetUserStatus', {}]);
  assert.equal(store.localApiKey, false);
  calls.length = 0;
  await store.refreshQuota(true, true);
  assert.deepEqual(calls[0], ['GetUserStatus', { forceRefresh: true }]);
});

test('context capacity uses full response models and resolved account enums behind host limits', () => {
  const knownModelEnums = new Map([['1559', 'gemini-helium-xhigh']]);
  for (const model of [{ responseModelFull: 'gemini-helium-xhigh' }, { model: 1559 }]) {
    for (const maxContextTokens of [undefined, 123456]) {
      const contextWindowMetadata = { estimatedTokensUsed: 100, maxContextTokens };
      const chatModel = { ...model, chatStartMetadata: { contextWindowMetadata } };
      const snap = trajectoryMetrics({ trajectory: { generatorMetadata: [{ chatModel }] } }, { knownModelEnums });
      assert.equal(snap.model, 'Gemini Helium (XHigh)');
      assert.equal(snap.context.maxTokens, maxContextTokens ?? 1048576);
    }
  }
});

test('persistent read failure bounds pending usage by scope and priority across idle release and recovery', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-cache-pending-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'usage.json'), malformed = '{"version":2,';
  fs.writeFileSync(file, malformed);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tel = new TelemetrySubsystem({ usageCachePath: file });
  let disposed = false;
  tel._lazyStore = { dispose() { disposed = true; } };
  const add = (scope, n, time, subagent = false) =>
    putUsageDiskCache(tel, cacheGuid(n), 1, time, { days: {}, subagent }, scope);
  const total = () => [...tel._usageDiskCache.values()].reduce((sum, bucket) => sum + bucket.size, 0);
  for (const scope of ['local', 'ssh:a']) {
    for (let n = 1; n <= 4001; n++) add(scope, n, n);
    add(scope, 4002, 99999, true);
    const bucket = getUsageDiskCacheScope(tel, scope);
    assert.equal(bucket.size, 4000);
    assert.ok(bucket.has(cacheGuid(2)) && bucket.has(cacheGuid(4001)));
    assert.ok(!bucket.has(cacheGuid(1)) && !bucket.has(cacheGuid(4002)));
  }
  add('ssh:b', 5000, 100000, true);
  add('ssh:b', 5001, 100001);
  assert.equal(total(), 8000);
  assert.deepEqual([...getUsageDiskCacheScope(tel, 'ssh:b').keys()], [cacheGuid(5001)]);
  await flushUsageDiskCacheAsync(tel);
  for (const delay of [3000, 6000, 12000]) t.mock.timers.tick(delay);
  assert.equal(tel._usageCacheTimer, null);
  assert.equal(tel.releaseIdle(), true);
  assert.ok(disposed);
  assert.equal(fs.readFileSync(file, 'utf8'), malformed);
  assert.equal(total(), 8000);
  const entry = { stepCount: 2, lastModifiedSec: 200000, record: { days: { '2026-12-01': { total: 5 } } } };
  const recovered = { [cacheGuid(6000)]: entry, [cacheGuid(6001)]: entry, [cacheGuid(6002)]: entry };
  fs.writeFileSync(file, JSON.stringify({ version: 2, scopes: { local: recovered } }));
  flushUsageDiskCache(tel);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).scopes;
  assert.ok(Object.keys(recovered).every(id => saved.local[id]));
  assert.ok(saved['ssh:b'][cacheGuid(5001)]);
  assert.equal(getUsageDiskCacheScope(tel, 'local').size, 4000);
  assert.equal(total(), 8000);
  assert.equal(tel._usageCacheDirty, false);
});

test('Home and Classic return to standby after explicit or clock expiry', () => {
  const { doc, makeNode } = createFusionDom();
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  const home = require('../src/frontend/home-studio-quotas.js');
  const mk = (tag, className, text, attrs) => makeNode(tag, typeof text === 'object' ? { className, attrs: text } : { className, text, attrs });
  const ap = (p, ...nodes) => { nodes.filter(Boolean).forEach(n => p.appendChild(n)); return p; };
  for (const expired of [false, true]) {
    const resetAtMs = Date.now() + (expired ? 60000 : -60000);
    const group = { id: '3p', windows: { weekly: { remaining: 0, expired, resetAt: new Date(resetAtMs).toISOString() } } };
    const bucket = group.windows.weekly;
    const current = usageCore.uniformPace(bucket, 'weekly');
    assert.deepEqual(current, view.uniformPace(bucket, 'weekly'));
    assert.equal(current.expectedRemaining, null);
    assert.equal(current.officialRemaining, 1);
    const [grid] = home.render({ mk, ap, lang: 'en', u: usageCore, groups: [group] });
    const refs = { qrows: makeNode('div'), qpace: makeNode('span') };
    view.renderQuotaRows(refs, group, 'en', doc);
    for (const text of [grid.textContent, refs.qpace.textContent + refs.qrows.textContent]) {
      assert.match(text, /Standby/);
      assert.match(text, /100%/);
      assert.doesNotMatch(text, /Used up|\b0%/);
    }
  }
});

test('M8 Home light warning colors override the more specific Ch1 declarations', () => {
  const { CSS } = require('../src/frontend/home-studio-quotas.js');
  for (const [level, color] of [['tight', '#92400E'], ['low', '#B91C1C']]) {
    const rule = CSS.split('}').find(s => s.includes('[data-ag-cs-theme="light"]') && s.includes('.ag-cs-quota-pace[data-pace="' + level + '"]'));
    assert.ok(rule?.replace(/\s/g, '').includes('color:' + color + '!important'));
  }
});

test('Native single-bucket weekly quota puts one badge in the header and the track on the grid', () => {
  const { doc, body, makeNode } = createFusionDom();
  const view = require('../vendor/pulse-dashboard/quota-pace-view.js');
  const panel = body.appendChild(makeNode('div', { attrs: { 'data-testid': 'model-quota-panel' } }));
  panel.appendChild(makeNode('div'));
  const row = panel.appendChild(makeNode('div')).appendChild(makeNode('div'));
  const header = row.appendChild(makeNode('span'));
  header.appendChild(makeNode('span', { text: 'Argon weekly' }));
  const value = row.appendChild(makeNode('span'));
  value.appendChild(makeNode('div', { className: 'rounded-full' }));
  value.appendChild(makeNode('span', { text: '97%' }));
  row.appendChild(makeNode('div', { className: 'col-span-2', text: 'Resets in 3h' }));
  for (let i = 0; i < 2; i++) view.syncNativeQuotaAlerts(body, 'en', doc);
  const line = row.querySelector('[data-qp="line"]');
  assert.ok(line?.parentNode === row);
  assert.match(line.getAttribute('aria-label'), /^Wk 97%/);
  assert.equal(line.hasAttribute('title'), false);
  assert.equal(header.querySelectorAll('[data-ag-prism-quota-badge]').length, 1);
  assert.equal(value.querySelector('.qp-track'), null);
  view.clearNativeQuotaAlerts(doc);
  assert.equal(row.getAttribute('data-ag-prism-qrow'), null);
  assert.ok(value.querySelector('.rounded-full'));
});

test('Quota bars share fixed dark and light severity colors across all three surfaces', () => {
  for (const file of ['vendor/pulse-dashboard/quota-pace-view.js', 'vendor/pulse-dashboard/classic-card-style.js', 'src/frontend/home-studio-quotas.js']) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const color of ['#66B992', '#338A60', '#EDA93F', '#B36A10', '#E5605B', '#AE2527']) assert.ok(source.includes(color), file + color);
    const bars = source.split('\n').filter(line => /\.(qs|ag-cs-qbar-solid)\{/.test(line));
    assert.ok(bars.length >= 3);
    for (const rule of bars) assert.doesNotMatch(rule, /--ag-cs-accent|--ac\b|linear-gradient/);
  }
});

test('Permission labels allow vertical ink overflow even without a recognized preset', () => {
  const { PERM_ICONS_CSS } = require('../src/runtime/permission-icons.js');
  assert.ok(PERM_ICONS_CSS.includes('[data-testid="permissions-selector-trigger"]>span{overflow:clip visible!important}'));
});

test('Classic Host card retains the vial palette and synchronizes the legend, metrics and quota tabs', t => {
  const { doc, html, makeNode } = createFusionDom();
  html.setAttribute('data-ag-cs-palette', 'host');
  const win = { innerHeight: 600, __agVialCore: { mountPhysicalWaterVial: (_, opts) => opts } };
  const card = require('../vendor/pulse-dashboard/telemetry-popover-fusion.js').createClassicCard({ doc, win });
  t.after(() => card.destroy());
  const anchor = makeNode('div');
  anchor.getBoundingClientRect = () => ({ top: 120, right: 640, width: 80, height: 20 });
  const weekly = { remaining: .8, resetAt: Date.now() + 86400e3 };
  const groups = [{ id: 'claude', windows: { '5h': { remaining: .7 }, weekly } },
    { id: 'gemini', windows: { weekly: { remaining: 1 } } }];
  const payload = { lang: 'zh-CN', snap: { speed: { model: 'Claude', context: { usedTokens: 368000, maxTokens: 512000 } }, groups } };
  card.open(anchor, payload);
  const portal = card.getPortal(), sr = portal.shadowRoot, state = card.getVial().getState;
  assert.equal(portal.getAttribute('data-pv-pal'), 'host');
  assert.equal(state().palette, 'obsidian');
  assert.equal(portal.style.bottom, '208px');
  assert.equal(sr.querySelector('.pv-qtitle').textContent, '模型配额');
  assert.equal(sr.querySelectorAll('.qrow').length, 2);
  assert.equal(sr.querySelector('.pv-hd').textContent, 'CTX512K');
  assert.equal(sr.querySelector('.tok').textContent, '368K / 512K');
  assert.equal(sr.querySelector('.sub').textContent, '28% 剩余');
  assert.equal(sr.querySelector('.mtxt').textContent, 'Claude');
  const row = sr.querySelector('[data-window="weekly"]');
  assert.match(row.querySelector('.qeta').textContent, /^↻ /);
  assert.equal(row.querySelector('.qval').textContent, '80%');
  assert.equal(row.querySelector('.qs').style.width, '80%');
  assert.equal(row.getAttribute('aria-label'), '周 80% · 匀速应余 14%');
  const legend = sr.querySelectorAll('.pv-lg'), seg = sr.querySelectorAll('.pv-seg')[1];
  assert.deepEqual(legend.map(el => el.textContent), ['系统', '对话', '工具']);
  for (const target of [seg, legend[1]]) {
    target.dispatchEvent({ type: 'pointerenter' });
    assert.equal(state().hoveredSlice, 1);
    assert.equal(seg.getAttribute('data-hover'), '1');
    assert.equal(legend[1].getAttribute('data-hover'), '1');
    assert.match(sr.querySelector('.pv-tr').textContent, /^~.* · .*%$/);
    target.dispatchEvent({ type: 'pointerleave' });
    assert.equal(sr.querySelector('.pv-tr').textContent, '');
  }
  seg.dispatchEvent({ type: 'pointerenter' });
  card.close(true);
  card.open(anchor, payload);
  assert.equal(seg.getAttribute('data-hover'), '0');
  groups.pop();
  card.update(payload);
  assert.equal(sr.querySelector('.pv-qtitle').textContent, 'Claude / GPT');
});

test('User-status fallback keeps only matching unexpired weekly quota and respects fresh weekly data', async t => {
  const configs = [{ label: 'Claude', quotaInfo: { remainingFraction: .61, window: '5h' } }];
  const store = new MetricsStore({ call: async method => method === 'GetUserStatus'
    ? { userStatus: { cascadeModelConfigData: { clientModelConfigs: configs } } } : { groups: [] } }, { background: null });
  t.after(() => store.dispose());
  const weekly = { available: true, remaining: .8, resetAt: new Date(Date.now() + 86400e3).toISOString() };
  const cached = (id, w) => ({ id, windows: { weekly: w } });
  store.quota = [cached('gemini', { ...weekly, remaining: .2 }), cached('3p', weekly)];
  await store.refreshQuota(true);
  assert.equal(store.quotaDegraded, true);
  assert.equal(store.quota[0].windows['5h'].remaining, .61);
  assert.deepEqual(store.quota[0].windows.weekly, weekly);
  for (const patch of [{ expired: true }, { resetAt: new Date(Date.now() - 1000).toISOString() }, { disabled: true }]) {
    store.quota = [cached('3p', { ...weekly, ...patch })];
    await store.refreshQuota(true);
    assert.equal(store.quota[0].windows.weekly.available, false);
  }
  store.quota = [cached('3p', weekly), cached('claude', { ...weekly, remaining: .53 })];
  await store.refreshQuota(true);
  assert.equal(store.quota[0].windows.weekly.remaining, .53);
  store.quota = [cached('3p', weekly)];
  configs.push({ label: 'Claude', quotaInfo: { remainingFraction: .45, window: 'weekly' } });
  await store.refreshQuota(true);
  assert.equal(store.quota[0].windows.weekly.remaining, .45);
});

test('Opening Classic requests fresh quota on degraded or incomplete snapshots', async t => {
  const { doc, body, makeNode } = createFusionDom(), calls = [];
  const footer = body.appendChild(makeNode('div', { className: 'agy-composer-footer' }));
  const windows = { '5h': { remaining: .6 }, weekly: { remaining: .7 } };
  const snap = { groups: [{ id: 'claude', windows }], quotaDegraded: true };
  const win = { __agPrismMetricsBridge: { getMetrics(input) { calls.push(input); return snap; } } };
  const ctl = telemetryBar.createTelemetryController({ doc, win });
  t.after(() => ctl.destroy());
  await ctl.refresh(true);
  const button = footer.querySelector('#ag-prism-pulse-bar').shadowRoot.querySelector('button.bar');
  for (const expected of [true, false, true]) {
    const before = calls.length;
    button.click();
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).force, true);
    assert.equal(calls.at(-1).quotaRefresh, expected);
    assert.equal(calls.at(-1).includeQuota, true);
    assert.ok(!calls.at(-1).manualQuotaForceRefresh);
    button.click();
    if (snap.quotaDegraded) snap.quotaDegraded = false;
    else windows.weekly = { available: false };
  }
});
