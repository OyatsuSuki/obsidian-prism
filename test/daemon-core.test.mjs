// Consolidated Daemon Core Suite: FSM, Microkernel, Anti-Microstutter, RPC Perf & LS Memory/Storage Guard
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync, spawn as spawnChild } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import * as daemonFacade from '../sidecars/daemon/main.mjs';
import {
  PrismDaemon,
  isTrustedHostContext,
  ENTRY_FSM_STATES,
  CHANNEL_FSM_STATES,
  AWAITING_DOM_MAX_ATTEMPTS,
  CHANNEL_CIRCUIT_FAIL_THRESHOLD,
  ConfigFingerprintTracker,
  computeConfigFingerprint,
  extractSignificantTargetUrl,
  evaluateTargetInfoChange,
  hasRealUsageRecord,
} from '../sidecars/daemon/main.mjs';
import {
  SessionRegistry,
  ChannelOrchestrator,
  TelemetrySubsystem,
  UpdateStorageSubsystem,
  RpcDispatcher,
  DaemonLoop,
  readCliPollIntervalMs,
  isSameSpaDocumentRoute,
  writeFileAtomicAsync,
  formatJsonArgForEval,
  evalRendererRpcOnEntry,
} from '../src/daemon/index.mjs';
import {
  ensureEntryFsm,
  onEntryDomReadySignal,
  shouldHoldAwaitingDomReinject,
  resetEntryForNewDocument,
  getChannelState,
  recordChannelSuccess,
  recordChannelFailure,
  isChannelInCooldown,
  resetAllChannelCircuits,
  CHANNEL_ERROR_MAX_CHARS,
} from '../src/daemon/session-fsm.mjs';
import { DaemonLogger, DAEMON_LOG_MAX_BYTES } from '../src/daemon/logger.mjs';
import { healSingleChannelOnEntry } from '../src/daemon/channel-sync-engine.mjs';
import { RelaunchGuard } from '../src/daemon/relaunch-guard.mjs';
import { inspectGitRepoState, executeGitPullHotReload } from '../src/daemon/repo-update-coordinator.mjs';
import {
  handleBrowserTargetEvent,
  isSameDocumentIgnoringHashAndTab,
  isSameSpaConversationRoute,
} from '../src/daemon/browser-discovery.mjs';
import { verifyAndHealEntryUnlocked } from '../src/daemon/session-heal.mjs';
import {
  readSafeInlineDiff,
  getInlineDiffStats,
  clearInlineDiffCaches,
} from '../src/daemon/inline-diff-service.mjs';
import { putUsageDiskCache } from '../src/daemon/telemetry-cache.mjs';
import { computeMetricsSnapshotSig, buildMetricsBindingReply } from '../src/daemon/metrics-delta.mjs';
import * as arch from '../sidecars/daemon/conversation-archive.mjs';
import {
  ALLOWED_GOMEMLIMIT_PRESETS,
  isValidGoMemLimitValue,
  parseWindowsRegQueryValue,
  getGoMemLimitStatus,
  setGoMemLimit,
  clearGoMemLimit,
} from '../sidecars/daemon/gomemlimit-service.mjs';
import {
  STORAGE_GUARD_ROOT_ID,
  STORAGE_GUARD_STYLE_ID,
  buildStorageGuardBannerExpression,
  buildStorageGuardDismissExpression,
} from '../sidecars/daemon/storage-guard-ui.mjs';
import {
  buildRendererRpcExpression,
  buildRendererRpcCallExpression,
  normalizeRendererTrajectory,
  normalizeRendererSummaries,
  RENDERER_RPC_DISPATCHER_VERSION,
} from '../vendor/pulse-dashboard/sidecars/panel/renderer-rpc-adapter.mjs';
import { AntigravityClient } from '../vendor/pulse-dashboard/sidecars/panel/client.mjs';
import { DelegatedUsage } from '../vendor/pulse-dashboard/sidecars/panel/delegated-usage.mjs';
import { MetricsStore } from '../vendor/pulse-dashboard/sidecars/panel/store.mjs';
import { discoverLocalConversations } from '../vendor/pulse-dashboard/sidecars/panel/local-conversations.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const telemetryBarMod = require(path.join(ROOT, 'vendor', 'pulse-dashboard', 'telemetry-bar.js'));
const usageCore = require(path.join(ROOT, 'src', 'frontend', 'usage-core.js'));
const homeStudioPanel = require(path.join(ROOT, 'src', 'frontend', 'home-studio-panel.js'));
const settingsPanel = require(path.join(ROOT, 'src', 'frontend', 'settings-panel.js'));
const i18nCore = require(path.join(ROOT, 'src', 'frontend', 'i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'src', 'frontend', 'i18n-locales.js'));

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
const CID_1 = '11111111-1111-4111-8111-111111111111';
const CID_2 = '22222222-2222-4222-8222-222222222222';

function makeTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function makeGuid(n) {
  return `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function runGit(repoDir, args) {
  return execFileSync('git', ['-C', repoDir, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Prism Test',
      GIT_AUTHOR_EMAIL: 'prism-test@example.invalid',
      GIT_COMMITTER_NAME: 'Prism Test',
      GIT_COMMITTER_EMAIL: 'prism-test@example.invalid',
    },
  });
}

function initTempGitRepo(prefix = 'prism-daemon-git-') {
  const repoDir = makeTempDir(prefix);
  runGit(repoDir, ['init']);
  runGit(repoDir, ['config', 'user.name', 'Prism Test']);
  runGit(repoDir, ['config', 'user.email', 'prism-test@example.invalid']);
  runGit(repoDir, ['config', 'core.autocrlf', 'false']);
  return repoDir;
}

function makeMockEntry({
  wsUrl = 'ws://127.0.0.1:9999/devtools/page/mock-1',
  pageId = 'mock-1',
  url = 'vscode-file://vscode-app/index.html#initial',
  title = 'Antigravity Workbench',
  evalHandler = async () => ({ ready: true, isHostDom: true, hasPrism: false }),
  sendHandler = async () => ({ identifier: 'script-1' }),
} = {}) {
  const sendCalls = [];
  const evalCalls = [];
  const session = {
    closed: false,
    close() {
      this.closed = true;
    },
    async send(method, params) {
      sendCalls.push({ method, params });
      return sendHandler(method, params);
    },
    async evaluate(expr, awaitPromise, timeoutMs) {
      evalCalls.push({ expr, awaitPromise, timeoutMs });
      return evalHandler(expr, awaitPromise, timeoutMs);
    },
  };
  const entry = {
    wsUrl,
    pageId,
    url,
    title,
    targetType: 'page',
    targetAttached: true,
    session,
    mainFrameId: 'MAIN_F',
    hasFrameTree: true,
    contextFrames: new Map([[1, { frameId: 'MAIN_F', isDefault: true, type: 'default' }]]),
    sidebarDocument: 1,
    sidebarHostVerified: false,
    sidebarHostContextId: 1,
    lastVerifyAt: 0,
    healthyStreak: 1,
    verifyDirty: false,
    lastVerifiedCodeHash: 'hash-ch1',
    appliedConfigSeq: 0,
    fsmState: ENTRY_FSM_STATES.PROBING_HOST,
    awaitingDomAttempts: 0,
    awaitingDomDocGen: 1,
    _domReadySignal: false,
    channelStates: Object.create(null),
    scriptId: 'ch1-script-1',
  };
  ensureEntryFsm(entry);
  return { entry, session, sendCalls, evalCalls };
}

function makeMinimalDaemon({
  rootDir = ROOT,
  cfg = null,
  injectExpr = '/* CH1_INJECT_546KB */',
  codeHash = 'hash-ch1',
} = {}) {
  const daemon = Object.create(PrismDaemon.prototype);
  daemon.rootDir = rootDir;
  daemon.running = true;
  daemon.silent = true;
  daemon.codeHash = codeHash;
  daemon.injectExpr = injectExpr;
  daemon.omniExpr = '';
  daemon.sidebarExpr = '';
  daemon.hostI18nExpr = '';
  daemon.thoughtExpr = '';
  daemon.inlineDiffExpr = '';
  daemon.wallpaperExpr = '';
  daemon.suggesterExpr = '';
  daemon.periodicPickerExpr = '';
  daemon.mascotExpr = '';
  daemon.homeStudioExpr = '';
  daemon.settingsExpr = '';
  daemon.telemetryExpr = '';
  daemon.effortSliderExpr = '';
  daemon.workbenchEnhancerExpr = '';
  daemon.contextMenuExpr = '';
  daemon.sessions = new Map();
  daemon.swarmSessions = new Map();
  daemon._swarmAttaching = new Set();
  daemon.ignoredTargets = new Map();
  daemon._configSeq = 0;
  daemon._broadcastRunning = false;
  daemon._broadcastPending = false;
  daemon._broadcastWaiters = [];
  daemon._configConvergenceDirty = false;
  daemon._configFingerprintTracker = new ConfigFingerprintTracker();
  daemon._reentrantTickStreak = 0;
  daemon._lastTickFinishedAt = 0;
  daemon._discoverTimer = null;
  daemon._discoverTimerTargetAt = 0;
  daemon._managedTimers = new Set();
  daemon._cdpFileSig = daemon._readCdpFileSig();
  const effectiveCfg = cfg || {
    ...cdp.DEFAULT_CONFIG,
    omniModule: 'off',
    sidebarStudio: 'off',
    hostLocalization: 'off',
    thoughtTranslate: 'off',
    inlineDiff: 'off',
    wallpaper: 'off',
    promptSuggester: 'off',
    periodicModelPicker: 'off',
    mascot: 'off',
    homeLayout: 'default',
    telemetryModule: 'off',
    effortSliderModule: 'off',
    workbenchEnhancer: 'off',
    contextMenu: false,
  };
  daemon.cdp = {
    PLUGIN_VERSION: cdp.PLUGIN_VERSION,
    SETTING_BINDING: cdp.SETTING_BINDING,
    CHANNEL_REGISTRY: cdp.CHANNEL_REGISTRY,
    readConfig: () => ({ ...effectiveCfg }),
    invalidateConfigCache: () => {},
    validateConfigEntry: cdp.validateConfigEntry,
    reconcileConfigAliases: cdp.reconcileConfigAliases,
    shouldEnableOmni: () => false,
    shouldEnableSidebarStudio: () => false,
    shouldEnableHostI18n: () => false,
    shouldEnableThought: () => false,
    shouldEnableInlineDiff: () => false,
    shouldEnableWallpaper: () => false,
    shouldEnableSuggester: () => false,
    shouldEnablePeriodicPicker: () => false,
    shouldEnableMascot: () => false,
    shouldEnableHomeStudio: () => false,
    shouldEnableTelemetry: () => false,
    shouldEnableEffortSlider: () => false,
    shouldEnableWorkbenchEnhancer: () => false,
    shouldEnableContextMenu: () => false,
    buildConfigRefreshExpression: () => `/* CFG_SYNC ${JSON.stringify(daemon.cdp.readConfig())} */`,
  };
  daemon.rebuildBundle = () => {};
  daemon._hasInlineDiffClientFile = () => false;
  daemon._hasWallpaperClientFile = () => false;
  daemon._hasSuggesterClientFile = () => false;
  daemon._hasPeriodicPickerFile = () => false;
  daemon._hasMascotFile = () => false;
  daemon._hasHomeStudioFile = () => false;
  daemon._hasOmniClientFile = () => false;
  daemon._hasSafeV2SidebarClientFile = () => false;
  daemon.log = () => {};
  return daemon;
}

test('#448 persistent version mismatch stops after three injections but keeps probing for repair', async () => {
  const daemon = makeMinimalDaemon();
  const logs = [];
  daemon.log = message => logs.push(message);
  let version = 'old', injections = 0;
  const { entry } = makeMockEntry({ evalHandler: async expr => {
    if (expr === daemon.injectExpr) { injections++; return { status: 'ok' }; }
    return { ready: true, isHostDom: true, hasPrism: true, prismAttr: version,
      hasRepoBridge: true, hasThoughtBridge: true, hasUsageBridge: true };
  } });
  const tick = () => daemon.verifyAndHealEntry(entry, true);
  for (const reset of [
    () => entry.sidebarDocument++,
    () => { daemon.codeHash = 'new-code'; },
    () => { daemon.cdp.PLUGIN_VERSION = 'new-version'; },
    () => { version = 'other-runtime'; },
  ]) {
    const before = injections;
    for (let i = 0; i < 3; i++) assert.equal((await tick()).ready, true);
    logs.length = 0;
    for (let i = 0; i < 5; i++) {
      assert.deepEqual(await tick(), { alive: true, ready: false, isHostDom: true, versionMismatch: true });
    }
    assert.equal(injections, before + 3);
    assert.equal(logs.filter(m => /version mismatch/i.test(m)).length, 1);
    reset();
  }
  await tick();
  version = daemon.cdp.PLUGIN_VERSION;
  assert.equal((await tick()).ready, true);
  assert.equal(entry.versionMismatch, null);
  version = 'other-runtime';
  const before = injections;
  for (let i = 0; i < 4; i++) await tick();
  assert.equal(injections, before + 3);
});

function makeUsageRec(id, { total = 5000, calls = 2, stepCount = 12, lastModifiedSec = 1763500000, dbMtimeSec = 0, dbSize = 0, subagent = false, parentId = '' } = {}) {
  const dayKey = usageCore.homeDayKey(new Date(lastModifiedSec * 1000));
  return {
    cascadeId: id,
    stepCount,
    lastModifiedSec,
    ...(dbMtimeSec > 0 ? { dbMtimeSec } : {}),
    ...(dbSize > 0 ? { dbSize } : {}),
    gmCount: calls,
    subagent,
    workspace: 'obsidian-prism',
    parentId,
    calls,
    days: {
      [dayKey]: {
        calls,
        input: Math.floor(total * 0.7),
        output: Math.floor(total * 0.3),
        cacheRead: 0,
        cacheWrite: 0,
        total,
        hours: new Array(24).fill(0),
        models: { 'Gemini 4 Carbon': { input: Math.floor(total * 0.7), output: Math.floor(total * 0.3), cacheRead: 0, cacheWrite: 0, total, calls } },
      },
    },
  };
}

function createMiniDom() {
  const mkEl = (tag) => {
    const attrs = new Map();
    const listeners = new Map();
    const cls = new Set();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      id: '',
      _text: '',
      children: [],
      parentElement: null,
      parentNode: null,
      hidden: false,
      disabled: false,
      value: '',
      isConnected: true,
      style: {},
      get className() { return [...cls].join(' '); },
      set className(v) { cls.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) cls.add(c); },
      get textContent() { return el.children.length ? el._text + el.children.map((c) => c.textContent).join('') : el._text; },
      set textContent(v) { el._text = String(v ?? ''); el.children.length = 0; },
      classList: {
        add: (...a) => { for (const c of a) { if (c) cls.add(c); } },
        remove: (...a) => { for (const c of a) { cls.delete(c); } },
        contains: (c) => cls.has(c),
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') el.id = String(v);
        if (k === 'hidden') el.hidden = true;
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      hasAttribute: (k) => attrs.has(k),
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'hidden') el.hidden = false;
      },
      appendChild(c) {
        if (c.parentElement) c.remove();
        c.parentElement = el;
        c.parentNode = el;
        el.children.push(c);
        return c;
      },
      removeChild(c) {
        const i = el.children.indexOf(c);
        if (i >= 0) el.children.splice(i, 1);
        c.parentElement = null;
        c.parentNode = null;
        return c;
      },
      remove() {
        if (el.parentElement) el.parentElement.removeChild(el);
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matches(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      addEventListener(t, fn) {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      click() {
        for (const fn of listeners.get('click') || []) fn({ stopPropagation() {}, preventDefault() {} });
      },
    };
    return el;
  };
  const matchSimple = (el, raw) => {
    const s = raw.trim();
    if (!s) return false;
    if (s.startsWith('#')) return el.id === s.slice(1);
    let rest = s;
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
  };
  const matches = (el, selList) =>
    selList.split(',').some((raw) => {
      const parts = raw.trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return false;
      if (!matchSimple(el, parts[parts.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        while (cur && !matchSimple(cur, parts[i])) cur = cur.parentElement;
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    });
  const doc = {
    documentElement: mkEl('html'),
    head: mkEl('head'),
    body: mkEl('body'),
    createElement: (t) => mkEl(t),
    getElementById: (id) => doc.documentElement.querySelector('#' + id),
    querySelectorAll: (s) => doc.documentElement.querySelectorAll(s),
    querySelector: (s) => doc.documentElement.querySelector(s),
  };
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  return { doc, mkEl };
}

function createTelemetryTestDom({ cascadeId = CID_1 } = {}) {
  const winListeners = new Map();
  const docListeners = new Map();
  const storageMap = new Map();
  const moRecords = [];

  function makeStyle() {
    const m = new Map();
    return new Proxy(
      {
        setProperty(k, v) { m.set(k, String(v)); },
        getPropertyValue(k) { return m.get(k) || ''; },
        removeProperty(k) { m.delete(k); },
      },
      {
        get(t, p) { return p in t ? t[p] : typeof p === 'string' ? m.get(p) || '' : undefined; },
        set(_t, p, v) { if (typeof p === 'string') { if (v === '' || v == null) m.delete(p); else m.set(p, String(v)); } return true; },
      }
    );
  }

  function matchSingle(el, token) {
    if (!token || !el._attrs) return false;
    let rest = token.trim();
    if (!rest || rest.includes(' ') || rest.includes('>')) return false;
    const tag = rest.match(/^[a-zA-Z0-9-]+/);
    if (tag) {
      if (el.tagName !== tag[0].toUpperCase()) return false;
      rest = rest.slice(tag[0].length);
    }
    for (const m of rest.matchAll(/#([a-zA-Z0-9_-]+)/g)) if (el.getAttribute('id') !== m[1]) return false;
    for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
      if (!(el.getAttribute('class') || '').split(/\s+/).includes(m[1])) return false;
    }
    for (const m of rest.matchAll(/\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]\s]+)["']?)?\]/g)) {
      if (!el.hasAttribute(m[1])) return false;
      if (m[2] !== undefined && el.getAttribute(m[1]) !== m[2]) return false;
    }
    return true;
  }

  function matchesSel(el, sel) {
    return String(sel).split(',').some((p) => {
      const toks = p.trim().split(/\s+/).filter(Boolean);
      if (!toks.length || !matchSingle(el, toks[toks.length - 1])) return false;
      let cur = el.parentElement;
      for (let i = toks.length - 2; i >= 0; i -= 1) {
        while (cur && !matchSingle(cur, toks[i])) cur = cur.parentElement;
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    });
  }

  function walk(root, cb) {
    for (const c of root.children || []) {
      cb(c);
      walk(c, cb);
    }
  }

  function mkNode(tag, attrs = {}) {
    const _attrs = new Map();
    const listeners = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      _attrs,
      children: [],
      parentNode: null,
      parentElement: null,
      shadowRoot: null,
      isConnected: true,
      textContent: '',
      hidden: false,
      get id() { return _attrs.get('id') || ''; },
      set id(v) { _attrs.set('id', String(v)); },
      get className() { return _attrs.get('class') || ''; },
      set className(v) { _attrs.set('class', String(v)); },
      classList: {
        contains: (c) => (_attrs.get('class') || '').split(/\s+/).includes(c),
        add: (c) => { const s = new Set((_attrs.get('class') || '').split(/\s+/).filter(Boolean)); s.add(c); _attrs.set('class', [...s].join(' ')); },
        remove: (c) => { const s = new Set((_attrs.get('class') || '').split(/\s+/).filter(Boolean)); s.delete(c); _attrs.set('class', [...s].join(' ')); },
      },
      get firstChild() { return el.children[0] || null; },
      get firstElementChild() { return el.children[0] || null; },
      get nextSibling() {
        if (!el.parentNode) return null;
        const i = el.parentNode.children.indexOf(el);
        return i >= 0 ? el.parentNode.children[i + 1] || null : null;
      },
      setAttribute(k, v) { if (k === 'hidden') el.hidden = true; _attrs.set(k, String(v)); },
      getAttribute(k) { return _attrs.has(k) ? _attrs.get(k) : null; },
      hasAttribute(k) { return _attrs.has(k); },
      removeAttribute(k) { if (k === 'hidden') el.hidden = false; _attrs.delete(k); },
      appendChild(c) {
        if (c.parentNode) c.remove();
        c.parentNode = el;
        c.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        c.isConnected = el.isConnected;
        el.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (!ref) return el.appendChild(c);
        const i = el.children.indexOf(ref);
        if (i < 0) return el.appendChild(c);
        if (c.parentNode) c.remove();
        c.parentNode = el;
        c.parentElement = el.tagName === '#SHADOW-ROOT' ? null : el;
        c.isConnected = el.isConnected;
        el.children.splice(i, 0, c);
        return c;
      },
      removeChild(c) {
        const i = el.children.indexOf(c);
        if (i >= 0) { el.children.splice(i, 1); c.parentNode = c.parentElement = null; c.isConnected = false; }
        return c;
      },
      remove() { if (el.parentNode) el.parentNode.removeChild(el); },
      attachShadow({ mode }) {
        const sr = mkNode('#shadow-root');
        sr.mode = mode;
        sr.host = el;
        sr.isConnected = el.isConnected;
        el.shadowRoot = sr;
        return sr;
      },
      getElementById(id) { let hit = null; walk(el, (n) => { if (!hit && n.getAttribute('id') === id) hit = n; }); return hit; },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) { const r = []; walk(el, (n) => { if (matchesSel(n, sel)) r.push(n); }); return r; },
      matches(sel) { return matchesSel(el, sel); },
      closest(sel) { let c = el; while (c) { if (c.matches?.(sel)) return c; c = c.parentElement; } return null; },
      contains(other) { let c = other; while (c) { if (c === el) return true; c = c.parentNode; } return false; },
      addEventListener(t, f) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(f); },
      removeEventListener(t, f) { listeners.get(t)?.delete(f); },
      dispatchEvent(ev) { for (const f of [...(listeners.get(ev.type) || [])]) f({ target: el, preventDefault() {}, stopPropagation() {}, ...ev }); },
      getBoundingClientRect: () => ({ left: 100, top: 20, right: 900, bottom: 60, width: 800, height: 40 }),
      getContext: () => null,
    };
    el.style = makeStyle();
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'text') el.textContent = String(v);
      else el.setAttribute(k, v);
    }
    return el;
  }

  const html = mkNode('html', { 'data-ag-cs-theme': 'dark' });
  const body = mkNode('body', { class: 'theme-dark' });
  html.appendChild(body);
  const convView = mkNode('div', { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId });
  const inputBox = mkNode('div', { 'data-testid': 'agent-input-box' });
  const footer = mkNode('div', { class: 'agy-composer-footer' });
  footer.appendChild(mkNode('button', { 'data-testid': 'model-selector-trigger', text: 'Gemini 4' }));
  footer.appendChild(mkNode('button', { 'data-testid': 'input-send-button', text: 'Send' }));
  inputBox.appendChild(footer);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  const doc = {
    documentElement: html,
    body,
    hidden: false,
    activeElement: body,
    createElement: (t) => mkNode(t),
    getElementById: (id) => html.getElementById(id),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener(t, f) { if (!docListeners.has(t)) docListeners.set(t, new Set()); docListeners.get(t).add(f); },
    removeEventListener(t, f) { docListeners.get(t)?.delete(f); },
  };

  class MockMO {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      moRecords.push(this);
    }
    observe(target, opts) { this.targets.push({ target, opts }); }
    disconnect() { this.disconnected = true; }
  }

  const win = {
    document: doc,
    location: { href: `https://127.0.0.1:8798/c/${cascadeId}`, pathname: `/c/${cascadeId}`, hash: '' },
    navigator: { language: 'zh-CN' },
    innerWidth: 1280,
    MutationObserver: MockMO,
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
    addEventListener(t, f) { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(f); },
    removeEventListener(t, f) { winListeners.get(t)?.delete(f); },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  win.window = win;
  win.globalThis = win;

  return { win, doc, html, body, convView, footer, moRecords, mkNode };
}

// ============================================================================
// Part 1: Daemon FSM, Circuit Breaker, Coordinator, Microkernel & Hot-Reload
// ============================================================================

test('FSM 1: Per-Window Entry FSM caps deferred AWAITING_DOM retries <= 3, halts 546KB Ch1 reinject loop, and preserves healthyStreak backoff', async () => {
  const daemon = makeMinimalDaemon();
  let ch1InjectCount = 0;
  let ch1Reply = { status: 'deferred' };

  const { entry } = makeMockEntry({
    evalHandler: async (expr) => {
      if (expr === daemon.injectExpr) {
        ch1InjectCount += 1;
        return ch1Reply;
      }
      return {
        ready: true,
        isHostDom: true,
        href: 'vscode-file://vscode-app/index.html',
        title: 'Antigravity',
        prismAttr: '',
        hasPrism: false,
        hasRepoBridge: false,
        hasThoughtBridge: false,
        hasUsageBridge: false,
      };
    },
  });

  const r1 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(ch1InjectCount, 1);
  assert.equal(r1.awaitingDom, true);
  assert.equal(entry.fsmState, ENTRY_FSM_STATES.AWAITING_DOM);
  assert.equal(entry.awaitingDomAttempts, 1);
  assert.ok(entry.healthyStreak >= 1, 'deferred must NEVER reset healthyStreak to 0');

  const streakBefore = entry.healthyStreak;
  for (let i = 0; i < 5; i += 1) {
    const res = await daemon.verifyAndHealEntry(entry, true);
    assert.equal(res.awaitingDom, true);
  }
  assert.equal(ch1InjectCount, 1, 'Periodic verify ticks while AWAITING_DOM must NOT reinject 546KB Ch1');
  assert.ok(entry.healthyStreak > streakBefore, 'healthyStreak must grow during AWAITING_DOM backoff');

  let allowedSignals = 0;
  for (let i = 0; i < 5; i += 1) {
    if (onEntryDomReadySignal(entry)) {
      allowedSignals += 1;
      await daemon.verifyAndHealEntry(entry, true);
    }
  }
  assert.equal(allowedSignals, AWAITING_DOM_MAX_ATTEMPTS - 1);
  assert.equal(entry.awaitingDomAttempts, AWAITING_DOM_MAX_ATTEMPTS);
  assert.equal(ch1InjectCount, AWAITING_DOM_MAX_ATTEMPTS, 'Total deferred Ch1 attempts per document must be capped at 3');
  assert.equal(shouldHoldAwaitingDomReinject(entry), true);
  assert.equal(onEntryDomReadySignal(entry), false, 'Further DOM signals after 3 retries must be rejected');

  entry.sidebarDocument += 1;
  resetEntryForNewDocument(entry);
  assert.equal(entry.awaitingDomAttempts, 0);
  assert.equal(entry.fsmState, ENTRY_FSM_STATES.PROBING_HOST);
  ch1Reply = { status: 'ok' };
  await daemon.verifyAndHealEntry(entry, true);
  assert.equal(entry.sidebarHostVerified, true);
  assert.equal(entry.fsmState, ENTRY_FSM_STATES.HEALTHY_BACKOFF);
  assert.equal(ch1InjectCount, AWAITING_DOM_MAX_ATTEMPTS + 1);
});

test('FSM 2: Per-Channel circuit breaker trips to cooldown after 3 consecutive failures without breaking window backoff, and resets on config change or navigation', async () => {
  const daemon = makeMinimalDaemon({
    cfg: {
      ...cdp.DEFAULT_CONFIG,
      omniModule: 'off',
      sidebarStudio: 'off',
      hostLocalization: 'off',
      thoughtTranslate: 'on',
      inlineDiff: 'off',
      wallpaper: 'off',
      promptSuggester: 'off',
      periodicModelPicker: 'off',
      mascot: 'off',
      homeLayout: 'default',
    },
  });
  daemon.cdp.shouldEnableThought = () => true;
  daemon.thoughtExpr = '/* THOUGHT_FAIL_EXPR */';

  let thoughtEvalCount = 0;
  const { entry } = makeMockEntry({
    evalHandler: async (expr) => {
      if (expr === daemon.thoughtExpr) {
        thoughtEvalCount += 1;
        return { ok: false };
      }
      return {
        ready: true,
        isHostDom: true,
        href: 'vscode-file://vscode-app/index.html',
        title: 'Antigravity',
        prismAttr: cdp.PLUGIN_VERSION,
        hasPrism: true,
        hasRepoBridge: true,
        hasThoughtBridge: true,
        hasUsageBridge: true,
        hasThought: false,
        hasThoughtSettingsUi: false,
        codeHash: daemon.codeHash,
      };
    },
  });
  entry.sidebarHostVerified = true;
  entry.fsmState = ENTRY_FSM_STATES.HEALTHY_BACKOFF;
  entry.thoughtScriptId = 'th-script-1';

  for (let i = 1; i <= CHANNEL_CIRCUIT_FAIL_THRESHOLD; i += 1) {
    await daemon.verifyAndHealEntry(entry, true);
    assert.equal(getChannelState(entry, 'thought').failCount, i);
  }
  const trippedState = getChannelState(entry, 'thought');
  assert.equal(thoughtEvalCount, 3);
  assert.equal(trippedState.status, CHANNEL_FSM_STATES.COOLDOWN);
  assert.ok(trippedState.cooldownUntil > Date.now());
  assert.equal(isChannelInCooldown(entry, 'thought'), true);

  await daemon.verifyAndHealEntry(entry, true);
  await daemon.verifyAndHealEntry(entry, true);
  assert.equal(thoughtEvalCount, 3, 'Circuit-broken channel must be skipped during cooldown');
  assert.ok(entry.healthyStreak >= 2, 'Single tripped channel must NOT stall whole-window healthyStreak backoff');

  resetAllChannelCircuits(entry);
  assert.equal(isChannelInCooldown(entry, 'thought'), false);
  assert.equal(getChannelState(entry, 'thought').failCount, 0);
  assert.equal(getChannelState(entry, 'thought').status, CHANNEL_FSM_STATES.OFF);

  recordChannelFailure(entry, 'thought');
  recordChannelFailure(entry, 'thought');
  recordChannelFailure(entry, 'thought');
  assert.equal(isChannelInCooldown(entry, 'thought'), true);
  entry.sidebarDocument += 1;
  resetEntryForNewDocument(entry);
  assert.equal(isChannelInCooldown(entry, 'thought'), false);
});

test('FSM 3: SHA-256 config fingerprint suppresses delayed self-write echoes while catching fast external edits', async () => {
  const srcFiles = [
    path.join(ROOT, 'sidecars', 'daemon', 'main.mjs'),
    ...fs
      .readdirSync(path.join(ROOT, 'src', 'daemon'))
      .filter((f) => f.endsWith('.mjs'))
      .map((f) => path.join(ROOT, 'src', 'daemon', f)),
  ];
  for (const f of srcFiles) {
    assert.equal(fs.readFileSync(f, 'utf8').includes('_selfConfigWriteUntil'), false, `${path.basename(f)} must not retain wall-clock _selfConfigWriteUntil`);
  }

  const tmpDir = makeTempDir('prism-fp-');
  try {
    const cfgPath = path.join(tmpDir, 'config.json');
    const initial = { ...cdp.DEFAULT_CONFIG, language: 'auto', telemetryModule: 'auto' };
    fs.writeFileSync(cfgPath, JSON.stringify(initial, null, 2) + '\n', 'utf8');

    const daemon = makeMinimalDaemon({ rootDir: tmpDir, cfg: initial });
    daemon.cdp.CONFIG_PATH = cfgPath;
    daemon.cdp.readConfig = () => JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    let broadcastCalls = 0;
    daemon.broadcastConfigRefresh = async () => {
      broadcastCalls += 1;
      return { synced: 0 };
    };
    daemon._syncConfigFingerprintFromDisk(cfgPath);

    assert.equal(daemon.updateConfigBatch({ language: 'zh-CN' }), true);
    const seqAfterSelfWrite = daemon._configSeq;

    const diskObj = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const reordered = {};
    for (const k of Object.keys(diskObj).reverse()) reordered[k] = diskObj[k];
    fs.writeFileSync(cfgPath, JSON.stringify(reordered) + '\n', 'utf8');

    assert.equal(daemon._isWatchedConfigUnchangedPeek(cfgPath), true);
    const echo100 = await daemon._handleWatchedConfigChange(cfgPath);
    assert.equal(echo100.applied, false);
    assert.equal(echo100.reason, 'fingerprint-unchanged');

    const echo3000 = await daemon._handleWatchedConfigChange(cfgPath);
    assert.equal(echo3000.applied, false);
    assert.equal(broadcastCalls, 0);
    assert.equal(daemon._configSeq, seqAfterSelfWrite);

    fs.writeFileSync(cfgPath, JSON.stringify({ ...diskObj, language: 'en' }, null, 2) + '\n', 'utf8');
    assert.equal(daemon._isWatchedConfigUnchangedPeek(cfgPath), false);
    const extRes = await daemon._handleWatchedConfigChange(cfgPath);
    assert.equal(extRes.applied, true);
    assert.equal(broadcastCalls, 1);
    assert.equal(daemon._configSeq, seqAfterSelfWrite + 1);

    const tracker = new ConfigFingerprintTracker({ b: 2, a: 1 });
    assert.equal(computeConfigFingerprint({ a: 1, b: 2 }), computeConfigFingerprint({ b: 2, a: 1 }));
    assert.equal(tracker.checkExternalChange('{"a":1,"b":2}').changed, false);
    assert.equal(tracker.checkExternalChange('{"a":1,"b":3}').changed, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('FSM 4: Target.targetInfoChanged ignores high-frequency hash/title jitter and coalesces reentrant ticks', () => {
  const daemon = makeMinimalDaemon();
  let immediateTickCalls = 0;
  daemon.scheduleImmediateTick = () => { immediateTickCalls += 1; };

  const { entry } = makeMockEntry({
    pageId: 'win-42',
    url: 'vscode-file://vscode-app/index.html#conv-1',
    title: 'Conv 1 - Antigravity',
  });
  entry.healthyStreak = 5;
  entry.verifyDirty = false;
  daemon.sessions.set(entry.wsUrl, entry);

  for (let i = 0; i < 30; i += 1) {
    const res = daemon._handleBrowserTargetEvent({
      targetInfo: {
        targetId: 'win-42',
        type: 'page',
        attached: true,
        title: `Conv ${i} (streaming...) - Antigravity`,
        url: `vscode-file://vscode-app/index.html#step-${i}`,
      },
    });
    assert.equal(res.dirty, false);
  }
  assert.equal(immediateTickCalls, 0);
  assert.equal(entry.verifyDirty, false);
  assert.equal(entry.healthyStreak, 5);

  const navRes = daemon._handleBrowserTargetEvent({
    targetInfo: { targetId: 'win-42', type: 'page', attached: true, title: 'Workbench', url: 'vscode-file://vscode-app/workbench.html#new' },
  });
  assert.equal(navRes.dirty, true);
  assert.equal(entry.verifyDirty, true);
  assert.equal(entry.healthyStreak, 0);
  assert.equal(immediateTickCalls, 1);

  entry.verifyDirty = false;
  entry.healthyStreak = 3;
  const attRes = daemon._handleBrowserTargetEvent({
    targetInfo: { targetId: 'win-42', type: 'page', attached: false, title: 'Workbench', url: 'vscode-file://vscode-app/workbench.html#new' },
  });
  assert.equal(attRes.dirty, true);
  assert.equal(immediateTickCalls, 2);

  assert.equal(
    extractSignificantTargetUrl('https://Host.Local/app/index.html?v=1#frag-a'),
    extractSignificantTargetUrl('https://host.local/app/index.html?v=1#frag-b')
  );
  assert.equal(
    evaluateTargetInfoChange(
      { url: 'https://host.local/a#1', title: 'T1', targetAttached: true, targetType: 'page' },
      { url: 'https://host.local/a#2', title: 'T2', attached: true, type: 'page' }
    ).dirty,
    false
  );

  daemon.scheduleImmediateTick = PrismDaemon.prototype.scheduleImmediateTick;
  daemon._lastTickFinishedAt = Date.now();
  assert.equal(daemon._computeCoalescedTickDelay(45), 45);
  assert.equal(daemon._computeCoalescedTickDelay(45), 90);
  assert.equal(daemon._computeCoalescedTickDelay(45), 180);
});

test('FSM 5: broadcastConfigRefresh converges all windows cleanly without half-torn state when superseded mid-flight', async () => {
  let liveCfg = {
    ...cdp.DEFAULT_CONFIG,
    language: 'zh-CN',
    omniModule: 'off',
    sidebarStudio: 'off',
    hostLocalization: 'off',
    thoughtTranslate: 'off',
    inlineDiff: 'off',
    wallpaper: 'off',
    promptSuggester: 'off',
    periodicModelPicker: 'off',
    mascot: 'off',
    homeLayout: 'default',
  };
  const daemon = makeMinimalDaemon({ cfg: liveCfg });
  daemon.cdp.readConfig = () => ({ ...liveCfg });
  daemon._configSeq = 1;

  const seenLangsA = [];
  const seenLangsB = [];
  let releaseEntryA = null;
  let entryAStarted = false;

  const { entry: entryA } = makeMockEntry({
    wsUrl: 'ws://127.0.0.1:9999/page/A',
    pageId: 'A',
    evalHandler: async (expr) => {
      const m = /"language":"([^"]+)"/.exec(expr);
      if (m) seenLangsA.push(m[1]);
      if (!entryAStarted) {
        entryAStarted = true;
        await new Promise((r) => { releaseEntryA = r; });
      }
      return { refreshed: true, ok: true };
    },
  });
  const { entry: entryB } = makeMockEntry({
    wsUrl: 'ws://127.0.0.1:9999/page/B',
    pageId: 'B',
    evalHandler: async (expr) => {
      const m = /"language":"([^"]+)"/.exec(expr);
      if (m) seenLangsB.push(m[1]);
      return { refreshed: true, ok: true };
    },
  });
  entryA.sidebarHostVerified = true;
  entryB.sidebarHostVerified = true;
  daemon.sessions.set(entryA.wsUrl, entryA);
  daemon.sessions.set(entryB.wsUrl, entryB);

  const p1 = daemon.broadcastConfigRefresh();
  while (!entryAStarted) await new Promise((r) => setTimeout(r, 5));

  liveCfg = { ...liveCfg, language: 'en' };
  daemon._configSeq = 2;
  const p2 = daemon.broadcastConfigRefresh();

  releaseEntryA();
  await Promise.all([p1, p2]);

  assert.equal(entryA.appliedConfigSeq, 2);
  assert.equal(entryB.appliedConfigSeq, 2);
  assert.equal(seenLangsA[seenLangsA.length - 1], 'en');
  assert.equal(seenLangsB[seenLangsB.length - 1], 'en');
  assert.equal(entryA._configConvergenceDirty, false);
  assert.equal(entryB._configConvergenceDirty, false);
});

test('Security & Facade: isTrustedHostContext enforces fail-closed host boundaries & main.mjs facade preserves all 35 active exports + CHANNEL_REGISTRY', () => {
  const ctxMeta = { frameId: 'MAIN_F', isDefault: true, type: 'default' };
  const isoMeta = { frameId: 'MAIN_F', isDefault: false, type: 'isolated' };
  const subMeta = { frameId: 'SUB_F', isDefault: true, type: 'default' };
  const { entry } = makeMockEntry();
  entry.sidebarHostVerified = true;
  entry.sidebarHostContextId = 10;
  entry.sidebarDocument = 3;
  entry.contextFrames = new Map([[10, ctxMeta], [11, isoMeta], [12, subMeta]]);

  assert.equal(isTrustedHostContext(entry, 10, 3, { expectedContext: ctxMeta }), true);
  assert.equal(isTrustedHostContext(entry, 10, 3, { stopped: true }), false);
  assert.equal(isTrustedHostContext(entry, 10, 2), false);
  assert.equal(isTrustedHostContext(entry, 11, 3), false);
  assert.equal(isTrustedHostContext(entry, 12, 3), false);
  assert.equal(isTrustedHostContext(entry, 99, 3), false);
  assert.equal(isTrustedHostContext(entry, 10, 3, { expectedContext: { ...ctxMeta } }), false);

  entry.sidebarHostVerified = false;
  assert.equal(isTrustedHostContext(entry, 10, 3), false);

  const expectedLegacyExports = [
    'DAEMON_SHUTDOWN_SIGNALS', 'INLINE_DIFF_BINDING', 'METRICS_BINDING', 'OMNI_BINDING',
    'OmniServer', 'PrismDaemon', 'REPO_BINDING', 'SUGGESTER_BINDING', 'THOUGHT_BINDING',
    'USAGE_BINDING', 'WALLPAPER_BINDING', 'copyUpdatedRuntimeFromRepo', 'discoverActivePort',
    'extractScopeKeyFromTitle', 'extractScopeKeyFromUri', 'hasRealUsageRecord', 'isEligibleTarget',
    'isMainEntry', 'isObsidianPrismDaemonCommandLine', 'isPluginEnabledInHostConfig',
    'isSensitiveInlineDiffPath', 'normalizeUsageScopeKey', 'parseTasklistCsvImageName',
    'queryWindowsProcessImageNameSync', 'readSafeInlineDiff', 'registerDaemonShutdownSignals',
    'resolvePortFileCandidates', 'resolveStorageGuardStatePath', 'resolveUsageCachePath',
    'resolveUsageScopeKey', 'sanitizeGitRemoteUrl', 'sanitizeLogLine', 'sanitizeSecretText',
    'verifyDaemonPidLockToken', 'writeFileAtomicSync',
  ];
  for (const name of expectedLegacyExports) {
    assert.ok(Object.prototype.hasOwnProperty.call(daemonFacade, name), `main.mjs facade missing legacy export: ${name}`);
    assert.notEqual(daemonFacade[name], undefined);
  }

  const daemon = makeMinimalDaemon();
  for (const ch of cdp.CHANNEL_REGISTRY) {
    const found = daemon.getRegisteredChannel(ch.id);
    assert.ok(found, `Channel coordinator must resolve CHANNEL_REGISTRY entry: ${ch.id}`);
    assert.equal(found.channel, ch.channel);
  }
});

test('Hot-reload P0: _readCdpTreeSig detects src/**/*.cjs edits, clears src require.cache on reload, exports cdp.CONFIG_PATH, and widens needsHardReload', () => {
  assert.equal(typeof cdp.CONFIG_PATH, 'string');
  assert.ok(cdp.CONFIG_PATH.length > 0);
  assert.equal(cdp.CONFIG_PATH, cdp.CONFIG_FILE);

  const repoUpdateSrc = fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'repo-update-coordinator.mjs'), 'utf8');
  assert.ok(repoUpdateSrc.includes('/^(?:sidecars\\/|src\\/|installer\\/|cdp\\.js$)/'));

  const tmpDir = makeTempDir('prism-hotreload-tree-');
  try {
    fs.copyFileSync(path.join(ROOT, 'cdp.js'), path.join(tmpDir, 'cdp.js'));
    fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(tmpDir, 'package.json'));
    fs.copyFileSync(path.join(ROOT, 'config.example.json'), path.join(tmpDir, 'config.example.json'));
    fs.copyFileSync(path.join(ROOT, 'src/frontend/style.css'), path.join(tmpDir, 'style.css'));
    fs.cpSync(path.join(ROOT, 'src'), path.join(tmpDir, 'src'), { recursive: true });
    for (const part of cdp.RUNTIME_PARTS) {
      const dst = path.join(tmpDir, part);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(ROOT, part), dst);
    }

    const daemon = new PrismDaemon({
      rootDir: tmpDir,
      silent: true,
      enableAutoUpdateTimer: false,
      enableStorageGuardTimer: false,
      bundleCachePath: false,
    });
    daemon.rebuildBundle();
    const sigBefore = daemon._cdpFileSig;
    const cdpRefBefore = daemon.cdp;
    const targetModPath = path.join(tmpDir, 'src', 'config', 'schema.cjs');
    const resolvedBefore = require.resolve(targetModPath);
    const modExportsBefore = require.cache[resolvedBefore]?.exports;
    assert.ok(sigBefore && sigBefore.length > 0);
    assert.ok(modExportsBefore);
    assert.equal(daemon._resolveWatchedConfigPath(), path.resolve(cdpRefBefore.CONFIG_PATH));

    const origSchema = fs.readFileSync(targetModPath, 'utf8');
    fs.writeFileSync(targetModPath, `${origSchema}\n// hot-reload-sentinel-v2\n`, 'utf8');
    const futureTime = new Date(Date.now() + 5000);
    fs.utimesSync(targetModPath, futureTime, futureTime);

    assert.notEqual(daemon._readCdpTreeSig(), sigBefore);
    daemon.rebuildBundle();
    assert.notEqual(daemon.cdp, cdpRefBefore);
    const modExportsAfter = require.cache[resolvedBefore]?.exports;
    assert.ok(modExportsAfter);
    assert.notEqual(modExportsAfter, modExportsBefore);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 4B True Microkernel: PrismDaemon composes 4 isolated subsystems and drives all channels from CHANNEL_REGISTRY', () => {
  const daemon = new PrismDaemon({
    rootDir: ROOT,
    silent: true,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    bundleCachePath: false,
  });

  assert.ok(daemon.sessionRegistry instanceof SessionRegistry);
  assert.ok(daemon.channelOrchestrator instanceof ChannelOrchestrator);
  assert.ok(daemon.telemetrySubsystem instanceof TelemetrySubsystem);
  assert.ok(daemon.updateStorageSubsystem instanceof UpdateStorageSubsystem);
  assert.ok(daemon.rpcDispatcher instanceof RpcDispatcher);
  assert.ok(daemon.daemonLoop instanceof DaemonLoop);

  assert.equal(daemon.sessions, daemon.sessionRegistry.sessions);
  assert.equal(daemon.updateService, daemon.updateStorageSubsystem.updateService);
  assert.equal(daemon.addonRegistry, daemon.updateStorageSubsystem.addonRegistry);
  assert.equal(daemon._quotaForceRefreshGuard, daemon.telemetrySubsystem._quotaForceRefreshGuard);
  assert.equal(daemon.channelOrchestrator._channelStore.size, cdp.CHANNEL_REGISTRY.length);
  for (const ch of cdp.CHANNEL_REGISTRY) {
    assert.ok(daemon.channelOrchestrator._channelStore.has(ch.id));
    assert.equal(daemon.channelOrchestrator.getRegisteredChannel(ch.id)?.id, ch.id);
  }

  const probeSample = '(() => { const targetHash = "p4bHash77"; return { ok: true }; })()';
  daemon.channelOrchestrator.setChannelExpr('mascot', probeSample);
  assert.equal(daemon.mascotExpr, probeSample);
  assert.equal(daemon.channelOrchestrator.getChannelExprHash('mascot'), 'p4bHash77');
  assert.equal(daemon.mascotCodeHash, 'p4bHash77');

  const daemon2 = new PrismDaemon({
    rootDir: ROOT,
    silent: true,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    bundleCachePath: false,
  });
  assert.notEqual(daemon.sessionRegistry, daemon2.sessionRegistry);
  assert.notEqual(daemon.channelOrchestrator, daemon2.channelOrchestrator);
  assert.notEqual(daemon.telemetrySubsystem, daemon2.telemetrySubsystem);
  assert.notEqual(daemon.updateStorageSubsystem, daemon2.updateStorageSubsystem);
  assert.equal(daemon2.mascotExpr, '');
});

