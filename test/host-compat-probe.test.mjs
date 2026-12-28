// Antigravity 宿主弹性选择器注册表与只读兼容探针回归单测
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  parseHtmlToReadonlyDoc,
  runSnapshotProbe,
  formatCompatReport,
} from '../scripts/probe-host-compat.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), '..');
const selectorsMod = require(path.join(ROOT_DIR, 'src', 'compat', 'host-selectors.cjs'));

const REQUIRED_CONTRACT_IDS = [
  'sidebarSplit',
  'hoverCardPortal',
  'modelSelectorTrigger',
  'modelSelectorIcon',
  'modelSelectorPanel',
  'modelQuotaPanel',
  'composerFooter',
  'contextUsageIndicator',
  'composerEditor',
  'conversationView',
  'autoscrollViewport',
  'overviewPanelHost',
  'chatBackdropChain',
  'stepPlan',
  'thinkingTrigger',
  'mainContentBody',
];

function buildFullPrimarySnapshotHtml() {
  return `<!doctype html>
<html>
<head><title>Antigravity Workspace</title></head>
<body class="theme-standalone">
  <div class="agy-shell">
    <div data-testid="sidebar-split"></div>
    <div data-testid="pane-titlebar-toolbar"></div>
    <main data-main-content-body>
      <div data-testid="conversation-view">
        <div data-testid="autoscroll-viewport">
          <div data-testid="step-plan-chip"></div>
          <button data-testid="thinking-collapsible-trigger"></button>
        </div>
        <div data-testid="agent-input-box">
          <div contenteditable="true" role="combobox"></div>
          <div class="agy-composer-footer">
            <button data-testid="model-selector-trigger"><svg data-testid="model-selector-icon"></svg>Model</button>
            <button data-testid="context-usage-indicator">12%</button>
          </div>
        </div>
      </div>
    </main>
    <aside data-testid="overview-panel-host"></aside>
  </div>
  <div data-hover-card-popup></div>
  <div data-radix-popper-content-wrapper>
    <div data-testid="model-selector-panel"><div data-testid="model-quota-panel"></div></div>
  </div>
</body>
</html>`;
}

test('HOST_SELECTOR_CONTRACTS 注册表完整性：覆盖全部核心契约及三层元数据规范', () => {
  const contracts = selectorsMod.HOST_SELECTOR_CONTRACTS;
  assert.ok(Array.isArray(contracts) && contracts.length >= REQUIRED_CONTRACT_IDS.length);

  const byId = new Map();
  for (const c of contracts) {
    assert.equal(typeof c.id, 'string');
    assert.ok(c.id.length > 0 && !byId.has(c.id), `Duplicate or empty contract id: ${c.id}`);
    byId.set(c.id, c);

    assert.ok(['critical', 'major', 'optional'].includes(c.tier), `Invalid tier on ${c.id}: ${c.tier}`);
    assert.ok(['shell', 'conversation', 'overlay'].includes(c.scope), `Invalid scope on ${c.id}: ${c.scope}`);
    assert.ok(Array.isArray(c.affectedModules) && c.affectedModules.length > 0, `${c.id} missing affectedModules`);
    assert.equal(typeof c.primary?.selector, 'string');
    assert.ok(c.primary.selector.length > 0, `${c.id} missing primary selector`);
    assert.equal(typeof c.fallback?.selector, 'string');
    assert.ok(c.fallback.selector.length > 0, `${c.id} missing fallback selector`);
    assert.equal(typeof c.structural?.selector, 'string');
    assert.ok(c.structural.selector.length > 0, `${c.id} missing structural selector`);
    assert.equal(c.structural.fragile, true, `${c.id} structural fallback must be flagged fragile: true`);
    assert.match(c.sinceHostVersion, /^\d+\.\d+\.\d+$/, `${c.id} invalid sinceHostVersion`);
  }

  for (const id of REQUIRED_CONTRACT_IDS) {
    assert.ok(byId.has(id), `HOST_SELECTOR_CONTRACTS missing required contract: ${id}`);
  }
});

