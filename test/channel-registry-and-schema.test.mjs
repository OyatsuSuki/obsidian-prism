// Phase 2A 契约测试：CONFIG_SCHEMA 单一真相源、CHANNEL_REGISTRY 微内核、cdp.js Facade 兼容与三端打包完整性
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { PURGE_DATA_FILES as MANIFEST_PURGE_DATA_FILES } from '../src/platform/install-manifest.cjs';
import { collectNativePluginEntries, createInstallManifestPayload } from '../scripts/build-common.mjs';
import {
  AddonRegistry,
  MAX_MANIFEST_BYTES,
  isLabEnabled,
  isTrustedAddonUrl,
  isValidSemver,
  validateSafeRelativePath,
  validateAddonManifest,
  validateAddonsDir,
  resolveSafeAddonsDir,
} from '../sidecars/daemon/addon-registry.mjs';
import { PrismDaemon } from '../sidecars/daemon/main.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));

const LEGACY_CDP_EXPORTS = [
  'STYLE_ID', 'LEGACY_STYLE_ID', 'PLUGIN_VERSION',
  'SETTING_BINDING', 'LEGACY_SETTING_BINDING', 'OMNI_BINDING',
  'INLINE_DIFF_BINDING', 'WALLPAPER_BINDING', 'SUGGESTER_BINDING',
  'PORT_FILE', 'PID_FILE', 'CONFIG_FILE', 'DEFAULT_CONFIG', 'VALIDATORS',
  'validateConfigEntry', 'reconcileConfigAliases',
  'isEligibleTarget', 'redactSensitiveUrl',
  'readPidFromLockFile', 'parseWindowsTasklistCsv', 'inspectProcessSync',
  'matchesExpectedDaemonSignature', 'isExpectedDaemonProcess',
  'CDP_OPT_IN_SWITCH', 'LNK_MAX_FILE_BYTES', 'APP_STORAGE_MAX_BYTES',
  'assertSafeRegularFileSync', 'parseWindowsLnkBuffer', 'updateWindowsLnkArguments',
  'readWindowsLnkFileSync', 'writeWindowsLnkArgumentsSync',
  'getDefaultWindowsShortcutDirs', 'collectWindowsLnkFilesSync',
  'runWindowsShortcutAdapter', 'runWindowsShortcutAdapterAsync',
  'resolveWindowsDetachedNodeRuntime', 'probeLoopbackCdpVersionAsync',
  'probeLoopbackCdpVersionSync', 'buildWindowsHostCandidatesFromTasklist',
  'getAntigravityAppStoragePath', 'suspendAntigravityRunInBackground',
  'restoreAntigravityRunInBackground', 'requestLoopbackCdpBrowserClose',
  'isWindowsAntigravityHostAliveSync', 'runWindowsDetachedRelaunchTask',
  'IS_LINUX', 'LINUX_DESKTOP_SHADOW_MARKER', 'LINUX_GOMEMLIMIT_LINE_RE',
  'hasRemoteDebuggingPortSwitch', 'appendCdpFlagToArguments', 'stripCdpFlagFromArguments',
  'isAntigravityShortcutTarget', 'isAntigravityLinuxTarget', 'isMainAntigravityProcessSignature',
  'tokenizeDesktopExec', 'extractDesktopExecTarget', 'patchDesktopExecLine',
  'stripDesktopExecLine', 'readDesktopShadowMarker', 'isManagedPrismDesktopContent',
  'patchDesktopEntryContent', 'stripDesktopEntryContent', 'getDefaultLinuxDesktopDirs',
  'ensureLinuxDesktopShortcutsCdpFlag', 'restoreLinuxDesktopShortcutsCdpFlag',
  'readLinuxGoMemLimitFromEnvD', 'ensureAntigravityShortcutsCdpFlag',
  'ensureAntigravityShortcutsCdpFlagAsync', 'restoreAntigravityShortcutsCdpFlag',
  'extractPosixCommandExecutable', 'parseAppImageFromProcEnviron', 'parsePosixPsHostCandidates',
  'detectRunningAntigravityHostSync', 'detectRunningAntigravityHost',
  'getRelaunchPromptStatePaths', 'hasRelaunchBeenPromptedForHost', 'recordRelaunchPromptState',
  'promptUserForHostRelaunch', 'executeHostRelaunchSequence',
  'normalizeMacAppBundlePath', 'MAC_DETACHED_RELAUNCH_SH', 'LINUX_DETACHED_RELAUNCH_SH',
  'spawnDetachedHostRelaunchHelper',
  'RUNTIME_PARTS', 'SYNC_ROOT_FILES', 'REMOVE_EXPRESSION',
  'readConfig', 'writeConfig', 'invalidateConfigCache', 'readCss', 'readPort',
  'listPages', 'getBrowserWsUrl', 'CdpSession',
  'minifyCss', 'minifyGlsl', 'minifyJs', 'stripJsFunctionsByName', 'prepareRuntimePart',
  'computeHash', 'buildConfigRefreshExpression', 'buildInjectExpression',
  'BUNDLE_CACHE_SCHEMA_VERSION', 'BUNDLE_CACHE_FILENAME', 'BUNDLE_CACHE_MAX_ENTRIES',
  'computeBundleSourceHash', 'computeBundleConfigHash',
  'getBundleCacheStats', 'resetBundleCacheStats', 'flushPendingBundleCache',
  'buildOmniClientExpression',
  'readWindowsPreferredUiLanguage', 'detectSystemUiLocale',
  'resolveSystemLangNode', '_setWindowsUiLocaleReaderForTest',
  'buildRelaunchDialogCopy',
  'shouldEnableThought', 'buildThoughtExpression', 'THOUGHT_REMOVE_EXPRESSION',
  'buildInlineDiffInjectExpression', 'INLINE_DIFF_REMOVE_EXPRESSION',
  'buildWallpaperExpression', 'WALLPAPER_REMOVE_EXPRESSION',
  'DEFERRED_ROOT_MODULES',
  'buildSettingsChannelExpression', 'SETTINGS_REMOVE_EXPRESSION',
  'shouldEnableMascot', 'buildMascotChannelExpression', 'MASCOT_REMOVE_EXPRESSION',
  'buildSuggesterExpression', 'SUGGESTER_REMOVE_EXPRESSION',
  'shouldEnableHomeStudio', 'buildHomeStudioChannelExpression', 'HOME_STUDIO_REMOVE_EXPRESSION',
];

function listAllSrcCjsFiles(rootDir) {
  const out = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (ent.isFile() && ent.name.endsWith('.cjs')) {
        out.push(path.relative(rootDir, abs).replace(/\\/g, '/'));
      }
    }
  };
  walk(path.join(rootDir, 'src'));
  return out.sort();
}

