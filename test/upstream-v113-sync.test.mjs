import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { createRequire } from 'node:module';
import { UpdateService } from '../sidecars/daemon/update-service.mjs';
import { DEFAULT_INSTALLER_QUICK_FAIL_MS, watchWindowsInstallerChild } from '../sidecars/daemon/update-installer-watch.mjs';
import { extractSummaryWorkspace, inferRemoteScopeFromSummariesOrItems } from '../src/daemon/telemetry-scope.mjs';

const require = createRequire(import.meta.url);
const usageCore = require('../src/frontend/usage-core.js');
const homeStudio = require('../src/frontend/home-studio-panel.js');
const fsSafe = require('../src/utils/fs-safe.cjs');
const fusion = require('../vendor/pulse-dashboard/telemetry-popover-fusion.js');
const sliderCoexist = require('../vendor/effort-slider/slider-coexist.js');
const upstreamLib = require('../vendor/effort-slider/upstream-client.js');


function makeNode(tag, attrs = {}) {
  const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  const styleProps = new Map();
  const listeners = new Map();
  const node = {
    nodeType: 1,
    tagName: String(tag || 'div').toUpperCase(),
    children: [],
    parentElement: null,
    parentNode: null,
    textContent: '',
    title: '',
    type: '',
    hidden: false,
    disabled: false,
    isConnected: false,
    style: {
      width: '',
      left: '',
      setProperty(k, v) { styleProps.set(k, String(v)); },
      getPropertyValue(k) { return styleProps.get(k) || ''; },
      removeProperty(k) { styleProps.delete(k); },
    },
    get className() { return attrMap.get('class') || ''; },
    set className(v) { attrMap.set('class', String(v || '')); },
    get id() { return attrMap.get('id') || ''; },
    set id(v) { attrMap.set('id', String(v || '')); },
    get firstChild() { return this.children[0] || null; },
    get previousSibling() {
      if (!this.parentElement) return null;
      const i = this.parentElement.children.indexOf(this);
      return i > 0 ? this.parentElement.children[i - 1] : null;
    },
    get nextSibling() {
      if (!this.parentElement) return null;
      const i = this.parentElement.children.indexOf(this);
      return i >= 0 ? (this.parentElement.children[i + 1] || null) : null;
    },
    setAttribute(k, v) { attrMap.set(String(k), String(v)); },
    getAttribute(k) { return attrMap.has(String(k)) ? attrMap.get(String(k)) : null; },
    hasAttribute(k) { return attrMap.has(String(k)); },
    removeAttribute(k) { attrMap.delete(String(k)); },
    appendChild(child) {
      if (!child) return child;
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      child.parentNode = this;
      child.isConnected = this.isConnected;
      this.children.push(child);
      const syncConn = (n, v) => { n.isConnected = v; for (const c of n.children || []) syncConn(c, v); };
      if (this.isConnected) syncConn(child, true);
      return child;
    },
    insertBefore(child, ref) {
      if (child.parentElement) child.parentElement.removeChild(child);
      const idx = this.children.indexOf(ref);
      child.parentElement = this;
      child.parentNode = this;
      child.isConnected = this.isConnected;
      if (idx < 0) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      child.parentElement = null;
      child.parentNode = null;
      child.isConnected = false;
      return child;
    },
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
    click() { for (const fn of listeners.get('click') || []) fn({ isTrusted: true, stopPropagation() {}, preventDefault() {} }); },
    querySelectorAll(sel) {
      const out = [];
      const parts = String(sel || '').split(',').map((s) => s.trim()).filter(Boolean);
      const matchesOne = (n, s) => {
        const attrMatches = [...s.matchAll(/\[([a-z0-9-]+)(?:="([^"]*)")?\]/gi)];
        let r = s.replace(/\[[^\]]*\]/g, '');
        const clsMatches = [...r.matchAll(/\.([a-z0-9_-]+)/gi)];
        r = r.replace(/\.[a-z0-9_-]+/gi, '').trim();
        if (r && r !== '*' && n.tagName.toLowerCase() !== r.toLowerCase()) return false;
        for (const [, c] of clsMatches) if (!n.className.split(/\s+/).includes(c)) return false;
        for (const [, k, v] of attrMatches) {
          if (!n.hasAttribute(k)) return false;
          if (v !== undefined && n.getAttribute(k) !== v) return false;
        }
        return true;
      };
      const walk = (n) => {
        for (const c of n.children || []) {
          if (parts.some((p) => matchesOne(c, p))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
  };
  return node;
}

test('usageCore.quotaForecast & quotaPaceMeta compute linear expectedRemaining and normalize trend to fast|on_track|slow', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const fiveH = 5 * 3600 * 1000;

  // Half window left (50% expectedRemaining)
  const fastFc = usageCore.quotaForecast({ remaining: 0.25, resetAt: now + fiveH * 0.5 }, '5h', now);
  assert.equal(fastFc.expectedRemaining, 0.5);
  assert.equal(fastFc.paceDelta, -0.25);
  assert.equal(fastFc.paceTrend, 'fast');

  const onTrackFc = usageCore.quotaForecast({ remaining: 0.52, resetAt: now + fiveH * 0.5 }, '5h', now);
  assert.equal(onTrackFc.paceTrend, 'on_track');

  const slowFc = usageCore.quotaForecast({ remaining: 0.80, resetAt: now + fiveH * 0.5 }, '5h', now);
  assert.equal(slowFc.paceTrend, 'slow');

  // Untouched near-full fresh window -> idle/null expectedRemaining
  const freshFc = usageCore.quotaForecast({ remaining: 1.0, resetAt: now + fiveH * 0.99 }, '5h', now);
  assert.equal(freshFc.expectedRemaining, null);
  assert.equal(freshFc.paceTrend, 'idle');

  assert.match(usageCore.quotaPaceMeta(fastFc, 'ja').full, /目安 50%.*速め/);
  assert.match(usageCore.quotaPaceMeta(slowFc, 'de').full, /Soll 50%.*Langsam/);
  const fastMetaZh = usageCore.quotaPaceMeta(fastFc, 'zh-CN');
  assert.equal(fastMetaZh.trend, 'fast');
  assert.equal(fastMetaZh.expectedPct, 50);
  assert.match(fastMetaZh.full, /应余 50%/);
  assert.match(fastMetaZh.full, /偏快/);

  // Legacy 'steady' input passed into quotaPaceMeta normalizes to 'on_track'
  const normMeta = usageCore.quotaPaceMeta({ remaining: 0.5, expectedRemaining: 0.5, paceTrend: 'steady' }, 'en');
  assert.equal(normMeta.trend, 'on_track');
  assert.match(normMeta.full, /Exp 50%/);
  assert.match(normMeta.full, /On pace/);
});

test('home-studio-panel.js Quotas view renders .ag-cs-qbar-mark with style.left and data-pace-trend', async () => {
  const head = makeNode('head');
  const body = makeNode('body');
  body.isConnected = true;
  const home = makeNode('div', { class: 'agy-home' });
  const greetingWrap = makeNode('div');
  const greeting = makeNode('div', { 'data-testid': 'home-greeting' });
  greetingWrap.appendChild(greeting);
  home.appendChild(greetingWrap);
  body.appendChild(home);

  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const now = Date.now();
  const wkMs = 7 * 24 * 3600 * 1000;
  const doc = {
    head, body,
    documentElement: makeNode('html'),
    title: 'Antigravity',
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    getElementById: (id) => head.children.find((c) => c.id === id) || null,
    querySelector: (sel) => body.querySelector(sel),
    addEventListener() {}, removeEventListener() {},
  };
  const win = {
    document: doc,
    location: { href: 'http://localhost/' },
    __agPrismMetricsBridge: {
      getMetrics: async () => ({
        connection: 'live',
        quotaContext: 'acct-pace',
        groups: [{
          id: 'gemini',
          name: 'Gemini',
          windows: {
            '5h': { available: true, remaining: 0.51, resetAt: now + 5 * 3600 * 1000 * 0.5 },
            weekly: { available: true, remaining: 0.85, resetAt: now + wkMs * 0.5 },
          },
        }],
      }),
    },
  };
  globalThis.document = doc;
  globalThis.window = win;
  const ctl = homeStudio.createHomeStudioPanelController({
    usageCore,
    getHomeLayout: () => 'studio',
    getLang: () => 'en',
    uiText: () => ({}),
    getDisplayName: () => '',
    ensureHooks: () => ({ store: { getState: () => ({ trajectorySummaries: { summaries: {} } }) } }),
    canMountRealCanvas: () => false,
    setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    runGuardedMut: (fn) => fn(),
  });
  try {
    await ctl.refreshLiveTelemetrySnapshot(true);
    ctl.renderHomePanel(true);
    const quotasBtn = body.querySelectorAll('button').find((b) => b.getAttribute('data-tab') === 'quotas');
    assert.ok(quotasBtn, 'Quotas tab button must exist');
    quotasBtn.click();
    const marks = body.querySelectorAll('.ag-cs-qbar-mark');
    assert.equal(marks.length, 2, 'Quotas view must render a pace tick for both 5h and weekly windows');
    assert.equal(marks[0].getAttribute('data-pace-trend'), 'on_track');
    assert.equal(marks[1].getAttribute('data-pace-trend'), 'slow');
    for (const mark of marks) {
      assert.ok(Math.abs(parseFloat(mark.style.left) - 50) < 0.1);
      assert.equal(mark.getAttribute('data-expected-pct'), '50');
      assert.match(mark.title || mark.getAttribute('title'), /Exp 50%/);
    }
  } finally {
    ctl.dispose();
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
});

function makeMockWinFs(links, realDirs) {
  const norm = (p) => path.win32.resolve(String(p || '')).toLowerCase();
  const linkMap = new Map(Object.entries(links).map(([k, v]) => [norm(k), v]));
  const dirSet = new Set(realDirs.map(norm));
  const realpathFn = (p) => {
    const k = norm(p);
    if (linkMap.has(k)) return linkMap.get(k);
    for (const [lk, target] of linkMap.entries()) {
      const prefix = lk.endsWith('\\') ? lk : `${lk}\\`;
      if (k.startsWith(prefix)) {
        const rest = path.win32.resolve(String(p)).slice(lk.length + 1);
        const mapped = path.win32.join(target, rest);
        return linkMap.get(norm(mapped)) || mapped;
      }
    }
    return path.win32.resolve(String(p));
  };
  realpathFn.native = realpathFn;
  return {
    lstatSync(p) {
      const k = norm(p);
      if (linkMap.has(k)) return { isSymbolicLink: () => true, isDirectory: () => false };
      if (dirSet.has(k)) return { isSymbolicLink: () => false, isDirectory: () => true };
      const err = new Error(`ENOENT: ${p}`);
      err.code = 'ENOENT';
      throw err;
    },
    statSync(p) {
      const k = norm(p);
      if (linkMap.has(k)) {
        const t = linkMap.get(k);
        return { isSymbolicLink: () => false, isDirectory: () => dirSet.has(norm(t)) };
      }
      if (dirSet.has(k)) return { isSymbolicLink: () => false, isDirectory: () => true };
      const err = new Error(`ENOENT: ${p}`);
      err.code = 'ENOENT';
      throw err;
    },
    realpathSync: realpathFn,
  };
}

test('fs-safe resolveTrustedWindowsGeminiRootJunction supports parent ~/.gemini junction while rejecting untrusted targets', () => {
  const home = 'C:\\Users\\alice';
  const geminiLink = 'C:\\Users\\alice\\.gemini';
  const realGemini = 'D:\\GeminiData';
  const mockFs = makeMockWinFs(
    {
      [geminiLink]: realGemini,
      'C:\\Users\\alice\\.gemini\\evil-sub': 'D:\\Other',
    },
    [
      realGemini,
      'D:\\GeminiData\\config',
      'D:\\GeminiData\\antigravity',
      'C:\\Users\\alice\\.gemini\\config',
      'C:\\Users\\alice\\.gemini\\antigravity',
    ],
  );

  // Parent ~/.gemini itself is a trusted junction
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    realGemini,
  );
  // Existing regular subdir inside junctioned ~/.gemini
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\config', { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    'D:\\GeminiData\\config',
  );
  // Missing subdir (~/.gemini/antigravity-cli not yet created) under junctioned ~/.gemini
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\antigravity-cli', { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    'D:\\GeminiData\\antigravity-cli',
  );
  // Non-allowlisted subdir under junctioned ~/.gemini stays rejected
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\evil-sub', { platform: 'win32', fsImpl: mockFs, homeDir: home }),
    null,
  );
  // Non-Windows stays rejected
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'linux', fsImpl: mockFs, homeDir: home }),
    null,
  );

  // System directory target and UNC target stay strictly rejected
  const badSysFs = makeMockWinFs({ [geminiLink]: 'C:\\Windows\\System32' }, ['C:\\Windows\\System32']);
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: badSysFs, homeDir: home }),
    null,
  );
  const badUncFs = makeMockWinFs({ [geminiLink]: '\\\\evil-server\\share\\.gemini' }, ['\\\\evil-server\\share\\.gemini']);
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction(geminiLink, { platform: 'win32', fsImpl: badUncFs, homeDir: home }),
    null,
  );
  // Untrusted child symlink to Windows inside valid parent ~/.gemini junction stays rejected
  const mixedBadFs = makeMockWinFs(
    {
      [geminiLink]: realGemini,
      'C:\\Users\\alice\\.gemini\\config': 'C:\\Windows\\Temp',
    },
    [realGemini, 'C:\\Windows\\Temp'],
  );
  assert.equal(
    fsSafe.resolveTrustedWindowsGeminiRootJunction('C:\\Users\\alice\\.gemini\\config', { platform: 'win32', fsImpl: mixedBadFs, homeDir: home }),
    null,
  );
});