test('evaluateSelectorsInDoc 精准区分 OK / FALLBACK_ONLY / BROKEN_CRITICAL 三态', () => {
  // 1) 全量主锚点命中 -> OK
  const okDoc = parseHtmlToReadonlyDoc(buildFullPrimarySnapshotHtml());
  const okReport = selectorsMod.evaluateSelectorsInDoc(okDoc);
  assert.equal(okReport.overallStatus, 'OK');
  assert.equal(okReport.counts.primary, selectorsMod.HOST_SELECTOR_CONTRACTS.length);
  assert.equal(okReport.counts.brokenCritical, 0);

  // 2) 主锚点消失但命中 fallback 或 structural（critical/major）-> FALLBACK_ONLY
  const fallbackHtml = buildFullPrimarySnapshotHtml()
    .replace('data-testid="model-selector-trigger"', 'aria-haspopup="listbox" aria-label="Select Model"')
    .replace('data-testid="autoscroll-viewport"', 'class="overflow-y-auto"');
  const fbDoc = parseHtmlToReadonlyDoc(fallbackHtml);
  const fbReport = selectorsMod.evaluateSelectorsInDoc(fbDoc);
  assert.equal(fbReport.overallStatus, 'FALLBACK_ONLY');
  assert.equal(fbReport.counts.brokenCritical, 0);
  const triggerRow = fbReport.results.find((r) => r.id === 'modelSelectorTrigger');
  assert.equal(triggerRow.status, 'FALLBACK_ONLY');
  assert.equal(triggerRow.matchedLayer, 'fallback');
  assert.equal(triggerRow.fragile, false);
  const scrollRow = fbReport.results.find((r) => r.id === 'autoscrollViewport');
  assert.equal(scrollRow.status, 'FALLBACK_ONLY');
  assert.equal(scrollRow.matchedLayer, 'structural');
  assert.equal(scrollRow.fragile, true);

  // 3) 关键 critical 契约（conversationView）三层全失联 -> BROKEN_CRITICAL
  const brokenHtml = buildFullPrimarySnapshotHtml()
    .replace('data-testid="conversation-view"', 'data-unrelated="1"');
  const brDoc = parseHtmlToReadonlyDoc(brokenHtml);
  const brReport = selectorsMod.evaluateSelectorsInDoc(brDoc);
  assert.equal(brReport.overallStatus, 'BROKEN_CRITICAL');
  assert.ok(brReport.counts.brokenCritical >= 1);
  const convRow = brReport.results.find((r) => r.id === 'conversationView');
  assert.equal(convRow.status, 'BROKEN_CRITICAL');
  assert.equal(convRow.matchedLayer, 'none');
});

const row = (report, id) => report.results.find((r) => r.id === id);

function probeBoth(html, opts = {}) {
  const document = parseHtmlToReadonlyDoc(html);
  const report = selectorsMod.evaluateSelectorsInDoc(document, { autoDetect: true, ...opts });
  const live = vm.runInNewContext(selectorsMod.buildLiveProbeExpression(undefined, opts), { document, location: {} });
  assert.equal(live.overallStatus, report.overallStatus);
  assert.deepEqual(JSON.parse(JSON.stringify(live.results)), report.results);
  return report;
}

test('v2.43 defers an unmounted overview before auxiliary splits on home only', () => {
  const active = buildFullPrimarySnapshotHtml().replace('overview-panel-host', 'aux-pane-split');
  const home = active.replace('data-testid="conversation-view"', 'class="agy-home"').replace('data-testid="autoscroll-viewport"', '');
  const report = probeBoth(home);
  assert.equal(report.overallStatus, 'OK');
  assert.equal(report.counts.fallback, 0);
  assert.equal(row(report, 'overviewPanelHost').scope, 'conversation');
  assert.equal(row(report, 'overviewPanelHost').status, 'DEFERRED_DYNAMIC');
  assert.equal(row(probeBoth(home, { strictAll: true }), 'overviewPanelHost').matchedLayer, 'fallback');
  assert.equal(row(probeBoth(active), 'overviewPanelHost').matchedLayer, 'fallback');
  assert.equal(row(probeBoth(active.replace('aux-pane-split', 'unrelated')), 'overviewPanelHost').matchedLayer, 'structural');
});