test('CONFIG_SCHEMA is the single source of truth for DEFAULT_CONFIG, VALIDATORS, and aliases', () => {
  const schema = cdp.CONFIG_SCHEMA;
  assert.ok(schema && typeof schema === 'object' && !Array.isArray(schema));
  const exampleCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));

  // config.example.json keys must match DEFAULT_CONFIG & CONFIG_SCHEMA non-optional keys (46 keys) 1:1
  const requiredSchemaKeys = Object.entries(schema)
    .filter(([, def]) => !def.optional)
    .map(([k]) => k)
    .sort();
  const validatorSchemaKeys = Object.entries(schema)
    .filter(([, def]) => !def.optional && def.inValidators !== false)
    .map(([k]) => k)
    .sort();
  assert.deepEqual(
    Object.keys(cdp.DEFAULT_CONFIG).sort(),
    Object.keys(exampleCfg).sort(),
    'DEFAULT_CONFIG derived from CONFIG_SCHEMA must match config.example.json keys 1:1'
  );
  assert.deepEqual(
    requiredSchemaKeys,
    Object.keys(exampleCfg).sort(),
    'CONFIG_SCHEMA non-optional keys must match config.example.json keys 1:1'
  );
  assert.deepEqual(
    Object.keys(cdp.VALIDATORS).sort(),
    validatorSchemaKeys,
    'VALIDATORS derived from CONFIG_SCHEMA must match all inValidators !== false keys'
  );
  for (const key of requiredSchemaKeys) {
    assert.equal(exampleCfg[key], schema[key].default, `config.example.json.${key} must match CONFIG_SCHEMA.${key}.default`);
  }

  // Every required entry in CONFIG_SCHEMA appears in DEFAULT_CONFIG with matching default
  for (const [key, def] of Object.entries(schema)) {
    if (!def.optional) {
      assert.equal(cdp.DEFAULT_CONFIG[key], def.default, `DEFAULT_CONFIG.${key} must match CONFIG_SCHEMA.${key}.default`);
    } else {
      assert.equal(Object.prototype.hasOwnProperty.call(cdp.DEFAULT_CONFIG, key), false);
    }
    if (def.type === 'enum' && def.inValidators !== false) {
      assert.deepEqual(cdp.VALIDATORS[key], def.values);
    }
  }

  // validateConfigEntry checks enum, number range, boolean, and unknown keys
  assert.equal(cdp.validateConfigEntry('palette', 'warm'), true);
  assert.equal(cdp.validateConfigEntry('palette', 'invalid-palette'), false);
  assert.equal(cdp.validateConfigEntry('pollIntervalMs', 2500), true);
  assert.equal(cdp.validateConfigEntry('pollIntervalMs', 50), false);
  assert.equal(cdp.validateConfigEntry('pollIntervalMs', 99999), false);
  assert.equal(cdp.validateConfigEntry('autoPromptCdpRelaunch', true), true);
  assert.equal(cdp.validateConfigEntry('autoPromptCdpRelaunch', 'yes'), false);
  assert.equal(cdp.validateConfigEntry('unknownConfigKey', 'x'), false);

  // reconcileConfigAliases handles legacy aliases cleanly
  const reconciled = cdp.reconcileConfigAliases({
    palette: 'claude',
    lang: 'yue',
    mascot: 'dual',
    homeMode: 'classic',
    convRipple: true,
    sidebar: 'off',
  });
  assert.equal(reconciled.palette, 'warm');
  assert.equal(reconciled.language, 'zh-CN');
  assert.equal(reconciled.lang, 'zh-CN');
  assert.equal(reconciled.mascot, 'crab');
  assert.equal(reconciled.homeLayout, 'classic');
  assert.equal(reconciled.homeMode, 'classic');
  assert.equal(reconciled.convRipple, 'medium');
  assert.equal(reconciled.sidebarRestyle, false);
  assert.equal(reconciled.sidebar, 'off');

  const strFalse = cdp.reconcileConfigAliases({ homeRipple: 'false', sidebarRestyle: 'FALSE', sidebar: 'FALSE' });
  assert.equal(strFalse.homeRipple, false);
  assert.equal(strFalse.sidebarRestyle, false);
  assert.equal(strFalse.sidebar, 'off');

  const wbSpec = cdp.CHANNEL_REGISTRY.find((c) => c.id === 'workbenchEnhancer');
  assert.ok(wbSpec);
  assert.equal(wbSpec.defaultShouldEnable({ sidebarRestyle: false, sidebarNavFold: false, scrollBottomMotion: 'off', motionLevel: 'minimal' }), false);
  assert.equal(wbSpec.cfgSig({ sidebarRestyle: false, sidebarNavFold: false, scrollBottomMotion: 'off', motionLevel: 'minimal' }), 'off');
});

test('CHANNEL_REGISTRY contract covers all 11 delayed/on-demand channels with valid metadata and gating', () => {
  const expectedIds = [
    'omni',
    'thought',
    'inlineDiff',
    'wallpaper',
    'settings',
    'mascot',
    'suggester',
    'homeStudio',
    'telemetry',
    'effortSlider',
    'workbenchEnhancer',
  ];

  const descriptors = cdp.getChannelDescriptors();
  assert.deepEqual(descriptors.map((d) => d.id), expectedIds);

  // Verify unified Phase 4B SSOT derivations: CHANNEL_CACHE_NAMES, order monotonic, probe expression synthesis
  assert.deepEqual(
    [...cdp.CHANNEL_CACHE_NAMES],
    cdp.CHANNEL_REGISTRY.map((c) => c.cacheKey),
    'CHANNEL_CACHE_NAMES must be strictly derived from CHANNEL_REGISTRY'
  );
  const probeExpr = cdp.buildPageHealthProbeExpression();
  assert.doesNotThrow(() => new vm.Script(probeExpr), 'buildPageHealthProbeExpression() must compile cleanly');

  let prevOrder = 0;
  for (const id of expectedIds) {
    const ch = cdp.findChannel(id);
    assert.ok(ch, `findChannel('${id}') must resolve`);
    assert.equal(ch.id, id);
    assert.equal(ch.cacheKey, id);
    assert.ok(Number.isFinite(ch.channelNumber) && ch.channelNumber >= 2);
    assert.ok(Number.isInteger(ch.order) && ch.order > prevOrder, `Channel ${id} order must be strictly ascending`);
    prevOrder = ch.order;
    assert.ok(['core', 'addon', 'studio', 'runtime'].includes(ch.tier), `Channel ${id} has valid tier`);
    assert.ok(['main-page-persistent', 'on-demand-rpc', 'oopif-swarm'].includes(ch.injectMode), `Channel ${id} has valid injectMode`);
    assert.ok(typeof ch.mountGlobal === 'string' && ch.mountGlobal.startsWith('__ag'), `Channel ${id} has valid mountGlobal`);
    assert.ok(ch.fields && typeof ch.fields === 'object', `Channel ${id} exposes structured fields metadata`);
    assert.ok(Number.isInteger(ch.budgetBytes) && ch.budgetBytes > 0);
    if (ch.probeKey) {
      assert.ok(probeExpr.includes(`${ch.probeKey}:`), `Probe expression must include ${ch.probeKey}`);
    }
    if (ch.probeHashKey) {
      assert.ok(probeExpr.includes(`${ch.probeHashKey}:`), `Probe expression must include ${ch.probeHashKey}`);
    }
    for (const key of ch.configKeys) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(cdp.CONFIG_SCHEMA, key),
        `Channel ${id} configKey '${key}' must exist in CONFIG_SCHEMA`
      );
    }
    for (const rel of ch.files) {
      assert.equal(
        fs.existsSync(path.join(ROOT, rel)),
        true,
        `Channel ${id} declared file missing on disk: ${rel}`
      );
    }
    assert.doesNotThrow(
      () => new vm.Script(ch.teardown),
      `Channel ${id} teardown expression must be syntactically valid JS`
    );
  }
  assert.equal(cdp.findChannel('non-existent'), null);

  // Gated channels must disable cleanly and build to empty string
  const gatedOffCfg = {
    ...cdp.DEFAULT_CONFIG,
    omniModule: 'off',
    thoughtTranslate: 'off',
    mascot: 'off',
    homeLayout: 'native',
    telemetryModule: 'off',
    effortSliderModule: 'off',
    scrollBottomMotion: 'instant',
    sidebarRestyle: false,
    motionLevel: 'off',
  };
  assert.equal(cdp.findChannel('omni').shouldEnable(gatedOffCfg), false);
  assert.equal(cdp.findChannel('thought').shouldEnable(gatedOffCfg), false);
  assert.equal(cdp.findChannel('thought').build(gatedOffCfg), '');
  assert.equal(cdp.findChannel('mascot').shouldEnable(gatedOffCfg), false);
  assert.equal(cdp.findChannel('mascot').build(gatedOffCfg), '');
  assert.equal(cdp.findChannel('homeStudio').shouldEnable(gatedOffCfg), false);
  assert.equal(cdp.findChannel('homeStudio').build(gatedOffCfg), '');
  assert.equal(cdp.findChannel('telemetry').shouldEnable(gatedOffCfg), false);
  assert.equal(cdp.findChannel('telemetry').build(gatedOffCfg), '');
  assert.equal(cdp.findChannel('effortSlider').shouldEnable(gatedOffCfg), false);
  assert.equal(cdp.findChannel('effortSlider').build(gatedOffCfg), '');
  assert.equal(cdp.findChannel('workbenchEnhancer').shouldEnable(gatedOffCfg), false);
  assert.equal(cdp.findChannel('workbenchEnhancer').build(gatedOffCfg), '');

  const offReport = cdp.getChannelBudgetReport(gatedOffCfg, { noDiskCache: true });
  assert.equal(offReport.ok, true);
  for (const id of ['omni', 'thought', 'mascot', 'homeStudio', 'telemetry', 'effortSlider', 'workbenchEnhancer']) {
    const row = offReport.channels.find((c) => c.id === id);
    assert.equal(row.enabled, false);
    assert.equal(row.bytes, 0);
  }
});