test('Phase 4D: all channel builders wrap execution in structured try/catch error boundaries without throwing into host', () => {
  const allEnabledCfg = {
    ...cdp.DEFAULT_CONFIG,
    omniModule: 'on',
    sidebarStudio: 'on',
    hostLocalization: 'on',
    language: 'zh-CN',
    thoughtTranslate: 'ai',
    periodicModelPicker: 'on',
    mascot: 'crab',
    homeLayout: 'studio',
    telemetryModule: 'on',
    effortSliderModule: 'on',
    workbenchEnhancer: 'on',
    contextMenu: true,
    projectPartitions: 'on',
  };

  for (const ch of cdp.CHANNEL_REGISTRY) {
    const expr = ch._buildForReport(allEnabledCfg, { noDiskCache: true });
    assert.ok(typeof expr === 'string' && expr.length > 0);
    assert.doesNotThrow(() => new vm.Script(expr), `Channel ${ch.id} expression with error boundary must parse cleanly`);
    assert.ok(expr.includes(`status: 'error', channel: '${ch.id}'`));

    const bomb = new TypeError(`simulated-${ch.id}-crash`);
    const hostileDoc = new Proxy(
      {
        readyState: 'complete',
        title: 'Antigravity',
        documentElement: {
          setAttribute() { throw bomb; },
          getAttribute() { throw bomb; },
          removeAttribute() { throw bomb; },
        },
        body: { classList: { contains: () => true } },
        querySelector() { throw bomb; },
        querySelectorAll() { throw bomb; },
        getElementById() { throw bomb; },
        addEventListener() { throw bomb; },
      },
      {}
    );
    const trapExisting = {
      get codeHash() { throw bomb; },
      get __prismCodeHash() { throw bomb; },
      get destroyed() { throw bomb; },
      get getDebugState() { throw bomb; },
      get getState() { throw bomb; },
    };
    const hostileWin = {
      location: ch.id === 'swarmI18n'
        ? { protocol: 'plugin:', hostname: 'swarm--swarm_board-1', pathname: '/', port: '', username: '', password: '' }
        : { href: 'vscode-file://vscode-app/workbench.html' },
      document: hostileDoc,
      __agPrism: { getState: () => ({ cfg: allEnabledCfg }) },
      __agPrismOmni: trapExisting,
      __agPrismSidebar: trapExisting,
      __agPrismInlineDiff: trapExisting,
      __agPrismHostI18n: trapExisting,
      __agPrismSwarmI18n: trapExisting,
      __agPrismWallpaper: trapExisting,
      __agPrismPeriodicPicker: trapExisting,
      __agPrismHomeStudioPanel: trapExisting,
      __agPrismThought: trapExisting,
      __agPrismSettingsPanel: trapExisting,
      __agDualMascotRig: trapExisting,
      __agPrismSuggester: trapExisting,
      __agPrismTelemetry: trapExisting,
      __agPrismEffortSlider: trapExisting,
      __agPrismHostEnhancer: trapExisting,
      __agPrismContextMenu: trapExisting,
      __agPrismProjectPartitions: trapExisting,
    };
    hostileWin.self = hostileWin;
    hostileWin.top = hostileWin;
    hostileWin.window = hostileWin;
    hostileWin.globalThis = hostileWin;

    const res = vm.runInNewContext(expr, hostileWin);
    assert.equal(res?.ok, false);
    assert.equal(res?.status, 'error');
    assert.equal(res?.channel, ch.id);
    assert.ok(String(res?.error || '').includes(`simulated-${ch.id}-crash`));
    assert.equal(typeof res?.stack, 'string');
    assert.ok(res.error.length <= 300 && res.stack.length <= 600);
  }
});

test('Phase 4D: session-fsm sanitized diagnostics, DaemonLogger 512KB rolling log, and RpcDispatcher secret redaction', async () => {
  const { entry } = makeMockEntry();
  const fakeSecret = 'sk-' + 'SUPERSECRETTOKEN9876543210';
  const longHomeErr = `Crash at ${os.homedir()}\\secret\\file.js with ${fakeSecret} ` + 'x'.repeat(400);
  const t0 = 1_750_000_000_000;

  const st1 = recordChannelFailure(entry, 'wallpaper', { now: t0, error: longHomeErr, stage: 'heal' });
  assert.equal(st1.failCount, 1);
  assert.equal(st1.lastFailAt, t0);
  assert.equal(st1.lastStage, 'heal');
  assert.ok(st1.lastError.length <= CHANNEL_ERROR_MAX_CHARS);
  assert.equal(st1.lastError.includes(fakeSecret), false);
  assert.equal(st1.lastError.includes(os.homedir()), false);
  assert.ok(st1.lastError.includes('<USER_HOME>'));

  recordChannelSuccess(entry, 'wallpaper', { codeHash: 'abc123' });
  const stRec = getChannelState(entry, 'wallpaper');
  assert.equal(stRec.failCount, 0);
  assert.equal(stRec.status, CHANNEL_FSM_STATES.MOUNTED);
  assert.equal(stRec.lastStage, 'heal');
  assert.equal(stRec.lastFailAt, t0);

  const logs = [];
  const { entry: healEntry } = makeMockEntry({
    evalHandler: async () => ({
      ok: false,
      status: 'error',
      channel: 'thought',
      error: `Boom with ${fakeSecret} in ${os.homedir()}/foo`,
      stack: `Error: Boom\n  at mount (${os.homedir()}/foo:1:1)`,
    }),
  });
  const fakeOrch = {
    getCdp: () => cdp,
    ensureChannelExpr: () => '(() => {})()',
    getChannelExprHash: () => 'h1',
    getChannelCfgSig: () => 's1',
    redact: (s) => String(s || '').replace(fakeSecret, '***REDACTED***'),
    log: (m) => logs.push(m),
  };
  await healSingleChannelOnEntry(fakeOrch, healEntry, cdp.findChannel('thought'), { ...cdp.DEFAULT_CONFIG, thoughtTranslate: 'ai' }, null, {
    forceEval: true,
    now: t0 + 1000,
  });
  const thState = getChannelState(healEntry, 'thought');
  assert.equal(thState.failCount, 1);
  assert.equal(thState.lastStage, 'heal');
  assert.equal(thState.lastError.includes(fakeSecret), false);
  assert.ok(thState.lastError.includes('Boom'));
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes('thought') && logs[0].includes('[heal]'));
  assert.equal(logs[0].includes(fakeSecret), false);

  // DaemonLogger 512 KB rolling log
  const tmpDir = makeTempDir('prism-rolling-log-');
  try {
    const logFile = path.join(tmpDir, 'daemon.log');
    const backupFile = `${logFile}.1`;
    assert.equal(DAEMON_LOG_MAX_BYTES, 512 * 1024);

    const preCrashMarker = 'CRITICAL-PRE-CRASH-SNAPSHOT-LINE-001';
    const filler = 'A'.repeat(DAEMON_LOG_MAX_BYTES - preCrashMarker.length - 16) + '\n' + preCrashMarker + '\n';
    fs.writeFileSync(logFile, filler, { encoding: 'utf8', mode: 0o600 });

    const logger = new DaemonLogger({ logFile, silent: false });
    logger.log('POST-ROLLOVER-FRESH-LINE-002');
    assert.equal(fs.existsSync(backupFile), true);
    assert.ok(fs.readFileSync(backupFile, 'utf8').includes(preCrashMarker));
    const freshContent = fs.readFileSync(logFile, 'utf8');
    assert.ok(freshContent.includes('POST-ROLLOVER-FRESH-LINE-002'));
    assert.equal(freshContent.includes(preCrashMarker), false);
    assert.ok(fs.statSync(logFile).size < 4096);

    const loggerSmall = new DaemonLogger({ logFile, silent: false, maxBytes: 256 });
    loggerSmall.log('SECOND-GEN-LINE-A-' + 'B'.repeat(200));
    loggerSmall.log('THIRD-GEN-LINE-C');
    assert.ok(fs.readFileSync(backupFile, 'utf8').includes('SECOND-GEN-LINE-A'));
    assert.ok(fs.readFileSync(logFile, 'utf8').includes('THIRD-GEN-LINE-C'));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(logFile).mode & 0o777, 0o600);
      assert.equal(fs.statSync(backupFile).mode & 0o777, 0o600);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // RpcDispatcher handleMetricsBinding catch error sanitization
  const sentExprs = [];
  const fakeEntry = {
    mainFrameId: 'frame-1',
    hasFrameTree: true,
    contextFrames: new Map([[1, { isDefault: true, type: 'default', frameId: 'frame-1' }]]),
    session: {
      closed: false,
      async send(method, params) {
        if (method === 'Runtime.evaluate') sentExprs.push(params.expression);
        return { result: { value: undefined } };
      },
    },
  };
  const fakeMetricsSecret = 'sk-metricsSecretLeak9876543210';
  const fakeTokenUrl = 'https://user:pass123@127.0.0.1:4321/api?token=topsecret999';
  const dispatcher = new RpcDispatcher({
    getCdp: () => null,
    telemetrySubsystem: {
      _customMetricsProvider: null,
      _telemetryInFlight: 0,
      isDisabled: () => false,
      beginActivity() { this._telemetryInFlight += 1; },
      endActivity() { this._telemetryInFlight -= 1; },
      releaseIdle() {},
      async ensureMetricsCollector() {
        return async () => {
          throw new Error(`Upstream failed at ${fakeTokenUrl} with Authorization: Bearer ${fakeMetricsSecret}`);
        };
      },
    },
  });
  await dispatcher.handleBindingCall(fakeEntry, {
    name: '__agPrismMetricsCall',
    payload: JSON.stringify({ id: 77, input: {} }),
    executionContextId: 1,
  });
  assert.equal(sentExprs.length, 1);
  assert.equal(sentExprs[0].includes(fakeMetricsSecret), false);
  assert.equal(sentExprs[0].includes('pass123'), false);
  assert.equal(sentExprs[0].includes('topsecret999'), false);
  let resolvedId = null;
  let resolvedPayload = null;
  vm.runInNewContext(sentExprs[0], {
    window: { __agPrismMetricsResolve(id, data) { resolvedId = id; resolvedPayload = data; } },
  });
  assert.equal(resolvedId, 77);
  assert.equal(resolvedPayload?.connection, 'offline');
  assert.ok(resolvedPayload.error.includes('https://***@'));
  assert.ok(resolvedPayload.error.includes('<REDACTED>'));
  assert.ok(resolvedPayload.error.includes('***REDACTED***'));
});

test('Session heal probe timeout 3x backoff, RelaunchGuard 5m throttle, readCliPollIntervalMs & multi-remote git hot-reload', async () => {
  // 1) Probe timeout 3x backoff
  const logs = [];
  const daemon = makeMinimalDaemon();
  daemon.log = (m) => logs.push(m);
  let shouldTimeout = true;
  let injectCount = 0;
  const { entry } = makeMockEntry({
    evalHandler: async (expr) => {
      if (expr === daemon.injectExpr) { injectCount += 1; return { status: 'ok' }; }
      if (shouldTimeout) throw new Error('CDP Runtime.evaluate timeout');
      return {
        ready: true, isHostDom: true, href: 'vscode-file://vscode-app/workbench.html', title: 'Antigravity',
        prismAttr: cdp.PLUGIN_VERSION, hasPrism: true, hasRepoBridge: true, hasThoughtBridge: true, hasUsageBridge: true, codeHash: daemon.codeHash,
      };
    },
  });
  daemon.sessionRegistry.sessions.set(entry.wsUrl, entry);

  const t1 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(t1.alive, true);
  assert.equal(t1.timedOut, true);
  assert.equal(entry.probeTimeoutStreak, 1);
  assert.equal((await daemon.verifyAndHealEntry(entry, false)).skipped, true);

  const t2 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(t2.alive, true);
  assert.equal(entry.probeTimeoutStreak, 2);
  assert.equal(injectCount, 0);

  shouldTimeout = false;
  const okRes = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(okRes.ready, true);
  assert.equal(entry.probeTimeoutStreak, 0);
  assert.equal(entry.probeTimeoutBackoffUntil, 0);

  shouldTimeout = true;
  await daemon.verifyAndHealEntry(entry, true);
  await daemon.verifyAndHealEntry(entry, true);
  const t3 = await daemon.verifyAndHealEntry(entry, true);
  assert.equal(t3.alive, false);
  assert.equal(entry.session.closed, true);
  assert.equal(daemon.sessionRegistry.sessions.has(entry.wsUrl), false);
  assert.ok(logs.some((l) => l.includes('Health probe timeout (1/3)')));
  assert.ok(logs.some((l) => l.includes('repeated probe timeouts')));

  // 2) RelaunchGuard 5-minute shortcut throttle across 20 ticks
  let syncCalls = 0;
  const rgLogs = [];
  const rg = new RelaunchGuard({
    rootDir: ROOT,
    noPortRelaunchThresholdMs: 8000,
    shortcutCheckIntervalMs: 300000,
    relaunchHooks: {
      syncShortcuts: async () => { syncCalls += 1; return { matched: 1, patched: [], skipped: [], alreadySet: ['a.lnk'] }; },
      detectHost: async () => null,
    },
    isRunning: () => true,
    hasLoopTimer: () => true,
    log: (m) => rgLogs.push(m),
  });
  for (let i = 0; i < 20; i += 1) {
    rg.resetShortcutBackoff('no-port');
    await rg.handleMissingCdpPort();
  }
  assert.equal(syncCalls, 1);
  assert.ok(rgLogs.filter((l) => l.includes('Reset shortcut backoff')).length <= 1);

  // 3) readCliPollIntervalMs bounds [500, 60000]
  const tmpPoll = makeTempDir('prism-poll-ms-');
  try {
    assert.equal(readCliPollIntervalMs(tmpPoll), undefined);
    fs.writeFileSync(path.join(tmpPoll, 'config.json'), JSON.stringify({ pollIntervalMs: 3500 }), 'utf8');
    assert.equal(readCliPollIntervalMs(tmpPoll), 3500);
    for (const bad of [100, 70000, 1200.5]) {
      fs.writeFileSync(path.join(tmpPoll, 'config.json'), JSON.stringify({ pollIntervalMs: bad }), 'utf8');
      assert.equal(readCliPollIntervalMs(tmpPoll), undefined);
    }
  } finally {
    fs.rmSync(tmpPoll, { recursive: true, force: true });
  }

  // 4) inspectGitRepoState & executeGitPullHotReload respect branch.<name>.remote
  const tmpGit = makeTempDir('prism-multi-remote-');
  const git = (cwd, ...args) => runGit(cwd, args);
  try {
    const originBare = path.join(tmpGit, 'origin.git');
    const forkBare = path.join(tmpGit, 'fork.git');
    const work = path.join(tmpGit, 'work');
    fs.mkdirSync(originBare);
    fs.mkdirSync(forkBare);
    fs.mkdirSync(work);
    git(originBare, 'init', '--bare');
    git(forkBare, 'init', '--bare');
    git(work, 'init', '-b', 'main');
    git(work, 'config', 'user.email', 'test@example.com');
    git(work, 'config', 'user.name', 'Test');
    fs.writeFileSync(path.join(work, 'a.txt'), 'v1\n', 'utf8');
    git(work, 'add', 'a.txt');
    git(work, 'commit', '-m', 'init');
    git(work, 'remote', 'add', 'origin', originBare);
    git(work, 'remote', 'add', 'fork', forkBare);
    git(work, 'push', '-u', 'origin', 'main');
    git(work, 'checkout', '-b', 'release/custom');
    git(work, 'push', '-u', 'fork', 'release/custom');

    const upd = {
      rootDir: work,
      resolveGitRepoDir: () => work,
      getCdp: () => ({ PLUGIN_VERSION: '1.0.9-oyatsu.1', SYNC_ROOT_FILES: [], SYNC_SUBDIRS: [], CHANNEL_REGISTRY: [] }),
      invokeRebuildBundle: () => {},
      getSessions: () => new Map(),
    };
    const st = await inspectGitRepoState(upd, { fetchRemote: true });
    assert.equal(st.branch, 'release/custom');
    assert.equal(st.remoteName, 'fork');
    assert.equal(st.remoteBranch, 'release/custom');
    assert.equal(st.behind, 0);

    const pullRes = await executeGitPullHotReload(upd, st, 'pull');
    assert.equal(pullRes.ok, true);
    assert.equal(pullRes.remoteName, 'fork');
  } finally {
    fs.rmSync(tmpGit, { recursive: true, force: true });
  }
});