test('Issue #533 usage-core: syncs the verified 2.43.1 MODEL_PLACEHOLDER_* aliases, coalesces Orchestrator/Helium/Claude 5.5, and falls back unknown placeholders to friendly modelDisplayName/selectedModel', () => {
  const expected2431 = [
    ['MODEL_PLACEHOLDER_M532', 'Gemini Neon (High)'],
    ['MODEL_PLACEHOLDER_M533', 'Gemini Neon (Medium)'],
    ['MODEL_PLACEHOLDER_M534', 'Gemini Neon (Low)'],
    ['MODEL_PLACEHOLDER_M535', 'Gemini Neon (XHigh)'],
    ['MODEL_PLACEHOLDER_M427', 'Gemini Carbon (High)'],
    ['MODEL_PLACEHOLDER_M437', 'Gemini Carbon (Medium)'],
    ['MODEL_PLACEHOLDER_M438', 'Gemini Carbon (Low)'],
    ['MODEL_PLACEHOLDER_M556', 'Gemini Helium (High)'],
    ['MODEL_PLACEHOLDER_M557', 'Gemini Helium (Medium)'],
    ['MODEL_PLACEHOLDER_M558', 'Gemini Helium (Low)'],
    ['MODEL_PLACEHOLDER_M559', 'Gemini Helium (XHigh)'],
    ['MODEL_PLACEHOLDER_M525', 'Gemini Hydrogen (High)'],
    ['MODEL_PLACEHOLDER_M526', 'Gemini Hydrogen (Medium)'],
    ['MODEL_PLACEHOLDER_M527', 'Gemini Hydrogen (Low)'],
    ['MODEL_PLACEHOLDER_M528', 'Gemini Hydrogen (XHigh)'],
    ['MODEL_PLACEHOLDER_M537', 'Orchestrator (Neon)'],
    ['MODEL_PLACEHOLDER_M667', 'Orchestrator (Carbon)'],
    ['MODEL_PLACEHOLDER_M400', 'Claude Opus 5.5 (Low)'],
    ['MODEL_PLACEHOLDER_M401', 'Claude Opus 5.5 (Medium)'],
    ['MODEL_PLACEHOLDER_M402', 'Claude Opus 5.5 (High)'],
    ['MODEL_PLACEHOLDER_M403', 'Claude Sonnet 5.5 (Low)'],
    ['MODEL_PLACEHOLDER_M404', 'Claude Sonnet 5.5 (Medium)'],
    ['MODEL_PLACEHOLDER_M405', 'Claude Sonnet 5.5 (High)'],
    ['MODEL_PLACEHOLDER_M318', 'Gemini 3.8 Flash (High)'],
    ['MODEL_PLACEHOLDER_M381', 'Gemini Flash Next'],
    ['MODEL_PLACEHOLDER_M35', 'Claude Sonnet 4.6 (Thinking)'],
    ['MODEL_PLACEHOLDER_M26', 'Claude Opus 4.6 (Thinking)'],
    ['model_openai_gpt_oss_120b_medium', 'GPT-OSS 120B (Medium)'],
  ];

  const modelsMap = {};
  for (const [raw] of expected2431) {
    modelsMap[raw] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };
  }
  // Add slug twins to verify rollup coalescing
  modelsMap['gemini-pro-orchestrator-neon'] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };
  modelsMap['gemini-helium-xhigh'] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };
  modelsMap['claude-sonnet-5-5-high'] = { calls: 1, input: 100, output: 50, cacheRead: 0, cacheWrite: 0, total: 150 };

  const roll = usageCore.aggregateUsageRollup(
    [{ cascadeId: 'alias-2431', days: { '2026-12-25': { calls: 31, input: 3100, output: 1550, cacheRead: 0, cacheWrite: 0, total: 4650, hours: new Array(24).fill(0), models: modelsMap } } }],
    'all', 0, false, new Date('2026-12-25T12:00:00Z')
  );
  const byId = new Map(roll.models.map((m) => [m.id, m]));
  for (const [raw, label] of expected2431) {
    assert.ok(byId.has(label), `Missing normalized rollup entry for ${raw} -> ${label}`);
    assert.equal(byId.has(raw), false, `Raw alias ${raw} must not leak into rollup models`);
  }
  assert.equal(byId.get('Orchestrator (Neon)').tokens, 300, 'MODEL_PLACEHOLDER_M537 must coalesce with gemini-pro-orchestrator-neon');
  assert.equal(byId.get('Gemini Helium (XHigh)').tokens, 300, 'MODEL_PLACEHOLDER_M559 must coalesce with gemini-helium-xhigh');
  assert.equal(byId.get('Claude Sonnet 5.5 (High)').tokens, 300, 'MODEL_PLACEHOLDER_M405 must coalesce with claude-sonnet-5-5-high');

  // cleanM: unknown MODEL_PLACEHOLDER_M999 falls back to friendly modelDisplayName / selectedModel
  const rec = usageCore.analyzeTrajectoryForUsage({
    trajectory: {
      cascadeId: 'ph-fallback',
      steps: [
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-12-25T01:00:00Z' } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-12-25T01:01:00Z' } },
        { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', metadata: { createdAt: '2026-12-25T01:02:00Z' } },
      ],
      generatorMetadata: [
        { stepIndices: [0], chatModel: { responseModel: 'MODEL_PLACEHOLDER_M999', modelDisplayName: 'Gemini Future (High)', usage: { inputTokens: 100, outputTokens: 20 } } },
        { stepIndices: [1], chatModel: { model: 'MODEL_PLACEHOLDER_M998', selectedModel: 'Claude Future (Max)', usage: { inputTokens: 200, outputTokens: 40 } } },
        { stepIndices: [2], chatModel: { responseModel: 'MODEL_PLACEHOLDER_M997', usage: { inputTokens: 50, outputTokens: 10 } } },
      ],
    },
  }, null, 'ph-fallback');
  const dayModels = Object.values(rec.days)[0].models;
  assert.ok(dayModels['Gemini Future (High)'], 'unknown placeholder with modelDisplayName must prefer modelDisplayName');
  assert.equal(dayModels['MODEL_PLACEHOLDER_M999'], undefined);
  assert.ok(dayModels['Claude Future (Max)'], 'unknown placeholder with selectedModel must prefer selectedModel');
  assert.equal(dayModels['MODEL_PLACEHOLDER_M998'], undefined);
  assert.equal(dayModels.unknown.total, 60, 'Keep the usage without disclosing unknown placeholders');
});