test('PURGE_DATA_FILES aligns 100% with src/platform/install-manifest.cjs and cdp.js Facade preserves all 134 active exports', () => {
  assert.deepEqual([...cdp.PURGE_DATA_FILES], [...MANIFEST_PURGE_DATA_FILES]);

  const missing = LEGACY_CDP_EXPORTS.filter((k) => !Object.prototype.hasOwnProperty.call(cdp, k));
  const undefs = LEGACY_CDP_EXPORTS.filter((k) => cdp[k] === undefined);
  assert.deepEqual(missing, [], `Missing legacy cdp.js exports: ${missing.join(', ')}`);
  assert.deepEqual(undefs, [], `Undefined legacy cdp.js exports: ${undefs.join(', ')}`);
  assert.equal(LEGACY_CDP_EXPORTS.length, 134);

  // Re-requiring cdp.js yields an isolated stateful instance
  const cdpPath = require.resolve(path.join(ROOT, 'cdp.js'));
  delete require.cache[cdpPath];
  const freshCdp = require(cdpPath);
  assert.notEqual(freshCdp, cdp);
  assert.equal(freshCdp.PLUGIN_VERSION, cdp.PLUGIN_VERSION);
  assert.equal(freshCdp.CHANNEL_REGISTRY.length, cdp.CHANNEL_REGISTRY.length);
});

test('Packaging collectNativePluginEntries & install-manifest.json include 100% of src/**/*.cjs modules', () => {
  const srcCjsFiles = listAllSrcCjsFiles(ROOT);
  assert.ok(srcCjsFiles.length >= 30, `Expected >= 30 src/**/*.cjs modules, got ${srcCjsFiles.length}`);

  const nativeEntries = collectNativePluginEntries();
  const entryNames = new Set(nativeEntries.map((e) => e.name));
  assert.ok(entryNames.has('native-plugin/cdp.js'), 'native-plugin/cdp.js must be packaged');
  for (const rel of srcCjsFiles) {
    assert.ok(
      entryNames.has(`native-plugin/${rel}`),
      `Packaged native-plugin missing src module: native-plugin/${rel}`
    );
  }

  const { manifest } = createInstallManifestPayload({ pluginEntries: nativeEntries });
  const manifestPaths = new Set(manifest.files.map((e) => e.path));
  assert.ok(manifestPaths.has('cdp.js'));
  for (const rel of srcCjsFiles) {
    assert.ok(manifestPaths.has(rel), `install-manifest.json missing src module: ${rel}`);
  }
});

test('Bundle source hash and channel cache automatically invalidate on 1-byte edits in src/compiler/ or src/channels/', () => {
  const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-src-hash-')));
  const isoCdpPath = path.join(tmpDir, 'cdp.js');
  const cachePath = path.join(tmpDir, '.bundle-cache.json');

  try {
    fs.copyFileSync(path.join(ROOT, 'cdp.js'), isoCdpPath);
    fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(tmpDir, 'package.json'));
    fs.copyFileSync(path.join(ROOT, 'config.example.json'), path.join(tmpDir, 'config.example.json'));
    fs.copyFileSync(path.join(ROOT, 'src/frontend/style.css'), path.join(tmpDir, 'style.css'));
    fs.cpSync(path.join(ROOT, 'src'), path.join(tmpDir, 'src'), { recursive: true });
    for (const part of cdp.RUNTIME_PARTS) {
      const dst = path.join(tmpDir, part);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(ROOT, part), dst);
    }
    const omniRel = path.join('vendor', 'omni-viewer', 'omni-client.js');
    fs.mkdirSync(path.dirname(path.join(tmpDir, omniRel)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, omniRel), path.join(tmpDir, omniRel));

    const loadIso = () => {
      for (const k of Object.keys(require.cache)) {
        if (k.startsWith(tmpDir)) delete require.cache[k];
      }
      return require(isoCdpPath);
    };

    const iso1 = loadIso();
    const h1 = iso1.computeBundleSourceHash();
    iso1.buildOmniClientExpression(null, null, { cachePath });
    const cacheBefore = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const omniHashBefore = cacheBefore.channels.omni.sourceHash;

    // 1-byte comment edit in src/compiler/ch1-bundle.cjs invalidates Ch1 source hash
    const compilerFile = path.join(tmpDir, 'src', 'compiler', 'ch1-bundle.cjs');
    fs.appendFileSync(compilerFile, '\n// 1-byte-bust\n', 'utf8');
    const iso2 = loadIso();
    const h2 = iso2.computeBundleSourceHash();
    assert.notEqual(h2, h1, 'Editing src/compiler/ch1-bundle.cjs must invalidate computeBundleSourceHash()');

    // 1-byte comment edit in src/channels/builders-core.cjs invalidates channel disk cache sourceHash
    const channelFile = path.join(tmpDir, 'src', 'channels', 'builders-core.cjs');
    fs.appendFileSync(channelFile, '\n// 1-byte-channel-bust\n', 'utf8');
    const iso3 = loadIso();
    iso3.buildOmniClientExpression(null, null, { cachePath });
    const stats3 = iso3.getBundleCacheStats();
    assert.equal(stats3.channelDiskHits, 0, 'Channel cache must miss after src/channels edit');
    assert.equal(stats3.channelCompileRuns, 1, 'Channel must recompile after src/channels edit');
    const cacheAfter = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    assert.notEqual(cacheAfter.channels.omni.sourceHash, omniHashBefore);
  } finally {
    for (const k of Object.keys(require.cache)) {
      if (k.startsWith(tmpDir)) delete require.cache[k];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 4D: settings-panel schema aligns with schema.cjs, cdp.js prunes 8 zombie exports, install-plugin decouples patch-asar, and teardown cleans all 16 audited globals safely', () => {
  const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
  const processProbe = require(path.join(ROOT, 'src', 'platform', 'process-probe.cjs'));

  // 1) settings-panel.js language & mascot enums/defaults aligned with src/config/schema.cjs
  assert.deepEqual([...settingsPanel.PRISM_SETTINGS_SCHEMA.language.allowed], [...cdp.CONFIG_SCHEMA.language.values]);
  assert.equal(settingsPanel.PRISM_SETTINGS_SCHEMA.language.default, cdp.CONFIG_SCHEMA.language.default);
  assert.equal(settingsPanel.getDefaultSettingsPatch().language, 'auto');
  assert.ok(settingsPanel.PRISM_SETTINGS_SCHEMA.mascot.allowed.includes('minis'), 'mascot enum must include minis');
  assert.equal(settingsPanel.PRISM_SETTINGS_SCHEMA.mascot.default, cdp.CONFIG_SCHEMA.mascot.default);

  // 2) PRISM_STORAGE_KEYS + dynamic prefix sweep
  for (const k of [
    'ag-prism:homeSessionScope.v1',
    'ag_prism_pp_muted',
    'ag.prism.effortMemory.v1',
    'ag.codexEffortSlider.settings.v1',
  ]) {
    assert.ok(settingsPanel.PRISM_STORAGE_KEYS.includes(k), `PRISM_STORAGE_KEYS missing ${k}`);
  }
  const map = new Map([
    ['ag-prism:homeSessionScope.v1', 'local'],
    ['ag_prism_pp_muted', '1'],
    ['ag.prism.effortMemory.v1', '{}'],
    ['ag.codexEffortSlider.settings.v1', '{}'],
    ['ag-prism:trajRollup.v1:ws1', '{}'],
    ['ag-prism:trajRollup.v1:ws2', '{}'],
    ['ag-pulse-enabled', '1'],
  ]);
  const mockStore = {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => map.delete(k),
  };
  settingsPanel.clearPrismLocalStorage(mockStore);
  assert.equal(map.has('ag-prism:homeSessionScope.v1'), false);
  assert.equal(map.has('ag_prism_pp_muted'), false);
  assert.equal(map.has('ag.prism.effortMemory.v1'), false);
  assert.equal(map.has('ag.codexEffortSlider.settings.v1'), false);
  assert.equal(map.has('ag-prism:trajRollup.v1:ws1'), false);
  assert.equal(map.has('ag-prism:trajRollup.v1:ws2'), false);
  assert.equal(map.has('ag-pulse-enabled'), true, 'External Pulse key must remain untouched');

  // 3) cdp.js removes 8 zero-caller zombie exports while preserving CHANNEL_REGISTRY teardowns
  for (const zombie of [
    'setChannelMemCache',
    'TELEMETRY_REMOVE_EXPRESSION',
    'EFFORT_SLIDER_REMOVE_EXPRESSION',
    'WORKBENCH_ENHANCER_REMOVE_EXPRESSION',
    'CONTEXT_MENU_REMOVE_EXPRESSION',
    'getChannelTeardownExpression',
    'getChannelsByTier',
    'getChannelsByInjectMode',
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(cdp, zombie), false, `cdp.js must no longer export zombie symbol ${zombie}`);
  }
  for (const chId of ['telemetry', 'effortSlider', 'workbenchEnhancer']) {
    assert.ok(cdp.findChannel(chId)?.teardown?.length > 0, `CHANNEL_REGISTRY.${chId}.teardown must remain intact`);
  }

  // 4) tools/install-plugin.cjs decouples from tools/patch-asar.cjs via src/platform/process-probe.cjs
  assert.equal(typeof processProbe.spawnBreakawayNodeProcess, 'function');
  assert.equal(typeof processProbe.isPidAlive, 'function');
  assert.equal(processProbe.isPidAlive(process.pid), true);
  assert.equal(processProbe.isPidAlive(-1), false);
  const installPluginSrc = fs.readFileSync(path.join(ROOT, 'tools', 'install-plugin.cjs'), 'utf8');
  assert.equal(installPluginSrc.includes('patch-asar.cjs'), false, 'tools/install-plugin.cjs must not require patch-asar.cjs');
  assert.ok(installPluginSrc.includes('src/platform/process-probe.cjs'));

  // 5) REMOVE_EXPRESSION cleans all 16 audited globals + data-ag-prism-lang, preserves host data-theme, and drops 5 zombie deletes
  for (const zombieDel of ['__agCsCrabAssets', '__agCsEffortCore', '__agCsMascotCore', '__agCsPerfAssets', '__opChromaGatesSession']) {
    assert.equal(cdp.REMOVE_EXPRESSION.includes(zombieDel), false, `REMOVE_EXPRESSION must drop obsolete zombie delete ${zombieDel}`);
  }
  const rootAttrs = new Map([
    ['data-ag-prism-lang', 'zh-CN'],
    ['data-theme', 'dark'],
  ]);
  const remDoc = {
    documentElement: {
      getAttribute: (k) => rootAttrs.get(k) ?? null,
      removeAttribute: (k) => rootAttrs.delete(k),
      style: { removeProperty() {} },
    },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  let bridgeDisposed = false;
  const auditedGlobals = [
    '__agPrismSidebarHostOps',
    '__agPrismSidebarLastSendError',
    '__agPrismSidebarLastStartStage',
    '__agPrismSidebarLastStartFallback',
    '__agPrismSidebarLastSendFallback',
    '__agPulseExternalBridge',
    '__agPulseRuntimeBridge',
    '__agPulseRuntimeOwner',
    '__agPrismMetricsBridge',
    '__agPrismSvgUtil',
    '__agPrismRipple',
    '__agRippleForce2D',
    '__agPeriodicMockHost',
    '__agPrismOmniBootCfg',
    '__agPrismOmniDisableAutoBoot',
    '__agPrismResolveInlineDiff',
  ];
  const remWin = { document: remDoc };
  for (const k of auditedGlobals) {
    remWin[k] = k === '__agPulseRuntimeBridge' ? { dispose() { bridgeDisposed = true; } } : 'active';
  }
  remWin.window = remWin;
  remWin.globalThis = remWin;
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, remWin);
  assert.equal(bridgeDisposed, true, 'REMOVE_EXPRESSION must dispose __agPulseRuntimeBridge when no external Pulse owns it');
  for (const k of auditedGlobals) {
    assert.equal(remWin[k], undefined, `REMOVE_EXPRESSION must clean ${k}`);
  }
  assert.equal(rootAttrs.has('data-ag-prism-lang'), false, 'REMOVE_EXPRESSION must remove data-ag-prism-lang');
  assert.equal(rootAttrs.get('data-theme'), 'dark', 'REMOVE_EXPRESSION must NEVER delete host documentElement[data-theme]');
});

