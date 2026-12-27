import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { VALIDATORS, buildInstaller } from '../scripts/build-installer.mjs';
import {
  buildIcns,
  collectNativePluginEntries,
  collectOptionalOmniTopEntries,
  collectStaticRuntimeChannelEntries,
  createInstallManifestPayload,
} from '../scripts/build-common.mjs';
import { buildMacosApp, generateInfoPlist } from '../scripts/build-macos.mjs';
import {
  ARCHIVE_ROOT_PREFIX,
  generateInstallSh,
  generateUninstallSh,
  generateStatusSh,
  parseTarEntries,
  buildLinuxPortable,
} from '../scripts/build-linux.mjs';
import {
  AGY_DOCK_PLUGIN_ID,
  EXCLUDED_STANDALONE_FILES,
  adaptCdpForAgyDock,
  adaptPlatformModuleForAgyDock,
  adaptSettingsPanelForAgyDock,
  createManagedUpdateServiceSource,
  buildAgyPluginManifest,
  buildAgyDockZip,
} from '../scripts/build-agy-dock-zip.mjs';
import { createManagedUpdateServiceStub, configureManagedDaemon } from '../scripts/agy-dock-entry.mjs';
import { DAEMON_SHUTDOWN_SIGNALS, registerDaemonShutdownSignals } from '../sidecars/daemon/main.mjs';
import { readLinuxEnvDGoMemLimit, resolveLinuxHostExecutable, launchHostWithCdpFlag } from '../sidecars/daemon/conversation-archive.mjs';
import {
  INSTALL_MANIFEST_FILENAME,
  INSTALL_MANIFEST_SCHEMA_VERSION,
  INSTALL_MANIFEST_LAYOUT_VERSION,
  PROTECTED_USER_PATHS,
  PURGE_DATA_FILES,
  DEFAULT_OBSOLETE_PATHS,
  ATOMIC_UPGRADE_RETRY_BACKOFFS_MS,
  computeBufferSha256,
  computeFileSha256,
  isSafeManagedRelPath,
  isProtectedUserPath,
  shouldExcludeSyncRelPath,
  buildInstallManifest,
  applyManifestAtomicUpgrade,
} from '../src/platform/install-manifest.cjs';
import { copyUpdatedRuntimeFromRepo, syncPluginDirWithManifest } from '../src/platform/repo-sync.cjs';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
const installPluginMod = require(path.join(ROOT_DIR, 'tools', 'install-plugin.cjs'));
const removeMod = require(path.join(ROOT_DIR, 'remove.js'));

function mkTmp(prefix = 'ag-prism-pkg-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runProcess(binPath, args, timeoutMs = 20000, customEnv = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, args, {
      stdio: 'ignore',
      windowsHide: true,
      env: customEnv || process.env,
    });
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      reject(new Error(`Timeout running ${path.basename(binPath)} ${args.join(' ')}`));
    }, timeoutMs);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(binPath)} exited with code ${code}`));
    });
  });
}

async function waitFor(fn, timeoutMs = 6000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw lastErr || new Error('Timed out waiting for condition');
}

function findWindowsCsc() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const csc = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ].find((p) => fs.existsSync(p));
  assert.ok(csc, 'Expected .NET Framework csc.exe on Windows');
  return csc;
}

function createMockCdpServer(options = {}) {
  const extraTargets = Array.isArray(options.extraTargets) ? options.extraTargets : [];
  const minimalTargets = options.minimalTargets === true;
  const receivedCalls = [];
  const sockets = new Set();
  let prismMounted = false;
  let lastInjectedExpr = null;
  let lastRemovedExpr = null;
  const thoughtInjectExprs = [];
  const thoughtRemoveExprs = [];
  const addedScriptsById = new Map();

  function encodeWsTextFrame(str) {
    const payload = Buffer.from(str, 'utf8');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x81, len]);
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    return Buffer.concat([header, payload]);
  }

  function sendWsMessage(socket, obj) {
    if (!socket.destroyed) socket.write(encodeWsTextFrame(JSON.stringify(obj)));
  }

  function handleCdpCommand(socket, msg) {
    receivedCalls.push(msg);
    let result = {};
    if (msg.method === 'Page.addScriptToEvaluateOnNewDocument') {
      const id = 'script-' + receivedCalls.length;
      addedScriptsById.set(id, (msg.params && msg.params.source) || '');
      result = { identifier: id };
    } else if (msg.method === 'Page.getFrameTree') {
      result = { frameTree: { frame: { id: 'MAIN_FRAME' } } };
    } else if (msg.method === 'Runtime.enable') {
      sendWsMessage(socket, {
        method: 'Runtime.executionContextCreated',
        params: { context: { id: 1, auxData: { frameId: 'MAIN_FRAME', isDefault: true, type: 'default' } } },
      });
    } else if (msg.method === 'Runtime.evaluate') {
      const expr = msg.params && msg.params.expression ? msg.params.expression : '';
      if (expr.startsWith('Boolean(window.__agPrism') || expr === 'Boolean(window.__agClaudeStyle)') {
        result = { result: { type: 'boolean', value: prismMounted } };
      } else if (expr.includes('delete globalThis.__agCsUiMain')) {
        lastRemovedExpr = expr;
        prismMounted = false;
        result = { result: { type: 'object', value: { removed: 3 } } };
      } else if (expr.includes('const isHostDom = Boolean(')) {
        result = {
          result: {
            type: 'object',
            value: {
              ready: true, isHostDom: true, prismAttr: cdp.PLUGIN_VERSION,
              hasPrism: prismMounted, hasRepoBridge: prismMounted, hasThoughtBridge: prismMounted,
              hasUsageBridge: prismMounted, hasOmniBridge: prismMounted, hasOmniServerMeta: prismMounted,
              hasOmni: prismMounted, omniMode: 'on', hasInlineDiff: prismMounted,
              codeHash: '', hasLegacyCss: false, needsDashboardSync: false,
            },
          },
        };
      } else if (expr.includes('const serverMeta = window.__agPrismOmniServerMeta')) {
        result = { result: { type: 'object', value: { ok: true, status: 'mounted' } } };
      } else if (expr.includes('const targetHash =') && expr.includes('__agPrismThoughtSettingsUi')) {
        thoughtInjectExprs.push(expr);
        result = { result: { type: 'object', value: { ok: true, status: 'mounted' } } };
      } else if (
        expr.includes('const targetHash =') &&
        (expr.includes('__agPrismInlineDiff') ||
          expr.includes('__agPrismTelemetry') ||
          expr.includes('__agPrismEffortSlider') ||
          expr.includes('__agPrismHostEnhancer') ||
          expr.includes('__agPrismContextMenu'))
      ) {
        result = { result: { type: 'object', value: { ok: true, status: 'mounted' } } };
      } else if (
        expr.includes('delete window.__agPrismThoughtSettingsUi') &&
        expr.includes("status: 'off'") &&
        !expr.includes('const targetHash =')
      ) {
        thoughtRemoveExprs.push(expr);
        result = { result: { type: 'object', value: { ok: true, status: 'off' } } };
      } else if (
        expr.includes('delete window.__agPrismInlineDiff') &&
        expr.includes("status: 'off'") &&
        !expr.includes('const targetHash =')
      ) {
        result = { result: { type: 'object', value: { ok: true, status: 'off' } } };
      } else if (
        expr.includes('window.__agPrismRepoBridge') &&
        expr.includes('window.__agPrismThoughtBridge') &&
        !expr.includes('globalThis.__agCsUiMain')
      ) {
        result = { result: { type: 'object', value: { ok: true } } };
      } else {
        lastInjectedExpr = expr;
        prismMounted = true;
        result = { result: { type: 'object', value: { version: cdp.PLUGIN_VERSION, status: 'ok', state: { mounted: true } } } };
      }
    }
    sendWsMessage(socket, { id: msg.id, result });
  }

  const server = http.createServer((req, res) => {
    if (req.url === '/json/list') {
      const addr = server.address();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const baseTargets = minimalTargets
        ? [
            { id: 'PAGE_1', type: 'page', title: 'Antigravity', url: 'https://127.0.0.1:9999/', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/PAGE_1` },
            { id: 'DEVTOOLS_1', type: 'page', title: 'DevTools', url: 'devtools://devtools/bundled/inspector.html', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/DEVTOOLS_1` },
          ]
        : [
            { id: 'PAGE_1', type: 'page', title: 'Antigravity', url: 'https://127.0.0.1:9999/', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/PAGE_1` },
            { id: 'BARE_UNTITLED_1', type: 'page', title: 'Untitled', url: 'https://127.0.0.1:9999/', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/BARE_UNTITLED_1` },
            { id: 'LAUNCHPAD_1', type: 'page', title: 'Antigravity Launchpad', url: 'https://127.0.0.1:9999/launchpad.html', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/LAUNCHPAD_1` },
            { id: 'USER_PREVIEW_1', type: 'page', title: 'AI Rap Video Generator', url: 'http://127.0.0.1:3115/', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/USER_PREVIEW_1` },
            { id: 'EXT_WEB_1', type: 'page', title: 'Antigravity Spoofed External', url: 'https://example.com/', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/EXT_WEB_1` },
            { id: 'DEVTOOLS_1', type: 'page', title: 'DevTools', url: 'devtools://devtools/bundled/inspector.html', webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/DEVTOOLS_1` },
          ];
      for (const extra of extraTargets) {
        baseTargets.push({ ...extra, webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/page/${extra.id}` });
      }
      res.end(JSON.stringify(baseTargets));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));

    let buf = Buffer.alloc(0);
    let fragChunks = [];
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const b0 = buf[0];
        const b1 = buf[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) { if (buf.length < 4) return; payloadLen = buf.readUInt16BE(2); offset = 4; }
        else if (payloadLen === 127) { if (buf.length < 10) return; payloadLen = Number(buf.readBigUInt64BE(2)); offset = 10; }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen) return;
        let payload = buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
        if (masked) {
          const mask = buf.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
          payload = unmasked;
        }
        buf = buf.subarray(offset + maskLen + payloadLen);
        if (opcode === 0x8) { socket.end(); return; }
        if (opcode === 0x9) {
          const pong = Buffer.alloc(2 + payload.length);
          pong[0] = 0x8a;
          pong[1] = payload.length;
          payload.copy(pong, 2);
          socket.write(pong);
          continue;
        }
        if (opcode === 0x1 || opcode === 0x0) {
          fragChunks.push(payload);
          if (fin) {
            const fullText = Buffer.concat(fragChunks).toString('utf8');
            fragChunks = [];
            try { handleCdpCommand(socket, JSON.parse(fullText)); } catch {}
          }
        }
      }
    });
  });

  return {
    async start() { await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); return server.address().port; },
    emitBindingCalled(name, payload, executionContextId = 1) {
      for (const s of sockets) {
        sendWsMessage(s, { method: 'Runtime.bindingCalled', params: { name, payload: JSON.stringify(payload), executionContextId } });
      }
    },
    getCalls: () => receivedCalls,
    getLastInjectedExpr: () => lastInjectedExpr,
    getLastRemovedExpr: () => lastRemovedExpr,
    getThoughtInjectExprs: () => thoughtInjectExprs,
    getThoughtRemoveExprs: () => thoughtRemoveExprs,
    getAddedScriptsById: () => addedScriptsById,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function parseZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, 'ZIP should contain EOCD');
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const map = new Map();
  let ptr = cdOffset;
  for (let i = 0; i < total && ptr < cdOffset + cdSize; i += 1) {
    assert.equal(buf.readUInt32LE(ptr), 0x02014b50);
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const lhOffset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
    ptr += 46 + nameLen + extraLen + commentLen;
    const lhNameLen = buf.readUInt16LE(lhOffset + 26);
    const lhExtraLen = buf.readUInt16LE(lhOffset + 28);
    const raw = buf.subarray(lhOffset + 30 + lhNameLen + lhExtraLen, lhOffset + 30 + lhNameLen + lhExtraLen + compSize);
    map.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw);
  }
  return map;
}

// ============================================================================
// 1. Windows Installer, C# Contracts & remove.js Purge / P1-5
// ============================================================================

test('installer manifest validators match inject.js, cdp.js, and config.example.json 100%', () => {
  const injectSrc = fs.readFileSync(path.join(ROOT_DIR, 'inject.js'), 'utf8');
  assert.ok(injectSrc.includes('validateConfigEntry'));
  assert.deepEqual(Object.keys(VALIDATORS).sort(), Object.keys(cdp.VALIDATORS).sort());

  const exampleCfg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'config.example.json'), 'utf8'));
  assert.deepEqual(Object.keys(exampleCfg).sort(), Object.keys(cdp.DEFAULT_CONFIG).sort());
  for (const k of Object.keys(cdp.VALIDATORS)) {
    assert.ok(k in cdp.DEFAULT_CONFIG && k in exampleCfg, `Missing key ${k}`);
  }

  assert.equal(cdp.STYLE_ID, 'ag-prism-css');
  assert.equal(cdp.DEFAULT_CONFIG.palette, 'obsidian');
  assert.equal(cdp.DEFAULT_CONFIG.lightPreset, 'crystal');
  assert.equal(cdp.DEFAULT_CONFIG.motionLevel, 'ultra');
  assert.equal(cdp.DEFAULT_CONFIG.telemetryModule, 'auto');
  assert.equal(cdp.DEFAULT_CONFIG.effortSliderModule, 'auto');
  assert.deepEqual(VALIDATORS.palette, ['host', 'obsidian', 'warm', 'claude']);
  assert.deepEqual(VALIDATORS.lightPreset, ['crystal', 'alabaster']);
  assert.deepEqual(VALIDATORS.motionLevel, ['off', 'subtle', 'standard', 'ultra']);
  assert.deepEqual(VALIDATORS.telemetryModule, ['auto', 'on', 'off']);
  assert.deepEqual(VALIDATORS.effortSliderModule, ['auto', 'on', 'off']);
  assert.deepEqual(VALIDATORS.accentTone, ['follow', 'cobalt', 'iris', 'amber', 'mono']);
  assert.deepEqual(VALIDATORS.cornerStyle, ['sharp', 'balanced', 'soft']);
  assert.deepEqual(VALIDATORS.codeFont, ['default', 'jetbrains', 'cascadia', 'sfmono', 'custom']);
  assert.equal(VALIDATORS.codeFontCustom, 'string');
  assert.deepEqual(VALIDATORS.chatFont, ['default', 'system-sans', 'noto-sans', 'inter', 'harmony', 'custom']);
  assert.equal(VALIDATORS.chatFontCustom, 'string');
  assert.equal(VALIDATORS.ignoreReducedMotion, 'boolean');
  assert.equal(VALIDATORS.codeLigatures, 'boolean');
  assert.deepEqual(VALIDATORS.ambientIntensity, ['0', '35', '70', '100']);
  assert.deepEqual(VALIDATORS.thoughtView, ['immersive', 'bilingual']);
  assert.equal(exampleCfg.accentTone, 'follow');
  assert.equal(exampleCfg.cornerStyle, 'balanced');
  assert.equal(exampleCfg.codeFont, 'default');
  assert.equal(exampleCfg.codeLigatures, false);
  assert.equal(exampleCfg.ambientIntensity, '100');
  assert.equal(exampleCfg.thoughtView, 'immersive');
  assert.ok(cdp.DEFERRED_ROOT_MODULES.includes('src/frontend/host-workbench-enhancer.js'));
  assert.ok(cdp.SYNC_ROOT_FILES.includes('src/frontend/host-workbench-enhancer.js'));
});

test('CLI syncHostPluginRegistry safely initializes 0-byte config.json and preserves user secret file on uninstall', () => {
  const workDir = mkTmp('ag-prism-cli-reg-');
  try {
    const cfgPath = path.join(workDir, 'config.json');
    const secretPath = path.join(workDir, 'obsidian-prism-thought.json');
    const cachePath = path.join(workDir, 'obsidian-prism-thought-cache.json');
    fs.writeFileSync(cfgPath, '', 'utf8');
    fs.writeFileSync(secretPath, '{"apiKey":"keep-me"}', 'utf8');
    fs.writeFileSync(cachePath, '{"cached":1}', 'utf8');

    assert.equal(installPluginMod.syncHostPluginRegistry(workDir, true), true);
    const enabledCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.deepEqual(enabledCfg.plugins['obsidian-prism'], { enabled: true });

    enabledCfg.plugins['antigravity-prism'] = { enabled: true };
    enabledCfg.sidecars = { 'obsidian-prism/daemon': { enabled: true }, other: { enabled: true } };
    fs.writeFileSync(cfgPath, JSON.stringify(enabledCfg, null, 2), 'utf8');

    assert.equal(installPluginMod.syncHostPluginRegistry(workDir, false), true);
    const cleanedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(cleanedCfg.plugins['obsidian-prism'], undefined);
    assert.equal(cleanedCfg.plugins['antigravity-prism'], undefined);
    assert.equal(cleanedCfg.sidecars['obsidian-prism/daemon'], undefined);
    assert.deepEqual(cleanedCfg.sidecars.other, { enabled: true });
    assert.equal(fs.existsSync(cachePath), false);
    assert.equal(fs.existsSync(secretPath), true);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('interactive GUI installers require explicit user confirmation (Windows & macOS) and Windows 96-DPI AutoScale layout (#28)', () => {
  const winSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'setup', 'Program.cs'), 'utf8');
  const winInitMatch = winSrc.match(/private\s+async\s+Task\s+StartInitialActionAsync\(\)[\s\S]*?\n\s{8}\}/);
  assert.ok(winInitMatch);
  assert.doesNotMatch(winInitMatch[0], /ExecuteInstallAsync\s*\(/);
  assert.match(winInitMatch[0], /PrepareInstallChoiceAsync\s*\(/);
  assert.match(winSrc, /_installBtn\.Click\s*\+=\s*async\s*\(s,\s*e\)\s*=>\s*await\s+ExecuteInstallAsync\(\)/);
  assert.match(winSrc, /_closeBtn\.Text\s*=\s*InstallerI18n\.Tr\("取消",\s*"Cancel"\)/);

  const macSrc = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Setup', 'main.swift'), 'utf8');
  const macInitMatch = macSrc.match(/private\s+func\s+startInitialAction\(\)[\s\S]*?\n\s{4}\}/);
  assert.ok(macInitMatch);
  assert.doesNotMatch(macInitMatch[0], /executeInstall\s*\(/);
  assert.match(macInitMatch[0], /prepareInstallChoice\s*\(/);
  assert.match(macSrc, /#selector\(handleInstallClick\)/);
  assert.match(macSrc, /closeBtn\s*=\s*NSButton\(\s*title:\s*(?:"取消"|InstallerI18n\.tr\("取消",\s*"Cancel"\))/);

  const ctorMatch = winSrc.match(/public\s+InstallerForm\s*\(InstallerOptions\s+opts\)[\s\S]*?\n\s{8}\}/);
  assert.ok(ctorMatch);
  const ctor = ctorMatch[0];
  const suspendIdx = ctor.indexOf('SuspendLayout();');
  const dimsIdx = ctor.indexOf('AutoScaleDimensions = new SizeF(96F, 96F);');
  const modeIdx = ctor.indexOf('AutoScaleMode = AutoScaleMode.Dpi;');
  const resumeIdx = ctor.indexOf('ResumeLayout(false);');
  const performIdx = ctor.indexOf('PerformLayout();');
  assert.ok(suspendIdx >= 0 && dimsIdx > suspendIdx && modeIdx > dimsIdx && resumeIdx > modeIdx && performIdx > resumeIdx);
  assert.equal(ctor.includes('AutoScaleMode = AutoScaleMode.Font;'), false);
  assert.ok(ctor.includes('_metaLabel.AutoEllipsis = true;'));

  const readRect = (field) => {
    const loc = ctor.match(new RegExp(`${field}\\.Location\\s*=\\s*new\\s+Point\\((\\d+),\\s*(\\d+)\\);`));
    const sz = ctor.match(new RegExp(`${field}\\.Size\\s*=\\s*new\\s+Size\\((\\d+),\\s*(\\d+)\\);`));
    assert.ok(loc && sz, `Missing Location/Size for ${field}`);
    return { x: Number(loc[1]), y: Number(loc[2]), w: Number(sz[1]), h: Number(sz[2]) };
  };
  const uninstallR = readRect('_uninstallBtn');
  const openDirR = readRect('_openDirBtn');
  const installR = readRect('_installBtn');
  const launchR = readRect('_launchAgBtn');
  const closeR = readRect('_closeBtn');
  assert.ok(uninstallR.w >= 134 && openDirR.w >= 120 && installR.w >= 136);
  assert.equal(launchR.x, installR.x);
  assert.equal(launchR.w, installR.w);
  assert.ok(uninstallR.x + uninstallR.w + 8 <= openDirR.x);
  assert.ok(openDirR.x + openDirR.w + 16 <= installR.x);
  assert.ok(installR.x + installR.w + 8 <= closeR.x);
  assert.ok(closeR.x + closeR.w <= 568);
});

test('Windows C# Channel 5, ReconcileConfigAliases, BuildConfigRefreshExpression, and cdp.js REMOVE_EXPRESSION contracts', () => {
  const cdpCs = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const watcherCs = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'watcher', 'Program.cs'), 'utf8');

  for (const tok of [
    'public static bool ShouldEnableThought(Dictionary<string, object> cfg)',
    'public static string BuildThoughtExpression(string pluginDir, Dictionary<string, object> cfg)',
    'public const string ThoughtRemoveExpression',
    'ResolveSafePluginFile',
    'vendor/thought-translator/thought-client.js',
    'vendor/thought-translator/thought-settings-ui.js',
    'vendor/thought-translator/tool-step-verbs.js',
    "removeAttribute('data-ag-prism-thought-view')",
  ]) {
    assert.ok(cdpCs.includes(tok), `CdpClient.cs missing: ${tok}`);
  }
  assert.ok(cdpCs.includes('ruleStr == "string"') && cdpCs.includes('sv.Length <= 160'));
  for (const key of ['telemetryModule', 'effortSliderModule', 'omniModule', 'autoUpdate']) {
    assert.ok(cdpCs.includes(`"${key}"`));
  }
  assert.ok(cdpCs.includes('"claude"') && cdpCs.includes('"warm"'));
  assert.ok(cdpCs.includes('"dual"') && cdpCs.includes('"crab"'));

  for (const tok of [
    'public string ThoughtScriptId;',
    'CdpHelper.ShouldEnableThought(',
    'CdpHelper.BuildThoughtExpression(',
    'CdpHelper.ThoughtRemoveExpression',
    'vendor/thought-translator/',
  ]) {
    assert.ok(watcherCs.includes(tok), `Watcher Program.cs missing: ${tok}`);
  }

  assert.ok(cdp.REMOVE_EXPRESSION.includes("'data-ces-model-selected'"));
  const removedAttrs = [];
  const fakeDoc = {
    documentElement: { removeAttribute() {}, getAttribute: () => null, style: { removeProperty() {} } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === '[data-ces-model-selected]' ? [{ removeAttribute: (a) => removedAttrs.push(a) }] : []),
  };
  const ctx = { window: {}, globalThis: {}, document: fakeDoc };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(cdp.REMOVE_EXPRESSION, ctx);
  assert.ok(removedAttrs.includes('data-ces-model-selected'));

  if (process.platform === 'win32') {
    const csc = findWindowsCsc();
    const tmpDir = mkTmp('ag-prism-cs-alias-');
    try {
      const probeCs = path.join(tmpDir, 'Probe.cs');
      const probeExe = path.join(tmpDir, 'probe.exe');
      const cfgDir = path.join(tmpDir, 'plugin');
      fs.mkdirSync(cfgDir, { recursive: true });
      fs.writeFileSync(path.join(cfgDir, 'style.css'), '/* stub */', 'utf8');
      fs.writeFileSync(path.join(cfgDir, 'ui-runtime.js'), '/* stub */', 'utf8');
      fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({
        palette: 'claude', mascot: 'dual', telemetryModule: true, effortSliderModule: false,
        omniModule: false, sidebarStudio: true, autoUpdate: true, thoughtTranslate: 'off', thoughtView: 'bilingual',
      }), 'utf8');
      fs.writeFileSync(probeCs, [
        'using System; using System.Collections.Generic; using AgyClaudeStyle;',
        'class Probe { static void Main(string[] args) {',
        '  Console.OutputEncoding = System.Text.Encoding.UTF8;',
        '  var m = new PluginManifest { Version = "1.0.6", SettingBinding = "__agPrismSetting", Parts = new List<string> { "ui-runtime.js" },',
        '    DefaultConfig = new Dictionary<string, object>(StringComparer.Ordinal) { { "palette", "obsidian" }, { "mascot", "crab" }, { "thoughtTranslate", "off" }, { "thoughtView", "immersive" } } };',
        '  var cfg = CdpHelper.ReadConfig(args[0], m);',
        '  var exprOff = CdpHelper.BuildConfigRefreshExpression(args[0], m);',
        '  Console.Write(MiniJson.Stringify(new Dictionary<string, object>(StringComparer.Ordinal) { { "cfg", cfg }, { "exprOff", exprOff } }, false));',
        '} }',
      ].join('\n'), 'utf8');
      execFileSync(csc, ['/nologo', '/utf8output', '/codepage:65001', '/target:exe', `/out:${probeExe}`, '/r:System.dll', '/r:System.Core.dll', '/r:System.Net.Http.dll', path.join(ROOT_DIR, 'installer', 'common', 'MiniJson.cs'), path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), probeCs], { stdio: 'pipe' });
      const parsed = JSON.parse(execFileSync(probeExe, [cfgDir], { encoding: 'utf8' }));
      assert.equal(parsed.cfg.palette, 'warm');
      assert.equal(parsed.cfg.mascot, 'crab');
      assert.equal(parsed.cfg.telemetryModule, 'on');
      assert.equal(parsed.cfg.effortSliderModule, 'off');
      assert.equal(parsed.cfg.omniModule, 'off');
      assert.equal(parsed.cfg.sidebarStudio, 'on');
      assert.equal(parsed.cfg.autoUpdate, 'on');

      const attrs = new Map([['data-ag-prism-thought-view', 'bilingual']]);
      let liveCfg = null;
      const htmlEl = { hasAttribute: (k) => attrs.has(k), getAttribute: (k) => attrs.get(k) ?? null, setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: (k) => attrs.delete(k) };
      const vmCtx = { document: { documentElement: htmlEl }, window: { __agPrism: { version: '1.0.6', refreshConfig(c) { liveCfg = c; }, getState: () => ({ cfg: liveCfg }) } } };
      assert.equal(vm.runInNewContext(parsed.exprOff, vmCtx).refreshed, true);
      assert.equal(htmlEl.hasAttribute('data-ag-prism-thought-view'), false);

      fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({ thoughtTranslate: 'ai', thoughtView: 'bilingual' }), 'utf8');
      const parsedOn = JSON.parse(execFileSync(probeExe, [cfgDir], { encoding: 'utf8' }));
      assert.equal(vm.runInNewContext(parsedOn.exprOff, vmCtx).refreshed, true);
      assert.equal(htmlEl.getAttribute('data-ag-prism-thought-view'), 'bilingual');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('Windows C# installer & watcher bilingual i18n coverage and zero untranslated bare CJK literals (#37)', () => {
  const cdpCs = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), 'utf8');
  const setupCs = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'setup', 'Program.cs'), 'utf8');
  const watcherCs = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'watcher', 'Program.cs'), 'utf8');

  for (const tok of ['public static class InstallerI18n', 'public static bool IsZhUi', 'public static void SetPreferredLang(string lang)', 'public static string Tr(string zh, string en)', 'public static string TrFormat(string zhFormat, string enFormat, params object[] args)', 'public static bool TryParseLangArg(', 'AG_PRISM_LANG', 'CultureInfo.CurrentUICulture', 'GetCdpRelaunchPromptCaption()', 'GetCdpRelaunchPromptText()', '"Obsidian Prism · Restore UI Connection"', 'Reopen Antigravity now to restore the Obsidian Prism interface?']) {
    assert.ok(cdpCs.includes(tok), `CdpClient.cs missing: ${tok}`);
  }
  assert.ok(setupCs.includes('InstallerI18n.TryParseLangArg(') && setupCs.includes('BuildHelpText()'));
  assert.ok(watcherCs.includes('InstallerI18n.TryParseLangArg(') && watcherCs.includes('BuildHelpText()'));
  assert.ok(setupCs.includes('_uninstallBtn.UseMnemonic = false;') && setupCs.includes('_closeBtn.UseMnemonic = false;') && setupCs.includes('_subtitleLabel.UseMnemonic = false;'));
  for (const phrase of ['Obsidian Prism Installer', 'Uninstall & Reset', 'Open Config Dir', 'Install Now', 'Reinstall / Update', 'Launch Antigravity', 'Done & Close', 'Activate Obsidian Prism Now', 'Confirm Uninstall']) {
    assert.ok(setupCs.includes(`"${phrase}"`), `setup/Program.cs missing English phrase: ${phrase}`);
  }

  const allowedMatchKeywords = new Set(['符号链接', '重解析点', '正由另一进程使用', '拒绝访问', '[✓] 已注入 obsidian-prism:']);
  function stripCommentsPreserveLines(src) {
    let out = '';
    let i = 0;
    let inStr = false;
    let verbatim = false;
    let inChar = false;
    while (i < src.length) {
      const ch = src[i];
      const next = src[i + 1];
      if (inStr) {
        out += ch;
        if (verbatim) {
          if (ch === '"' && next === '"') { out += next; i += 2; continue; }
          if (ch === '"') inStr = false;
        } else {
          if (ch === '\\' && i + 1 < src.length) { out += next; i += 2; continue; }
          if (ch === '"') inStr = false;
        }
        i++; continue;
      }
      if (inChar) {
        out += ch;
        if (ch === '\\' && i + 1 < src.length) { out += next; i += 2; continue; }
        if (ch === "'") inChar = false;
        i++; continue;
      }
      if (ch === '/' && next === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') out += '\n'; i++; }
        i += 2; continue;
      }
      if (ch === '@' && next === '"') { inStr = true; verbatim = true; out += '@"'; i += 2; continue; }
      if (ch === '"') { inStr = true; verbatim = false; out += ch; i++; continue; }
      if (ch === "'") { inChar = true; out += ch; i++; continue; }
      out += ch; i++;
    }
    return out;
  }

  function extractTrCalls(code) {
    const calls = [];
    for (const m of code.matchAll(/InstallerI18n\.Tr(?:Format)?\s*\(/g)) {
      let depth = 1;
      let i = m.index + m[0].length;
      let inStr = false;
      let verbatim = false;
      let argStart = i;
      const args = [];
      while (i < code.length && depth > 0) {
        const ch = code[i];
        const next = code[i + 1];
        if (inStr) {
          if (verbatim) {
            if (ch === '"' && next === '"') { i += 2; continue; }
            if (ch === '"') inStr = false;
          } else {
            if (ch === '\\') { i += 2; continue; }
            if (ch === '"') inStr = false;
          }
          i++; continue;
        }
        if (ch === '@' && next === '"') { inStr = true; verbatim = true; i += 2; continue; }
        if (ch === '"') { inStr = true; verbatim = false; i++; continue; }
        if (ch === '(') depth++;
        else if (ch === ')') { depth--; if (depth === 0) { args.push(code.slice(argStart, i).trim()); break; } }
        else if (ch === ',' && depth === 1) { args.push(code.slice(argStart, i).trim()); argStart = i + 1; }
        i++;
      }
      calls.push({ start: m.index, end: i + 1, args });
    }
    return calls;
  }

  for (const [label, rawSrc] of [['installer/common/CdpClient.cs', cdpCs], ['installer/setup/Program.cs', setupCs], ['installer/watcher/Program.cs', watcherCs]]) {
    const code = stripCommentsPreserveLines(rawSrc);
    const trCalls = extractTrCalls(code);
    assert.ok(trCalls.length > 0);
    for (const c of trCalls) {
      assert.ok(c.args.length >= 2 && c.args[1].length > 2);
      assert.equal(/[\u4e00-\u9fa5]/.test(c.args[1]), false, `${label} English branch has CJK: ${c.args[1]}`);
    }
    let masked = '';
    let cursor = 0;
    for (const c of trCalls) {
      if (c.start >= cursor) { masked += code.slice(cursor, c.start) + ' '.repeat(c.end - c.start); cursor = c.end; }
    }
    masked += code.slice(cursor);
    const bareCjk = [];
    for (const sm of masked.matchAll(/@"(?:""|[^"])*"|"(?:\\.|[^"\\])*"/g)) {
      const lit = sm[0];
      if (!/[\u4e00-\u9fa5]/.test(lit)) continue;
      const inner = lit.startsWith('@"') ? lit.slice(2, -1).replace(/""/g, '"') : lit.slice(1, -1);
      if (!allowedMatchKeywords.has(inner)) bareCjk.push(inner);
    }
    assert.deepEqual(bareCjk, [], `${label} has untranslated bare CJK literals`);
  }
});