test('native host i18n: bare ZH/EN model labels, chrome prefixes, and localized effort profiles', () => {
  // 1) slider-coexist parseLocalizedModelLabel
  const scZh = sliderCoexist.parseLocalizedModelLabel('选择模型，当前：Gemini Carbon 高. 适用于 /btw...');
  assert.equal(scZh.rawBase, 'Gemini Carbon');
  assert.equal(scZh.effort, 'high');
  assert.equal(scZh.canonicalLabel, 'Gemini Carbon (High)');

  const scTw = sliderCoexist.parseLocalizedModelLabel('選擇模型，目前：Gemini 4 Neon 超高。適用於 /btw');
  assert.equal(scTw.rawBase, 'Gemini 4 Neon');
  assert.equal(scTw.effort, 'xhigh');

  const scMin = sliderCoexist.parseLocalizedModelLabel('Gemini 3.8 Flash 极简');
  assert.equal(scMin.rawBase, 'Gemini 3.8 Flash');
  assert.equal(scMin.effort, 'minimal');

  const scEn = sliderCoexist.parseLocalizedModelLabel('Select model, current: Gemini 4 Neon Extra High. Applies to /btw');
  assert.equal(scEn.rawBase, 'Gemini 4 Neon');
  assert.equal(scEn.effort, 'xhigh');

  const scBare = sliderCoexist.parseLocalizedModelLabel('Gemini 4 Neon');
  assert.equal(scBare.base, 'Gemini 4 Neon');
  assert.equal(scBare.effort, '');

  const scThink = sliderCoexist.parseLocalizedModelLabel('Claude Sonnet 4.6 (Thinking)');
  assert.equal(scThink.effort, 'thinking');
  assert.equal(scThink.isThinking, true);

  const carbLow = { label: 'Gemini Carbon (Low)', value: 1421 };
  const carbHigh = { label: 'Gemini Carbon (High)', value: 1427 };
  const carbXHigh = { label: 'Gemini Carbon (Extra High)', value: 1429 };
  const fp = {
    selectedModel: { label: 'Gemini Carbon 高' },
    effortIndex: new Map([['gemini-carbon', new Map([['low', carbLow], ['high', carbHigh], ['xhigh', carbXHigh]])]]),
  };
  const prof = upstreamLib.resolveModelEffortProfile(fp, '选择模型，当前：Gemini Carbon 高. 适用于 /btw...');
  assert.equal(prof.baseName, 'Gemini Carbon');
  assert.equal(prof.currentEffort, 'high');
  assert.equal(prof.locked, false);
  const lockedThink = upstreamLib.resolveModelEffortProfile(fp, 'Claude Sonnet 4.6 (Thinking)');
  assert.equal(lockedThink.locked, true, '(Thinking) must remain locked');
});