test('Native CdpClient.cs & CdpClient.swift align 100% bidirectionally with all 53 keys in src/config/schema.cjs', () => {
  const schema = cdp.CONFIG_SCHEMA;
  const allSchemaKeys = Object.keys(schema).sort();
  assert.equal(allSchemaKeys.length, 53, 'CONFIG_SCHEMA expected 53 keys');

  const canonicalLangs = [...schema.language.values];
  const autoOnOff = ['auto', 'on', 'off'];
  const onOff = ['on', 'off'];
  const expandSpec = (spec) => (spec === 'L' ? canonicalLangs : spec === 'A' ? autoOnOff : spec === 'O' ? onOff : spec.split(','));

  const parseStringArray = (src, re, label) => {
    const m = src.match(re);
    assert.ok(m, `Missing ${label}`);
    return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  };

  const verifyNativeSchema = (label, src, patterns) => {
    // 1) All 53 schema keys must be explicitly present in native source
    for (const k of allSchemaKeys) {
      assert.ok(src.includes(`"${k}"`), `${label} missing explicit schema key "${k}"`);
    }

    // 2) Extract declarative enum/bool/string/integer definitions and derive defaults + validators
    const enumBlock = src.match(patterns.enumBlock);
    assert.ok(enumBlock, `${label} missing declarative enum schema table`);
    const enumRows = [...enumBlock[1].matchAll(patterns.enumRow)];
    assert.ok(enumRows.length >= 36, `${label} expected >= 36 enum schema entries, got ${enumRows.length}`);

    const defaults = {};
    const validators = {};
    for (const row of enumRows) {
      const [, k, defVal, spec] = row;
      assert.equal(Object.prototype.hasOwnProperty.call(defaults, k), false, `${label} duplicate enum key ${k}`);
      defaults[k] = defVal;
      validators[k] = expandSpec(spec);
    }
    for (const k of parseStringArray(src, patterns.boolTrue, `${label} boolTrue`)) {
      defaults[k] = true;
      validators[k] = 'boolean';
    }
    for (const k of parseStringArray(src, patterns.boolFalse, `${label} boolFalse`)) {
      defaults[k] = false;
      validators[k] = 'boolean';
    }
    for (const k of parseStringArray(src, patterns.strKeys, `${label} strKeys`)) {
      defaults[k] = '';
      validators[k] = 'string';
    }
    assert.match(src, patterns.pollDefault, `${label} must set default pollIntervalMs = 2500`);
    defaults.pollIntervalMs = 2500;

    // Bidirectional 1:1 parity for all 52 non-optional keys & defaults and all 51 validators
    assert.deepEqual(Object.keys(defaults).sort(), Object.keys(cdp.DEFAULT_CONFIG).sort(), `${label} default keys must match DEFAULT_CONFIG 1:1`);
    assert.deepEqual(defaults, cdp.DEFAULT_CONFIG, `${label} default values must match DEFAULT_CONFIG 100%`);
    assert.deepEqual(Object.keys(validators).sort(), Object.keys(cdp.VALIDATORS).sort(), `${label} validator keys must match VALIDATORS 1:1`);
    assert.deepEqual(validators, cdp.VALIDATORS, `${label} validator rules must match VALIDATORS 100%`);

    // Controlled non-validator keys (pollIntervalMs 500..60000 + 2 optional strictBoolean keys)
    for (const token of patterns.controlledTokens) {
      assert.ok(src.includes(token), `${label} missing controlled schema contract token: ${token}`);
    }

    // Coercion / legacyMap / mascot / yue migration rules parity
    const strictOn = parseStringArray(src, patterns.strictOn, `${label} strictOn`).sort();
    const notOff = parseStringArray(src, patterns.notOff, `${label} notOff`).sort();
    const boolToOnOff = parseStringArray(src, patterns.boolToOnOff, `${label} boolToOnOff`).sort();
    const expectedStrictOn = Object.entries(schema).filter(([, s]) => s.stringBoolMode === 'strictOn').map(([k]) => k).sort();
    const expectedNotOff = Object.entries(schema).filter(([, s]) => s.stringBoolMode === 'notOff').map(([k]) => k).sort();
    const expectedBoolToOnOff = Object.entries(schema).filter(([, s]) => s.coerceBoolToOnOff).map(([k]) => k).sort();
    assert.deepEqual(strictOn, expectedStrictOn, `${label} strictOn boolean keys must match schema.cjs 100%`);
    assert.deepEqual(notOff, expectedNotOff, `${label} notOff boolean keys must match schema.cjs 100%`);
    assert.deepEqual(boolToOnOff, expectedBoolToOnOff, `${label} coerceBoolToOnOff keys must match schema.cjs 100%`);
  };

  const cdpCs = fs.readFileSync(path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  verifyNativeSchema('CdpClient.cs', cdpCs, {
    enumBlock: /EnumSchemaSpecs\s*=\s*new\s+string\[,\]\s*\{([\s\S]*?)\n\s*\};/,
    enumRow: /\{\s*"([^"]+)",\s*"([^"]*)",\s*"([^"]+)"\s*\}/g,
    boolTrue: /BoolSchemaDefaultTrueKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    boolFalse: /BoolSchemaDefaultFalseKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    strKeys: /StringSchemaKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    pollDefault: /d\["pollIntervalMs"\]\s*=\s*2500L;/,
    strictOn: /StrictOnBoolKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    notOff: /NotOffBoolKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    boolToOnOff: /BoolToOnOffKeys\s*=\s*new\s+string\[\]\s*\{([^}]+)\}/,
    controlledTokens: [
      'iv >= 500L && iv <= 60000L',
      'key == "autoPromptCdpRelaunch" || key == "autoRelaunchOnBareLaunch"',
      'NormalizeMascotConfigValue',
      'SanitizeCustomFont',
      '"cantonese"',
      '"eco"',
    ],
  });

  const cdpSwift = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');
  verifyNativeSchema('CdpClient.swift', cdpSwift, {
    enumBlock: /enumSchemaSpecs:\s*\[\(String,\s*String,\s*String\)\]\s*=\s*\[([\s\S]*?)\n\s*\]/,
    enumRow: /\(\s*"([^"]+)",\s*"([^"]*)",\s*"([^"]+)"\s*\)/g,
    boolTrue: /boolSchemaDefaultTrueKeys\s*=\s*\[([^\]]+)\]/,
    boolFalse: /boolSchemaDefaultFalseKeys\s*=\s*\[([^\]]+)\]/,
    strKeys: /stringSchemaKeys\s*=\s*\[([^\]]+)\]/,
    pollDefault: /d\["pollIntervalMs"\]\s*=\s*\.int\(2500\)/,
    strictOn: /strictOnBoolKeys\s*=\s*\[([^\]]+)\]/,
    notOff: /notOffBoolKeys\s*=\s*\[([^\]]+)\]/,
    boolToOnOff: /for k in \[([^\]]+)\] \{\s*\n\s*if let v = out\[k\], case \.bool/,
    controlledTokens: [
      'iv >= 500 && iv <= 60000',
      'key == "autoPromptCdpRelaunch" || key == "autoRelaunchOnBareLaunch"',
      'normalizeMascotConfigValue',
      'sanitizeCustomFont',
      '"cantonese"',
      '"eco"',
    ],
  });

  // Strict boolean enforcement in ReadConfig / readConfig (reject string values for optional strictBoolean keys)
  assert.match(
    cdpCs,
    /if\s*\(\s*kv\.Key\s*==\s*"autoPromptCdpRelaunch"\s*\|\|\s*kv\.Key\s*==\s*"autoRelaunchOnBareLaunch"\s*\)\s*\{\s*if\s*\(\s*kv\.Value\s+is\s+bool\s*\)\s*cfg\[kv\.Key\]\s*=\s*kv\.Value;/,
    'CdpClient.cs ReadConfig must enforce strict boolean (reject string) for autoPromptCdpRelaunch/autoRelaunchOnBareLaunch'
  );
  assert.match(
    cdpSwift,
    /if\s+k\s*==\s*"autoPromptCdpRelaunch"\s*\|\|\s*k\s*==\s*"autoRelaunchOnBareLaunch"\s*\{\s*if\s+v\.boolValue\s*!=\s*nil\s*\{\s*cfg\[k\]\s*=\s*v\s*\}/,
    'CdpClient.swift readConfig must enforce strict boolean (reject string) for autoPromptCdpRelaunch/autoRelaunchOnBareLaunch'
  );

  // CdpClient.swift updateConfigBatch must reuse atomicWriteJsonObject (symlink + O_NOFOLLOW + 0o600 protection)
  const swiftBatchMatch = cdpSwift.match(/static\s+func\s+updateConfigBatch\([\s\S]*?\n    \}/);
  assert.ok(swiftBatchMatch, 'CdpClient.swift must define updateConfigBatch');
  assert.ok(
    swiftBatchMatch[0].includes('try atomicWriteJsonObject(next, toFile: cfgPath)'),
    'CdpClient.swift updateConfigBatch must delegate writes to atomicWriteJsonObject'
  );
  assert.equal(
    swiftBatchMatch[0].includes('.tmp'),
    false,
    'CdpClient.swift updateConfigBatch must not construct predictable .tmp paths'
  );
});