test('retired plan and footer aliases remain fallbacks and 2.42+ interactions share anchors', () => {
  for (const alias of ['composer-footer', 'agent-input-footer', 'input-box-bottom-toolbar']) {
    const html = buildFullPrimarySnapshotHtml().replace('class="agy-composer-footer"', `data-testid="${alias}"`);
    assert.equal(row(probeBoth(html), 'composerFooter').matchedLayer, 'fallback');
  }
  for (const alias of ['step-plan', 'agent-plan-card', 'step-plan-item']) {
    assert.equal(row(probeBoth(buildFullPrimarySnapshotHtml().replace('step-plan-chip', alias)), 'stepPlan').matchedLayer, 'fallback');
  }
  const anchors = selectorsMod.HOST_INTERACTION_SELECTORS;
  assert.equal(anchors.permissionsGlobalSettingsOption, '[data-testid="permissions-use-global-settings"], [data-testid="permissions-global-settings-option"]');
  assert.equal(anchors.inputBoxBottomToolbar, '[data-testid="input-box-bottom-toolbar"]');
  assert.equal(anchors.sideQuestionConversation, '[data-testid="side-question-tab-conversation"], [data-testid="side-question-conversation"]');
});

test('v2.42 sidebar rows never identify a conversation, even when a composer remains mounted', () => {
  const sidebar = '<div data-testid="conversation-row-sidebar" data-cascade-id="other"></div>';
  const html = buildFullPrimarySnapshotHtml().replace('<main data-main-content-body>', '<main data-main-content-body>' + sidebar);
  assert.equal(row(probeBoth(html), 'conversationView').count, 1);
  const missing = probeBoth(html.replace('data-testid="conversation-view"', ''));
  assert.equal(row(missing, 'conversationView').status, 'BROKEN_CRITICAL');
  const shell = html.replace(/<div data-testid="conversation-view">[\s\S]*?<\/main>/, '</main>');
  assert.equal(row(probeBoth(shell), 'conversationView').status, 'DEFERRED_DYNAMIC');
  assert.equal(row(probeBoth(shell, { strictAll: true }), 'conversationView').status, 'BROKEN_CRITICAL');
});

test('v2.42 toolbar cannot supply mainContentBody, and a bare composer is a fragile fallback', () => {
  const html = buildFullPrimarySnapshotHtml();
  assert.equal(row(probeBoth(html.replace('data-main-content-body', '')), 'mainContentBody').status, 'BROKEN_CRITICAL');
  const old = probeBoth(html.replace('data-main-content-body', 'data-testid="main-content-body"').replace('contenteditable="true"', ''));
  assert.equal(row(old, 'mainContentBody').matchedLayer, 'fallback');
  assert.equal(row(old, 'composerEditor').matchedLayer, 'structural');
  assert.equal(old.overallStatus, 'FALLBACK_ONLY');
});

test('Composer structural fallback counts only buttons under the final div child', () => {
  const probe = tail => row(probeBoth(`<div data-testid="agent-input-box">
    <div><button>Earlier</button></div>
    <div><button>Model</button><button>Usage</button></div>${tail}
  </div>`), 'composerFooter');
  const footer = probe('');
  assert.equal(footer.matchedLayer, 'structural');
  assert.equal(footer.count, 2);
  assert.equal(probe('<span></span>').count, 0);
});

test('v2.42 hover popup, menu trigger and plan chip resolve independently of thinking blocks', () => {
  const html = buildFullPrimarySnapshotHtml()
    .replace('data-testid="model-selector-trigger"', 'aria-haspopup="menu" aria-label="Select model"');
  const report = probeBoth(html);
  assert.equal(row(report, 'hoverCardPortal').matchedSelector, '[data-hover-card-popup]');
  assert.equal(row(report, 'modelSelectorTrigger').matchedLayer, 'fallback');
  assert.equal(row(report, 'stepPlan').matchedLayer, 'primary');
  const inactive = probeBoth(html.replace('data-testid="step-plan-chip"', '').replace('data-hover-card-popup', ''));
  assert.equal(row(inactive, 'thinkingTrigger').matchedLayer, 'primary');
  assert.equal(row(inactive, 'stepPlan').status, 'DEFERRED_DYNAMIC');
  assert.equal(row(inactive, 'hoverCardPortal').status, 'DEFERRED_DYNAMIC');
});