test('Windows junction normalization strips native drive prefixes but rejects drive roots and UNC paths', () => {
  const homeDir = 'C:\\Users\\alice';
  const link = path.win32.join(homeDir, '.gemini');
  for (const [target, expected] of [
    ['\\\\?\\D:\\Data', 'D:\\Data'],
    ['\\\\?\\D:\\', null],
    ['\\\\?\\UNC\\server\\share', null],
    ['\\\\?\\C:\\ProgramData\\prism', null],
  ]) {
    const fsImpl = makeMockWinFs({ [link]: target }, [target]);
    fsImpl.realpathSync.native = () => target;
    assert.equal(fsSafe.resolveTrustedWindowsGeminiRootJunction(link, { platform: 'win32', homeDir, fsImpl }), expected);
  }
});

test('Windows installer reports quick failures, guards re-entry, and clears pending on exit', async (t) => {
  assert.equal(DEFAULT_INSTALLER_QUICK_FAIL_MS, 1500);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const svc = new UpdateService({ platform: 'win32' });
  const watch = (child, latestTag) => watchWindowsInstallerChild({ svc, child, latestTag, targetVersion: '2.0.0', auto: true });
  const failed = new EventEmitter();
  const early = watch(failed, 'v2');
  failed.emit('exit', 12);
  assert.equal((await early).error, 'installer_exit_12');
  assert.ok(svc._failedAutoTags.has('v2'));
  const running = new EventEmitter();
  const scheduled = watch(running, 'v3');
  t.mock.timers.tick(1500);
  assert.equal(await scheduled, null);
  const blocked = await svc.applyReleaseUpdate({ confirm: true });
  assert.equal(blocked.alreadyPending, true);
  assert.equal(blocked.applied, false);
  running.emit('exit', 0);
  assert.equal(svc._pendingInstaller, null);
  assert.equal(svc._failedAutoTags.has('v3'), false);
  const late = new EventEmitter();
  const result = watch(late, 'v4');
  t.mock.timers.tick(1500);
  await result;
  late.emit('error', new Error('spawn_failed'));
  assert.equal(svc._pendingInstaller, null);
  assert.ok(svc._failedAutoTags.has('v4'));
});