test('settings-panel PRISM_SETTINGS_SCHEMA stays 100% in sync with all 44 user-facing keys in CONFIG_SCHEMA', () => {
  const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
  const cfgSchema = cdp.CONFIG_SCHEMA;
  const panelSchema = settingsPanel.PRISM_SETTINGS_SCHEMA;

  const INTERNAL_ALIASES = new Set(['lang', 'homeMode', 'ripple', 'composer', 'promptStyle', 'sidebar']);
  const DAEMON_ONLY_KEYS = new Set(['pollIntervalMs', 'autoPromptCdpRelaunch', 'autoRelaunchOnBareLaunch']);

  // Verify exclusion sets match schema.cjs metadata exactly
  const actualAliases = Object.entries(cfgSchema).filter(([, s]) => Boolean(s.aliasOf)).map(([k]) => k).sort();
  const actualDaemonOnly = Object.entries(cfgSchema).filter(([, s]) => s.inValidators === false).map(([k]) => k).sort();
  assert.deepEqual(actualAliases, [...INTERNAL_ALIASES].sort(), 'Internal alias exclusion list must match schema.cjs aliasOf keys');
  assert.deepEqual(actualDaemonOnly, [...DAEMON_ONLY_KEYS].sort(), 'Daemon-only exclusion list must match schema.cjs inValidators:false keys');

  for (const excluded of [...INTERNAL_ALIASES, ...DAEMON_ONLY_KEYS]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(panelSchema, excluded),
      false,
      `PRISM_SETTINGS_SCHEMA must exclude internal/daemon-only key '${excluded}'`
    );
  }

  const expectedUserFacingKeys = Object.keys(cfgSchema)
    .filter((k) => !INTERNAL_ALIASES.has(k) && !DAEMON_ONLY_KEYS.has(k))
    .sort();
  assert.deepEqual(
    Object.keys(panelSchema).sort(),
    expectedUserFacingKeys,
    'PRISM_SETTINGS_SCHEMA keys must match all user-facing keys in CONFIG_SCHEMA 1:1'
  );

  for (const key of expectedUserFacingKeys) {
    const cfgSpec = cfgSchema[key];
    const panelSpec = panelSchema[key];
    assert.ok(panelSpec, `PRISM_SETTINGS_SCHEMA missing '${key}'`);
    assert.equal(panelSpec.default, cfgSpec.default, `PRISM_SETTINGS_SCHEMA.${key}.default must match CONFIG_SCHEMA.${key}.default`);

    if (cfgSpec.type === 'string') {
      assert.equal(panelSpec.type, 'string', `PRISM_SETTINGS_SCHEMA.${key}.type must be 'string'`);
      assert.equal(panelSpec.maxLength || 160, cfgSpec.maxLength || 160, `PRISM_SETTINGS_SCHEMA.${key}.maxLength must match CONFIG_SCHEMA`);
      assert.equal(cdp.validateConfigEntry(key, panelSpec.default), true);
    } else if (cfgSpec.type === 'boolean') {
      assert.deepEqual([...panelSpec.allowed].sort(), [false, true], `PRISM_SETTINGS_SCHEMA.${key}.allowed must be boolean [true, false]`);
      for (const val of panelSpec.allowed) {
        assert.equal(cdp.validateConfigEntry(key, val), true, `CONFIG_SCHEMA must accept ${key}=${JSON.stringify(val)}`);
      }
    } else if (cfgSpec.type === 'enum') {
      assert.ok(Array.isArray(panelSpec.allowed) && panelSpec.allowed.length > 0, `PRISM_SETTINGS_SCHEMA.${key}.allowed must be non-empty array`);
      const legacyMap = cfgSpec.legacyMap ? { ...cfgSpec.legacyMap } : {};
      if (key === 'mascot') legacyMap.dual = 'crab';

      const expectedCanonical = cfgSpec.values.filter((v) => !Object.prototype.hasOwnProperty.call(legacyMap, v)).sort();
      assert.deepEqual(
        [...panelSpec.allowed].sort(),
        expectedCanonical,
        `PRISM_SETTINGS_SCHEMA.${key}.allowed must match canonical CONFIG_SCHEMA.${key}.values`
      );
      for (const [legacyVal, targetVal] of Object.entries(legacyMap)) {
        assert.equal(
          panelSpec.aliases?.[legacyVal],
          targetVal,
          `PRISM_SETTINGS_SCHEMA.${key}.aliases['${legacyVal}'] must map to '${targetVal}'`
        );
      }
      for (const val of panelSpec.allowed) {
        assert.equal(cdp.validateConfigEntry(key, val), true, `CONFIG_SCHEMA must accept ${key}=${JSON.stringify(val)}`);
      }
    } else {
      assert.fail(`Unexpected CONFIG_SCHEMA.${key}.type: ${cfgSpec.type}`);
    }
  }
});