test('missing major in active conversation degrades both reports, closed overlays do not', () => {
  const html = buildFullPrimarySnapshotHtml().replace('data-testid="model-selector-panel"', '').replace('data-testid="model-quota-panel"', '');
  const closed = probeBoth(html);
  assert.equal(row(closed, 'modelSelectorPanel').status, 'DEFERRED_DYNAMIC');
  assert.equal(row(closed, 'modelQuotaPanel').status, 'DEFERRED_DYNAMIC');
  assert.equal(closed.overallStatus, 'OK');
  const missing = probeBoth(html.replace('data-testid="autoscroll-viewport"', ''));
  assert.equal(missing.overallStatus, 'DEGRADED');
  assert.equal(missing.counts.missingMajor, 1);
  assert.match(formatCompatReport(missing), /DEGRADED .*missingMajor=1/);
});

test('buildLiveProbeExpression 语法合法且严格保持零写入/零点击/零副作用', () => {
  const expr = selectorsMod.buildLiveProbeExpression();
  assert.equal(typeof expr, 'string');
  assert.ok(expr.length > 200);
  assert.doesNotThrow(() => new vm.Script(expr), 'buildLiveProbeExpression() must compile cleanly');

  // 静态断言：零写 DOM / 零交互 API 调用
  for (const forbidden of [
    '.click(',
    '.focus(',
    '.dispatchEvent(',
    '.setAttribute(',
    '.removeAttribute(',
    '.appendChild(',
    '.remove(',
    'innerHTML',
    'outerHTML',
    'insertAdjacentHTML',
  ]) {
    assert.equal(expr.includes(forbidden), false, `Live probe expression must not contain side-effect call: ${forbidden}`);
  }

  // 在隔离沙盒中实际运行，验证只读调用与 bounding-box 采集
  let writeAttempts = 0;
  const fakeEl = {
    getBoundingClientRect() {
      return { x: 12.4, y: 24.6, width: 320.2, height: 48.8 };
    },
    click() { writeAttempts += 1; },
    setAttribute() { writeAttempts += 1; },
  };
  const sandbox = {
    document: {
      title: 'Antigravity - Main',
      documentElement: { getAttribute: () => '1.0.8-beta.3', setAttribute: () => { writeAttempts += 1; } },
      querySelectorAll(sel) {
        return selectorsMod.HOST_SELECTOR_CONTRACTS.some((c) => c.primary.selector === sel) ? [fakeEl] : [];
      },
    },
    location: { protocol: 'vscode-file:' },
    navigator: { userAgent: 'Mozilla/5.0 Antigravity/2.35.1 Electron/34.0' },
  };
  const liveRes = vm.runInNewContext(expr, sandbox);
  assert.equal(writeAttempts, 0, 'Live probe must cause 0 DOM mutations or clicks');
  assert.equal(liveRes.overallStatus, 'OK');
  assert.equal(liveRes.total, selectorsMod.HOST_SELECTOR_CONTRACTS.length);
  assert.equal(liveRes.host.userAgent, 'Mozilla/5.0 Antigravity/2.35.1 Electron/34.0');
  assert.deepEqual({ ...liveRes.results[0].sampleRect }, { x: 12, y: 25, width: 320, height: 49 });
  assert.equal(liveRes.results[0].visibleCount, 1);
});

