import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import * as arch from '../sidecars/daemon/conversation-archive.mjs';
import { PrismDaemon, REPO_BINDING } from '../sidecars/daemon/main.mjs';
import { buildStorageGuardBannerExpression } from '../sidecars/daemon/storage-guard-ui.mjs';
import { checkStorageGuardAndNotify, handleRestoreArchiveAction } from '../src/daemon/storage-guard-coordinator.mjs';
import { isWindowsHostSidecarJobObject, scheduleOfflineArchiveTask, handleStorageAction } from '../src/daemon/storage-guard-actions.mjs';
import { SessionHistory } from '../vendor/pulse-dashboard/sidecars/panel/history.mjs';
import { UsageLedger } from '../vendor/pulse-dashboard/sidecars/panel/usage.mjs';
import { createSettingsMiniDom } from './helpers/mini-dom.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const installTool = require(path.join(ROOT, 'tools', 'install-plugin.cjs'));
const removeTool = require(path.join(ROOT, 'remove.js'));
const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
const storageMsgs = require(path.join(ROOT, 'src/utils/service-messages-storage.cjs'));

const SUPPORTED_4 = ['zh-CN', 'en', 'ja', 'de'];
const NON_CJK_2 = ['en', 'de'];
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

function makeTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function writeSizedFile(filePath, bytes, mtimeMs) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(bytes, 0x61));
  if (Number.isFinite(mtimeMs)) {
    const t = mtimeMs / 1000;
    fs.utimesSync(filePath, t, t);
  }
}

function stripAllowedProperNouns(txt) {
  return String(txt || '').replace(/简体中文|繁體中文|日本語|한국어|月上寒/g, '');
}

function createMockDomAndStorage(initialEntries = []) {
  const { doc } = createSettingsMiniDom();
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = origCreate(tag);
    el.checked = false;
    el.type = '';
    return el;
  };
  const storeMap = new Map(initialEntries);
  const storage = {
    get length() { return storeMap.size; },
    key: (i) => Array.from(storeMap.keys())[i] ?? null,
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k),
    _map: storeMap,
  };
  return { doc, storage };
}