// ── AddonRegistry Security & Lifecycle ──────────────────────────────────────

function mkAddonTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function sha256Hex(content) {
  return crypto.createHash('sha256').update(Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8')).digest('hex');
}

function makeMockAddonResponse({ status = 200, headers = {}, body = '' } = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  const hdrMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => hdrMap.get(String(name).toLowerCase()) ?? null },
    body: {
      getReader() {
        let sent = false;
        return {
          async read() {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: new Uint8Array(buf) };
          },
          async cancel() {},
          releaseLock() {},
        };
      },
      async cancel() {},
    },
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
    async text() { return buf.toString('utf8'); },
  };
}

test('AddonRegistry URL allowlist, relative path & manifest schema validation block SSRF, traversal, and malformed manifests', () => {
  const allowedUrls = [
    'https://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/manifest.json',
    'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/demo/manifest.json',
    'https://api.github.com/repos/RMvdesi/obsidian-prism/releases/latest',
    'https://objects.githubusercontent.com/github-production-release-asset-123/asset.js?sig=abc',
    'https://release-assets.githubusercontent.com/asset/foo.js',
    'https://github-releases.githubusercontent.com/1234/demo.js',
  ];
  for (const url of allowedUrls) {
    assert.equal(isTrustedAddonUrl(url), true, `Expected trusted URL to pass: ${url}`);
  }

  const blockedUrls = [
    '',
    'http://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/manifest.json',
    'file:///etc/passwd',
    'data:application/json,{}',
    'https://github.com:443/RMvdesi/obsidian-prism/releases/download/v1.0.8/manifest.json',
    'https://github.com:8443/RMvdesi/obsidian-prism/releases/download/v1.0.8/manifest.json',
    'https://objects.githubusercontent.com:443/asset.js',
    'https://user@github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/manifest.json',
    'https://user:pass@raw.githubusercontent.com/RMvdesi/obsidian-prism/main/a.json',
    'https://evil.example.com/RMvdesi/obsidian-prism/manifest.json',
    'https://github.com.evil.com/RMvdesi/obsidian-prism/manifest.json',
    'https://127.0.0.1/RMvdesi/obsidian-prism/manifest.json',
    'https://169.254.169.254/latest/meta-data/',
    'https://github.com/other-org/obsidian-prism/releases/download/v1/manifest.json',
    'https://github.com/RMvdesi/obsidian-prism-evil/releases/download/v1/manifest.json',
    'https://raw.githubusercontent.com/attacker/obsidian-prism/main/manifest.json',
    'https://api.github.com/repos/attacker/obsidian-prism/releases/latest',
    'https://github.com/RMvdesi/obsidian-prism/',
    'https://github.com/RMvdesi/obsidian-prism/../attacker/repo/manifest.json',
    'https://github.com/RMvdesi/obsidian-prism/%2e%2e/attacker/manifest.json',
    'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/a%5cb.js',
    'https://objects.githubusercontent.com/a%00b.js',
  ];
  for (const url of blockedUrls) {
    assert.equal(isTrustedAddonUrl(url), false, `Expected untrusted URL to be rejected: ${url}`);
  }

  assert.equal(validateSafeRelativePath('index.js').ok, true);
  assert.equal(validateSafeRelativePath('lib/sub/worker.mjs').ok, true);
  for (const p of [
    '', '../escape.js', 'a/../b.js', './index.js', '/etc/passwd', '\\windows\\system32\\cmd.exe',
    'a\\b.js', 'C:/temp/a.js', 'C:rel.js', 'file.js:ads', 'bad\0name.js', 'trailing-slash/',
    'trailing-dot.', 'trailing-space ', 'CON.js', 'sub/NUL', 'conversations_archive/hack.js',
    'prism-knowledge-space/hack.js', 'antigravity-spark/hack.js', '.git/config', 'manifest.json',
  ]) {
    assert.equal(validateSafeRelativePath(p).ok, false, `Expected bad relative path rejected: ${JSON.stringify(p)}`);
  }

  assert.equal(isValidSemver('1.0.8'), true);
  assert.equal(isValidSemver('1.0.8-beta.2'), true);
  assert.equal(isValidSemver('1.0.8-'), false);
  assert.equal(isValidSemver('not-a-version'), false);

  const goodSha = sha256Hex('console.log(1);');
  const manifestUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/sample/manifest.json';
  const okManifest = validateAddonManifest(
    { id: 'sample-addon', version: '1.2.3', entry: 'index.js', files: [{ path: 'index.js', sha256: goodSha }] },
    { manifestUrl }
  );
  assert.equal(okManifest.ok, true);
  assert.equal(okManifest.manifest.files[0].url, 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/sample/index.js');

  for (const badManifest of [
    { id: 'Bad_ID', version: '1.0.0', files: [{ path: 'a.js', sha256: goodSha }] },
    { id: 'a', version: '1.0.0', files: [{ path: 'a.js', sha256: goodSha }] },
    { id: 'valid-id', version: '1.0.0', files: [{ path: 'a.js', sha256: 'short' }] },
    { id: 'valid-id', version: '1.0.0', entry: 'missing.js', files: [{ path: 'a.js', sha256: goodSha }] },
    { id: 'valid-id', version: '1.0.0', files: [{ path: 'a.js', sha256: goodSha, url: 'https://evil.example.com/a.js' }] },
  ]) {
    assert.equal(validateAddonManifest(badManifest, { manifestUrl }).ok, false);
  }
});

test('AddonRegistry bundled status (0 network), install/upgrade SHA-256/redirect/size/rollback, and remove lifecycle', async () => {
  const tmpDir = mkAddonTempDir('prism-addon-lifecycle-');
  let bundledFetchCalls = 0;
  try {
    const bundledDir = path.join(tmpDir, 'bundled-addons');
    const defaultRegistry = new AddonRegistry({
      rootDir: ROOT,
      addonsDir: bundledDir,
      fetchFn: async () => { bundledFetchCalls += 1; throw new Error('unexpected_network_call'); },
    });
    assert.deepEqual(defaultRegistry.listAddons().addons, []);
    assert.equal(bundledFetchCalls, 0);

    const bundledCfg = [{ id: 'bundled-telemetry', name: 'Bundled Telemetry', entry: 'vendor/pulse-dashboard/telemetry-bar.js' }];
    const bundledReg = new AddonRegistry({
      rootDir: ROOT,
      addonsDir: bundledDir,
      bundledAddons: bundledCfg,
      fetchFn: async () => { bundledFetchCalls += 1; throw new Error('unexpected_network_call'); },
    });
    const bundled = bundledReg.listAddons().addons.find((a) => a.id === 'bundled-telemetry');
    assert.ok(bundled && bundled.kind === 'bundled' && bundled.installed && bundled.available && !bundled.removable);
    assert.equal(bundledReg.getAddonStatus('bundled-telemetry').addon.installed, true);
    assert.equal(bundledReg.getAddonStatus('uninstalled-demo').addon.installed, false);
    assert.equal(bundledFetchCalls, 0);
    assert.equal(bundledReg.remove('bundled-telemetry').error, 'cannot_remove_bundled_addon');
    assert.equal(fs.existsSync(bundledDir), false, 'Must not create addonsDir before install');

    const addonsDir = path.join(tmpDir, 'addons');
    const file1Body = 'export const hello = () => "v1";\n';
    const file2Body = 'export const helper = 42;\n';
    const manifestUrl = 'https://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/manifest.json';
    const cdnFile1Url = 'https://objects.githubusercontent.com/github-production-release-asset-1/index.js';
    const file2Url = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/demo-pack/lib/helper.js';

    const seenRedirectModes = [];
    const routes = new Map([
      [manifestUrl, () => makeMockAddonResponse({
        status: 200,
        body: JSON.stringify({
          id: 'demo-pack',
          version: '1.0.0',
          name: 'Demo Pack',
          entry: 'index.js',
          files: [
            { path: 'index.js', url: 'https://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/index.js', sha256: sha256Hex(file1Body), size: Buffer.byteLength(file1Body) },
            { path: 'lib/helper.js', url: file2Url, sha256: sha256Hex(file2Body), size: Buffer.byteLength(file2Body) },
          ],
        }),
      })],
      ['https://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/index.js', () => makeMockAddonResponse({ status: 302, headers: { location: cdnFile1Url } })],
      [cdnFile1Url, () => makeMockAddonResponse({ status: 200, body: file1Body })],
      [file2Url, () => makeMockAddonResponse({ status: 200, body: file2Body })],
    ]);

    const fetchFn = async (url, opts) => {
      seenRedirectModes.push(opts?.redirect);
      const handler = routes.get(url);
      return handler ? handler() : makeMockAddonResponse({ status: 404 });
    };
    const registry = new AddonRegistry({ rootDir: ROOT, addonsDir, bundledAddons: bundledCfg, fetchFn });

    const res = await registry.install({ manifestUrl });
    assert.equal(res.ok, true);
    assert.equal(res.id, 'demo-pack');
    assert.equal(res.version, '1.0.0');
    assert.equal(res.filesCount, 2);
    assert.ok(seenRedirectModes.every((m) => m === 'manual'));

    const installedDir = path.join(addonsDir, 'demo-pack');
    assert.equal(fs.readFileSync(path.join(installedDir, 'index.js'), 'utf8'), file1Body);
    assert.equal(fs.readFileSync(path.join(installedDir, 'lib', 'helper.js'), 'utf8'), file2Body);
    assert.equal(fs.existsSync(path.join(installedDir, 'manifest.json')), true);
    assert.deepEqual(fs.readdirSync(addonsDir), ['demo-pack']);
    assert.equal(registry.getAddonStatus('demo-pack').addon.version, '1.0.0');

    // Failed v2 SHA-256 preserves v1; valid v2 atomically replaces v1
    const v2BadUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/demo-pack/v2-bad.json';
    const v2TamperedUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/demo-pack/v2-tampered.js';
    routes.set(v2BadUrl, () => makeMockAddonResponse({ status: 200, body: JSON.stringify({ id: 'demo-pack', version: '2.0.0', entry: 'index.js', files: [{ path: 'index.js', url: v2TamperedUrl, sha256: sha256Hex('good-v2') }] }) }));
    routes.set(v2TamperedUrl, () => makeMockAddonResponse({ status: 200, body: 'corrupted-v2' }));
    const v2BadRes = await registry.install({ manifestUrl: v2BadUrl });
    assert.equal(v2BadRes.ok, false);
    assert.equal(v2BadRes.error, 'sha256_mismatch');
    assert.equal(fs.readFileSync(path.join(installedDir, 'index.js'), 'utf8'), file1Body);

    const v2Body = 'export const hello = () => "v2";\n';
    const v2GoodUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/demo-pack/v2-good.json';
    const v2FileUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/demo-pack/v2.js';
    routes.set(v2GoodUrl, () => makeMockAddonResponse({ status: 200, body: JSON.stringify({ id: 'demo-pack', version: '2.0.0', entry: 'index.js', files: [{ path: 'index.js', url: v2FileUrl, sha256: sha256Hex(v2Body) }] }) }));
    routes.set(v2FileUrl, () => makeMockAddonResponse({ status: 200, body: v2Body }));
    // Fail after publishing the new directory. The previous version must still be recoverable.
    const realpath = registry.realpathSyncFn;
    registry.realpathSyncFn = p => {
      if (p === installedDir && fs.readFileSync(path.join(p, 'index.js'), 'utf8') === v2Body) {
        throw new Error('final validation failed');
      }
      return realpath(p);
    };
    const rejected = await registry.install({ manifestUrl: v2GoodUrl });
    assert.equal(rejected.error, 'final validation failed');
    assert.equal(fs.readFileSync(path.join(installedDir, 'index.js'), 'utf8'), file1Body);
    assert.deepEqual(fs.readdirSync(addonsDir), ['demo-pack']);
    const rename = fs.renameSync;
    try {
      fs.renameSync = (src, dst) => {
        if (dst === installedDir && path.basename(src).startsWith('.backup-')) throw new Error('rollback blocked');
        return rename(src, dst);
      };
      const failed = await registry.install({ manifestUrl: v2GoodUrl });
      assert.equal(failed.rollbackError, 'rollback blocked');
      assert.equal(fs.readFileSync(path.join(failed.backupDir, 'index.js'), 'utf8'), file1Body);
      rename(failed.backupDir, installedDir);
    } finally {
      fs.renameSync = rename;
      registry.realpathSyncFn = realpath;
    }
    const v2GoodRes = await registry.install({ manifestUrl: v2GoodUrl });
    assert.equal(v2GoodRes.ok, true);
    assert.equal(v2GoodRes.version, '2.0.0');
    assert.equal(fs.readFileSync(path.join(installedDir, 'index.js'), 'utf8'), v2Body);
    assert.equal(fs.existsSync(path.join(installedDir, 'lib', 'helper.js')), false);
    assert.deepEqual(fs.readdirSync(addonsDir), ['demo-pack']);

    // Size cap, fresh SHA-256 mismatch, redirect hijack/loop, oversized manifest, bundled spoof
    const cappedReg = new AddonRegistry({ rootDir: ROOT, addonsDir, maxFileBytes: 2048, fetchFn });
    const bigBuf = Buffer.alloc(4096, 0x61);
    const bigUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/too-big/manifest.json';
    const bigFileUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/too-big/big.bin';
    routes.set(bigUrl, () => makeMockAddonResponse({ status: 200, body: JSON.stringify({ id: 'too-big', version: '1.0.0', files: [{ path: 'big.bin', url: bigFileUrl, sha256: sha256Hex(bigBuf) }] }) }));
    routes.set(bigFileUrl, () => makeMockAddonResponse({ status: 200, body: bigBuf }));
    assert.equal((await cappedReg.install({ manifestUrl: bigUrl })).error, 'payload_too_large');
    assert.equal(fs.existsSync(path.join(addonsDir, 'too-big')), false);

    const badShaUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/bad-sha/manifest.json';
    const badFileUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/bad-sha/main.js';
    routes.set(badShaUrl, () => makeMockAddonResponse({ status: 200, body: JSON.stringify({ id: 'bad-sha', version: '1.0.0', files: [{ path: 'main.js', url: badFileUrl, sha256: sha256Hex('expected-content') }] }) }));
    routes.set(badFileUrl, () => makeMockAddonResponse({ status: 200, body: 'tampered-content!' }));
    assert.equal((await registry.install({ manifestUrl: badShaUrl })).error, 'sha256_mismatch');
    assert.equal(fs.existsSync(path.join(addonsDir, 'bad-sha')), false);
    assert.deepEqual(fs.readdirSync(addonsDir), ['demo-pack']);

    for (const [slug, loc, expectedErr] of [
      ['hijack.json', 'https://evil.example.com/steal.json', 'untrusted_redirect_url'],
      ['cross-repo.json', 'https://github.com/attacker/evil/manifest.json', 'untrusted_redirect_url'],
      ['port.json', 'https://objects.githubusercontent.com:443/a.json', 'untrusted_redirect_url'],
    ]) {
      const u = `https://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/${slug}`;
      routes.set(u, () => makeMockAddonResponse({ status: 302, headers: { location: loc } }));
      assert.equal((await registry.install({ manifestUrl: u })).error, expectedErr);
    }
    const loopUrl = 'https://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.8/loop.json';
    routes.set(loopUrl, () => makeMockAddonResponse({ status: 302, headers: { location: loopUrl } }));
    assert.equal((await registry.install({ manifestUrl: loopUrl })).error, 'too_many_redirects');

    const hugeUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/huge/manifest.json';
    routes.set(hugeUrl, () => makeMockAddonResponse({ status: 200, body: Buffer.alloc(MAX_MANIFEST_BYTES + 64, 0x20) }));
    assert.equal((await registry.install({ manifestUrl: hugeUrl })).error, 'payload_too_large');

    const spoofUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/spoof/manifest.json';
    routes.set(spoofUrl, () => makeMockAddonResponse({ status: 200, body: JSON.stringify({ id: 'bundled-telemetry', version: '9.9.9', files: [{ path: 'index.js', url: file2Url, sha256: sha256Hex(file2Body) }] }) }));
    assert.equal((await registry.install({ manifestUrl: spoofUrl })).error, 'cannot_override_bundled_addon');

    const rmRes = registry.remove('demo-pack');
    assert.equal(rmRes.ok, true);
    assert.equal(rmRes.removed, true);
    assert.equal(fs.existsSync(installedDir), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AddonRegistry blocks symlink/junction targets, redline addonsDir, hijacked AG_PRISM_ADDONS_DIR, and gates daemon actions behind OBSIDIAN_PRISM_ADDONS_LAB=1', async () => {
  const tmpDir = mkAddonTempDir('prism-addon-sec-');
  const prevLab = process.env.OBSIDIAN_PRISM_ADDONS_LAB;
  let fetchCalls = 0;
  try {
    assert.equal(validateAddonsDir(path.join(tmpDir, 'conversations_archive', 'addons')).ok, false);
    assert.equal(validateAddonsDir(path.join(tmpDir, 'prism-knowledge-space', 'addons')).ok, false);
    assert.equal(validateAddonsDir(path.join(tmpDir, 'Antigravity-Spark', 'addons')).ok, false);
    assert.throws(() => new AddonRegistry({ rootDir: ROOT, addonsDir: path.join(tmpDir, 'conversations_archive', 'addons') }), /redline_addons_dir/);

    const evilEnvDir = path.join(tmpDir, 'unrelated-folder');
    fs.mkdirSync(evilEnvDir, { recursive: true });
    assert.equal(resolveSafeAddonsDir({ env: { AG_PRISM_ADDONS_DIR: evilEnvDir } }), null);
    const validEnvDir = path.join(tmpDir, 'obsidian-prism', 'addons');
    assert.equal(resolveSafeAddonsDir({ env: { AG_PRISM_ADDONS_DIR: validEnvDir } }), path.resolve(validEnvDir));
    const regBadEnv = new AddonRegistry({ rootDir: ROOT, homeDir: tmpDir, env: { AG_PRISM_ADDONS_DIR: evilEnvDir } });
    assert.equal(regBadEnv._rejectedEnvAddonsDir, true);
    assert.notEqual(regBadEnv.addonsDir, path.resolve(evilEnvDir));

    const addonsDir = path.join(tmpDir, 'safe-addons');
    const outsideVictim = path.join(tmpDir, 'outside-victim');
    fs.mkdirSync(addonsDir, { recursive: true });
    fs.mkdirSync(outsideVictim, { recursive: true });
    const victimFile = path.join(outsideVictim, 'precious.txt');
    fs.writeFileSync(victimFile, 'do-not-touch', 'utf8');
    fs.symlinkSync(outsideVictim, path.join(addonsDir, 'linked-addon'), process.platform === 'win32' ? 'junction' : 'dir');

    const payload = 'export const x = 1;\n';
    const linkManifestUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/linked-addon/manifest.json';
    const linkFileUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/linked-addon/index.js';
    const symReg = new AddonRegistry({
      rootDir: ROOT,
      addonsDir,
      fetchFn: async (url) =>
        url === linkManifestUrl
          ? makeMockAddonResponse({ status: 200, body: JSON.stringify({ id: 'linked-addon', version: '1.0.0', files: [{ path: 'index.js', url: linkFileUrl, sha256: sha256Hex(payload) }] }) })
          : makeMockAddonResponse({ status: 200, body: payload }),
    });
    assert.equal((await symReg.install({ manifestUrl: linkManifestUrl })).error, 'refused_symlink_target');
    assert.equal(fs.readFileSync(victimFile, 'utf8'), 'do-not-touch');
    assert.equal(fs.existsSync(path.join(outsideVictim, 'index.js')), false);
    assert.equal(symReg.remove('linked-addon').error, 'refused_symlink_target');
    assert.equal(symReg.listAddons().addons.some((a) => a.id === 'linked-addon'), false);
    assert.equal(symReg.remove('../outside-victim').ok, false);
    assert.equal(fs.readFileSync(victimFile, 'utf8'), 'do-not-touch');

    // PrismDaemon executeRepoAction fail-closed gating behind OBSIDIAN_PRISM_ADDONS_LAB === '1'
    const labDir = path.join(tmpDir, 'lab-addons');
    const codeBody = 'export const ok = true;\n';
    const labManifestUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/lab-mod/manifest.json';
    const labCodeUrl = 'https://raw.githubusercontent.com/RMvdesi/obsidian-prism/main/addons/lab-mod/mod.js';
    const labReg = new AddonRegistry({
      rootDir: ROOT,
      addonsDir: labDir,
      bundledAddons: [{ id: 'bundled-telemetry', name: 'Bundled Telemetry', entry: 'vendor/pulse-dashboard/telemetry-bar.js' }],
      fetchFn: async (url) => {
        fetchCalls += 1;
        return url === labManifestUrl
          ? makeMockAddonResponse({ status: 200, body: JSON.stringify({ id: 'lab-mod', version: '1.0.0', files: [{ path: 'mod.js', url: labCodeUrl, sha256: sha256Hex(codeBody) }] }) })
          : makeMockAddonResponse({ status: 200, body: codeBody });
      },
    });
    const daemon = new PrismDaemon({ rootDir: ROOT, _testAddonRegistry: labReg, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, silent: true });

    for (const val of [undefined, '', '0', 'true', '1 ']) {
      if (val === undefined) delete process.env.OBSIDIAN_PRISM_ADDONS_LAB;
      else process.env.OBSIDIAN_PRISM_ADDONS_LAB = val;
      assert.equal(isLabEnabled(), false);
      for (const action of ['addons-list', 'addons-status', 'addons-install', 'addons-remove']) {
        const denied = await daemon.executeRepoAction({ action, id: 'bundled-telemetry', manifestUrl: labManifestUrl });
        assert.equal(denied.ok, false);
        assert.equal(denied.error, 'addons_lab_disabled');
      }
    }
    assert.equal(fetchCalls, 0);

    process.env.OBSIDIAN_PRISM_ADDONS_LAB = '1';
    assert.equal(isLabEnabled(), true);
    const listRes = await daemon.executeRepoAction({ action: 'addons-list' });
    assert.equal(listRes.ok, true);
    assert.equal(listRes.labEnabled, true);
    assert.equal(listRes.addons.some((a) => a.id === 'bundled-telemetry' && a.kind === 'bundled'), true);
    assert.equal((await daemon.executeRepoAction({ action: 'addons-status', id: 'bundled-telemetry' })).addon.installed, true);
    assert.equal(fetchCalls, 0);
    assert.equal((await daemon.executeRepoAction({ action: 'addons-install', manifestUrl: labManifestUrl })).id, 'lab-mod');
    assert.equal(fs.existsSync(path.join(labDir, 'lab-mod', 'mod.js')), true);
    assert.equal((await daemon.executeRepoAction({ action: 'addons-remove', id: 'lab-mod' })).removed, true);
    assert.equal(fs.existsSync(path.join(labDir, 'lab-mod')), false);
  } finally {
    if (prevLab === undefined) delete process.env.OBSIDIAN_PRISM_ADDONS_LAB;
    else process.env.OBSIDIAN_PRISM_ADDONS_LAB = prevLab;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('legacy config with hostLocalization off loads without losing current settings or rewriting the file', t => {
  const { createConfigStore } = require('../src/config/store.cjs');
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-legacy-config-'));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  const store = createConfigStore({ rootDir });
  const raw = JSON.stringify({ hostLocalization: 'off', language: 'ja', thoughtTranslate: 'ai' });
  fs.writeFileSync(store.CONFIG_FILE, raw);
  for (const strict of [true, false]) {
    const cfg = store.readConfig({ strict });
    assert.equal(cfg.language, 'ja');
    assert.equal(cfg.thoughtTranslate, 'ai');
    assert.equal(cdp.validateConfigEntry('hostLocalization', 'off'), false);
    assert.equal(require('../src/frontend/settings-panel.js').buildSanitizedConfigExport(cfg).settings.hostLocalization, undefined);
  }
  assert.equal(fs.readFileSync(store.CONFIG_FILE, 'utf8'), raw);
});