test('scripts/probe-host-compat.mjs CLI 对 workbench/replica.html 与破损快照的实跑与退出码契约', () => {
  // 1) 直接实跑仓库内真实静态外壳快照 workbench/replica.html
  const replicaPath = path.join(ROOT_DIR, 'workbench', 'replica.html');
  const rep = runSnapshotProbe(replicaPath);
  assert.equal(rep.overallStatus, 'FALLBACK_ONLY', `workbench/replica.html expected structural main body, got:\n${formatCompatReport(rep)}`);
  assert.equal(rep.counts.primary, 3);
  assert.equal(row(rep, 'mainContentBody').matchedLayer, 'structural');
  assert.equal(rep.counts.brokenCritical, 0);

  // 2) CLI --json 模式实跑 workbench/replica.html（exit 0）
  const stdout = execFileSync(
    process.execPath,
    [path.join(ROOT_DIR, 'scripts', 'probe-host-compat.mjs'), '--snapshot', replicaPath, '--json'],
    { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }
  );
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.overallStatus, rep.overallStatus);
  assert.equal(parsed.source, 'snapshot');
  assert.equal(parsed.results.length, selectorsMod.HOST_SELECTOR_CONTRACTS.length);

  // 3) 破损快照（外壳关键锚点全部丢失）CLI 必须返回退出码 2 + BROKEN_CRITICAL
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-compat-probe-'));
  try {
    const brokenPath = path.join(tmpDir, 'broken.html');
    fs.writeFileSync(brokenPath, '<!doctype html><html><body><div>empty</div></body></html>\n', 'utf8');
    let exitCode = 0;
    let capturedOut = '';
    try {
      execFileSync(
        process.execPath,
        [path.join(ROOT_DIR, 'scripts', 'probe-host-compat.mjs'), '--snapshot', brokenPath, '--json'],
        { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }
      );
    } catch (err) {
      exitCode = err.status;
      capturedOut = String(err.stdout || '');
    }
    assert.equal(exitCode, 2, 'BROKEN_CRITICAL snapshot must exit with code 2');
    const brokenJson = JSON.parse(capturedOut);
    assert.equal(brokenJson.overallStatus, 'BROKEN_CRITICAL');
    assert.ok(brokenJson.counts.brokenCritical >= 1);

    const degradedPath = path.join(tmpDir, 'degraded.html');
    fs.writeFileSync(degradedPath, buildFullPrimarySnapshotHtml().replace('data-testid="context-usage-indicator"', ''));
    assert.equal(runSnapshotProbe(degradedPath).overallStatus, 'DEGRADED');
    assert.throws(
      () => execFileSync(process.execPath, ['scripts/probe-host-compat.mjs', '--snapshot', degradedPath, '--json', '--fail-on-fallback'],
        { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }),
      (err) => err.status === 1 && JSON.parse(err.stdout).overallStatus === 'DEGRADED'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 4) package.json 已注册 compat:probe 且 src/compat/host-selectors.cjs 覆盖 v2.33–v2.38 契约版本
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['compat:probe'], 'node scripts/probe-host-compat.mjs');
  const versions = new Set(selectorsMod.HOST_SELECTOR_CONTRACTS.map((c) => String(c.sinceHostVersion || '')));
  assert.ok(versions.has('2.33.0') && versions.has('2.34.0') && versions.has('2.38.0'), `Expected host selector contracts to cover 2.33/2.34/2.38, got ${[...versions].join(', ')}`);
});

test('Issue #500: Antigravity 2.42.0 custom schemes are rejected across all 5 host guards', async () => {
  const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
  const { CHANNEL_OMNI_SIDEBAR_HOST_GUARD, CHANNEL_MAIN_FRAME_HOST_GUARD } = require(path.join(ROOT_DIR, 'src', 'channels', 'host-guard.cjs'));
  const { getRendererRpcCandidates } = await import('../src/daemon/telemetry-scope.mjs');
  const blockedUrls = [
    'agy-mcp-app://server/tool.html',
    'agy-browser-stream://tab/1',
    'agy-favicon://icon/host',
    'AGY-MCP-APP://UPPER/VIEW',
  ];

  // 1) CDP target filter (src/cdp/transport.cjs)
  for (const url of blockedUrls) {
    assert.equal(
      cdp.isEligibleTarget({ type: 'page', title: 'Antigravity', url, webSocketDebuggerUrl: 'ws://127.0.0.1:9222/x' }),
      false,
      `CDP isEligibleTarget must reject ${url}`
    );
  }

  // 2) Ch1 injected host guard (src/compiler/ch1-templates.cjs)
  const injectExpr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
  for (const url of blockedUrls) {
    const sb = {
      location: { href: url },
      document: { title: 'Antigravity', readyState: 'complete', documentElement: { removeAttribute() {}, style: { removeProperty() {} } }, body: { classList: { contains: () => false } }, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} },
      addEventListener() {},
      removeEventListener() {},
      setTimeout: () => 1,
      clearTimeout() {},
    };
    sb.window = sb;
    sb.globalThis = sb;
    const res = vm.runInNewContext(injectExpr, sb);
    assert.equal(res?.status, 'skipped-non-host', `Ch1 must skip ${url}`);
  }

  // 3) Shared channel host guards (src/channels/host-guard.cjs)
  for (const [label, guard] of [['omni-sidebar', CHANNEL_OMNI_SIDEBAR_HOST_GUARD], ['main-frame', CHANNEL_MAIN_FRAME_HOST_GUARD]]) {
    for (const url of blockedUrls) {
      const sb = {
        location: { href: url },
        document: { title: 'Antigravity', readyState: 'complete', body: { classList: { contains: () => false } }, querySelector: () => null },
      };
      sb.window = sb;
      sb.self = sb;
      sb.top = sb;
      const res = vm.runInNewContext(`(() => { ${guard}\n return { ok: true, status: 'ok' }; })()`, sb);
      assert.equal(res?.status, 'skipped-non-host', `${label} guard must skip ${url}`);
    }
  }

  // 4) archive-host-control.mjs target guard parity
  const ahcSrc = fs.readFileSync(path.join(ROOT_DIR, 'sidecars', 'daemon', 'archive-host-control.mjs'), 'utf8');
  assert.ok(ahcSrc.includes('agy-(?:mcp-app|browser-stream|favicon)'), 'archive-host-control must block 2.42.0 custom schemes');

  // 5) telemetry-scope.mjs RPC candidate exclusion
  const fakeTel = { _getSessions: () => new Map(blockedUrls.map((url, idx) => [`k${idx}`, { url, session: { closed: false } }])) };
  assert.equal(getRendererRpcCandidates(fakeTel).length, 0, 'telemetry-scope must exclude 2.42.0 custom schemes');
  assert.equal(
    getRendererRpcCandidates(fakeTel, { preferredEntry: { url: blockedUrls[0], session: { closed: false } }, strictEntry: true }).length,
    0,
    'telemetry-scope strictEntry must exclude 2.42.0 custom schemes'
  );

});