// ============================================================================
// Part 2: Anti-Microstutter, Renderer RPC Perf & Telemetry Delta Protocol
// ============================================================================

test('Anti-microstutter 1: findAgentMgr 15s negative cache stops repeated Fiber BFS and invalidates early on route/container change', async () => {
  let fakeNow = 100000;
  let fiberVisits = 0;
  const fakeLs = {
    getUserStatus: async () => ({ userStatus: { email: 'perf@test.local' } }),
    getCascadeTrajectory: async () => ({ status: 1, numTotalSteps: 2, trajectory: { steps: [], generatorMetadata: [] } }),
  };

  let chain = { memoizedProps: {}, child: null, sibling: null };
  for (let i = 0; i < 1200; i += 1) {
    const next = chain;
    chain = {
      get memoizedProps() { fiberVisits += 1; return {}; },
      child: next,
      sibling: null,
    };
  }
  const rootFiber = { memoizedProps: { value: fakeLs }, child: chain, sibling: null };
  const fakeRoot = { __reactFiber$root: rootFiber };
  let activeConv = null;

  const sandbox = {
    Date: { now: () => fakeNow, parse: Date.parse },
    location: { pathname: `/c/${CID_1}`, hash: '' },
    document: {
      getElementById: (id) => (id === 'root' ? fakeRoot : null),
      querySelector: (sel) => (String(sel).includes('conversation-view') ? activeConv : null),
      querySelectorAll: () => [],
    },
    WeakRef: globalThis.WeakRef,
    Promise, Set, Object, Array, Number, String, Boolean,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  assert.equal((await vm.runInContext(buildRendererRpcExpression('Probe', {}), sandbox)).ok, true);
  fiberVisits = 0;

  const p1 = await vm.runInContext(buildRendererRpcCallExpression('PeekContextState', { cascadeId: CID_1 }), sandbox);
  assert.equal(p1.ok, true);
  const firstScanVisits = fiberVisits;
  assert.ok(firstScanVisits >= 1200);

  for (let i = 0; i < 5; i += 1) {
    fakeNow += 2000;
    assert.equal((await vm.runInContext(buildRendererRpcCallExpression('PeekContextState', { cascadeId: CID_1 }), sandbox)).ok, true);
  }
  assert.equal(fiberVisits, firstScanVisits);

  sandbox.location.pathname = `/c/${CID_2}`;
  await vm.runInContext(buildRendererRpcCallExpression('PeekContextState', { cascadeId: CID_2 }), sandbox);
  assert.ok(fiberVisits > firstScanVisits);
  const afterRouteVisits = fiberVisits;

  const lateAgentMgr = {
    peek: () => ({ getState: () => ({ status: 1, trajectorySlice: { totalStepsLength: 9 }, contextWindowUsage: { estimatedTokensUsed: 32000, maxContextTokens: 512000 } }) }),
    getAgentStates: () => new Map(),
  };
  activeConv = { getAttribute: (k) => (k === 'data-cascade-id' ? CID_2 : null) };
  rootFiber.sibling = { memoizedProps: { value: lateAgentMgr }, child: null, sibling: null };
  const pLate = await vm.runInContext(buildRendererRpcCallExpression('PeekContextState', { cascadeId: CID_2 }), sandbox);
  assert.equal(pLate.ok, true);
  assert.ok(fiberVisits > afterRouteVisits);
  assert.equal(pLate.data.stepCount, 9);
  assert.equal(pLate.data.contextWindowUsage.estimatedTokensUsed, 32000);

  vm.runInContext('delete globalThis.__agPrismAgentMgrRef', sandbox);
  rootFiber.sibling = null;
  await vm.runInContext(buildRendererRpcCallExpression('PeekContextState', { cascadeId: CID_2 }), sandbox);
  const beforeExpire = fiberVisits;
  fakeNow += 15001;
  await vm.runInContext(buildRendererRpcCallExpression('PeekContextState', { cascadeId: CID_2 }), sandbox);
  assert.ok(fiberVisits > beforeExpire);
});

test('Anti-microstutter 2: GetCascadeTrajectory incremental unchanged path skips projection clone & keeps MetricsStore compatible', async () => {
  let middleStepReads = 0;
  let stepStatus = 3;
  const rawSteps = [];
  for (let i = 0; i < 400; i += 1) {
    const idx = i;
    rawSteps.push({
      type: 1,
      get status() {
        if (idx > 0 && idx < 399) middleStepReads += 1;
        return stepStatus;
      },
      step: { case: 'plannerResponse', value: { response: `step-${idx}`, toolCalls: [] } },
      metadata: { createdAt: '2026-11-27T01:00:00.000Z', completedAt: '2026-11-27T01:00:01.000Z' },
    });
  }
  const fakeTraj = {
    status: 1,
    numTotalSteps: 400,
    numTotalGeneratorMetadata: 1,
    contextWindowUsage: { estimatedTokensUsed: 64000, maxContextTokens: 512000, lastStepIndex: 399 },
    trajectory: {
      cascadeId: CID_1,
      steps: rawSteps,
      generatorMetadata: [{ stepIndices: [399], chatModel: { model: 1, usage: { inputTokens: '50000', outputTokens: '2000' } } }],
    },
  };
  const fakeLs = {
    getUserStatus: async () => ({ userStatus: { email: 'inc@test.local' } }),
    getCascadeTrajectory: async () => fakeTraj,
  };
  const sandbox = {
    document: { getElementById: (id) => (id === 'root' ? { __reactFiber$1: { memoizedProps: { value: fakeLs }, child: null, sibling: null } } : null), querySelectorAll: () => [] },
    WeakRef: globalThis.WeakRef,
    Promise, Set, Object, Array, Number, String, Boolean, Date,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const fullRes = await vm.runInContext(buildRendererRpcExpression('GetCascadeTrajectory', { cascadeId: CID_1 }), sandbox);
  assert.equal(fullRes.ok, true);
  assert.equal(fullRes.data.unchanged, undefined);
  assert.equal(fullRes.data.trajectory.steps.length, 400);
  assert.ok(typeof fullRes.data.lastStepSig === 'string' && fullRes.data.lastStepSig.length > 0);
  assert.ok(middleStepReads >= 398);

  middleStepReads = 0;
  const incRes = await vm.runInContext(
    buildRendererRpcCallExpression('GetCascadeTrajectory', { cascadeId: CID_1, lastStepCount: 400, lastStepSig: fullRes.data.lastStepSig }),
    sandbox
  );
  assert.equal(incRes.ok, true);
  assert.equal(incRes.data.unchanged, true);
  assert.equal(incRes.data.trajectory, undefined);
  assert.equal(middleStepReads, 0);

  const normUnchanged = normalizeRendererTrajectory(incRes.data, CID_1);
  assert.equal(normUnchanged.unchanged, true);
  assert.equal(normUnchanged.numTotalSteps, 400);

  stepStatus = 2;
  const changedRes = await vm.runInContext(
    buildRendererRpcCallExpression('GetCascadeTrajectory', { cascadeId: CID_1, lastStepCount: 400, lastStepSig: fullRes.data.lastStepSig }),
    sandbox
  );
  assert.equal(changedRes.ok, true);
  assert.equal(changedRes.data.unchanged, undefined);
  assert.equal(changedRes.data.trajectory.steps.length, 400);

  const tmpDir = makeTempDir('prism-store-inc-');
  try {
    let trajCalls = 0;
    const capturedOpts = [];
    const fakeClient = {
      server: { port: 0, csrf: '', pid: 101, mode: 'renderer-proxy' },
      call: async () => ({}),
      discover: async () => ({ port: 0, csrf: '', pid: 101, mode: 'renderer-proxy' }),
      trajectory: async (_id, opts) => {
        trajCalls += 1;
        capturedOpts.push(opts);
        if (trajCalls === 1) {
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            numTotalSteps: 12,
            lastStepSig: 'sig-v1',
            contextWindowUsage: { estimatedTokensUsed: 48000, maxContextTokens: 512000 },
            trajectory: { cascadeId: CID_1, steps: [{ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: {} }], generatorMetadata: [] },
          };
        }
        return { unchanged: true, status: 'CASCADE_RUN_STATUS_IDLE', numTotalSteps: 12, lastStepSig: 'sig-v1' };
      },
      dispose() {},
    };
    const store = new MetricsStore(fakeClient, { dataDir: tmpDir, background: null, transcripts: null });
    const first = await store.session(CID_1, false);
    assert.ok(first);
    store.sessions.get(CID_1).updatedAt = 0;
    const second = await store.session(CID_1, false);
    assert.equal(trajCalls, 2);
    assert.equal(capturedOpts[1].lastStepCount, 12);
    assert.equal(capturedOpts[1].lastStepSig, 'sig-v1');
    assert.equal(second, first);
    store.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Anti-microstutter 3: telemetry-bar CSS hygiene, domBus adoption, includeConversations/includeQuota:false, snapshot caching, single-flight dedup & sync throw recovery', async () => {
  const barSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'pulse-dashboard', 'telemetry-bar.js'), 'utf8');
  assert.equal(barSrc.includes(':has('), false);
  assert.equal(barSrc.includes(':host-context('), false);
  assert.equal(/\.\s*innerHTML\b/.test(barSrc), false);
  assert.equal(barSrc.includes('will-change:transform'), false);

  const env = createTelemetryTestDom({ cascadeId: CID_1 });
  const domBusSubs = [];
  env.win.__agPrismDomBus = {
    subscribe(id, cb, opts) { domBusSubs.push({ id, cb, opts }); return () => {}; },
  };
  const metricInputs = [];
  env.win.__agPrismMetricsCall = (raw) => {
    const req = JSON.parse(raw);
    metricInputs.push(req.input);
    env.win.__agPrismMetricsResolve?.(req.id, {
      connection: 'live',
      transport: 'renderer-proxy',
      sig: 'abcd1234ef567890',
      quotaContext: 'account-a',
      groups: [],
      speed: { model: 'Gemini 4', tps: 42, cacheHitRate: 0.88, context: { usedTokens: 40000, maxTokens: 512000, usedFraction: 0.08 } },
    });
  };

  const ctl = telemetryBarMod.createTelemetryController({ win: env.win, doc: env.doc });
  try {
    ctl.sync({ telemetryModule: 'on', telemetryMetrics: 'speed,cache,tokens', language: 'en' });
    await new Promise((r) => setTimeout(r, 15));

    assert.ok(metricInputs.length >= 1);
    assert.equal(metricInputs.every((inp) => inp.includeConversations === false), true);
    assert.equal(metricInputs.every((inp) => inp.includeQuota === false), true);
    assert.equal(env.moRecords.some((mo) => mo.targets.some((t) => t.target === env.body)), false);
    assert.ok(domBusSubs.some((s) => s.id === 'telemetry-bar'));
    assert.equal(ctl.getLatestSnapshot()?.speed?.context?.usedTokens, 40000);
    const host = env.doc.getElementById('ag-prism-pulse-bar');
    assert.ok(host && host.hidden === false);

    // Backend store.snapshot + RpcDispatcher honor includeConversations: false
    const tmpStoreDir = makeTempDir('prism-inc-store-');
    try {
      const fakeStore = new MetricsStore(
        {
          call: async () => ({}),
          discover: async () => ({ port: 0, csrf: '', pid: 9, mode: 'renderer-proxy' }),
          trajectory: async () => ({ status: 1, numTotalSteps: 0, trajectory: { cascadeId: CID_1, steps: [], generatorMetadata: [] } }),
          dispose() {},
        },
        { dataDir: tmpStoreDir, background: null, transcripts: null }
      );
      fakeStore.serverPid = 9;
      fakeStore.quota = [];
      fakeStore.quotaAt = Date.now();
      fakeStore.summaries = Array.from({ length: 50 }, (_, i) => ({ id: `conv-${i}`, title: `Big Conversation ${i}` }));
      fakeStore.summariesAt = Date.now();
      const collapsedSnap = await fakeStore.snapshot({ conversationId: CID_1, includeConversations: false, selectLatest: false });
      const expandedSnap = await fakeStore.snapshot({ conversationId: CID_1, includeConversations: true, selectLatest: false });
      assert.deepEqual(collapsedSnap.conversations, []);
      assert.equal(expandedSnap.conversations.length, 50);
      fakeStore.dispose();
    } finally {
      fs.rmSync(tmpStoreDir, { recursive: true, force: true });
    }

    const sentExprs = [];
    const fakeEntry = {
      mainFrameId: 'F1',
      hasFrameTree: true,
      contextFrames: new Map([[1, { isDefault: true, type: 'default', frameId: 'F1' }]]),
      session: { closed: false, async send(m, p) { if (m === 'Runtime.evaluate') sentExprs.push(p.expression); return {}; } },
    };
    const dispatcher = new RpcDispatcher({
      telemetrySubsystem: {
        _customMetricsProvider: null,
        _telemetryInFlight: 0,
        isDisabled: () => false,
        beginActivity() { this._telemetryInFlight += 1; },
        endActivity() { this._telemetryInFlight -= 1; },
        releaseIdle() {},
        async ensureMetricsCollector(entry) {
          assert.equal(entry, fakeEntry);
          return async () => ({ connection: 'live', speed: null, groups: [], conversations: [{ id: 'a' }, { id: 'b' }] });
        },
      },
    });
    await dispatcher.handleBindingCall(fakeEntry, {
      name: '__agPrismMetricsCall',
      payload: JSON.stringify({ id: 101, input: { includeConversations: false } }),
      executionContextId: 1,
    });
    let rpcPayload = null;
    vm.runInNewContext(sentExprs[0], { window: { __agPrismMetricsResolve: (_id, d) => { rpcPayload = d; } } });
    assert.deepEqual(JSON.parse(JSON.stringify(rpcPayload.conversations)), []);

    // Switching telemetryModule to off removes bar cleanly
    ctl.sync({ telemetryModule: 'off' });
    assert.equal(env.doc.getElementById('ag-prism-pulse-bar'), null);
  } finally {
    ctl.destroy();
  }

  // Single-flight deduplication + synchronous RPC throw recovery
  const env2 = createTelemetryTestDom({ cascadeId: CID_1 });
  let cdpCalls = 0;
  const pendingResolvers = [];
  env2.win.__agPrismMetricsCall = (raw) => {
    cdpCalls += 1;
    const req = JSON.parse(raw);
    pendingResolvers.push(() => {
      env2.win.__agPrismMetricsResolve?.(req.id, {
        connection: 'live',
        groups: [],
        speed: { model: 'Gemini 4', tps: 55.5, context: { usedTokens: 60000, maxTokens: 512000, usedFraction: 0.12 } },
      });
    });
  };
  const ctl2 = telemetryBarMod.createTelemetryController({ win: env2.win, doc: env2.doc });
  try {
    ctl2.sync({ telemetryModule: 'on' });
    assert.equal(cdpCalls, 1);
    pendingResolvers.shift()();
    await new Promise((r) => setTimeout(r, 10));

    cdpCalls = 0;
    const p1 = ctl2.refresh();
    const p2 = ctl2.refresh();
    assert.equal(cdpCalls, 1);
    pendingResolvers.shift()();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1, r2);
    assert.equal(r1.speed.tps, 55.5);

    const origResolve = env2.win.__agPrismMetricsResolve;
    env2.win.__agPrismMetricsCall = () => { throw new Error('sync bridge failure'); };
    const afterThrow = await ctl2.refresh();
    assert.equal(afterThrow.speed.tps, 55.5);
    assert.equal(env2.win.__agPrismMetricsResolve, origResolve);

    env2.win.__agPrismMetricsCall = (raw) => {
      const req = JSON.parse(raw);
      env2.win.__agPrismMetricsResolve?.(req.id, {
        connection: 'live',
        groups: [],
        speed: { model: 'Gemini 4', tps: 61.2, context: { usedTokens: 70000, maxTokens: 512000, usedFraction: 0.14 } },
      });
    };
    const recovered = await ctl2.refresh();
    assert.equal(recovered.connection, 'live');
    assert.equal(recovered.speed.tps, 61.2);
  } finally {
    ctl2.destroy();
  }
});