test('Disabling the quick-fail delay keeps installer re-entry blocked until exit or error', async () => {
  const svc = new UpdateService({ platform: 'win32', installerQuickFailMs: 0 });
  svc.checkForUpdates = () => assert.fail('A pending installer should prevent another update check');
  for (const event of ['exit', 'error']) {
    const child = new EventEmitter();
    await watchWindowsInstallerChild({ svc, child, targetVersion: '2.0.0' });
    assert.equal(svc._pendingInstaller?.child, child);
    const result = await svc.applyReleaseUpdate({ confirm: true });
    assert.equal(result.alreadyPending, true);
    assert.equal(result.targetVersion, '2.0.0');
    child.emit(event, event === 'exit' ? 0 : new Error('spawn_failed'));
    assert.equal(svc._pendingInstaller, null);
  }
});

test('Workspace summaries preserve strings and objects in order, including nested remote URIs', () => {
  const remote = 'vscode-remote://ssh-remote+gpu-box/srv/My%20Project/';
  const local = 'file:///home/local';
  const workspaces = ['  ', null, remote, { workspaceFolderAbsoluteUri: local }];
  for (const summary of [{ workspaces }, { trajectoryMetadata: { workspaces } }]) {
    const result = extractSummaryWorkspace(summary);
    assert.deepEqual(result, { workspace: 'My Project', workspaces: [remote, local] });
    assert.equal(inferRemoteScopeFromSummariesOrItems([result]), 'ssh:gpu-box');
  }
  assert.deepEqual(extractSummaryWorkspace({ workspaces: ['  ' + local + '  '], workspaceUri: local }),
    { workspace: 'local', workspaces: [local] });
});