function mountSettings(state, { version = '1.0.8', isZh = () => state.language === 'zh-CN' } = {}) {
  settingsPanel.mountOrSyncSettingsSection({
    version,
    getLang: () => state.language,
    uiText: (l) => i18nLocales.getUiStrings(l),
    isZh,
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
}

function restoreGlobals({ prevDoc, prevWin, prevStorage }) {
  if (prevDoc === undefined) delete globalThis.document;
  else globalThis.document = prevDoc;
  if (prevWin === undefined) delete globalThis.window;
  else globalThis.window = prevWin;
  if (prevStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = prevStorage;
}

// ============================================================================
// 1. Conversation Archive & Storage Workbench
// ============================================================================

test('conversation-archive: topConsumers Top-5 sort, secret redaction, and 4-locale report with 0 CJK leak', () => {
  const samples = [
    ['OpenAI sk-secret1234567890abcd done', 'sk-secret'],
    ['Stripe rk_live_1234567890ab & pk_test_abcdef123456', 'rk_live_'],
    ['Stripe pk_test_abcdef123456', 'pk_test_'],
    ['Key ak_prod_1234567890xy and AKIAIOSFODNN7EXAMPLE', 'ak_prod_'],
    ['AWS AKIAIOSFODNN7EXAMPLE here', 'AKIAIOSFODNN7EXAMPLE'],
    ['Google AIzaSyD1234567890abcdef token', 'AIzaSyD'],
    ['GitHub ghp_AbCdEfGhIjKlMnOpQrSt1234 leak', 'ghp_AbCd'],
    ['GitHub github_pat_11ABCDEFG_1234567890xyz leak', 'github_pat_11'],
    ['xAI xai-1234567890abcdef token', 'xai-123456'],
    ['Auth Bearer eyJhbGciOiJIUzI1NiJ9.payload', 'eyJhbGci'],
    ['URL https://api.example.com/v1?token=supersecret123&key=mykey456&secret=s789', 'supersecret123'],
    ['URL https://api.example.com/v1?key=mykey456', 'mykey456'],
    ['Git https://alice:topsecretpass@git.example.com/org/repo.git', 'topsecretpass'],
  ];
  for (const [raw, leakedNeedle] of samples) {
    const cleaned = arch.sanitizeTitleForReport(raw);
    assert.equal(cleaned.includes(leakedNeedle), false, `Must redact ${leakedNeedle} from ${raw}, got: ${cleaned}`);
  }
  assert.equal(arch.sanitizeTitleForReport('acknowledgement for sparkling water'), 'acknowledgement for sparkling water');

  const tmpRoot = makeTempDir('ag-prism-wb-scan-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const now = Date.parse('2026-11-25T08:00:00Z');
    const ids = [1, 2, 3, 4, 5, 6].map((n) => `11111111-1111-4111-8111-00000000000${n}`);

    writeSizedFile(path.join(convDir, `${ids[0]}.db`), 6 * 1024 * 1024, now - 5 * 3600000);
    writeSizedFile(path.join(convDir, `${ids[1]}.db`), 5 * 1024 * 1024, now - 20 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[1]}.db-wal`), 512 * 1024, now - 20 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[2]}.db`), 4 * 1024 * 1024, now - 3 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[3]}.db`), 3 * 1024 * 1024, now - 2 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[4]}.db`), 2 * 1024 * 1024, now - 1 * 86400000);
    writeSizedFile(path.join(convDir, `${ids[5]}.db`), 1 * 1024 * 1024, now - 1 * 3600000);

    const summaries = {
      [ids[0]]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 18,
        summary: 'Sub ghp_1234567890abcdef1234 https://bob:pw123@ex.com/a?token=tok999',
        lastModifiedTime: new Date(now - 5 * 3600000).toISOString(),
        trajectoryMetadata: { parentConversationId: ids[1] },
      },
      [ids[1]]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 40,
        summary: 'Legacy Main Session',
        lastModifiedTime: new Date(now - 20 * 86400000).toISOString(),
      },
      [ids[2]]: {
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 10,
        summary: 'Recent Main Session',
        lastModifiedTime: new Date(now - 3 * 86400000).toISOString(),
      },
    };

    const scan = arch.scanConversationStorage({
      convDir,
      archiveDir,
      summaries,
      subagentMaxAgeHours: 2,
      mainMaxAgeDays: 14,
      keepRecentMain: 1,
      lsMemoryMb: 2048,
      now,
    });

    assert.equal(scan.topConsumers.length, 5);
    assert.deepEqual(scan.topConsumers.map((x) => x.id), ids.slice(0, 5));
    assert.equal(scan.topConsumers[0].kind, 'subagent');
    assert.equal(scan.topConsumers[0].title.includes('ghp_123456'), false);
    assert.equal(scan.topConsumers[0].title.includes('pw123'), false);
    assert.equal(scan.topConsumers[0].title.includes('tok999'), false);
    assert.equal(scan.walMb, 0.5);
    assert.equal(scan.archivableOldMainCount, 1);
    assert.equal(scan.archivableOldMainMb, 5.5);

    assert.deepEqual(arch.WORKBENCH_SUPPORTED_LANGS, SUPPORTED_4);
    assert.equal(arch.WORKBENCH_SUPPORTED_LANGS.includes('yue'), false);
    assert.equal(arch.normalizeWorkbenchLang('yue'), 'zh-CN');
    assert.equal(arch.normalizeWorkbenchLang('pt-BR'), 'en');
    assert.equal(arch.normalizeWorkbenchLang('unknown-xx'), 'en');

    for (const lang of SUPPORTED_4) {
      const labels = arch.getStorageWorkbenchLabels(lang);
      assert.ok(labels.summary && labels.archiveOldMain && labels.restoreBtn && labels.refreshBtn && labels.oldMainReadyTpl);
      const txt = arch.formatStorageDetailReport({ ...scan, batches: [] }, lang);
      assert.ok(txt.includes('Legacy Main Session'));
      assert.ok(txt.includes(labels.topTitle));
      assert.ok(txt.includes('0.5 MB'));
      if (NON_CJK_2.includes(lang)) {
        for (const [k, v] of Object.entries(labels)) {
          assert.equal(CJK_RE.test(v), false, `CJK leak in STORAGE_WB_I18N[${lang}].${k}: ${v}`);
        }
        assert.equal(CJK_RE.test(txt), false, `CJK leak in formatStorageDetailReport(${lang}): ${txt}`);
      }
    }
    assert.equal(CJK_RE.test(arch.formatStorageDetailReport({ ...scan, batches: [] }, 'pt-BR')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('conversation-archive: validateBatchSelector, isolated >14d & per-batch helper scripts, and CLI --restore <batch> --wait-exit', async () => {
  assert.equal(arch.validateBatchSelector('latest'), 'latest');
  assert.equal(arch.validateBatchSelector(''), 'latest');
  const validBatch = 'batch-2026-11-25T08-00-00-a1b2c3d4';
  assert.equal(arch.validateBatchSelector(validBatch), validBatch);
  for (const bad of ['../evil', '..\\evil', 'batch-1; rm -rf /', 'batch-1 && echo hi', 'batch-1|cat', '$(id)', 'batch-2026\nfoo']) {
    assert.throws(() => arch.validateBatchSelector(bad), /Invalid archive batch/i);
  }

  const tmpRoot = makeTempDir('ag-prism-wb-scripts-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const scriptPath = path.join(ROOT, 'sidecars', 'daemon', 'conversation-archive.mjs');

    const defaultHelpers = arch.writeHelperScripts({ scriptPath, archiveDir });
    const defaultArchiveContent = fs.readFileSync(defaultHelpers.archiveScriptPath, 'utf8');
    const defaultRestoreContent = fs.readFileSync(defaultHelpers.restoreScriptPath, 'utf8');
    assert.equal(defaultArchiveContent.includes('--include-old-main'), false);
    assert.ok(defaultRestoreContent.includes('--restore latest --wait-exit'));

    const oldHelpers = arch.writeHelperScripts({
      scriptPath,
      archiveDir,
      mode: 'subagents+old-main',
      mainDays: 14,
      keepRecentMain: 20,
      restoreBatch: validBatch,
    });
    assert.notEqual(path.basename(oldHelpers.archiveScriptPath), path.basename(defaultHelpers.archiveScriptPath));
    assert.ok(path.basename(oldHelpers.archiveScriptPath).startsWith('archive-old-main.'));
    assert.notEqual(path.basename(oldHelpers.restoreScriptPath), path.basename(defaultHelpers.restoreScriptPath));
    assert.ok(path.basename(oldHelpers.restoreScriptPath).startsWith(`restore-${validBatch}.`));
    assert.equal(fs.readFileSync(defaultHelpers.archiveScriptPath, 'utf8'), defaultArchiveContent);
    assert.equal(fs.readFileSync(defaultHelpers.restoreScriptPath, 'utf8'), defaultRestoreContent);

    const oldArchScript = fs.readFileSync(oldHelpers.archiveScriptPath, 'utf8');
    const batchRestScript = fs.readFileSync(oldHelpers.restoreScriptPath, 'utf8');
    assert.ok(oldArchScript.includes('--include-old-main') && oldArchScript.includes('--main-days=14') && oldArchScript.includes('--keep-main=20'));
    assert.ok(batchRestScript.includes(`--restore ${validBatch} --wait-exit`));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(oldHelpers.archiveScriptPath).mode & 0o777, 0o700);
      assert.equal(fs.statSync(oldHelpers.restoreScriptPath).mode & 0o777, 0o700);
    }

    const now = Date.parse('2026-11-25T09:00:00Z');
    const sub1 = 'aaaa1111-1111-4111-8111-111111111111';
    const sub2 = 'aaaa2222-2222-4222-8222-222222222222';
    const main1 = 'bbbb1111-1111-4111-8111-111111111111';
    writeSizedFile(path.join(convDir, `${sub1}.db`), 1024, now - 5 * 3600000);
    writeSizedFile(path.join(convDir, `${main1}.db`), 1024, now - 5 * 3600000);
    const sums1 = {
      [sub1]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(now - 5 * 3600000).toISOString(), trajectoryMetadata: { parentConversationId: main1 } },
      [main1]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(now - 5 * 3600000).toISOString() },
    };
    const b1 = arch.archiveConversations({ convDir, archiveDir, summaries: sums1, subagentMaxAgeHours: 1, now: now - 60000, checkRunning: () => false });
    assert.equal(b1.ok, true);

    writeSizedFile(path.join(convDir, `${sub2}.db`), 1024, now - 5 * 3600000);
    const sums2 = { ...sums1, [sub2]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: new Date(now - 5 * 3600000).toISOString(), trajectoryMetadata: { parentConversationId: main1 } } };
    const b2 = arch.archiveConversations({ convDir, archiveDir, summaries: sums2, subagentMaxAgeHours: 1, now, checkRunning: () => false });
    assert.equal(b2.ok, true);
    assert.notEqual(b1.batchName, b2.batchName);

    let exitCode = 0;
    let waitCalled = 0;
    const timeoutOut = await arch.executeCli(['--restore', b1.batchName, '--wait-exit', '--json'], {
      convDir, archiveDir, isRunning: () => true, waitExit: async () => { waitCalled += 1; return false; },
      log: () => {}, error: () => {}, setExitCode: (c) => { exitCode = c; },
    });
    assert.equal(waitCalled, 1);
    assert.equal(timeoutOut.ok, false);
    assert.equal(timeoutOut.code, 'WAIT_EXIT_TIMEOUT');
    assert.equal(exitCode, 1);
    assert.equal(fs.existsSync(path.join(convDir, `${sub1}.db`)), false);

    let running = true;
    exitCode = 0;
    const okOut = await arch.executeCli(['--restore', b1.batchName, '--wait-exit', '--json'], {
      convDir, archiveDir, isRunning: () => running, waitExit: async () => { running = false; return true; },
      log: () => {}, error: () => {}, setExitCode: (c) => { exitCode = c; },
    });
    assert.equal(okOut.ok, true);
    assert.equal(okOut.batchName, b1.batchName);
    assert.equal(okOut.restoredCount, 1);
    assert.equal(exitCode, 0);
    assert.equal(fs.existsSync(path.join(convDir, `${sub1}.db`)), true);
    assert.equal(fs.existsSync(path.join(convDir, `${sub2}.db`)), false);

    let evilWaitCalled = 0;
    exitCode = 0;
    const badCliOut = await arch.executeCli(['--restore', '../evil', '--wait-exit', '--json'], {
      convDir, archiveDir, isRunning: () => true, waitExit: async () => { evilWaitCalled += 1; return false; },
      log: () => {}, error: () => {}, setExitCode: (c) => { exitCode = c; },
    });
    assert.equal(evilWaitCalled, 0);
    assert.equal(badCliOut.ok, false);
    assert.equal(badCliOut.code, 'INVALID_BATCH');
    assert.equal(exitCode, 1);

    let cliFailed = false;
    try {
      execFileSync(process.execPath, [scriptPath, '--restore', '../evil', '--wait-exit', '--json'], { encoding: 'utf8', windowsHide: true, stdio: 'pipe' });
    } catch (err) {
      cliFailed = true;
      assert.equal(err.status, 1);
      const parsed = JSON.parse(String(err.stdout || '{}'));
      assert.equal(parsed.ok, false);
      assert.equal(parsed.code, 'INVALID_BATCH');
    }
    assert.equal(cliFailed, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('PrismDaemon: storage-detail, confirmed >14d prepare-archive, multi-batch restore, and REPO_BINDING param isolation', async () => {
  const tmpRoot = makeTempDir('ag-prism-wb-daemon-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const guardStatePath = path.join(tmpRoot, 'guard-state.json');
    const now = Date.parse('2026-11-25T09:00:00Z');
    const sub1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const sub2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
    const mainOld = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';

    writeSizedFile(path.join(convDir, `${sub1}.db`), 2 * 1024 * 1024, now - 4 * 3600000);
    writeSizedFile(path.join(convDir, `${mainOld}.db`), 3 * 1024 * 1024, now - 30 * 86400000);
    writeSizedFile(path.join(convDir, `${mainOld}.db-wal`), 256 * 1024, now - 30 * 86400000);

    const summaries = {
      [sub1]: { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 5, summary: 'Hidden Subagent 1', lastModifiedTime: new Date(now - 4 * 3600000).toISOString(), trajectoryMetadata: { parentConversationId: mainOld } },
      [sub2]: { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 6, summary: 'Hidden Subagent 2', lastModifiedTime: new Date(now - 4 * 3600000).toISOString(), trajectoryMetadata: { parentConversationId: mainOld } },
      [mainOld]: { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 12, summary: 'Old Main Conversation ghp_1234567890abcdefghij', lastModifiedTime: new Date(now - 30 * 86400000).toISOString() },
    };
    arch.saveCatalogIndex(archiveDir, summaries);

    const batch1 = arch.archiveConversations({ convDir, archiveDir, summaries, mode: 'subagents', subagentMaxAgeHours: 1, now: now - 120000, checkRunning: () => false });
    assert.equal(batch1.ok, true);
    writeSizedFile(path.join(convDir, `${sub2}.db`), 1 * 1024 * 1024, now - 4 * 3600000);
    const batch2 = arch.archiveConversations({ convDir, archiveDir, summaries, mode: 'subagents', subagentMaxAgeHours: 1, now, checkRunning: () => false });
    assert.equal(batch2.ok, true);

    const daemon = new PrismDaemon({
      rootDir: ROOT,
      storageGuardStatePath: guardStatePath,
      enableStorageGuardTimer: false,
      enableAutoUpdateTimer: false,
      silent: true,
    });
    daemon._lazyStore = { client: { reader: { summaries } } };
    daemon.ensureLsClient = async () => ({ call: async () => ({ trajectorySummaries: summaries }) });

    const detail = await daemon._handleStorageAction('storage-detail', { convDir, archiveDir, lsMemoryMb: 1024, now }, { lang: 'de' });
    assert.equal(detail.ok, true);
    assert.equal(detail.batches.length, 2);
    assert.equal(detail.walMb, 0.3);
    assert.equal(detail.topConsumers[0].id, mainOld);
    assert.equal(detail.topConsumers[0].title.includes('ghp_123456'), false);
    assert.ok(detail.detailText.includes(batch1.batchName) && detail.detailText.includes(batch2.batchName));
    assert.equal(CJK_RE.test(detail.detailText), false);
    assert.equal(daemon._storageHealthCache, null);

    const defaultPrep = await daemon._handleStorageAction('prepare-archive', { convDir, archiveDir, skipUsageSnapshot: true, now }, { lang: 'en' });
    assert.equal(defaultPrep.ok, true);
    const defaultText = fs.readFileSync(defaultPrep.archiveScriptPath, 'utf8');

    const unconfirmedOld = await daemon._handleStorageAction('prepare-archive', { convDir, archiveDir, skipUsageSnapshot: true, now }, { lang: 'en', mode: 'subagents+old-main', oldMain: true });
    assert.equal(unconfirmedOld.ok, false);
    assert.equal(unconfirmedOld.error, 'confirmation_required');

    const confirmedOld = await daemon._handleStorageAction('prepare-archive', { convDir, archiveDir, skipUsageSnapshot: true, now }, { lang: 'en', mode: 'subagents+old-main', oldMain: true, confirm: true });
    assert.equal(confirmedOld.ok, true);
    assert.equal(confirmedOld.mode, 'subagents+old-main');
    assert.notEqual(confirmedOld.archiveScriptPath, defaultPrep.archiveScriptPath);
    assert.ok(fs.readFileSync(confirmedOld.archiveScriptPath, 'utf8').includes('--include-old-main'));
    assert.equal(fs.readFileSync(defaultPrep.archiveScriptPath, 'utf8'), defaultText);
    assert.equal(CJK_RE.test(confirmedOld.chipText || ''), false);

    const prepRes = await daemon._handleStorageAction('prepare-restore', { convDir, archiveDir, now }, { lang: 'de', batch: batch1.batchName });
    assert.equal(prepRes.ok, true);
    assert.equal(prepRes.batchName, batch1.batchName);
    assert.ok(path.basename(prepRes.restoreScriptPath).startsWith(`restore-${batch1.batchName}.`));
    assert.ok(fs.readFileSync(prepRes.restoreScriptPath, 'utf8').includes(`--restore ${batch1.batchName} --wait-exit`));
    assert.equal(CJK_RE.test(prepRes.chipText || ''), false);

    const badPrepRes = await daemon._handleStorageAction('prepare-restore', { convDir, archiveDir, now }, { batchName: '../escape;id' });
    assert.equal(badPrepRes.ok, false);
    assert.equal(badPrepRes.code, 'INVALID_BATCH');

    const badRestore = await daemon.executeRepoAction({
      action: 'restore-archive', confirm: true, batchName: '../escape',
      _testOverrides: { convDir, archiveDir, checkIdle: async () => ({ idle: true }) },
    });
    assert.equal(badRestore.ok, false);
    assert.equal(badRestore.code, 'INVALID_BATCH');

    let capturedRestorePayload = null;
    const multiRestore = await daemon.executeRepoAction({
      action: 'restore-archive', confirm: true, batch: batch1.batchName,
      _testOverrides: {
        convDir, archiveDir, checkIdle: async () => ({ idle: true }),
        detectHost: async () => ({ pid: 9001, exePath: 'C:\\Antigravity\\Antigravity.exe' }),
        spawnHook: (arg) => { capturedRestorePayload = arg.payload; return { spawned: true, method: 'mock' }; },
      },
    });
    assert.equal(multiRestore.ok, true);
    assert.equal(multiRestore.batchName, batch1.batchName);
    assert.equal(capturedRestorePayload.batchName, batch1.batchName);

    const capturedCalls = [];
    daemon.executeRepoAction = async (inp) => { capturedCalls.push(inp); return { ok: true }; };
    const fakeEntry = {
      mainFrameId: 'frame-main',
      contextFrames: new Map([[1, { frameId: 'frame-main', isDefault: true, type: 'default' }]]),
      session: { closed: false, send: async () => ({ result: { value: null } }) },
    };
    await daemon.handleBindingCall(fakeEntry, {
      name: REPO_BINDING,
      executionContextId: 1,
      payload: JSON.stringify({
        id: 42, action: 'prepare-archive', lang: 'ko', mode: 'subagents+old-main', oldMain: true,
        batch: batch1.batchName, batchName: batch1.batchName, confirm: true, force: true,
        input: { _testOverrides: { convDir: '/etc' }, forceBusy: true, convDir: '/etc', archiveDir: '/tmp/evil' },
      }),
    });
    assert.equal(capturedCalls.length, 1);
    const forwarded = capturedCalls[0];
    assert.equal(forwarded.action, 'prepare-archive');
    assert.equal(forwarded.lang, 'ko');
    assert.equal(forwarded.mode, 'subagents+old-main');
    assert.equal(forwarded.oldMain, true);
    assert.equal(forwarded.batch, batch1.batchName);
    assert.equal(forwarded.batchName, batch1.batchName);
    assert.equal(forwarded.confirm, true);
    assert.equal(forwarded.force, true);
    assert.equal(forwarded._testOverrides, undefined);
    assert.equal(forwarded.forceBusy, undefined);
    assert.equal(forwarded.convDir, undefined);
    assert.equal(forwarded.archiveDir, undefined);

    await daemon.stop(false, { skipAutoArchive: true });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('settings-panel (Ch9): lazy <details> drawer, 3-way mutually exclusive confirm gates, multi-batch restore, and 4-locale 0 CJK leak', async () => {
  assert.equal(cdp.RUNTIME_PARTS.includes('src/frontend/settings-panel.js'), false, 'src/frontend/settings-panel.js must stay outside Ch1');

  const saved = { prevDoc: globalThis.document, prevWin: globalThis.window, prevStorage: globalThis.localStorage };
  const batchNewest = 'batch-2026-11-25T09-00-00-b2b2b2b2';
  const batchOlder = 'batch-2026-11-25T08-00-00-a1a1a1a1';
  const batches = [
    { batchName: batchNewest, movedCount: 4, movedMb: 120 },
    { batchName: batchOlder, movedCount: 8, movedMb: 320 },
  ];

  try {
    const { doc, storage } = createMockDomAndStorage([['ag-prism:settings-open', '1'], ['ag-prism:settings-subtab', 'about']]);
    const calls = [];
    globalThis.document = doc;
    globalThis.localStorage = storage;
    globalThis.window = {
      document: doc,
      localStorage: storage,
      __agPrismRepoBridge: (payload) => {
        calls.push(payload);
        if (payload.action === 'storage-health') {
          return { ok: true, totalMb: 1200, walMb: 24, mainCount: 25, subagentCount: 40, subagentMb: 600, archivableOldMainCount: 5, archivableOldMainMb: 300, warn: true, latestBatch: batches[0], batches };
        }
        if (payload.action === 'storage-detail') {
          return { ok: true, action: 'storage-detail', detailText: 'Breakdown: 1.17 GB | WAL 24.0 MB\nTop 1: Old Main', batches };
        }
        if (payload.action === 'restore-archive' && payload.listOnly) return { ok: true, action: 'restore-archive', batches };
        if (payload.action === 'restore-archive' && payload.confirm) return { ok: true, action: 'restore-archive', scheduled: true, batchName: payload.batchName };
        if (payload.action === 'prepare-archive') {
          const isOld = payload.oldMain === true || payload.mode === 'subagents+old-main';
          return { ok: true, action: 'prepare-archive', mode: isOld ? 'subagents+old-main' : 'subagents', archivableSubagentCount: 10, archivableSubagentMb: 200, archivableOldMainCount: 5, archivableOldMainMb: 300, archiveScriptPath: isOld ? '/tmp/archive-old-main.command' : '/tmp/archive-subagents.command' };
        }
        if (payload.action === 'prepare-restore') {
          return { ok: true, action: 'prepare-restore', batchName: payload.batchName, restoreScriptPath: `/tmp/restore-${payload.batchName}.command` };
        }
        return { ok: true, noRemote: true, branch: 'local' };
      },
    };

    const state = { ...settingsPanel.getDefaultSettingsPatch(), language: 'en' };
    mountSettings(state, { isZh: () => false });
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(calls.some((c) => c.action === 'storage-detail'), false, 'storage-detail must stay lazy while collapsed');

    const sec = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    const wb = sec.querySelector('[data-ag-cs-storage-wb="1"]');
    assert.ok(wb);
    wb.open = true;
    wb.dispatchEvent({ type: 'toggle' });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(calls.some((c) => c.action === 'storage-detail' && c.lang === 'en'));
    assert.ok(sec.querySelector('[data-ag-cs-storage-detail="1"]').textContent.includes('WAL 24.0 MB'));

    const archBox = sec.querySelector('[data-ag-cs-archive-restart-box="1"]');
    const restoreBox = sec.querySelector('[data-ag-cs-storage-restore-box="1"]');
    const oldBox = sec.querySelector('[data-ag-cs-storage-old-box="1"]');
    assert.equal(archBox.hidden, true);
    assert.equal(restoreBox.hidden, true);
    assert.equal(oldBox.hidden, true);

    sec.querySelector('[data-ag-cs-storage-old="1"]').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(oldBox.hidden, false);
    assert.equal(calls.some((c) => c.action === 'prepare-archive' && c.oldMain === true), false);

    sec.querySelector('[data-ag-cs-archive-restart="1"]').click();
    assert.equal(archBox.hidden, false);
    assert.equal(oldBox.hidden, true);
    assert.equal(restoreBox.hidden, true);

    sec.querySelector('[data-ag-cs-storage-restore="1"]').click();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(restoreBox.hidden, false);
    assert.equal(archBox.hidden, true);
    assert.equal(oldBox.hidden, true);

    const batchSel = sec.querySelector('[data-ag-cs-storage-batch-select="1"]');
    assert.equal(batchSel.children.length, 2);
    batchSel.value = batchOlder;
    batchSel.dispatchEvent({ type: 'change' });
    assert.ok(restoreBox.textContent.includes(batchOlder));

    sec.querySelector('[data-ag-cs-storage-res="1"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(calls.some((c) => c.action === 'prepare-restore' && c.batchName === batchOlder && c.lang === 'en'));
    const chip = sec.querySelector('[data-ag-cs-storage-status]');
    assert.equal(chip.getAttribute('data-status'), 'updated');
    assert.ok(chip.textContent.includes(`restore-${batchOlder}.command`));

    sec.querySelector('[data-ag-cs-storage-restore-confirm="1"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(calls.some((c) => c.action === 'restore-archive' && c.confirm === true && c.batchName === batchOlder));
    assert.equal(restoreBox.hidden, true);

    sec.querySelector('[data-ag-cs-storage-old="1"]').click();
    assert.equal(oldBox.hidden, false);
    sec.querySelector('[data-ag-cs-storage-old-confirm="1"]').click();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(calls.some((c) => c.action === 'prepare-archive' && c.mode === 'subagents+old-main' && c.oldMain === true && c.confirm === true && c.lang === 'en'));
    assert.equal(oldBox.hidden, true);
    assert.ok(chip.textContent.includes('archive-old-main.command'));

    for (const lang of SUPPORTED_4) {
      const { doc: langDoc, storage: lStorage } = createMockDomAndStorage([['ag-prism:settings-open', '1'], ['ag-prism:settings-subtab', 'about']]);
      globalThis.document = langDoc;
      globalThis.localStorage = lStorage;
      globalThis.window = {
        document: langDoc,
        localStorage: lStorage,
        __agPrismRepoBridge: (p) =>
          p.action === 'storage-health'
            ? { ok: true, totalMb: 512, mainCount: 10, subagentCount: 5, subagentMb: 100, warn: false, batches: [batches[0]] }
            : { ok: true, noRemote: true, branch: 'local' },
      };
      const lState = { ...settingsPanel.getDefaultSettingsPatch(), language: lang };
      mountSettings(lState, { isZh: () => lang === 'zh-CN' });
      await new Promise((r) => setTimeout(r, 10));
      const lSec = langDoc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.ok(lSec.querySelector('[data-ag-cs-storage-wb="1"]'));
      if (NON_CJK_2.includes(lang)) {
        const cleaned = stripAllowedProperNouns(lSec.textContent);
        assert.equal(CJK_RE.test(cleaned), false, `Settings panel (${lang}) leaked CJK: ${cleaned}`);
      }
    }
  } finally {
    restoreGlobals(saved);
  }
});

// ============================================================================
// 2. Windows Tray Quit, AV-Clean Archive Runtime, Job Object & Lock Safety
// ============================================================================

test('Windows tray graceful quit via loopback CDP Browser.close, target verification, timeout fail-closed, cdpPort sanitization, and banner contrast', async () => {
  const antigravityTargets = [{ id: 'ag-1', type: 'page', title: 'obsidian-prism - Antigravity', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/ag-1' }];
  const makeCdpFetch = (versionPayload = {}, listPayload = antigravityTargets, listOk = true) => async (url) => {
    if (url.endsWith('/json/version')) {
      return { ok: true, json: async () => ({ Browser: 'Chrome/132.0.0.0', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/abc-123', ...versionPayload }) };
    }
    if (url.endsWith('/json/list')) return { ok: listOk, json: async () => listPayload };
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  for (const badPort of [0, -1, 65536, 99999, '7530a', NaN, null, undefined]) {
    let called = false;
    const ok = await arch.requestCdpBrowserClose(badPort, { fetchImpl: async () => { called = true; return { ok: true, json: async () => ({}) }; } });
    assert.equal(ok, false);
    assert.equal(called, false);
  }

  for (const evilUrl of [
    'ws://evil.example:7530/devtools/browser/1',
    'wss://127.0.0.1:7530/devtools/browser/1',
    'ws://127.0.0.1:9999/devtools/browser/1',
    'ws://127.0.0.1:7530/devtools/page/1',
    'http://127.0.0.1:7530/devtools/browser/1',
  ]) {
    let wsCreated = false;
    const ok = await arch.requestCdpBrowserClose(7530, {
      fetchImpl: makeCdpFetch({ webSocketDebuggerUrl: evilUrl }),
      WebSocketCtor: class { constructor() { wsCreated = true; } },
    });
    assert.equal(ok, false);
    assert.equal(wsCreated, false);
  }

  const foreignListScenarios = [
    { label: 'Chrome', targets: [{ id: 'c1', type: 'page', title: 'Google', url: 'https://www.google.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/c1' }] },
    { label: 'Edge', version: { Browser: 'Edg/132.0.0.0', 'User-Agent': 'Mozilla/5.0 Edg/132.0.0.0' }, targets: [{ id: 'e1', type: 'page', title: 'New tab', url: 'edge://newtab/', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/e1' }] },
    { label: 'VS Code', targets: [{ id: 'v1', type: 'page', title: 'my-project - Visual Studio Code', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/v1' }] },
    { label: 'Generic Electron', targets: [{ id: 'g1', type: 'page', title: 'Discord', url: 'http://localhost:3000/app', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/g1' }] },
    { label: 'Empty list', targets: [] },
    { label: 'HTTP 500 list', targets: [], listOk: false },
  ];
  for (const sc of foreignListScenarios) {
    let wsCreated = false;
    const ok = await arch.requestCdpBrowserClose(7530, {
      fetchImpl: makeCdpFetch(sc.version || {}, sc.targets, sc.listOk !== false),
      WebSocketCtor: class { constructor() { wsCreated = true; } },
    });
    assert.equal(ok, false, sc.label);
    assert.equal(wsCreated, false, sc.label);
  }

  {
    let wsCreated = false;
    const mismatchOk = await arch.requestCdpBrowserClose(7530, {
      expectedBrowserWsPath: '/devtools/browser/expected-guid-111',
      fetchImpl: makeCdpFetch({ webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/other-guid-999' }),
      WebSocketCtor: class { constructor() { wsCreated = true; } },
    });
    assert.equal(mismatchOk, false);
    assert.equal(wsCreated, false);
  }

  const sentMessages = [];
  class MockAckWs {
    constructor(url) {
      this.url = url;
      this._listeners = new Map();
      queueMicrotask(() => this._emit('open'));
    }
    addEventListener(ev, fn) {
      if (!this._listeners.has(ev)) this._listeners.set(ev, []);
      this._listeners.get(ev).push(fn);
    }
    _emit(ev, arg) { for (const fn of this._listeners.get(ev) || []) fn(arg); }
    send(payload) {
      sentMessages.push(JSON.parse(payload));
      queueMicrotask(() => this._emit('message', { data: JSON.stringify({ id: 1, result: {} }) }));
    }
    close() {}
  }
  const ackOk = await arch.requestCdpBrowserClose(7530, {
    expectedBrowserWsPath: '/devtools/browser/abc-123',
    fetchImpl: makeCdpFetch({ webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/abc-123' }),
    WebSocketCtor: MockAckWs,
  });
  assert.equal(ackOk, true);
  assert.deepEqual(sentMessages, [{ id: 1, method: 'Browser.close' }]);

  class MockCloseOnQuitWs extends MockAckWs {
    send(payload) {
      sentMessages.push(JSON.parse(payload));
      queueMicrotask(() => this._emit('close'));
    }
  }
  const closeOk = await arch.requestCdpBrowserClose(7530, {
    fetchImpl: makeCdpFetch(
      { webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/browser/abc-456' },
      [{ id: 'sw1', type: 'iframe', title: 'Swarm', url: 'plugin://swarm--swarm_board-1/', webSocketDebuggerUrl: 'ws://127.0.0.1:7530/devtools/page/sw1' }]
    ),
    WebSocketCtor: MockCloseOnQuitWs,
  });
  assert.equal(closeOk, true);

  class MockHangingWs extends MockAckWs {
    send(payload) { sentMessages.push(JSON.parse(payload)); }
  }
  let unexpectedExecCalls = 0;
  const quitOnCdpTimeout = await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 7530, timeoutMs: 200, fetchImpl: makeCdpFetch(), WebSocketCtor: MockHangingWs,
    execFileSyncFn: () => { unexpectedExecCalls += 1; },
  });
  assert.equal(quitOnCdpTimeout, false);
  assert.equal(unexpectedExecCalls, 0);

  const cdpPortsTried = [];
  assert.equal(await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 7530, requestCdpClose: async (p) => { cdpPortsTried.push(p); return true; }, execFileSyncFn: () => { unexpectedExecCalls += 1; },
  }), true);
  assert.deepEqual(cdpPortsTried, [7530]);

  assert.equal(await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 7530, requestCdpClose: async (p) => { cdpPortsTried.push(p); return false; }, execFileSyncFn: () => { unexpectedExecCalls += 1; },
  }), false);

  const detailedNoCdp = await arch.requestGracefulHostQuit(1234, 'C:\\Antigravity\\Antigravity.exe', 'win32', {
    cdpPort: 0, detailed: true, execFileSyncFn: () => { unexpectedExecCalls += 1; },
  });
  assert.equal(detailedNoCdp.ok, false);
  assert.equal(detailedNoCdp.manualQuitRequired, true);
  assert.equal(detailedNoCdp.code, 'MANUAL_QUIT_REQUIRED');
  assert.equal(unexpectedExecCalls, 0);

  const tmpRoot = makeTempDir('ag-prism-win-tray-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    let capturedValid = null;
    let capturedInvalid = null;
    arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, cdpPort: 7530, cdpBrowserWsPath: '/devtools/browser/ok-guid', gracefulQuit: true, relaunch: true },
      { spawnHook: (arg) => { capturedValid = arg.payload; return { spawned: true, method: 'mock' }; } }
    );
    arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, cdpPort: 'evil:99999', cdpBrowserWsPath: '/devtools/page/evil\n', gracefulQuit: true, relaunch: true },
      { spawnHook: (arg) => { capturedInvalid = arg.payload; return { spawned: true, method: 'mock' }; } }
    );
    assert.equal(capturedValid.cdpPort, 7530);
    assert.equal(capturedValid.cdpBrowserWsPath, '/devtools/browser/ok-guid');
    assert.equal(capturedInvalid.cdpPort, 0);
    assert.equal(capturedInvalid.cdpBrowserWsPath, '');

    const quitTraceWin = [];
    let checksWin = 0;
    const seqOutWin = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 555, cdpPort: 7530, cdpBrowserWsPath: '/devtools/browser/ok-guid', gracefulQuit: true, relaunch: false, waitExitTimeoutMs: 600, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      {
        platform: 'win32', sleep: (ms) => new Promise((r) => setTimeout(r, ms)), checkRunning: () => (++checksWin < 8),
        requestGracefulQuit: async (pid, _exe, opts) => { quitTraceWin.push({ pid, cdpPort: opts?.cdpPort, expectedBrowserWsPath: opts?.expectedBrowserWsPath, attempt: opts?.attempt }); return true; },
        archiveFn: () => ({ ok: true, movedCount: 0, movedMb: 0 }),
      }
    );
    assert.equal(seqOutWin.ok, true);
    assert.equal(quitTraceWin[0].cdpPort, 7530);
    assert.equal(quitTraceWin[0].expectedBrowserWsPath, '/devtools/browser/ok-guid');
    if (quitTraceWin.length > 1) {
      assert.equal(quitTraceWin[1].cdpPort, 7530);
      assert.equal(quitTraceWin[1].expectedBrowserWsPath, '/devtools/browser/ok-guid');
    }

    const quitTraceMac = [];
    let checksMac = 0;
    const seqOutMac = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 556, cdpPort: 7530, cdpBrowserWsPath: '/devtools/browser/ok-guid', gracefulQuit: true, relaunch: false, waitExitTimeoutMs: 600, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      {
        platform: 'darwin', sleep: (ms) => new Promise((r) => setTimeout(r, ms)), checkRunning: () => (++checksMac < 8),
        requestGracefulQuit: async (pid, _exe, opts) => { quitTraceMac.push({ pid, cdpPort: opts?.cdpPort, attempt: opts?.attempt }); return true; },
        archiveFn: () => ({ ok: true, movedCount: 0, movedMb: 0 }),
      }
    );
    assert.equal(seqOutMac.ok, true);
    if (quitTraceMac.length > 1) assert.equal(quitTraceMac[1].cdpPort, 0);

    const manualQuitRes = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, hostPid: 557, cdpPort: 0, gracefulQuit: true, relaunch: true, waitExitTimeoutMs: 500, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      { platform: 'win32', sleep: async () => {}, checkRunning: () => true, requestGracefulQuit: async () => false, launchHost: async () => { throw new Error('must not relaunch'); } }
    );
    assert.equal(manualQuitRes.ok, false);
    assert.equal(manualQuitRes.code, 'MANUAL_QUIT_REQUIRED');
    assert.equal(manualQuitRes.manualQuitRequired, true);
    assert.equal(manualQuitRes.relaunched, false);

    const daemon = new PrismDaemon({ rootDir: ROOT, storageGuardStatePath: path.join(tmpRoot, 'guard.json'), enableStorageGuardTimer: false, enableAutoUpdateTimer: false, silent: true });
    let daemonPayload = null;
    const schedRes = await daemon.executeRepoAction({
      action: 'archive-and-restart', confirm: true,
      _testOverrides: {
        convDir, archiveDir, cdpPort: 17530, skipUsageSnapshot: true,
        checkIdle: async () => ({ idle: true }),
        detectHost: async () => ({ pid: 8888, exePath: 'C:\\Antigravity\\Antigravity.exe' }),
        spawnHook: (arg) => { daemonPayload = arg.payload; return { spawned: true, method: 'mock' }; },
      },
    });
    assert.equal(schedRes.ok, true);
    assert.equal(daemonPayload.cdpPort, 17530);
    daemon.browserPort = 27530;
    assert.equal(daemon._resolveCdpQuitTarget(null).cdpPort, 27530);
    await daemon.stop(false, { skipAutoArchive: true });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const bannerExpr = buildStorageGuardBannerExpression({ copy: {} });
  const bannerSrc = fs.readFileSync(path.join(ROOT, 'sidecars', 'daemon', 'storage-guard-ui.mjs'), 'utf8');
  assert.equal(bannerExpr.includes('html:not(.dark)'), false);
  assert.equal(bannerSrc.includes('html:not(.dark)'), false);
  assert.ok(bannerSrc.includes('html[data-ag-cs-theme="light"]'));
  assert.ok(bannerSrc.includes('html>body:is(.theme-light,.light-theme,.light)'));
  assert.ok(bannerExpr.includes('html\\u003ebody:is(.theme-light,.light-theme,.light)'));
});

test('Windows AV-clean archive runtime: pure Node detached spawn, reg.exe launchHostWithCdpFlag, atomic app_storage.json suspend/restore with 3x retry & symlink guard', async () => {
  const tmpRoot = makeTempDir('ag-prism-win-nops-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    const fakeNode = path.join(tmpRoot, 'node.exe');
    const fakeElectron = path.join(tmpRoot, 'Antigravity.exe');
    const fakeScript = path.join(tmpRoot, 'conversation-archive.mjs');
    fs.mkdirSync(convDir, { recursive: true });
    fs.writeFileSync(fakeNode, 'stub', 'utf8');
    fs.writeFileSync(fakeElectron, 'stub', 'utf8');
    fs.writeFileSync(fakeScript, '// stub\n', 'utf8');

    const spawnCalls = [];
    const makeMockSpawn = (pidStart) => {
      let nextPid = pidStart;
      return (bin, args, opts) => {
        const rec = { bin, args, opts, unrefCalled: false, errorBound: false };
        spawnCalls.push(rec);
        return { pid: nextPid++, on(ev) { if (ev === 'error') rec.errorBound = true; }, unref() { rec.unrefCalled = true; } };
      };
    };

    const standaloneRes = arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, cdpPort: 7530, gracefulQuit: true, relaunch: true },
      { platform: 'win32', nodeExecPath: fakeNode, scriptPath: fakeScript, env: { PATH: 'C:\\Windows\\System32', ELECTRON_RUN_AS_NODE: '1' }, spawnFn: makeMockSpawn(4100) }
    );
    assert.equal(standaloneRes.spawned, true);
    assert.equal(standaloneRes.method, 'detached-spawn');
    assert.equal(standaloneRes.useElectronAsNode, false);
    assert.equal(standaloneRes.pid, 4100);
    assert.equal(spawnCalls[0].bin, path.resolve(fakeNode));
    assert.equal(spawnCalls[0].args[0], path.resolve(fakeScript));
    assert.ok(spawnCalls[0].args[1].startsWith('--run-task='));
    assert.equal(spawnCalls[0].opts.detached, true);
    assert.equal(spawnCalls[0].opts.windowsHide, true);
    assert.equal(spawnCalls[0].opts.stdio, 'ignore');
    assert.equal(spawnCalls[0].opts.cwd, os.tmpdir());
    assert.equal(spawnCalls[0].opts.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(spawnCalls[0].unrefCalled, true);

    const electronRes = arch.spawnDetachedArchiveTask(
      { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true },
      { platform: 'win32', nodeExecPath: fakeElectron, scriptPath: fakeScript, whichSync: () => '', existsSync: (p) => path.resolve(p) === path.resolve(fakeElectron), env: { PATH: 'C:\\Windows\\System32' }, spawnFn: makeMockSpawn(4200) }
    );
    assert.equal(electronRes.spawned, true);
    assert.equal(electronRes.useElectronAsNode, true);
    assert.equal(spawnCalls[1].bin, path.resolve(fakeElectron));
    assert.equal(spawnCalls[1].opts.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(spawnCalls[1].unrefCalled, true);

    const regQueries = [];
    const hostSpawns = [];
    assert.equal(arch.launchHostWithCdpFlag(fakeElectron, 'win32', {
      env: { PATH: 'C:\\Windows\\System32', ELECTRON_RUN_AS_NODE: '1' },
      existsSync: () => true,
      execFileSyncFn: (bin, args, opts) => {
        regQueries.push({ bin, args, opts });
        return '\r\nHKEY_CURRENT_USER\\Environment\r\n    GOMEMLIMIT    REG_SZ    3GiB\r\n';
      },
      spawnFn: (bin, args, opts) => {
        const rec = { bin, args, opts, unrefCalled: false };
        hostSpawns.push(rec);
        return { pid: 5100, on() {}, unref() { rec.unrefCalled = true; } };
      },
    }), true);
    assert.equal(regQueries[0].bin, 'reg.exe');
    assert.deepEqual(regQueries[0].args, ['query', 'HKCU\\Environment', '/v', 'GOMEMLIMIT']);
    assert.equal(hostSpawns[0].bin, fakeElectron);
    assert.deepEqual(hostSpawns[0].args, ['--remote-debugging-port=0']);
    assert.equal(hostSpawns[0].opts.detached, true);
    assert.equal(hostSpawns[0].opts.windowsHide, false);
    assert.equal(hostSpawns[0].opts.env.GOMEMLIMIT, '3GiB');
    assert.equal(hostSpawns[0].opts.env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(hostSpawns[0].unrefCalled, true);

    assert.equal(arch.launchHostWithCdpFlag(fakeElectron, 'win32', {
      env: { PATH: 'C:\\Windows\\System32', GOMEMLIMIT: '2GiB' },
      existsSync: () => true,
      execFileSyncFn: () => { const err = new Error('not found'); err.status = 1; throw err; },
      spawnFn: (bin, args, opts) => { hostSpawns.push({ bin, args, opts }); return { pid: 5101, on() {}, unref() {} }; },
    }), true);
    assert.equal(hostSpawns[1].opts.env.GOMEMLIMIT, undefined);

    const appStorageFile = path.join(tmpRoot, 'app_storage.json');
    fs.writeFileSync(appStorageFile, JSON.stringify({ runInBackground: 'true', keepComputerAwake: 'true', auxPaneWidth: '30' }, null, 2) + '\n', 'utf8');
    const guard = arch.suspendWindowsRunInBackgroundForQuit(appStorageFile, { platform: 'win32' });
    assert.equal(guard.suspended, true);
    assert.equal(JSON.parse(fs.readFileSync(appStorageFile, 'utf8')).runInBackground, 'false');
    assert.equal(fs.readdirSync(tmpRoot).some((f) => f.includes('.tmp.')), false);

    fs.writeFileSync(appStorageFile, JSON.stringify({ runInBackground: 'false', keepComputerAwake: 'true', auxPaneWidth: '42.5', lastTab: 'chat-9' }, null, 2) + '\n', 'utf8');
    assert.equal(arch.suspendWindowsRunInBackgroundForQuit(appStorageFile, { platform: 'win32' }).suspended, false);
    assert.equal(await guard.restore({ retries: 3, retryDelayMs: 0, sleepFn: async () => {} }), true);
    const afterRestore = JSON.parse(fs.readFileSync(appStorageFile, 'utf8'));
    assert.equal(afterRestore.runInBackground, 'true');
    assert.equal(afterRestore.auxPaneWidth, '42.5');
    assert.equal(afterRestore.lastTab, 'chat-9');

    const retryStorageFile = path.join(tmpRoot, 'app_storage_retry.json');
    fs.writeFileSync(retryStorageFile, JSON.stringify({ runInBackground: 'true', keep: '1' }) + '\n', 'utf8');
    let writeAttempts = 0;
    let restoreSleepCount = 0;
    const busyGuard = arch.suspendWindowsRunInBackgroundForQuit(retryStorageFile, {
      platform: 'win32',
      writeAtomicFn: (fp, txt) => {
        writeAttempts += 1;
        if (writeAttempts === 2 || writeAttempts === 3) { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; }
        fs.writeFileSync(fp, txt, 'utf8');
      },
    });
    assert.equal(busyGuard.suspended, true);
    assert.equal(await busyGuard.restore({ retries: 3, retryDelayMs: 10, sleepFn: async () => { restoreSleepCount += 1; } }), true);
    assert.equal(restoreSleepCount, 2);
    assert.equal(JSON.parse(fs.readFileSync(retryStorageFile, 'utf8')).runInBackground, 'true');

    const outsideDir = path.join(tmpRoot, 'outside');
    fs.mkdirSync(outsideDir, { recursive: true });
    const victimStorage = path.join(outsideDir, 'victim_storage.json');
    fs.writeFileSync(victimStorage, JSON.stringify({ runInBackground: 'true', secret: 'keep' }) + '\n', 'utf8');
    const linkedStorage = path.join(tmpRoot, 'linked_app_storage.json');
    let linkOk = false;
    try { fs.symlinkSync(victimStorage, linkedStorage, 'file'); linkOk = true; } catch {}
    if (linkOk) {
      assert.equal(arch.suspendWindowsRunInBackgroundForQuit(linkedStorage, { platform: 'win32' }).suspended, false);
      assert.equal(JSON.parse(fs.readFileSync(victimStorage, 'utf8')).runInBackground, 'true');
    }

    const seqStorage = path.join(tmpRoot, 'seq_app_storage.json');
    fs.writeFileSync(seqStorage, JSON.stringify({ runInBackground: 'true', theme: 'obsidian' }) + '\n', 'utf8');
    let observedDuringQuit = '';
    let observedBeforeLaunch = '';
    let runningSeq = true;
    const seqWithStorage = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, appStoragePath: seqStorage, cdpPort: 7530, gracefulQuit: true, relaunch: true, settleMs: 0, recheckGapMs: 0, relaunchDelayMs: 0 },
      {
        platform: 'win32', sleep: async () => {}, checkRunning: () => runningSeq,
        requestGracefulQuit: async () => {
          observedDuringQuit = JSON.parse(fs.readFileSync(seqStorage, 'utf8')).runInBackground;
          const cur = JSON.parse(fs.readFileSync(seqStorage, 'utf8'));
          cur.savedOnQuit = 'yes';
          fs.writeFileSync(seqStorage, JSON.stringify(cur) + '\n', 'utf8');
          runningSeq = false;
          return true;
        },
        archiveFn: () => ({ ok: true, movedCount: 0, movedMb: 0 }),
        launchHost: async () => { observedBeforeLaunch = JSON.parse(fs.readFileSync(seqStorage, 'utf8')).runInBackground; return true; },
      }
    );
    assert.equal(seqWithStorage.ok, true);
    assert.equal(observedDuringQuit, 'false');
    assert.equal(observedBeforeLaunch, 'true');
    assert.equal(JSON.parse(fs.readFileSync(seqStorage, 'utf8')).savedOnQuit, 'yes');

    const timeoutStorage = path.join(tmpRoot, 'timeout_app_storage.json');
    fs.writeFileSync(timeoutStorage, JSON.stringify({ runInBackground: 'true' }) + '\n', 'utf8');
    const timeoutWithStorage = await arch.executeArchiveTaskSequence(
      { action: 'archive-and-restart', convDir, archiveDir, appStoragePath: timeoutStorage, cdpPort: 7530, gracefulQuit: true, relaunch: false, waitExitTimeoutMs: 500, pollMs: 50, settleMs: 0, recheckGapMs: 0 },
      { platform: 'win32', sleep: async () => {}, checkRunning: () => true, requestGracefulQuit: async () => true }
    );
    assert.equal(timeoutWithStorage.ok, false);
    assert.equal(timeoutWithStorage.code, 'HOST_EXIT_TIMEOUT');
    assert.equal(JSON.parse(fs.readFileSync(timeoutStorage, 'utf8')).runInBackground, 'true');

    // Module-specific patterns not covered by repo-wide Law 7c gate
    for (const rel of ['sidecars/daemon/conversation-archive.mjs', 'sidecars/daemon/gomemlimit-service.mjs']) {
      const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      for (const re of [/\bpowershell(?:\.exe)?\b/i, /\bSIGKILL\b/i, /\bTerminateProcess\b/i, /app\.asar/i, /(?:fetchTimer|timer)\.unref\s*\(/i]) {
        assert.equal(re.test(txt), false, `${rel} must not match ${re}`);
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('isWindowsHostSidecarJobObject cross-platform detection and watcherRequired propagation', async () => {
  assert.equal(isWindowsHostSidecarJobObject({ platform: 'win32', execPath: 'C:\\Users\\test\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe', execArgv: [] }), true);
  assert.equal(isWindowsHostSidecarJobObject({ platform: 'win32', execPath: 'D:\\Apps\\agy.exe', execArgv: [] }), true);
  assert.equal(isWindowsHostSidecarJobObject({ platform: 'win32', execPath: 'C:\\Program Files\\nodejs\\node.exe', execArgv: ['--import=file:///C:/Users/test/.gemini/antigravity/lib/node_modules/sidecar_sdk/register_loader.js'] }), true);
  assert.equal(isWindowsHostSidecarJobObject({ platform: 'win32', execPath: 'C:\\Program Files\\nodejs\\node.exe', execArgv: [] }), false);
  assert.equal(isWindowsHostSidecarJobObject({ platform: 'linux', execPath: '/opt/Antigravity/antigravity', execArgv: ['--import=sidecar_sdk/register_loader.js'] }), false);
  assert.equal(isWindowsHostSidecarJobObject({ platform: 'darwin', execPath: '/Applications/Antigravity.app/Contents/MacOS/Antigravity', execArgv: ['--import=sidecar_sdk/register_loader.js'] }), false);

  const tmpRoot = makeTempDir('prism-win32-watcher-required-');
  const convDir = path.join(tmpRoot, 'conversations');
  const archiveDir = path.join(tmpRoot, 'conversations_archive');
  const batchDir = path.join(archiveDir, 'batch-2026-11-29T00-00-00-abcd1234');
  fs.mkdirSync(convDir, { recursive: true });
  fs.mkdirSync(batchDir, { recursive: true });
  fs.writeFileSync(path.join(batchDir, 'manifest.json'), JSON.stringify({ schema: 1, batchName: 'batch-2026-11-29T00-00-00-abcd1234', moved: [] }), 'utf8');

  try {
    let spawnCalled = 0;
    const fakeArch = { ...arch, spawnDetachedArchiveTask: () => { spawnCalled += 1; return { spawned: true, method: 'detached-spawn' }; } };
    for (const loc of ['en', 'zh-CN', 'tr']) {
      const res = scheduleOfflineArchiveTask(
        { rootDir: ROOT }, fakeArch,
        { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true, lang: loc },
        { platform: 'win32', watcherAlive: false, inHostJobObject: true }
      );
      assert.equal(res.spawned, false);
      assert.equal(res.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
      assert.equal(res.method, 'watcher-required');
      assert.equal(res.watcherRequired, true);
      assert.equal(res.error, storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', loc));
    }
    assert.equal(spawnCalled, 0);

    const resWatcher = scheduleOfflineArchiveTask(
      { rootDir: ROOT }, fakeArch,
      { action: 'archive-and-restart', convDir, archiveDir, gracefulQuit: true, relaunch: true },
      { platform: 'win32', watcherAlive: true, inHostJobObject: true }
    );
    assert.equal(resWatcher.spawned, true);
    assert.equal(resWatcher.method, 'watcher-handoff');
    arch.clearPendingArchiveTask(archiveDir);
    arch.clearActiveArchiveTask(archiveDir);

    const fakeUpd = {
      rootDir: ROOT,
      getCdp: () => ({ readConfig: () => ({ language: 'tr' }) }),
      getBrowserPort: () => 0,
      getOverridePort: () => 0,
      getPortFile: () => '',
      invalidateStorageHealthCache: () => {},
      telemetry: { flushUsageDiskCache: () => {} },
      _storageGuardStateFile: path.join(tmpRoot, 'sg-state.json'),
    };
    const restoreRes = await handleRestoreArchiveAction(
      fakeUpd, { confirm: true, batchName: 'latest', lang: 'tr' },
      { convDir, archiveDir, forceBusy: true, platform: 'win32', watcherAlive: false, execPath: 'C:\\Users\\test\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe', execArgv: [], detectHost: async () => ({ pid: 0, exePath: '' }) }
    );
    assert.equal(restoreRes.ok, false);
    assert.equal(restoreRes.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(restoreRes.watcherRequired, true);
    assert.equal(restoreRes.error, storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', 'tr'));

    const archiveActionRes = await handleStorageAction(
      fakeUpd, 'archive-and-restart',
      { convDir, archiveDir, forceBusy: true, skipUsageSnapshot: true, summaries: new Map(), lsMemoryMb: 0, platform: 'win32', watcherAlive: false, execPath: 'C:\\Users\\test\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe', execArgv: [], detectHost: async () => ({ pid: 0, exePath: '' }) },
      { confirm: true, lang: 'zh-CN' }
    );
    assert.equal(archiveActionRes.ok, false);
    assert.equal(archiveActionRes.code, 'WATCHER_REQUIRED_WIN32_SIDECAR');
    assert.equal(archiveActionRes.watcherRequired, true);
    assert.equal(archiveActionRes.error, storageMsgs.getStorageMessage('watcherRequiredWin32Sidecar', 'zh-CN'));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('N4 archive lock prevents Windows PID-reuse permanent deadlock via TTL and process image verification', async () => {
  const tmpRoot = makeTempDir('ag-prism-n4-lock-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });

    assert.equal(arch.isArchiveOwnerProcessAlive(4321, { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'node.exe' }), true);
    assert.equal(arch.isArchiveOwnerProcessAlive(4321, { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'Antigravity.exe' }), true);
    assert.equal(arch.isArchiveOwnerProcessAlive(4321, { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'NVIDIA Overlay.exe' }), false);

    const activePath = path.join(archiveDir, '.archive-task-active.json');
    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    const reusedRes = arch.inspectActiveArchiveTask(archiveDir, { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'NVIDIA Overlay.exe' });
    assert.equal(reusedRes.active, false);
    assert.equal(reusedRes.reason, 'pid_dead_or_reused');
    assert.equal(reusedRes.cleaned, true);
    assert.equal(fs.existsSync(activePath), false);

    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    const rawActive = JSON.parse(fs.readFileSync(activePath, 'utf8'));
    rawActive.startedAt = new Date(Date.now() - arch.ARCHIVE_LOCK_TTL_MS - 5000).toISOString();
    fs.writeFileSync(activePath, JSON.stringify(rawActive), 'utf8');
    const expiredRes = arch.inspectActiveArchiveTask(archiveDir, { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'node.exe' });
    assert.equal(expiredRes.active, false);
    assert.equal(expiredRes.reason, 'ttl_expired');
    assert.equal(expiredRes.cleaned, true);
    assert.equal(fs.existsSync(activePath), false);

    const subId = '11111111-2222-4333-8444-555555555555';
    const subDbPath = path.join(convDir, `${subId}.db`);
    fs.writeFileSync(subDbPath, 'sqlite-mock', 'utf8');
    const oldDate = new Date(Date.now() - 5 * 3600 * 1000);
    fs.utimesSync(subDbPath, oldDate, oldDate);
    arch.saveCatalogIndex(archiveDir, { [subId]: { stepCount: 1, lastModifiedTime: oldDate.toISOString(), subagent: true, parentId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' } });
    const dotLockPath = path.join(archiveDir, '.archive.lock');
    fs.writeFileSync(dotLockPath, JSON.stringify({ pid: 9876, startedAt: new Date().toISOString() }), 'utf8');
    const archiveRes = arch.archiveConversations({
      convDir, archiveDir, mode: 'subagents', subagentMaxAgeHours: 2, checkRunning: () => false,
      lockOpts: { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'NVIDIA Overlay.exe' },
    });
    assert.equal(archiveRes.ok, true);
    assert.equal(archiveRes.movedCount, 1);
    assert.equal(fs.existsSync(dotLockPath), false);

    const fakeUpd = {
      rootDir: ROOT, _storageGuardStateFile: path.join(tmpRoot, 'guard.json'), _archiveActionInFlight: false, _archiveScheduledAt: 0,
      getCdp: () => ({ readConfig: () => ({}) }), getSessions: () => new Map(),
      telemetry: { getWarmReaderSummaries: () => ({}), getDiscoveredSubagents: () => new Map(), getStoreSessions: () => new Map(), flushUsageDiskCache: () => {} },
      invalidateStorageHealthCache: () => {},
    };
    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    const unblockedRes = await handleStorageAction(
      fakeUpd, 'archive-and-restart',
      { convDir, archiveDir, forceBusy: true, skipUsageSnapshot: true, summaries: new Map(), lsMemoryMb: 0, activeLockCheckOpts: { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'NVIDIA Overlay.exe' }, detectHost: async () => ({ pid: 0, exePath: '' }), spawnHook: () => ({ spawned: true, method: 'mock-spawn' }) },
      { confirm: true, lang: 'en' }
    );
    assert.equal(unblockedRes.ok, true);
    assert.equal(fs.existsSync(activePath), false);

    arch.writeActiveArchiveTask(archiveDir, { action: 'archive-and-restart', pid: 4321 });
    const blockedRes = await handleStorageAction(
      fakeUpd, 'archive-and-restart',
      { convDir, archiveDir, activeLockCheckOpts: { platform: 'win32', isPidAliveFn: () => true, queryImageNameFn: () => 'node.exe' } },
      { confirm: true, lang: 'en' }
    );
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.code, 'ARCHIVE_IN_PROGRESS');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. Storage Guard Disable Policy & Card Schema
// ============================================================================

test('storageGuard=off permanently suppresses reminders, banner exposes disable action, and 4-locale policy copy is complete', async () => {
  const upd = { isRunning: () => true, getCdp: () => ({ readConfig: () => ({ storageGuard: 'off' }) }) };
  assert.deepEqual(await checkStorageGuardAndNotify(upd, { storageGuard: 'off' }), { shown: false, reason: 'disabled' });

  const expr = buildStorageGuardBannerExpression({ copy: { disableGuardBtn: '不再提醒' } });
  assert.ok(expr.includes('disable-guard'));
  assert.ok(expr.includes('storage-guard-mode'));

  assert.ok(cdp.CONFIG_SCHEMA.storageGuard && settingsPanel.PRISM_SETTINGS_SCHEMA.storageGuard);
  const keys = ['storageCardTitle', 'setStoragePolicyTitle', 'setStoragePolicyDesc', 'optStorageOff', 'optStorageRemind', 'optStorageAuto', 'storageAdvTitle', 'storageGuardDisableBtn', 'storageGuardDisabledMsg'];
  for (const loc of SUPPORTED_4) {
    const s = i18nLocales.getUiStrings(loc);
    for (const k of keys) {
      assert.ok(typeof s[k] === 'string' && s[k].trim().length > 0, `Missing ${k} for ${loc}`);
      if (NON_CJK_2.includes(loc)) assert.equal(CJK_RE.test(s[k]), false);
    }
  }
});

// ============================================================================
// 4. Uninstall, Purge-Data, Redline Safety & Storage LRU Caps
// ============================================================================

test('tools/install-plugin.cjs default uninstall backs up & restores config.json, and --purge-data cleans telemetry/thought/sidebar while sparing redline dirs', async () => {
  const rootTmp = makeTempDir('prism-u1-');
  try {
    const geminiDir = path.join(rootTmp, '.gemini');
    const hostConfigDir = path.join(geminiDir, 'config');
    const targetDir = path.join(hostConfigDir, 'plugins', 'obsidian-prism');
    const telemetryDir = path.join(geminiDir, 'antigravity', 'sidecar_data', 'obsidian-prism', 'telemetry');
    const convArchiveDir = path.join(geminiDir, 'antigravity', 'conversations_archive');
    const sparkDir = path.join(rootTmp, 'Documents', 'Antigravity-Spark');
    const knowledgeDir = path.join(geminiDir, 'antigravity', 'prism-knowledge-space');

    for (const d of [hostConfigDir, path.join(telemetryDir, 'history-v1'), convArchiveDir, sparkDir, knowledgeDir]) {
      fs.mkdirSync(d, { recursive: true });
    }
    fs.writeFileSync(path.join(telemetryDir, 'history-v1', 'sample.json'), '{"ok":true}\n');
    fs.writeFileSync(path.join(convArchiveDir, 'archive-keep.txt'), 'keep-archive');
    fs.writeFileSync(path.join(sparkDir, 'spark-keep.txt'), 'keep-spark');
    fs.writeFileSync(path.join(knowledgeDir, 'knowledge-keep.txt'), 'keep-knowledge');

    const thoughtCfg = path.join(hostConfigDir, 'obsidian-prism-thought.json');
    const thoughtCache = path.join(hostConfigDir, 'obsidian-prism-thought-cache.json');
    const usageRollupCache = path.join(hostConfigDir, 'obsidian-prism-usage-rollup-cache.json');
    const sidebarCfg = path.join(hostConfigDir, 'obsidian-prism-sidebar.json');
    const sidebarLock = path.join(hostConfigDir, 'obsidian-prism-sidebar.json.lock');
    const sidebarBak = path.join(hostConfigDir, 'obsidian-prism-sidebar.json.v1.12345.bak');
    const wallpaperCfg = path.join(hostConfigDir, 'obsidian-prism-wallpaper.json');

    fs.writeFileSync(thoughtCfg, JSON.stringify({ apiKey: 'sk-test-secret' }));
    fs.writeFileSync(thoughtCache, '{"c":1}');
    fs.writeFileSync(usageRollupCache, '{"version":2,"scopes":{"local":{}}}');
    fs.writeFileSync(sidebarCfg, '{"folders":[]}');
    fs.writeFileSync(sidebarLock, 'lock');
    fs.writeFileSync(sidebarBak, '{"folders":[]}');
    fs.writeFileSync(wallpaperCfg, '{"enabled":true}');

    const installRes = await installTool.installPlugin({ sourceDir: ROOT, targetDir, hostConfigDir, startDaemon: false, syncShortcuts: false });
    assert.equal(installRes.ok, true);
    const cfgPath = path.join(targetDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ palette: 'warm', motionLevel: 'subtle', language: 'en' }, null, 2));

    const un1 = await installTool.uninstallPlugin({ targetDir, hostConfigDir, telemetryDir, noCdp: true, syncShortcuts: false, purgeData: false });
    assert.equal(un1.ok, true);
    assert.equal(un1.purgeData, false);
    assert.equal(fs.existsSync(cfgPath), true);
    assert.equal(fs.existsSync(path.join(targetDir, 'plugin.json')), false);
    const backupPath = path.join(hostConfigDir, 'obsidian-prism-config.backup.json');
    assert.equal(fs.existsSync(backupPath), true);
    assert.equal(JSON.parse(fs.readFileSync(backupPath, 'utf8')).palette, 'warm');
    for (const keep of [thoughtCfg, usageRollupCache, sidebarCfg, wallpaperCfg, telemetryDir]) {
      assert.equal(fs.existsSync(keep), true);
    }

    fs.unlinkSync(cfgPath); // Exercise explicit backup recovery after the user removes the preserved copy.
    const installRes2 = await installTool.installPlugin({ sourceDir: ROOT, targetDir, hostConfigDir, startDaemon: false, syncShortcuts: false });
    assert.equal(installRes2.restoredFromBackup, true);
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).palette, 'warm');

    assert.equal(installTool.parseCliArgs(['node', 'install-plugin.cjs', '--uninstall', '--purge-data']).purgeData, true);
    assert.equal(installTool.parseCliArgs(['node', 'install-plugin.cjs', '--uninstall']).purgeData, false);
    assert.equal(installTool.parseCliArgs(['node', 'install-plugin.cjs', '--help']).action, 'help');
    assert.equal(installTool.parseCliArgs(['node', 'install-plugin.cjs', '--bogus-flag']).action, 'unknown');

    const un2 = await installTool.uninstallPlugin({ targetDir, hostConfigDir, telemetryDir, noCdp: true, syncShortcuts: false, purgeData: true });
    assert.equal(un2.ok, true);
    assert.equal(un2.purgeData, true);
    for (const gone of [targetDir, backupPath, thoughtCfg, thoughtCache, usageRollupCache, sidebarCfg, sidebarLock, sidebarBak, wallpaperCfg, telemetryDir]) {
      assert.equal(fs.existsSync(gone), false);
    }
    assert.equal(fs.readFileSync(path.join(convArchiveDir, 'archive-keep.txt'), 'utf8'), 'keep-archive');
    assert.equal(fs.readFileSync(path.join(sparkDir, 'spark-keep.txt'), 'utf8'), 'keep-spark');
    assert.equal(fs.readFileSync(path.join(knowledgeDir, 'knowledge-keep.txt'), 'utf8'), 'keep-knowledge');
  } finally {
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
});

test('Redline subdirectories and hijacked AG_PRISM_TELEMETRY_DIR / PRISM_USAGE_CACHE_PATH are refused during --purge-data, and legacy sibling is cleaned', async () => {
  const rootTmp = makeTempDir('prism-u1-sec-');
  const prevEnv = process.env.AG_PRISM_TELEMETRY_DIR;
  const prevUsageEnv = process.env.PRISM_USAGE_CACHE_PATH;
  try {
    const geminiDir = path.join(rootTmp, '.gemini');
    const hostConfigDir = path.join(geminiDir, 'config');
    const targetDir = path.join(hostConfigDir, 'plugins', 'obsidian-prism');
    const legacyDir = path.join(hostConfigDir, 'plugins', 'antigravity-prism');
    const convSubdir = path.join(geminiDir, 'antigravity', 'conversations_archive', '2026');
    const knowledgeSubdir = path.join(geminiDir, 'antigravity', 'prism-knowledge-space', 'notes');
    const sparkSubdir = path.join(rootTmp, 'Documents', 'Antigravity-Spark', 'drafts');
    const evilWorkspace = path.join(rootTmp, 'evil-user-workspace');

    for (const d of [hostConfigDir, targetDir, legacyDir, convSubdir, knowledgeSubdir, sparkSubdir, evilWorkspace]) {
      fs.mkdirSync(d, { recursive: true });
    }
    fs.writeFileSync(path.join(convSubdir, 'keep.txt'), 'archive-2026');
    fs.writeFileSync(path.join(knowledgeSubdir, 'keep.txt'), 'knowledge-notes');
    fs.writeFileSync(path.join(sparkSubdir, 'keep.txt'), 'spark-drafts');
    fs.writeFileSync(path.join(evilWorkspace, 'secret.txt'), 'workspace-file');
    fs.writeFileSync(path.join(legacyDir, 'stale.txt'), 'legacy');

    assert.equal(installTool.isProtectedUserDataPath(convSubdir), true);
    assert.equal(installTool.isProtectedUserDataPath(knowledgeSubdir), true);
    assert.equal(installTool.isProtectedUserDataPath(sparkSubdir), true);
    await assert.rejects(() => installTool.uninstallPlugin({ targetDir: convSubdir, noCdp: true, syncShortcuts: false }), /protected/i);
    await assert.rejects(() => installTool.uninstallPlugin({ targetDir: sparkSubdir, noCdp: true, syncShortcuts: false }), /protected/i);

    process.env.AG_PRISM_TELEMETRY_DIR = evilWorkspace;
    assert.equal(installTool.resolveTelemetryDir(hostConfigDir), null);

    const un = await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: true });
    assert.equal(un.ok, true);
    assert.equal(un.cleanedLegacyPluginDir, true);
    assert.equal(fs.existsSync(legacyDir), false);
    assert.equal(fs.readFileSync(path.join(evilWorkspace, 'secret.txt'), 'utf8'), 'workspace-file');
    assert.equal(fs.readFileSync(path.join(convSubdir, 'keep.txt'), 'utf8'), 'archive-2026');
    assert.equal(fs.readFileSync(path.join(knowledgeSubdir, 'keep.txt'), 'utf8'), 'knowledge-notes');
    assert.equal(fs.readFileSync(path.join(sparkSubdir, 'keep.txt'), 'utf8'), 'spark-drafts');

    const validTel = path.join(rootTmp, 'obsidian-prism', 'telemetry');
    fs.mkdirSync(validTel, { recursive: true });
    process.env.AG_PRISM_TELEMETRY_DIR = validTel;
    assert.equal(installTool.resolveTelemetryDir(hostConfigDir), path.resolve(validTel));

    const safeUsageOverride = path.join(rootTmp, 'usage-override', 'obsidian-prism-usage-rollup-cache.json');
    const hijackedUsageFile = path.join(evilWorkspace, 'not-usage-cache.json');
    const redlineUsageFile = path.join(convSubdir, 'obsidian-prism-usage-rollup-cache.json');
    fs.mkdirSync(path.dirname(safeUsageOverride), { recursive: true });
    fs.writeFileSync(safeUsageOverride, '{"version":2,"scopes":{"ssh:box":{}}}');
    fs.writeFileSync(hijackedUsageFile, '{"keep":true}');
    fs.writeFileSync(redlineUsageFile, '{"archive":true}');

    process.env.PRISM_USAGE_CACHE_PATH = safeUsageOverride;
    await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: true });
    assert.equal(fs.existsSync(safeUsageOverride), false);

    for (const dangerous of [hijackedUsageFile, redlineUsageFile]) {
      process.env.PRISM_USAGE_CACHE_PATH = dangerous;
      await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: true });
    }
    assert.equal(fs.existsSync(hijackedUsageFile), true);
    assert.equal(fs.existsSync(redlineUsageFile), true);
  } finally {
    if (prevEnv === undefined) delete process.env.AG_PRISM_TELEMETRY_DIR;
    else process.env.AG_PRISM_TELEMETRY_DIR = prevEnv;
    if (prevUsageEnv === undefined) delete process.env.PRISM_USAGE_CACHE_PATH;
    else process.env.PRISM_USAGE_CACHE_PATH = prevUsageEnv;
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
});

test('PrismDaemon executeRepoAction uninstall enforces confirm:true, symlink check, detached installer/uninstall-runner.mjs, and redline guard', async () => {
  const tmpDir = makeTempDir('prism-u2-');
  try {
    const fakeInstaller = path.join(tmpDir, 'obsidian-prism-installer.exe');
    fs.writeFileSync(fakeInstaller, 'MZ-mock');
    const daemon = new PrismDaemon({ rootDir: ROOT });

    const denied = await daemon.executeRepoAction({ action: 'uninstall', purgeData: true });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, 'confirmation_required');

    const symDenied = await daemon.executeRepoAction({
      action: 'uninstall', confirm: true,
      _testOverrides: { installerPath: fakeInstaller, lstatSync: () => ({ isSymbolicLink: () => true, isFile: () => false }) },
    });
    assert.equal(symDenied.ok, false);
    assert.equal(symDenied.error, 'refused_symlink_installer');

    const spawns = [];
    let unrefCalled = 0;
    let stopCalled = 0;
    let exitCode = null;
    const res = await daemon.executeRepoAction({
      action: 'uninstall', confirm: true, purgeData: true,
      _testOverrides: {
        installerPath: fakeInstaller,
        spawn: (cmd, args, opts) => { spawns.push({ cmd, args, opts }); return { unref() { unrefCalled++; } }; },
        stopDelayMs: 10, stop: async () => { stopCalled++; }, exit: (c) => { exitCode = c; },
      },
    });
    assert.equal(res.ok, true);
    assert.equal(res.scheduled, true);
    assert.equal(res.purgeData, true);
    assert.equal(res.engine, 'installer');
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].cmd, fakeInstaller);
    assert.deepEqual(spawns[0].args, ['--uninstall', '--silent', '--purge-data']);
    assert.equal(spawns[0].opts.detached, true);
    assert.equal(spawns[0].opts.cwd, os.tmpdir());
    assert.equal(spawns[0].opts.stdio, 'ignore');
    assert.equal(spawns[0].opts.windowsHide, true);
    assert.equal(unrefCalled, 1);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(stopCalled, 1);
    assert.equal(exitCode, 0);

    const srcSpawns = [];
    const srcRes = await daemon.executeRepoAction({
      action: 'uninstall', confirm: true, purgeData: false,
      _testOverrides: { installerPath: path.join(tmpDir, 'nonexistent-installer.exe'), spawn: (cmd, args, opts) => { srcSpawns.push({ cmd, args, opts }); return { unref() {} }; }, skipStop: true },
    });
    assert.equal(srcRes.ok, true);
    assert.equal(srcRes.engine, 'source-script');
    assert.equal(srcSpawns[0].opts.env.AG_PRISM_PURGE_DATA, '0');

    const fbSpawns = [];
    const stopArgs = [];
    const origStop = daemon.stop.bind(daemon);
    daemon.stop = async (cleanDom) => { stopArgs.push(cleanDom); };
    const fbRes = await daemon.executeRepoAction({
      action: 'uninstall', confirm: true, purgeData: false,
      _testOverrides: { installerPath: null, installScriptPath: null, spawn: (cmd, args, opts) => { fbSpawns.push({ cmd, args, opts }); return { unref() {} }; }, stopDelayMs: 5, exit: () => {} },
    });
    assert.equal(fbRes.ok, true);
    assert.equal(fbSpawns[0].args.includes('-e'), false);
    const runnerPath = fbSpawns[0].args[0] || '';
    assert.match(runnerPath.replace(/\\/g, '/'), /src\/daemon\/uninstall-runner\.mjs$/);
    const runnerSrc = fs.readFileSync(runnerPath, 'utf8');
    assert.ok(runnerSrc.includes('conversations_archive') && runnerSrc.includes('obsidian-prism/daemon') && runnerSrc.includes('renameSync'));
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(stopArgs, [true]);
    daemon.stop = origStop;

    const { runUninstallFromEnv } = await import('../src/daemon/uninstall-runner.mjs');
    const fakeHome = path.join(tmpDir, 'fake-home');
    const fakeCfgDir = path.join(fakeHome, '.gemini', 'config');
    const fakePlugin = path.join(fakeCfgDir, 'plugins', 'obsidian-prism');
    const redlineDir = path.join(fakeHome, 'conversations_archive');
    fs.mkdirSync(fakePlugin, { recursive: true });
    fs.mkdirSync(redlineDir, { recursive: true });
    const keep = ['config.json', 'dummy.txt', 'custom.css', 'wallpapers/bg', 'backups/data', 'repo-meta.json', 'project-partitions.json'];
    for (const rel of keep) {
      fs.mkdirSync(path.dirname(path.join(fakePlugin, rel)), { recursive: true });
      fs.writeFileSync(path.join(fakePlugin, rel), '{}');
    }
    fs.writeFileSync(path.join(fakePlugin, 'plugin.json'), '{}');
    fs.writeFileSync(path.join(redlineDir, 'keep.txt'), 'safe', 'utf8');
    const fakeCfg = path.join(fakeCfgDir, 'config.json');
    fs.writeFileSync(fakeCfg, JSON.stringify({ plugins: { 'obsidian-prism': true, other: true }, sidecars: { 'obsidian-prism/daemon': true } }), 'utf8');

    const runRes = await runUninstallFromEnv({ AG_PRISM_UNINSTALL_TARGET: fakePlugin, AG_PRISM_PURGE_DATA: '0' }, { homeDir: fakeHome, configDir: fakeCfgDir });
    assert.equal(runRes.ok, true);
    assert.equal(runRes.removedTarget, false);
    assert.equal(fs.readFileSync(runRes.backedUpConfig, 'utf8'), '{}');
    assert.equal(runRes.updatedConfig, true);
    assert.equal(fs.existsSync(path.join(fakePlugin, 'plugin.json')), false);
    for (const rel of keep) assert.equal(fs.readFileSync(path.join(fakePlugin, rel), 'utf8'), '{}');
    const updatedCfg = JSON.parse(fs.readFileSync(fakeCfg, 'utf8'));
    assert.equal(updatedCfg.plugins['obsidian-prism'], undefined);
    assert.equal(updatedCfg.plugins.other, true);
    assert.equal(updatedCfg.sidecars['obsidian-prism/daemon'], undefined);

    const redlineRes = await runUninstallFromEnv({ AG_PRISM_UNINSTALL_TARGET: redlineDir }, { homeDir: fakeHome, configDir: fakeCfgDir });
    assert.equal(redlineRes.removedTarget, false);
    assert.equal(fs.existsSync(path.join(redlineDir, 'keep.txt')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('settings-panel.js inline uninstall UI works across 5 languages and purgeData clears all 16 Prism keys + dynamic shards while preserving Pulse keys', async () => {
  const saved = { prevDoc: globalThis.document, prevWin: globalThis.window, prevStorage: globalThis.localStorage };
  const prismKeys = [
    'ag-prism:config', 'ag-prism:lastFileConfig', 'agClaudeStyle.settings.v3', 'ag-claude-style:config',
    'ag-prism:trajRollup.v1', 'ag-prism:homeSessionScope.v1', 'ag-prism:settings-open', 'ag-prism:settings-subtab',
    '__op_chroma_v1', 'agCs.pulseVialMode.v1', 'ag_prism_thought_zh_cache_v1', 'ag_prism_thought_view_mode_v1',
    'ag_prism_thought_style_tag_v1', 'ag_prism_pp_muted', 'ag.prism.effortMemory.v1', 'ag.codexEffortSlider.settings.v1',
  ];
  const dynamicShardKeys = ['ag-prism:trajRollup.v1:ws-alpha', 'ag-prism:trajRollup.v1:ws-beta'];
  const upstreamKeys = ['ag-pulse-enabled', 'ag-pulse-theme', 'ag-pulse-cache-v1'];

  const { doc, storage } = createMockDomAndStorage([...prismKeys, ...dynamicShardKeys, ...upstreamKeys].map((k) => [k, 'val-' + k]));
  const calls = [];
  const state = settingsPanel.getDefaultSettingsPatch();
  globalThis.document = doc;
  globalThis.localStorage = storage;
  globalThis.window = {
    document: doc,
    localStorage: storage,
    __agPrismRepoBridge: (payload) => {
      calls.push(payload);
      if (payload?.action === 'uninstall') return { ok: true, action: 'uninstall', scheduled: true, purgeData: Boolean(payload.purgeData) };
      return { ok: true, noRemote: true, branch: 'local' };
    },
  };

  try {
    for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
      state.language = lang;
      const prevSec = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      if (prevSec) prevSec.remove();
      mountSettings(state, { version: '1.0.6', isZh: () => state.language !== 'en' && state.language !== 'ja' });
      const sec = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      const ui = i18nLocales.getUiStrings(lang);
      const uBtn = sec.querySelector('[data-ag-cs-uninstall="1"]');
      const uBox = sec.querySelector('[data-ag-cs-uninstall-box="1"]');
      const uCb = sec.querySelector('[data-ag-cs-uninstall-purge="1"]');
      assert.ok(uBtn && uBox && uCb, `Uninstall controls must exist for ${lang}`);
      assert.equal(uBtn.textContent, ui.uninstallBtn);
      assert.equal(uBox.hidden, true);
      assert.equal(uCb.checked, false);
    }

    const sec = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    const uBtn = sec.querySelector('[data-ag-cs-uninstall="1"]');
    const uBox = sec.querySelector('[data-ag-cs-uninstall-box="1"]');
    const uCb = sec.querySelector('[data-ag-cs-uninstall-purge="1"]');
    const uCancel = sec.querySelector('[data-ag-cs-uninstall-cancel="1"]');
    const uConfirm = sec.querySelector('[data-ag-cs-uninstall-confirm="1"]');
    const uChip = sec.querySelector('[data-ag-cs-uninstall-status]');

    uBtn.click();
    assert.equal(uBox.hidden, false);
    uCancel.click();
    assert.equal(uBox.hidden, true);
    assert.equal(calls.filter((c) => c?.action === 'uninstall').length, 0);

    uBtn.click();
    uConfirm.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls.filter((c) => c?.action === 'uninstall')[0], { action: 'uninstall', confirm: true, purgeData: false });
    for (const k of prismKeys) assert.ok(storage.getItem(k));
    assert.equal(uChip.getAttribute('data-status'), 'ok');

    uBtn.click();
    uCb.checked = true;
    uConfirm.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls.filter((c) => c?.action === 'uninstall')[1], { action: 'uninstall', confirm: true, purgeData: true });
    for (const k of [...prismKeys, ...dynamicShardKeys]) assert.equal(storage.getItem(k), null);
    for (const k of upstreamKeys) assert.ok(storage.getItem(k));
  } finally {
    restoreGlobals(saved);
  }
});

test('SessionHistory and UsageLedger enforce LRU file cap on disk without deleting backfill checkpoint or active files', async () => {
  const tmpDir = makeTempDir('prism-u4-');
  try {
    const scope = 'a'.repeat(64);
    const histDir = path.join(tmpDir, 'history-v1');
    const history = new SessionHistory(histDir, { maxFiles: 3 });
    const ids = [1, 2, 3, 4, 5].map((n) => `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${String(n).repeat(12)}`);

    for (let i = 0; i < ids.length; i++) {
      await history.save(scope, ids[i], { requests: i + 1, counts: { output: 100 + i } });
      const t = new Date(1_700_000_000_000 + i * 10_000);
      fs.utimesSync(history.file(scope, ids[i]), t, t);
    }
    await history.pruneOldFiles();
    const keptHist = fs.readdirSync(path.join(histDir, scope)).filter((n) => n.endsWith('.json'));
    assert.equal(keptHist.length, 3);
    assert.equal(keptHist.includes(ids[0] + '.json'), false);
    assert.equal(keptHist.includes(ids[1] + '.json'), false);
    assert.equal(keptHist.includes(ids[4] + '.json'), true);

    const usageDir = path.join(tmpDir, 'usage-v1');
    const ledger = new UsageLedger(usageDir, { maxFiles: 3 });
    await ledger.saveBackfillState(scope, 'ide', {});
    for (let i = 0; i < ids.length; i++) {
      const rowHash = (i + 1).toString(16).repeat(64).slice(0, 64);
      await ledger.ingestRows(scope, ids[i], [
        { id: rowHash, at: 1_700_000_000_000 + i, model: 'gemini', uncached: 10, cacheRead: 0, cacheWrite: 0, output: 20, partial: false, timeBasis: 'request-start' },
      ]);
      const t = new Date(1_700_000_000_000 + i * 10_000);
      fs.utimesSync(ledger.file(scope, ids[i]), t, t);
    }
    await ledger.pruneOldFiles();
    const usageScopeFiles = fs.readdirSync(path.join(usageDir, scope));
    assert.ok(usageScopeFiles.includes('backfill-v1.json'));
    assert.equal(usageScopeFiles.filter((n) => /^[a-f0-9]{64}\.json$/i.test(n)).length, 3);

    assert.equal(new UsageLedger(usageDir).maxFiles, 256);
    const activeUsageFile = ledger.file(scope, ids[2]);
    ledger._files.set(activeUsageFile, Promise.resolve());
    assert.equal(await ledger.pruneOldFiles(2), 1);
    ledger._files.delete(activeUsageFile);
    assert.equal(fs.existsSync(activeUsageFile), true);

    const activeHistFile = history.file(scope, ids[2]);
    history.pending.set(activeHistFile, Promise.resolve());
    assert.equal(await history.pruneOldFiles(2), 1);
    history.pending.delete(activeHistFile);
    assert.equal(fs.existsSync(activeHistFile), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Windows Program.cs and macOS main.swift source contracts support --purge-data, config backup/restore, and redline protection', () => {
  const cs = fs.readFileSync(path.join(ROOT, 'installer', 'setup', 'Program.cs'), 'utf8');
  for (const tok of [
    'PurgeData', '--purge-data', 'obsidian-prism-config.backup.json', 'BackupUserConfigBeforeUninstall',
    'RestoreUserConfigBackupIfNeeded', 'PurgeUserPluginData', 'IsAllowedTelemetryOverrideDir',
    'CleanInstallDirKeepingSelfExe', 'conversations_archive', 'obsidian-prism-thought.json',
    'obsidian-prism-usage-rollup-cache.json', 'obsidian-prism-sidebar.json', 'telemetry',
    'IsAllowedAddonsOverrideDir', 'AG_PRISM_ADDONS_DIR', '"addons"', 'ScheduleSelfDeleteIfNeeded',
  ]) {
    assert.ok(cs.includes(tok), `Program.cs missing token: ${tok}`);
  }

  const swift = fs.readFileSync(path.join(ROOT, 'installer', 'macos', 'Setup', 'main.swift'), 'utf8');
  for (const tok of [
    'purgeData', '--purge-data', 'obsidian-prism-config.backup.json', 'backupUserConfigBeforeUninstall',
    'restoreUserConfigBackupIfNeeded', 'purgeUserPluginData', 'isAllowedTelemetryOverrideDir',
    'isAllowedAddonsOverrideDir', 'AG_PRISM_ADDONS_DIR', 'sidecar_data/obsidian-prism/addons',
    'obsidian-prism-thought.json', 'obsidian-prism-usage-rollup-cache.json', 'obsidian-prism-sidebar.json',
    'telemetry', 'unloadLaunchAgent', 'normalizeSystemRootPrefix', 'isNoSuchFileError',
    'NSFileReadNoSuchFileError', 'NSFileNoSuchFileError', 'isRegularFileNoSymlink',
  ]) {
    assert.ok(swift.includes(tok), `main.swift missing token: ${tok}`);
  }
});

test('tools/install-plugin.cjs P1-5: waits for slow-exiting daemon flush before --purge-data deletes usage cache and escalates to SIGKILL on timeout', async () => {
  assert.ok(installTool.DAEMON_STOP_POLL_MS >= 25 && installTool.DAEMON_STOP_POLL_MS <= 40);
  assert.equal(installTool.DAEMON_STOP_GRACEFUL_TIMEOUT_MS, 800);

  const rootTmp = makeTempDir('prism-p1-5-install-');
  const spawnedChildren = [];
  try {
    const geminiDir = path.join(rootTmp, '.gemini');
    const hostConfigDir = path.join(geminiDir, 'config');
    const targetDir = path.join(hostConfigDir, 'plugins', 'obsidian-prism');
    fs.mkdirSync(targetDir, { recursive: true });

    const usageCachePath = path.join(hostConfigDir, 'obsidian-prism-usage-rollup-cache.json');
    const flushMarkerPath = path.join(rootTmp, 'flushed.marker');
    const triggerFilePath = path.join(rootTmp, 'sigterm.trigger');
    const readyMarkerPath = path.join(rootTmp, 'daemon.ready');
    const stubbornReadyPath = path.join(rootTmp, 'stubborn.ready');
    fs.writeFileSync(usageCachePath, '{"version":2,"scopes":{"local":{"stale":true}}}', 'utf8');

    const waitForChildReady = async (markerFile, proc, timeoutMs = 5000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (fs.existsSync(markerFile)) return;
        if (proc.exitCode !== null || proc.signalCode !== null) throw new Error(`Child exited early (${proc.exitCode}/${proc.signalCode})`);
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error(`Timed out waiting for ${markerFile}`);
    };

    const slowDaemonScript = `
      import fs from 'node:fs';
      const [cachePath, markerPath, triggerPath, readyPath] = process.argv.slice(2);
      let stopping = false;
      function gracefulStop() {
        if (stopping) return;
        stopping = true;
        setTimeout(() => {
          try { fs.writeFileSync(cachePath, '{"version":2,"scopes":{"local":{"revived":true}}}', 'utf8'); } catch {}
          try { fs.writeFileSync(markerPath, String(Date.now()), 'utf8'); } catch {}
          setTimeout(() => process.exit(0), 25);
        }, 160);
      }
      process.on('SIGTERM', gracefulStop);
      setInterval(() => { if (fs.existsSync(triggerPath)) gracefulStop(); }, 10);
      fs.writeFileSync(readyPath, '1', 'utf8');
    `;
    const daemonFile = path.join(targetDir, 'sidecars', 'daemon', 'main.mjs');
    fs.mkdirSync(path.dirname(daemonFile), { recursive: true });
    fs.writeFileSync(daemonFile, slowDaemonScript);
    const child = spawn(process.execPath, [daemonFile, usageCachePath, flushMarkerPath, triggerFilePath, readyMarkerPath], { stdio: 'ignore', windowsHide: true });
    spawnedChildren.push(child);
    let childExited = false;
    child.once('exit', () => { childExited = true; });
    await waitForChildReady(readyMarkerPath, child);

    fs.writeFileSync(path.join(targetDir, '.daemon.pid'), JSON.stringify({ pid: child.pid, startedAt: Date.now() }), 'utf8');
    const signals = [];
    const daemonStopOpts = {
      ...(process.platform === 'win32' ? { isExpectedDaemonProcess: pid => pid === child.pid } : {}),
      pollIntervalMs: 25, gracefulTimeoutMs: 800, killWaitMs: 200,
      kill: (p, sig) => {
        signals.push(sig);
        if (process.platform === 'win32' && sig === 'SIGTERM') { fs.writeFileSync(triggerFilePath, '1', 'utf8'); return; }
        process.kill(p, sig);
      },
    };

    const startedAt = Date.now();
    const unRes = await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: true, daemonStopOpts });
    const elapsedMs = Date.now() - startedAt;

    assert.equal(unRes.ok, true);
    assert.equal(unRes.stoppedPid, child.pid);
    assert.deepEqual(signals, ['SIGTERM']);
    assert.equal(fs.existsSync(flushMarkerPath), true);
    assert.ok(elapsedMs >= 140);
    assert.equal(fs.existsSync(usageCachePath), false);

    await new Promise((r) => setTimeout(r, 250));
    assert.equal(childExited, true);
    assert.equal(fs.existsSync(usageCachePath), false);

    const stubbornScript = `const fs = require('node:fs'); process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); fs.writeFileSync(process.argv[1], '1', 'utf8');`;
    const stubborn = spawn(process.execPath, ['-e', stubbornScript, stubbornReadyPath], { stdio: 'ignore', windowsHide: true });
    spawnedChildren.push(stubborn);
    await waitForChildReady(stubbornReadyPath, stubborn);
    const stubbornSignals = [];
    const termRes = await installTool.terminatePidAndWait(stubborn.pid, {
      pollIntervalMs: 25, gracefulTimeoutMs: 120, killWaitMs: 400,
      kill: (p, sig) => {
        stubbornSignals.push(sig);
        if (process.platform === 'win32' && sig === 'SIGTERM') return;
        process.kill(p, sig);
      },
    });
    assert.deepEqual(stubbornSignals, ['SIGTERM', 'SIGKILL']);
    assert.equal(termRes.signaled, true);
    assert.equal(termRes.escalated, true);
    assert.equal(termRes.exited, true);
  } finally {
    for (const c of spawnedChildren) { try { process.kill(c.pid, 'SIGKILL'); } catch {} }
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
});

test('remove.js and tools/install-plugin.cjs preserve addons/ on default uninstall, purge addons/ on --purge-data, and refuse symlink/hijacked addons/', async () => {
  const rootTmp = makeTempDir('prism-u-addons-');
  const prevAddonsEnv = process.env.AG_PRISM_ADDONS_DIR;
  try {
    const geminiDir = path.join(rootTmp, '.gemini');
    const hostConfigDir = path.join(geminiDir, 'config');
    const targetDir = path.join(hostConfigDir, 'plugins', 'obsidian-prism');
    const addonsDir = path.join(geminiDir, 'antigravity', 'sidecar_data', 'obsidian-prism', 'addons');
    const demoAddonDir = path.join(addonsDir, 'demo-ext');
    const outsideVictim = path.join(rootTmp, 'outside-victim');
    const evilWorkspace = path.join(rootTmp, 'evil-workspace');

    for (const d of [hostConfigDir, targetDir, demoAddonDir, outsideVictim, evilWorkspace]) {
      fs.mkdirSync(d, { recursive: true });
    }
    fs.writeFileSync(path.join(demoAddonDir, 'index.js'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(path.join(outsideVictim, 'keep.txt'), 'keep-outside', 'utf8');
    fs.writeFileSync(path.join(evilWorkspace, 'keep.txt'), 'keep-evil', 'utf8');

    const unKeep = await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: false });
    assert.equal(unKeep.ok, true);
    assert.equal(fs.existsSync(path.join(demoAddonDir, 'index.js')), true);

    process.env.AG_PRISM_ADDONS_DIR = evilWorkspace;
    assert.equal(installTool.resolveAddonsDir(hostConfigDir), null);
    assert.equal(installTool.resolveAddonsDir(hostConfigDir, evilWorkspace), null);
    assert.equal(removeTool.resolveSafeAddonsDir(hostConfigDir, geminiDir, evilWorkspace), null);
    delete process.env.AG_PRISM_ADDONS_DIR;

    fs.mkdirSync(targetDir, { recursive: true });
    const unPurge = await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: true });
    assert.equal(unPurge.ok, true);
    assert.equal(fs.existsSync(addonsDir), false);
    assert.equal(fs.readFileSync(path.join(evilWorkspace, 'keep.txt'), 'utf8'), 'keep-evil');

    const customAddonsDir = path.join(rootTmp, 'obsidian-prism', 'addons');
    fs.mkdirSync(path.join(customAddonsDir, 'ext-a'), { recursive: true });
    fs.writeFileSync(path.join(customAddonsDir, 'ext-a', 'a.js'), '1', 'utf8');
    process.env.AG_PRISM_ADDONS_DIR = customAddonsDir;
    assert.equal(installTool.resolveAddonsDir(hostConfigDir), path.resolve(customAddonsDir));
    fs.mkdirSync(targetDir, { recursive: true });
    const unPurgeAddonsOnly = await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: false, purgeAddons: true });
    assert.equal(unPurgeAddonsOnly.ok, true);
    assert.equal(fs.existsSync(customAddonsDir), false);
    delete process.env.AG_PRISM_ADDONS_DIR;

    fs.mkdirSync(demoAddonDir, { recursive: true });
    fs.writeFileSync(path.join(demoAddonDir, 'index.js'), 'export const b = 2;\n', 'utf8');
    const purgedByRemove = removeTool.purgeUserPluginData({ hostConfigDir });
    assert.equal(fs.existsSync(addonsDir), false);
    assert.ok(purgedByRemove.some((p) => path.resolve(p) === path.resolve(addonsDir)));

    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(outsideVictim, addonsDir, linkType);
    const purgedSymRemove = removeTool.purgeUserPluginData({ hostConfigDir });
    assert.equal(purgedSymRemove.some((p) => path.resolve(p) === path.resolve(addonsDir)), false);
    assert.equal(fs.readFileSync(path.join(outsideVictim, 'keep.txt'), 'utf8'), 'keep-outside');

    fs.mkdirSync(targetDir, { recursive: true });
    const unSym = await installTool.uninstallPlugin({ targetDir, hostConfigDir, noCdp: true, syncShortcuts: false, purgeData: true });
    assert.equal(unSym.ok, true);
    assert.equal(fs.lstatSync(addonsDir).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(path.join(outsideVictim, 'keep.txt'), 'utf8'), 'keep-outside');
  } finally {
    if (prevAddonsEnv === undefined) delete process.env.AG_PRISM_ADDONS_DIR;
    else process.env.AG_PRISM_ADDONS_DIR = prevAddonsEnv;
    fs.rmSync(rootTmp, { recursive: true, force: true });
  }
});

test('Upstream #417: buildStorageScanReport spares subagents of running, excluded, or recent protectedMain parents', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-417-'));
  try {
    const convDir = path.join(tmpDir, 'conversations');
    const archiveDir = path.join(tmpDir, 'archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    const now = Date.now();
    const oldMs = now - 48 * 3600 * 1000;
    const recentMs = now - 10 * 60 * 1000;

    const pRun = '11111111-1111-4111-8111-111111111111';
    const pOld = '22222222-2222-4222-8222-222222222222';
    const sRun = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const sOld = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    for (const [id, mtime] of [[pRun, recentMs], [pOld, oldMs], [sRun, oldMs], [sOld, oldMs]]) {
      const p = path.join(convDir, `${id}.db`);
      fs.writeFileSync(p, Buffer.alloc(64, 1));
      fs.utimesSync(p, mtime / 1000, mtime / 1000);
    }

    const report = arch.scanConversationStorage({
      convDir,
      archiveDir,
      now,
      keepRecentMain: 1,
      subagentMaxAgeHours: 12,
      mainMaxAgeDays: 30,
      summaries: {
        [pRun]: { status: 'CASCADE_RUN_STATUS_RUNNING', summary: 'Running Main' },
        [pOld]: { status: 'CASCADE_RUN_STATUS_IDLE', summary: 'Old Main' },
        [sRun]: { status: 'CASCADE_RUN_STATUS_IDLE', summary: 'Sub of Running', parentConversationId: pRun, isSubagent: true },
        [sOld]: { status: 'CASCADE_RUN_STATUS_IDLE', summary: 'Sub of Old', parentConversationId: pOld, isSubagent: true },
      },
    });
    const archIds = report.archivableSubagents.map((x) => x.id);
    assert.equal(archIds.includes(sRun), false, 'subagent of running parent must be spared');
    assert.equal(archIds.includes(sOld), true, 'subagent of inactive old parent remains archivable');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('restore preflights the entire SQLite and brain group and can retry without SHM', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-group-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archiveDir = path.join(dir, 'archives'), convDir = path.join(dir, 'conversations');
  const batch = path.join(archiveDir, 'batch-20260402');
  fs.mkdirSync(batch, { recursive: true });
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', db = id + '.db', wal = db + '-wal';
  const manifest = path.join(batch, 'manifest.json');
  const declare = (files, brainArchived = false) => fs.writeFileSync(manifest,
    JSON.stringify({ schema: 1, status: 'completed', items: [{ id, files, brainArchived }] }));
  const restore = () => arch.restoreArchiveBatch({ archiveDir, convDir, checkRunning: () => false });
  fs.writeFileSync(path.join(batch, wal), 'pending');
  assert.equal(restore().ok, false);
  declare([db, wal]);
  assert.equal(restore().ok, false);
  fs.unlinkSync(path.join(batch, wal));
  fs.writeFileSync(path.join(batch, db), 'database');
  assert.equal(restore().ok, false);
  for (const files of [[db, db], [db, 'b' + wal.slice(1)], [wal]]) {
    declare(files);
    assert.equal(restore().ok, false);
  }
  fs.writeFileSync(path.join(batch, wal), 'pending');
  declare([db, wal, db + '-shm'], true);
  assert.equal(restore().ok, false);
  assert.deepEqual(fs.readdirSync(convDir), []);
  fs.mkdirSync(path.join(batch, 'brain', id), { recursive: true });
  const orig = fs.renameSync, unlink = fs.unlinkSync;
  try {
    fs.renameSync = (a, b) => {
      if (a === path.join(batch, wal)) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
      orig(a, b);
    };
    fs.unlinkSync = p => {
      if (p === path.join(batch, wal)) throw new Error('busy');
      unlink(p);
    };
    assert.equal(restore().ok, false);
    assert.deepEqual(fs.readdirSync(convDir), []);
  } finally { fs.renameSync = orig; fs.unlinkSync = unlink; }
  assert.equal(restore().restoredBrainCount, 1);
  assert.equal(fs.readFileSync(path.join(convDir, wal), 'utf8'), 'pending');
  assert.equal(restore().skipped[0].reason, 'already-restored');
});

test('brain EXDEV verification uses injected filesystem at full depth and noCache bypasses missing directories', async t => {
  const { safeMoveBrainDirSync, scanBrainStorageAsync } = await import('../sidecars/daemon/brain-archive.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-move-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, 'src'), dst = path.join(dir, 'dst');
  assert.notEqual(await scanBrainStorageAsync(src, { noCache: true }), await scanBrainStorageAsync(src));
  const leaf = '1/2/3/4/5/6/7';
  fs.mkdirSync(path.join(src, leaf), { recursive: true });
  fs.writeFileSync(path.join(src, leaf, 'note'), 'deep');
  let copies = 0;
  const fsImpl = { ...fs, renameSync(a, b) {
    if (a === src && b === dst) throw Object.assign(new Error(), { code: 'EXDEV' });
    fs.renameSync(a, b);
  }, copyFileSync(...args) { copies++; fs.copyFileSync(...args); } };
  safeMoveBrainDirSync(src, dst, { fsImpl });
  assert.equal(copies, 1);
  assert.equal(fs.readFileSync(path.join(dst, leaf, 'note'), 'utf8'), 'deep');
});

test('keep-data fallback aborts before deleting managed files when the config backup fails', async t => {
  const { runUninstallFromEnv } = await import('../src/daemon/uninstall-runner.mjs');
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-uninstall-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const configDir = path.join(homeDir, '.gemini', 'config');
  const target = path.join(configDir, 'plugins', 'obsidian-prism');
  fs.mkdirSync(target, { recursive: true });
  const backup = path.join(configDir, 'obsidian-prism-config.backup.json');
  fs.mkdirSync(backup);
  for (const name of ['config.json', 'plugin.json', 'personal.md']) fs.writeFileSync(path.join(target, name), '{}');
  const run = () => runUninstallFromEnv({ AG_PRISM_UNINSTALL_TARGET: target, AG_PRISM_PURGE_DATA: '0' }, { homeDir });
  await assert.rejects(run());
  assert.ok(fs.existsSync(path.join(target, 'plugin.json')));
  fs.rmdirSync(backup);
  await run();
  assert.ok(!fs.existsSync(path.join(target, 'plugin.json')));
  assert.equal(fs.readFileSync(backup, 'utf8'), '{}');
  assert.equal(fs.readFileSync(path.join(target, 'personal.md'), 'utf8'), '{}');
});

test('interrupted restore retains checkpoint WAL requirements, recovers new IDs and reports CLI failures', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-restore-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const status of ['completed', 'in-progress', 'aborted']) {
    const archiveDir = path.join(root, status, 'archive'), convDir = path.join(root, status, 'conversations');
    const batch = path.join(archiveDir, 'batch-20260402');
    const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', db = id + '.db', wal = db + '-wal';
    const extra = 'bbbbbbbb-bbbb-cccc-dddd-eeeeeeeeeeee.db';
    fs.mkdirSync(batch, { recursive: true });
    fs.writeFileSync(path.join(batch, 'manifest.json'), JSON.stringify({ schema: 1, status, items: [{ id, files: [db, wal] }] }));
    fs.writeFileSync(path.join(batch, db), 'database');
    fs.writeFileSync(path.join(batch, extra), 'since checkpoint');
    for (const json of [false, true]) {
      let exit, output;
      const result = await arch.executeCli(['--restore', '--lang=en', ...(json ? ['--json'] : [])], {
        convDir, archiveDir, isRunning: () => false, setExitCode: code => { exit = code; },
        log: data => { output = data; }, error: data => { output = data; },
      });
      assert.equal(exit, 1);
      assert.equal(result.error, 'Incomplete archive');
      if (json) assert.equal(JSON.parse(output).error, result.error);
      else assert.match(output, /FAILED.*Incomplete archive/);
      assert.equal(fs.existsSync(path.join(convDir, db)), false);
      assert.equal(fs.readFileSync(path.join(convDir, extra), 'utf8'), 'since checkpoint');
    }
    fs.writeFileSync(path.join(batch, wal), '');
    assert.equal(arch.restoreArchiveBatch({ convDir, archiveDir, checkRunning: () => false }).restoredCount, 1);
  }
});

test('brain EXDEV quarantines before copying and retains late writes, changed bytes and failed copies', async t => {
  const { safeMoveBrainDirSync } = await import('../sidecars/daemon/brain-archive.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-exdev-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const kind of ['recreated', 'added', 'changed', 'corrupt', 'failed', 'published']) {
    const dir = path.join(root, kind), src = path.join(dir, 'src'), dst = path.join(dir, 'dst');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'note'), 'abcd');
    let quarantine;
    const fsImpl = { ...fs, renameSync(a, b) {
      if (a === src && b === dst) throw Object.assign(new Error(), { code: 'EXDEV' });
      if (a === src) quarantine = b;
      fs.renameSync(a, b);
      if (kind === 'published' && b === dst) fs.writeFileSync(path.join(dst, 'note'), 'dcba');
    }, copyFileSync(a, b, flags) {
      assert.equal(fs.existsSync(src), false);
      assert.equal(path.dirname(a), quarantine);
      fs.copyFileSync(a, b, flags);
      if (kind === 'recreated') {
        fs.mkdirSync(src);
        fs.writeFileSync(path.join(src, 'late'), 'new');
      }
      if (kind === 'added') fs.writeFileSync(path.join(quarantine, 'late'), 'new');
      if (kind === 'changed') fs.writeFileSync(a, 'dcba');
      if (kind === 'corrupt') fs.writeFileSync(b, 'dcba');
      if (kind === 'failed') throw new Error('disk full');
    } };
    const retained = kind === 'published' || kind === 'recreated';
    assert.throws(() => safeMoveBrainDirSync(src, dst, { fsImpl }), retained ? /brain quarantine/ : /verification mismatch|disk full/);
    assert.equal(fs.existsSync(dst), kind === 'published');
    assert.equal(fs.existsSync(quarantine), retained);
    assert.equal(fs.readFileSync(path.join(retained ? quarantine : src, 'note'), 'utf8'), kind === 'changed' ? 'dcba' : 'abcd');
    if (kind === 'added' || kind === 'recreated') {
      assert.equal(fs.readFileSync(path.join(src, 'late'), 'utf8'), 'new');
    }
  }
});

test('brain EXDEV retains an open descriptor write after the final digest without writer exclusion', async t => {
  const { safeMoveBrainDirSync } = await import('../sidecars/daemon/brain-archive.mjs');
  const root = makeTempDir('brain-descriptor-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const mode of ['unlocked', 'excluded', 'changed']) {
    const src = path.join(root, `src-${mode}`), dst = path.join(root, `dst-${mode}`);
    fs.mkdirSync(src);
    fs.writeFileSync(path.join(src, 'a'), 'old');
    fs.writeFileSync(path.join(src, 'b'), 'b');
    const fd = fs.openSync(path.join(src, 'a'), 'r+');
    let wrote = false;
    const fsImpl = { ...fs, readdirSync: dir => fs.readdirSync(dir).sort(), renameSync(a, b) {
      if (a === src && b === dst) throw Object.assign(new Error(), { code: 'EXDEV' });
      fs.renameSync(a, b);
    }, openSync(file, flags) {
      if (mode !== 'excluded' && fs.existsSync(dst) && file.includes('.quarantine-') && path.basename(file) === 'b') {
        fs.writeSync(fd, 'NEW', 0);
        if (mode === 'changed') fs.futimesSync(fd, 1, 1);
        wrote = true;
      }
      return fs.openSync(file, flags);
    } };
    const move = () => safeMoveBrainDirSync(src, dst, { fsImpl, writerExcluded: mode !== 'unlocked' });
    let result;
    try {
      if (mode === 'changed') {
        assert.throws(move, err => {
          assert.match(err.message, /source changed/);
          assert.equal(fs.readFileSync(path.join(err.brainRecovery.quarantine, 'a'), 'utf8'), 'NEW');
          return true;
        });
        continue;
      }
      result = move();
    } finally { fs.closeSync(fd); }
    assert.equal(fs.readFileSync(path.join(dst, 'a'), 'utf8'), 'old');
    assert.equal(fs.existsSync(src), false);
    if (mode === 'excluded') {
      assert.equal(result.method, 'copy-verify-delete');
      assert.ok(!fs.readdirSync(root).some(f => f.startsWith('.src-excluded.quarantine-')));
    } else {
      assert.ok(wrote);
      assert.equal(result.quarantineRetained, true);
      assert.equal(fs.readFileSync(path.join(result.quarantine, 'a'), 'utf8'), 'NEW');
    }
  }
});

test('archive ENOSPC reattaches the live brain or records a quarantine that blocks restoration', t => {
  const root = makeTempDir('brain-reattach-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = '11111111-2222-4333-8444-555555555555';
  const rename = fs.renameSync, copy = fs.copyFileSync;
  for (const blocked of [false, true]) {
    const dir = path.join(root, String(blocked));
    const convDir = path.join(dir, 'conversations'), archiveDir = path.join(dir, 'archive'), brainDir = path.join(dir, 'brain');
    const src = path.join(brainDir, id), note = path.join(src, 'note');
    const opts = { convDir, archiveDir, brainDir, checkRunning: () => false };
    const old = Date.now() - 5 * 3600000;
    writeSizedFile(path.join(convDir, `${id}.db`), 1024, old);
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(note, 'live');
    t.mock.method(fs, 'renameSync', (a, b) => {
      if (a === src && path.basename(b) === id) throw Object.assign(new Error(), { code: 'EXDEV' });
      if (blocked && b === src) throw new Error('reattach failed');
      rename(a, b);
    });
    t.mock.method(fs, 'copyFileSync', (a, ...args) => {
      if (a.includes('.quarantine-')) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      copy(a, ...args);
    });
    const out = arch.archiveConversations({ ...opts, subagentMaxAgeHours: 1, summaries: {
      [id]: { lastModifiedTime: new Date(old).toISOString(), trajectoryMetadata: { parentConversationId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' } },
    } });
    t.mock.restoreAll();
    assert.equal(out.ok, false);
    assert.match(out.failedItems[0].error, /disk full/);
    const item = JSON.parse(fs.readFileSync(path.join(out.batchDir, 'manifest.json'))).items[0];
    if (!blocked) assert.equal(fs.readFileSync(note, 'utf8'), 'live');
    else assert.equal(fs.readFileSync(path.join(item.brainRecovery.quarantine, 'note'), 'utf8'), 'live');
    const result = arch.restoreArchiveBatch(opts);
    assert.equal(result.ok, !blocked);
    if (blocked) assert.match(result.error, /quarantine/);
    else assert.equal(fs.readFileSync(note, 'utf8'), 'live');
  }
});

test('#453 Windows exit and rescue probes request window titles only for Antigravity', async () => {
  const gate = await import('../sidecars/daemon/archive-process-gate.mjs');
  const { checkDesktopHostAbsentAfterFailure } = await import('../sidecars/daemon/archive-storage-probe.mjs');
  const system = '"System","4","Services","0","240 K"';
  const desktop = '"Antigravity.exe","53001","Console","1","110,000 K"';
  const title = desktop + ',"Running","User","0:00:05","Antigravity"';
  const baseArgs = ['/NH', '/FO', 'CSV'];
  const titleArgs = ['/FI', 'IMAGENAME eq Antigravity.exe', ...baseArgs, '/V'];
  const calls = [];
  const opts = {
    hostPid: 999999, selfPid: 1234, cdpPort: 59999, cdpAlreadyRefused: true,
    killFn() { throw Object.assign(new Error(), { code: 'ESRCH' }); },
    probeCdpPortFn: async () => ({ status: 'refused' }),
    lockfilePath: 'test.lock', probeLockfileFn: () => ({ released: true, status: 'absent' }),
  };
  const probe = (base, verbose) => (bin, args) => {
    calls.push([bin, args]);
    return Buffer.from(args.includes('/V') ? verbose : base);
  };
  const rescue = execAsync => checkDesktopHostAbsentAfterFailure({
    ...opts, targetPlatform: 'win32', hooks: { execAsync },
    deps: { ...gate, winAntigravityExeRe: gate.WIN_ANTIGRAVITY_EXE_RE },
  });
  assert.equal(await rescue(probe(system)), true);
  assert.deepEqual(calls.splice(0), [['tasklist.exe', baseArgs]]);
  const base = [system, desktop].join('\r\n');
  assert.equal(await rescue(probe(base, title)), false);
  assert.deepEqual(calls.splice(0), [['tasklist.exe', baseArgs], ['tasklist.exe', titleArgs]]);
  const check = verbose => gate.evaluateWindowsHostExitGateSync({ ...opts, exec: probe(base, verbose) });
  assert.equal(check(title).blockers[0].windowTitle, 'Antigravity');
  assert.equal(check(desktop + ',"Running","User","0:00:05","App, ""Title"""').blockers[0].windowTitle, 'App, "Title"');
  assert.equal(check('情報: 該当なし').running, false);
  const sidecar = title.replace('"Antigravity"', '"N/A"');
  const clear = await gate.evaluateWindowsHostExitGateAsync({ ...opts, execAsync: probe(base, sidecar) });
  assert.equal(clear.running, false);
  assert.equal(clear.ignoredSidecars[0].pid, 53001);
  for (const bad of ['', 'garbage', desktop, sidecar.slice(0, -1), sidecar + '\r\ninvalid']) {
    assert.equal(check(bad).running, true, bad);
  }
  assert.equal(await rescue(probe(system + '\r\ntruncated')), false);
});

test('#453 base timeout falls back to three targeted queries and rejects malformed results', async () => {
  const gate = await import('../sidecars/daemon/archive-process-gate.mjs');
  const timeout = Object.assign(new Error(), { code: null, killed: true, signal: 'SIGTERM' });
  const noMatch = Buffer.from([0xd0, 0xc5, 0xcf, 0xa2, 0x3a, 0x20, 0x2d]); // GBK 信息:
  const opts = { lockfilePath: 'test.lock', probeLockfileFn: () => ({ released: true, status: 'absent' }) };
  const calls = [];
  const query = ls => (_bin, args) => {
    calls.push(args);
    if (!args.includes('/FI')) throw timeout;
    return args[1] === 'IMAGENAME eq language_server*' ? ls : noMatch;
  };
  const clear = await gate.evaluateWindowsHostExitGateAsync({ ...opts, execAsync: query(noMatch) });
  assert.equal(clear.running, false);
  assert.deepEqual(calls.map(args => [args[1], args.includes('/V')]), [
    ['/FO', false], ['IMAGENAME eq language_server*', false], ['IMAGENAME eq Antigravity.exe', true], ['IMAGENAME eq agy.exe', false],
  ]);
  const ls = '"language_server.exe","61234","Console","1","90,000 K"';
  const check = raw => gate.evaluateWindowsHostExitGateSync({ ...opts, exec: query(raw) });
  assert.equal(check(ls).blockers[0].pid, 61234);
  for (const bad of ['invalid', ls.replace('61234', '0'), ls.replace('language_server', 'other'), 'INFO: none\ninvalid']) {
    assert.equal(check(bad).running, true, bad);
  }
  const killed = await gate.evaluateWindowsHostExitGateAsync({ ...opts, execAsync: async () => { throw timeout; } });
  assert.equal(killed.blockers[0].imageName, '<probe-error:ETIMEDOUT>');
});

test('#453 fast loop caches only completed clear probes and still checks locks', async () => {
  const { evaluateWindowsFastLoopGuardSync } = await import('../sidecars/daemon/archive-process-gate.mjs');
  const state = { lastCheckedAt: 0 };
  let now = 1000, calls = 0, released = true;
  const run = output => evaluateWindowsFastLoopGuardSync({
    lsCheckState: state, lsCheckIntervalMs: 500, nowFn: () => now,
    probeLockfileFn: () => ({ released }),
    exec() {
      calls++;
      now += 1500;
      if (output instanceof Error) throw output;
      return output;
    },
  });
  for (const bad of ['', 'truncated', 'INFO:', 'INFO: none\nINFO: invalid', '"unexpected","0"',
    '"language_server.exe","42","Console","1","8 K"', new Error()]) {
    assert.equal(run(bad).running, true);
    assert.equal(state.lastCheckedAt, 0);
  }
  assert.equal(run('INFO: No tasks are running.').running, false);
  assert.equal(state.lastCheckedAt, now);
  const completed = calls;
  now += 499;
  assert.equal(run('').running, false);
  released = false;
  assert.equal(run('').running, true);
  assert.equal(calls, completed);
  now++;
  released = true;
  assert.equal(run('').running, true);
  assert.equal(calls, completed + 1);
});

test('EXDEV checks the live host before publishing and rolls back earlier companions', t => {
  const dir = makeTempDir('restore-restart-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archiveDir = path.join(dir, 'archives'), convDir = path.join(dir, 'conversations');
  const batch = path.join(archiveDir, 'batch-20260402');
  fs.mkdirSync(batch, { recursive: true });
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', db = id + '.db', wal = db + '-wal';
  fs.writeFileSync(path.join(batch, 'manifest.json'), JSON.stringify({ schema: 1, status: 'completed', items: [{ id, files: [db, wal] }] }));
  for (const file of [db, wal]) fs.writeFileSync(path.join(batch, file), file);
  const rename = fs.renameSync;
  let restarted = false;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === path.join(batch, wal)) {
      restarted = true;
      throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    }
    return rename(from, to);
  });
  const checkRunning = Object.assign(() => restarted, { __allowLoopThrottle: true });
  const result = arch.restoreArchiveBatch({ archiveDir, convDir, checkRunning });
  assert.equal(result.error, 'LANGUAGE_SERVER_STARTED_MID_RESTORE');
  assert.deepEqual(fs.readdirSync(convDir), []);
  for (const file of [db, wal]) assert.equal(fs.readFileSync(path.join(batch, file), 'utf8'), file);
});

test('macOS pressure banner suppression requires only OS warnings and at least 2560 MB free', async () => {
  const { onlyHealthyHostOsWarn } = await import('../src/daemon/storage-guard-coordinator.mjs');
  const health = { memoryPressureLevel: 2, osFreeMb: 2560, warnReasons: ['os-free-warn'] };
  assert.equal(onlyHealthyHostOsWarn(health), true);
  for (const change of [{ osFreeMb: 2559 }, { osFreeMb: null }, { memoryPressureLevel: 3 },
    { warnReasons: [] }, { warnReasons: ['os-free-warn', 'ls-memory'] }]) {
    assert.equal(onlyHealthyHostOsWarn({ ...health, ...change }), false);
  }
});

test('Windows EXDEV restore probes again when the language server starts inside the 500ms cache window', async t => {
  const dir = makeTempDir('restore-fast-loop-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const archiveDir = path.join(dir, 'archives'), convDir = path.join(dir, 'conversations');
  const batch = path.join(archiveDir, 'batch-20260402');
  fs.mkdirSync(batch, { recursive: true });
  fs.mkdirSync(convDir);
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', db = id + '.db', source = path.join(batch, db);
  fs.writeFileSync(path.join(batch, 'manifest.json'), JSON.stringify({ schema: 1, status: 'completed', items: [{ id, files: [db] }] }));
  fs.writeFileSync(source, 'original');
  const rename = fs.renameSync, copy = fs.copyFileSync;
  let now = Date.now(), restarted = false;
  const probes = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from === source) throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
    return rename(from, to);
  });
  t.mock.method(fs, 'copyFileSync', (from, ...args) => {
    copy(from, ...args);
    if (from === source) { now += 100; restarted = true; }
  });
  const result = await arch.executeArchiveTaskSequence({
    action: 'restore', archiveDir, convDir, settleMs: 0, recheckGapMs: 0, waitExitTimeoutMs: 500,
  }, {
    platform: 'win32', sleep: async ms => { now += ms; },
    probeLockfileFn: () => ({ released: true, status: 'absent' }),
    probeStorageBusyFn: () => ({ busy: false }), probeStorageBusySync: () => ({ busy: false }),
    execAsync: async () => '"System","4","Services","0","240 K"',
    execSync() {
      probes.push(restarted);
      return restarted ? '"language_server.exe","42","Console","1","8 K"' : 'INFO: No tasks are running.';
    },
  });
  assert.deepEqual(probes, [false, true]);
  assert.equal(result.error, 'LANGUAGE_SERVER_STARTED_MID_RESTORE');
  assert.deepEqual(fs.readdirSync(convDir), []);
  assert.equal(fs.readFileSync(source, 'utf8'), 'original');
});