test('Anti-microstutter 4: inline-diff LRU 128 + 2.5s repo status dedup, telemetry-cache 0-JSON.stringify diff, DaemonLogger async buffer & 56ms thought-stream coalescing', async () => {
  // 4a. inline-diff LRU & repo git status dedup
  const repoDir = initTempGitRepo('prism-idiff-ttl-');
  try {
    const files = ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'].map((name) => path.join(repoDir, name));
    for (const f of files) fs.writeFileSync(f, `export const v = "${path.basename(f)}";\n`, 'utf8');
    runGit(repoDir, ['add', '.']);
    runGit(repoDir, ['commit', '-m', 'init']);
    const past = new Date(Date.now() - 5000);
    for (const f of files) fs.utimesSync(f, past, past);

    clearInlineDiffCaches();
    assert.equal(getInlineDiffStats().cacheMax, 128);

    const results = await Promise.all(files.slice(0, 4).map((f) => readSafeInlineDiff(f)));
    for (const res of results) {
      assert.equal(res.ok, true);
      assert.equal(res.mode, 'snapshot');
    }
    const afterBurst = getInlineDiffStats();
    assert.equal(afterBurst.gitExecCount, 1);
    assert.ok(afterBurst.statusInFlightDedups + afterBurst.statusCacheHits >= 3);

    const fifth = await readSafeInlineDiff(files[4]);
    assert.equal(fifth.ok, true);
    assert.equal(fifth.mode, 'snapshot');
    const afterFifth = getInlineDiffStats();
    assert.equal(afterFifth.gitExecCount, 1);
    assert.ok(afterFifth.rootCacheHits >= 1 && afterFifth.statusCacheHits >= 1);

    await new Promise((r) => setTimeout(r, 25));
    const freshFile = path.join(repoDir, 'brand-new.js');
    fs.writeFileSync(freshFile, 'export const fresh = true;\n', 'utf8');
    const freshRes = await readSafeInlineDiff(freshFile);
    assert.equal(freshRes.ok, true);
    assert.equal(freshRes.mode, 'new-file');
  } finally {
    clearInlineDiffCaches();
    fs.rmSync(repoDir, { recursive: true, force: true });
  }

  // 4b. telemetry-cache 0-JSON.stringify diff, DaemonLogger async buffer & 56ms thought-stream coalescing
  const tmpDir = makeTempDir('prism-microstutter-misc-');
  const origStringify = JSON.stringify;
  const origAppendSync = fs.appendFileSync;
  try {
    const tel = {
      _usageCacheFile: path.join(tmpDir, 'usage-cache.json'),
      _usageDiskCache: new Map(),
      _usageCacheDirty: false,
      _usageCacheTimer: null,
    };
    const mkRec = (outTok) => ({
      cascadeId: CID_1,
      stepCount: 8,
      lastModifiedSec: 1763625000,
      calls: 2,
      days: { '2026-11-27': { calls: 2, total: 1000 + outTok, models: { gemini: { input: 1000, output: outTok } } } },
    });
    putUsageDiskCache(tel, CID_1, 8, 1763625000, mkRec(500), 'local');
    tel._usageCacheDirty = false;
    if (tel._usageCacheTimer) { clearTimeout(tel._usageCacheTimer); tel._usageCacheTimer = null; }

    let stringifyCalls = 0;
    JSON.stringify = (...args) => { stringifyCalls += 1; return origStringify(...args); };
    putUsageDiskCache(tel, CID_1, 8, 1763625000, mkRec(500), 'local');
    assert.equal(stringifyCalls, 0);
    assert.equal(tel._usageCacheDirty, false);

    const deepChanged = mkRec(500);
    deepChanged.days['2026-11-27'].models.gemini.output = 501;
    deepChanged.days['2026-11-27'].models.gemini.input = 999;
    putUsageDiskCache(tel, CID_1, 8, 1763625000, deepChanged, 'local');
    assert.equal(stringifyCalls, 0);
    assert.equal(tel._usageCacheDirty, true);
    if (tel._usageCacheTimer) { clearTimeout(tel._usageCacheTimer); tel._usageCacheTimer = null; }
    JSON.stringify = origStringify;

    const logFile = path.join(tmpDir, 'daemon.log');
    let appendSyncCalls = 0;
    fs.appendFileSync = (...args) => { appendSyncCalls += 1; return origAppendSync(...args); };
    const logger = new DaemonLogger({ logFile, silent: false });
    logger.log('[boot] daemon initialized');
    appendSyncCalls = 0;
    await new Promise((r) => setTimeout(r, 70));
    logger.log('[i] normal non-burst heartbeat 1');
    await new Promise((r) => setTimeout(r, 70));
    logger.log('[i] normal non-burst heartbeat 2');
    assert.equal(appendSyncCalls, 0);
    await logger.flushAsync();
    const afterAsync = fs.readFileSync(logFile, 'utf8');
    assert.ok(afterAsync.includes('normal non-burst heartbeat 1') && afterAsync.includes('normal non-burst heartbeat 2'));

    logger.log('[i] buffered before exit');
    assert.equal(appendSyncCalls, 0);
    logger.flush();
    assert.equal(appendSyncCalls, 1);
    assert.ok(fs.readFileSync(logFile, 'utf8').includes('buffered before exit'));

    logger.log('[!] fatal crash line');
    assert.equal(appendSyncCalls, 2);
    assert.ok(fs.readFileSync(logFile, 'utf8').includes('fatal crash line'));
    fs.appendFileSync = origAppendSync;

    // 56ms thought-stream coalescing (deterministic virtual clock)
    const chunkExprs = [];
    const entry = {
      mainFrameId: 'F1',
      hasFrameTree: true,
      contextFrames: new Map([[1, { isDefault: true, type: 'default', frameId: 'F1' }]]),
      session: {
        closed: false,
        async send(method, params) {
          if (method === 'Runtime.evaluate') chunkExprs.push(params.expression);
          return {};
        },
      },
    };
    let fakeNow = 1000;
    let nextTimerId = 1;
    const virtualTimers = new Map();
    const virtualClock = {
      now: () => fakeNow,
      setTimeout: (fn, ms) => {
        const id = nextTimerId++;
        virtualTimers.set(id, { fn, due: fakeNow + Math.max(0, Number(ms) || 0) });
        return id;
      },
      clearTimeout: (id) => { virtualTimers.delete(id); },
    };
    const drainMicrotasks = async () => { await Promise.resolve(); await Promise.resolve(); };
    const advanceClock = async (deltaMs) => {
      const target = fakeNow + deltaMs;
      while (true) {
        let next = null;
        for (const [id, item] of virtualTimers.entries()) {
          if (item.due <= target && (!next || item.due < next.item.due)) next = { id, item };
        }
        if (!next) break;
        virtualTimers.delete(next.id);
        fakeNow = next.item.due;
        next.item.fn();
        await drainMicrotasks();
      }
      fakeNow = target;
    };
    const countChunks = () => chunkExprs.filter((e) => e.includes('__agPrismThoughtOnChunk')).length;
    const dispatcher = new RpcDispatcher({
      clock: virtualClock,
      channelOrchestrator: {
        async ensureThoughtService() {
          return {
            async translateThought({ onPartial }) {
              const tokens = ['A', 'AB', 'ABC', 'ABCD', 'ABCDE', 'ABCDEF', 'ABCDEFG', 'ABCDEFGH'];
              for (let i = 0; i < tokens.length; i++) {
                if (i > 0) await advanceClock(5);
                onPartial(tokens[i]);
                await drainMicrotasks();
              }
              assert.equal(countChunks(), 1);
              await advanceClock(20);
              assert.equal(countChunks(), 1);
              await advanceClock(1);
              assert.equal(countChunks(), 2);
              await advanceClock(130);
              onPartial('ABCDEFGHIJ');
              await drainMicrotasks();
              assert.equal(countChunks(), 3);
              return { ok: true, translated: 'ABCDEFGHIJ' };
            },
          };
        },
      },
    });
    await dispatcher.handleBindingCall(entry, {
      name: '__agPrismThoughtCall',
      payload: JSON.stringify({ id: 7, action: 'translate-stream', input: { text: 'hello' } }),
      executionContextId: 1,
    });
    const onChunkExprs = chunkExprs.filter((e) => e.includes('__agPrismThoughtOnChunk'));
    assert.equal(onChunkExprs.length, 3);
    assert.equal(virtualTimers.size, 0);
    let acc = '';
    for (const expr of onChunkExprs) {
      vm.runInNewContext(expr, {
        window: {
          __agPrismThoughtOnChunk(_id, frame) {
            if (typeof frame === 'string') acc = frame;
            else if (frame && typeof frame.a === 'string') acc = acc.slice(0, frame.o) + frame.a;
          },
        },
      });
    }
    assert.equal(acc, 'ABCDEFGHIJ');
  } finally {
    JSON.stringify = origStringify;
    fs.appendFileSync = origAppendSync;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Metrics delta protocol: SHA-256 16-hex sig, {unchanged:true} wire compression, quotaContext isolation & client incremental trajectory passthrough', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'metrics-delta.mjs'), 'utf8');
  assert.equal(/createHash\(\s*['"]sha1['"]\s*\)/i.test(src), false);
  assert.equal(/createHash\(\s*['"]sha256['"]\s*\)/.test(src), true);

  const baseSnap = {
    connection: 'live',
    transport: 'renderer-proxy',
    serverTime: 1000,
    groups: [{ id: 'gemini', name: 'Gemini', windows: { '5h': { remainingFraction: 0.82, available: true, resetAt: '2026-11-28T00:00:00Z' } } }],
    speed: {
      model: 'Gemini 4 Carbon',
      tps: 68.4,
      latestTps: 71.2,
      ttftSeconds: 0.42,
      rounds: 7,
      cacheHitRate: 0.91,
      context: { model: 'Gemini 4 Carbon', usedTokens: 96000, maxTokens: 512000, usedFraction: 0.1875, sampledAt: 1700000000000 },
    },
    conversations: Array.from({ length: 60 }, (_, i) => ({ id: `conv-${i}`, title: 'Padding '.repeat(12), steps: 10 + i })),
  };
  const sameSnapNewTime = { ...baseSnap, serverTime: 999999 };
  const changedSnap = {
    ...baseSnap,
    speed: { ...baseSnap.speed, context: { ...baseSnap.speed.context, usedTokens: 104000, usedFraction: 0.203125 } },
  };
  const sig1 = computeMetricsSnapshotSig(baseSnap, false);
  assert.equal(sig1, computeMetricsSnapshotSig(sameSnapNewTime, false));
  assert.notEqual(sig1, computeMetricsSnapshotSig(changedSnap, false));

  // Exact SHA-256 contract + includeConversations isolation
  const minSnap = {
    connection: 'live',
    transport: 'renderer-proxy',
    serverTime: 123456,
    groups: [],
    speed: null,
    conversations: [{ id: 'c1', modifiedAt: '2026-11-28T00:00:00Z', stepCount: 3, status: 'done', title: 'Test' }],
  };
  const sigWithConv = computeMetricsSnapshotSig(minSnap, { includeConversations: true });
  const sigNoConv = computeMetricsSnapshotSig(minSnap, { includeConversations: false });
  assert.match(sigWithConv, /^[0-9a-f]{16}$/);
  assert.match(sigNoConv, /^[0-9a-f]{16}$/);
  assert.notEqual(sigWithConv, sigNoConv);
  const expectedCore = { c: 'live', tr: 'renderer-proxy', e: null, se: null, pe: null, qAt: null, col: null, g: [], s: null, cv: 0 };
  assert.equal(sigNoConv, crypto.createHash('sha256').update(JSON.stringify(expectedCore)).digest('hex').slice(0, 16));
  assert.equal(computeMetricsSnapshotSig(null), '');

  // quotaContext isolation
  const qcSnap = { groups: [], quotaContext: 'account-a' };
  const qcFirst = buildMetricsBindingReply(qcSnap, { lastSig: '' });
  const qcReq = { lastSig: qcFirst.sig, quotaContext: qcSnap.quotaContext };
  assert.equal(buildMetricsBindingReply(qcSnap, qcReq).unchanged, true);
  assert.equal(buildMetricsBindingReply(qcSnap, { ...qcReq, quotaContext: 'account-b' }).unchanged, undefined);
  assert.notEqual(buildMetricsBindingReply({ ...qcSnap, quotaContext: 'account-b' }, qcReq).sig, qcFirst.sig);

  // Legacy caller without lastSig gets full payload
  const legacyReply = buildMetricsBindingReply(baseSnap, { includeConversations: true });
  assert.equal(legacyReply.unchanged, undefined);
  assert.equal(legacyReply.sig, undefined);
  assert.equal(legacyReply.conversations.length, 60);

  // RpcDispatcher delta wire test
  let currentSnap = baseSnap;
  const sentExprs = [];
  const dispatcher = new RpcDispatcher({
    telemetrySubsystem: {
      _customMetricsProvider: true,
      _telemetryInFlight: 0,
      isDisabled: () => false,
      beginActivity() {},
      endActivity() {},
      releaseIdle() {},
      ensureMetricsCollector: async () => async () => currentSnap,
    },
  });
  const entry = {
    mainFrameId: 'F1',
    hasFrameTree: true,
    contextFrames: new Map([[1, { isDefault: true, type: 'default', frameId: 'F1' }]]),
    session: { closed: false, async send(m, p) { if (m === 'Runtime.evaluate') sentExprs.push(p.expression); return {}; } },
  };
  await dispatcher.handleBindingCall(entry, {
    name: '__agPrismMetricsCall',
    payload: JSON.stringify({ id: 201, input: { conversationId: CID_1, includeConversations: true, lastSig: '' } }),
    executionContextId: 1,
  });
  let firstPayload = null;
  vm.runInNewContext(sentExprs[0], { window: { __agPrismMetricsResolve: (_id, d) => { firstPayload = d; } } });
  assert.ok(typeof firstPayload.sig === 'string' && firstPayload.sig.length === 16);
  assert.ok(sentExprs[0].length > 5000);

  currentSnap = sameSnapNewTime;
  await dispatcher.handleBindingCall(entry, {
    name: '__agPrismMetricsCall',
    payload: JSON.stringify({ id: 202, input: { conversationId: CID_1, includeConversations: true, lastSig: firstPayload.sig } }),
    executionContextId: 1,
  });
  assert.ok(sentExprs[1].length < 180);
  assert.equal(sentExprs[1].includes('JSON.parse'), false);
  let deltaPayload = null;
  vm.runInNewContext(sentExprs[1], { window: { __agPrismMetricsResolve: (_id, d) => { deltaPayload = d; } } });
  assert.equal(deltaPayload.unchanged, true);
  assert.equal(deltaPayload.sig, firstPayload.sig);
  assert.equal(deltaPayload.transport, 'renderer-proxy');

  currentSnap = changedSnap;
  await dispatcher.handleBindingCall(entry, {
    name: '__agPrismMetricsCall',
    payload: JSON.stringify({ id: 203, input: { conversationId: CID_1, includeConversations: true, lastSig: firstPayload.sig } }),
    executionContextId: 1,
  });
  let updatedPayload = null;
  vm.runInNewContext(sentExprs[2], { window: { __agPrismMetricsResolve: (_id, d) => { updatedPayload = d; } } });
  assert.equal(updatedPayload.unchanged, undefined);
  assert.equal(updatedPayload.speed.context.usedTokens, 104000);
  assert.notEqual(updatedPayload.sig, firstPayload.sig);

  // client.mjs forwards lastStepCount & lastStepSig to GetCascadeTrajectory proxy RPC
  const rpcCalls = [];
  const client = new AntigravityClient();
  client.setRendererRpc(async (action, payload) => {
    rpcCalls.push({ action, payload });
    return { ok: true, unchanged: true, stepCount: payload.lastStepCount, lastStepSig: payload.lastStepSig };
  });
  client.server = { mode: 'renderer-proxy', pid: 0 };
  client.discoveredAt = Date.now();
  const trajRes = await client.trajectory(CID_1, { lastStepCount: 42, lastStepSig: 'sig-42' });
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].action, 'GetCascadeTrajectory');
  assert.equal(rpcCalls[0].payload.lastStepCount, 42);
  assert.equal(rpcCalls[0].payload.lastStepSig, 'sig-42');
  assert.equal(trajRes.unchanged, true);
});

test('Renderer RPC adapter: versioned dispatcher cache shrinks hot CDP payload >99%, enforces allowlist/GUID, uses O(1) BFS & self-heals', async () => {
  const fullProbeExpr = buildRendererRpcExpression('Probe', {});
  const fastProbeExpr = buildRendererRpcCallExpression('Probe', {});
  const fullBytes = Buffer.byteLength(fullProbeExpr, 'utf8');
  const fastBytes = Buffer.byteLength(fastProbeExpr, 'utf8');

  assert.match(RENDERER_RPC_DISPATCHER_VERSION, /^[0-9a-f]{12}$/);
  assert.ok(fullBytes > 30000);
  assert.ok(fastBytes < 350);
  assert.ok(fastBytes / fullBytes < 0.01);
  assert.equal(fullProbeExpr.includes('q.shift()'), false);

  assert.throws(() => buildRendererRpcCallExpression('SendUserCascadeMessage', {}), /Unsupported renderer RPC/);
  assert.throws(() => buildRendererRpcCallExpression('GetCascadeTrajectory', { cascadeId: '../evil' }), /Invalid cascadeId/);
  assert.throws(() => buildRendererRpcCallExpression('PeekContextState', { cascadeId: "');alert(1)//" }), /Invalid cascadeId/);

  const fakeLs = {
    getUserStatus: async () => ({ userStatus: { email: 'rpc@test.local' } }),
    getCascadeTrajectory: async () => ({ status: 1, numTotalSteps: 2, trajectory: { steps: [], generatorMetadata: [] } }),
  };
  const fakeAgentMgr = {
    peek: () => ({ getState: () => ({ status: 1, trajectorySlice: { totalStepsLength: 2 } }) }),
    getAgentStates: () => new Map(),
  };
  let leaf = { memoizedProps: { value: fakeLs }, child: null, sibling: { memoizedProps: { value: fakeAgentMgr }, child: null, sibling: null } };
  for (let i = 0; i < 25; i += 1) {
    leaf = { memoizedProps: {}, child: leaf, sibling: { memoizedProps: {}, child: null, sibling: null } };
  }
  const fakeRoot = { __reactFiber$deep: leaf };

  let busyQsCalls = 0;
  let busyQsaCalls = 0;
  let busyMode = 'idle';
  const hiddenBusyEl = { hidden: true, style: { display: 'none' } };
  const visibleBusyEl = { hidden: false, style: {} };

  const vmSandbox = {
    document: {
      getElementById: (id) => (id === 'root' ? fakeRoot : null),
      querySelector: (sel) => {
        if (String(sel || '').includes('data-ag-sub-running')) {
          busyQsCalls += 1;
          if (busyMode === 'idle') return null;
          if (busyMode === 'first-visible') return visibleBusyEl;
          if (busyMode === 'second-visible') return hiddenBusyEl;
        }
        return null;
      },
      querySelectorAll: (sel) => {
        if (String(sel || '').includes('data-ag-sub-running')) {
          busyQsaCalls += 1;
          if (busyMode === 'second-visible') return [hiddenBusyEl, visibleBusyEl];
        }
        return [];
      },
    },
    WeakRef: globalThis.WeakRef,
    Promise,
  };
  vmSandbox.window = vmSandbox;
  vmSandbox.globalThis = vmSandbox;
  vm.createContext(vmSandbox);

  assert.deepEqual(JSON.parse(JSON.stringify(await vm.runInContext(fastProbeExpr, vmSandbox))), { ok: false, needInstall: true });
  assert.deepEqual(JSON.parse(JSON.stringify(await vm.runInContext(fullProbeExpr, vmSandbox))), { ok: true, data: { available: true } });
  assert.equal(vmSandbox.__agPrismRendererRpc.__v, RENDERER_RPC_DISPATCHER_VERSION);
  assert.equal(Object.keys(vmSandbox).includes('__agPrismRendererRpc'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(await vm.runInContext(fastProbeExpr, vmSandbox))), { ok: true, data: { available: true } });

  busyQsCalls = 0;
  busyQsaCalls = 0;
  busyMode = 'idle';
  const idleRes = await vm.runInContext(buildRendererRpcCallExpression('CheckHostIdleState', {}), vmSandbox);
  assert.equal(idleRes.data.idle, true);
  assert.equal(busyQsCalls, 1);
  assert.equal(busyQsaCalls, 0);

  busyQsCalls = 0;
  busyQsaCalls = 0;
  busyMode = 'second-visible';
  const busyRes = await vm.runInContext(buildRendererRpcCallExpression('CheckHostIdleState', {}), vmSandbox);
  assert.equal(busyRes.data.idle, false);
  assert.equal(busyRes.data.domBusy, true);
  assert.equal(busyQsCalls, 1);
  assert.equal(busyQsaCalls, 1);

  const sentExprs = [];
  const mockEntry = {
    sidebarDocument: 0,
    _rendererRpcInstalledDocGen: -1,
    session: {
      closed: false,
      async evaluate(expr) { sentExprs.push(expr); return vm.runInContext(expr, vmSandbox); },
      async send(method, params) {
        if (method === 'Runtime.evaluate') {
          sentExprs.push(params.expression);
          return { result: { value: await vm.runInContext(params.expression, vmSandbox) } };
        }
        return {};
      },
    },
  };

  vm.runInContext('delete globalThis.__agPrismRendererRpc', vmSandbox);
  assert.equal((await evalRendererRpcOnEntry(mockEntry, 'Probe', {}, 2000)).ok, true);
  assert.equal((await evalRendererRpcOnEntry(mockEntry, 'Probe', {}, 2000)).ok, true);
  assert.ok(sentExprs[0].length > 30000 && sentExprs[1].length < 350);

  vm.runInContext('delete globalThis.__agPrismRendererRpc', vmSandbox);
  assert.equal((await evalRendererRpcOnEntry(mockEntry, 'Probe', {}, 2000, { useSend: true })).ok, true);
  assert.ok(sentExprs[2].length < 350 && sentExprs[3].length > 30000);

  vm.runInContext('globalThis.__agPrismRendererRpc.__v = "outdated0000"', vmSandbox);
  assert.equal((await evalRendererRpcOnEntry(mockEntry, 'Probe', {}, 2000)).ok, true);
  assert.ok(sentExprs[4].length < 350 && sentExprs[5].length > 30000);
  assert.equal(vmSandbox.__agPrismRendererRpc.__v, RENDERER_RPC_DISPATCHER_VERSION);

  mockEntry.sidebarDocument = 1;
  assert.equal((await evalRendererRpcOnEntry(mockEntry, 'Probe', {}, 2000)).ok, true);
  assert.equal((await evalRendererRpcOnEntry(mockEntry, 'Probe', {}, 2000)).ok, true);
  assert.ok(sentExprs[6].length > 30000 && sentExprs[7].length < 350);
});

test('Daemon RPC fast-path: >4 KiB payloads wrap with JSON.parse, <=4 KiB stay literal & inject.js parity preserved', async () => {
  assert.equal(formatJsonArgForEval({ ok: true, note: 'small' }).includes('JSON.parse('), false);

  const bigObj = { ok: true, html: '</script><img src=x>', sep: '\u2028\u2029', pad: 'x'.repeat(5000) };
  const bigExpr = formatJsonArgForEval(bigObj);
  assert.ok(bigExpr.startsWith('JSON.parse('));
  assert.equal(bigExpr.includes('</script>'), false);
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInNewContext(`(${bigExpr})`, {}))), bigObj);

  const daemon = new PrismDaemon({
    rootDir: ROOT,
    bundleCachePath: false,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    silent: true,
  });
  try {
    const sentParams = [];
    const bindingEntry = {
      wsUrl: 'ws://127.0.0.1:9999/page/bind',
      pageId: 'page-bind',
      mainFrameId: 'F1',
      sidebarHostVerified: true,
      sidebarDocument: 0,
      sidebarVerifiedDocument: 0,
      sidebarHostContextId: 1,
      contextFrames: new Map([[1, { frameId: 'F1', isDefault: true, type: 'default', docGen: 0 }]]),
      session: {
        closed: false,
        async send(method, params) {
          if (method === 'Runtime.evaluate') sentParams.push(params);
          return { result: { value: true } };
        },
      },
    };
    const bigMetrics = { connection: 'live', speed: { note: 'm'.repeat(6000) }, groups: [] };
    daemon._customMetricsProvider = async () => bigMetrics;
    await daemon.handleBindingCall(bindingEntry, {
      name: '__agPrismMetricsCall',
      payload: JSON.stringify({ id: 9, input: {} }),
      executionContextId: 1,
    });
    assert.equal(sentParams.length, 1);
    assert.equal(sentParams[0].returnByValue, false);
    assert.equal(sentParams[0].awaitPromise, false);
    assert.ok(sentParams[0].expression.endsWith(';void 0'));
    assert.ok(sentParams[0].expression.includes('JSON.parse('));
    let gotMetrics = null;
    vm.runInNewContext(sentParams[0].expression, { window: { __agPrismMetricsResolve: (_id, data) => { gotMetrics = data; } } });
    assert.deepEqual(JSON.parse(JSON.stringify(gotMetrics)), bigMetrics);

    const injectSrc = fs.readFileSync(path.join(ROOT, 'inject.js'), 'utf8');
    assert.ok(injectSrc.includes('formatJsonArgForEval'));
    assert.ok(injectSrc.includes('window.__agPrismInlineDiffResolve?.(${reqId}, ${formatJsonArgForEval(resp)})'));
  } finally {
    await daemon.stop(false, { skipAutoArchive: true });
  }
});

test('Async atomic write, usage disk cache epoch preemption, mid-flight dirty drain, Redteam P2-3/P2-4 TOCTOU & 0o700 telemetry dir mode', async () => {
  const tmpDir = makeTempDir('prism-async-atomic-');
  const origChmod = fs.promises.chmod;
  const origMkdirSync = fs.mkdirSync;
  try {
    // 1) writeFileAtomicAsync rejects symlink target
    const realFile = path.join(tmpDir, 'real.json');
    const linkFile = path.join(tmpDir, 'link.json');
    fs.writeFileSync(realFile, '{}', 'utf8');
    let symlinkCreated = false;
    try { fs.symlinkSync(realFile, linkFile); symlinkCreated = true; } catch {}
    if (symlinkCreated) {
      await assert.rejects(() => writeFileAtomicAsync(linkFile, '{"a":1}', { mode: 0o600 }), /Refusing symbolic link/);
    }

    // 2) P2-4: resolveTelemetryDataDir passes { recursive: true, mode: 0o700 }
    const telCacheSrc = fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'telemetry-cache.mjs'), 'utf8');
    assert.ok(/resolveTelemetryDataDir[\s\S]*?fs\.mkdirSync\s*\(\s*dir\s*,\s*\{\s*recursive:\s*true\s*,\s*mode:\s*0o700\s*\}\s*\)/.test(telCacheSrc));
    const mkdirCalls = [];
    fs.mkdirSync = (p, opts) => { mkdirCalls.push({ p: String(p), opts }); return origMkdirSync.call(fs, p, opts); };

    const usageCachePath = path.join(tmpDir, 'usage-cache.json');
    const daemon = new PrismDaemon({
      rootDir: ROOT,
      usageCachePath,
      bundleCachePath: false,
      enableAutoUpdateTimer: false,
      enableStorageGuardTimer: false,
      silent: true,
    });
    const mkPauseChmod = () => {
      let release = null;
      let reached = null;
      const paused = new Promise((r) => { reached = r; });
      let arm = true;
      fs.promises.chmod = async (target, mode) => {
        if (arm && String(target).includes('usage-cache.json') && String(target).endsWith('.tmp')) {
          arm = false;
          reached();
          await new Promise((r) => { release = r; });
        }
        return origChmod.call(fs.promises, target, mode);
      };
      return { paused, release: () => release?.() };
    };
    try {
      const dataDir = daemon._resolveTelemetryDataDir();
      const matchedCall = mkdirCalls.find((c) => c.p === dataDir);
      assert.ok(matchedCall);
      assert.deepEqual(matchedCall.opts, { recursive: true, mode: 0o700 });
      fs.mkdirSync = origMkdirSync;

      const putStep = (n) => daemon._putUsageDiskCache(
        CID_1, n, 1763620000 + n,
        { cascadeId: CID_1, stepCount: n, lastModifiedSec: 1763620000 + n, days: { '2026-11-27': { calls: 1, total: n * 100 } } },
        'local'
      );

      putStep(5);
      await daemon._flushUsageDiskCacheAsync();
      assert.equal(JSON.parse(fs.readFileSync(usageCachePath, 'utf8')).scopes.local[CID_1].stepCount, 5);

      // Sync flush preempts paused stale async flush
      const p1 = mkPauseChmod();
      putStep(10);
      const staleAsync = daemon._flushUsageDiskCacheAsync();
      await p1.paused;
      putStep(99);
      daemon._flushUsageDiskCache();
      assert.equal(JSON.parse(fs.readFileSync(usageCachePath, 'utf8')).scopes.local[CID_1].stepCount, 99);
      p1.release();
      await staleAsync;
      assert.equal(JSON.parse(fs.readFileSync(usageCachePath, 'utf8')).scopes.local[CID_1].stepCount, 99);
      assert.equal(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')).length, 0);

      // Mid-flight dirty write drains cleanly
      const p2 = mkPauseChmod();
      putStep(101);
      const firstFlush = daemon._flushUsageDiskCacheAsync();
      await p2.paused;
      putStep(202);
      assert.equal(daemon._flushUsageDiskCacheAsync(), firstFlush);
      p2.release();
      await firstFlush;
      while (daemon._usageCacheFlushPromise) await daemon._usageCacheFlushPromise;
      assert.equal(daemon._usageCacheDirty, false);
      assert.equal(JSON.parse(fs.readFileSync(usageCachePath, 'utf8')).scopes.local[CID_1].stepCount, 202);

      // P2-3: soft releaseIdleTelemetry defers while async flush in flight; force preempts via flushGen
      const p3 = mkPauseChmod();
      let disposed = false;
      daemon._lazyStore = { dispose() { disposed = true; }, background: { active: false } };
      daemon._lastTelemetryActivityAt = Date.now() - 300000;
      putStep(7);
      const stalePromise = daemon._flushUsageDiskCacheAsync();
      await p3.paused;
      const genDuringAsync = daemon._usageCacheFlushGen;
      assert.ok(genDuringAsync >= 1);
      assert.equal(daemon._releaseIdleTelemetry(false), false);
      assert.equal(disposed, false);

      putStep(88);
      assert.equal(daemon._releaseIdleTelemetry(true), true);
      assert.equal(disposed, true);
      assert.ok(daemon._usageCacheFlushGen > genDuringAsync);
      assert.equal(daemon._usageCacheFlushPromise, null);
      assert.equal(JSON.parse(fs.readFileSync(usageCachePath, 'utf8')).scopes.local[CID_1].stepCount, 88);
      p3.release();
      await stalePromise;
      await daemon.telemetrySubsystem.waitPendingUsageFlush();
      assert.equal(JSON.parse(fs.readFileSync(usageCachePath, 'utf8')).scopes.local[CID_1].stepCount, 88);
      assert.equal(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')).length, 0);

      // Null-cache sync flush still bumps flushGen to abort in-flight async write
      const p4 = mkPauseChmod();
      putStep(12);
      const stalePromise2 = daemon._flushUsageDiskCacheAsync();
      await p4.paused;
      const genBeforeNull = daemon._usageCacheFlushGen;
      daemon._usageDiskCache = null;
      daemon._flushUsageDiskCache();
      assert.ok(daemon._usageCacheFlushGen > genBeforeNull);
      assert.equal(daemon._usageCacheFlushPromise, null);
      p4.release();
      await stalePromise2;
      assert.equal(JSON.parse(fs.readFileSync(usageCachePath, 'utf8')).scopes.local[CID_1].stepCount, 88);
      assert.equal(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp')).length, 0);
    } finally {
      fs.mkdirSync = origMkdirSync;
      fs.promises.chmod = origChmod;
      await daemon.stop(false, { skipAutoArchive: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SPA route debounce (?tab=/#hash/title/conv switch), 45s & 0-existsSync steady-state backoff, scoped renderer TTL cache & AntigravityClient 120s/15m reuse', async () => {
  // 1) Pure route helper contracts
  assert.equal(isSameSpaDocumentRoute('vscode-file://vscode-app/index.html?tab=a', 'vscode-file://vscode-app/index.html?tab=b'), true);
  assert.equal(isSameSpaDocumentRoute(`https://127.0.0.1:8798/c/${CID_1}?tab=file__a`, `https://127.0.0.1:8798/c/${CID_1}?tab=file__b`), true);
  assert.equal(isSameSpaDocumentRoute('vscode-file://host-a/index.html?tab=a', 'vscode-file://host-b/index.html?tab=a'), false);
  assert.equal(isSameSpaDocumentRoute('vscode-file://vscode-app/index.html?tab=a#h1', 'vscode-file://vscode-app/index.html?tab=a#h2'), false);
  assert.equal(
    isSameSpaDocumentRoute(
      'vscode-file://vscode-app/index.html?remoteAuthority=ssh-remote%2BboxA&tab=a',
      'vscode-file://vscode-app/index.html?remoteAuthority=ssh-remote%2BboxB&tab=b'
    ),
    false
  );
  assert.equal(isSameDocumentIgnoringHashAndTab(`https://127.0.0.1:8798/c/${CID_1}?tab=a#s1`, `https://127.0.0.1:8798/c/${CID_1}?tab=b#s2`), true);
  assert.equal(isSameSpaConversationRoute(`https://127.0.0.1:8798/c/${CID_1}`, `https://127.0.0.1:8798/c/${CID_2}`), true);
  assert.equal(isSameSpaConversationRoute('https://127.0.0.1:8798/', `https://127.0.0.1:8798/c/${CID_1}`), true);
  assert.equal(isSameSpaConversationRoute(`https://127.0.0.1:8798/c/${CID_1}`, 'https://127.0.0.1:8798/workbench.html'), false);
  assert.equal(isSameSpaConversationRoute(`https://127.0.0.1:8798/c/${CID_1}`, `https://127.0.0.1:9999/c/${CID_2}`), false);
  assert.equal(
    isSameSpaConversationRoute(
      `https://127.0.0.1:8798/c/${CID_1}?remoteAuthority=ssh-remote%2Ba`,
      `https://127.0.0.1:8798/c/${CID_2}?remoteAuthority=ssh-remote%2Bb`
    ),
    false
  );

  // 2) Combined title + #hash + ?tab= + SPA conversation switch preserves healthyStreak & 45s backoff; cross-doc nav invalidates
  let directTicks = 0;
  const directEntry = {
    wsUrl: 'ws://127.0.0.1:9999/page/1',
    pageId: 'p1',
    url: `https://127.0.0.1:8798/c/${CID_1}?tab=file__a#line-1`,
    title: 'Conv A - Antigravity',
    targetType: 'page',
    targetAttached: true,
    detectedScopeKey: 'local',
    _usageScopeVerified: true,
    healthyStreak: 5,
    verifyDirty: false,
    lastVerifyAt: Date.now() - 20000,
    lastVerifiedCodeHash: 'h1',
    mainFrameId: 'F1',
    contextFrames: new Map([[1, { frameId: 'F1', isDefault: true, type: 'default', docGen: 0 }]]),
    session: { closed: false, evaluate: async () => { throw new Error('Should not run DOM probe during 45s backoff'); } },
  };
  const reg = {
    sessions: new Map([[directEntry.wsUrl, directEntry]]),
    browserSession: { closed: false },
    hasMainDefaultContext: () => true,
    isEligibleDaemonTarget: () => false,
    _deps: { scheduleImmediateTick: () => { directTicks += 1; } },
  };
  const rJitter = handleBrowserTargetEvent(reg, {
    targetInfo: { targetId: 'p1', type: 'page', attached: true, title: 'Conv A (generating...)', url: `https://127.0.0.1:8798/c/${CID_1}?tab=file__b#line-99` },
  });
  assert.equal(rJitter.dirty, false);
  assert.equal(directEntry.healthyStreak, 5);
  assert.equal(directTicks, 0);

  const healSkip = await verifyAndHealEntryUnlocked(
    { codeHash: 'h1', sessionRegistry: reg, getCdp: () => ({ readConfig: () => ({}) }), getChannelExpr: () => '', hasChannelFile: () => false, isChannelEnabled: () => false },
    directEntry,
    false
  );
  assert.equal(healSkip.skipped, true);

  const rSpa = handleBrowserTargetEvent(reg, {
    targetInfo: { targetId: 'p1', type: 'page', attached: true, title: 'Conv B', url: `https://127.0.0.1:8798/c/${CID_2}?tab=file__b` },
  });
  assert.equal(rSpa.dirty, false);
  assert.equal(rSpa.sameSpaRoute, true);
  assert.equal(directEntry.healthyStreak, 5);

  const rCross = handleBrowserTargetEvent(reg, {
    targetInfo: { targetId: 'p1', type: 'page', attached: true, title: 'Workbench', url: 'https://127.0.0.1:8798/workbench.html?tab=file__b' },
  });
  assert.equal(rCross.dirty, true);
  assert.equal(directEntry.healthyStreak, 0);
  assert.equal(directTicks, 1);

  // 3) 0-existsSync steady-state backoff + scoped renderer client dedup/TTL/freshContext
  const daemon = new PrismDaemon({
    rootDir: ROOT,
    bundleCachePath: false,
    enableAutoUpdateTimer: false,
    enableStorageGuardTimer: false,
    silent: true,
  });
  try {
    daemon.rebuildBundle();
    const cfgNow = daemon.cdp?.readConfig?.() || {};
    const healthyEntry = {
      wsUrl: 'ws://127.0.0.1:9999/page/h2',
      mainFrameId: 'F1',
      contextFrames: new Map([[1, { frameId: 'F1', isDefault: true, type: 'default', docGen: 0 }]]),
      verifyDirty: false,
      lastVerifiedCodeHash: daemon.codeHash,
      lastVerifyAt: Date.now(),
      healthyStreak: 4,
      session: { closed: false },
    };
    for (const ch of daemon.cdp.CHANNEL_REGISTRY) {
      const f = ch.fields || {};
      const expr = daemon.channelOrchestrator.getChannelExpr(ch.id);
      const enabled = ch.tracksSkippedNonHost ? Boolean(expr) : daemon.channelOrchestrator.isChannelEnabled(ch, cfgNow);
      if (f.scriptField) healthyEntry[f.scriptField] = enabled ? `${ch.id}-s1` : null;
      if (f.mountedField) healthyEntry[f.mountedField] = enabled;
      if (f.skippedField) healthyEntry[f.skippedField] = false;
      if (f.sigField && f.scriptSigField && expr && enabled) {
        const sig = daemon.channelOrchestrator.getChannelCfgSig(ch, cfgNow, expr);
        healthyEntry[f.sigField] = sig;
        healthyEntry[f.scriptSigField] = sig;
      }
    }
    const origExistsSync = fs.existsSync;
    let existsCalls = 0;
    fs.existsSync = (...args) => { existsCalls += 1; return origExistsSync(...args); };
    try {
      const skipRes = await daemon._verifyAndHealEntryUnlocked(healthyEntry, false);
      assert.equal(skipRes.skipped, true);
      assert.equal(existsCalls, 0);
    } finally {
      fs.existsSync = origExistsSync;
    }

    let scopedRpcCalls = 0;
    daemon.telemetrySubsystem.invokeRendererLsRpc = async (method) => {
      if (method === 'GetCascadeTrajectory') {
        scopedRpcCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return { status: 1, numTotalSteps: 3, trajectory: { cascadeId: CID_1, steps: [], generatorMetadata: [] } };
      }
      return {};
    };
    const scopedClient = daemon._createScopedRendererClient(healthyEntry, 'ssh:prod-box');
    const [a, b] = await Promise.all([scopedClient.trajectory(CID_1), scopedClient.trajectory(CID_1)]);
    const c = await scopedClient.trajectory(CID_1);
    assert.equal(scopedRpcCalls, 1);
    assert.equal(a.numTotalSteps, 3);
    assert.equal(b.numTotalSteps, 3);
    assert.equal(c.numTotalSteps, 3);
    const d = await scopedClient.trajectory(CID_1, { freshContext: true });
    assert.equal(scopedRpcCalls, 2);
    assert.equal(d.numTotalSteps, 3);
  } finally {
    await daemon.stop(false, { skipAutoArchive: true });
  }

  // 4) AntigravityClient 120s Probe proxy reuse (15m OS recheck), freshContext compaction & nonTransport cap guard
  const tmpDir = makeTempDir('prism-client-rpc-');
  try {
    let fakeNow = 10000;
    let osDiscoverCalls = 0;
    let probeCalls = 0;
    let trajCalls = 0;
    let oversizeToggle = false;
    let peekState = {
      status: 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 4,
      lastModifiedTime: '2026-11-27T01:00:00.000Z',
      contextWindowUsage: { estimatedTokensUsed: 400000, maxContextTokens: 512000, estimatedAfterCompaction: false, lastStepIndex: 3 },
    };
    const client = new AntigravityClient({
      now: () => fakeNow,
      cdpPort: 8794,
      paths: () => ({ log: path.join(tmpDir, 'missing.log'), logCandidates: [path.join(tmpDir, 'missing.log')] }),
      processes: async () => { osDiscoverCalls += 1; return []; },
      rendererRpc: async (method) => {
        if (method === 'Probe') { probeCalls += 1; return { available: true }; }
        if (method === 'PeekContextState') return peekState;
        if (method === 'GetCascadeTrajectory') {
          trajCalls += 1;
          if (oversizeToggle) return { trajectory: { steps: [{ pad: 'z'.repeat(9 * 1024 * 1024) }], generatorMetadata: [] } };
          return { status: peekState.status, numTotalSteps: peekState.stepCount, contextWindowUsage: peekState.contextWindowUsage, trajectory: { cascadeId: CID_1, steps: [], generatorMetadata: [] } };
        }
        return {};
      },
    });
    try {
      assert.equal((await client.discover()).mode, 'renderer-proxy');
      assert.equal(osDiscoverCalls, 1);
      assert.equal(probeCalls, 1);

      fakeNow += 130000;
      assert.equal((await client.discover()).mode, 'renderer-proxy');
      assert.equal(osDiscoverCalls, 1);
      assert.equal(probeCalls, 2);

      fakeNow += 900000;
      assert.equal((await client.discover()).mode, 'renderer-proxy');
      assert.equal(osDiscoverCalls, 2);
      assert.equal(probeCalls, 3);

      const t1 = await client.trajectory(CID_1);
      assert.equal(trajCalls, 1);
      assert.equal(t1.contextWindowUsage.estimatedTokensUsed, 400000);
      fakeNow += 100;
      peekState = {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 5,
        lastModifiedTime: '2026-11-27T01:00:01.000Z',
        contextWindowUsage: { estimatedTokensUsed: 24000, maxContextTokens: 512000, estimatedAfterCompaction: true, lastStepIndex: 4 },
      };
      const t2 = await client.trajectory(CID_1, { freshContext: true });
      assert.equal(trajCalls, 2);
      assert.equal(t2.contextWindowUsage.estimatedTokensUsed, 24000);

      oversizeToggle = true;
      await assert.rejects(() => client.call('GetCascadeTrajectory', { cascadeId: CID_1, force: true }), /超过采集上限/);
      assert.equal(client.server?.mode, 'renderer-proxy');
      assert.equal(osDiscoverCalls, 2);
    } finally {
      client.dispose();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Part 3: LS Memory & Storage Guard (Defenses 1A..3, Watcher Handoff & Tracks 3-4)
// ============================================================================

test('LS Guard Defense 1A: v2.34+ stepCount=0 disk cache backfill, .db-shm mtime immunity & 12-chat cold wakeup cap', async () => {
  const tmpDir = makeTempDir('prism-def1a-');
  try {
    const cacheFile = path.join(tmpDir, 'usage-cache.json');
    const cachedCid = makeGuid(1);
    const changedCid = makeGuid(2);
    const coldIds = Array.from({ length: 20 }, (_, i) => makeGuid(100 + i));
    const baseSec = 1763600000;

    const fakeHome = path.join(tmpDir, 'home');
    const convDir = path.join(fakeHome, '.gemini', 'antigravity', 'conversations');
    fs.mkdirSync(convDir, { recursive: true });
    const dbFile = path.join(convDir, `${cachedCid}.db`);
    const shmFile = path.join(convDir, `${cachedCid}.db-shm`);
    fs.writeFileSync(dbFile, Buffer.alloc(4096, 7));
    const dbOldTime = new Date(baseSec * 1000);
    fs.utimesSync(dbFile, dbOldTime, dbOldTime);
    fs.writeFileSync(shmFile, Buffer.alloc(1024, 9));
    fs.utimesSync(shmFile, new Date(), new Date());

    const disc = await discoverLocalConversations({ host: 'app', home: fakeHome });
    assert.equal(disc.conversations.length, 1);
    assert.equal(disc.conversations[0].dbSize, 4096);
    assert.equal(Math.floor(disc.conversations[0].dbMtimeMs / 1000), baseSec);

    const daemon = new PrismDaemon({ rootDir: ROOT, usageCachePath: cacheFile, silent: true, enableStorageGuardTimer: false, enableAutoUpdateTimer: false });
    daemon._putUsageDiskCache(cachedCid, 48, baseSec, makeUsageRec(cachedCid, { total: 42000, calls: 4, stepCount: 48, lastModifiedSec: baseSec, dbMtimeSec: baseSec, dbSize: 4096 }), 'local', { dbMtimeSec: baseSec, dbSize: 4096 });
    daemon._putUsageDiskCache(changedCid, 10, baseSec - 100, makeUsageRec(changedCid, { total: 5000, calls: 1, stepCount: 10, lastModifiedSec: baseSec - 100, dbMtimeSec: baseSec - 100, dbSize: 2048 }), 'local', { dbMtimeSec: baseSec - 100, dbSize: 2048 });
    daemon._flushUsageDiskCache();

    const trajRpcCalls = [];
    daemon._lazyLsClient = {
      server: { port: 0, csrf: '', pid: 1, mode: 'renderer-proxy' },
      call: async (method) => (method === 'GetAllCascadeTrajectories' ? { trajectorySummaries: {}, _scopeHint: 'local' } : {}),
      trajectory: async (id) => {
        trajRpcCalls.push(id);
        return {
          status: 'CASCADE_RUN_STATUS_1',
          numTotalSteps: 22,
          numTotalGeneratorMetadata: 1,
          trajectory: {
            cascadeId: id,
            steps: [{ metadata: { createdAt: new Date(baseSec * 1000).toISOString() } }],
            generatorMetadata: [{ stepIndices: [0], chatModel: { modelDisplayName: 'Gemini 4 Carbon', usage: { inputTokens: 800, outputTokens: 200 } } }],
          },
        };
      },
    };
    daemon._discoverLocalAppConversations = async () => ({
      conversations: [
        { id: cachedCid, dbMtimeMs: baseSec * 1000, mtimeMs: baseSec * 1000, dbSize: 4096 },
        { id: changedCid, dbMtimeMs: (baseSec + 50) * 1000, mtimeMs: (baseSec + 50) * 1000, dbSize: 8192 },
        ...coldIds.map((id, idx) => ({ id, dbMtimeMs: (baseSec - 1000 - idx * 60) * 1000, mtimeMs: (baseSec - 1000 - idx * 60) * 1000, dbSize: 1024 + idx })),
      ],
    });

    const listRes = await daemon.fetchUsageRollupBatch([], { action: 'list-summaries', scopeKey: 'local' });
    assert.equal(listRes.ok, true);
    const cachedSummary = listRes.summaries.find((s) => s.id === cachedCid);
    assert.equal(cachedSummary?.stepCount, 48);
    assert.equal(cachedSummary?.diskUnchanged, true);
    assert.equal(listRes.summaries.filter((s) => !s.diskUnchanged && !s.dormant).length, 12);
    assert.equal(listRes.summaries.filter((s) => s.dormant === true).length, 9);

    const hitBatch = await daemon.fetchUsageRollupBatch([{ id: cachedCid, stepCount: 0, lastModifiedSec: baseSec, dbMtimeSec: baseSec, dbSize: 4096 }], { action: 'fetch-batch', scopeKey: 'local' });
    assert.equal(hitBatch.records[0].mode, 'full');
    assert.equal(trajRpcCalls.length, 0);

    const changedBatch = await daemon.fetchUsageRollupBatch([{ id: changedCid, stepCount: 0, lastModifiedSec: baseSec + 50, dbMtimeSec: baseSec + 50, dbSize: 8192 }], { action: 'fetch-batch', scopeKey: 'local' });
    assert.equal(changedBatch.ok, true);
    assert.deepEqual(trajRpcCalls, [changedCid]);
    await daemon.stop(false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LS Guard Defense 1B & PR #41: preserves persisted token usage after deletion/archiving with strict scope isolation', async () => {
  for (const [sample, expected] of [
    [makeUsageRec(makeGuid(10), { total: 12000, calls: 2 }), true],
    [makeUsageRec(makeGuid(11), { total: 0, calls: 0 }), false],
    [{ calls: 0n, days: { '2026-11-24': { total: 500n, calls: 1n } } }, true],
    [null, false],
    [{}, false],
  ]) {
    assert.equal(hasRealUsageRecord(sample), expected);
    assert.equal(homeStudioPanel.hasPersistedTokens(sample), expected);
  }

  const tmpDir = makeTempDir('prism-pr41-');
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevStorage = globalThis.localStorage;
  try {
    const cacheFile = path.join(tmpDir, 'usage-pr41.json');
    const liveMainId = makeGuid(20);
    const deletedSubId = makeGuid(21);
    const deletedZeroId = makeGuid(22);
    const sshDeletedId = makeGuid(23);
    const baseSec = 1763610000;

    const daemon = new PrismDaemon({ rootDir: ROOT, usageCachePath: cacheFile, silent: true, enableStorageGuardTimer: false, enableAutoUpdateTimer: false });
    daemon._putUsageDiskCache(liveMainId, 10, baseSec, makeUsageRec(liveMainId, { total: 30000, calls: 3, stepCount: 10, lastModifiedSec: baseSec }), 'local');
    daemon._putUsageDiskCache(deletedSubId, 15, baseSec - 300, makeUsageRec(deletedSubId, { total: 70000, calls: 5, stepCount: 15, lastModifiedSec: baseSec - 300, subagent: true, parentId: liveMainId }), 'local');
    daemon._putUsageDiskCache(deletedZeroId, 1, baseSec - 400, makeUsageRec(deletedZeroId, { total: 0, calls: 0, stepCount: 1, lastModifiedSec: baseSec - 400 }), 'local');
    daemon._putUsageDiskCache(sshDeletedId, 8, baseSec - 200, makeUsageRec(sshDeletedId, { total: 99000, calls: 4, stepCount: 8, lastModifiedSec: baseSec - 200 }), 'ssh:gpu-box');
    daemon._flushUsageDiskCache();

    let rpcTrajCalls = 0;
    daemon._lazyLsClient = {
      server: { port: 0, csrf: '', pid: 1, mode: 'renderer-proxy' },
      call: async (method) => (method === 'GetAllCascadeTrajectories' ? { _scopeHint: 'local', trajectorySummaries: { [liveMainId]: { stepCount: 10, lastModifiedTime: { seconds: String(baseSec) } } } } : {}),
      trajectory: async () => { rpcTrajCalls += 1; return {}; },
    };
    daemon._discoverLocalAppConversations = async () => ({ conversations: [] });

    const listRes = await daemon.fetchUsageRollupBatch([], { action: 'list-summaries', scopeKey: 'local' });
    assert.equal(listRes.ok, true);
    assert.equal(rpcTrajCalls, 0);
    assert.equal(listRes.records.find((r) => r.id === deletedSubId)?.archived, true);
    assert.equal(listRes.records.some((r) => r.id === deletedZeroId), false);
    assert.equal(listRes.records.some((r) => r.id === sshDeletedId), false);

    const storeMem = new Map();
    storeMem.set(
      'test:pr41:cache',
      JSON.stringify({
        [liveMainId]: makeUsageRec(liveMainId, { total: 30000, calls: 3, stepCount: 10, lastModifiedSec: baseSec }),
        [deletedSubId]: makeUsageRec(deletedSubId, { total: 70000, calls: 5, stepCount: 15, lastModifiedSec: baseSec - 300, subagent: true }),
        [deletedZeroId]: { ...makeUsageRec(deletedZeroId, { total: 0, calls: 0, stepCount: 1, lastModifiedSec: baseSec - 400 }), _do: 1 },
      })
    );
    globalThis.localStorage = { getItem: (k) => (storeMem.has(k) ? storeMem.get(k) : null), setItem: (k, v) => storeMem.set(k, String(v)) };
    globalThis.document = { title: 'obsidian-prism - Antigravity', body: {}, querySelector: () => null };
    let fetchBatchCalls = 0;
    globalThis.window = {
      __agPrismUsageBridge: {
        isOnline: () => true,
        listSummaries: async () => listRes,
        fetchBatch: async () => { fetchBatchCalls += 1; return { ok: true, records: [] }; },
      },
    };

    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore,
      storageUsageCacheKey: 'test:pr41:cache',
      isDestroyed: () => false,
      getHomeLayout: () => 'studio',
      getLang: () => 'en',
      uiText: () => ({}),
      getDisplayName: () => 'Dev',
      ensureHooks: () => ({
        store: { getState: () => ({ trajectorySummaries: { summaries: { [liveMainId]: { stepCount: 10, lastModifiedTime: { seconds: baseSec } } } } }) },
        svc: {},
      }),
      canMountRealCanvas: () => false,
      setAttrIfChanged: () => {},
      runGuardedMut: (fn) => fn(),
    });

    await ctl.refreshUsageRollup(true);
    assert.equal(fetchBatchCalls, 0);
    assert.equal(ctl.getUsageRecordsCount(), 2);
    ctl.flushUsageCacheNow();
    const persisted = JSON.parse(storeMem.get('test:pr41:cache') || '{}');
    assert.ok(persisted[deletedSubId]);
    assert.equal(persisted[deletedZeroId], undefined);
    assert.equal(usageCore.aggregateUsageRollup(Object.values(persisted), 'all', 0, 'en', new Date((baseSec + 100) * 1000)).tokens, 100000);
    await daemon.stop(false);
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevStorage;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LS Guard Defense 1C & 1D: dynamic 12s-20s TTL + PeekContextState for long active chats, and DelegatedUsage settled-child skip + per-pass cap', async () => {
  let nowMs = 5_000_000;
  let fullTrajCalls = 0;
  let peekCalls = 0;
  let peekPayload = { status: 'CASCADE_RUN_STATUS_2', stepCount: 245, contextWindowUsage: { estimatedTokensUsed: 180000, maxContextTokens: 512000, estimatedAfterCompaction: false } };
  const longCid = makeGuid(30);

  const client = new AntigravityClient({
    now: () => nowMs,
    paths: () => ({ log: '/nonexistent/ls.log', logCandidates: ['/nonexistent/ls.log'] }),
    readLog: async () => 'Language server listening on http://127.0.0.1:11244\n',
    processes: async () => [{ ProcessId: 88, CommandLine: 'language_server --standalone', Ports: [11244] }],
    rendererRpc: async (method) => {
      if (method === 'Probe') return { available: true };
      if (method === 'PeekContextState') { peekCalls += 1; return peekPayload; }
      if (method === 'GetCascadeTrajectory') {
        fullTrajCalls += 1;
        return {
          status: 'CASCADE_RUN_STATUS_2',
          numTotalSteps: 240,
          numTotalGeneratorMetadata: 20,
          contextWindowUsage: { estimatedTokensUsed: 150000, maxContextTokens: 512000, estimatedAfterCompaction: false },
          trajectory: { cascadeId: longCid, steps: [], generatorMetadata: [] },
        };
      }
      return {};
    },
  });
  try {
    const r1 = await client.trajectory(longCid);
    assert.equal(fullTrajCalls, 1);
    assert.equal(r1.contextWindowUsage.estimatedTokensUsed, 150000);

    nowMs += 6000;
    const r2 = await client.trajectory(longCid);
    assert.equal(fullTrajCalls, 1);
    assert.equal(peekCalls, 1);
    assert.equal(r2.contextWindowUsage.estimatedTokensUsed, 180000);
    assert.equal(r2.numTotalSteps, 245);

    nowMs += 4000;
    peekPayload = { status: 'CASCADE_RUN_STATUS_1', stepCount: 250 };
    await client.trajectory(longCid);
    assert.equal(fullTrajCalls, 2);
  } finally {
    client.dispose();
  }

  const delFetches = [];
  let delNow = 10_000_000;
  const childIds = Array.from({ length: 10 }, (_, i) => makeGuid(40 + i));
  const fakeClient = {
    server: { mode: 'renderer-proxy' },
    reader: { summaries: Object.fromEntries(childIds.map((id) => [id, { status: 'CASCADE_RUN_STATUS_1', stepCount: 5, lastModifiedTime: '2026-11-24T00:00:00Z' }])) },
    trajectory: async (id) => {
      delFetches.push(id);
      return {
        status: 'CASCADE_RUN_STATUS_1',
        trajectory: { cascadeId: id, steps: [], generatorMetadata: [{ stepIndices: [0], chatModel: { usage: { inputTokens: 100, outputTokens: 50, responseId: `resp-${id}` } } }] },
      };
    },
  };
  const del = new DelegatedUsage(fakeClient, { now: () => delNow, refreshMs: 1000 });
  const parentRaw = { trajectory: { cascadeId: makeGuid(39), steps: [], generatorMetadata: [] } };
  del.request('scope-1', makeGuid(39), parentRaw, { knownIds: childIds });
  await del.idle();
  assert.equal(delFetches.length, 6);

  delNow += 5000;
  del.request('scope-1', makeGuid(39), parentRaw, { knownIds: childIds });
  await del.idle();
  assert.equal(delFetches.length, 10);

  delNow += 5000;
  del.request('scope-1', makeGuid(39), parentRaw, { knownIds: childIds });
  await del.idle();
  assert.equal(delFetches.length, 10);

  const tmpStoreDir = makeTempDir('prism-store-tight-');
  try {
    const store = new MetricsStore(fakeClient, { dataDir: tmpStoreDir });
    assert.equal(store.delegated.maxAgents, 24);
    assert.equal(store.delegated.refreshMs, 30000);
    store.dispose();
  } finally {
    fs.rmSync(tmpStoreDir, { recursive: true, force: true });
  }
});

test('LS Guard Defense 2A: v2.34+ multi-signal subagent classification, incremental catalog merge, main-chat protection, .db-shm immunity & 4GB LS threshold', async () => {
  const tmpRoot = makeTempDir('prism-def2a-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    fs.mkdirSync(convDir, { recursive: true });

    const now = Date.now();
    const threeHoursAgo = new Date(now - 3 * 3600000);
    const thirtyMinAgo = new Date(now - 30 * 60000);
    const mainVisibleId = makeGuid(50);
    const subSwarmId = makeGuid(51);
    const subDiscoveredId = makeGuid(52);
    const subRunningNumId = makeGuid(53);
    const subTooFreshId = makeGuid(54);
    const mainSelfRootId = makeGuid(55);

    for (const [id, dt] of [
      [mainVisibleId, threeHoursAgo], [subSwarmId, threeHoursAgo], [subDiscoveredId, threeHoursAgo],
      [subRunningNumId, threeHoursAgo], [subTooFreshId, thirtyMinAgo], [mainSelfRootId, threeHoursAgo],
    ]) {
      const db = path.join(convDir, `${id}.db`);
      fs.writeFileSync(db, Buffer.alloc(1024, 1));
      fs.utimesSync(db, dt, dt);
      const shm = path.join(convDir, `${id}.db-shm`);
      fs.writeFileSync(shm, Buffer.alloc(64, 2));
      fs.utimesSync(shm, new Date(now), new Date(now));
    }

    arch.saveCatalogIndex(
      archiveDir,
      {
        [mainVisibleId]: { summary: 'Important Main Chat', status: 'CASCADE_RUN_STATUS_1', lastModifiedTime: threeHoursAgo.toISOString() },
        [subSwarmId]: { status: 'CASCADE_RUN_STATUS_1', swarmId: 'swarm-alpha', lastModifiedTime: threeHoursAgo.toISOString() },
        [subRunningNumId]: { status: 2, isSubagent: true, lastModifiedTime: threeHoursAgo.toISOString() },
        [subTooFreshId]: { status: 'CASCADE_RUN_STATUS_1', subagentName: 'researcher', lastModifiedTime: thirtyMinAgo.toISOString() },
        [mainSelfRootId]: { summary: 'Root Main', status: 'CASCADE_RUN_STATUS_1', rootConversationId: mainSelfRootId, lastModifiedTime: threeHoursAgo.toISOString() },
      },
      {
        extraSignals: {
          protectedMainIds: [mainVisibleId],
          discoveredSubagents: new Map([[subDiscoveredId, { parentId: mainVisibleId }], [mainVisibleId, { parentId: mainSelfRootId }]]),
        },
      }
    );
    arch.saveCatalogIndex(archiveDir, {
      [mainVisibleId]: { summary: 'Important Main Chat', status: 'CASCADE_RUN_STATUS_1', lastModifiedTime: threeHoursAgo.toISOString() },
      [subSwarmId]: { summary: 'Sparse Title Only' },
    });

    const scan = await arch.scanConversationStorageAsync({
      convDir, archiveDir, subagentMaxAgeHours: arch.AUTO_ARCHIVE_SUBAGENT_MAX_AGE_HOURS, lsMemoryMb: 4282.7, now,
    });
    assert.equal(arch.WARN_TOTAL_MB, 1536);
    assert.equal(arch.WARN_SUBAGENT_MB, 512);
    assert.equal(arch.WARN_LS_MEMORY_MB, 4096);
    assert.equal(arch.AUTO_ARCHIVE_SUBAGENT_MAX_AGE_HOURS, 2);
    assert.equal(scan.mainCount, 2);
    assert.equal(scan.subagentCount, 4);
    assert.equal(scan.unknownCount, 0);
    assert.deepEqual(scan.archivableSubagents.map((x) => x.id).sort(), [subSwarmId, subDiscoveredId].sort());
    assert.equal(scan.warn, true);
    assert.ok(scan.warnReasons.includes('ls-memory'));

    const winMem = arch.parseWindowsTasklistMemoryCsv('"Antigravity.exe","1000","Console","1","420,000 K"\r\n"language_server_windows_x64.exe","35512","Console","1","4,385,484 K"');
    assert.equal(winMem.ok, true);
    assert.equal(winMem.processCount, 1);
    assert.ok(Math.abs(winMem.totalMb - 4282.7) < 0.2);

    const posixMem = arch.parsePosixPsRss('  100  12000 /sbin/launchd\n  200 4194304 /Applications/Antigravity.app/Contents/Resources/language_server_macos_arm64 --standalone', { selfPid: 999, selfPpid: 998 });
    assert.equal(posixMem.ok, true);
    assert.equal(posixMem.totalMb, 4096);

    const busyRes = await vm.runInContext(
      buildRendererRpcExpression('CheckHostIdleState', {}),
      vm.createContext({ document: { querySelector: (sel) => (sel.includes('data-ag-sub-running') ? {} : null), querySelectorAll: () => [] }, Promise })
    );
    assert.equal(busyRes.ok, true);
    assert.equal(busyRes.data.idle, false);
    assert.equal(busyRes.data.domBusy, true);

    const normSums = normalizeRendererSummaries({
      trajectorySummaries: { [subSwarmId]: { swarmId: 's1', isSubagent: true, status: 1 } },
      visibleMainIds: [mainVisibleId.toUpperCase()],
    });
    assert.equal(normSums.trajectorySummaries[subSwarmId].swarmId, 's1');
    assert.deepEqual(normSums.visibleMainIds, [mainVisibleId]);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('LS Guard Defense 2B: default-off autoArchiveOnExit, fail-closed offline sequence, idle gate, snooze, banner & lossless restore', async () => {
  assert.equal(cdp.DEFAULT_CONFIG.autoArchiveOnExit, false);
  assert.equal(cdp.validateConfigEntry('autoArchiveOnExit', true), true);
  assert.equal(cdp.validateConfigEntry('autoArchiveOnExit', false), true);
  assert.equal(cdp.validateConfigEntry('autoArchiveOnExit', 'invalid'), false);

  const tmpRoot = makeTempDir('prism-def2b-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    const guardStateFile = path.join(tmpRoot, 'guard-state.json');
    const cacheFile = path.join(tmpRoot, 'usage-cache.json');
    fs.mkdirSync(convDir, { recursive: true });

    const now = Date.now();
    const oldTime = new Date(now - 4 * 3600000);
    const subId = makeGuid(60);
    const mainId = makeGuid(61);
    for (const fn of [`${subId}.db`, `${subId}.db-wal`, `${subId}.db-shm`, `${mainId}.db`]) {
      const fp = path.join(convDir, fn);
      fs.writeFileSync(fp, 'payload-' + fn, 'utf8');
      fs.utimesSync(fp, oldTime, oldTime);
    }
    arch.saveCatalogIndex(archiveDir, {
      [subId]: { status: 'CASCADE_RUN_STATUS_1', lastModifiedTime: oldTime.toISOString(), trajectoryMetadata: { parentConversationId: mainId } },
      [mainId]: { summary: 'Precious Main', status: 'CASCADE_RUN_STATUS_1', lastModifiedTime: oldTime.toISOString() },
    });

    const daemon = new PrismDaemon({
      rootDir: ROOT,
      usageCachePath: cacheFile,
      storageGuardStatePath: guardStateFile,
      enableStorageGuardTimer: false,
      enableAutoUpdateTimer: false,
      silent: true,
    });
    const skippedDefault = await daemon._maybeRunAutoArchiveOnExit({
      forceSawHost: true, convDir, archiveDir, settleMs: 0, recheckGapMs: 0, checkRunning: () => false,
    });
    assert.equal(skippedDefault.ran, false);
    assert.equal(skippedDefault.reason, 'disabled-by-default');
    assert.equal(fs.existsSync(path.join(convDir, `${subId}.db`)), true);

    const timeoutRes = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true, waitExitTimeoutMs: 500, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      { sleep: async () => {}, checkRunning: () => true, requestGracefulQuit: async () => true, launchHost: async () => { throw new Error('must not relaunch on timeout'); } }
    );
    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.code, 'HOST_EXIT_TIMEOUT');

    const checkSeq = [true, false, false, true];
    let checkIdx = 0;
    const restartedRes = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true, waitExitTimeoutMs: 1000, pollMs: 50, settleMs: 10, recheckGapMs: 10 },
      { sleep: async () => {}, checkRunning: () => checkSeq[Math.min(checkIdx++, checkSeq.length - 1)], requestGracefulQuit: async () => true, launchHost: async () => true }
    );
    assert.equal(restartedRes.ok, false);
    assert.equal(restartedRes.code, 'HOST_RESTARTED_DURING_SETTLE');

    const events = [];
    let hostRunning = true;
    const seqRes = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 4321, exePath: 'C:\\Antigravity\\Antigravity.exe', gracefulQuit: true, relaunch: true, settleMs: 10, recheckGapMs: 10, relaunchDelayMs: 5 },
      {
        sleep: async () => {},
        requestGracefulQuit: async (pid) => { events.push(`quit:${pid}`); hostRunning = false; return true; },
        checkRunning: () => hostRunning,
        launchHost: async (exe, args) => { events.push(`launch:${exe}:${args.join(',')}`); return true; },
      }
    );
    assert.equal(seqRes.ok, true);
    assert.equal(seqRes.movedCount, 1);
    assert.equal(seqRes.relaunched, true);
    assert.equal(fs.existsSync(path.join(convDir, `${subId}.db`)), false);
    assert.equal(fs.existsSync(path.join(convDir, `${mainId}.db`)), true);
    assert.deepEqual(events, ['quit:4321', 'launch:C:\\Antigravity\\Antigravity.exe:--remote-debugging-port=0']);
    assert.equal(arch.readLastArchiveResult(archiveDir)?.movedCount, 1);

    const restoreRes = await arch.executeArchiveTaskSequence(
      { action: 'restore-and-restart', convDir, archiveDir, batchName: 'latest', gracefulQuit: false, relaunch: true, settleMs: 0, recheckGapMs: 0, relaunchDelayMs: 0 },
      { sleep: async () => {}, checkRunning: () => false, launchHost: async () => true }
    );
    assert.equal(restoreRes.ok, true);
    assert.equal(restoreRes.restoredCount, 1);
    for (const ext of ['.db', '.db-wal', '.db-shm']) {
      assert.equal(fs.readFileSync(path.join(convDir, `${subId}${ext}`), 'utf8'), `payload-${subId}${ext}`);
    }

    assert.equal((await daemon.executeRepoAction({ action: 'archive-and-restart', _testOverrides: { convDir, archiveDir } })).error, 'confirmation_required');
    assert.equal((await daemon.executeRepoAction({ action: 'archive-and-restart', confirm: true, _testOverrides: { convDir, archiveDir, checkIdle: async () => ({ idle: false, runningCount: 1 }) } })).code, 'HOST_BUSY');

    daemon.ensureLsClient = async () => ({
      call: async (method, body) => {
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: {} };
        if (method === 'GetCascadeTrajectoryGeneratorMetadata' && body?.cascadeId === subId) {
          return {
            numTotalSteps: 6, numTotalGeneratorMetadata: 1,
            generatorMetadata: [{ stepIndices: [0], chatModel: { model: 'MODEL_CLAUDE_4_6_SONNET', usage: { inputTokens: 42000, outputTokens: 8000, responseId: 'snap-resp-1' } } }],
          };
        }
        return {};
      },
    });
    let spawnedTask = null;
    daemon._autoArchiveExitRan = false;
    const okScheduled = await daemon.executeRepoAction({
      action: 'archive-and-restart',
      confirm: true,
      _testOverrides: {
        convDir, archiveDir,
        checkIdle: async () => ({ idle: true }),
        detectHost: async () => ({ pid: 7777, exePath: 'C:\\Antigravity\\Antigravity.exe' }),
        spawnHook: (arg) => { spawnedTask = arg; return { spawned: true, method: 'mock' }; },
      },
    });
    assert.equal(okScheduled.ok, true);
    assert.equal(okScheduled.scheduled, true);
    assert.equal(okScheduled.snapshottedUsageCount, 1);
    assert.equal(daemon._autoArchiveExitRan, true);
    assert.equal(spawnedTask.payload.subagentMaxAgeHours, 2);

    assert.equal(arch.archiveConversations({ convDir, archiveDir, mode: 'subagents', subagentMaxAgeHours: 2, checkRunning: () => false }).movedCount, 1);
    daemon._usageDiskCache = null;
    daemon._discoverLocalAppConversations = () => [];
    const postArchiveList = await daemon.fetchUsageRollupBatch([], { action: 'list-summaries', scopeKey: 'local', force: true });
    const preservedSnap = postArchiveList.records.find((r) => r.id === subId);
    assert.ok(preservedSnap && preservedSnap.archived === true);
    assert.equal(usageCore.aggregateUsageRollup([preservedSnap.record], 'all', 0, 'en', new Date(now)).tokens, 50000);

    assert.equal((await daemon.executeRepoAction({ action: 'restore-archive', confirm: true, _testOverrides: { convDir, archiveDir, checkIdle: async () => ({ idle: false, runningCount: 1 }) } })).code, 'HOST_BUSY');
    daemon._autoArchiveExitRan = false;
    const restoreScheduled = await daemon.executeRepoAction({
      action: 'restore-archive', confirm: true,
      _testOverrides: { convDir, archiveDir, checkIdle: async () => ({ idle: true }), detectHost: async () => ({ pid: 7777, exePath: 'C:\\Antigravity\\Antigravity.exe' }), spawnHook: (arg) => ({ spawned: true, method: 'mock', payload: arg.payload }) },
    });
    assert.equal(restoreScheduled.scheduled, true);
    assert.equal(daemon._autoArchiveExitRan, true);

    const evalHistory = [];
    daemon.sessions.set('ws://local-1', {
      url: 'vscode-file://vscode-app/workbench.html',
      title: 'obsidian-prism — Antigravity',
      session: {
        closed: false,
        send: async (_m, p) => {
          if (typeof p?.expression === 'string' && p.expression.includes('data-ag-cs-lang')) return { result: { value: 'zh-CN' } };
          evalHistory.push(p.expression);
          return { result: { value: { mounted: true } } };
        },
        evaluate: async (expr) => { evalHistory.push(expr); return { dismissed: true }; },
      },
    });
    assert.equal((await daemon._checkStorageGuardAndNotify({ convDir, archiveDir, lsMemoryMb: 4500, checkIdle: async () => ({ idle: false, runningCount: 2 }), now })).reason, 'host-busy');
    assert.equal((await daemon._checkStorageGuardAndNotify({ convDir, archiveDir, lsMemoryMb: 4500, checkIdle: async () => ({ idle: true, runningCount: 0 }), now })).shown, true);
    assert.equal(evalHistory.length, 1);

    const { doc: busyBannerDoc, mkEl: mkBusyEl } = createMiniDom();
    const stopGen = mkBusyEl('button');
    stopGen.setAttribute('data-testid', 'stop-generation-button');
    busyBannerDoc.body.appendChild(stopGen);
    assert.equal(vm.runInNewContext(evalHistory[0], { document: busyBannerDoc, window: {} }).reason, 'busy');
    assert.equal(evalHistory[0].includes('innerHTML'), false);

    const { doc } = createMiniDom();
    const bannerCalls = [];
    const bannerSandbox = {
      document: doc,
      window: {
        __agPrismRepoBridge: (p) => { bannerCalls.push(p); return { ok: true }; },
        __agPrismSetting: (s) => { bannerCalls.push(JSON.parse(s)); },
      },
    };
    assert.equal(vm.runInNewContext(evalHistory[0], bannerSandbox).mounted, true);
    const guardEl = doc.getElementById(STORAGE_GUARD_ROOT_ID);
    assert.equal(guardEl.getAttribute('data-ag-owned'), '1');
    assert.equal(guardEl.getAttribute('translate'), 'no');
    assert.equal(guardEl.getAttribute('data-antigravity-zh-skip'), '1');
    const confirmBox = guardEl.querySelector('[data-ag-sg-confirm-box="1"]');
    assert.equal(confirmBox.hidden, true);
    guardEl.querySelector('[data-ag-sg-action="open-confirm"]').click();
    assert.equal(confirmBox.hidden, false);
    guardEl.querySelector('[data-ag-sg-action="confirm-archive-restart"]').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(bannerCalls.some((c) => c.action === 'archive-and-restart' && c.confirm === true));

    assert.equal((await daemon.executeRepoAction({ action: 'storage-snooze', hours: 24 })).ok, true);
    assert.equal((await daemon._checkStorageGuardAndNotify({ convDir, archiveDir, lsMemoryMb: 4500, checkIdle: async () => ({ idle: true }), now: Date.now() })).reason, 'snoozed');

    vm.runInNewContext(buildStorageGuardDismissExpression(), bannerSandbox);
    assert.equal(doc.getElementById(STORAGE_GUARD_ROOT_ID), null);
    assert.equal(doc.getElementById(STORAGE_GUARD_STYLE_ID), null);

    await daemon.stop(false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('LS Guard Defense 3: GOMEMLIMIT strict preset allowlist, zero shell interpolation, cross-platform set/status/clear & Settings UI controls', async () => {
  for (const okVal of ALLOWED_GOMEMLIMIT_PRESETS) assert.equal(isValidGoMemLimitValue(okVal), true);
  for (const badVal of ['', '2GiB; calc', '$(id)', '100GiB', '2GiB\nfoo=bar', '"2GiB"', null, 2048]) {
    assert.equal(isValidGoMemLimitValue(badVal), false);
    const res = await setGoMemLimit(badVal, { platform: 'win32', execAsync: async () => { throw new Error('must not exec'); } });
    assert.equal(res.code, 'INVALID_GOMEMLIMIT');
  }

  assert.equal(parseWindowsRegQueryValue('\r\nHKEY_CURRENT_USER\\Environment\r\n    GOMEMLIMIT    REG_SZ    3GiB\r\n'), '3GiB');
  assert.equal(parseWindowsRegQueryValue('    GOMEMLIMIT    REG_EXPAND_SZ    2500MiB  \r\n'), '2500MiB');
  assert.equal(parseWindowsRegQueryValue('ERROR: The system was unable to find the specified registry key or value.'), '');

  let winUserVal = '';
  const winCalls = [];
  const winExec = async (bin, args, opts) => {
    winCalls.push({ bin, args, opts });
    assert.equal(bin, 'reg.exe');
    assert.equal(opts?.windowsHide, true);
    if (args[0] === 'add') {
      assert.deepEqual(args.slice(0, 6), ['add', 'HKCU\\Environment', '/v', 'GOMEMLIMIT', '/t', 'REG_SZ']);
      winUserVal = args[7];
      return 'The operation completed successfully.\r\n';
    }
    if (args[0] === 'delete') {
      assert.deepEqual(args, ['delete', 'HKCU\\Environment', '/v', 'GOMEMLIMIT', '/f']);
      if (!winUserVal) { const e = new Error('ERROR: The system was unable to find the specified registry key or value.'); e.code = 1; throw e; }
      winUserVal = '';
      return 'The operation completed successfully.\r\n';
    }
    if (args[0] === 'query') {
      if (!winUserVal) { const e = new Error('ERROR: The system was unable to find the specified registry key or value.'); e.code = 1; throw e; }
      return `\r\nHKEY_CURRENT_USER\\Environment\r\n    GOMEMLIMIT    REG_SZ    ${winUserVal}\r\n`;
    }
    throw new Error(`Unexpected reg.exe args: ${JSON.stringify(args)}`);
  };
  const winSet = await setGoMemLimit('2GiB', { platform: 'win32', execAsync: winExec, env: {} });
  assert.equal(winSet.ok, true);
  assert.equal(winSet.currentValue, '2GiB');
  assert.equal(winSet.source, 'win-user-env');
  assert.deepEqual(winCalls[0].args, ['add', 'HKCU\\Environment', '/v', 'GOMEMLIMIT', '/t', 'REG_SZ', '/d', '2GiB', '/f']);

  const winClear = await clearGoMemLimit({ platform: 'win32', execAsync: winExec, env: { GOMEMLIMIT: '2GiB' } });
  assert.equal(winClear.ok, true);
  assert.equal(winClear.cleared, true);
  assert.equal((await clearGoMemLimit({ platform: 'win32', execAsync: winExec, env: {} })).cleared, true);
  assert.equal((await clearGoMemLimit({ platform: 'win32', execAsync: async () => { const e = new Error('ERROR: Access is denied.'); e.code = 1; throw e; }, env: {} })).code, 'CLEAR_FAILED');

  // Unique host-redline hygiene on gomemlimit-service & conversation-archive (non-Law-7c patterns)
  const uniqueForbidden = [/\bInvoke-CimMethod\b/i, /\bwmic\b/i, /\bpowershell(?:\.exe)?\b/i, /\bSIGKILL\b/i, /\bTerminateProcess\b/i, /app\.asar/i, /(?:fetchTimer|timer)\.unref\s*\(/i];
  for (const rel of ['sidecars/daemon/gomemlimit-service.mjs', 'sidecars/daemon/conversation-archive.mjs']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const re of uniqueForbidden) assert.equal(re.test(src), false, `${rel} must contain 0 matches for ${re}`);
  }

  const tmpDir = makeTempDir('prism-gomem-');
  try {
    const linuxFile = path.join(tmpDir, 'environment.d', '90-obsidian-prism-gomemlimit.conf');
    assert.equal((await setGoMemLimit('2500MiB', { platform: 'linux', linuxEnvFile: linuxFile, env: {} })).currentValue, '2500MiB');
    assert.ok(fs.readFileSync(linuxFile, 'utf8').includes('GOMEMLIMIT=2500MiB'));
    assert.equal((await clearGoMemLimit({ platform: 'linux', linuxEnvFile: linuxFile, env: {} })).ok, true);
    assert.equal(fs.existsSync(linuxFile), false);

    const macPlist = path.join(tmpDir, 'LaunchAgents', 'com.obsidian-prism.gomemlimit.plist');
    const macCmds = [];
    const macExec = async (bin, args) => {
      macCmds.push([bin, ...args]);
      return args[0] === 'getenv' ? (macCmds.some((c) => c[1] === 'unsetenv') ? '' : '3GiB') : '';
    };
    assert.equal((await setGoMemLimit('3GiB', { platform: 'darwin', execAsync: macExec, macPlistPath: macPlist, env: {} })).currentValue, '3GiB');
    assert.ok(fs.readFileSync(macPlist, 'utf8').includes('<string>3GiB</string>'));
    assert.equal((await clearGoMemLimit({ platform: 'darwin', execAsync: macExec, macPlistPath: macPlist, env: {} })).ok, true);
    assert.equal(fs.existsSync(macPlist), false);
    assert.equal((await getGoMemLimitStatus({ platform: 'darwin', execAsync: macExec, macPlistPath: macPlist, env: {} })).configured, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Settings panel Memory/DB Guard + GOMEMLIMIT UI interaction
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevStorage = globalThis.localStorage;
  const { doc, mkEl } = createMiniDom();
  const dialog = mkEl('div'); dialog.setAttribute('role', 'dialog');
  const panel = mkEl('div');
  const h2 = mkEl('h2'); h2.textContent = 'Appearance';
  const anchor = mkEl('div'); anchor.className = 'space-y-2';
  panel.appendChild(h2); panel.appendChild(anchor); dialog.appendChild(panel); doc.body.appendChild(dialog);

  const repoCalls = [];
  const storeMem = new Map();
  const state = { ...settingsPanel.getDefaultSettingsPatch(), autoArchiveOnExit: false };
  globalThis.document = doc;
  globalThis.localStorage = { getItem: (k) => storeMem.get(k) || null, setItem: (k, v) => storeMem.set(k, String(v)), removeItem: (k) => storeMem.delete(k) };
  globalThis.window = {
    document: doc,
    localStorage: globalThis.localStorage,
    __agPrismRepoBridge: (p) => {
      repoCalls.push(p);
      if (p.action === 'storage-health') return { ok: true, totalMb: 2048, mainCount: 25, subagentCount: 180, subagentMb: 1200, lsMemoryMb: 4300, warn: true, autoArchiveOnExit: false, latestBatch: { batchName: 'batch-2026-11-24T10-00-00-abcd1234' } };
      if (p.action === 'gomemlimit-status') return { ok: true, configured: false, currentValue: '' };
      if (p.action === 'gomemlimit-set') return { ok: true, configured: true, currentValue: p.value, appliedValue: p.value, restartRequired: true };
      if (p.action === 'gomemlimit-clear') return { ok: true, configured: false, currentValue: '', cleared: true };
      return { ok: true, scheduled: true };
    },
  };
  try {
    settingsPanel.mountOrSyncSettingsSection({
      version: '1.0.7',
      getLang: () => 'en',
      uiText: (l) => i18nLocales.getUiStrings(l),
      isZh: () => false,
      i18nCore,
      formatSettingsSummary: () => 'summary',
      resolveSettingRowActiveValue: (k) => state[k],
      isSettingButtonMatch: (_k, valJson, cur) => JSON.parse(valJson) === cur,
      saveSetting: (k, v) => { state[k] = v; },
      saveSettingsBatch: (p) => Object.assign(state, p),
      getThoughtTranslateMode: () => state.thoughtTranslate,
      handledGroupClicks: new WeakSet(),
      runSettingsGroupGlide: () => {},
      runGuardedMut: (fn) => fn(),
    });
    await new Promise((r) => setTimeout(r, 15));
    const sec = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    sec.querySelector('[data-ag-cs-auto-archive-exit="on"]').click();
    assert.equal(state.autoArchiveOnExit, true);
    assert.ok(repoCalls.some((c) => c.action === 'storage-auto-exit' && c.autoArchiveOnExit === true));

    const archBox = sec.querySelector('[data-ag-cs-archive-restart-box="1"]');
    assert.equal(archBox.hidden, true);
    sec.querySelector('[data-ag-cs-archive-restart="1"]').click();
    assert.equal(archBox.hidden, false);
    sec.querySelector('[data-ag-cs-archive-restart-confirm="1"]').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(repoCalls.some((c) => c.action === 'archive-and-restart' && c.confirm === true));

    sec.querySelector('[data-ag-cs-gomemlimit-apply="1"]').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(repoCalls.some((c) => c.action === 'gomemlimit-set' && c.value === '2GiB'));
    sec.querySelector('[data-ag-cs-gomemlimit-clear="1"]').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(repoCalls.some((c) => c.action === 'gomemlimit-clear'));
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevStorage;
  }
});

test('LS Guard Adversarial regressions: Map.size auto-exit flush, v2.34 stepCount=0 parity, Electron-as-Node/selfPid, real host busy/sidebar DOM, concurrency/forceBusy, DelegatedUsage reopen & installer parity', async () => {
  const tmpRoot = makeTempDir('prism-adv-rev-');
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevStorage = globalThis.localStorage;
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    const cacheFile = path.join(tmpRoot, 'usage-cache.json');
    const guardStateFile = path.join(tmpRoot, 'guard-state.json');
    fs.mkdirSync(convDir, { recursive: true });
    const now = Date.now();
    const fourHoursAgo = new Date(now - 4 * 3600000);
    const tenMinAgo = new Date(now - 10 * 60000);

    const discOnlySubId = makeGuid(201);
    const mainRefId = makeGuid(200);
    const activeWalSubId = makeGuid(202);
    for (const [id, dt] of [[discOnlySubId, fourHoursAgo], [activeWalSubId, fourHoursAgo], [mainRefId, fourHoursAgo]]) {
      const db = path.join(convDir, `${id}.db`);
      fs.writeFileSync(db, Buffer.alloc(2048, 3));
      fs.utimesSync(db, dt, dt);
      const shm = path.join(convDir, `${id}.db-shm`);
      fs.writeFileSync(shm, Buffer.alloc(64, 1));
      fs.utimesSync(shm, new Date(now), new Date(now));
    }
    const freshWal = path.join(convDir, `${activeWalSubId}.db-wal`);
    fs.writeFileSync(freshWal, Buffer.alloc(512, 5));
    fs.utimesSync(freshWal, tenMinAgo, tenMinAgo);
    const emptyWal = path.join(convDir, `${discOnlySubId}.db-wal`);
    fs.writeFileSync(emptyWal, Buffer.alloc(0));
    fs.utimesSync(emptyWal, new Date(now), new Date(now));

    const daemon = new PrismDaemon({ rootDir: ROOT, usageCachePath: cacheFile, storageGuardStatePath: guardStateFile, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    if (!daemon._discoveredSubagentsByScope) daemon._discoveredSubagentsByScope = new Map();
    daemon._discoveredSubagentsByScope.set('local', new Map([[discOnlySubId, { parentId: mainRefId }], [activeWalSubId, { parentId: mainRefId }]]));

    const autoRes = await daemon._maybeRunAutoArchiveOnExit({ forceSawHost: true, autoArchiveOnExit: true, convDir, archiveDir, settleMs: 0, recheckGapMs: 0, checkRunning: () => false });
    assert.equal(autoRes.ran, true);
    assert.equal(autoRes.result.movedCount, 1);
    assert.equal(fs.existsSync(path.join(convDir, `${discOnlySubId}.db`)), false);
    assert.equal(fs.existsSync(path.join(convDir, `${activeWalSubId}.db`)), true);

    // Non-sparse v2.34+ summary preserves subagent & protectedMain
    const subKeepId = makeGuid(203);
    const mainKeepId = makeGuid(204);
    arch.saveCatalogIndex(archiveDir, {
      [subKeepId]: { status: 'CASCADE_RUN_STATUS_1', swarmId: 'swarm-keep', lastModifiedTime: fourHoursAgo.toISOString() },
      [mainKeepId]: { summary: 'Protected Main', status: 'CASCADE_RUN_STATUS_1', lastModifiedTime: fourHoursAgo.toISOString() },
    }, { extraSignals: { protectedMainIds: [mainKeepId] } });
    arch.saveCatalogIndex(archiveDir, {
      [subKeepId]: { summary: 'Worker Run', status: 'CASCADE_RUN_STATUS_1', stepCount: 25, lastModifiedTime: fourHoursAgo.toISOString() },
      [mainKeepId]: { summary: 'Protected Main', status: 'CASCADE_RUN_STATUS_1', stepCount: 18, lastModifiedTime: fourHoursAgo.toISOString() },
    });
    const idxAfter = arch.loadCatalogIndex(archiveDir);
    assert.equal(idxAfter.entries[subKeepId]?.subagent, true);
    assert.equal(idxAfter.entries[subKeepId]?.stepCount, 25);
    assert.equal(idxAfter.entries[mainKeepId]?.protectedMain, true);

    // v2.34+ searchConversations/Redux stepCount=0 + 3s mtime offset -> 0 cache miss
    const mixedCid = makeGuid(205);
    const rpcSec = 1763620000;
    const dbSec = rpcSec + 3;
    daemon._putUsageDiskCache(mixedCid, 45, rpcSec, makeUsageRec(mixedCid, { total: 64000, calls: 6, stepCount: 45, lastModifiedSec: rpcSec, dbMtimeSec: dbSec, dbSize: 8192 }), 'local', { dbMtimeSec: dbSec, dbSize: 8192 });
    daemon._flushUsageDiskCache();
    daemon._lazyLsClient = {
      server: { port: 0, csrf: '', pid: 1, mode: 'renderer-proxy' },
      call: async (method) => (method === 'GetAllCascadeTrajectories' ? { _scopeHint: 'local', trajectorySummaries: { [mixedCid]: { stepCount: 0, lastModifiedTime: { seconds: String(rpcSec) } } } } : {}),
      trajectory: async () => { throw new Error('Must NOT invoke GetCascadeTrajectory on unchanged v2.34 stepCount=0'); },
    };
    daemon._discoverLocalAppConversations = async () => ({ conversations: [{ id: mixedCid, dbMtimeMs: dbSec * 1000, mtimeMs: dbSec * 1000, dbSize: 8192 }] });
    const mixedList = await daemon.fetchUsageRollupBatch([], { action: 'list-summaries', scopeKey: 'local' });
    const mixedSum = mixedList.summaries.find((s) => s.id === mixedCid);
    assert.equal(mixedSum.stepCount, 45);
    assert.equal(mixedSum.diskUnchanged, true);

    const storeMem = new Map([['test:adv:cache', JSON.stringify({ [mixedCid]: makeUsageRec(mixedCid, { total: 64000, calls: 6, stepCount: 45, lastModifiedSec: rpcSec, dbMtimeSec: dbSec, dbSize: 8192 }) })]]);
    globalThis.localStorage = { getItem: (k) => (storeMem.has(k) ? storeMem.get(k) : null), setItem: (k, v) => storeMem.set(k, String(v)) };
    globalThis.document = { title: 'obsidian-prism - Antigravity', body: {}, querySelector: () => null };
    let advFetchCalls = 0;
    globalThis.window = {
      __agPrismUsageBridge: {
        isOnline: () => true,
        listSummaries: async () => mixedList,
        fetchBatch: async () => { advFetchCalls += 1; return { ok: true, records: [] }; },
      },
    };
    const ctl = homeStudioPanel.createHomeStudioPanelController({
      usageCore, storageUsageCacheKey: 'test:adv:cache', isDestroyed: () => false, getHomeLayout: () => 'studio', getLang: () => 'en',
      uiText: () => ({}), getDisplayName: () => 'Dev',
      ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: { [mixedCid]: { stepCount: 0, lastModifiedTime: { seconds: rpcSec } } } } }) }, svc: {} }),
      canMountRealCanvas: () => false, setAttrIfChanged: () => {}, runGuardedMut: (fn) => fn(),
    });
    await ctl.refreshUsageRollup(true);
    assert.equal(advFetchCalls, 0);
    globalThis.window.__agPrismUsageBridge.listSummaries = async () => ({ ok: true, scopeKey: 'local', records: [], summaries: [{ id: mixedCid, stepCount: 0, lastModifiedSec: rpcSec }] });
    await ctl.refreshUsageRollup(true);
    assert.equal(advFetchCalls, 0);

    // Electron-as-Node runtime fallback & selfPid exclusion
    const fakeElectronExe = path.join(tmpRoot, 'Antigravity.exe');
    const fakeNodeExe = path.join(tmpRoot, 'node.exe');
    fs.writeFileSync(fakeElectronExe, 'stub');
    fs.writeFileSync(fakeNodeExe, 'stub');
    const noGlobalNode = arch.resolveArchiveNodeRuntime(fakeElectronExe, { platform: 'win32', whichSync: () => '', existsSync: (p) => path.resolve(p) === path.resolve(fakeElectronExe) });
    assert.equal(noGlobalNode.useElectronAsNode, true);
    const withGlobalNode = arch.resolveArchiveNodeRuntime(fakeElectronExe, { platform: 'win32', whichSync: () => `${fakeNodeExe}\r\n`, existsSync: (p) => path.resolve(p) === path.resolve(fakeNodeExe) || path.resolve(p) === path.resolve(fakeElectronExe) });
    assert.equal(withGlobalNode.useElectronAsNode, false);
    assert.equal(arch.parseWindowsTasklistCsv('"Antigravity.exe","55555","Console","1","50,000 K"', { selfPid: 55555 }), false);
    assert.equal(arch.parseWindowsTasklistCsv('"Antigravity.exe","55555","Console","1","50,000 K"\r\n"Antigravity.exe","66666","Console","1","120,000 K"', { selfPid: 55555 }), true);
    assert.equal(arch.parseWindowsTasklistCsv('"language_server.exe","55555","Console","1","200,000 K"', { selfPid: 55555 }), true);

    // Real busy selectors (input-cancel-button) & sidebar visibleMainIds excluding subagent-node
    const { doc: idleDom, mkEl } = createMiniDom();
    const modalCancel = mkEl('button'); modalCancel.setAttribute('data-testid', 'cancel-button'); idleDom.body.appendChild(modalCancel);
    const hiddenStop = mkEl('button'); hiddenStop.setAttribute('data-testid', 'input-cancel-button'); hiddenStop.hidden = true; idleDom.body.appendChild(hiddenStop);
    const idleCheckExpr = buildRendererRpcExpression('CheckHostIdleState', {});
    assert.equal((await vm.runInContext(idleCheckExpr, vm.createContext({ document: idleDom, Promise }))).data.idle, true);
    const realStopBtn = mkEl('button'); realStopBtn.setAttribute('data-testid', 'input-cancel-button'); idleDom.body.appendChild(realStopBtn);
    assert.equal((await vm.runInContext(idleCheckExpr, vm.createContext({ document: idleDom, Promise }))).data.idle, false);
    assert.equal(vm.runInNewContext(buildStorageGuardBannerExpression({ autoArchiveOnExit: false, copy: {} }), { document: idleDom, window: {} }).reason, 'busy');

    const { doc: sbDom, mkEl: mkSbEl } = createMiniDom();
    const sidebarMainId = makeGuid(210);
    const inlineSubCardId = makeGuid(211);
    const sbRow = mkSbEl('div'); sbRow.setAttribute('data-testid', 'conversation-row-sidebar'); sbRow.setAttribute('data-cascade-id', sidebarMainId); sbDom.body.appendChild(sbRow);
    const subNode = mkSbEl('div'); subNode.setAttribute('data-testid', 'subagent-node');
    const subLink = mkSbEl('a'); subLink.setAttribute('href', `/cascade/${inlineSubCardId}`); subLink.setAttribute('data-cascade-id', inlineSubCardId); subNode.appendChild(subLink); sbDom.body.appendChild(subNode);
    sbDom.body.__reactContainer$test = {
      memoizedProps: { value: { getUserStatus: async () => ({}), getCascadeTrajectory: async () => ({}), getAllCascadeTrajectories: async () => ({ trajectorySummaries: {} }) } },
      child: null, sibling: null,
    };
    const sumsRes = await vm.runInContext(
      buildRendererRpcExpression('GetAllCascadeTrajectories', { includeVisibleMainIds: true }),
      vm.createContext({ document: sbDom, location: { href: 'vscode-file://vscode-app/workbench.html' }, window: {}, Promise })
    );
    assert.deepEqual([...sumsRes.data.visibleMainIds], [sidebarMainId]);

    // Concurrency lock & forceBusy stripping
    let releaseFirst = null;
    let markEntered;
    const enteredIdle = new Promise((r) => { markEntered = r; });
    let concurrentSpawns = 0;
    const p1 = daemon.executeRepoAction({
      action: 'archive-and-restart', confirm: true,
      _testOverrides: { convDir, archiveDir, skipUsageSnapshot: true, checkIdle: () => new Promise((r) => { releaseFirst = () => r({ idle: true }); markEntered(); }), detectHost: async () => ({ pid: 1001, exePath: fakeElectronExe }), spawnHook: () => { concurrentSpawns += 1; return { spawned: true, method: 'mock' }; } },
    });
    const p2 = await daemon.executeRepoAction({ action: 'archive-and-restart', confirm: true, _testOverrides: { convDir, archiveDir, skipUsageSnapshot: true, checkIdle: async () => ({ idle: true }), spawnHook: () => { concurrentSpawns += 1; return { spawned: true }; } } });
    assert.equal(p2.code, 'ARCHIVE_IN_PROGRESS');
    await enteredIdle;
    releaseFirst();
    assert.equal((await p1).ok, true);
    assert.equal(concurrentSpawns, 1);
    assert.equal((await daemon.executeRepoAction({ action: 'archive-and-restart', confirm: true, forceBusy: true, _testOverrides: { convDir, archiveDir, checkIdle: async () => ({ idle: false, runningCount: 1 }) } })).code, 'HOST_BUSY');

    // DelegatedUsage re-fetches reopened child & honors raw.status over stale summary.status
    let delNow = 20_000_000;
    const reopenedId = makeGuid(220);
    const staleSumRunningId = makeGuid(221);
    const delCalls = [];
    let summariesState = { [staleSumRunningId]: { status: 'CASCADE_RUN_STATUS_1', stepCount: 3, lastModifiedTime: '2026-11-24T00:00:00Z' } };
    const del = new DelegatedUsage({
      server: { mode: 'renderer-proxy' },
      reader: { get summaries() { return summariesState; } },
      trajectory: async (id) => {
        delCalls.push(id);
        return {
          status: id === staleSumRunningId ? 'CASCADE_RUN_STATUS_2' : 'CASCADE_RUN_STATUS_1',
          trajectory: { cascadeId: id, steps: [], generatorMetadata: [{ stepIndices: [0], chatModel: { usage: { inputTokens: 100, outputTokens: 20, responseId: `r-${id}-${delCalls.length}` } } }] },
        };
      },
    }, { now: () => delNow, refreshMs: 1000 });
    const parentRaw = { trajectory: { cascadeId: makeGuid(219), steps: [], generatorMetadata: [] } };
    del.request('s1', makeGuid(219), parentRaw, { knownIds: [reopenedId, staleSumRunningId] });
    await del.idle();
    summariesState = {
      [reopenedId]: { status: 'CASCADE_RUN_STATUS_2', stepCount: 9, lastModifiedTime: '2026-11-24T01:00:00Z' },
      [staleSumRunningId]: { status: 'CASCADE_RUN_STATUS_1', stepCount: 3, lastModifiedTime: '2026-11-24T00:00:00Z' },
    };
    delNow += 5000;
    del.request('s1', makeGuid(219), parentRaw, { knownIds: [reopenedId, staleSumRunningId] });
    await del.idle();
    assert.equal(delCalls.filter((x) => x === reopenedId).length, 2);
    assert.equal(delCalls.filter((x) => x === staleSumRunningId).length, 2);

    // Linux custom homeDir ignores XDG_CONFIG_HOME, EN restore HOST_BUSY has 0 CJK & 3-platform purge-data parity
    assert.equal(settingsPanel.getDefaultSettingsPatch().autoArchiveOnExit, false);
    const customLinuxHome = path.join(tmpRoot, 'linux-home');
    assert.equal((await setGoMemLimit('2GiB', { platform: 'linux', homeDir: customLinuxHome, env: { XDG_CONFIG_HOME: path.join(tmpRoot, 'wrong-xdg') } })).ok, true);
    assert.equal(fs.existsSync(path.join(customLinuxHome, '.config', 'environment.d', '90-obsidian-prism-gomemlimit.conf')), true);
    assert.equal(fs.existsSync(path.join(tmpRoot, 'wrong-xdg')), false);

    const { doc: enDoc, mkEl: mkEnEl } = createMiniDom();
    const dlg = mkEnEl('div'); dlg.setAttribute('role', 'dialog');
    const pnl = mkEnEl('div'); const h2 = mkEnEl('h2'); h2.textContent = 'Appearance'; const anc = mkEnEl('div'); anc.className = 'space-y-2';
    pnl.appendChild(h2); pnl.appendChild(anc); dlg.appendChild(pnl); enDoc.body.appendChild(dlg);
    const enState = { ...settingsPanel.getDefaultSettingsPatch() };
    globalThis.document = enDoc;
    globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.window = {
      document: enDoc, localStorage: globalThis.localStorage,
      __agPrismRepoBridge: (p) => {
        if (p.action === 'storage-health') return { ok: true, totalMb: 500, mainCount: 5, subagentCount: 2, subagentMb: 20, warn: false, autoArchiveOnExit: false, latestBatch: { batchName: 'batch-2026-11-24T10-00-00-aaaa1111' } };
        if (p.action === 'restore-archive' && p.confirm) return { ok: false, code: 'HOST_BUSY', error: '检测到 AI 正在生成' };
        return { ok: true };
      },
    };
    settingsPanel.mountOrSyncSettingsSection({
      version: '1.0.7', getLang: () => 'en', uiText: (l) => i18nLocales.getUiStrings(l), isZh: () => false, i18nCore,
      formatSettingsSummary: () => 'summary', resolveSettingRowActiveValue: (k) => enState[k],
      isSettingButtonMatch: (_k, valJson, cur) => JSON.parse(valJson) === cur,
      saveSetting: (k, v) => { enState[k] = v; }, saveSettingsBatch: (p) => Object.assign(enState, p),
      getThoughtTranslateMode: () => enState.thoughtTranslate, handledGroupClicks: new WeakSet(), runSettingsGroupGlide: () => {}, runGuardedMut: (fn) => fn(),
    });
    await new Promise((r) => setTimeout(r, 15));
    const sec = enDoc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    sec.querySelector('[data-ag-cs-storage-restore="1"]').click();
    sec.querySelector('[data-ag-cs-storage-restore-confirm="1"]').click();
    await new Promise((r) => setTimeout(r, 15));
    const statusChip = sec.querySelector('[data-ag-cs-archive-action-status]');
    assert.ok(statusChip && statusChip.textContent.length > 0 && !CJK_RE.test(statusChip.textContent));

    for (const rel of ['tools/install-plugin.cjs', 'installer/setup/Program.cs', 'installer/macos/Setup/main.swift']) {
      assert.ok(fs.readFileSync(path.join(ROOT, rel), 'utf8').includes('obsidian-prism-storage-guard-state.json'));
    }

    await daemon.stop(false);
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevStorage;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('LS Guard Follow-ups 1-4: language="auto" resolution, sync stop() flush, Watcher contracts, columnar __uiSlice & cold storage-health catalog refresh', async () => {
  // 1) Static import contract (0 dynamic await import of conversation-archive.mjs)
  const loopSrc = fs.readFileSync(path.join(ROOT, 'src/daemon/daemon-loop.mjs'), 'utf8');
  assert.match(loopSrc, /^import \* as conversationArchive from '\.\.\/\.\.\/sidecars\/daemon\/conversation-archive\.mjs';/m);
  for (const rel of ['sidecars/daemon/main.mjs', 'src/daemon/daemon-loop.mjs', 'src/daemon/storage-guard-actions.mjs', 'src/daemon/storage-guard-coordinator.mjs']) {
    assert.equal(/await\s+import\([^)]*conversation-archive\.mjs/.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')), false);
  }

  // 2) Columnar __uiSlice encoding
  const autoExpr = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'auto' });
  assert.ok(autoExpr.includes('"keys":[') && autoExpr.includes('"vals":{'));

  const tmpRoot = makeTempDir('prism-followups-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    const guardStateFile = path.join(tmpRoot, 'guard-state.json');
    fs.mkdirSync(convDir, { recursive: true });
    const subId = makeGuid(301);
    const now = Date.now();
    const oldTime = new Date(now - 5 * 3600000);
    fs.writeFileSync(path.join(convDir, `${subId}.db`), Buffer.alloc(1024, 1));
    fs.utimesSync(path.join(convDir, `${subId}.db`), oldTime, oldTime);
    arch.saveCatalogIndex(archiveDir, { [subId]: { summary: 'Worker AutoLang', status: 'CASCADE_RUN_STATUS_1', parentConversationId: makeGuid(300), lastModifiedTime: oldTime.toISOString() } });

    const daemon = new PrismDaemon({ rootDir: ROOT, storageGuardStatePath: guardStateFile, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    daemon.ensureLsClient = async () => ({ call: async () => ({ trajectorySummaries: {} }) });
    daemon.cdp = { ...daemon.cdp, readConfig: () => ({ ...cdp.DEFAULT_CONFIG, language: 'auto', lang: 'auto' }) };

    for (const [pageLang, systemLocale, expectedLang] of [['zh-CN', 'en-US', 'zh-CN'], ['ja', 'en-US', 'ja'], ['', 'zh_TW.UTF-8', 'zh-CN']]) {
      let lastBannerExpr = '';
      daemon._storageGuardBannerShownAt = 0;
      daemon.sessions.set('ws://local-lang', {
        url: 'vscode-file://vscode-app/workbench.html',
        title: 'Antigravity',
        session: {
          closed: false,
          send: async (_m, p) => {
            if (p.expression.includes('data-ag-cs-lang')) return { result: { value: pageLang } };
            lastBannerExpr = p.expression;
            return { result: { value: { mounted: true } } };
          },
          evaluate: async () => ({ dismissed: true }),
        },
      });
      const res = await daemon._checkStorageGuardAndNotify({ convDir, archiveDir, lsMemoryMb: 4800, systemLocale, checkIdle: async () => ({ idle: true }), now: now + 1000 });
      assert.equal(res.shown, true);
      assert.equal(res.lang, expectedLang);
      const { doc } = createMiniDom();
      vm.runInNewContext(lastBannerExpr, { document: doc, window: {} });
      assert.equal(doc.querySelector('.ag-sg-title').textContent, i18nLocales.getUiStrings(expectedLang).storageGuardTitle);
    }
    await daemon.stop(false, { skipAutoArchive: true });

    // Synchronous stop() flush & detached archive spawn + negative guards
    const mainId = makeGuid(310);
    const subSyncId = makeGuid(311);
    const stopDaemon = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    stopDaemon._sawLiveHost = true;
    stopDaemon._rememberVisibleMainIds([mainId]);
    stopDaemon._rememberDiscoveredSubagentList([{ id: subSyncId, parentId: mainId }], 'local');
    let syncSpawned = null;
    const stopPromise = stopDaemon.stop(false, { convDir, archiveDir, autoArchiveOnExit: true, spawnHook: (arg) => { syncSpawned = arg; return { spawned: true }; } });
    assert.ok(syncSpawned && syncSpawned.payload.action === 'auto-exit-archive' && syncSpawned.payload.settleMs === 4000);
    const flushedIdx = arch.loadCatalogIndex(archiveDir);
    assert.equal(flushedIdx?.entries?.[subSyncId]?.subagent, true);
    assert.equal(flushedIdx?.entries?.[mainId]?.protectedMain, true);
    await stopPromise;

    for (const opts of [
      { clean: true, saw: true, uninst: false, enabled: true },
      { clean: false, saw: true, uninst: true, enabled: true },
      { clean: false, saw: true, uninst: false, enabled: false },
      { clean: false, saw: false, uninst: false, enabled: true },
    ]) {
      const d = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
      d._sawLiveHost = opts.saw;
      d._isUninstalling = opts.uninst;
      let called = false;
      await d.stop(opts.clean, { convDir, archiveDir, autoArchiveOnExit: opts.enabled, spawnHook: () => { called = true; return { spawned: true }; } });
      assert.equal(called, false);
    }

    // Cold v2.34+ storage-health refreshes catalog index with 0 GetCascadeTrajectory RPCs
    const { doc: coldDom, mkEl } = createMiniDom();
    const sidebarMainId = makeGuid(320);
    const chapterMainId = makeGuid(321);
    const domWorkerId = makeGuid(322);
    const mgrWorkerId = makeGuid(323);
    const storeDelegatedId = makeGuid(324);
    const laterDelegatedId = makeGuid(325);
    const sbRow = mkEl('div'); sbRow.setAttribute('data-testid', 'conversation-row-sidebar'); sbRow.setAttribute('data-cascade-id', sidebarMainId); coldDom.body.appendChild(sbRow);
    const domSubNode = mkEl('div'); domSubNode.setAttribute('data-testid', 'subagent-node'); domSubNode.setAttribute('data-parent-id', sidebarMainId);
    const domSubLink = mkEl('a'); domSubLink.setAttribute('data-cascade-id', domWorkerId); domSubNode.appendChild(domSubLink); coldDom.body.appendChild(domSubNode);
    const agentMgrStub = {
      peek: () => null,
      getAgentStates: () => new Map([[sidebarMainId, { getState: () => ({ cascadeId: sidebarMainId, status: 'CASCADE_RUN_STATUS_1', trajectorySlice: { steps: [{ step: { case: 'invokeSubagent', value: { conversationId: mgrWorkerId, results: [{ conversationId: sidebarMainId }] } } }] } }) }]]),
    };
    coldDom.body.__reactContainer$cold = {
      memoizedProps: { value: { getUserStatus: async () => ({}), getCascadeTrajectory: async () => { throw new Error('Must NOT call GetCascadeTrajectory'); }, getAllCascadeTrajectories: async () => ({ trajectorySummaries: {} }) } },
      child: { memoizedProps: { value: agentMgrStub }, child: null, sibling: null },
      sibling: null,
    };
    const rpcOut = await vm.runInContext(buildRendererRpcExpression('GetAllCascadeTrajectories', { includeVisibleMainIds: true }), vm.createContext({ document: coldDom, location: { href: 'vscode-file://vscode-app/workbench.html' }, window: {}, Promise }));
    const norm = normalizeRendererSummaries(rpcOut.data);
    assert.deepEqual(norm.visibleMainIds, [sidebarMainId]);
    assert.deepEqual((norm.discoveredSubagentIds || []).map((x) => x.id).sort(), [domWorkerId, mgrWorkerId].sort());

    const agDir = path.join(tmpRoot, 'antigravity');
    const cDir = path.join(agDir, 'conversations');
    const chapDir = path.join(agDir, 'chapter_titles');
    const aDir = path.join(agDir, 'conversations_archive');
    fs.mkdirSync(cDir, { recursive: true });
    fs.mkdirSync(chapDir, { recursive: true });
    for (const id of [sidebarMainId, chapterMainId, domWorkerId, mgrWorkerId, storeDelegatedId, laterDelegatedId]) {
      const f = path.join(cDir, `${id}.db`);
      fs.writeFileSync(f, Buffer.alloc(2048, 3));
      fs.utimesSync(f, oldTime, oldTime);
    }
    fs.writeFileSync(path.join(chapDir, `${chapterMainId}.json`), '{}');
    arch.saveCatalogIndex(aDir, { [sidebarMainId]: { summary: 'Old Main', status: 'CASCADE_RUN_STATUS_1', lastModifiedTime: oldTime.toISOString() } });

    const coldDaemon = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    coldDaemon._lazyStore = {
      sessions: new Map([[sidebarMainId, { data: { delegatedConversations: [storeDelegatedId, chapterMainId] } }]]),
      client: { reader: { summaries: { [sidebarMainId]: { summary: 'Old Main' } } } },
    };
    let lsListCalls = 0;
    coldDaemon.ensureLsClient = async () => ({ call: async (m) => { if (m === 'GetAllCascadeTrajectories') { lsListCalls += 1; return norm; } throw new Error(`Unexpected RPC: ${m}`); } });
    assert.equal((await coldDaemon._handleStorageAction('storage-health', { convDir: cDir, archiveDir: aDir, lsMemoryMb: 512, now }, { force: false })).ok, true);
    assert.equal(lsListCalls, 1);
    const idx1 = arch.loadCatalogIndex(aDir);
    assert.equal(idx1.entries[sidebarMainId]?.protectedMain, true);
    assert.equal(idx1.entries[domWorkerId]?.subagent, true);
    assert.equal(idx1.entries[mgrWorkerId]?.subagent, true);
    assert.equal(idx1.entries[storeDelegatedId]?.subagent, true);
    assert.notEqual(idx1.entries[chapterMainId]?.subagent, true);

    coldDaemon._storageHealthCache = null;
    coldDaemon._storageHealthAt = 0;
    coldDaemon._lazyStore.sessions.set(sidebarMainId, { data: { delegatedConversations: [storeDelegatedId, laterDelegatedId] } });
    assert.equal((await coldDaemon._handleStorageAction('storage-health', { convDir: cDir, archiveDir: aDir, lsMemoryMb: 512, now: now + 60000 }, { force: false })).ok, true);
    assert.equal(lsListCalls, 1);
    assert.equal(arch.loadCatalogIndex(aDir).entries[laterDelegatedId]?.subagent, true);
    await coldDaemon.stop(false, { skipAutoArchive: true });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Win/macOS Watcher autoArchiveOnExit fallback contracts
  const winWatcherSrc = fs.readFileSync(path.join(ROOT, 'installer/watcher/Program.cs'), 'utf8');
  for (const needle of ['hadLiveHost', 'IsAutoArchiveOnExitAllowed', 'IsAutoArchiveOnExitEnabled', 'autoArchiveOnExit', 'IsAntigravityOrLanguageServerRunning', 'language_server', 'HasActiveArchiveLockOrRecentRestore', '.archive.lock', 'WaitExitSafe(exitEvent, 4000)', 'conversation-archive.mjs', '--archive --subagent-hours=2', 'IsUnsafeReparsePoint', '"recordedAt"', '.archive-task-active.json', 'IsProcessIdAlive']) {
    assert.ok(winWatcherSrc.includes(needle), `Windows Watcher Program.cs must include ${needle}`);
  }
  assert.equal(/app\.asar/i.test(winWatcherSrc), false);
  assert.equal(/\.Kill\s*\(|taskkill/i.test(winWatcherSrc.slice(winWatcherSrc.indexOf('RunAutoArchiveOnExitFallbackAsync'))), false);

  const macWatcherSrc = fs.readFileSync(path.join(ROOT, 'installer/macos/Watcher/main.swift'), 'utf8');
  for (const needle of ['hadLiveHost', 'isAutoArchiveOnExitAllowed', 'isAutoArchiveOnExitEnabled', 'autoArchiveOnExit', 'isAntigravityOrLanguageServerRunning', 'language_server', 'hasActiveArchiveLockOrRecentRestore', '.archive.lock', 'sleepInterruptible(seconds: 4.0', 'conversation-archive.mjs', '"--archive", "--subagent-hours=2"', 'isSymbolicLinkOrUnsafePath', '"recordedAt"', '.archive-task-active.json', 'isProcessIdAlive']) {
    assert.ok(macWatcherSrc.includes(needle), `macOS Watcher main.swift must include ${needle}`);
  }
  assert.equal(/app\.asar/i.test(macWatcherSrc), false);
  assert.equal(/SIGKILL|killall|pkill/i.test(macWatcherSrc.slice(macWatcherSrc.indexOf('runAutoArchiveOnExitFallback'))), false);
});

test('LS Guard Adversarial follow-ups: langProbe precedence, collapsed-sidebar protection, cooldown signalsOnly, manual/superseded stop guard & active-task coordination', async () => {
  const tmpRoot = makeTempDir('prism-adv-followup-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    const guardStateFile = path.join(tmpRoot, 'guard-state.json');
    fs.mkdirSync(convDir, { recursive: true });
    const now = Date.now();
    const oldTime = new Date(now - 5 * 3600000);
    const subId = makeGuid(401);
    const parentId = makeGuid(400);
    fs.writeFileSync(path.join(convDir, `${subId}.db`), Buffer.alloc(1024, 2));
    fs.utimesSync(path.join(convDir, `${subId}.db`), oldTime, oldTime);
    arch.saveCatalogIndex(archiveDir, { [subId]: { summary: 'Worker', status: 'CASCADE_RUN_STATUS_1', parentConversationId: parentId, lastModifiedTime: oldTime.toISOString() } });

    const daemon = new PrismDaemon({ rootDir: ROOT, storageGuardStatePath: guardStateFile, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    daemon.ensureLsClient = async () => ({ call: async () => ({ trajectorySummaries: {} }) });
    daemon.cdp = { ...daemon.cdp, readConfig: () => ({ ...cdp.DEFAULT_CONFIG, language: 'auto', lang: 'auto' }) };

    for (const [domAttr, htmlLang, navLang, expectedLang] of [['auto', 'en', 'zh-CN', 'zh-CN'], [null, 'en', 'zh-CN', 'zh-CN'], [null, 'ja', '', 'ja']]) {
      let lastBannerExpr = '';
      daemon._storageGuardBannerShownAt = 0;
      daemon.sessions.set('ws://local-probe', {
        url: 'vscode-file://vscode-app/workbench.html',
        title: 'Antigravity',
        session: {
          closed: false,
          send: async (_m, p) => {
            if (p.expression.includes('data-ag-cs-lang')) {
              return { result: { value: vm.runInNewContext(p.expression, { document: { documentElement: { getAttribute: () => domAttr, lang: htmlLang } }, navigator: navLang ? { language: navLang, languages: [navLang] } : {} }) } };
            }
            lastBannerExpr = p.expression;
            return { result: { value: { mounted: true } } };
          },
          evaluate: async () => ({ dismissed: true }),
        },
      });
      const res = await daemon._checkStorageGuardAndNotify({ convDir, archiveDir, lsMemoryMb: 4800, systemLocale: 'en-US', checkIdle: async () => ({ idle: true }), now: now + 1000 });
      assert.equal(res.lang, expectedLang);
      const { doc } = createMiniDom();
      vm.runInNewContext(lastBannerExpr, { document: doc, window: {} });
      assert.equal(doc.querySelector('.ag-sg-title').textContent, i18nLocales.getUiStrings(expectedLang).storageGuardTitle);
      if (expectedLang === 'zh-CN') assert.equal(doc.querySelector('.ag-sg-close').getAttribute('aria-label'), '关闭');
    }

    // Collapsed sidebar must not leak parent conversationId from ancestor fiber
    const collapsedParent = makeGuid(410);
    const collapsedSub = makeGuid(411);
    const cooldownNewWorker = makeGuid(412);
    const { doc: collapsedDoc, mkEl } = createMiniDom();
    const subCard = mkEl('div'); subCard.setAttribute('data-testid', 'subagent-node'); subCard.setAttribute('data-parent-id', collapsedParent);
    subCard.__reactFiber$adv = { memoizedProps: { subagentId: collapsedSub, parentConversationId: collapsedParent }, return: { memoizedProps: { conversationId: collapsedParent, cascadeId: collapsedParent }, return: null } };
    collapsedDoc.body.appendChild(subCard);
    collapsedDoc.body.__reactContainer$adv = { memoizedProps: { value: { getUserStatus: async () => ({}), getCascadeTrajectory: async () => { throw new Error('no'); } } }, child: null, sibling: null };
    const coldOut = await vm.runInContext(buildRendererRpcExpression('GetAllCascadeTrajectories', { includeVisibleMainIds: true }), vm.createContext({ document: collapsedDoc, location: { href: 'vscode-file://vscode-app/workbench.html' }, window: {}, Promise }));
    assert.deepEqual((normalizeRendererSummaries(coldOut.data).discoveredSubagentIds || []).map((x) => x.id), [collapsedSub]);

    arch.saveCatalogIndex(archiveDir, {}, { mergeExisting: true, extraSignals: { protectedMainIds: new Set([collapsedParent]) } });
    arch.saveCatalogIndex(archiveDir, {}, { mergeExisting: true, extraSignals: { discoveredSubagents: new Map([[collapsedParent, { parentId: makeGuid(499) }]]) } });
    const guardedIdx = arch.loadCatalogIndex(archiveDir);
    assert.equal(guardedIdx.entries[collapsedParent]?.protectedMain, true);
    assert.equal(guardedIdx.entries[collapsedParent]?.subagent, false);

    // Cooldown zero-LS-RPC signalsOnly probe
    const { doc: coolDoc, mkEl: mkCoolEl } = createMiniDom();
    const coolSub = mkCoolEl('div'); coolSub.setAttribute('data-testid', 'subagent-node'); coolSub.setAttribute('data-parent-id', collapsedParent); coolSub.setAttribute('data-cascade-id', cooldownNewWorker); coolDoc.body.appendChild(coolSub);
    fs.writeFileSync(path.join(convDir, `${cooldownNewWorker}.db`), Buffer.alloc(1024, 4));
    fs.utimesSync(path.join(convDir, `${cooldownNewWorker}.db`), oldTime, oldTime);
    const coolDaemon = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    let coolLsCalls = 0;
    coolDaemon.ensureLsClient = async () => ({ call: async () => { coolLsCalls += 1; return { trajectorySummaries: {} }; } });
    coolDaemon._lastStorageIndexRefreshAt = now;
    coolDaemon.sessions.set('ws://local-cool', {
      url: 'vscode-file://vscode-app/workbench.html', title: 'Antigravity',
      session: { closed: false, send: async (_m, p) => ({ result: { value: await vm.runInContext(p.expression, vm.createContext({ document: coolDoc, location: { href: 'vscode-file://vscode-app/workbench.html' }, window: {}, Promise })) } }) },
    });
    assert.equal((await coolDaemon._handleStorageAction('storage-health', { convDir, archiveDir, lsMemoryMb: 256, now: now + 30000 }, { force: false })).ok, true);
    assert.equal(coolLsCalls, 0);
    assert.equal(arch.loadCatalogIndex(archiveDir).entries[cooldownNewWorker]?.subagent, true);
    await coolDaemon.stop(false, { skipAutoArchive: true });

    // Manual schedule & skipAutoArchive stop guards
    const raceDaemon = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    raceDaemon._sawLiveHost = true;
    raceDaemon._autoArchiveExitRan = false;
    raceDaemon._archiveScheduledAt = Date.now();
    assert.equal((await raceDaemon._maybeRunAutoArchiveOnExit({ autoArchiveOnExit: true, convDir, archiveDir, settleMs: 0, recheckGapMs: 0, checkRunning: () => false })).reason, 'manual-archive-scheduled');
    let stopSpawnedCount = 0;
    await raceDaemon.stop(false, { convDir, archiveDir, autoArchiveOnExit: true, spawnHook: () => { stopSpawnedCount += 1; return { spawned: true }; } });
    assert.equal(stopSpawnedCount, 0);

    const onceDaemon = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    onceDaemon._sawLiveHost = true;
    await onceDaemon.stop(false, { convDir, archiveDir, autoArchiveOnExit: true, skipAutoArchive: true, spawnHook: () => { stopSpawnedCount += 1; return { spawned: true }; } });
    assert.equal(stopSpawnedCount, 0);

    // .archive-task-active.json lifecycle + recordedAt
    const activePath = path.join(archiveDir, '.archive-task-active.json');
    let activeObservedDuringRun = null;
    const seqCheck = await arch.executeArchiveTaskSequence(
      { action: 'restore-and-restart', convDir, archiveDir, gracefulQuit: false, relaunch: false, settleMs: 0, recheckGapMs: 0 },
      { sleep: async () => {}, checkRunning: () => false, restoreFn: () => { if (fs.existsSync(activePath)) activeObservedDuringRun = JSON.parse(fs.readFileSync(activePath, 'utf8')); return { ok: true, restoredCount: 1, skippedCount: 0, batchName: 'batch-test' }; } }
    );
    assert.equal(seqCheck.ok, true);
    assert.equal(activeObservedDuringRun?.action, 'restore-and-restart');
    assert.equal(activeObservedDuringRun?.pid, process.pid);
    assert.equal(fs.existsSync(activePath), false);
    assert.equal(typeof arch.readLastArchiveResult(archiveDir)?.recordedAt, 'string');

    // Windows C# Watcher reflection verification (win32 only)
    if (process.platform === 'win32') {
      const cscPath = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
      if (fs.existsSync(cscPath)) {
        const csDir = path.join(tmpRoot, 'cs-watcher-test');
        fs.mkdirSync(csDir, { recursive: true });
        const watcherDll = path.join(csDir, 'WatcherLib.dll');
        const harnessCs = path.join(csDir, 'Harness.cs');
        const harnessExe = path.join(csDir, 'Harness.exe');
        execFileSync(cscPath, ['/nologo', '/warnaserror', '/target:library', '/r:System.dll', '/r:System.Core.dll', '/r:System.Net.Http.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', `/out:${watcherDll}`, path.join(ROOT, 'installer/common/MiniJson.cs'), path.join(ROOT, 'installer/common/CdpClient.cs'), path.join(ROOT, 'installer/common/RuntimeChannels.cs'), path.join(ROOT, 'installer/watcher/Program.cs'), path.join(ROOT, 'installer/watcher/FilePicker.cs')], { windowsHide: true, stdio: 'pipe' });
        fs.writeFileSync(harnessCs, [
          'using System; using System.Reflection;',
          'public static class Harness {',
          '  public static int Main(string[] args) {',
          '    Assembly asm = Assembly.LoadFrom(args[0]); Type t = asm.GetType("AgyClaudeStyle.Watcher.Program");',
          '    if (args[1] == "has-lock") { Console.WriteLine((bool)t.GetMethod("HasActiveArchiveLockOrRecentRestore", BindingFlags.NonPublic | BindingFlags.Static).Invoke(null, null) ? "TRUE" : "FALSE"); }',
          '    else if (args[1] == "enabled") { t.GetField("_pluginDir", BindingFlags.NonPublic | BindingFlags.Static).SetValue(null, args[2]); t.GetField("_baseDir", BindingFlags.NonPublic | BindingFlags.Static).SetValue(null, args[3]); Console.WriteLine((bool)t.GetMethod("IsAutoArchiveOnExitEnabled", BindingFlags.NonPublic | BindingFlags.Static).Invoke(null, null) ? "TRUE" : "FALSE"); }',
          '    return 0; } }',
        ].join('\n'), 'utf8');
        execFileSync(cscPath, ['/nologo', '/warnaserror', '/target:exe', `/out:${harnessExe}`, harnessCs], { windowsHide: true, stdio: 'pipe' });
        const fakeHome = path.join(csDir, 'fake-home');
        const fakeArchive = path.join(fakeHome, '.gemini', 'antigravity', 'conversations_archive');
        fs.mkdirSync(fakeArchive, { recursive: true });
        const runHasLock = () => execFileSync(harnessExe, [watcherDll, 'has-lock'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, USERPROFILE: fakeHome } }).trim();
        assert.equal(runHasLock(), 'FALSE');
        arch.writeLastArchiveResult(fakeArchive, { ok: true, action: 'restore-and-restart', restoredCount: 2, relaunched: true });
        assert.equal(runHasLock(), 'TRUE');
        const resFile = path.join(fakeArchive, '.last-archive-result.json');
        fs.writeFileSync(resFile, JSON.stringify({ schema: 1, recordedAt: new Date(Date.now() - 180000).toISOString(), action: 'restore-and-restart', ok: true }), 'utf8');
        assert.equal(runHasLock(), 'FALSE');
        arch.writeLastArchiveResult(fakeArchive, { ok: true, action: 'auto-exit-archive', movedCount: 3, relaunched: false });
        assert.equal(runHasLock(), 'TRUE');
        fs.unlinkSync(resFile);
        arch.writeActiveArchiveTask(fakeArchive, { action: 'auto-exit-archive', pid: process.pid });
        assert.equal(runHasLock(), 'TRUE');
        arch.writeActiveArchiveTask(fakeArchive, { action: 'auto-exit-archive', pid: 99999999 });
        assert.equal(runHasLock(), 'FALSE');
        assert.equal(fs.existsSync(path.join(fakeArchive, '.archive-task-active.json')), false);
        arch.writeActiveArchiveTask(fakeArchive, { action: 'restore-and-restart', pid: 99999999 });
        assert.equal(runHasLock(), 'TRUE');
        fs.unlinkSync(path.join(fakeArchive, '.archive-task-active.json'));
        const pDir = path.join(csDir, 'plug'); const bDir = path.join(csDir, 'base'); fs.mkdirSync(pDir, { recursive: true }); fs.mkdirSync(bDir, { recursive: true });
        fs.writeFileSync(path.join(pDir, 'config.json'), JSON.stringify({ autoArchiveOnExit: true }), 'utf8');
        assert.equal(execFileSync(harnessExe, [watcherDll, 'enabled', pDir, bDir], { encoding: 'utf8', windowsHide: true }).trim(), 'TRUE');
        fs.writeFileSync(path.join(pDir, 'config.json'), JSON.stringify({ autoArchiveOnExit: 'on' }), 'utf8');
        assert.equal(execFileSync(harnessExe, [watcherDll, 'enabled', pDir, bDir], { encoding: 'utf8', windowsHide: true }).trim(), 'TRUE');
        fs.writeFileSync(path.join(pDir, 'config.json'), JSON.stringify({ autoArchiveOnExit: false }), 'utf8');
        assert.equal(execFileSync(harnessExe, [watcherDll, 'enabled', pDir, bDir], { encoding: 'utf8', windowsHide: true }).trim(), 'FALSE');
      }
    }

    await daemon.stop(false, { skipAutoArchive: true });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('LS Guard PR #66 Tracks 3 & 4: isIsolatedExternalAgyCommandLine, POSIX ps -ww, zero-PS Windows probe, createLoopRunningChecker & 512KB line-safe trace truncation', async () => {
  const defaultGem = 'C:\\Users\\Alice\\.gemini';
  const t3Cmd = 'C:\\Users\\Alice\\.t3\\tools\\antigravity-acp\\win32-x64\\versions\\6b80\\agy.exe acp --gemini-dir C:\\Users\\Alice\\.t3\\userdata\\providers\\antigravity\\ac0a3dfd --app-data-dir antigravity-acp';
  assert.equal(arch.isIsolatedExternalAgyCommandLine(t3Cmd, { platform: 'win32', defaultGeminiDir: defaultGem }), true);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('"C:\\Program Files\\T3 Code\\agy.exe" acp --app-data-dir antigravity-acp', { platform: 'win32', defaultGeminiDir: defaultGem }), true);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('C:\\Program Files\\agy\\agy.exe chat', { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy.exe chat --app-data-dir custom-profile', { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy.exe --gemini-dir C:\\isolated --app-data-dir antigravity-acp', { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('language_server.exe acp --app-data-dir antigravity-acp', { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine(`agy.exe acp --gemini-dir "${defaultGem}" --app-data-dir antigravity-acp`, { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy.exe acp --gemini-dir "C:/Users/Alice/.gemini/antigravity/" --app-data-dir antigravity-acp', { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy.exe acp --gemini-dir "~/.gemini" --app-data-dir antigravity-acp', { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy acp --gemini-dir ~/.gemini/antigravity --app-data-dir antigravity-acp', { platform: 'linux', defaultGeminiDir: '/home/alice/.gemini' }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy acp --gemini-dir ~/.t3/isolated --app-data-dir antigravity-acp', { platform: 'linux', defaultGeminiDir: '/home/alice/.gemini' }), true);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy.exe acp --app-data-dir "C:\\Users\\Alice\\AppData\\Roaming\\Antigravity"', { platform: 'win32', defaultGeminiDir: defaultGem }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy acp --app-data-dir "~/.config/Antigravity"', { platform: 'linux', defaultGeminiDir: '/home/alice/.gemini' }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy acp --app-data-dir "~/Library/Application Support/Antigravity"', { platform: 'darwin', defaultGeminiDir: '/Users/alice/.gemini' }), false);
  assert.equal(arch.isIsolatedExternalAgyCommandLine('agy.exe acp --app-data-dir "C:\\Users\\Alice\\.t3\\custom-appdata"', { platform: 'win32', defaultGeminiDir: defaultGem }), true);

  const csvOnlyT3Agy = '"T3 Code (Beta).exe","36012","Console","1","45,764 K"\r\n"agy.exe","49084","Console","1","12,544 K"\r\n"agy.exe","56244","Console","1","18,684 K"';
  const execCalls = [];
  const defaultWinProbe = arch.inspectLanguageServerProcesses({ platform: 'win32', selfPid: 99999, defaultGeminiDir: defaultGem, exec: (bin, args) => { execCalls.push({ bin, args }); return csvOnlyT3Agy; } });
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0].bin, 'tasklist.exe');
  assert.equal(defaultWinProbe.running, true);
  assert.equal(defaultWinProbe.blockers.length, 2);

  assert.equal(arch.parseWindowsTasklistCsvDetailed(csvOnlyT3Agy, { selfPid: 99999, defaultGeminiDir: defaultGem, queryCommandLines: () => new Map([[49084, t3Cmd], [56244, t3Cmd]]) }).running, false);
  const detailMissingCmd = arch.parseWindowsTasklistCsvDetailed(csvOnlyT3Agy, { selfPid: 99999, defaultGeminiDir: defaultGem, queryCommandLines: () => new Map([[49084, t3Cmd]]) });
  assert.equal(detailMissingCmd.running, true);
  assert.deepEqual(detailMissingCmd.blockers, [{ imageName: 'agy.exe', pid: 56244 }]);

  let tasklistCalls = 0;
  let queryCmdCalls = 0;
  let currentCsv = csvOnlyT3Agy;
  let currentCmdFor56244 = t3Cmd;
  const mockExec = (bin) => { assert.equal(bin, 'tasklist.exe'); tasklistCalls += 1; return currentCsv; };
  const injectedQuery = (pids) => {
    queryCmdCalls += 1;
    const out = new Map();
    for (const pid of pids) {
      if (pid === 49084) out.set(49084, t3Cmd);
      if (pid === 56244) out.set(56244, currentCmdFor56244);
    }
    return out;
  };
  for (let i = 0; i < 50; i++) {
    assert.equal(arch.inspectLanguageServerProcesses({ platform: 'win32', selfPid: 99999, defaultGeminiDir: defaultGem, exec: mockExec, queryCommandLines: injectedQuery }).running, false);
  }
  assert.equal(tasklistCalls, 50);
  assert.equal(queryCmdCalls, 1);

  currentCsv = '"Antigravity.exe","12345","Console","1","120,000 K"';
  assert.equal(arch.inspectLanguageServerProcesses({ platform: 'win32', selfPid: 99999, defaultGeminiDir: defaultGem, exec: mockExec, queryCommandLines: injectedQuery }).running, true);
  currentCsv = csvOnlyT3Agy;
  currentCmdFor56244 = 'C:\\Program Files\\agy\\agy.exe chat';
  const afterReuse = arch.inspectLanguageServerProcesses({ platform: 'win32', selfPid: 99999, defaultGeminiDir: defaultGem, exec: mockExec, queryCommandLines: injectedQuery });
  assert.equal(queryCmdCalls, 2);
  assert.equal(afterReuse.running, true);
  assert.deepEqual(afterReuse.blockers, [{ imageName: 'agy.exe', pid: 56244 }]);

  for (const posixPlat of ['linux', 'darwin']) {
    let seenArgs = null;
    const psIsolated = arch.inspectLanguageServerProcesses({
      platform: posixPlat, selfPid: 99999, selfPpid: 99998, defaultGeminiDir: '/home/alice/.gemini',
      exec: (bin, args) => { assert.equal(bin, 'ps'); seenArgs = args; return '  100 /sbin/launchd\n  200 /home/alice/.t3/tools/agy acp --gemini-dir /home/alice/.t3/isolated --app-data-dir antigravity-acp'; },
    });
    assert.deepEqual(seenArgs, ['-ww', '-eo', 'pid=,args=']);
    assert.equal(psIsolated.running, false);
  }
  assert.equal(arch.parsePosixProcessList('  200 agy acp --gemini-dir ~/.gemini --app-data-dir antigravity-acp', { selfPid: 99999, selfPpid: 99998, platform: 'linux', defaultGeminiDir: '/home/alice/.gemini' }), true);

  // Track 4: createLoopRunningChecker + 60-subagent archive/restore + 512KB trace truncation
  let fakeNow = 10_000;
  let rawCalls = 0;
  let fakeRunning = false;
  const markedProbe = () => { rawCalls += 1; return fakeRunning; };
  markedProbe.__allowLoopThrottle = true;
  const loopChecker = arch.createLoopRunningChecker(markedProbe, markedProbe, 500, () => fakeNow);
  for (let step = 0; step < 100; step++) { fakeNow += 20; assert.equal(loopChecker(), false); }
  assert.equal(rawCalls, 4);
  fakeNow = 2_000;
  assert.equal(loopChecker(), false);
  assert.equal(rawCalls, 5);
  fakeNow = 2_100;
  assert.equal(loopChecker(), false);
  assert.equal(rawCalls, 5);
  fakeRunning = true;
  fakeNow = 2_600;
  assert.equal(loopChecker(), true);
  const callsAtLatch = rawCalls;
  fakeNow += 5000;
  assert.equal(loopChecker(), true);
  assert.equal(rawCalls, callsAtLatch);

  let unmarkedCalls = 0;
  const unmarked = () => { unmarkedCalls += 1; return false; };
  const unthrottled = arch.createLoopRunningChecker(unmarked, unmarked);
  for (let i = 0; i < 5; i++) unthrottled();
  assert.equal(unmarkedCalls, 5);

  const tmpRoot = makeTempDir('prism-track4-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    const now = Date.now();
    const mainId = makeGuid(900);
    fs.writeFileSync(path.join(convDir, `${mainId}.db`), 'main-db');
    const summaries = { [mainId]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(now - 3600_000).toISOString() } };
    const oldMtime = new Date(now - 5 * 3600_000);
    for (let i = 1; i <= 60; i++) {
      const subId = makeGuid(900 + i);
      for (const ext of ['.db', '.db-wal', '.db-shm']) {
        const fp = path.join(convDir, `${subId}${ext}`);
        fs.writeFileSync(fp, `sub-${i}${ext}`);
        fs.utimesSync(fp, oldMtime, oldMtime);
      }
      summaries[subId] = { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: oldMtime.toISOString(), trajectoryMetadata: { parentConversationId: mainId } };
    }
    arch.saveCatalogIndex(archiveDir, summaries);

    let probeCount = 0;
    const throttledProbe = () => { probeCount += 1; return false; };
    throttledProbe.__allowLoopThrottle = true;
    const t0 = Date.now();
    const res = arch.archiveConversations({ convDir, archiveDir, mode: 'subagents', subagentMaxAgeHours: 2, now, checkRunning: throttledProbe });
    const elapsedMs = Math.max(0, Date.now() - t0);
    assert.equal(res.ok, true);
    assert.equal(res.movedCount, 60);
    assert.ok(probeCount <= 2 + Math.ceil(elapsedMs / 450) && probeCount < 60);
    const manifest = JSON.parse(fs.readFileSync(path.join(res.batchDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.status, 'completed');
    assert.equal(manifest.items.length, 60);

    const restRes = arch.restoreArchiveBatch({ convDir, archiveDir, batchName: res.batchName, checkRunning: throttledProbe });
    assert.equal(restRes.ok, true);
    assert.equal(restRes.restoredCount, 60);

    const tracePath = path.join(archiveDir, 'archive-trace.log');
    const sampleRow = JSON.stringify({ ts: '2026-11-26T00:00:00.000Z', pid: 123, event: 'SEED', pad: 'x'.repeat(180) }) + '\n';
    const repeatCount = Math.ceil((540 * 1024) / Buffer.byteLength(sampleRow, 'utf8'));
    fs.writeFileSync(tracePath, 'PARTIAL_PREFIX_' + sampleRow.repeat(repeatCount), { encoding: 'utf8', mode: 0o600 });
    arch.appendArchiveTrace(archiveDir, 'AFTER_TRUNCATE', { marker: 'ok' });
    const afterStat = fs.statSync(tracePath);
    assert.ok(afterStat.size < 512 * 1024);
    if (process.platform !== 'win32') assert.equal(afterStat.mode & 0o777, 0o600);
    const lines = fs.readFileSync(tracePath, 'utf8').trim().split('\n');
    assert.ok(lines.length > 10);
    for (const line of lines) assert.doesNotThrow(() => JSON.parse(line));
    assert.equal(JSON.parse(lines[lines.length - 1]).event, 'AFTER_TRUNCATE');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('LS Guard Wave 5 P0: Watcher handoff (.archive-task-pending.json), ownDaemonPid SIGTERM yield & 0-archivable banner suppression', async () => {
  const tmpRoot = makeTempDir('prism-w5-archive-handoff-');
  let dummyWatcherProc = null;
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    const fakePluginDir = path.join(tmpRoot, 'plugin');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    fs.mkdirSync(fakePluginDir, { recursive: true });

    const now = Date.now();
    const oldTime = new Date(now - 5 * 3600000);
    const mainId = makeGuid(980);
    const subId = makeGuid(981);
    for (const ext of ['.db', '.db-wal', '.db-shm']) {
      const fp = path.join(convDir, `${subId}${ext}`);
      fs.writeFileSync(fp, `w5-${ext}`);
      fs.utimesSync(fp, oldTime, oldTime);
    }
    fs.writeFileSync(path.join(convDir, `${mainId}.db`), 'w5-main');
    arch.saveCatalogIndex(archiveDir, {
      [mainId]: { summary: 'Main Chat', status: 'CASCADE_RUN_STATUS_1', lastModifiedTime: oldTime.toISOString() },
      [subId]: { summary: 'Sub Worker', status: 'CASCADE_RUN_STATUS_1', parentConversationId: mainId, lastModifiedTime: oldTime.toISOString() },
    });

    const written = arch.writePendingArchiveTask(archiveDir, {
      action: 'archive-and-restart', convDir, archiveDir, hostPid: 7777, ownDaemonPid: 8888, cdpPort: 9222,
      cdpBrowserWsPath: '/devtools/browser/abc-123', exePath: 'C:\\Antigravity\\Antigravity.exe',
      gracefulQuit: true, relaunch: true, mode: 'subagents', subagentMaxAgeHours: 2, settleMs: 4000, waitExitTimeoutMs: 45000,
    });
    const pendingPath = path.join(archiveDir, '.archive-task-pending.json');
    assert.equal(written.filePath, pendingPath);
    const readBack = arch.readPendingArchiveTask(archiveDir);
    assert.equal(readBack?.ownDaemonPid, 8888);
    assert.equal(readBack?.cdpPort, 9222);
    assert.equal(arch.clearPendingArchiveTask(archiveDir, 'wrong-id'), false);
    assert.equal(arch.clearPendingArchiveTask(archiveDir, readBack.id), true);
    assert.equal(fs.existsSync(pendingPath), false);

    const daemon = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    daemon.ensureLsClient = async () => ({ call: async () => ({ trajectorySummaries: {} }) });

    let spawnHookCalls = 0;
    const handoffArchRes = await daemon.executeRepoAction({
      action: 'archive-and-restart', confirm: true,
      _testOverrides: {
        convDir, archiveDir, skipUsageSnapshot: true, watcherAlive: true, cdpPort: 9333, cdpBrowserWsPath: '/devtools/browser/w5-test',
        checkIdle: async () => ({ idle: true }), detectHost: async () => ({ pid: 7777, exePath: 'C:\\Antigravity\\Antigravity.exe' }),
        spawnHook: () => { spawnHookCalls += 1; return { spawned: true, method: 'unexpected' }; },
      },
    });
    assert.equal(handoffArchRes.method, 'watcher-handoff');
    assert.equal(spawnHookCalls, 0);
    const pendingAfterArch = arch.readPendingArchiveTask(archiveDir);
    assert.equal(pendingAfterArch?.ownDaemonPid, process.pid);
    assert.equal(pendingAfterArch?.cdpPort, 9333);
    const activeAfterHandoff = JSON.parse(fs.readFileSync(path.join(archiveDir, '.archive-task-active.json'), 'utf8'));
    assert.equal(activeAfterHandoff.handoff, true);
    assert.equal(activeAfterHandoff.pid, 0);
    arch.clearPendingArchiveTask(archiveDir);
    arch.clearActiveArchiveTask(archiveDir);

    const fakeWatchPidFile = path.join(tmpRoot, '.watch.pid');
    dummyWatcherProc = spawnChild(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
    fs.writeFileSync(fakeWatchPidFile, `${dummyWatcherProc.pid}\n`, 'utf8');
    const pidAliveRes = await daemon.executeRepoAction({
      action: 'archive-and-restart', confirm: true,
      _testOverrides: { convDir, archiveDir, skipUsageSnapshot: true, watcherPidFile: fakeWatchPidFile, checkIdle: async () => ({ idle: true }), detectHost: async () => ({ pid: 7777, exePath: 'C:\\Antigravity\\Antigravity.exe' }) },
    });
    assert.equal(pidAliveRes.method, 'watcher-handoff');
    arch.clearPendingArchiveTask(archiveDir);
    arch.clearActiveArchiveTask(archiveDir);

    let fallbackArg = null;
    const fallbackRes = await daemon.executeRepoAction({
      action: 'archive-and-restart', confirm: true,
      _testOverrides: {
        convDir, archiveDir, skipUsageSnapshot: true, watcherAlive: false, checkIdle: async () => ({ idle: true }),
        detectHost: async () => ({ pid: 7777, exePath: 'C:\\Antigravity\\Antigravity.exe' }),
        spawnHook: (arg) => { fallbackArg = arg; return { spawned: true, method: 'detached-spawn' }; },
      },
    });
    assert.equal(fallbackRes.method, 'detached-spawn');
    assert.equal(fallbackArg?.payload?.ownDaemonPid, process.pid);

    const seededBatch = arch.archiveConversations({ convDir, archiveDir, mode: 'subagents', subagentMaxAgeHours: 2, now, checkRunning: () => false });
    assert.equal(seededBatch.movedCount, 1);
    const handoffRestoreRes = await daemon.executeRepoAction({
      action: 'restore-archive', confirm: true,
      _testOverrides: { convDir, archiveDir, watcherAlive: true, cdpPort: 9444, checkIdle: async () => ({ idle: true }), detectHost: async () => ({ pid: 7777, exePath: 'C:\\Antigravity\\Antigravity.exe' }), spawnHook: () => { throw new Error('unexpected'); } },
    });
    assert.equal(handoffRestoreRes.method, 'watcher-handoff');
    assert.equal(arch.readPendingArchiveTask(archiveDir)?.batchName, seededBatch.batchName);
    arch.clearPendingArchiveTask(archiveDir);
    arch.clearActiveArchiveTask(archiveDir);
    assert.equal(arch.restoreArchiveBatch({ convDir, archiveDir, batchName: seededBatch.batchName, checkRunning: () => false }).ok, true);

    // ownDaemonPid SIGTERM yield only after language_server & host exit
    const signals1 = [];
    let pollStep = 0;
    const states1 = [
      { running: true, blockers: [{ imageName: 'language_server_windows_x64.exe', pid: 3001 }, { imageName: 'Antigravity.exe', pid: 4001 }] },
      { running: true, blockers: [{ imageName: 'Antigravity.exe', pid: 7777 }, { imageName: 'Antigravity.exe', pid: 4001 }] },
      { running: true, blockers: [{ imageName: 'Antigravity.exe', pid: 4001 }] },
      { running: false, blockers: [] },
    ];
    const yieldRes1 = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 7777, ownDaemonPid: 4001, gracefulQuit: true, relaunch: true, waitExitTimeoutMs: 5000, pollMs: 50, settleMs: 0, recheckGapMs: 0, relaunchDelayMs: 0 },
      {
        sleep: async () => {}, requestGracefulQuit: async () => true, launchHost: async () => true,
        inspectProcesses: () => { const idx = Math.min(pollStep, states1.length - 1); const cur = states1[idx]; if (idx === 0 || idx === 1 || (idx === 2 && signals1.length > 0)) pollStep += 1; return cur; },
        killFn: (pid, sig) => { signals1.push({ pid, sig }); pollStep = 3; },
      }
    );
    assert.equal(yieldRes1.ok, true);
    assert.deepEqual(signals1, [{ pid: 4001, sig: 'SIGTERM' }]);
    assert.ok(fs.readFileSync(path.join(archiveDir, 'archive-trace.log'), 'utf8').includes('OWN_DAEMON_YIELD_SIGTERM'));

    assert.equal(arch.restoreArchiveBatch({ convDir, archiveDir, batchName: yieldRes1.batchName, checkRunning: () => false }).ok, true);
    fs.writeFileSync(path.join(fakePluginDir, '.daemon.pid'), JSON.stringify({ pid: 4002, token: 'tok-4002', startedAt: now }), 'utf8');
    const signals2 = [];
    let daemon4002Alive = true;
    const yieldRes2 = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 7777, ownDaemonPid: 7777, pluginDir: fakePluginDir, gracefulQuit: false, relaunch: false, waitExitTimeoutMs: 2000, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      { sleep: async () => {}, inspectProcesses: () => (daemon4002Alive ? { running: true, blockers: [{ imageName: 'Antigravity.exe', pid: 4002 }] } : { running: false, blockers: [] }), killFn: (pid, sig) => { signals2.push({ pid, sig }); if (pid === 4002) daemon4002Alive = false; } }
    );
    assert.equal(yieldRes2.ok, true);
    assert.deepEqual(signals2, [{ pid: 4002, sig: 'SIGTERM' }]);

    const macWatcherSrc = fs.readFileSync(path.join(ROOT, 'installer/macos/Watcher/main.swift'), 'utf8');
    for (const needle of ['hasPendingArchiveTask', 'shouldSuppressNativeDaemonRespawn', 'tryClaimPendingArchiveTask', 'runClaimedArchiveTask', '.archive-task-pending.json', '--run-task=']) {
      assert.ok(macWatcherSrc.includes(needle));
    }

    if (process.platform === 'win32') {
      const cscPath = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
      if (fs.existsSync(cscPath)) {
        const csDir = path.join(tmpRoot, 'cs-w5-watcher');
        fs.mkdirSync(csDir, { recursive: true });
        const watcherDll = path.join(csDir, 'WatcherW5.dll');
        const harnessCs = path.join(csDir, 'HarnessW5.cs');
        const harnessExe = path.join(csDir, 'HarnessW5.exe');
        execFileSync(cscPath, ['/nologo', '/warnaserror', '/target:library', '/r:System.dll', '/r:System.Core.dll', '/r:System.Net.Http.dll', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', `/out:${watcherDll}`, path.join(ROOT, 'installer/common/MiniJson.cs'), path.join(ROOT, 'installer/common/CdpClient.cs'), path.join(ROOT, 'installer/common/RuntimeChannels.cs'), path.join(ROOT, 'installer/watcher/Program.cs'), path.join(ROOT, 'installer/watcher/FilePicker.cs')], { windowsHide: true, stdio: 'pipe' });
        fs.writeFileSync(harnessCs, [
          'using System; using System.Reflection; using System.Threading;',
          'public static class HarnessW5 {',
          '  public static int Main(string[] args) {',
          '    Assembly asm = Assembly.LoadFrom(args[0]); Type t = asm.GetType("AgyClaudeStyle.Watcher.Program"); BindingFlags bf = BindingFlags.NonPublic | BindingFlags.Static;',
          '    if (args[1] == "has-pending") { Console.WriteLine((bool)t.GetMethod("HasPendingArchiveTask", bf).Invoke(null, null) ? "TRUE" : "FALSE"); }',
          '    else if (args[1] == "suppress") { int inFlight = args.Length > 2 ? int.Parse(args[2]) : 0; t.GetField("_manualArchiveInFlight", bf).SetValue(null, inFlight); Console.WriteLine((bool)t.GetMethod("ShouldSuppressNativeDaemonRespawn", bf).Invoke(null, null) ? "TRUE" : "FALSE"); }',
          '    else if (args[1] == "claim") { t.GetField("_pluginDir", bf).SetValue(null, args[2]); t.GetField("_baseDir", bf).SetValue(null, args[2]); t.GetField("_manualArchiveInFlight", bf).SetValue(null, 0); using (ManualResetEventSlim ev = new ManualResetEventSlim(false)) { t.GetMethod("TryClaimAndStartPendingArchiveTask", bf).Invoke(null, new object[] { ev }); DateTime dl = DateTime.UtcNow.AddSeconds(15); while (DateTime.UtcNow < dl) { if ((int)t.GetField("_manualArchiveInFlight", bf).GetValue(null) == 0) break; Thread.Sleep(50); } Console.WriteLine("INFLIGHT=" + (int)t.GetField("_manualArchiveInFlight", bf).GetValue(null)); } }',
          '    return 0; } }',
        ].join('\n'), 'utf8');
        execFileSync(cscPath, ['/nologo', '/warnaserror', '/target:exe', `/out:${harnessExe}`, harnessCs], { windowsHide: true, stdio: 'pipe' });
        const fakeHome = path.join(csDir, 'home');
        const fakeArch = path.join(fakeHome, '.gemini', 'antigravity', 'conversations_archive');
        fs.mkdirSync(fakeArch, { recursive: true });
        const runProbe = (cmd, extra = []) => execFileSync(harnessExe, [watcherDll, cmd, ...extra], { encoding: 'utf8', windowsHide: true, env: { ...process.env, USERPROFILE: fakeHome } }).trim();
        assert.equal(runProbe('has-pending'), 'FALSE');
        assert.equal(runProbe('suppress', ['0']), 'FALSE');
        assert.equal(runProbe('suppress', ['1']), 'TRUE');
        arch.writePendingArchiveTask(fakeArch, { action: 'archive-and-restart', convDir, archiveDir: fakeArch });
        assert.equal(runProbe('has-pending'), 'TRUE');
        assert.equal(runProbe('suppress', ['0']), 'TRUE');
        const fakePendingPath = path.join(fakeArch, '.archive-task-pending.json');
        fs.writeFileSync(fakePendingPath, JSON.stringify({ schema: 1, id: 'stale-1', requestedAt: new Date(Date.now() - 180000).toISOString() }), 'utf8');
        assert.equal(runProbe('has-pending'), 'FALSE');
        assert.equal(runProbe('claim', [ROOT]), 'INFLIGHT=0');
        assert.equal(fs.existsSync(fakePendingPath), false);
        arch.writeActiveArchiveTask(fakeArch, { action: 'archive-and-restart', pid: 0, handoff: true });
        assert.equal(runProbe('suppress', ['0']), 'TRUE');
        fs.unlinkSync(path.join(fakeArch, '.archive-task-active.json'));
        const isoConv = path.join(csDir, 'empty-conv');
        fs.mkdirSync(isoConv, { recursive: true });
        arch.writePendingArchiveTask(fakeArch, { action: 'archive-and-restart', convDir: isoConv, archiveDir: fakeArch, gracefulQuit: false, relaunch: false, waitExitTimeoutMs: 500, pollMs: 50, settleMs: 0 });
        assert.equal(runProbe('claim', [ROOT]), 'INFLIGHT=0');
        assert.equal(fs.existsSync(fakePendingPath), false);
        assert.deepEqual(fs.readdirSync(fakeArch).filter((f) => f.startsWith('.archive-task-claimed-')), []);
        assert.ok(fs.readFileSync(path.join(fakeArch, 'archive-trace.log'), 'utf8').includes('TASK_START'));
      }
    }

    // checkStorageGuardAndNotify suppresses banner when 0 archivable subagents and LS memory is below threshold
    const sgConv = path.join(tmpRoot, 'sg-conv');
    const sgArch = path.join(tmpRoot, 'sg-arch');
    fs.mkdirSync(sgConv, { recursive: true });
    fs.mkdirSync(sgArch, { recursive: true });
    const sgDaemon = new PrismDaemon({ rootDir: ROOT, enableStorageGuardTimer: false, storageGuardStatePath: path.join(tmpRoot, 'sg-state.json'), silent: true });
    try {
      let bannerEvalCount = 0;
      sgDaemon.sessions.set('ws://local-sg-test', {
        scopeKey: 'local',
        session: {
          closed: false,
          evaluate: async (expr) => { if (String(expr || '').includes(STORAGE_GUARD_ROOT_ID)) bannerEvalCount += 1; return { shown: true }; },
        },
      });
      const bigMainId = makeGuid(701);
      const mainDbPath = path.join(sgConv, `${bigMainId}.db`);
      fs.writeFileSync(mainDbPath, Buffer.alloc(0));
      fs.truncateSync(mainDbPath, 1600 * 1024 * 1024);
      const sgRes = await sgDaemon._checkStorageGuardAndNotify({
        convDir: sgConv, archiveDir: sgArch, lsMemoryMb: 933,
        summaries: new Map([[bigMainId, { title: 'Main Chat', status: 'IDLE', lastModifiedMs: now - 3600000 }]]),
        checkIdle: async () => ({ idle: true }), now,
      });
      assert.equal(sgRes.shown, false);
      assert.equal(sgRes.reason, 'nothing-archivable');
      assert.equal(sgRes.health?.warn, true);
      assert.equal(sgRes.health?.archivableSubagentCount, 0);
      assert.equal(bannerEvalCount, 0);
    } finally {
      await sgDaemon.stop(false, { skipAutoArchive: true });
    }

    await daemon.stop(false, { skipAutoArchive: true });
  } finally {
    if (dummyWatcherProc && !dummyWatcherProc.killed) {
      try { dummyWatcherProc.kill(); } catch {}
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('PID handoff fails closed and preserves a replacement owner during stop and release', async t => {
  const { PidLockManager } = await import('../src/daemon/pid-lock.mjs');
  const { stopPidOwner } = require('../src/utils/pid-file.cjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-owner-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const pidFile = path.join(tmp, '.daemon.pid');
  const first = new PidLockManager({ pidFile, ownerToken: 'one' });
  assert.equal(first.isCurrentOwner(), false);
  assert.equal(first.claimOwnership(), true);
  assert.equal(new PidLockManager({ pidFile, ownerToken: 'two' }).claimOwnership(), false);
  for (const raw of ['bad', String(process.pid), JSON.stringify({ pid: process.pid })]) {
    fs.writeFileSync(pidFile, raw);
    assert.equal(first.isCurrentOwner(), false);
  }
  const next = JSON.stringify({ pid: process.pid, token: 'replacement' });
  fs.writeFileSync(pidFile, next);
  first.releaseOwnership();
  assert.equal(fs.readFileSync(pidFile, 'utf8'), next);
  const pid = process.pid + 1;
  fs.writeFileSync(pidFile, JSON.stringify({ pid, token: 'old' }));
  let running = true;
  await stopPidOwner(pidFile, {
    expected: n => n === pid, alive: () => running,
    terminate: async () => {
      fs.writeFileSync(pidFile, next);
      running = false;
      return { signaled: true, exited: true };
    },
  });
  assert.equal(fs.readFileSync(pidFile, 'utf8'), next);
});

test('failed PID claim aborts before boot and a stop during the initial tick cannot arm timers', async () => {
  const daemon = new PrismDaemon({ rootDir: ROOT, silent: true, enableAutoUpdateTimer: false });
  const loop = daemon.daemonLoop;
  let boots = 0, timers = 0;
  loop.pidLock.claimOwnership = () => false;
  loop.recoverPendingRunInBackgroundOnBoot = loop._rebuildBundle = () => { boots++; };
  loop.updateStorageSubsystem.startTimers = () => timers++;
  assert.throws(() => daemon.start(), /ownership/);
  assert.equal(boots, 0);
  assert.equal(loop.running, false);
  let stopped;
  loop._tick = () => { stopped = daemon.stop(); };
  daemon.start({ claimPid: false, watchFiles: false });
  assert.equal(stopped, daemon.stop());
  await stopped;
  assert.equal(daemon.stop(), stopped);
  assert.equal(boots, 2);
  assert.equal(timers, 0);
  assert.equal(loop.timer, null);
});

test('late CDP attachments and lazy services coalesce and close on invalidation', async t => {
  const { ChannelServiceManager } = await import('../src/daemon/channel-services.mjs');
  const { OmniServer } = await import('../vendor/omni-viewer/omni-server.mjs');
  let finish, connects = 0, closed = 0;
  const registry = new SessionRegistry({ getCdp: () => ({
    CdpSession: { connect() { connects++; return new Promise(resolve => { finish = resolve; }); } },
  }) });
  const target = { webSocketDebuggerUrl: 'ws://127.0.0.1/page/one', id: 'one' };
  const pending = [registry.attachTarget(target), registry.attachTarget(target)];
  assert.equal(connects, 1);
  await registry.detachAll();
  finish({ close() { closed++; } });
  assert.deepEqual(await Promise.all(pending), [null, null]);
  assert.equal(closed, 1);
  assert.equal(registry.sessions.size, 0);

  const manager = new ChannelServiceManager({ rootDir: ROOT });
  const [a, b] = await Promise.all([manager.ensureThoughtService(), manager.ensureThoughtService()]);
  assert.ok(a);
  assert.equal(a, b);
  let release, starts = 0, stops = 0;
  t.mock.method(OmniServer.prototype, 'start', () => new Promise(resolve => { starts++; release = resolve; }));
  t.mock.method(OmniServer.prototype, 'stop', () => { stops++; });
  const servers = [manager.ensureOmniServer(), manager.ensureOmniServer()];
  await Promise.resolve();
  assert.equal(starts, 1);
  await manager.disposeAll();
  release();
  assert.deepEqual(await Promise.all(servers), [null, null]);
  assert.equal(stops, 1);
  assert.equal(manager.omniServer, null);
});

test('persistent channel hashes round-trip through the renderer with no healthy re-evaluations', async () => {
  const { verifyAndHealEntryUnlocked } = await import('../src/daemon/session-heal.mjs');
  const { PAGE_HEALTH_PROBE_EXPRESSION } = await import('../src/daemon/session-heal-channels.mjs');
  const daemon = new PrismDaemon({ rootDir: ROOT, silent: true, bundleCachePath: false });
  const cfg = { ...cdp.DEFAULT_CONFIG, language: 'zh-CN', hostLocalization: 'on', omniModule: 'on',
    thoughtTranslate: 'ai', mascot: 'crab', homeLayout: 'studio', telemetryModule: 'on',
    effortSliderModule: 'on', workbenchEnhancer: 'on' };
  daemon.cdp = { ...cdp, readConfig: () => cfg };
  const orch = daemon.channelOrchestrator;
  const probe = { ready: true, isHostDom: true, hasPrism: true, hasRepoBridge: true, hasThoughtBridge: true,
    hasUsageBridge: true, prismAttr: cdp.PLUGIN_VERSION, omniMode: 'on', hostI18nMode: 'on',
    hasOmniBridge: true, hasOmniServerMeta: true };
  let probes = 0, evaluations = 0;
  const entry = { mainFrameId: 'main', sidebarHostVerified: true, session: {
    async evaluate(expr) {
      if (expr === PAGE_HEALTH_PROBE_EXPRESSION) { probes++; return probe; }
      evaluations++;
      return { ok: true };
    },
  } };
  for (const ch of cdp.CHANNEL_REGISTRY) {
    if (ch.injectMode === 'on-demand-rpc') continue;
    assert.ok(orch.isChannelEnabled(ch, cfg), ch.id);
    const expr = orch.buildChannelExpr(ch, cfg, { noDiskCache: true });
    assert.ok(expr, ch.id);
    entry[ch.fields.scriptField] = ch.id;
    if (ch.fields.mountedField) entry[ch.fields.mountedField] = true;
    if (ch.fields.scriptSigField) entry[ch.fields.scriptSigField] = orch.getChannelCfgSig(ch, cfg, expr);
    probe[ch.probeKey] = true;
    for (const key of ch.probeExtraKeys || []) if (!key.startsWith('needs')) probe[key] = true;
    if (!ch.probeHashKey) continue;
    const sandbox = { document: { title: 'Antigravity', addEventListener() {}, querySelector: () => null } };
    sandbox.self = sandbox.top = sandbox.window = sandbox;
    const report = vm.runInNewContext(expr, sandbox);
    const hash = report?.codeHash || expr.match(/const targetHash\s*=\s*"([^"]+)"/)?.[1];
    assert.ok(hash, ch.id);
    if (ch.buildDetailed) {
      assert.equal(report.codeHash, hash, ch.id);
      assert.equal(orch.channelConfigChanged(ch, cfg), false);
    }
    assert.equal(orch.getChannelExprHash(ch, expr), hash, ch.id);
    probe[ch.probeHashKey] = hash;
  }
  for (let pass = 1; pass <= 2; pass++) {
    const result = await verifyAndHealEntryUnlocked(orch, entry, true);
    assert.equal(result.ready, true);
    assert.equal(probes, pass);
    assert.equal(evaluations, 0);
    assert.equal(entry.healthyStreak, pass);
  }
});

test('remote collector honors includeQuota and a quota-only account change drops previous conversation data', async t => {
  const tel = new TelemetrySubsystem();
  t.after(() => tel.disposeAll());
  let account = 'A';
  const calls = [];
  const entry = { pageId: 'main', detectedScopeKey: 'ssh:home', sidebarDocument: 1, session: {
    async evaluate(expr) {
      const method = /"method":"(\w+)"/.exec(expr)[1];
      calls.push(method);
      if (method === 'GetUserStatus') return { ok: true, data: { userStatus: { email: account + '@example.org' } } };
      if (method === 'RetrieveUserQuotaSummary') return { ok: true, data: { buckets: [{ bucketId: 'g-5h', remainingFraction: 0.25 }] } };
      if (method === 'GetAllCascadeTrajectories') return { ok: true, data: { trajectorySummaries: { [CID_1]: { summary: 'private ' + account } } } };
      return { ok: true, data: { unchanged: true, numTotalSteps: account === 'A' ? 3 : 4 } };
    },
  } };
  const collect = await tel.ensureMetricsCollector(entry);
  const cold = await collect({ includeQuota: false });
  assert.equal(cold.conversations[0].title, 'private A');
  assert.ok(!calls.includes('GetUserStatus') && !calls.includes('RetrieveUserQuotaSummary'));
  const a = await collect({ force: true });
  assert.equal(a.conversations[0].title, 'private A');
  assert.equal(calls.filter(c => c === 'GetUserStatus').length, 1);
  account = 'B';
  const b = await collect({ force: true, selectLatest: false });
  assert.notEqual(b.quotaContext, a.quotaContext);
  assert.deepEqual(b.conversations, []);
  assert.equal((await collect({})).conversations[0].title, 'private B');
  assert.equal(calls.filter(c => c === 'GetAllCascadeTrajectories').length, 3);
  assert.equal(calls.filter(c => c === 'RetrieveUserQuotaSummary').length, 2);
});

test('renderer summary and trajectory requests cannot cross account, reset or document generations', async t => {
  const tel = new TelemetrySubsystem();
  t.after(() => tel.disposeAll());
  const pending = [];
  const entry = { pageId: 'main', detectedScopeKey: 'ssh:home', sidebarDocument: 1, quotaAccountHash: 'A',
    session: { evaluate: () => new Promise(resolve => pending.push(resolve)) } };
  const client = tel.createScopedRendererClient(entry, 'ssh:home', { strictEntry: true });
  const read = () => [client.call('GetAllCascadeTrajectories'), client.trajectory(CID_1)];
  const reply = (summary, numTotalSteps) => {
    pending.shift()({ ok: true, data: { trajectorySummaries: { [CID_1]: { summary } } } });
    pending.shift()({ ok: true, data: { unchanged: true, numTotalSteps } });
  };
  for (const change of [() => { entry.quotaAccountHash = 'B'; }, () => client.resetTrajectories('ssh:home'),
    () => { entry.sidebarDocument++; }]) {
    client.resetTrajectories();
    const old = read().map(p => assert.rejects(p, /renderer_(context|document)_replaced/));
    change();
    const fresh = read();
    assert.equal(pending.length, 4);
    reply('private', 1);
    await Promise.all(old);
    reply('current', 2);
    const current = await Promise.all(fresh);
    assert.equal(current[0].trajectorySummaries[CID_1].summary, 'current');
    assert.equal(current[1].numTotalSteps, 2);
    client.resetTrajectories('ssh:elsewhere');
    const cached = read();
    assert.equal(pending.length, 0);
    assert.deepEqual(await Promise.all(cached), current);
  }
  const staleStatus = assert.rejects(client.call('GetUserStatus'), /renderer_context_replaced/);
  client.resetTrajectories();
  const latest = [client.call('GetUserStatus'), client.call('GetUserStatus')];
  assert.equal(pending.length, 2);
  pending.pop()({ ok: true, data: { userStatus: { email: 'current@example.com' } } });
  for (const value of await Promise.all(latest)) assert.equal(value.userStatus.email, 'current@example.com');
  const currentHash = entry.quotaAccountHash;
  pending.shift()({ ok: true, data: { userStatus: { email: 'old@example.com' } } });
  await staleStatus;
  assert.equal(entry.quotaAccountHash, currentHash);
});

test('DevToolsActivePort watcher wakes only its registering generation', t => {
  const dir = makeTempDir('prism-watch-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const portFile = path.join(dir, 'DevToolsActivePort');
  fs.writeFileSync(portFile, '1234\n/devtools/browser/example\n');
  let watcher, wakes = 0;
  t.mock.method(fs, 'watch', (_dir, _opts, cb) => { watcher = cb; return { close() {} }; });
  const loop = new DaemonLoop({ getPortFile: () => portFile, invokeScheduleImmediateTick: () => wakes++ });
  loop.running = true;
  loop._startPortFileWatchers();
  watcher('change', 'other');
  watcher('change', 'DevToolsActivePort');
  assert.equal(wakes, 1);
  loop._generation++;
  watcher('change', 'DevToolsActivePort');
  assert.equal(wakes, 1);
  loop._stopPortFileWatchers();
});

test('browser discovery coalesces by port and generation and retires late sessions', async () => {
  const pending = [], closed = [];
  const reg = new SessionRegistry({ isRunning: () => true, getCdp: () => ({
    getBrowserWsUrl: async port => 'ws://localhost:' + port,
    CdpSession: { connect: ws => new Promise(resolve => pending.push(() => resolve({
      ws, on() {}, async send() {}, close() { closed.push(ws); this.closed = true; },
    }))) },
  }) });
  const pair = [reg.ensureBrowserDiscovery(1), reg.ensureBrowserDiscovery(1)];
  await Promise.resolve();
  assert.equal(pending.length, 1);
  pending.shift()();
  await Promise.all(pair);
  assert.equal(reg.browserPort, 1);
  await reg.detachAll();
  assert.deepEqual(closed, ['ws://localhost:1']);
  const old = reg.ensureBrowserDiscovery(2);
  await Promise.resolve();
  const newer = reg.ensureBrowserDiscovery(3);
  await Promise.resolve();
  pending.pop()();
  await newer;
  pending.shift()();
  await old;
  assert.equal(reg.browserPort, 3);
  const late = reg.ensureBrowserDiscovery(4);
  await Promise.resolve();
  await reg.detachAll();
  const current = reg.ensureBrowserDiscovery(4);
  await Promise.resolve();
  assert.equal(pending.length, 2);
  pending.shift()();
  await late;
  assert.equal(reg.browserSession, null);
  pending.shift()();
  await current;
  assert.equal(reg.browserPort, 4);
  await reg.detachAll();
  assert.deepEqual(closed.map(ws => ws.at(-1)), ['1', '2', '3', '4', '4']);
});

test('PID ownership retires only proven kernel PID reuse, without signalling a live process', async t => {
  const { PidLockManager } = await import('../src/daemon/pid-lock.mjs');
  const dir = makeTempDir('prism-pid-reuse-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pidFile = path.join(dir, '.daemon.pid');
  const pid = process.pid + 9000;
  const record = JSON.stringify({ pid, startedAt: 100000, token: 'old' });
  fs.writeFileSync(pidFile, record);
  const signals = [];
  t.mock.method(process, 'kill', (n, sig) => {
    if (sig !== 0) signals.push([n, sig]);
    return true;
  });
  let start = 0;
  const manager = new PidLockManager({ pidFile, ownerToken: 'next', getCdp: () => ({
    ...cdp, inspectProcessSync: () => ({ imageName: 'node', commandLine: 'node unrelated-build.js', processStartMs: start }),
  }) });
  for (start of [0, 98000, 104999]) {
    assert.equal(manager.claimOwnership(), false);
    assert.equal(fs.readFileSync(pidFile, 'utf8'), record);
  }
  start = 106000;
  assert.equal(manager.claimOwnership(), true);
  assert.equal(manager.claimOwnership(), true);
  assert.equal(manager.isCurrentOwner(), true);
  assert.deepEqual(signals, []);
  manager.releaseOwnership();
  assert.equal(fs.existsSync(pidFile), false);
});