test('Antigravity v2.42.0: native C#/Swift host guards reject custom schemes and titlebar-overlay syncs wcvBrowser.setThemeColor', () => {
  const v242Schemes = ['agy-mcp-app', 'agy-browser-stream', 'agy-favicon'];
  const csharpSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');

  for (const scheme of v242Schemes) {
    assert.equal(
      csharpSrc.split(scheme).length - 1,
      4,
      `installer/common/CdpClient.cs must guard ${scheme}: across all 4 filter/guard locations`
    );
    assert.equal(
      swiftSrc.split(scheme).length - 1,
      4,
      `installer/macos/Common/CdpClient.swift must guard ${scheme}: across all 4 filter/guard locations`
    );
  }

  // Verify titlebar-overlay.js pushes --background to wcvBrowser.setThemeColor (deduped + teardown restore)
  const wcvColors = [];
  const attrs = new Map();
  const props = new Map();
  const html = {
    setAttribute(k, v) { attrs.set(String(k), String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(String(k)); },
    style: {
      setProperty(k, v) { props.set(String(k), String(v)); },
      getPropertyValue(k) { return props.get(String(k)) || ''; },
      removeProperty(k) { props.delete(String(k)); },
    },
  };
  let curBg = '#121318';
  const doc = {
    documentElement: html,
    body: { classList: { contains: () => false } },
    getElementById: (id) => (id === 'ag-prism-css' ? { sheet: {} } : null),
  };
  const sb = {
    document: doc,
    electronNative: {
      customWindowControls: true,
      wcvBrowser: { setThemeColor: (hex) => { wcvColors.push(hex); return Promise.resolve(); } },
    },
    addEventListener() {},
    removeEventListener() {},
    setTimeout() { return 1; },
    clearTimeout() {},
    getComputedStyle: () => ({ getPropertyValue: (k) => (k === '--background' ? curBg : '') }),
    Set, Map, Array, Object, Number, Math, String, Boolean, Promise,
  };
  sb.window = sb;
  sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT_DIR, 'src', 'runtime', 'titlebar-overlay.js'), 'utf8'), sb);
  const helper = sb.__agPrismTitleBarOverlay;

  // 1) Initial sync pushes uppercase --background hex and dedupes repeats
  helper.syncTitleBarOverlay({ doc, win: sb, palette: 'obsidian', isDark: true });
  helper.syncTitleBarOverlay({ doc, win: sb, palette: 'obsidian', isDark: true });
  assert.deepEqual(wcvColors, ['#121318']);

  // 2) Switching theme updates wcvBrowser backing color immediately
  curBg = '#fafbfd';
  helper.syncTitleBarOverlay({ doc, win: sb, palette: 'obsidian', lightPreset: 'crystal', isDark: false });
  assert.deepEqual(wcvColors, ['#121318', '#FAFBFD']);

  // 3) Teardown restores host --background
  curBg = '#131313';
  helper.dispose(doc, sb);
  assert.deepEqual(wcvColors, ['#121318', '#FAFBFD', '#131313']);
});