test('remove.js preserves usage rollup cache by default, --purge-data blocks symlinks/redline dirs, and P1-5 waits for slow daemon flush before SIGKILL', async () => {
  assert.deepEqual(removeMod.parseCliArgs([]), { purgeData: false });
  assert.deepEqual(removeMod.parseCliArgs(['--purge-data']), { purgeData: true });
  assert.ok(removeMod.DAEMON_STOP_POLL_MS >= 25 && removeMod.DAEMON_STOP_POLL_MS <= 40);
  assert.equal(removeMod.DAEMON_STOP_GRACEFUL_TIMEOUT_MS, 800);

  const workDir = mkTmp('ag-prism-remove-purge-');
  const spawnedChildren = [];
  try {
    const geminiDir = path.join(workDir, '.gemini');
    const cfgDir = path.join(geminiDir, 'config');
    const telemetryDir = path.join(geminiDir, 'antigravity', 'sidecar_data', 'obsidian-prism', 'telemetry');
    const redlineDir = path.join(geminiDir, 'antigravity', 'conversations_archive');
    const overrideDir = path.join(workDir, 'override-usage');
    for (const d of [cfgDir, telemetryDir, redlineDir, overrideDir]) fs.mkdirSync(d, { recursive: true });

    const usageCachePath = path.join(cfgDir, 'obsidian-prism-usage-rollup-cache.json');
    const thoughtCfgPath = path.join(cfgDir, 'obsidian-prism-thought.json');
    const thoughtCachePath = path.join(cfgDir, 'obsidian-prism-thought-cache.json');
    const backupCfgPath = path.join(cfgDir, 'obsidian-prism-config.backup.json');
    const sidebarCfgPath = path.join(cfgDir, 'obsidian-prism-sidebar.json');
    const sidebarBakPath = path.join(cfgDir, 'obsidian-prism-sidebar.json.v1.bak');
    const telSamplePath = path.join(telemetryDir, 'sample.json');
    const safeOverrideUsagePath = path.join(overrideDir, 'obsidian-prism-usage-rollup-cache.json');
    const hijackedNamePath = path.join(overrideDir, 'not-prism-file.json');
    const redlineUsagePath = path.join(redlineDir, 'obsidian-prism-usage-rollup-cache.json');

    fs.writeFileSync(usageCachePath, '{"version":2,"scopes":{"local":{}}}', 'utf8');
    fs.writeFileSync(thoughtCfgPath, '{"engine":"gemini"}', 'utf8');
    fs.writeFileSync(thoughtCachePath, '{"entries":{}}', 'utf8');
    fs.writeFileSync(backupCfgPath, '{"palette":"warm"}', 'utf8');
    fs.writeFileSync(sidebarCfgPath, '{"folders":[]}', 'utf8');
    fs.writeFileSync(sidebarBakPath, '{"folders":[]}', 'utf8');
    fs.writeFileSync(telSamplePath, '{"ok":true}', 'utf8');
    fs.writeFileSync(safeOverrideUsagePath, '{"version":2,"scopes":{"ssh:dev":{}}}', 'utf8');
    fs.writeFileSync(hijackedNamePath, '{"keep":true}', 'utf8');
    fs.writeFileSync(redlineUsagePath, '{"archive":true}', 'utf8');

    const baseEnv = { ...process.env, HOME: workDir, USERPROFILE: workDir, APPDATA: path.join(workDir, 'appdata'), LOCALAPPDATA: path.join(workDir, 'localappdata'), AG_PRISM_GEMINI_CONFIG_DIR: cfgDir, PRISM_USAGE_CACHE_PATH: safeOverrideUsagePath };
    delete baseEnv.AG_CDP_PORT;
    delete baseEnv.AG_PRISM_TELEMETRY_DIR;

    execFileSync(process.execPath, [path.join(ROOT_DIR, 'remove.js')], { env: baseEnv, stdio: 'pipe' });
    for (const keep of [usageCachePath, safeOverrideUsagePath, thoughtCfgPath, telSamplePath]) assert.equal(fs.existsSync(keep), true);

    execFileSync(process.execPath, [path.join(ROOT_DIR, 'remove.js'), '--purge-data'], { env: baseEnv, stdio: 'pipe' });
    for (const gone of [usageCachePath, safeOverrideUsagePath, thoughtCfgPath, thoughtCachePath, backupCfgPath, sidebarCfgPath, sidebarBakPath, telemetryDir]) assert.equal(fs.existsSync(gone), false);

    removeMod.purgeUserPluginData({ hostConfigDir: cfgDir, usageCachePath: hijackedNamePath });
    removeMod.purgeUserPluginData({ hostConfigDir: cfgDir, usageCachePath: redlineUsagePath });
    assert.equal(fs.existsSync(hijackedNamePath), true);
    assert.equal(fs.existsSync(redlineUsagePath), true);

    const realVictim = path.join(workDir, 'victim.json');
    fs.writeFileSync(realVictim, '{"protected":true}', 'utf8');
    const symlinkCache = path.join(cfgDir, 'obsidian-prism-usage-rollup-cache.json');
    let symlinkCreated = false;
    try { fs.symlinkSync(realVictim, symlinkCache); symlinkCreated = true; } catch {}
    if (symlinkCreated) {
      removeMod.purgeUserPluginData({ hostConfigDir: cfgDir });
      assert.equal(fs.existsSync(symlinkCache), true);
      assert.equal(fs.existsSync(realVictim), true);
      fs.unlinkSync(symlinkCache);
    }

    // P1-5: wait for slow-exiting daemon flush before purging usage cache & escalate stubborn process to SIGKILL
    const flushMarkerPath = path.join(workDir, 'remove-flushed.marker');
    const triggerFilePath = path.join(workDir, 'remove-sigterm.trigger');
    const readyMarkerPath = path.join(workDir, 'remove-daemon.ready');
    const stubbornReadyPath = path.join(workDir, 'remove-stubborn.ready');
    const daemonPidFile = path.join(workDir, '.daemon.pid');
    const watchPidFile = path.join(workDir, '.watch.pid');
    fs.writeFileSync(usageCachePath, '{"version":2,"scopes":{"local":{"stale":true}}}', 'utf8');

    const waitReady = async (markerFile, proc) => {
      await waitFor(() => {
        if (fs.existsSync(markerFile)) return true;
        if (proc.exitCode !== null || proc.signalCode !== null) throw new Error(`Child exited early (${proc.exitCode})`);
        return false;
      }, 5000, 10);
    };

    const slowScript = `import fs from 'node:fs'; const [c, m, t, r] = process.argv.slice(2); let s = false; const stop = () => { if (s) return; s = true; setTimeout(() => { try { fs.writeFileSync(c, '{"revived":true}'); } catch {} try { fs.writeFileSync(m, '1'); } catch {} setTimeout(() => process.exit(0), 25); }, 160); }; process.on('SIGTERM', stop); setInterval(() => { if (fs.existsSync(t)) stop(); }, 10); fs.writeFileSync(r, '1');`;
    const daemonFile = path.join(workDir, 'sidecars', 'daemon', 'main.mjs');
    fs.mkdirSync(path.dirname(daemonFile), { recursive: true });
    fs.writeFileSync(daemonFile, slowScript);
    const child = spawn(process.execPath, [daemonFile, usageCachePath, flushMarkerPath, triggerFilePath, readyMarkerPath], { stdio: 'ignore', windowsHide: true });
    spawnedChildren.push(child);
    let childExited = false;
    child.once('exit', () => { childExited = true; });
    await waitReady(readyMarkerPath, child);

    fs.writeFileSync(daemonPidFile, JSON.stringify({ pid: child.pid, startedAt: Date.now() }), 'utf8');
    const signals = [];
    const t0 = Date.now();
    await removeMod.main(['--purge-data'], {
      ...(process.platform === 'win32' ? { isExpectedDaemonProcess: pid => pid === child.pid } : {}),
      hostConfigDir: cfgDir, watchPidFile, daemonPidFile, noCdp: true, pollIntervalMs: 25, gracefulTimeoutMs: 800, killWaitMs: 200,
      kill: (p, sig) => { signals.push(sig); if (process.platform === 'win32' && sig === 'SIGTERM') { fs.writeFileSync(triggerFilePath, '1', 'utf8'); return; } process.kill(p, sig); },
    });
    assert.deepEqual(signals, ['SIGTERM']);
    assert.equal(fs.existsSync(flushMarkerPath), true);
    assert.ok(Date.now() - t0 >= 140);
    assert.equal(fs.existsSync(daemonPidFile), false);
    assert.equal(fs.existsSync(usageCachePath), false);
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(childExited, true);
    assert.equal(fs.existsSync(usageCachePath), false);

    const stubborn = spawn(process.execPath, ['-e', `const fs=require('node:fs'); process.on('SIGTERM',()=>{}); setInterval(()=>{},1000); fs.writeFileSync(process.argv[1],'1');`, stubbornReadyPath], { stdio: 'ignore', windowsHide: true });
    spawnedChildren.push(stubborn);
    await waitReady(stubbornReadyPath, stubborn);
    const stubbornSignals = [];
    const termRes = await removeMod.terminatePidAndWait(stubborn.pid, {
      pollIntervalMs: 25, gracefulTimeoutMs: 120, killWaitMs: 400,
      kill: (p, sig) => { stubbornSignals.push(sig); if (process.platform === 'win32' && sig === 'SIGTERM') return; process.kill(p, sig); },
    });
    assert.deepEqual(stubbornSignals, ['SIGTERM', 'SIGKILL']);
    assert.equal(termRes.signaled, true);
    assert.equal(termRes.escalated, true);
    assert.equal(termRes.exited, true);
  } finally {
    for (const c of spawnedChildren) { try { process.kill(c.pid, 'SIGKILL'); } catch {} }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

// Windows-only live E2E & csc runtime tests (cleanly skipped on non-win32)

test('installer.exe full install, Sidecar deployment, CDP injection, patch-batch sync, polite daemon yield, upgrade, and uninstall lifecycle', { skip: process.platform !== 'win32' ? 'Windows-only installer.exe E2E test' : false }, async () => {
  const workDir = mkTmp('ag-prism-e2e-');
  const installerExe = path.join(workDir, 'installer.exe');
  const installDir = path.join(workDir, 'installed');
  const nativePluginDir = path.join(workDir, 'plugins', 'obsidian-prism');
  const outInstall = path.join(workDir, 'install.json');
  const outUpgrade = path.join(workDir, 'upgrade.json');
  const outUninstall = path.join(workDir, 'uninstall.json');
  const outStatus = path.join(workDir, 'status.json');
  const mockCdp = createMockCdpServer();
  try {
    const buildRes = buildInstaller({ outputPath: installerExe });
    assert.ok(fs.existsSync(installerExe) && buildRes.sizeBytes > 50 * 1024);
    const port = await mockCdp.start();

    await runProcess(installerExe, ['--status', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outStatus], 10000);
    const st = JSON.parse(fs.readFileSync(outStatus, 'utf8'));
    assert.equal(st.installed, false);
    assert.equal(st.nativePluginInstalled, false);
    assert.equal(st.cdpPort, port);

    const sandboxHostCfgPath = path.join(workDir, 'config.json');
    const sandboxSecretPath = path.join(workDir, 'obsidian-prism-thought.json');
    const sandboxCachePath = path.join(workDir, 'obsidian-prism-thought-cache.json');
    const sandboxUsageCachePath = path.join(workDir, 'obsidian-prism-usage-rollup-cache.json');
    fs.writeFileSync(sandboxHostCfgPath, '', 'utf8');
    fs.writeFileSync(sandboxSecretPath, JSON.stringify({ engine: 'gemini', apiKey: 'test-user-secret' }), 'utf8');
    fs.writeFileSync(sandboxCachePath, JSON.stringify({ entries: { a: '1' } }), 'utf8');
    fs.writeFileSync(sandboxUsageCachePath, JSON.stringify({ version: 2, scopes: { local: {} } }), 'utf8');

    await runProcess(installerExe, ['--silent', '--no-autostart', '--no-kill-legacy', '--no-native-daemon', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outInstall], 20000);
    const installResult = JSON.parse(fs.readFileSync(outInstall, 'utf8'));
    assert.equal(installResult.ok, true);
    assert.equal(installResult.nativePluginDeployed, true);
    assert.equal(installResult.preservedExistingConfig, false);
    assert.deepEqual(installResult.injectedPages, ['Antigravity']);
    assert.deepEqual(JSON.parse(fs.readFileSync(sandboxHostCfgPath, 'utf8')).plugins['obsidian-prism'], { enabled: true });

    for (const rel of ['obsidian-prism-watcher.exe', 'obsidian-prism-installer.exe', 'manifest.json', 'style.css', '.watch.pid', 'runtime-channels/telemetry.js', 'runtime-channels/effortSlider.js', 'runtime-channels/workbenchEnhancer.js']) {
      assert.ok(fs.existsSync(path.join(installDir, ...rel.split('/'))), `Missing ${rel}`);
    }
    for (const rel of ['plugin.json', 'sidecars/daemon/sidecar.json', 'sidecars/daemon/main.mjs', 'vendor/thought-translator/translator-service.mjs', 'vendor/pulse-dashboard/sidecars/panel/store.mjs', 'config.json']) {
      assert.ok(fs.existsSync(path.join(nativePluginDir, ...rel.split('/'))), `Missing native plugin ${rel}`);
    }

    const injectedExpr = mockCdp.getLastInjectedExpr();
    assert.ok(injectedExpr);
    assert.doesNotThrow(() => new vm.Script(injectedExpr));
    assert.equal(injectedExpr.match(/"codeHash":"([^"]+)"/)[1], cdp.buildInjectExpression().match(/"codeHash":"([^"]+)"/)[1]);

    const onceOut = path.join(workDir, 'once.json');
    await runProcess(path.join(installDir, 'obsidian-prism-watcher.exe'), ['--once', '--dir', installDir, '--cdp-port', String(port), '--out', onceOut], 10000);
    assert.deepEqual(JSON.parse(fs.readFileSync(onceOut, 'utf8')).pages, ['Antigravity']);

    const beforeCallCount = mockCdp.getCalls().length;
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { key: 'palette', value: 'hacker-invalid' });
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { key: 'lightPreset', value: 'alabaster' });
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { key: 'palette', value: 'warm' });
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { action: 'patch-batch', entries: { accentTone: 'iris', cornerStyle: 'soft', ambientIntensity: '70', thoughtView: 'bilingual', codeLigatures: true } });
    await waitFor(() => {
      const p = JSON.parse(fs.readFileSync(path.join(installDir, 'config.json'), 'utf8'));
      return p.palette === 'warm' && p.lightPreset === 'alabaster' && p.accentTone === 'iris' && p.thoughtView === 'bilingual' ? p : null;
    });
    await waitFor(() => (mockCdp.getCalls().slice(beforeCallCount).some((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument') ? true : null));

    assert.equal(mockCdp.getThoughtInjectExprs().length, 0);
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { key: 'thoughtTranslate', value: 'ai' });
    const thoughtInjected = await waitFor(() => mockCdp.getThoughtInjectExprs().at(-1) || null);
    assert.doesNotThrow(() => new vm.Script(thoughtInjected));
    const beforeDisable = mockCdp.getCalls().length;
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { key: 'thoughtTranslate', value: 'off' });
    await waitFor(() => (mockCdp.getThoughtRemoveExprs().length > 0 && mockCdp.getCalls().slice(beforeDisable).some((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument') ? true : null));

    const daemonPidPath = path.join(nativePluginDir, '.daemon.pid');
    const watchLogPath = path.join(installDir, 'watch.log');
    const mockDaemonProc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', path.join(nativePluginDir, 'sidecars', 'daemon', 'main.mjs')], { stdio: 'ignore', windowsHide: true });
    try {
      fs.writeFileSync(daemonPidPath, JSON.stringify({ pid: mockDaemonProc.pid }), 'utf8');
      await waitFor(() => { const t = fs.existsSync(watchLogPath) ? fs.readFileSync(watchLogPath, 'utf8') : ''; return t.includes('检测到本地守护服务运行中') || t.includes('Watcher entering standby mode'); }, 6000, 120);
      fs.unlinkSync(daemonPidPath);
      await waitFor(() => { const t = fs.existsSync(watchLogPath) ? fs.readFileSync(watchLogPath, 'utf8') : ''; return t.includes('本地守护服务已离线') || t.includes('Watcher taking over live injection'); }, 6000, 120);
    } finally { try { mockDaemonProc.kill(); } catch {} }

    await runProcess(installerExe, ['--silent', '--no-autostart', '--no-kill-legacy', '--no-native-daemon', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outUpgrade], 20000);
    assert.equal(JSON.parse(fs.readFileSync(outUpgrade, 'utf8')).preservedExistingConfig, true);

    await runProcess(path.join(installDir, 'obsidian-prism-installer.exe'), ['--uninstall', '--silent', '--no-autostart', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outUninstall], 20000);
    const uninstallResult = JSON.parse(fs.readFileSync(outUninstall, 'utf8'));
    assert.equal(uninstallResult.ok, true);
    assert.equal(uninstallResult.selfDeleteScheduled, true);
    assert.equal(mockCdp.getLastRemovedExpr(), cdp.REMOVE_EXPRESSION);
    assert.ok(fs.existsSync(path.join(nativePluginDir, 'config.json')));
    assert.equal(fs.existsSync(path.join(nativePluginDir, 'plugin.json')), false);
    assert.equal(fs.existsSync(sandboxCachePath), false);
    assert.equal(fs.existsSync(sandboxSecretPath), true);
    assert.equal(fs.existsSync(sandboxUsageCachePath), true);
    await waitFor(() => !fs.existsSync(installDir), 20000, 150);
  } finally {
    try { const p = path.join(installDir, '.watch.pid'); if (fs.existsSync(p)) process.kill(parseInt(fs.readFileSync(p, 'utf8'), 10)); } catch {}
    await mockCdp.close();
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
});

test('installer.exe zero-Node bare-machine mode boots native Sidecar via ELECTRON_RUN_AS_NODE=1 and auto-respawns daemon', { skip: process.platform !== 'win32' ? 'Windows-only zero-Node native daemon E2E test' : false }, async () => {
  const workDir = mkTmp('ag-prism-zero-node-');
  const installerExe = path.join(workDir, 'installer.exe');
  const installDir = path.join(workDir, 'installed');
  const nativePluginDir = path.join(workDir, 'plugins', 'obsidian-prism');
  const outInstall = path.join(workDir, 'install.json');
  const outStatus = path.join(workDir, 'status.json');
  const outUninstall = path.join(workDir, 'uninstall.json');
  const mockCdp = createMockCdpServer({ extraTargets: [{ id: 'SWARM_FULL_VIEW_1', type: 'page', title: 'Untitled Conversation - antigravity - Antigravity', url: 'https://127.0.0.1:9999/?view=agent' }] });
  try {
    buildInstaller({ outputPath: installerExe });
    const port = await mockCdp.start();
    const strippedPath = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter((seg) => {
      if (!seg) return false;
      try { return !fs.existsSync(path.join(seg.trim(), 'node.exe')); } catch { return true; }
    }).join(path.delimiter);
    const realAgExe = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe') : '';
    const bareEnv = { ...process.env, PATH: strippedPath, Path: strippedPath };
    delete bareEnv.AG_PRISM_NO_NATIVE_DAEMON;
    if (!realAgExe || !fs.existsSync(realAgExe)) bareEnv.AG_PRISM_ELECTRON_EXE = process.execPath;

    await runProcess(installerExe, ['--silent', '--no-autostart', '--no-kill-legacy', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outInstall], 25000, bareEnv);
    const installRes = JSON.parse(fs.readFileSync(outInstall, 'utf8'));
    assert.equal(installRes.ok, true);
    assert.equal(installRes.nativeDaemonStarted, true);
    assert.ok(installRes.injectedPages.some((t) => t.startsWith('Untitled Conversation')));
    assert.equal(installRes.injectedPages.includes('Untitled'), false);

    await runProcess(installerExe, ['--status', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outStatus], 10000, bareEnv);
    assert.equal(JSON.parse(fs.readFileSync(outStatus, 'utf8')).nativeDaemonAlive, true);

    const requiredBindings = ['__agPrismSetting', '__agPrismMetricsCall', '__agPrismThoughtCall', '__agPrismUsageCall', '__agPrismRepoCall', '__agPrismOmniCall'];
    await waitFor(() => {
      const bound = new Set(mockCdp.getCalls().filter((c) => c.method === 'Runtime.addBinding' && c.params?.name).map((c) => c.params.name));
      return requiredBindings.every((b) => bound.has(b));
    }, 15000, 120);

    const pidFile = path.join(nativePluginDir, '.daemon.pid');
    const firstLock = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
    try { process.kill(firstLock.pid); } catch {}
    const respawned = await waitFor(() => {
      if (!fs.existsSync(pidFile)) return null;
      const p = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
      return p.pid > 0 && p.pid !== firstLock.pid ? p : null;
    }, 12000, 200);
    assert.notEqual(respawned.pid, firstLock.pid);

    await runProcess(installerExe, ['--uninstall', '--silent', '--no-autostart', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outUninstall], 25000, bareEnv);
    assert.equal(JSON.parse(fs.readFileSync(outUninstall, 'utf8')).ok, true);
  } finally {
    try { const p = path.join(nativePluginDir, '.daemon.pid'); if (fs.existsSync(p)) process.kill(JSON.parse(fs.readFileSync(p, 'utf8')).pid); } catch {}
    try { const w = path.join(installDir, '.watch.pid'); if (fs.existsSync(w)) process.kill(parseInt(fs.readFileSync(w, 'utf8'), 10)); } catch {}
    await mockCdp.close();
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
});

test('installer.exe v2.33.0+ compatibility: patches Antigravity.lnk, writes .relaunch-prompt-state.json once, and restores on uninstall', { skip: process.platform !== 'win32' ? 'Windows-only .lnk & relaunch-state E2E test' : false }, async () => {
  const workDir = mkTmp('ag-prism-v233-');
  const installerExe = path.join(workDir, 'installer.exe');
  const installDir = path.join(workDir, 'installed');
  const nativePluginDir = path.join(workDir, 'plugins', 'obsidian-prism');
  const shortcutDir = path.join(workDir, 'shortcuts');
  const fakeBinDir = path.join(workDir, 'fake-bin');
  const fakeAppData = path.join(workDir, 'appdata');
  const outInstall = path.join(workDir, 'install.json');
  const outUninstall = path.join(workDir, 'uninstall.json');
  for (const d of [shortcutDir, fakeBinDir, fakeAppData]) fs.mkdirSync(d, { recursive: true });

  const fakeAgExe = path.join(fakeBinDir, 'Antigravity.exe');
  const fakeToolsExe = path.join(fakeBinDir, 'antigravity-tools.exe');
  fs.writeFileSync(fakeAgExe, 'stub', 'utf8');
  fs.writeFileSync(fakeToolsExe, 'stub', 'utf8');
  const agLnk = path.join(shortcutDir, 'Antigravity.lnk');
  const toolsLnk = path.join(shortcutDir, 'Antigravity Tools.lnk');

  const createLnkPs = '$sh=New-Object -ComObject WScript.Shell; $s1=$sh.CreateShortcut($env:TEST_AG_LNK); $s1.TargetPath=$env:TEST_AG_EXE; $s1.Arguments="--reuse-window"; $s1.Save(); $s2=$sh.CreateShortcut($env:TEST_TOOLS_LNK); $s2.TargetPath=$env:TEST_TOOLS_EXE; $s2.Arguments="--helper"; $s2.Save();';
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', createLnkPs], {
    env: { ...process.env, TEST_AG_LNK: agLnk, TEST_AG_EXE: fakeAgExe, TEST_TOOLS_LNK: toolsLnk, TEST_TOOLS_EXE: fakeToolsExe },
  });
  const readLnkArgs = (lnkFile) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$sh=New-Object -ComObject WScript.Shell; Write-Output ($sh.CreateShortcut($env:TEST_LNK).Arguments)'], { encoding: 'utf8', env: { ...process.env, TEST_LNK: lnkFile } }).trim();
  const dummyBareHost = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });

  try {
    buildInstaller({ outputPath: installerExe });
    const testEnv = { ...process.env, APPDATA: fakeAppData, AG_PRISM_SHORTCUT_DIRS: shortcutDir, AG_PRISM_MOCK_BARE_HOST_PID: String(dummyBareHost.pid), AG_PRISM_MOCK_BARE_HOST_UPTIME_MS: '12000', AG_PRISM_MOCK_RELAUNCH_DECISION: 'no' };
    delete testEnv.NODE_ENV;
    delete testEnv.PRISM_NO_RELAUNCH_PROMPT;
    delete testEnv.AG_PRISM_NO_RELAUNCH_PROMPT;

    await runProcess(installerExe, ['--silent', '--no-autostart', '--no-kill-legacy', '--no-native-daemon', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--out', outInstall], 20000, testEnv);
    const installRes = JSON.parse(fs.readFileSync(outInstall, 'utf8'));
    assert.equal(installRes.ok, true);
    assert.equal(installRes.patchedShortcuts, 1);
    assert.equal(installRes.bareHostDetected, true);
    assert.equal(readLnkArgs(agLnk), '--reuse-window --remote-debugging-port=0');
    assert.equal(readLnkArgs(toolsLnk), '--helper');

    const promptStatePath = path.join(nativePluginDir, '.relaunch-prompt-state.json');
    const stateObj = await waitFor(() => {
      if (!fs.existsSync(promptStatePath)) return null;
      const p = JSON.parse(fs.readFileSync(promptStatePath, 'utf8'));
      return p.hostPid === dummyBareHost.pid && p.decision === 'no' ? p : null;
    }, 8000, 150);
    assert.ok(String(stateObj.hostKey).startsWith(`${dummyBareHost.pid}:`));

    await runProcess(installerExe, ['--uninstall', '--silent', '--no-autostart', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--out', outUninstall], 20000, testEnv);
    assert.equal(JSON.parse(fs.readFileSync(outUninstall, 'utf8')).restoredShortcuts, 1);
    assert.equal(readLnkArgs(agLnk), '--reuse-window');
    assert.equal(readLnkArgs(toolsLnk), '--helper');
  } finally {
    try { dummyBareHost.kill(); } catch {}
    try { const w = path.join(installDir, '.watch.pid'); if (fs.existsSync(w)) process.kill(parseInt(fs.readFileSync(w, 'utf8'), 10)); } catch {}
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
});

test('Windows installer.exe --uninstall --purge-data removes usage rollup cache & safe override while sparing redline/hijacked files', { skip: process.platform !== 'win32' ? 'Windows-only installer.exe --purge-data E2E test' : false }, async () => {
  const workDir = mkTmp('ag-prism-win-purge-usage-');
  const installerExe = path.join(workDir, 'installer.exe');
  const installDir = path.join(workDir, 'installed');
  const geminiDir = path.join(workDir, '.gemini');
  const cfgDir = path.join(geminiDir, 'config');
  const nativePluginDir = path.join(cfgDir, 'plugins', 'obsidian-prism');
  const overrideDir = path.join(workDir, 'override');
  const redlineDir = path.join(geminiDir, 'antigravity', 'conversations_archive');
  for (const d of [nativePluginDir, installDir, overrideDir, redlineDir]) fs.mkdirSync(d, { recursive: true });

  const usageCachePath = path.join(cfgDir, 'obsidian-prism-usage-rollup-cache.json');
  const safeOverridePath = path.join(overrideDir, 'obsidian-prism-usage-rollup-cache.json');
  const thoughtCfgPath = path.join(cfgDir, 'obsidian-prism-thought.json');
  const wallpaperCfgPath = path.join(cfgDir, 'obsidian-prism-wallpaper.json');
  const hijackedPath = path.join(overrideDir, 'important-user-data.json');
  const redlinePath = path.join(redlineDir, 'obsidian-prism-usage-rollup-cache.json');
  for (const [p, v] of [[usageCachePath, '{}'], [safeOverridePath, '{}'], [thoughtCfgPath, '{}'], [wallpaperCfgPath, '{}'], [hijackedPath, '{"keep":true}'], [redlinePath, '{"archive":true}']]) fs.writeFileSync(p, v, 'utf8');

  try {
    buildInstaller({ outputPath: installerExe });
    const outPurge = path.join(workDir, 'purge.json');
    await runProcess(installerExe, ['--uninstall', '--silent', '--no-autostart', '--purge-data', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--out', outPurge], 20000, { ...process.env, AG_PRISM_GEMINI_CONFIG_DIR: cfgDir, PRISM_USAGE_CACHE_PATH: safeOverridePath });
    assert.equal(JSON.parse(fs.readFileSync(outPurge, 'utf8')).ok, true);
    for (const gone of [usageCachePath, safeOverridePath, thoughtCfgPath, wallpaperCfgPath]) assert.equal(fs.existsSync(gone), false);

    for (const dangerousTarget of [hijackedPath, redlinePath]) {
      await runProcess(installerExe, ['--uninstall', '--silent', '--no-autostart', '--purge-data', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--out', path.join(workDir, 'guard.json')], 20000, { ...process.env, AG_PRISM_GEMINI_CONFIG_DIR: cfgDir, PRISM_USAGE_CACHE_PATH: dangerousTarget });
    }
    assert.equal(fs.existsSync(hijackedPath), true);
    assert.equal(fs.existsSync(redlinePath), true);
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
});

test('Windows C# InstallerI18n priority, WinForms button fit, and bilingual E2E CLI (#37)', { skip: process.platform !== 'win32' ? 'Windows-only C# InstallerI18n runtime & E2E test' : false }, async () => {
  const csc = findWindowsCsc();
  const tmpDir = mkTmp('ag-prism-cs-i18n-');
  const mockCdp = createMockCdpServer();
  const installDir = path.join(tmpDir, 'installed');
  const nativePluginDir = path.join(tmpDir, 'plugins', 'obsidian-prism');
  try {
    const probeCs = path.join(tmpDir, 'I18nProbe.cs');
    const probeExe = path.join(tmpDir, 'i18n-probe.exe');
    fs.writeFileSync(probeCs, [
      'using System; using System.Collections.Generic; using System.Drawing; using System.Globalization; using System.Threading; using System.Windows.Forms; using AgyClaudeStyle;',
      'class I18nProbe {',
      '  static int M(string t, bool b) { using (Font f = new Font("Segoe UI", 9.5f, b ? FontStyle.Bold : FontStyle.Regular)) return TextRenderer.MeasureText(t, f, Size.Empty, TextFormatFlags.NoPrefix).Width; }',
      '  static void Main() {',
      '    Console.OutputEncoding = System.Text.Encoding.UTF8;',
      '    var res = new Dictionary<string, object>(StringComparer.Ordinal);',
      '    Environment.SetEnvironmentVariable("AG_PRISM_LANG", null); InstallerI18n.SetPreferredLang(null);',
      '    Thread.CurrentThread.CurrentUICulture = new CultureInfo("en-US"); res["en"] = InstallerI18n.EffectiveLang; res["capEn"] = CdpHelper.GetCdpRelaunchPromptCaption(); res["txtEn"] = CdpHelper.GetCdpRelaunchPromptText();',
      '    Thread.CurrentThread.CurrentUICulture = new CultureInfo("zh-CN"); res["zh"] = InstallerI18n.EffectiveLang; res["capZh"] = CdpHelper.GetCdpRelaunchPromptCaption();',
      '    Environment.SetEnvironmentVariable("AG_PRISM_LANG", "en"); res["envEn"] = InstallerI18n.EffectiveLang;',
      '    InstallerI18n.SetPreferredLang("zh"); res["cliZh"] = InstallerI18n.EffectiveLang;',
      '    string p1 = null, p2 = null; int i1 = 0, i2 = 0;',
      '    res["p1"] = InstallerI18n.TryParseLangArg(new[] { "--lang", "en" }, ref i1, out p1) && i1 == 1 && p1 == "en";',
      '    res["p2"] = InstallerI18n.TryParseLangArg(new[] { "--lang=zh-CN" }, ref i2, out p2) && i2 == 0 && p2 == "zh-CN";',
      '    res["w"] = new Dictionary<string, object> { { "u", M("Uninstall & Reset", false) }, { "o", M("Open Config Dir", false) }, { "r", M("Reinstall / Update", true) }, { "l", M("Launch Antigravity", false) }, { "d", M("Done & Close", false) } };',
      '    Console.Write(MiniJson.Stringify(res, false));',
      '  } }',
    ].join('\n'), 'utf8');
    execFileSync(csc, ['/nologo', '/utf8output', '/codepage:65001', '/warnaserror', '/target:exe', `/out:${probeExe}`, '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.Net.Http.dll', '/r:System.Windows.Forms.dll', path.join(ROOT_DIR, 'installer', 'common', 'MiniJson.cs'), path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), probeCs], { stdio: 'pipe' });
    const out = JSON.parse(execFileSync(probeExe, [], { encoding: 'utf8' }));
    assert.equal(out.en, 'en');
    assert.equal(out.zh, 'zh');
    assert.equal(out.envEn, 'en');
    assert.equal(out.cliZh, 'zh');
    assert.equal(out.p1, true);
    assert.equal(out.p2, true);
    assert.equal(out.capEn, 'Obsidian Prism · Restore UI Connection');
    assert.equal(/[\u4e00-\u9fa5]/.test(out.txtEn), false);
    assert.ok(out.w.u <= 124 && out.w.o <= 110 && out.w.r <= 132 && out.w.l <= 132 && out.w.d <= 98);

    const installerExe = path.join(tmpDir, 'installer.exe');
    buildInstaller({ outputPath: installerExe });
    const port = await mockCdp.start();
    const outHelpEn = path.join(tmpDir, 'help-en.txt');
    const outInstallEn = path.join(tmpDir, 'install-en.json');
    const outUninstallEn = path.join(tmpDir, 'uninstall-en.json');
    await runProcess(installerExe, ['--help', '--lang', 'en', '--out', outHelpEn], 10000);
    const helpEn = fs.readFileSync(outHelpEn, 'utf8');
    assert.equal(/[\u4e00-\u9fa5]/.test(helpEn), false);
    assert.ok(helpEn.includes('Obsidian Prism Installer for Windows'));

    await runProcess(installerExe, ['--silent', '--lang=en', '--no-autostart', '--no-kill-legacy', '--no-native-daemon', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outInstallEn], 20000, { ...process.env, AG_PRISM_LANG: 'zh' });
    const installEnRes = JSON.parse(fs.readFileSync(outInstallEn, 'utf8'));
    assert.equal(installEnRes.ok, true);
    assert.equal(/[\u4e00-\u9fa5]/.test(installEnRes.headline + installEnRes.detail), false);
    await runProcess(installerExe, ['--uninstall', '--silent', '--no-autostart', '--install-dir', installDir, '--plugin-dir', nativePluginDir, '--cdp-port', String(port), '--out', outUninstallEn], 20000, { ...process.env, AG_PRISM_LANG: 'en' });
    assert.equal(JSON.parse(fs.readFileSync(outUninstallEn, 'utf8')).ok, true);
  } finally {
    try { const p = path.join(installDir, '.watch.pid'); if (fs.existsSync(p)) process.kill(parseInt(fs.readFileSync(p, 'utf8'), 10)); } catch {}
    await mockCdp.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Windows C# CdpClient 53-key schema runtime parity: defaults, validators, tolerance & zero silent key drop', { skip: process.platform !== 'win32' ? 'Windows-only csc runtime verification' : false }, () => {
  const csc = findWindowsCsc();
  const tmpDir = mkTmp('ag-prism-cs-schema54-');
  try {
    const cfgDir = path.join(tmpDir, 'plugin');
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.writeFileSync(path.join(cfgDir, 'manifest.json'), JSON.stringify({
      version: cdp.PLUGIN_VERSION, styleId: cdp.STYLE_ID, settingBinding: cdp.SETTING_BINDING,
      parts: ['ui-runtime.js'], defaultConfig: { palette: 'obsidian', language: 'auto' }, validators: { palette: ['host', 'obsidian', 'warm', 'claude'] },
    }), 'utf8');
    fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify({
      lang: 'yue', palette: 'claude', performanceMode: 'eco', ignoreReducedMotion: 'on', sidebarCompact: 'not-on',
      autoArchiveOnExit: 'true', effortMemory: false, periodicModelPicker: true, mascot: 'r:c1,k1+m',
      chatFontCustom: 'Inter\r\nBad\0Name', codeFontCustom: 12345, telemetryQuotaMode: null, targetFps: '999',
      pollIntervalMs: 'not-a-number', autoPromptCdpRelaunch: 'on', autoRelaunchOnBareLaunch: false, customFutureKey: 'preserve-me',
    }), 'utf8');

    const probeCs = path.join(tmpDir, 'SchemaProbe.cs');
    const probeExe = path.join(tmpDir, 'schema-probe.exe');
    fs.writeFileSync(probeCs, [
      'using System; using System.Collections.Generic; using System.IO; using AgyClaudeStyle;',
      'class SchemaProbe { static void Main(string[] args) {',
      '  Console.OutputEncoding = System.Text.Encoding.UTF8;',
      '  string dir = args[0]; var m = PluginManifest.Load(dir);',
      '  var defaults = CdpHelper.CreateDefaultConfig(); var validators = CdpHelper.CreateDefaultValidators();',
      '  var readBefore = CdpHelper.ReadConfig(dir, m);',
      '  var valChecks = new Dictionary<string, object>(StringComparer.Ordinal) {',
      '    { "quotaCompact", CdpHelper.ValidateConfigEntry(m, "telemetryQuotaMode", "compact") },',
      '    { "quotaBad", CdpHelper.ValidateConfigEntry(m, "telemetryQuotaMode", "full") },',
      '    { "pollOkMin", CdpHelper.ValidateConfigEntry(m, "pollIntervalMs", 500) },',
      '    { "pollLow", CdpHelper.ValidateConfigEntry(m, "pollIntervalMs", 499) },',
      '    { "optBareFalse", CdpHelper.ValidateConfigEntry(m, "autoRelaunchOnBareLaunch", false) },',
      '    { "optBareStr", CdpHelper.ValidateConfigEntry(m, "autoRelaunchOnBareLaunch", "off") },',
      '    { "mascotRosterOk", CdpHelper.ValidateConfigEntry(m, "mascot", "r:c1,d1+m") },',
      '    { "mascotRosterDup", CdpHelper.ValidateConfigEntry(m, "mascot", "r:c1,c1") },',
      '    { "unknownKey", CdpHelper.ValidateConfigEntry(m, "totallyUnknownKey", "x") }',
      '  };',
      '  var patch = new Dictionary<string, object>(StringComparer.Ordinal) { { "telemetryQuotaMode", "both" }, { "lightPreset", "alabaster" }, { "pollIntervalMs", 4000 }, { "autoPromptCdpRelaunch", false }, { "mascot", "r:c1,d1+m" }, { "invalidIgnored", "nope" } };',
      '  bool updated = CdpHelper.UpdateConfigBatch(dir, m, patch);',
      '  var persisted = MiniJson.ParseObject(File.ReadAllText(Path.Combine(dir, "config.json"), System.Text.Encoding.UTF8));',
      '  Console.Write(MiniJson.Stringify(new Dictionary<string, object>(StringComparer.Ordinal) { { "defaults", defaults }, { "validators", validators }, { "readBefore", readBefore }, { "valChecks", valChecks }, { "updated", updated }, { "persisted", persisted } }, false));',
      '} }',
    ].join('\n'), 'utf8');
    execFileSync(csc, ['/nologo', '/utf8output', '/codepage:65001', '/warnaserror', '/target:exe', `/out:${probeExe}`, '/r:System.dll', '/r:System.Core.dll', '/r:System.Net.Http.dll', path.join(ROOT_DIR, 'installer', 'common', 'MiniJson.cs'), path.join(ROOT_DIR, 'installer', 'common', 'CdpClient.cs'), probeCs], { stdio: 'pipe' });
    const res = JSON.parse(execFileSync(probeExe, [cfgDir], { encoding: 'utf8' }));
    assert.deepEqual(res.defaults, cdp.DEFAULT_CONFIG);
    assert.deepEqual(res.validators, cdp.VALIDATORS);
    assert.equal(res.readBefore.language, 'zh-CN');
    assert.equal(res.readBefore.palette, 'warm');
    assert.equal(res.readBefore.chatFontCustom, 'InterBadName');
    assert.equal(res.readBefore.codeFontCustom, '');
    assert.equal(Object.prototype.hasOwnProperty.call(res.readBefore, 'autoPromptCdpRelaunch'), false);
    assert.equal(res.readBefore.customFutureKey, 'preserve-me');
    assert.equal(res.valChecks.quotaCompact, true);
    assert.equal(res.valChecks.quotaBad, false);
    assert.equal(res.valChecks.pollOkMin, true);
    assert.equal(res.valChecks.pollLow, false);
    assert.equal(res.valChecks.optBareFalse, true);
    assert.equal(res.valChecks.optBareStr, false);
    assert.equal(res.valChecks.mascotRosterOk, true);
    assert.equal(res.valChecks.mascotRosterDup, false);
    assert.equal(res.valChecks.unknownKey, false);
    assert.equal(res.updated, true);
    for (const k of Object.keys(cdp.DEFAULT_CONFIG)) assert.ok(Object.prototype.hasOwnProperty.call(res.persisted, k), `Dropped key ${k}`);
    assert.equal(Object.prototype.hasOwnProperty.call(res.persisted, 'invalidIgnored'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. macOS Installer, Swift Contracts, Launch Guard & Lossless Launcher
// ============================================================================

test('buildIcns & generateInfoPlist produce valid Apple ICNS container and XML-escaped Info.plist', () => {
  const icns = buildIcns();
  assert.equal(icns.subarray(0, 4).toString('ascii'), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
  let offset = 8;
  const types = [];
  const pngMagic = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  while (offset < icns.length) {
    const chunkType = icns.subarray(offset, offset + 4).toString('ascii');
    const chunkLen = icns.readUInt32BE(offset + 4);
    assert.ok(chunkLen > 16);
    assert.deepEqual(icns.subarray(offset + 8, offset + 16), pngMagic);
    types.push(chunkType);
    offset += chunkLen;
  }
  assert.equal(offset, icns.length);
  assert.ok(types.includes('icp4') && types.includes('ic08') && types.includes('ic10'));

  const plist = generateInfoPlist('1.2.3-beta&1<test>');
  assert.ok(plist.includes('<key>CFBundleExecutable</key>'));
  assert.ok(plist.includes('<string>Obsidian Prism</string>'));
  assert.ok(plist.includes('<string>io.github.rmvdesi.obsidian-prism</string>'));
  assert.ok(plist.includes('<key>NSAllowsLocalNetworking</key>'));
  assert.ok(plist.includes('<string>1.2.3-beta&amp;1&lt;test&gt;</string>'));
});

test('macOS Swift Setup, Watcher, CdpClient & LaunchGuard contracts: LaunchAgent, P1-4 symlinks, Issue #38 relaunch, i18n, Launch Guard & pipe hygiene', () => {
  const setupSwift = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Setup', 'main.swift'), 'utf8');
  const watcherSwift = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Watcher', 'main.swift'), 'utf8');
  const cdpSwift = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'CdpClient.swift'), 'utf8');
  const launchGuardSwift = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'LaunchGuard.swift'), 'utf8');
  const buildMacosSrc = fs.readFileSync(path.join(ROOT_DIR, 'scripts', 'build-macos.mjs'), 'utf8');

  // 1) LaunchAgent, Sidecar yield, Ch5, stripForeignMount, alias normalization & refreshConfig
  assert.match(setupSwift, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(setupSwift, /<key>LimitLoadToSessionType<\/key>\s*<string>Aqua<\/string>/);
  assert.match(setupSwift, /<key>ProcessType<\/key>\s*<string>Background<\/string>/);
  for (const tok of ['--plugin-dir', 'ensureNativeDaemonRunning', '"obsidian-prism-usage-rollup-cache.json"', '"obsidian-prism-wallpaper.json"', 'PRISM_USAGE_CACHE_PATH', 'shouldCleanHostLaunchAgent', 'var createLauncher = true', '"--create-launcher"', '"--no-launcher"', 'O_NOFOLLOW', 'io.github.rmvdesi.obsidian-prism.launcher', 'Contents/Resources/.obsidian-prism-launcher', 'isManagedLauncherBundle(at:', 'removeLosslessLauncherIfManaged(', 'var noAutoRelaunch = false', '"--auto-relaunch"', '"--no-auto-relaunch"', 'CdpHelper.buildWatcherWatchArgs(']) {
    assert.ok(setupSwift.includes(tok), `Setup/main.swift missing: ${tok}`);
  }
  for (const tok of ['ELECTRON_RUN_AS_NODE', 'Antigravity Helper', 'ensureNativeDaemonRunning', 'syncHostPluginRegistry', 'obsidian-prism-thought-cache.json', 'isBareAuxiliaryTarget', 'checkHostIdentity', '--remote-debugging-port=0', 'findBareAntigravityMainProcess', '.relaunch-prompt-state.json', 'relaunchAntigravityWithCdp', 'bundleUnchanged', '__agPrismThought?.sync?.(effectiveCfg)', 'isEligibleTarget', 'reconcileConfigAliases', '__fromFile', 'static func shouldEnableThought(', 'static func buildThoughtExpression(', 'static let thoughtRemoveExpression', 'vendor/thought-translator/thought-client.js', 'vendor/thought-translator/thought-settings-ui.js', 'vendor/thought-translator/tool-step-verbs.js', 'resolveSafePluginFile', 'abortIfStillAlive: Bool = false', 'requestNativeGracefulQuit(pid: host.pid)', 'if abortIfStillAlive {']) {
    assert.ok(cdpSwift.includes(tok), `CdpClient.swift missing: ${tok}`);
  }
  assert.equal(cdpSwift.includes('obsidian-prism-usage-rollup-cache.json'), false);
  assert.ok(cdpSwift.includes('if ruleStr == "string"') && cdpSwift.includes('sv.utf16.count <= 160') && cdpSwift.includes('unicodeScalars.contains'));

  const thoughtRemoveMatch = cdpSwift.match(/static let thoughtRemoveExpression:\s*String\s*=\s*"""\r?\n([\s\S]*?)\r?\n\s*"""/);
  assert.ok(thoughtRemoveMatch);
  assert.doesNotThrow(() => new vm.Script(thoughtRemoveMatch[1]));
  assert.ok(thoughtRemoveMatch[1].includes('window.__agPrismThought?.destroy?.()') && thoughtRemoveMatch[1].includes('delete window.__agPrismThoughtSettingsUi'));

  const stripMatch = cdpSwift.match(/const stripForeignMount = \(\) => \{[\s\S]*?sb\.append\("    \};\\n"\)/);
  assert.ok(stripMatch);
  for (const modDestroy of ['window.__agPrismTelemetry?.destroy?.()', 'window.__agPrismEffortSlider?.destroy?.()', 'window.__agPrismThought?.destroy?.()', 'window.__agPrismOmni?.destroy?.()', 'window.__agPrismContextMenu?.destroy?.()', 'window.__agPrism?.destroy?.()', 'delete window.__agPrismOmni', 'delete window.__agPrism;']) {
    assert.ok(stripMatch[0].includes(modDestroy));
  }

  for (const tok of ['ensureNativeDaemonRunning', 'isNativeDaemonAlive', 'patch-batch', 'isTrustedMainFrameBinding', 'var thoughtScriptId: String?', 'CdpHelper.shouldEnableThought(', 'CdpHelper.buildThoughtExpression(', 'CdpHelper.thoughtRemoveExpression', 'autoRelaunchInFlight', 'LaunchGuard.runWatchWithOptionalObserver(', 'LaunchGuard.runSelfTest()', '"--auto-relaunch"', '"--no-auto-relaunch"', '"--self-test-launch-guard"']) {
    assert.ok(watcherSwift.includes(tok), `Watcher/main.swift missing: ${tok}`);
  }
  assert.ok(buildMacosSrc.includes('collectNativePluginEntries') && buildMacosSrc.includes('collectOptionalOmniTopEntries') && buildMacosSrc.includes("'-volname', 'Obsidian Prism'") && buildMacosSrc.includes('LaunchGuard.swift') && buildMacosSrc.includes("frameworks: ['AppKit']"));

  // 2) P1-4 /tmp & /var normalization and fail-closed non-ENOENT attributesOfItem
  const normFn = setupSwift.match(/private static func normalizeSystemRootPrefix\([\s\S]*?\n    \}/)?.[0] || '';
  assert.ok(normFn.includes('if clean == "/tmp" { return "/private/tmp" }') && normFn.includes('if clean == "/var" { return "/private/var" }'));
  const isSymBlock = setupSwift.match(/private static func isSymbolicLink\([\s\S]*?\n    \}/)?.[0] || '';
  assert.equal(isSymBlock.includes('try? FileManager.default.attributesOfItem'), false);
  assert.ok(isSymBlock.includes('return !isNoSuchFileError(error)'));
  const chainBlock = setupSwift.match(/private static func hasSymbolicLinkInChain\([\s\S]*?\n    \}/)?.[0] || '';
  assert.ok(chainBlock.includes('normalizeSystemRootPrefix(targetDir)') && chainBlock.includes('return !reachedStop'));
  const purgeBlock = setupSwift.match(/private static func purgeUserPluginData\([\s\S]*?\n    \}/)?.[0] || '';
  assert.ok(purgeBlock.includes('!hasSymbolicLinkInChain(parentDir, stopRoot: allowed.stopRoot)') && purgeBlock.includes('isRegularFileNoSymlink(allowed.path)'));

  // 3) Issue #38 relaunch: .app normalization, process family + SingletonLock wait, ELECTRON_RUN_AS_NODE strip, open -na
  assert.equal(installPluginMod.normalizeMacosAntigravityAppPath('/Applications/Antigravity.app/Contents/MacOS/Antigravity'), '/Applications/Antigravity.app');
  assert.equal(installPluginMod.normalizeMacosAntigravityAppPath('/Users/test/Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper'), '/Users/test/Applications/Antigravity.app');
  assert.equal(installPluginMod.normalizeMacosAntigravityAppPath(''), '/Applications/Antigravity.app');
  assert.equal(installPluginMod.normalizeMacosAntigravityAppPath('/usr/local/bin/not-a-bundle'), '/Applications/Antigravity.app');

  const relaunchBody = cdpSwift.match(/static func relaunchAntigravityWithCdp\([\s\S]*?\n    \}/)?.[0] || '';
  for (const tok of ['normalizeAntigravityAppPath(host.appPath)', 'listRunningAppFamilyPids(appPath: normalizedAppPath', 'isSingletonLockHeld(lockPath: lockPath)', 'kill(pid, SIGTERM)', 'cleanEnv.removeValue(forKey: "ELECTRON_RUN_AS_NODE")', 'openProc.arguments = ["-na", normalizedAppPath, "--args", cdpOptInFlag]', 'findRunningAntigravityWithCdp(appPath: normalizedAppPath)']) {
    assert.ok(relaunchBody.includes(tok), `relaunchAntigravityWithCdp missing: ${tok}`);
  }
  const launchClick = setupSwift.match(/@objc private func handleLaunchAgClick\([\s\S]*?\n    \}/)?.[0] || '';
  assert.ok(launchClick.includes('removeValue(forKey: "ELECTRON_RUN_AS_NODE")') && launchClick.includes('"-na"'));

  // 4) LaunchGuard.swift & schema SSOT
  assert.deepEqual(cdp.CONFIG_SCHEMA.autoRelaunchOnBareLaunch, { type: 'boolean', optional: true, strictBoolean: true, inValidators: false });
  assert.equal(cdp.validateConfigEntry('autoRelaunchOnBareLaunch', true), true);
  assert.equal(cdp.validateConfigEntry('autoRelaunchOnBareLaunch', false), true);
  assert.equal(cdp.validateConfigEntry('autoRelaunchOnBareLaunch', 'always'), false);
  for (const tok of ['struct BareLaunchRelaunchPolicy', 'mutating func recordCdpConfirmed() -> Bool', 'case skipUnconfirmedCooldown', 'case skipBurstLimit', 'defaultMaxColdStartUptimeMs: Int64 = 5000', 'static func hasRemoteDebuggingPortFlag(', 'static func isHostPluginExplicitlyDisabled(', 'static func requestNativeGracefulQuit(pid: Int32) -> Bool', 'NSWorkspace.didLaunchApplicationNotification', 'nsApp.setActivationPolicy(.prohibited)', 'isAutoRelaunchOnBareLaunchEnabled(', 'findRunningAntigravityWithCdp(appPath: bundlePath)', 'SSH_CONNECTION', 'LAUNCH_GUARD_SELF_TEST_OK']) {
    assert.ok(launchGuardSwift.includes(tok), `LaunchGuard.swift missing: ${tok}`);
  }
  assert.equal(launchGuardSwift.includes('forceTerminate'), false);
  assert.equal(launchGuardSwift.includes('SIGKILL'), false);
  assert.equal(launchGuardSwift.includes('app.asar'), false);

  // 5) readProcessOutput pipe-descriptor hygiene across all 3 Swift modules
  const helperBody = cdpSwift.match(/static func readProcessOutput\(_ process: Process\) throws -> Data \{[\s\S]*?\n    \}/)?.[0] || '';
  assert.ok(helperBody.includes('try autoreleasepool {') && helperBody.includes('try? output.fileHandleForReading.close()') && helperBody.includes('try? output.fileHandleForWriting.close()') && helperBody.includes('process.standardError = FileHandle.nullDevice'));
  assert.ok(helperBody.indexOf('readDataToEndOfFile()') > 0 && helperBody.indexOf('process.waitUntilExit()') > helperBody.indexOf('readDataToEndOfFile()'));
  assert.equal((cdpSwift.match(/\bPipe\(\)/g) || []).length, 1);
  assert.equal((launchGuardSwift.match(/\bPipe\(\)/g) || []).length, 0);
  assert.equal((watcherSwift.match(/\bPipe\(\)/g) || []).length, 0);
  assert.equal((cdpSwift.match(/CdpHelper\.readProcessOutput\(/g) || []).length, 5);
  assert.equal((launchGuardSwift.match(/CdpHelper\.readProcessOutput\(/g) || []).length, 2);
  assert.equal((watcherSwift.match(/CdpHelper\.readProcessOutput\(/g) || []).length, 1);

  // 6) Issue #37 bilingual Swift i18n: zero unwrapped Chinese strings across all 4 Swift files
  const i18nBlock = cdpSwift.match(/enum InstallerI18n \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(i18nBlock.indexOf('parseCliLang(args)') > 0 && i18nBlock.indexOf('environment["AG_PRISM_LANG"]') > i18nBlock.indexOf('parseCliLang(args)') && i18nBlock.indexOf('preferredLanguages.first') > i18nBlock.indexOf('environment["AG_PRISM_LANG"]'));
  for (const [name, src] of [['CdpClient.swift', cdpSwift], ['LaunchGuard.swift', launchGuardSwift], ['Setup/main.swift', setupSwift], ['Watcher/main.swift', watcherSwift]]) {
    const lines = src.split('\n');
    let insideTr = false;
    let insideShellGen = false;
    let trDepth = 0;
    const unwrapped = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (trimmed.startsWith('//')) continue;
      if (line.includes('func generateLauncherShellScript')) insideShellGen = true;
      if (insideShellGen && trimmed.startsWith('return lines.joined')) { insideShellGen = false; continue; }
      const codePart = line.replace(/\/\/.*$/, '');
      if (!insideTr && codePart.includes('InstallerI18n.tr(')) {
        const rest = codePart.slice(codePart.indexOf('InstallerI18n.tr(') + 'InstallerI18n.tr'.length);
        trDepth = 0;
        let inStr = false;
        for (let k = 0; k < rest.length; k++) {
          const c = rest[k];
          if (inStr) { if (c === '\\') { k++; continue; } if (c === '"') inStr = false; }
          else { if (c === '"') inStr = true; else if (c === '(') trDepth++; else if (c === ')') { trDepth--; if (trDepth === 0) break; } }
        }
        if (trDepth > 0) insideTr = true;
        continue;
      }
      if (insideTr) {
        let inStr = false;
        for (let k = 0; k < codePart.length; k++) {
          const c = codePart[k];
          if (inStr) { if (c === '\\') { k++; continue; } if (c === '"') inStr = false; }
          else { if (c === '"') inStr = true; else if (c === '(') trDepth++; else if (c === ')') { trDepth--; if (trDepth === 0) { insideTr = false; break; } } }
        }
        continue;
      }
      if (insideShellGen) continue;
      if (name === 'Setup/main.swift' && codePart.includes('logContent.contains("[✓] 已注入 obsidian-prism:")')) continue;
      if (/[\u4e00-\u9fff]/.test(codePart)) unwrapped.push(`${name}:${i + 1}: ${trimmed}`);
    }
    assert.deepEqual(unwrapped, [], `Unwrapped Chinese strings in ${name}: ${unwrapped.join('; ')}`);
  }
});

test('macOS lossless wrapper launcher: sandbox creation, Info.plist/marker/script validation, symlink refusal, and Fail-Closed uninstall', async () => {
  const workDir = mkTmp('ag-prism-launcher-test-');
  const launcherDir = path.join(workDir, 'Applications');
  const iconFile = path.join(workDir, 'AppIcon.icns');
  fs.writeFileSync(iconFile, buildIcns());
  try {
    assert.equal(installPluginMod.parseCliArgs(['node', 'install-plugin.cjs', '--install']).createLauncher, undefined);
    const cliCreate = installPluginMod.parseCliArgs(['node', 'install-plugin.cjs', '--install', '--create-launcher', '--launcher-dir', launcherDir]);
    assert.equal(cliCreate.createLauncher, true);
    assert.equal(cliCreate.launcherDir, launcherDir);
    assert.equal(installPluginMod.parseCliArgs(['node', 'install-plugin.cjs', '--install', '--no-launcher']).createLauncher, false);

    const trickyTarget = "/Users/O'Brien/My Apps/Antigravity.app/Contents/MacOS/Antigravity";
    const created = installPluginMod.createMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir, stopRoot: workDir, targetApp: trickyTarget, version: cdp.PLUGIN_VERSION, iconPath: iconFile });
    assert.equal(created.supported, true);
    assert.equal(created.created, true);
    assert.equal(created.iconCopied, true);
    assert.equal(created.targetApp, "/Users/O'Brien/My Apps/Antigravity.app");
    assert.equal(path.basename(created.appPath), 'Antigravity Prism.app');

    const plist = fs.readFileSync(created.plistPath, 'utf8');
    assert.ok(plist.includes('<string>io.github.rmvdesi.obsidian-prism.launcher</string>') && plist.includes('<string>Antigravity Prism</string>') && plist.includes('<string>launch</string>'));
    assert.match(plist, /<key>LSUIElement<\/key>\s*<false\/>/);
    const marker = JSON.parse(fs.readFileSync(created.markerPath, 'utf8'));
    assert.equal(marker.managedBy, 'obsidian-prism');
    assert.equal(marker.targetApp, "/Users/O'Brien/My Apps/Antigravity.app");

    const script = fs.readFileSync(created.launchScriptPath, 'utf8');
    assert.ok(script.startsWith('#!/bin/sh\n'));
    assert.ok(script.includes("PREFERRED_APP='/Users/O'\\''Brien/My Apps/Antigravity.app'"));
    assert.ok(script.includes('unset ELECTRON_RUN_AS_NODE'));
    assert.ok(script.includes('exec /usr/bin/open -na "$TARGET_APP" --args --remote-debugging-port=0'));
    assert.equal(script.includes('eval '), false);
    for (const shBin of ['sh', 'C:\\Program Files\\Git\\bin\\sh.exe']) {
      const shRes = spawnSync(shBin, ['-n', created.launchScriptPath], { encoding: 'utf8' });
      if (!shRes.error) { assert.equal(shRes.status, 0); break; }
    }

    const updated = installPluginMod.createMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir, stopRoot: workDir, targetApp: '/Applications/Antigravity.app', version: cdp.PLUGIN_VERSION });
    assert.equal(updated.updated, true);
    assert.equal(installPluginMod.isManagedMacosLauncherBundle(created.appPath), true);

    const removed = installPluginMod.removeMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir, stopRoot: workDir });
    assert.equal(removed.removed, true);
    assert.equal(fs.existsSync(created.appPath), false);

    const userApp = path.join(launcherDir, 'Antigravity Prism.app');
    fs.mkdirSync(path.join(userApp, 'Contents'), { recursive: true });
    fs.writeFileSync(path.join(userApp, 'Contents', 'Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.user.custom.app</string></dict></plist>\n');
    const userSentinel = path.join(userApp, 'Contents', 'user-data.txt');
    fs.writeFileSync(userSentinel, 'do-not-delete');
    assert.throws(() => installPluginMod.createMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir, stopRoot: workDir }), /unmanaged app bundle/i);
    const refusedUninstall = installPluginMod.removeMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir, stopRoot: workDir });
    assert.equal(refusedUninstall.refused, true);
    assert.equal(refusedUninstall.reason, 'unmanaged-bundle');
    assert.equal(fs.readFileSync(userSentinel, 'utf8'), 'do-not-delete');
    fs.rmSync(userApp, { recursive: true, force: true });

    const innocentTarget = path.join(workDir, 'innocent-real-dir');
    fs.mkdirSync(innocentTarget, { recursive: true });
    fs.writeFileSync(path.join(innocentTarget, 'keep.txt'), 'safe');
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    fs.symlinkSync(innocentTarget, userApp, linkType);
    assert.throws(() => installPluginMod.createMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir, stopRoot: workDir }), /symbolic link/i);
    assert.equal(installPluginMod.removeMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir, stopRoot: workDir }).reason, 'symlink');
    fs.rmSync(userApp, { recursive: true, force: true });

    const symParent = path.join(workDir, 'SymApplications');
    fs.symlinkSync(innocentTarget, symParent, linkType);
    assert.throws(() => installPluginMod.createMacosLosslessLauncher({ platformOverride: 'darwin', launcherDir: symParent, stopRoot: workDir }), /symbolic link/i);

    const pluginTarget = path.join(workDir, 'sandbox-plugin');
    const hostCfgDir = path.join(workDir, 'sandbox-gemini-cfg');
    const e2eLauncherDir = path.join(workDir, 'E2EApps');
    const noLauncherRes = await installPluginMod.installPlugin({ targetDir: pluginTarget, hostConfigDir: hostCfgDir, startDaemon: false, syncShortcuts: false, platformOverride: 'darwin', createLauncher: false, launcherDir: e2eLauncherDir, launcherStopRoot: workDir });
    assert.equal(noLauncherRes.launcher.created, false);
    const withLauncherRes = await installPluginMod.installPlugin({ targetDir: pluginTarget, hostConfigDir: hostCfgDir, startDaemon: false, syncShortcuts: false, platformOverride: 'darwin', createLauncher: true, launcherDir: e2eLauncherDir, launcherStopRoot: workDir });
    assert.equal(withLauncherRes.launcher.created, true);
    const uninstallRes = await installPluginMod.uninstallPlugin({ targetDir: pluginTarget, hostConfigDir: hostCfgDir, noCdp: true, syncShortcuts: false, platformOverride: 'darwin', launcherDir: e2eLauncherDir, launcherStopRoot: workDir });
    assert.equal(uninstallRes.launcher.removed, true);
    assert.equal(fs.existsSync(path.join(e2eLauncherDir, 'Antigravity Prism.app')), false);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('macOS .app builds as universal binary and executes full install, CDP injection, setting sync, upgrade, and uninstall lifecycle', { skip: process.platform !== 'darwin' ? 'macOS-only .app E2E test' : false }, async () => {
  const workDir = mkTmp('ag-prism-macos-e2e-');
  const appPath = path.join(workDir, 'Obsidian Prism.app');
  const installDir = path.join(workDir, 'installed');
  const outInstall = path.join(workDir, 'install.json');
  const outUpgrade = path.join(workDir, 'upgrade.json');
  const outUninstall = path.join(workDir, 'uninstall.json');
  const outStatus = path.join(workDir, 'status.json');
  const mockCdp = createMockCdpServer({ minimalTargets: true });
  try {
    const buildRes = buildMacosApp({ appOut: appPath, createDmg: false });
    assert.ok(fs.existsSync(appPath) && buildRes.appSizeBytes > 100 * 1024);
    const installerBin = path.join(appPath, 'Contents', 'MacOS', 'Obsidian Prism');
    const watcherBundleBin = path.join(appPath, 'Contents', 'MacOS', 'obsidian-prism-watcher');
    for (const bin of [installerBin, watcherBundleBin]) {
      const archs = execFileSync('lipo', ['-archs', bin], { encoding: 'utf8' }).trim().split(/\s+/);
      assert.ok(archs.includes('arm64') && archs.includes('x86_64'));
    }
    execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
    assert.equal(execFileSync(watcherBundleBin, ['--self-test-launch-guard'], { encoding: 'utf8', timeout: 10000 }).trim(), 'LAUNCH_GUARD_SELF_TEST_OK');

    const port = await mockCdp.start();
    await runProcess(installerBin, ['--status', '--install-dir', installDir, '--cdp-port', String(port), '--out', outStatus], 10000);
    assert.equal(JSON.parse(fs.readFileSync(outStatus, 'utf8')).installed, false);

    await runProcess(installerBin, ['--silent', '--no-autostart', '--no-kill-legacy', '--no-native-daemon', '--install-dir', installDir, '--cdp-port', String(port), '--out', outInstall], 20000);
    const installResult = JSON.parse(fs.readFileSync(outInstall, 'utf8'));
    assert.equal(installResult.ok, true);
    assert.deepEqual(installResult.injectedPages, ['Antigravity']);
    const injectedExpr = mockCdp.getLastInjectedExpr();
    assert.doesNotThrow(() => new vm.Script(injectedExpr));
    assert.equal(injectedExpr.match(/"codeHash":"([^"]+)"/)[1], cdp.buildInjectExpression().match(/"codeHash":"([^"]+)"/)[1]);

    const onceOut = path.join(workDir, 'once.json');
    await runProcess(path.join(installDir, 'obsidian-prism-watcher'), ['--once', '--dir', installDir, '--cdp-port', String(port), '--out', onceOut], 10000);
    assert.deepEqual(JSON.parse(fs.readFileSync(onceOut, 'utf8')).pages, ['Antigravity']);

    const beforeCalls = mockCdp.getCalls().length;
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { key: 'palette', value: 'claude' });
    mockCdp.emitBindingCalled(cdp.SETTING_BINDING, { key: 'mascot', value: 'dual' });
    await waitFor(() => { const p = JSON.parse(fs.readFileSync(path.join(installDir, 'config.json'), 'utf8')); return p.palette === 'warm' && p.mascot === 'crab' ? p : null; });
    await waitFor(() => mockCdp.getCalls().slice(beforeCalls).some((c) => c.method === 'Page.removeScriptToEvaluateOnNewDocument'));

    await runProcess(installerBin, ['--silent', '--no-autostart', '--no-kill-legacy', '--no-native-daemon', '--install-dir', installDir, '--cdp-port', String(port), '--out', outUpgrade], 20000);
    assert.equal(JSON.parse(fs.readFileSync(outUpgrade, 'utf8')).preservedExistingConfig, true);

    await runProcess(path.join(installDir, 'obsidian-prism-installer'), ['--uninstall', '--silent', '--no-autostart', '--install-dir', installDir, '--cdp-port', String(port), '--out', outUninstall], 20000);
    assert.equal(JSON.parse(fs.readFileSync(outUninstall, 'utf8')).ok, true);
    assert.equal(mockCdp.getLastRemovedExpr(), cdp.REMOVE_EXPRESSION);
    await waitFor(() => !fs.existsSync(installDir), 5000, 100);
  } finally {
    try { const p = path.join(installDir, '.watch.pid'); if (fs.existsSync(p)) process.kill(parseInt(fs.readFileSync(p, 'utf8'), 10)); } catch {}
    await mockCdp.close();
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
});

test('macOS Watcher process queries release their pipe descriptors', { skip: process.platform !== 'darwin' ? 'macOS-only pipe descriptor test' : false }, (t) => {
  const dir = mkTmp('prism-pipe-test-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const common = path.join(ROOT_DIR, 'installer/macos/Common');
  const sources = ['MiniJson', 'CdpClient', 'LaunchGuard', 'RuntimeChannels'].map((n) => path.join(common, n + '.swift'));
  const driver = path.join(dir, 'main.swift');
  const binary = path.join(dir, 'probe');
  fs.writeFileSync(driver, `import Foundation\nimport Darwin\nfunc pipeCount() throws -> Int { var info = stat(); return try FileManager.default.contentsOfDirectory(atPath: "/dev/fd").compactMap(Int32.init).filter { fstat($0, &info) == 0 && (info.st_mode & S_IFMT) == S_IFIFO }.count }\nfunc query() { let m = Process(); m.executableURL = URL(fileURLWithPath: "/dev/null/missing"); precondition((try? CdpHelper.readProcessOutput(m)) == nil); _ = CdpHelper.isExpectedDaemonProcess(pid: getpid()); _ = CdpHelper.listRunningAppFamilyPids(appPath: "/Applications/Antigravity.app") }\nlet seq = Process(); seq.executableURL = URL(fileURLWithPath: "/usr/bin/seq"); seq.arguments = ["1", "20000"]; let output = try CdpHelper.readProcessOutput(seq); precondition(output.count > 65536 && seq.terminationStatus == 0)\nquery(); let before = try pipeCount(); for _ in 0..<8 { query() }; print(before, try pipeCount())\n`);
  execFileSync('xcrun', ['swiftc', '-swift-version', '5', ...sources, driver, '-o', binary]);
  const [before, after] = execFileSync(binary, { encoding: 'utf8', timeout: 15000 }).trim().split(/\s+/).map(Number);
  assert.equal(after, before);
});

// ============================================================================
// 3. Cross-Platform Static Runtime Channels (C# + Swift + build-common)
// ============================================================================

test('Phase 4A P0: C# & Swift bundleUnchanged/destroy() fixes and static runtime-channels/*.js fallback packaging parity', () => {
  for (const [label, rel] of [['C#', 'installer/common/CdpClient.cs'], ['Swift', 'installer/macos/Common/CdpClient.swift']]) {
    const src = fs.readFileSync(path.join(ROOT_DIR, ...rel.split('/')), 'utf8');
    const m = src.match(/const bundleUnchanged = Boolean\([\s\S]*?if \(bundleUnchanged\)[\s\S]*?\} else \{[\s\S]*?globalThis\.__agCsUiMain\(bootCfg\);/);
    assert.ok(m, `${label} CdpClient must contain bundleUnchanged block`);
    const condOnly = m[0].slice(0, m[0].indexOf('if (bundleUnchanged)'));
    assert.equal(condOnly.includes('window.__agPrismTelemetry'), false);
    assert.equal(condOnly.includes('window.__agPrismEffortSlider'), false);
    assert.ok(m[0].includes('existingPrism?.destroy?.()'));
  }

  const rtCs = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'common', 'RuntimeChannels.cs'), 'utf8');
  const rtSwift = fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Common', 'RuntimeChannels.swift'), 'utf8');
  assert.ok(rtCs.includes('runtime-channels/') && !rtCs.includes('(() =>') && !rtCs.includes('document.createElement'));
  assert.ok(rtSwift.includes('runtime-channels/\\(channelId).js') && !rtSwift.includes('(() =>') && !rtSwift.includes('document.createElement'));
  assert.ok(fs.readFileSync(path.join(ROOT_DIR, 'installer', 'watcher', 'Program.cs'), 'utf8').includes('RuntimeChannelFallback.LoadEnabledExpressions'));
  assert.ok(fs.readFileSync(path.join(ROOT_DIR, 'installer', 'macos', 'Watcher', 'main.swift'), 'utf8').includes('RuntimeChannelFallback.loadEnabledExpressions'));
  assert.ok(fs.readFileSync(path.join(ROOT_DIR, 'scripts', 'build-macos.mjs'), 'utf8').includes('RuntimeChannels.swift'));

  const staticEntries = collectStaticRuntimeChannelEntries();
  const expectedNames = ['runtime-channels/telemetry.js', 'runtime-channels/effortSlider.js', 'runtime-channels/workbenchEnhancer.js'];
  assert.deepEqual(staticEntries.map((e) => e.name), expectedNames);
  for (const ent of staticEntries) {
    const code = ent.data.toString('utf8');
    assert.ok(code.length > 500);
    assert.doesNotThrow(() => new vm.Script(code));
  }
  const topEntries = collectOptionalOmniTopEntries();
  const topNames = new Set(topEntries.map((e) => e.name));
  const { manifest } = createInstallManifestPayload({ version: cdp.PLUGIN_VERSION, installEntries: topEntries, pluginEntries: [] });
  const manifestPaths = new Set(manifest.files.map((f) => f.path));
  for (const name of expectedNames) {
    assert.equal(topNames.has(name), true);
    assert.equal(manifestPaths.has(name), true);
  }
});

// ============================================================================
// 4. Linux Installer, XDG .desktop, AppImage & Portable Tarball
// ============================================================================

test('XDG .desktop Exec= patching, multi-section Shadow Copy, reversible restore, and symlink traversal blocking', async () => {
  const r1 = cdp.patchDesktopExecLine('/usr/share/antigravity/antigravity %U');
  assert.equal(r1.matched && r1.changed, true);
  assert.equal(r1.value, '/usr/share/antigravity/antigravity --remote-debugging-port=0 %U');

  const r2 = cdp.patchDesktopExecLine('"/opt/My Apps/Antigravity/antigravity" --ozone-platform=wayland %F');
  assert.equal(r2.value, '"/opt/My Apps/Antigravity/antigravity" --ozone-platform=wayland --remote-debugging-port=0 %F');
  assert.equal(cdp.stripDesktopExecLine(r2.value).value, '"/opt/My Apps/Antigravity/antigravity" --ozone-platform=wayland %F');

  const r3 = cdp.patchDesktopExecLine('env GTK_IM_MODULE=fcitx /opt/Antigravity/antigravity %u');
  assert.equal(r3.value, 'env GTK_IM_MODULE=fcitx /opt/Antigravity/antigravity --remote-debugging-port=0 %u');

  const r4 = cdp.patchDesktopExecLine('/home/user/Applications/Antigravity-2.29.1-x86_64.AppImage');
  assert.equal(r4.value, '/home/user/Applications/Antigravity-2.29.1-x86_64.AppImage --remote-debugging-port=0');

  const r5 = cdp.patchDesktopExecLine('/usr/share/antigravity/antigravity --remote-debugging-port=9222 %U');
  assert.equal(r5.alreadySet, true);
  assert.equal(r5.changed, false);
  assert.equal(cdp.stripDesktopExecLine(r5.value).changed, false);

  for (const foreign of ['/usr/bin/firefox %u', '/usr/local/bin/antigravity-tools --gui', '/opt/Antigravity/chrome_crashpad_handler --monitor-self']) {
    const rf = cdp.patchDesktopExecLine(foreign);
    assert.equal(rf.matched, false);
    assert.equal(rf.value, foreign);
  }

  const tmpRoot = mkTmp('obsidian-prism-linux-xdg-');
  try {
    const fakeHome = path.join(tmpRoot, 'home');
    const userApps = path.join(fakeHome, '.local', 'share', 'applications');
    const userDesktop = path.join(fakeHome, 'Desktop');
    const sysApps = path.join(tmpRoot, 'sys-applications');
    const pluginDir = path.join(tmpRoot, 'plugin');
    for (const d of [userApps, userDesktop, sysApps, pluginDir]) fs.mkdirSync(d, { recursive: true });

    const sysDesktopContent = '[Desktop Entry]\nName=Antigravity\nType=Application\nExec=/usr/share/antigravity/antigravity %U\nActions=new-empty-window;\n\n[Desktop Action new-empty-window]\nName=New Empty Window\nExec=/usr/share/antigravity/antigravity --new-window %F\n';
    const sysDesktopPath = path.join(sysApps, 'antigravity.desktop');
    fs.writeFileSync(sysDesktopPath, sysDesktopContent, 'utf8');
    const userCustomContent = '[Desktop Entry]\nName=Antigravity Portable\nType=Application\nExec="/home/dev/My Apps/Antigravity/antigravity" --no-sandbox %U\n';
    const userDesktopFile = path.join(userDesktop, 'antigravity-portable.desktop');
    fs.writeFileSync(userDesktopFile, userCustomContent, 'utf8');
    const thirdPartyPath = path.join(userApps, 'firefox.desktop');
    const thirdPartyContent = '[Desktop Entry]\nName=Firefox\nExec=/usr/bin/firefox %u\n';
    fs.writeFileSync(thirdPartyPath, thirdPartyContent, 'utf8');

    const patchRes = cdp.ensureAntigravityShortcutsCdpFlag({ platformOverride: 'linux', homeDir: fakeHome, userApplicationsDir: userApps, searchDirs: [userApps, userDesktop, sysApps], systemDirs: [sysApps], pluginDir });
    assert.equal(patchRes.supported, true);
    assert.equal(patchRes.matched, 2);
    assert.equal(patchRes.shadowCreated.length, 1);
    assert.equal(fs.readFileSync(sysDesktopPath, 'utf8'), sysDesktopContent);

    const shadowPath = path.join(userApps, 'antigravity.desktop');
    const shadowText = fs.readFileSync(shadowPath, 'utf8');
    assert.equal(cdp.readDesktopShadowMarker(shadowText), sysDesktopPath);
    assert.ok(shadowText.includes('Exec=/usr/share/antigravity/antigravity --remote-debugging-port=0 %U'));
    assert.ok(shadowText.includes('Exec=/usr/share/antigravity/antigravity --new-window --remote-debugging-port=0 %F'));
    assert.ok(fs.readFileSync(userDesktopFile, 'utf8').includes('Exec="/home/dev/My Apps/Antigravity/antigravity" --no-sandbox --remote-debugging-port=0 %U'));
    assert.equal(fs.readFileSync(thirdPartyPath, 'utf8'), thirdPartyContent);

    const reRun = await cdp.ensureAntigravityShortcutsCdpFlagAsync({ platformOverride: 'linux', homeDir: fakeHome, userApplicationsDir: userApps, searchDirs: [userApps, userDesktop, sysApps], systemDirs: [sysApps], pluginDir });
    assert.equal(reRun.patched.length, 0);
    assert.equal(reRun.alreadySet.length, 2);

    const restoreRes = cdp.restoreAntigravityShortcutsCdpFlag({ platformOverride: 'linux', homeDir: fakeHome, userApplicationsDir: userApps, searchDirs: [userApps, userDesktop, sysApps], systemDirs: [sysApps], pluginDir });
    assert.equal(restoreRes.shadowRemoved.length, 1);
    assert.equal(fs.existsSync(shadowPath), false);
    assert.equal(fs.readFileSync(userDesktopFile, 'utf8'), userCustomContent);

    // Symlink traversal blocking
    const outsideDir = path.join(tmpRoot, 'outside');
    const linkUserApps = path.join(tmpRoot, 'user-apps-link');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.symlinkSync(outsideDir, linkUserApps, process.platform === 'win32' ? 'junction' : 'dir');
    const symRes = cdp.ensureAntigravityShortcutsCdpFlag({ platformOverride: 'linux', userApplicationsDir: linkUserApps, searchDirs: [linkUserApps, sysApps], systemDirs: [sysApps] });
    assert.equal(symRes.patched.length, 0);
    assert.equal(fs.existsSync(path.join(outsideDir, 'antigravity.desktop')), false);
    if (process.platform !== 'win32') {
      const realUserApps = path.join(tmpRoot, 'real-user-apps');
      fs.mkdirSync(realUserApps, { recursive: true });
      const outsideFile = path.join(outsideDir, 'victim.desktop');
      const victimOrig = '[Desktop Entry]\nName=Antigravity\nExec=/usr/share/antigravity/antigravity %U\n';
      fs.writeFileSync(outsideFile, victimOrig, 'utf8');
      fs.symlinkSync(outsideFile, path.join(realUserApps, 'evil.desktop'));
      const symRes2 = cdp.ensureAntigravityShortcutsCdpFlag({ platformOverride: 'linux', userApplicationsDir: realUserApps, searchDirs: [realUserApps] });
      assert.equal(symRes2.patched.length, 0);
      assert.equal(fs.readFileSync(outsideFile, 'utf8'), victimOrig);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Linux process signature, AppImage detection, zenity/kdialog prompt, detached relaunch sh, SIGHUP shutdown & GOMEMLIMIT reload', async () => {
  assert.equal(cdp.isMainAntigravityProcessSignature('/usr/share/antigravity/antigravity', '/usr/share/antigravity/antigravity'), true);
  assert.equal(cdp.isMainAntigravityProcessSignature('/home/u/Applications/Antigravity-2.29.1-x86_64.AppImage', '/home/u/Applications/Antigravity-2.29.1-x86_64.AppImage --ozone-platform=wayland'), true);
  assert.equal(cdp.isMainAntigravityProcessSignature('/usr/share/antigravity/chrome_crashpad_handler', '/usr/share/antigravity/chrome_crashpad_handler --monitor-self'), false);
  assert.equal(cdp.isMainAntigravityProcessSignature('/usr/share/antigravity/antigravity', '/usr/share/antigravity/antigravity --type=renderer'), false);
  assert.equal(cdp.isMainAntigravityProcessSignature('/usr/share/antigravity/antigravity', '/usr/share/antigravity/antigravity --import=/x/sidecar_sdk/register_loader.js main.mjs'), false);
  assert.equal(cdp.isMainAntigravityProcessSignature('/usr/local/bin/antigravity-tools', '/usr/local/bin/antigravity-tools'), false);
  assert.equal(cdp.isMainAntigravityProcessSignature('/home/u/.antigravity/language_server_linux_x64', '/home/u/.antigravity/language_server_linux_x64 --workspace'), false);

  // The host selector intentionally excludes the current process.
  const appImagePid = process.pid + 1000;
  const mockPs = [
    '  101 00:05:10 /usr/share/antigravity/chrome_crashpad_handler --no-rate-limit',
    '  102 00:05:09 /tmp/.mount_AntigrABC123/antigravity --type=gpu-process',
    `  ${appImagePid} 00:05:08 /tmp/.mount_AntigrABC123/antigravity --no-sandbox`,
    '  104 00:02:00 "/home/dev/My Apps/Antigravity/antigravity" --remote-debugging-port=0',
    '  105 00:01:00 /usr/share/antigravity/antigravity --import=/opt/sidecar_sdk/register_loader.js main.mjs',
  ].join('\n');
  const nowMs = 1700000000000;
  const candidates = cdp.parsePosixPsHostCandidates(mockPs, nowMs, {
    platformOverride: 'linux',
    readProcExe: (pid) => (pid === appImagePid ? '/tmp/.mount_AntigrABC123/antigravity (deleted)' : ''),
    readProcEnviron: (pid) => (pid === appImagePid ? Buffer.from('PATH=/usr/bin\0APPIMAGE=/home/dev/Apps/Antigravity-2.29.1.AppImage\0HOME=/home/dev\0') : ''),
  });
  const primary = cdp.detectRunningAntigravityHostSync({ nowMs, probeProcesses: () => candidates });
  assert.equal(primary.pid, appImagePid);
  assert.equal(primary.exePath, '/home/dev/Apps/Antigravity-2.29.1.AppImage');
  assert.equal(primary.hasDebugPortSwitch, false);
  assert.equal(candidates.find((c) => c.pid === 104).exePath, '/home/dev/My Apps/Antigravity/antigravity');

  // zenity / kdialog / headless prompt
  let called = 0;
  assert.equal(await cdp.promptUserForHostRelaunch({ platformOverride: 'linux', env: { PATH: '/usr/bin' }, execFileFn: () => { called += 1; } }), false);
  assert.equal(called, 0);
  const callsZ = [];
  assert.equal(await cdp.promptUserForHostRelaunch({ platformOverride: 'linux', lang: 'en', env: { WAYLAND_DISPLAY: 'wayland-0' }, execFileFn: (f, a, _o, cb) => { callsZ.push({ f, a }); cb(null, ''); } }), true);
  assert.equal(callsZ[0].f, 'zenity');
  assert.ok(callsZ[0].a.includes('--question') && callsZ[0].a.includes('--no-markup'));
  const callsCancel = [];
  assert.equal(await cdp.promptUserForHostRelaunch({ platformOverride: 'linux', env: { DISPLAY: ':0' }, execFileFn: (f, _a, _o, cb) => { callsCancel.push(f); const e = new Error('cancel'); e.code = 1; cb(e, ''); } }), false);
  assert.deepEqual(callsCancel, ['zenity']);
  const callsFb = [];
  assert.equal(await cdp.promptUserForHostRelaunch({ platformOverride: 'linux', env: { DISPLAY: ':0' }, execFileFn: (f, a, _o, cb) => { callsFb.push(f); if (f === 'zenity') { const e = new Error('enoent'); e.code = 'ENOENT'; cb(e, ''); } else cb(null, ''); } }), true);
  assert.deepEqual(callsFb, ['zenity', 'kdialog']);

  // Detached relaunch sh contracts & positional argument safety
  const sh = cdp.LINUX_DETACHED_RELAUNCH_SH;
  assert.ok(sh.includes('unset ELECTRON_RUN_AS_NODE') && sh.includes('kill -TERM "$target_pid"') && sh.includes('SingletonLock') && sh.includes('90-obsidian-prism-gomemlimit.conf') && sh.includes('nohup "$launch_exe" --remote-debugging-port=0'));
  assert.equal(/kill\s+-9|SIGKILL|pkill\s+-9|app\.asar|(?:^|\s)(?:source|eval)\s+/im.test(sh), false);

  const maliciousPath = '/home/user/Apps/Antigravity; touch /tmp/pwned $(id).AppImage';
  let captured = null;
  let unrefCalled = false;
  const spRes = cdp.spawnDetachedHostRelaunchHelper(
    { hostPid: 43210, exePath: maliciousPath },
    { platformOverride: 'linux', env: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1' }, spawnFn: (cmd, args, opts) => { captured = { cmd, args, opts }; return { pid: 99999, unref() { unrefCalled = true; } }; } }
  );
  assert.equal(spRes.spawned, true);
  assert.equal(spRes.method, 'linux-sh');
  assert.equal(unrefCalled, true);
  assert.equal(captured.cmd, '/bin/sh');
  assert.deepEqual(captured.args, ['-c', sh, '--', '43210', maliciousPath]);
  assert.equal(captured.opts.env.ELECTRON_RUN_AS_NODE, undefined);

  // SIGHUP shutdown hook with re-entrancy guard
  assert.ok(DAEMON_SHUTDOWN_SIGNALS.includes('SIGHUP') && DAEMON_SHUTDOWN_SIGNALS.includes('SIGTERM') && DAEMON_SHUTDOWN_SIGNALS.includes('SIGINT'));
  const fakeProc = new EventEmitter();
  const stopCalls = [];
  const exitCodes = [];
  let releaseStop;
  const reg = registerDaemonShutdownSignals({ stop(flag) { stopCalls.push(flag); return new Promise((r) => { releaseStop = r; }); } }, { proc: fakeProc, exit: (c) => exitCodes.push(c) });
  try {
    fakeProc.emit('SIGHUP');
    fakeProc.emit('SIGTERM');
    fakeProc.emit('SIGINT');
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(stopCalls, [false]);
    releaseStop();
    await reg.shutdown();
    assert.deepEqual(exitCodes, [0]);
  } finally {
    reg.dispose();
  }

  // GOMEMLIMIT environment.d strict regex & launchHostWithCdpFlag
  const tmpRoot = mkTmp('obsidian-prism-linux-gomem-');
  try {
    const confDir = path.join(tmpRoot, '.config', 'environment.d');
    fs.mkdirSync(confDir, { recursive: true });
    const confPath = path.join(confDir, '90-obsidian-prism-gomemlimit.conf');
    fs.writeFileSync(confPath, '# managed\nGOMEMLIMIT=2500MiB\n', 'utf8');
    assert.equal(cdp.readLinuxGoMemLimitFromEnvD({ homeDir: tmpRoot }), '2500MiB');
    assert.equal(readLinuxEnvDGoMemLimit({ homeDir: tmpRoot }), '2500MiB');
    assert.equal(resolveLinuxHostExecutable('', { homeDir: tmpRoot, existsSync: (p) => p === '/opt/Antigravity/antigravity' }), '/opt/Antigravity/antigravity');

    let launched = null;
    assert.equal(launchHostWithCdpFlag('', 'linux', {
      homeDir: tmpRoot, env: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1' },
      existsSync: (p) => p === '/usr/share/antigravity/antigravity',
      spawnFn: (exe, args, opts) => { launched = { exe, args, opts }; return { pid: 54321, on() {}, unref() {} }; },
    }), true);
    assert.equal(launched.exe, '/usr/share/antigravity/antigravity');
    assert.equal(launched.opts.env.GOMEMLIMIT, '2500MiB');
    assert.equal(launched.opts.env.ELECTRON_RUN_AS_NODE, undefined);

    fs.writeFileSync(confPath, 'GOMEMLIMIT=3GiB$(touch /tmp/bad)\n', 'utf8');
    assert.equal(cdp.readLinuxGoMemLimitFromEnvD({ homeDir: tmpRoot }), '');
    let launchedBad = null;
    launchHostWithCdpFlag('/custom/antigravity', 'linux', {
      homeDir: tmpRoot, env: { PATH: '/usr/bin' }, existsSync: (p) => p === '/custom/antigravity',
      spawnFn: (exe, args, opts) => { launchedBad = { exe, args, opts }; return { pid: 54322, on() {}, unref() {} }; },
    });
    assert.equal(launchedBad.opts.env.GOMEMLIMIT, undefined);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('installPlugin / uninstallPlugin Linux branch, managed launcher, watcher detection, portable tar.gz & style.css 2.29.1 selectors', async () => {
  assert.equal(installPluginMod.pathsEqual('/tmp/Obsidian', '/tmp/obsidian', 'linux'), false);
  assert.equal(installPluginMod.pathsEqual('/tmp/Obsidian', '/tmp/Obsidian', 'linux'), true);

  const css = fs.readFileSync(path.join(ROOT_DIR, 'src', 'frontend', 'style.css'), 'utf8');
  assert.ok(css.includes('.agy-sheet'));
  assert.match(css, /\.agy-shell :is\(div,aside\)\.bg-sidebar\{background-color:var\(--sidebar\)\s*!important;?\}/);

  const tmpRoot = mkTmp('obsidian-prism-linux-e2e-');
  try {
    const fakeHome = path.join(tmpRoot, 'home');
    const hostConfigDir = path.join(fakeHome, '.gemini', 'config');
    const targetDir = path.join(hostConfigDir, 'plugins', 'obsidian-prism');
    const userApps = path.join(fakeHome, '.local', 'share', 'applications');
    const iconDir = path.join(fakeHome, '.local', 'share', 'icons', 'hicolor', '256x256', 'apps');
    const sysApps = path.join(tmpRoot, 'sys-applications');
    for (const d of [sysApps, userApps]) fs.mkdirSync(d, { recursive: true });
    const sysDesktopPath = path.join(sysApps, 'antigravity.desktop');
    const sysOrig = '[Desktop Entry]\nName=Antigravity\nExec=/usr/share/antigravity/antigravity %U\n';
    fs.writeFileSync(sysDesktopPath, sysOrig, 'utf8');

    const installRes = await installPluginMod.installPlugin({
      targetDir, hostConfigDir, startDaemon: false, platformOverride: 'linux', homeDir: fakeHome,
      userApplicationsDir: userApps, shortcutSearchDirs: [userApps, sysApps], shortcutSystemDirs: [sysApps],
      createLauncher: true, launcherDir: userApps, iconDir, launcherStopRoot: tmpRoot, targetExe: '/home/dev/Apps/Antigravity-2.29.1.AppImage',
    });
    assert.equal(installRes.ok, true);
    assert.equal(installRes.shortcuts.shadowCreated.length, 1);
    assert.equal(installRes.launcher.created, true);
    assert.deepEqual([...fs.readFileSync(installRes.launcher.iconPath).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    const launcherText = fs.readFileSync(installRes.launcher.desktopPath, 'utf8');
    assert.ok(launcherText.includes('X-ObsidianPrism-Managed=true') && launcherText.includes('/home/dev/Apps/Antigravity-2.29.1.AppImage --remote-debugging-port=0 %U'));
    const summary = installPluginMod.formatInstallSelfCheckSummary(installRes);
    assert.ok(summary.includes('Linux 无损桌面启动器已就绪') && summary.includes('XDG 影子覆写') && summary.includes('Linux lossless launcher ready'));

    assert.equal(installPluginMod.isStandaloneWatcherInstalled({ platformOverride: 'linux', homeDir: fakeHome }), false);
    const systemdUnitDir = path.join(fakeHome, '.config', 'systemd', 'user');
    fs.mkdirSync(systemdUnitDir, { recursive: true });
    fs.writeFileSync(path.join(systemdUnitDir, 'obsidian-prism.service'), '[Unit]\nDescription=Prism\n', 'utf8');
    assert.equal(installPluginMod.isStandaloneWatcherInstalled({ platformOverride: 'linux', homeDir: fakeHome }), true);

    const uninstallRes = await installPluginMod.uninstallPlugin({
      targetDir, hostConfigDir, noCdp: true, platformOverride: 'linux', homeDir: fakeHome,
      userApplicationsDir: userApps, shortcutSearchDirs: [userApps, sysApps], shortcutSystemDirs: [sysApps],
      removeLauncher: true, launcherDir: userApps, iconDir, launcherStopRoot: tmpRoot,
    });
    assert.equal(uninstallRes.launcher.removed, true);
    assert.equal(uninstallRes.launcher.iconRemoved, true);
    assert.equal(fs.existsSync(path.join(userApps, 'antigravity.desktop')), false);
    assert.equal(fs.readFileSync(sysDesktopPath, 'utf8'), sysOrig);

    fs.writeFileSync(path.join(userApps, installPluginMod.LINUX_LAUNCHER_DESKTOP_NAME), '[Desktop Entry]\nName=Custom\nExec=/usr/bin/custom\n', 'utf8');
    assert.throws(() => installPluginMod.createLinuxLosslessLauncher({ platformOverride: 'linux', launcherDir: userApps, iconDir, stopRoot: tmpRoot }), /unmanaged/i);
    assert.equal(installPluginMod.removeLinuxLosslessLauncher({ platformOverride: 'linux', launcherDir: userApps, iconDir, stopRoot: tmpRoot }).reason, 'unmanaged-desktop');

    // Portable tar.gz build & bash -n validation
    const outTarGz = path.join(tmpRoot, 'obsidian-prism-linux-portable.tar.gz');
    const buildRes = buildLinuxPortable({ outPath: outTarGz });
    assert.ok(fs.existsSync(outTarGz) && buildRes.sizeBytes > 10 * 1024 && buildRes.fileCount > 30);
    const byName = new Map(parseTarEntries(fs.readFileSync(outTarGz)).map((e) => [e.name, e]));
    for (const shRel of ['install.sh', 'uninstall.sh', 'status.sh']) {
      const entry = byName.get(`${ARCHIVE_ROOT_PREFIX}/${shRel}`);
      assert.ok(entry && (entry.mode & 0o777) === 0o755);
      const text = entry.data.toString('utf8');
      assert.equal(text.includes('\r'), false);
      assert.equal(/kill\s+-9|SIGKILL|pkill\s+-9|patch-asar/i.test(text), false);
      assert.ok(text.includes('tools/install-plugin.cjs'));
    }
    assert.ok(byName.get(`${ARCHIVE_ROOT_PREFIX}/uninstall.sh`).data.toString('utf8').includes('remove.js'));
    for (const required of ['native-plugin/cdp.js', 'native-plugin/src/frontend/style.css', 'native-plugin/src/frontend/step-expand.css', 'native-plugin/remove.js', 'native-plugin/plugin.json', 'native-plugin/tools/install-plugin.cjs', 'native-plugin/sidecars/daemon/main.mjs', 'native-plugin/sidecars/daemon/conversation-archive.mjs', 'native-plugin/assets/logo.svg', 'assets/obsidian-prism-256.png', INSTALL_MANIFEST_FILENAME, `native-plugin/${INSTALL_MANIFEST_FILENAME}`]) {
      assert.ok(byName.get(`${ARCHIVE_ROOT_PREFIX}/${required}`)?.size > 0, `Missing tarball entry: ${required}`);
    }
    for (const excluded of ['native-plugin/tools/patch-asar.cjs', 'native-plugin/vendor/pulse-dashboard/sidecars/panel/sdk.mjs', 'native-plugin/vendor/pulse-dashboard/sidecars/panel/format.mjs', 'native-plugin/vendor/pulse-dashboard/compat/inline-widget.cjs', 'native-plugin/vendor/pulse-dashboard/compat/usage-ui.cjs', 'native-plugin/vendor/pulse-dashboard/compat/runtime-ui.mjs']) {
      assert.equal(byName.has(`${ARCHIVE_ROOT_PREFIX}/${excluded}`), false);
    }
    assert.equal([...byName.keys()].some((n) => n.toLowerCase().includes('assets/screenshots')), false);
    if (process.platform === 'linux') {
      for (const [name, content] of [['install.sh', generateInstallSh()], ['uninstall.sh', generateUninstallSh()], ['status.sh', generateStatusSh()], ['relaunch.sh', cdp.LINUX_DETACHED_RELAUNCH_SH]]) {
        const sf = path.join(tmpRoot, name);
        fs.writeFileSync(sf, content, 'utf8');
        execFileSync(name === 'relaunch.sh' ? '/bin/sh' : 'bash', ['-n', sf], { stdio: 'pipe' });
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. AGY Dock Plugin ZIP Packaging
// ============================================================================

test('AGY Dock manifest, prerelease guard, module adapters, configureManagedDaemon, full zip boot/stop & release.yml contract', async () => {
  const m = buildAgyPluginManifest({ version: 'v1.0.8' });
  assert.equal(m.schemaVersion, 1);
  assert.equal(m.id, AGY_DOCK_PLUGIN_ID);
  assert.equal(m.version, '1.0.8');
  assert.equal(m.type, 'node-cdp');
  assert.equal(m.command, 'node');
  assert.deepEqual(m.launchArgs, m.attachArgs);
  assert.ok(m.stopArgs.includes('--stop') && !m.stopArgs.some((a) => a.includes('{CDP_PORT}')));
  assert.ok(m.processMatch.includes('agy-dock-entry.mjs'));
  assert.equal(m.hasSettings, false);

  const adaptedCdp = adaptCdpForAgyDock(fs.readFileSync(path.join(ROOT_DIR, 'cdp.js'), 'utf8'));
  assert.ok(adaptedCdp.includes("reason: 'disabled-in-agy-dock'") && !adaptedCdp.includes('--run-relaunch-task'));
  for (const rel of ['src/platform/win-lnk.cjs', 'src/platform/linux-desktop.cjs', 'src/platform/shortcut-guard.cjs', 'src/platform/host-relaunch.cjs', 'src/platform/locale-dialog.cjs', 'src/platform/relaunch-helper.cjs']) {
    const adaptedMod = adaptPlatformModuleForAgyDock(rel, fs.readFileSync(path.join(ROOT_DIR, ...rel.split('/')), 'utf8'));
    assert.ok(adaptedMod.includes('agy-dock') || adaptedMod.includes('disabled-in-agy-dock'));
  }

  const adaptedSettings = adaptSettingsPanelForAgyDock(fs.readFileSync(path.join(ROOT_DIR, 'src/frontend/settings-panel.js'), 'utf8'));
  for (const needle of ['managed by AGY Dock: git sync hidden', 'managed by AGY Dock: built-in updater hidden', 'managed by AGY Dock: autoUpdate & updateChannel hidden', 'managed by AGY Dock: built-in uninstall button hidden', 'managed by AGY Dock: repo status probe skipped', "managedBy: 'agy-dock'"]) {
    assert.ok(adaptedSettings.includes(needle));
  }

  const { PrismDaemon } = await import(pathToFileURL(path.join(ROOT_DIR, 'sidecars', 'daemon', 'main.mjs')).href);
  const stub = createManagedUpdateServiceStub('1.0.8');
  const daemon = new PrismDaemon({ rootDir: ROOT_DIR, overridePort: 1, enabledCheck: () => false, enableAutoUpdateTimer: true, _testUpdateService: stub });
  configureManagedDaemon(daemon, '1.0.8');
  assert.equal(daemon.enabledCheck(), true);
  assert.equal(daemon.daemonLoop.enabledCheck(), true);
  assert.equal(daemon._enableAutoUpdateTimer, false);
  assert.equal(daemon._getAutoUpdateSetting(), 'off');
  assert.equal(daemon.relaunchGuard.isRelaunchGuardAllowed(), false);
  assert.equal(daemon.scheduleDaemonRestart({ reason: 'test' }).skipped, 'managed_by_agy_dock');
  assert.equal((await daemon.executeRepoAction({ action: 'uninstall', confirm: true, purgeData: true })).error, 'managed_by_agy_dock');
  assert.equal((await daemon.executeRepoAction({ action: 'pull' })).error, 'managed_by_agy_dock');
  assert.equal((await daemon.executeRepoAction({ action: 'apply-update', confirm: true })).error, 'managed_by_agy_dock');
  assert.equal((await daemon.executeRepoAction({ action: 'check-update', force: true })).managedBy, 'agy-dock');
  assert.equal((await stub.applyReleaseUpdate()).error, 'managed_by_agy_dock');

  const tmpDir = mkTmp('ag-dock-zip-');
  const fakeHome = path.join(tmpDir, 'fake-home');
  fs.mkdirSync(fakeHome, { recursive: true });
  try {
    assert.throws(() => buildAgyDockZip({ repoDir: ROOT_DIR, versionOverride: '1.0.8-beta.6', outDir: tmpDir }), /正式版/);

    const res = buildAgyDockZip({ repoDir: ROOT_DIR, versionOverride: '1.0.8', outDir: tmpDir });
    assert.equal(res.fileName, 'rmvdesi.obsidian-prism-v1.0.8.zip');
    assert.equal(res.sha256.length, 64);
    const entries = parseZipEntries(fs.readFileSync(res.outputPath));

    for (const requiredRel of ['agy-plugin.json', 'agy-dock-entry.mjs', 'cdp.js', 'config.json', 'sidecars/daemon/main.mjs', 'sidecars/daemon/update-service.mjs', ...cdp.RUNTIME_PARTS, ...cdp.DEFERRED_ROOT_MODULES, 'src/runtime/home-studio-storage.js', 'src/utils/install-summary-i18n.cjs', 'src/utils/service-locale.cjs', 'src/daemon/index.mjs', 'src/channels/registry.cjs', 'src/compiler/ch1-bundle.cjs', 'src/frontend/style.css', 'src/frontend/settings-panel.js', 'vendor/pulse-dashboard/telemetry-bar.js', 'vendor/effort-slider/effort-i18n.js', 'assets/brand-mark-svg.js', 'assets/logo.svg']) {
      assert.equal(entries.has(requiredRel), true, `Missing in zip: ${requiredRel}`);
    }
    for (const ch of cdp.CHANNEL_REGISTRY) {
      for (const f of ch.files || []) assert.equal(entries.has(f), true, `Missing channel[${ch.id}] file: ${f}`);
    }
    for (const excluded of EXCLUDED_STANDALONE_FILES) assert.equal(entries.has(excluded), false);

    const updSvcSrc = entries.get('sidecars/daemon/update-service.mjs').toString('utf8');
    assert.equal(updSvcSrc, createManagedUpdateServiceSource(res.version));
    assert.ok(!/obsidian-prism-installer\.exe|\bfetch\s*\(/i.test(updSvcSrc));
    const styleCss = entries.get('src/frontend/style.css').toString('utf8');
    assert.ok(styleCss.includes('[data-ag-cs-update-row]') && styleCss.includes('[data-ag-cs-uninstall]'));

    const bannedExts = new Set(['.exe', '.dll', '.msi', '.bat', '.cmd', '.vbs', '.hta']);
    for (const [name, data] of entries) {
      assert.ok(!name.startsWith('/') && !name.includes('..') && !/^[A-Za-z]:/.test(name));
      assert.equal(name.startsWith('assets/screenshots/'), false);
      assert.equal(/\.(?:test|spec)\.(?:cjs|mjs|js)$/i.test(name), false);
      assert.ok(!bannedExts.has(path.extname(name).toLowerCase()));
      if (!/\.(?:png|webp|ico)$/i.test(name)) assert.ok(!(data.length >= 2 && data[0] === 0x4d && data[1] === 0x5a));
    }

    const extractDir = path.join(tmpDir, 'extracted');
    for (const [name, data] of entries) {
      const dest = path.join(extractDir, ...name.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
    }
    for (const chk of ['cdp.js', 'src/frontend/settings-panel.js', 'agy-dock-entry.mjs', 'sidecars/daemon/update-service.mjs']) {
      execFileSync(process.execPath, ['--check', path.join(extractDir, ...chk.split('/'))]);
    }
    const probeOut = execFileSync(process.execPath, ['-e', `const path=require('node:path');const {pathToFileURL}=require('node:url');const dir=${JSON.stringify(extractDir)};const cdp=require(path.join(dir,'cdp.js'));if(cdp.spawnDetachedHostRelaunchHelper({hostPid:1}).reason!=='disabled-in-agy-dock')process.exit(2);if(cdp.ensureAntigravityShortcutsCdpFlag().disabled!=='agy-dock')process.exit(3);if(cdp.promptUserForHostRelaunch().reason!=='disabled-in-agy-dock')process.exit(4);(async()=>{const {PrismDaemon}=await import(pathToFileURL(path.join(dir,'sidecars','daemon','main.mjs')).href);const d=new PrismDaemon({rootDir:dir,overridePort:1,enabledCheck:()=>true,enableAutoUpdateTimer:false});d.rebuildBundle();if(!d.injectExpr||d.injectExpr.length<100000)process.exit(5);if((await d.updateService.applyReleaseUpdate({confirm:true})).error!=='managed_by_agy_dock')process.exit(6);console.log('OK');})();`], { encoding: 'utf8' });
    assert.equal(probeOut.trim(), 'OK');

    const entryAbs = path.join(extractDir, 'agy-dock-entry.mjs');
    const isoEnv = { ...process.env, NODE_ENV: 'test', PRISM_TEST_NO_REAL_CDP: '1', HOME: fakeHome, USERPROFILE: fakeHome, APPDATA: path.join(fakeHome, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(fakeHome, 'AppData', 'Local'), PRISM_STORAGE_GUARD_STATE_PATH: path.join(fakeHome, 'storage-guard-state.json'), PRISM_USAGE_CACHE_PATH: path.join(fakeHome, 'usage-cache.json') };
    const child = spawn(process.execPath, [entryAbs, '--daemon', '--port', '1'], { cwd: tmpDir, stdio: ['ignore', 'pipe', 'pipe'], env: isoEnv });
    let stdoutBuf = '';
    let stderrBuf = '';
    child.stdout.on('data', (c) => { stdoutBuf += c.toString('utf8'); });
    child.stderr.on('data', (c) => { stderrBuf += c.toString('utf8'); });
    const started = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 20000);
      const check = () => { if (stdoutBuf.includes('daemon started')) { clearTimeout(timer); resolve(true); } };
      child.stdout.on('data', check);
      child.on('exit', () => { clearTimeout(timer); resolve(stdoutBuf.includes('daemon started')); });
    });
    assert.equal(started, true, `daemon failed to start; stderr=${stderrBuf}`);
    assert.match(execFileSync(process.execPath, [entryAbs, '--stop'], { cwd: tmpDir, encoding: 'utf8', env: isoEnv }), /stopped cleanly/);
    const exitCode = await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve(child.exitCode);
      const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(-1); }, 8000);
      child.once('exit', (code) => { clearTimeout(t); resolve(code); });
    });
    assert.equal(exitCode, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const yml = fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', 'release.yml'), 'utf8');
  for (const needle of ['scripts/build-agy-dock-zip.mjs', '[[ "${TAG_NAME#v}" != *-* ]]', 'plugin-zip/*.zip', 'linux-portable/*', 'a2c5b60d9c75f073142b653c354b632eedce097b', 'actions: read', 'github-artifact-id:', 'output-artifact-directory: dist/signed-watcher', 'output-artifact-directory: dist']) {
    assert.ok(yml.includes(needle), `release.yml missing: ${needle}`);
  }
});

// ============================================================================
// 6. Atomic Install Manifest, Rollback, Sync Parity & SignPath Two-Step Build
// ============================================================================

test('install-manifest: path-traversal/protected guards, SHA-256 atomic upgrade, rollback, EBUSY retry & preserved .rollback-* dir', () => {
  assert.equal(isSafeManagedRelPath('cdp.js'), true);
  assert.equal(isSafeManagedRelPath('vendor/omni-viewer/omni-client.js'), true);
  assert.equal(isSafeManagedRelPath('wallpapers/', { allowTrailingSlash: true }), true);
  assert.equal(isSafeManagedRelPath('wallpapers/'), false);
  for (const bad of ['', '   ', '../evil.js', 'a/../../evil.js', '..\\evil.js', '/etc/passwd', '\\windows\\system32\\cmd.exe', 'C:\\Windows\\win.ini', 'D:foo.txt', 'foo:bar', './cdp.js', 'a//b.js', 'a/./b.js', 'bad\0name.js', 'bad\nname.js']) {
    assert.equal(isSafeManagedRelPath(bad), false);
  }
  for (const prot of ['config.json', 'CONFIG.JSON', 'custom.css', 'Custom.CSS', 'wallpapers/user.png', 'Wallpapers\\nested\\bg.jpg', 'backups/2026/config.json', '.bundle-cache.json', 'repo-meta.json']) {
    assert.equal(isProtectedUserPath(prot), true);
  }
  for (const nonProt of ['wallpapers-extra/foo.png', 'config.json.example', 'custom.css.map', 'cdp.js']) {
    assert.equal(isProtectedUserPath(nonProt), false);
  }
  assert.equal(shouldExcludeSyncRelPath('assets/screenshots/demo.webp'), true);
  assert.equal(shouldExcludeSyncRelPath('assets/logo.svg'), false);

  const tmpDir = mkTmp('prism-atomic-');
  try {
    // 1) Happy path with SHA-256 verification, obsolete purge & user data preservation
    const targetDir = path.join(tmpDir, 'plugin-ok');
    fs.mkdirSync(path.join(targetDir, 'wallpapers'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'legacy'), { recursive: true });
    const userConfig = '{"palette":"warm","customFlag":true}\n';
    const userCss = 'body { --my-color: #123456; }\n';
    const userWp = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    fs.writeFileSync(path.join(targetDir, 'config.json'), userConfig, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'custom.css'), userCss, 'utf8');
    fs.writeFileSync(path.join(targetDir, 'wallpapers', 'user.png'), userWp);
    fs.writeFileSync(path.join(targetDir, 'cdp.js'), '// v1\n', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'legacy', 'deprecated.js'), '// dead\n', 'utf8');

    const newCdp = Buffer.from('// v2\n', 'utf8');
    const newMod = Buffer.from('export const ok = true;\n', 'utf8');
    const manifest = buildInstallManifest({
      version: '1.0.8-beta.3',
      entries: [{ path: 'cdp.js', scope: 'both', data: newCdp }, { path: 'src/new-mod.mjs', scope: 'plugin', data: newMod }, { path: 'config.json', scope: 'both', data: Buffer.from('{"palette":"obsidian"}\n') }],
      obsoletePaths: ['legacy/deprecated.js'],
    });
    assert.equal(manifest.schemaVersion, INSTALL_MANIFEST_SCHEMA_VERSION);
    assert.equal(manifest.layoutVersion, INSTALL_MANIFEST_LAYOUT_VERSION);

    const res = applyManifestAtomicUpgrade({ targetDir, stagedFiles: [{ path: 'cdp.js', data: newCdp }, { path: 'src/new-mod.mjs', data: newMod }, { path: 'config.json', data: Buffer.from('{"palette":"obsidian"}\n') }], manifest });
    assert.equal(res.ok, true);
    assert.deepEqual(res.appliedFiles.sort(), ['cdp.js', 'src/new-mod.mjs']);
    assert.deepEqual(res.removedObsolete, ['legacy/deprecated.js']);
    assert.equal(computeFileSha256(path.join(targetDir, 'cdp.js')), computeBufferSha256(newCdp));
    assert.equal(fs.existsSync(path.join(targetDir, 'legacy')), false);
    assert.equal(fs.readFileSync(path.join(targetDir, 'config.json'), 'utf8'), userConfig);
    assert.equal(fs.readFileSync(path.join(targetDir, 'custom.css'), 'utf8'), userCss);
    assert.deepEqual(fs.readFileSync(path.join(targetDir, 'wallpapers', 'user.png')), userWp);
    assert.equal(fs.readdirSync(targetDir).some((n) => n.startsWith('.staging-') || n.startsWith('.rollback-')), false);

    // 2) SHA-256 mismatch rollback, EIO mid-commit rollback, EBUSY retry backoff, and failed rollback preserving .rollback-*
    const rbDir = path.join(tmpDir, 'plugin-rb');
    fs.mkdirSync(rbDir, { recursive: true });
    fs.writeFileSync(path.join(rbDir, 'a.js'), '// v1 a\n', 'utf8');
    fs.writeFileSync(path.join(rbDir, 'b.js'), '// v1 b\n', 'utf8');
    fs.writeFileSync(path.join(rbDir, 'old-dead.js'), '// dead\n', 'utf8');
    const newA = Buffer.from('// v2 a\n', 'utf8');
    const newB = Buffer.from('// v2 b\n', 'utf8');
    const newC = Buffer.from('// v2 c\n', 'utf8');
    const rbManifest = buildInstallManifest({ version: '1.0.8-beta.3', entries: [{ path: 'a.js', scope: 'plugin', data: newA }, { path: 'b.js', scope: 'plugin', data: newB }, { path: 'sub/c.js', scope: 'plugin', data: newC }], obsoletePaths: ['old-dead.js'] });

    assert.throws(() => applyManifestAtomicUpgrade({ targetDir: rbDir, stagedFiles: [{ path: 'a.js', data: newA }, { path: 'b.js', data: newB }, { path: 'sub/c.js', data: newC }], manifest: rbManifest, _testHooks: { afterStage({ stagingDir }) { fs.writeFileSync(path.join(stagingDir, 'b.js'), '// corrupt'); } } }), (e) => e.code === 'SHA256_MISMATCH' && e.rolledBack === true);
    assert.equal(fs.readFileSync(path.join(rbDir, 'a.js'), 'utf8'), '// v1 a\n');

    assert.throws(() => applyManifestAtomicUpgrade({ targetDir: rbDir, stagedFiles: [{ path: 'a.js', data: newA }, { path: 'b.js', data: newB }, { path: 'sub/c.js', data: newC }], manifest: rbManifest, _testHooks: { beforeCommitFile(r) { if (r === 'sub/c.js') { const e = new Error('EIO'); e.code = 'EIO'; throw e; } } } }), (e) => e.code === 'EIO' && e.rolledBack === true);
    assert.equal(fs.readFileSync(path.join(rbDir, 'a.js'), 'utf8'), '// v1 a\n');
    assert.equal(fs.existsSync(path.join(rbDir, 'sub', 'c.js')), false);
    assert.equal(fs.existsSync(path.join(rbDir, 'old-dead.js')), true);

    let lockAttempts = 0;
    const sleepCalls = [];
    const retryRes = applyManifestAtomicUpgrade({
      targetDir: rbDir, stagedFiles: [{ path: 'a.js', data: newA }, { path: 'b.js', data: newB }, { path: 'sub/c.js', data: newC }], manifest: rbManifest,
      _testHooks: {
        sleepSync: (ms) => sleepCalls.push(ms),
        renameSync(src, dst) {
          if (path.basename(dst) === 'a.js' && lockAttempts < 2) { lockAttempts += 1; const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; }
          fs.renameSync(src, dst);
        },
      },
    });
    assert.equal(retryRes.ok, true);
    assert.deepEqual(sleepCalls, ATOMIC_UPGRADE_RETRY_BACKOFFS_MS.slice(0, 2));

    // Rollback failure preserves .rollback-* backup dir and names it in error message
    const failRbDir = path.join(tmpDir, 'plugin-rb-fail');
    fs.mkdirSync(failRbDir, { recursive: true });
    fs.writeFileSync(path.join(failRbDir, 'a.js'), '// orig a\n', 'utf8');
    fs.writeFileSync(path.join(failRbDir, 'b.js'), '// orig b\n', 'utf8');
    const m2 = buildInstallManifest({ version: '1.0.8-beta.3', entries: [{ path: 'a.js', scope: 'plugin', data: newA }, { path: 'b.js', scope: 'plugin', data: newB }] });
    let caught = null;
    try {
      applyManifestAtomicUpgrade({
        targetDir: failRbDir, stagedFiles: [{ path: 'a.js', data: newA }, { path: 'b.js', data: newB }], manifest: m2,
        _testHooks: {
          sleepSync() {},
          beforeCommitFile(r) { if (r === 'b.js') { const e = new Error('EIO'); e.code = 'EIO'; throw e; } },
          rollbackRenameSync() { const e = new Error('EIO'); e.code = 'EIO'; throw e; },
          rollbackCopyFileSync() { const e = new Error('EIO'); e.code = 'EIO'; throw e; },
        },
      });
    } catch (e) { caught = e; }
    assert.ok(caught && caught.rolledBack === false && caught.rollbackResult?.ok === false);
    assert.ok(caught.message.includes(caught.rollbackBackupDir) && fs.existsSync(caught.rollbackBackupDir));
    assert.equal(fs.readFileSync(path.join(caught.rollbackBackupDir, 'a.js'), 'utf8'), '// orig a\n');

    // 3) Blocks staged traversal & refuses deleting protected user files smuggled into obsoletePaths
    const secDir = path.join(tmpDir, 'plugin-sec');
    const outsideEvil = path.join(tmpDir, 'evil.txt');
    fs.mkdirSync(path.join(secDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(outsideEvil, 'OUTSIDE-KEEP', 'utf8');
    fs.writeFileSync(path.join(secDir, 'config.json'), '{"keep":1}\n', 'utf8');
    fs.writeFileSync(path.join(secDir, 'custom.css'), '/* keep */\n', 'utf8');
    fs.writeFileSync(path.join(secDir, 'wallpapers', 'user.png'), 'IMG', 'utf8');
    fs.writeFileSync(path.join(secDir, 'safe-obsolete.js'), '// bye', 'utf8');
    const okBuf = Buffer.from('// ok\n', 'utf8');
    const goodMan = buildInstallManifest({ version: '1.0.8-beta.3', entries: [{ path: 'ok.js', scope: 'plugin', data: okBuf }] });
    assert.throws(() => applyManifestAtomicUpgrade({ targetDir: secDir, stagedFiles: [{ path: 'ok.js', data: okBuf }, { path: '../evil.txt', data: Buffer.from('PWN') }], manifest: goodMan }), /Unsafe staged file path/i);
    const hostileRes = applyManifestAtomicUpgrade({ targetDir: secDir, stagedFiles: [{ path: 'ok.js', data: okBuf }], manifest: { ...goodMan, obsoletePaths: ['../evil.txt', 'config.json', 'custom.css', 'wallpapers/user.png', 'safe-obsolete.js'] } });
    assert.deepEqual(hostileRes.removedObsolete, ['safe-obsolete.js']);
    assert.equal(fs.readFileSync(outsideEvil, 'utf8'), 'OUTSIDE-KEEP');
    assert.equal(fs.readFileSync(path.join(secDir, 'config.json'), 'utf8'), '{"keep":1}\n');
    const rej = new Map(hostileRes.rejectedObsolete.map((r) => [r.path, r.reason]));
    assert.equal(rej.get('../evil.txt'), 'unsafe_path');
    assert.equal(rej.get('config.json'), 'protected_user_path');
    assert.equal(rej.get('custom.css'), 'protected_user_path');
    assert.equal(rej.get('wallpapers/user.png'), 'protected_user_path');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cross-platform sync parity: PURGE_DATA_FILES, DEFAULT_OBSOLETE_PATHS, tools/install-plugin.cjs, GAP-2 managed files & atomic rollback', async () => {
  assert.ok(PURGE_DATA_FILES.includes('obsidian-prism-storage-guard-state.json'));
  assert.deepEqual([...removeMod.PURGE_EXACT_FILES].sort(), [...PURGE_DATA_FILES].sort());
  assert.equal(typeof syncPluginDirWithManifest, 'function');

  const nativeEntries = collectNativePluginEntries();
  assert.equal(nativeEntries.some((e) => e.name.toLowerCase().includes('assets/screenshots')), false);
  assert.deepEqual(nativeEntries.filter((e) => e.name.startsWith('native-plugin/tools/')).map((e) => e.name), ['native-plugin/tools/install-plugin.cjs']);
  assert.deepEqual(nativeEntries.filter((e) => e.name.startsWith('native-plugin/workbench/')).map((e) => e.name), ['native-plugin/workbench/app.js']);

  for (const rel of ['tools/install-plugin.cjs', 'README.en.md', 'CHANGELOG.md', 'workbench/app.js', 'src/frontend/step-expand.css']) {
    assert.equal(isSafeManagedRelPath(rel), true);
    assert.equal(isProtectedUserPath(rel, PROTECTED_USER_PATHS), false);
    assert.equal(shouldExcludeSyncRelPath(rel), false);
    assert.ok(cdp.SYNC_ROOT_FILES.includes(rel), `SYNC_ROOT_FILES missing ${rel}`);
    assert.ok(nativeEntries.some((e) => e.name === `native-plugin/${rel}`));
  }

  const manifestPayload = createInstallManifestPayload({ version: cdp.PLUGIN_VERSION, installEntries: [], pluginEntries: nativeEntries });
  assert.equal(manifestPayload.manifest.schemaVersion, 2);
  assert.equal(manifestPayload.manifest.layoutVersion, 2);
  for (const rel of ['tools/install-plugin.cjs', 'src/frontend/step-expand.css']) {
    const entry = manifestPayload.manifest.files.find((f) => f.path === rel);
    assert.equal(entry?.sha256, computeFileSha256(path.join(ROOT_DIR, rel)));
  }

  const expectedRetired = [
    'src/daemon/quota-intelligence.mjs', 'src/daemon/quota-model.mjs',
    'vendor/host-i18n/host-i18n-runtime.js', 'vendor/host-i18n/reverse-patterns.js', 'vendor/host-i18n/zh-CN.json',
    'src/channels/builders-i18n.cjs', 'src/daemon/isolated-host-i18n.mjs',
    'vendor/swarm-prism/index.js', 'vendor/swarm-prism/swarm-assets.js', 'vendor/swarm-prism/swarm-i18n.js',
    'vendor/swarm-prism/swarm-prism.css', 'vendor/swarm-prism/swarm-runtime.js',
    'vendor/wallpaper/studio-ui/index.html', 'vendor/wallpaper/studio-ui/studio.css', 'vendor/wallpaper/studio-ui/studio.js',
    'vendor/wallpaper/wallpaper-hud.js', 'vendor/wallpaper/wallpaper-procedural.js',
    'tools/patch-asar.cjs', 'src/channels/inject-runtime-channels.cjs', 'CONTRIBUTORS.md',
  ];
  for (const rel of expectedRetired) {
    assert.ok(DEFAULT_OBSOLETE_PATHS.includes(rel), `DEFAULT_OBSOLETE_PATHS missing ${rel}`);
    assert.equal(isSafeManagedRelPath(rel), true);
    assert.equal(isProtectedUserPath(rel, PROTECTED_USER_PATHS), false);
    assert.equal(fs.existsSync(path.join(ROOT_DIR, ...rel.split('/'))), false);
  }
  for (const active of ['vendor/wallpaper/wallpaper-client.js', 'vendor/wallpaper/wallpaper-service.mjs', 'vendor/wallpaper/wallpaper-settings-ui.js']) {
    assert.equal(DEFAULT_OBSOLETE_PATHS.includes(active), false);
  }

  const tmpDir = mkTmp('prism-prod-sync-');
  try {
    // 1) copyUpdatedRuntimeFromRepo atomic rollback + success (including tools/install-plugin.cjs & excluding assets/screenshots & unrelated tools/*)
    const fakeRepo = path.join(tmpDir, 'repo');
    const fakePlugin = path.join(tmpDir, 'plugin-repo');
    for (const d of [path.join(fakeRepo, 'src', 'frontend'), path.join(fakeRepo, 'tools'), path.join(fakeRepo, 'assets', 'screenshots'), path.join(fakePlugin, 'src', 'frontend'), path.join(fakePlugin, 'tools'), path.join(fakePlugin, 'wallpapers')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(fakeRepo, 'src', 'frontend', 'style.css'), '/* v2 */\n', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'tools', 'install-plugin.cjs'), '// v2 tool\n', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'tools', 'unmanaged.cjs'), '// skip\n', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'assets', 'logo.svg'), '<svg/>', 'utf8');
    fs.writeFileSync(path.join(fakeRepo, 'assets', 'screenshots', 'big.webp'), 'BIG', 'utf8');

    fs.writeFileSync(path.join(fakePlugin, 'src', 'frontend', 'style.css'), '/* v1 */\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'tools', 'install-plugin.cjs'), '// v1 tool\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'tools', 'keep-unrelated.cjs'), '// keep\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'tools', 'patch-asar.cjs'), '// dead\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'config.json'), '{"keep":1}\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'custom.css'), '/* user */\n', 'utf8');
    fs.writeFileSync(path.join(fakePlugin, 'wallpapers', 'bg.png'), 'WP', 'utf8');

    let sawStaging = false;
    assert.throws(() => copyUpdatedRuntimeFromRepo(fakeRepo, fakePlugin, ['src/frontend/style.css', 'tools/install-plugin.cjs'], {
      _testHooks: {
        afterStage({ stagingDir }) { sawStaging = fs.existsSync(stagingDir); },
        beforeCommitFile(r) { if (r === 'tools/install-plugin.cjs') { const e = new Error('EIO'); e.code = 'EIO'; throw e; } },
      },
    }), (e) => e.code === 'EIO' && e.rolledBack === true);
    assert.equal(sawStaging, true);
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'src', 'frontend', 'style.css'), 'utf8'), '/* v1 */\n');

    copyUpdatedRuntimeFromRepo(fakeRepo, fakePlugin, ['src/frontend/style.css', 'tools/install-plugin.cjs']);
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'src', 'frontend', 'style.css'), 'utf8'), '/* v2 */\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'tools', 'install-plugin.cjs'), 'utf8'), '// v2 tool\n');
    assert.equal(fs.existsSync(path.join(fakePlugin, 'tools', 'unmanaged.cjs')), false);
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'tools', 'keep-unrelated.cjs'), 'utf8'), '// keep\n');
    assert.equal(fs.existsSync(path.join(fakePlugin, 'tools', 'patch-asar.cjs')), false);
    assert.equal(fs.existsSync(path.join(fakePlugin, 'assets', 'screenshots', 'big.webp')), false);
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'config.json'), 'utf8'), '{"keep":1}\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'custom.css'), 'utf8'), '/* user */\n');
    assert.equal(fs.readFileSync(path.join(fakePlugin, 'wallpapers', 'bg.png'), 'utf8'), 'WP');

    // 2) installPlugin atomic transaction, GAP-2 deployment, retired CONTRIBUTORS.md purge, & default vs --purge-data uninstall
    const hostCfgDir = path.join(tmpDir, '.gemini', 'config');
    const pluginTarget = path.join(hostCfgDir, 'plugins', 'obsidian-prism');
    for (const d of [hostCfgDir, path.join(pluginTarget, 'wallpapers'), path.join(pluginTarget, 'backups'), path.join(pluginTarget, 'docs')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(pluginTarget, 'CONTRIBUTORS.md'), '# stale\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'docs', 'CONTRIBUTORS.md'), '# canonical\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'config.json'), '{"palette":"nord"}\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'custom.css'), '/* user */\n', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'wallpapers', 'hero.webp'), 'HERO', 'utf8');
    fs.writeFileSync(path.join(pluginTarget, 'backups', 'snap.json'), '{"snap":1}\n', 'utf8');

    let sawInstallStage = false;
    let sawInstallVerify = false;
    const installRes = await installPluginMod.installPlugin({
      sourceDir: ROOT_DIR, targetDir: pluginTarget, hostConfigDir: hostCfgDir, startDaemon: false, syncShortcuts: false,
      _atomicTestHooks: {
        afterStage({ stagingDir }) { sawInstallStage = fs.existsSync(stagingDir); },
        beforeVerify({ deployPlan }) { sawInstallVerify = Array.isArray(deployPlan) && deployPlan.length > 10; },
      },
    });
    assert.equal(installRes.ok, true);
    assert.equal(sawInstallStage && sawInstallVerify, true);
    assert.equal(fs.existsSync(path.join(pluginTarget, 'assets', 'screenshots')), false);
    assert.equal(fs.existsSync(path.join(pluginTarget, 'CONTRIBUTORS.md')), false);
    for (const rel of ['tools/install-plugin.cjs', 'README.en.md', 'CHANGELOG.md', 'workbench/app.js', 'src/frontend/step-expand.css']) {
      assert.equal(computeFileSha256(path.join(pluginTarget, ...rel.split('/'))), computeFileSha256(path.join(ROOT_DIR, ...rel.split('/'))));
    }

    // Default uninstall preserves custom.css & wallpapers; --purge-data removes storage-guard-state.json & pluginTarget
    await installPluginMod.uninstallPlugin({ targetDir: pluginTarget, hostConfigDir: hostCfgDir, noCdp: true, syncShortcuts: false, purgeData: false });
    assert.equal(fs.existsSync(path.join(pluginTarget, 'cdp.js')), false);
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'custom.css'), 'utf8'), '/* user */\n');
    assert.equal(fs.readFileSync(path.join(pluginTarget, 'wallpapers', 'hero.webp'), 'utf8'), 'HERO');

    const sgFile = path.join(hostCfgDir, 'obsidian-prism-storage-guard-state.json');
    fs.writeFileSync(sgFile, '{"dismissed":true}\n', 'utf8');
    await installPluginMod.uninstallPlugin({ targetDir: pluginTarget, hostConfigDir: hostCfgDir, noCdp: true, syncShortcuts: false, purgeData: true });
    assert.equal(fs.existsSync(pluginTarget), false);
    assert.equal(fs.existsSync(sgFile), false);

    // 3) copyDirRecursiveSync atomic rollback + dead-file purge
    const srcDir = path.join(tmpDir, 'copy-src');
    const dstDir = path.join(tmpDir, 'copy-dst');
    fs.mkdirSync(path.join(srcDir, 'vendor', 'wallpaper'), { recursive: true });
    fs.mkdirSync(path.join(dstDir, 'vendor', 'wallpaper'), { recursive: true });
    fs.mkdirSync(path.join(dstDir, 'vendor', 'swarm-prism'), { recursive: true });
    fs.mkdirSync(path.join(dstDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'cdp.js'), '// v2\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'vendor', 'wallpaper', 'wallpaper-client.js'), '// v2 wp\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'cdp.js'), '// v1\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'vendor', 'wallpaper', 'wallpaper-client.js'), '// v1 wp\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'vendor', 'swarm-prism', 'index.js'), '// dead\n', 'utf8');
    fs.writeFileSync(path.join(dstDir, 'wallpapers', 'my.webp'), 'USER-WP', 'utf8');

    assert.throws(() => installPluginMod.copyDirRecursiveSync(srcDir, dstDir, '', PROTECTED_USER_PATHS, {
      _testHooks: { beforeCommitFile(r) { if (r === 'vendor/wallpaper/wallpaper-client.js') { const e = new Error('EIO'); e.code = 'EIO'; throw e; } } },
    }), (e) => e.code === 'EIO' && e.rolledBack === true);
    assert.equal(fs.readFileSync(path.join(dstDir, 'cdp.js'), 'utf8'), '// v1\n');
    assert.equal(fs.existsSync(path.join(dstDir, 'vendor', 'swarm-prism', 'index.js')), true);

    assert.equal(installPluginMod.copyDirRecursiveSync(srcDir, dstDir), 2);
    assert.equal(fs.readFileSync(path.join(dstDir, 'cdp.js'), 'utf8'), '// v2\n');
    assert.equal(fs.existsSync(path.join(dstDir, 'vendor', 'swarm-prism')), false);
    assert.equal(fs.readFileSync(path.join(dstDir, 'wallpapers', 'my.webp'), 'utf8'), 'USER-WP');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Windows PE metadata + SignPath two-step build (--watcher-only -> --prebuilt-watcher) and installer.exe upgrade preserve custom.css & wallpapers', { skip: process.platform !== 'win32' ? 'Windows-only PE & two-step build verification' : false }, async () => {
  const tmpDir = mkTmp('prism-twostep-');
  const watcherExe = path.join(tmpDir, 'step1', 'obsidian-prism-watcher.exe');
  const installerExe = path.join(tmpDir, 'step2', 'obsidian-prism-installer.exe');
  const installDir = path.join(tmpDir, 'installed');
  const cfgDir = path.join(tmpDir, '.gemini', 'config');
  const pluginDir = path.join(cfgDir, 'plugins', 'obsidian-prism');
  const testEnv = { ...process.env, APPDATA: path.join(tmpDir, 'appdata'), AG_PRISM_GEMINI_CONFIG_DIR: cfgDir, AG_PRISM_SHORTCUT_DIRS: path.join(tmpDir, 'shortcuts'), PRISM_NO_RELAUNCH_PROMPT: '1' };
  delete testEnv.AG_CDP_PORT;
  try {
    const wRes = buildInstaller({ outputPath: watcherExe, watcherOnly: true });
    assert.equal(wRes.mode, 'watcher-only');
    const iRes = buildInstaller({ outputPath: installerExe, prebuiltWatcherPath: watcherExe });
    assert.equal(iRes.mode, 'prebuilt-watcher');
    assert.equal(iRes.usedPrebuiltWatcher, true);

    const pe = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', `$w=[System.Diagnostics.FileVersionInfo]::GetVersionInfo('${watcherExe.replace(/'/g, "''")}');$i=[System.Diagnostics.FileVersionInfo]::GetVersionInfo('${installerExe.replace(/'/g, "''")}');@{w=@{prod=$w.ProductName;ver=$w.FileVersion;info=$w.ProductVersion};i=@{prod=$i.ProductName;ver=$i.FileVersion;info=$i.ProductVersion}} | ConvertTo-Json -Compress`], { encoding: 'utf8', windowsHide: true }).trim());
    assert.equal(pe.w.prod, 'Obsidian Prism');
    assert.equal(pe.i.prod, 'Obsidian Prism');
    assert.equal(pe.w.ver, iRes.windows4);
    assert.equal(pe.i.info, iRes.version);

    fs.mkdirSync(path.join(pluginDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'custom.css'), '/* win user css */\n', 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'wallpapers', 'user.png'), 'WIN-USER-WP', 'utf8');
    const outJson = path.join(tmpDir, 'install-out.json');
    await runProcess(installerExe, ['--silent', '--no-autostart', '--no-kill-legacy', '--no-native-daemon', '--install-dir', installDir, '--plugin-dir', pluginDir, '--out', outJson], 25000, testEnv);
    assert.equal(JSON.parse(fs.readFileSync(outJson, 'utf8')).ok, true);
    assert.equal(fs.existsSync(path.join(installDir, INSTALL_MANIFEST_FILENAME)), true);
    assert.equal(fs.existsSync(path.join(pluginDir, INSTALL_MANIFEST_FILENAME)), true);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'custom.css'), 'utf8'), '/* win user css */\n');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'wallpapers', 'user.png'), 'utf8'), 'WIN-USER-WP');
  } finally {
    if (fs.existsSync(installerExe) && fs.existsSync(installDir)) {
      try { await runProcess(installerExe, ['--uninstall', '--silent', '--no-autostart', '--install-dir', installDir, '--plugin-dir', pluginDir, '--out', path.join(tmpDir, 'uninstall-cleanup.json')], 25000, testEnv); } catch {}
    }
    try { const p = path.join(installDir, '.watch.pid'); if (fs.existsSync(p)) process.kill(parseInt(fs.readFileSync(p, 'utf8'), 10)); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 }); } catch {}
  }
});

test('native manifests verify every watcher and plugin byte after separate obsolete cleanup', t => {
  const tmp = mkTmp('prism-native-roots-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const pluginEntries = collectNativePluginEntries(path.join(ROOT_DIR, 'config.example.json'));
  const installEntries = [
    { name: 'style.css', data: Buffer.from(cdp.readCss()) },
    { name: 'manifest.json', data: Buffer.from(JSON.stringify({ parts: cdp.RUNTIME_PARTS })) },
    { name: 'config.json', data: fs.readFileSync(path.join(ROOT_DIR, 'config.example.json')) },
    { name: 'config.example.json', data: fs.readFileSync(path.join(ROOT_DIR, 'config.example.json')) },
    ...cdp.RUNTIME_PARTS.map(name => ({
      name, data: Buffer.from(cdp.prepareRuntimePart(name, fs.readFileSync(path.join(ROOT_DIR, name), 'utf8'))),
    })),
    ...collectOptionalOmniTopEntries(),
  ];
  assert.throws(() => createInstallManifestPayload({ installEntries, pluginEntries }), /one manifest/);
  assert.throws(() => createInstallManifestPayload({
    installEntries: [...installEntries, { name: 'style.css', data: 'wrong' }],
  }), /Conflicting/);
  for (const [scope, entries] of [['install', installEntries], ['plugin', pluginEntries]]) {
    const targetDir = path.join(tmp, scope);
    const { manifest } = createInstallManifestPayload({ [scope + 'Entries']: entries });
    const stagedFiles = Object.fromEntries(entries.map(e => [e.name.replace(/^native-plugin\//, ''), e.data]));
    assert.equal(manifest.files.length, Object.keys(stagedFiles).length);
    assert.equal(manifest.obsoletePaths.includes('style.css'), scope === 'plugin');
    if (scope === 'plugin') {
      assert.ok(stagedFiles['tools/install-plugin.cjs']);
      assert.ok(!stagedFiles['workbench/shared/sidebar-state-machine.mjs']);
      assert.equal(manifest.obsoletePaths.filter(p =>
        /^vendor\/(periodic-picker|project-partitions|sidebar-studio|pulse-dashboard\/(compat|sidecars\/panel))\//.test(p)).length, 29);
    }
    fs.mkdirSync(targetDir);
    fs.writeFileSync(path.join(targetDir, 'style.css'), 'obsolete');
    applyManifestAtomicUpgrade({ targetDir, manifest, scope, stagedFiles, allowSeedProtected: true });
    assert.equal(fs.existsSync(path.join(targetDir, 'style.css')), scope === 'install');
    for (const f of manifest.files) {
      assert.equal(f.scope, scope);
      assert.equal(computeFileSha256(path.join(targetDir, f.path)), f.sha256, f.path);
    }
  }
});

test('remove continues after a window failure and closes each connected session', async t => {
  const dir = mkTmp('prism-remove-windows-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const closed = [], applied = [];
  await assert.rejects(removeMod.main([], {
    watchPidFile: path.join(dir, 'watch'), daemonPidFile: path.join(dir, 'daemon'),
    readPort: () => 9222,
    listPages: async () => ['one', 'two'].map(webSocketDebuggerUrl => ({ webSocketDebuggerUrl })),
    CdpSession: { connect: async url => ({
      async evaluate() {
        applied.push(url);
        if (url === 'one') throw new Error('first failed');
        return { removed: 1 };
      },
      close() { closed.push(url); },
    }) },
  }), AggregateError);
  assert.deepEqual(applied, ['one', 'two']);
  assert.deepEqual(closed, applied);
});

test('#448 version files publish after new and replaced dependencies, package.json last', t => {
  const targetDir = mkTmp();
  t.after(() => fs.rmSync(targetDir, { recursive: true, force: true }));
  const entries = [
    { path: 'package.json', data: '{}' },
    { path: 'plugin.json', data: '{}' },
    { path: INSTALL_MANIFEST_FILENAME, data: '{}' },
    { path: 'src/a.mjs', data: "import './b.mjs';" },
    { path: 'src/b.mjs', data: "import './c.mjs';" },
    { path: 'src/c.mjs', data: 'export {};' },
  ];
  fs.mkdirSync(path.join(targetDir, 'src'));
  for (const file of ['src/a.mjs', 'src/b.mjs', 'plugin.json']) fs.writeFileSync(path.join(targetDir, file), '');
  const order = [];
  applyManifestAtomicUpgrade({
    targetDir, stagedFiles: entries, manifest: buildInstallManifest({ entries }),
    _testHooks: { beforeCommitFile: file => order.push(file) },
  });
  assert.deepEqual(order.slice(0, 3), ['src/c.mjs', 'src/b.mjs', 'src/a.mjs']);
  assert.deepEqual(order.slice(3, 5).sort(), [INSTALL_MANIFEST_FILENAME, 'plugin.json']);
  assert.equal(order.at(-1), 'package.json');
});

test('upgrade links the baseline daemon at every publication and rollback', async t => {
  const root = mkTmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const targetDir = path.join(root, 'plugin');
  const archive = execFileSync('git', ['archive', '5b4d1f10', '--', '.', ':!assets/screenshots'], {
    cwd: ROOT_DIR, maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (const { typeflag, name, data } of parseTarEntries(archive)) {
    if (typeflag !== '0') continue;
    const file = path.join(targetDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
  }
  // The live install also had 29 obsolete files left by earlier upgrades.
  for (const rel of DEFAULT_OBSOLETE_PATHS) {
    if (!/^vendor\/(periodic-picker|project-partitions|sidebar-studio|pulse-dashboard\/(compat|sidecars\/panel))\//.test(rel)) continue;
    const file = path.join(targetDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
  }
  const published = [], rolledBack = [];
  const failures = [];
  const env = { ...process.env, NODE_COMPILE_CACHE: path.join(root, 'compile-cache') };
  function checkGraph(label) {
    const seen = new Set();
    function visit(rel) {
      if (seen.has(rel)) return;
      seen.add(rel);
      const file = path.join(targetDir, rel);
      assert.ok(fs.existsSync(file), `missing ${rel} at ${label}`);
      const source = fs.readFileSync(file, 'utf8');
      for (const [, spec] of source.matchAll(/(?:\bfrom\s*|\bimport\s*|\brequire\(\s*)['"](\.\.?\/[^'"]+)['"]/g)) {
        visit(path.posix.join(path.posix.dirname(rel), spec));
      }
    }
    visit('sidecars/daemon/main.mjs');
    assert.ok(seen.has('src/daemon/pid-lock.mjs'));
    // A fresh process links ESM named imports and reloads CJS and runtime JSON.
    const result = spawnSync(process.execPath, ['--input-type=module', '-e',
      "import { PrismDaemon } from './sidecars/daemon/main.mjs';"], {
      cwd: targetDir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error) throw result.error;
    if (result.status !== 0) failures.push(`${label}\n${result.stderr}`);
  }
  function trace(list, action) {
    return (...args) => {
      action(...args);
      list.push(path.relative(targetDir, args.at(-1)).split(path.sep).join('/'));
      checkGraph(`${list === published ? 'publish' : 'rollback'} ${list.length} ${list.at(-1)}`);
    };
  }
  checkGraph('baseline');
  await assert.rejects(installPluginMod.installPlugin({
    targetDir, preserveExisting: true, startDaemon: false, syncShortcuts: false, createLauncher: false, cleanLegacySibling: false,
    _atomicTestHooks: {
      renameSync: trace(published, fs.renameSync), unlinkSync: trace(published, fs.unlinkSync),
      rollbackRenameSync: trace(rolledBack, fs.renameSync), rollbackUnlinkSync: trace(rolledBack, fs.unlinkSync),
      beforeVerify() {
        assert.equal(JSON.parse(fs.readFileSync(path.join(targetDir, INSTALL_MANIFEST_FILENAME))).version, cdp.PLUGIN_VERSION);
        throw new Error('force full rollback');
      },
    },
  }), /force full rollback/);
  assert.deepEqual(failures, []);
  const newModules = [
    'src/frontend/home-studio-quotas.js', 'vendor/pulse-dashboard/quota-pace-view.js',
    'sidecars/daemon/response-limit.mjs', 'sidecars/daemon/proxy-cache-epoch.mjs',
    'src/daemon/repo-deployment.mjs', 'src/utils/pid-file.cjs',
    'sidecars/daemon/archive-win-tasklist.mjs', 'src/compiler/bundle-source-stats.cjs',
    'src/frontend/step-expand.css',
    'src/daemon/telemetry-external.mjs',
    'src/daemon/telemetry-cache-reader.mjs', 'vendor/pulse-dashboard/sidecars/panel/renderer-rpc-normalizers.mjs',
    'sidecars/daemon/update-installer-watch.mjs',
    'vendor/pulse-dashboard/sidecars/panel/cloud-slice-fallback.mjs',
    'vendor/pulse-dashboard/sidecars/panel/quota-fallback.mjs',
  ];
  assert.deepEqual(new Set(published.slice(0, newModules.length)), new Set(newModules));
  for (const file of ['archive-process-gate.mjs', 'archive-storage-probe.mjs']) {
    assert.ok(published.indexOf('sidecars/daemon/' + file) >= newModules.length);
  }
  assert.ok(published.length >= 243);
  assert.deepEqual(rolledBack, [...published].reverse());
  t.diagnostic(`${published.length + 1} publication and ${rolledBack.length + 1} rollback states linked`);
});

test('both sync paths reject omitted static module dependencies before publishing', t => {
  const root = mkTmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, 'repo'), targetDir = path.join(root, 'target');
  const dirs = ['sidecars', 'src', 'vendor'];
  fs.mkdirSync(path.join(sourceDir, 'vendor/panel'), { recursive: true });
  fs.mkdirSync(path.join(sourceDir, 'sidecars/daemon'), { recursive: true });
  fs.mkdirSync(path.join(sourceDir, 'src'), { recursive: true });
  fs.mkdirSync(targetDir);
  fs.writeFileSync(path.join(sourceDir, 'plugin.json'), '{"version":"9.8.7"}');
  fs.writeFileSync(path.join(targetDir, 'plugin.json'), 'original');
  const rootFiles = ['plugin.json'];
  const hooks = { beforeCommitFile() { assert.fail('premature commit'); } };
  const daemonFiles = ['main.mjs', 'sidecar.json', 'sensitive-path-rules.json'];
  for (const name of daemonFiles) fs.writeFileSync(path.join(sourceDir, 'sidecars/daemon', name), '{}');
  function rejectBoth(missing) {
    assert.throws(() => copyUpdatedRuntimeFromRepo(sourceDir, targetDir, rootFiles, { syncSubdirs: dirs, _testHooks: hooks }), missing);
    assert.throws(() => syncPluginDirWithManifest({ sourceDir, targetDir, rootFiles, dirs, _testHooks: hooks }), missing);
    assert.equal(fs.readFileSync(path.join(targetDir, 'plugin.json'), 'utf8'), 'original');
  }
  for (const name of daemonFiles) {
    const file = path.join(sourceDir, 'sidecars/daemon', name);
    fs.unlinkSync(file);
    rejectBoth(err => err.message.includes(`Missing required runtime file: sidecars/daemon/${name}`));
    fs.writeFileSync(file, '{}');
  }
  for (const [file, code, missing] of [
    ['vendor/panel/app.mjs', "import './missing.mjs';", /missing\.mjs/],
    ['vendor/panel/main.cjs', "require('./missing.cjs');", /missing\.cjs/],
    ['sidecars/daemon/main.mjs', "import { read }\n from './response-limit.mjs';", /response-limit\.mjs/],
    ['sidecars/daemon/archive-storage-probe.mjs', "import { queryWindowsGateCsvAsync } from './archive-win-tasklist.mjs';", /archive-win-tasklist\.mjs/],
    ['src/main.cjs', "const helper = require( /* local */ './helper.cjs');", /helper\.cjs/],
    ['src/main.cjs', 'const helper = require(`./helper.cjs`);', /helper\.cjs/],
    ['src/start.mjs', "import './setup.js';", /setup\.js/],
    ['src/index.js', "export * from './util.js';", /util\.js/],
  ]) {
    fs.writeFileSync(path.join(sourceDir, file), code);
    rejectBoth(missing);
    fs.writeFileSync(path.join(sourceDir, file), '');
  }
  fs.writeFileSync(path.join(sourceDir, 'src/main.js'), "// require('./ignored.cjs')");
  syncPluginDirWithManifest({ sourceDir, targetDir, rootFiles, dirs });
  assert.equal(JSON.parse(fs.readFileSync(path.join(targetDir, INSTALL_MANIFEST_FILENAME))).version, '9.8.7');
});

test('preserve-existing CLI keeps settings, repo linkage and host registry byte-identical', async t => {
  const home = mkTmp();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const config = path.join(home, '.gemini/config'), target = path.join(config, 'plugins/obsidian-prism');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(config, 'obsidian-prism-thought.json'), '{}');
  const files = [
    [path.join(config, 'config.json'), '{"host":true}'],
    [path.join(target, 'config.json'), '{ "language": "ja" }\r\n'],
    [path.join(target, 'repo-meta.json'), '{"sourceRepoDir":"/original","installedAt":"old"}'],
  ];
  for (const [file, data] of files) fs.writeFileSync(file, data);
  t.mock.method(os, 'homedir', () => home);
  const cli = installPluginMod.parseCliArgs(['node', 'install-plugin.cjs', '--install', '--preserve-existing',
    '--no-shortcuts', '--no-launcher', '--no-daemon']);
  assert.equal(cli.action, 'install');
  const installed = await installPluginMod.installPlugin({
    preserveExisting: cli.preserveExisting, startDaemon: !cli.noDaemon,
    syncShortcuts: !cli.noShortcuts, createLauncher: cli.createLauncher,
  });
  assert.equal(installed.ok, true);
  assert.equal(installed.registrySynced, null);
  assert.equal(installed.launcher.created, false);
  for (const [file, data] of files) assert.equal(fs.readFileSync(file, 'utf8'), data);
});

test('installed fallback without an inventory preserves unknown files under managed directories', async t => {
  const homeDir = mkTmp();
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const target = path.join(homeDir, 'plugin');
  copyUpdatedRuntimeFromRepo(ROOT_DIR, target);
  assert.ok(cdp.SYNC_SUBDIRS.includes('sidecars'));
  assert.ok(fs.existsSync(path.join(target, 'sidecars/daemon/archive-win-tasklist.mjs')));
  fs.unlinkSync(path.join(target, INSTALL_MANIFEST_FILENAME));
  const keep = ['vendor/extra-user.json', 'assets/personal.css', 'sidecars/custom/local.json', 'src/settings.json'];
  for (const rel of keep) {
    fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
    fs.writeFileSync(path.join(target, rel), 'mine');
  }
  const runner = await import(pathToFileURL(path.join(target, 'src/daemon/uninstall-runner.mjs')));
  await runner.runUninstallFromEnv({ AG_PRISM_UNINSTALL_TARGET: target }, { homeDir });
  for (const rel of keep) assert.equal(fs.readFileSync(path.join(target, rel), 'utf8'), 'mine');
  for (const rel of ['plugin.json', 'cdp.js', 'sidecars/daemon/main.mjs']) assert.equal(fs.existsSync(path.join(target, rel)), false);
});

test('legacy numeric PID stop paths reject unrelated node scripts and identify native relative entrypoints', async t => {
  const root = mkTmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pidFile = path.join(root, '.daemon.pid');
  const unrelated = path.join(root, 'unrelated-build.js');
  fs.writeFileSync(unrelated, 'setInterval(() => {}, 1000);');
  const child = spawn(process.execPath, [unrelated, path.join(root, 'sidecars/daemon/main.mjs')], { stdio: 'ignore' });
  t.after(() => child.kill());
  fs.writeFileSync(pidFile, String(child.pid));
  const signals = [];
  let alive = true;
  const opts = { isPidAlive: () => alive, kill(pid, sig) { signals.push([pid, sig]); alive = false; } };
  assert.equal(await installPluginMod.stopExistingDaemonInDir(root, opts), null);
  assert.equal(await removeMod.stopPidFile(pidFile, 'test', opts), null);
  assert.deepEqual(signals, []);
  assert.equal(fs.readFileSync(pidFile, 'utf8'), String(child.pid));
  const check = (cwd, commandLine = 'node main.mjs', imageName = 'node') => cdp.isExpectedDaemonProcess(child.pid, {
    lockFile: pidFile, procInfo: { imageName, commandLine, cwd },
  });
  assert.equal(check(root, 'node unrelated-build.js'), false);
  assert.equal(check(root, 'node /another/obsidian-prism/sidecars/daemon/main.mjs'), false);
  assert.equal(check(root, 'node -e "script" /plugins/obsidian-prism/sidecars/daemon/main.mjs'), false);
  assert.equal(check(root), false);
  assert.equal(check(path.join(root, 'sidecars/daemon')), true);
  assert.equal(check(root, 'node sidecars/daemon/main.mjs'), true);
  assert.equal(check(path.join(root, 'sidecars/daemon'), 'Antigravity --import=/lib/sidecar_sdk/register_loader.js main.mjs', 'Antigravity'), true);
  assert.equal(check(null, 'Antigravity --import=/lib/sidecar_sdk/register_loader.js main.mjs', 'Antigravity'), false);
  const nativeDir = path.join(root, 'obsidian-prism');
  fs.mkdirSync(nativeDir);
  const nativeLock = path.join(nativeDir, '.daemon.pid');
  fs.writeFileSync(nativeLock, String(child.pid));
  assert.equal(cdp.isExpectedDaemonProcess(child.pid, {
    lockFile: nativeLock, procInfo: { imageName: 'node', commandLine: 'node main.mjs', cwd: nativeDir },
  }), true);
});

test('Node ownership requires an unambiguous script argument under the recorded root', () => {
  const root = '/plugins/obsidian-prism', main = `${root}/sidecars/daemon/main.mjs`;
  const match = (...args) => cdp.matchesExpectedDaemonSignature('node', '', {
    argv: ['node', ...args], cwd: root, matchedLockPid: true, lockFile: `${root}/.daemon.pid`,
    lockStartedAt: 110000, processStartMs: 109000,
  });
  for (const prefix of [['-'], ['--', '-'], ['--', '-r'], ['--eval', '1'], ['-p', '1'], ['-e1'], ['--print=1'],
    ['-r'], ['--import'], ['--require'], ['--loader'], ['--unknown'], ['--test'], ['--check']]) {
    assert.equal(match(...prefix, main), false, prefix.join(' '));
  }
  assert.equal(match('/alternate/obsidian-prism/sidecars/daemon/main.mjs'), false);
  assert.equal(match('other.js', main), false);
  for (const prefix of [['--'], ['--require', 'x'], ['--import', 'x', '--'], ['-r', 'x'], ['--import=x'], ['--no-warnings']]) {
    assert.equal(match(...prefix, main), true, prefix.join(' '));
  }
});

test('installer and remove leave a numeric PID owned by a stdin program alone', async t => {
  const root = mkTmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '.daemon.pid');
  const child = spawn(process.execPath, ['-', path.join(root, 'sidecars/daemon/main.mjs')], { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => child.kill());
  fs.writeFileSync(file, String(child.pid));
  const opts = { kill() { assert.fail('stdin program received a signal'); } };
  assert.equal(await installPluginMod.stopExistingDaemonInDir(root, opts), null);
  assert.equal(await removeMod.stopPidFile(file, 'test', opts), null);
  assert.equal(fs.readFileSync(file, 'utf8'), String(child.pid));
});

test('Windows tasklist-only live owner blocks standalone uninstall and data purge without signalling', async t => {
  const root = mkTmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const targetDir = path.join(root, 'plugin'), hostConfigDir = path.join(root, 'config');
  fs.mkdirSync(targetDir);
  fs.mkdirSync(hostConfigDir);
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 500)'], { stdio: 'ignore' });
  t.after(() => child.kill());
  const file = path.join(targetDir, '.daemon.pid');
  fs.writeFileSync(file, JSON.stringify({ pid: child.pid, token: 'owner', startedAt: Date.now() }));
  const usageCachePath = path.join(hostConfigDir, 'obsidian-prism-usage-rollup-cache.json');
  fs.writeFileSync(usageCachePath, 'keep');
  const info = cdp.inspectProcessSync(child.pid, {
    platform: 'win32', execFileSyncFn: () => `"node.exe","${child.pid}","Console","1","12 K"`,
  });
  assert.equal(info.commandLine, '');
  const daemonStopOpts = {
    isExpectedDaemonProcess: pid => cdp.isExpectedDaemonProcess(pid, { lockFile: file, procInfo: info }),
    kill: () => assert.fail('unverified PID received a signal'),
  };
  await assert.rejects(installPluginMod.uninstallPlugin({
    targetDir, hostConfigDir, daemonStopOpts, noCdp: true, syncShortcuts: false, purgeData: true, platformOverride: 'win32',
  }), /owner/i);
  await assert.rejects(removeMod.main(['--purge-data'], {
    ...daemonStopOpts, hostConfigDir, usageCachePath, noCdp: true, daemonPidFile: file, watchPidFile: path.join(root, 'watch'),
  }), /owner/i);
  assert.ok(fs.existsSync(file));
  assert.equal(fs.readFileSync(usageCachePath, 'utf8'), 'keep');
});

async function dockStopFixture(t) {
  const root = mkTmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const moduleFile = path.join(root, 'agy-dock-entry.mjs');
  fs.copyFileSync(path.join(ROOT_DIR, 'scripts/agy-dock-entry.mjs'), moduleFile);
  fs.mkdirSync(path.join(root, 'src/utils'), { recursive: true });
  for (const file of ['pid-file.cjs', 'process-file-lock.cjs']) {
    fs.copyFileSync(path.join(ROOT_DIR, 'src/utils', file), path.join(root, 'src/utils', file));
  }
  const { runStop } = await import(pathToFileURL(moduleFile));
  const lock = path.join(root, '.daemon.pid'), state = path.join(root, '.agy-dock-state.json');
  return { runStop, lock, state, signal: path.join(root, '.agy-dock-stop') };
}

test('validated tokenless Dock state can stop cooperatively but never authorizes a signal', async t => {
  const { runStop, lock, state, signal } = await dockStopFixture(t);
  const pid = 2147483646;
  const start = Date.now();
  fs.writeFileSync(lock, JSON.stringify({ pid, token: 'legacy-lock', startedAt: start }));
  fs.writeFileSync(state, JSON.stringify({ managedBy: 'agy-dock', pid, startedAt: new Date(start).toISOString() }));
  let alive = true;
  const signals = [];
  t.mock.method(process, 'kill', (n, sig) => {
    assert.equal(n, pid);
    if (sig !== 0) signals.push(sig);
    if (fs.existsSync(signal)) {
      const request = JSON.parse(fs.readFileSync(signal));
      if (request.pid === pid && request.token === 'legacy-lock') alive = false;
    }
    if (!alive) throw Object.assign(new Error(), { code: 'ESRCH' });
    return true;
  });
  const cdp = { isExpectedDaemonProcess: () => false, readPort() {} };
  await runStop(cdp);
  assert.equal(alive, false);
  assert.deepEqual(signals, []);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(fs.existsSync(signal), false);

  // Even a positive process probe must not escalate a legacy request to SIGTERM.
  fs.writeFileSync(lock, JSON.stringify({ pid, token: 'new-lock', startedAt: start }));
  fs.writeFileSync(state, JSON.stringify({ managedBy: 'agy-dock', pid, startedAt: new Date(start).toISOString() }));
  alive = true;
  await assert.rejects(runStop({ ...cdp, isExpectedDaemonProcess: () => true }), /still running/);
  assert.deepEqual(signals, []);
  assert.equal(JSON.parse(fs.readFileSync(signal)).token, 'new-lock');
  assert.ok(fs.existsSync(lock));
});

test('Dock stop rechecks ownership after page discovery and connection before renderer teardown', async t => {
  const { runStop, lock, state } = await dockStopFixture(t);
  const replacement = JSON.stringify({ pid: process.pid, token: 'new' });
  const lines = [], removed = [], closed = [];
  t.mock.method(console, 'log', text => lines.push(text));
  for (const phase of ['none', 'list', 'connect']) {
    fs.rmSync(state, { force: true });
    fs.writeFileSync(lock, JSON.stringify({ pid: 2147483647, token: 'old' }));
    const replace = () => { fs.writeFileSync(lock, replacement); fs.writeFileSync(state, replacement); };
    await runStop({ readPort: () => 1, REMOVE_EXPRESSION: 'remove', async listPages() {
      assert.equal(fs.existsSync(lock), false);
      await Promise.resolve();
      if (phase === 'list') replace();
      return [{ webSocketDebuggerUrl: 'page' }];
    }, CdpSession: { async connect() {
      if (phase === 'connect') replace();
      return { async evaluate(expr) { removed.push([phase, expr]); }, close() { closed.push(phase); } };
    } } });
    if (phase !== 'none') {
      assert.equal(fs.readFileSync(lock, 'utf8'), replacement);
      assert.equal(fs.readFileSync(state, 'utf8'), replacement);
      assert.doesNotMatch(lines.at(-1), /stopped cleanly/);
    }
  }
  assert.deepEqual(removed, [['none', 'remove']]);
  assert.ok(closed.includes('connect'));
});

test('daemon launchers place the V8 heap cap before the entry point', () => {
  for (const [file, entry] of [
    ['tools/install-plugin.cjs', 'daemonScript'],
    ['installer/common/CdpClient.cs', 'mainMjs'],
    ['installer/macos/Common/CdpClient.swift', 'daemonEntry'],
  ]) {
    const src = fs.readFileSync(path.join(ROOT_DIR, file), 'utf8');
    assert.match(src, new RegExp('--max-old-space-size=768[^\\n]*' + entry + '[^\\n]*--root'), file);
  }
});