test('Quota reset controls debounce their two forced refreshes and cancel timers on teardown', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [], doc = {};
  let click;
  const win = {
    addEventListener(name, fn, capture) {
      assert.equal(name, 'click');
      assert.equal(capture, true);
      assert.equal(click, undefined);
      click = fn;
    },
    removeEventListener(name, fn) { assert.equal(fn, click); click = undefined; },
  };
  const refresh = opts => requests.push(opts);
  fusion.watchQuotaClicks(doc, refresh, win);
  fusion.watchQuotaClicks(doc, refresh, win);
  const press = id => click({ target: { closest: selector => selector.includes('[data-testid="' + id + '"]') } });
  press('unrelated');
  t.mock.timers.tick(2500);
  assert.equal(requests.length, 0);
  for (const id of ['holiday-hat-button', 'holiday-hat-celebrate-button', 'banked-reset-confirm-button', 'banked-resets-use-button']) {
    press(id);
    t.mock.timers.tick(300);
    press(id);
    t.mock.timers.tick(449);
    assert.equal(requests.length, 0);
    t.mock.timers.tick(1);
    assert.equal(requests.length, 1);
    t.mock.timers.tick(1750);
    assert.equal(requests.length, 2);
    for (const opts of requests) assert.ok(opts.quotaRefresh && opts.includeQuota && opts.force && opts.immediate);
    requests.length = 0;
  }
  press('holiday-hat-button');
  fusion.cleanup(doc);
  t.mock.timers.tick(3000);
  assert.equal(click, undefined);
  assert.equal(requests.length, 0);
});
