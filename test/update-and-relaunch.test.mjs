import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import vm from 'node:vm';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

import {
  UpdateService,
  RELEASES_LIST_API,
  compareSemver,
  isTrustedReleaseAssetUrl,
  normalizeUpdateChannel,
  parseSha256Sums,
} from '../sidecars/daemon/update-service.mjs';
import { PrismDaemon } from '../sidecars/daemon/main.mjs';
import { isCoreDaemonReloadPath } from '../src/daemon/repo-update-coordinator.mjs';
import { computeCoreEsmSignature } from '../src/daemon/update-storage-subsystem.mjs';
import { collectNativePluginEntries } from '../scripts/build-common.mjs';
import {
  DEFAULT_SYNC_SUBDIRS,
  collectManagedSubdirFiles,
  isSafeManagedRelPath,
  normalizeSyncSubdirs,
  shouldExcludeSyncRelPath,
} from '../src/utils/sync-manifest.cjs';
import {
  INSTALL_MANIFEST_FILENAME,
  PROTECTED_USER_PATHS,
  buildInstallManifest,
  computeFileSha256,
  isProtectedUserPath,
} from '../src/platform/install-manifest.cjs';
import { copyUpdatedRuntimeFromRepo } from '../src/platform/repo-sync.cjs';
import { createSettingsMiniDom } from './helpers/mini-dom.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));
const partPreprocess = require(path.join(ROOT, 'src', 'compiler', 'part-preprocess.cjs'));
const processProbe = require(path.join(ROOT, 'src', 'platform', 'process-probe.cjs'));
const winLnk = require(path.join(ROOT, 'src', 'platform', 'win-lnk.cjs'));
const shortcutGuard = require(path.join(ROOT, 'src', 'platform', 'shortcut-guard.cjs'));

const LNK_CLSID = Buffer.from([
  0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46,
]);
const GB18030_ZHUOMIAN = Buffer.from([0xd7, 0xc0, 0xc3, 0xe6]);

function mkTempDir(prefix = 'prism-upd-') {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

async function waitFor(fn, timeoutMs = 8000, intervalMs = 80) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('Timed out waiting for condition');
}

function encodeCountedString(str, isUnicode) {
  const s = String(str || '');
  const header = Buffer.alloc(2);
  if (isUnicode) {
    header.writeUInt16LE(s.length, 0);
    return Buffer.concat([header, Buffer.from(s, 'utf16le')]);
  }
  const payload = Buffer.from(s, 'latin1');
  header.writeUInt16LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

function buildLinkInfoLocal(localBasePath, suffix = '', useUnicode = true) {
  const volId = Buffer.alloc(17);
  volId.writeUInt32LE(17, 0);
  volId.writeUInt32LE(3, 4);
  volId.writeUInt32LE(0x12345678, 8);
  volId.writeUInt32LE(16, 12);
  const baseAnsi = Buffer.concat([Buffer.from(localBasePath, 'latin1'), Buffer.from([0])]);
  const suffixAnsi = Buffer.concat([Buffer.from(suffix, 'latin1'), Buffer.from([0])]);
  const headerSize = useUnicode ? 0x24 : 0x1c;
  const volOff = headerSize;
  const baseAnsiOff = volOff + volId.length;
  const suffixAnsiOff = baseAnsiOff + baseAnsi.length;
  const chunks = [volId, baseAnsi, suffixAnsi];
  let baseUniOff = 0;
  let suffixUniOff = 0;
  if (useUnicode) {
    const baseUni = Buffer.concat([Buffer.from(localBasePath, 'utf16le'), Buffer.from([0, 0])]);
    const suffixUni = Buffer.concat([Buffer.from(suffix, 'utf16le'), Buffer.from([0, 0])]);
    baseUniOff = suffixAnsiOff + suffixAnsi.length;
    suffixUniOff = baseUniOff + baseUni.length;
    chunks.push(baseUni, suffixUni);
  }
  const totalSize = headerSize + chunks.reduce((a, b) => a + b.length, 0);
  const hdr = Buffer.alloc(headerSize);
  hdr.writeUInt32LE(totalSize, 0);
  hdr.writeUInt32LE(headerSize, 4);
  hdr.writeUInt32LE(0x01, 8);
  hdr.writeUInt32LE(volOff, 12);
  hdr.writeUInt32LE(baseAnsiOff, 16);
  hdr.writeUInt32LE(0, 20);
  hdr.writeUInt32LE(suffixAnsiOff, 24);
  if (useUnicode) {
    hdr.writeUInt32LE(baseUniOff, 28);
    hdr.writeUInt32LE(suffixUniOff, 32);
  }
  return Buffer.concat([hdr, ...chunks]);
}

function buildSyntheticLnk(opts = {}) {
  const isUnicode = opts.isUnicode !== false;
  let flags = 0;
  const parts = [];
  const header = Buffer.alloc(76);
  header.writeUInt32LE(0x4c, 0);
  LNK_CLSID.copy(header, 4);
  header.writeUInt32LE(0x00000020, 24);
  header.writeUInt32LE(0x00abcdef, 52);
  header.writeUInt32LE(0x00000001, 60);
  header.writeUInt16LE(0x0041, 64);

  if (opts.idListPayload) {
    flags |= 0x01;
    const sz = Buffer.alloc(2);
    sz.writeUInt16LE(opts.idListPayload.length, 0);
    parts.push(sz, opts.idListPayload);
  }
  if (opts.localBasePath) {
    flags |= 0x02;
    parts.push(buildLinkInfoLocal(opts.localBasePath, opts.commonSuffix || '', opts.linkInfoUnicode !== false));
  }
  if (opts.name) { flags |= 0x04; parts.push(encodeCountedString(opts.name, isUnicode)); }
  if (opts.relativePath) { flags |= 0x08; parts.push(encodeCountedString(opts.relativePath, isUnicode)); }
  if (opts.workingDir) { flags |= 0x10; parts.push(encodeCountedString(opts.workingDir, isUnicode)); }
  if (opts.arguments) { flags |= 0x20; parts.push(encodeCountedString(opts.arguments, isUnicode)); }
  if (opts.iconLocation) { flags |= 0x40; parts.push(encodeCountedString(opts.iconLocation, isUnicode)); }
  if (isUnicode) flags |= 0x80;

  if (opts.extraData) {
    parts.push(opts.extraData);
  } else {
    const customBlock = Buffer.alloc(24);
    customBlock.writeUInt32LE(24, 0);
    customBlock.writeUInt32LE(0xa0000009, 4);
    Buffer.from('PRISM_EXTRA_OK!').copy(customBlock, 8);
    parts.push(customBlock, Buffer.alloc(4));
  }
  header.writeUInt32LE(flags >>> 0, 20);
  return Buffer.concat([header, ...parts]);
}

function buildRegStdoutBuffer(key, valueName, valueType, valueBytes) {
  const header = Buffer.from(`\r\n${key}\r\n    ${valueName}    ${valueType}    `, 'ascii');
  const tail = Buffer.from('\r\n\r\n', 'ascii');
  const valBuf = Buffer.isBuffer(valueBytes) ? valueBytes : Buffer.from(String(valueBytes), 'utf8');
  return Buffer.concat([header, valBuf, tail]);
}

function encodeWsTextFrame(str) {
  const payload = Buffer.from(str, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) header = Buffer.from([0x81, len]);
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([header, payload]);
}

async function createMockBrowserCdpServer(opts = {}) {
  const sockets = new Set();
  const receivedMethods = [];
  const browserPath = '/devtools/browser/test-antigravity-id';
  const server = http.createServer((req, res) => {
    const port = server.address().port;
    if (req.url === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        Browser: opts.browser || 'Antigravity/2.35.0 Electron/34.0',
        'User-Agent': opts.userAgent || 'Mozilla/5.0 Antigravity',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}${browserPath}`,
      }));
      return;
    }
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(opts.targets || [{ id: 'PAGE_1', type: 'page', title: 'Antigravity', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/PAGE_1` }]));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => sockets.delete(socket));

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let payloadLen = buf[1] & 0x7f;
        let offset = 2;
        if (payloadLen === 126) { if (buf.length < 4) return; payloadLen = buf.readUInt16BE(2); offset = 4; }
        else if (payloadLen === 127) { if (buf.length < 10) return; payloadLen = Number(buf.readBigUInt64BE(2)); offset = 10; }
        const maskLen = masked ? 4 : 0;
        if (buf.length < offset + maskLen + payloadLen) return;
        const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + payloadLen));
        if (masked) {
          const mask = buf.subarray(offset, offset + 4);
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
        }
        buf = buf.subarray(offset + maskLen + payloadLen);
        if (opcode === 0x8) { socket.end(); return; }
        if (opcode === 0x1) {
          const msg = JSON.parse(payload.toString('utf8'));
          receivedMethods.push(msg.method);
          if (typeof opts.onBrowserClose === 'function' && msg.method === 'Browser.close') opts.onBrowserClose(msg, socket);
          if (!opts.ignoreAck) socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: {} })));
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    receivedMethods,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

// ============================================================================
// 1. Auto-Update Service, Channels, Linux Tarball & Hot-Upgrade Restart
// ============================================================================

test('compareSemver, isTrustedReleaseAssetUrl & multi-hop redirect guard', async () => {
  assert.equal(compareSemver('v1.0.3', '1.0.4'), -1);
  assert.equal(compareSemver('1.0.4', 'v1.0.3'), 1);
  assert.equal(compareSemver('v1.0.3', '1.0.3'), 0);
  assert.equal(compareSemver('1.10.0', '1.2.9'), 1);
  assert.equal(compareSemver('1.0.4-alpha.1', '1.0.4'), -1);
  assert.equal(compareSemver('1.0.4', '1.0.4-rc.1'), 1);
  assert.equal(compareSemver('1.0.4-alpha.1', '1.0.4-alpha.2'), -1);
  assert.equal(compareSemver('1.0.4-1', '1.0.4-alpha'), -1);
  assert.equal(compareSemver('1.0.4+build.99', '1.0.4+build.1'), 0);
  for (const bad of ['invalid', '1.0', '', null]) assert.equal(compareSemver(bad, '1.0.3'), 0);

  for (const okUrl of [
    'https://api.github.com/repos/OyatsuSuki/obsidian-prism/releases/latest',
    'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.4/obsidian-prism-installer.exe',
    'https://objects.githubusercontent.com/github-production-release-asset/123',
    'https://release-assets.githubusercontent.com/abc',
    'https://github-releases.githubusercontent.com/xyz',
  ]) assert.equal(isTrustedReleaseAssetUrl(okUrl), true);

  for (const badUrl of [
    'http://github.com/RMvdesi/obsidian-prism',
    'https://evil.com/installer.exe',
    'https://sub.github.com/file',
    'https://127.0.0.1/file',
    'https://169.254.169.254/latest',
    'https://user:pass@github.com/file',
    'https://github.com:8443/file',
    'file:///C:/Windows/System32/calc.exe',
  ]) assert.equal(isTrustedReleaseAssetUrl(badUrl), false);

  const svcEvil = new UpdateService({ fetchFn: async () => ({ status: 302, ok: false, headers: new Map([['location', 'https://evil-cdn.example.com/payload.exe']]), body: { cancel: async () => {} } }) });
  assert.equal((await svcEvil.checkForUpdates({ force: true })).error, 'untrusted_redirect_url');

  let hop = 0;
  const svcLoop = new UpdateService({ fetchFn: async () => ({ status: 302, ok: false, headers: new Map([['location', `https://objects.githubusercontent.com/hop-${++hop}`]]), body: { cancel: async () => {} } }) });
  assert.equal((await svcLoop.checkForUpdates({ force: true })).error, 'too_many_redirects');
  assert.equal(hop, 6);
});

test('parseSha256Sums, SHA-256 verification, tamper deletion, fail-closed sha256_unavailable, repo lock, symlink tmpRoot & stale cleanup', async () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'B'.repeat(64);
  const sums = parseSha256Sums(`# release checksums\n${hashA}  artifacts/windows-installer/obsidian-prism-installer.exe\n${hashB} *./Obsidian-Prism-macOS-universal.dmg\nbad-line\n`);
  assert.equal(sums.get('obsidian-prism-installer.exe'), hashA);
  assert.equal(sums.get('Obsidian-Prism-macOS-universal.dmg'), 'b'.repeat(64));

  const tmpRoot = mkTempDir('prism-upd-sha-');
  try {
    const validPayload = Buffer.from('MZ-valid-installer-bytes');
    const validHash = crypto.createHash('sha256').update(validPayload).digest('hex');
    const spawnCalls = [];
    let unrefCalled = 0;

    const svcValid = new UpdateService({
      platform: 'win32', currentVersion: '1.0.3', tmpRoot,
      spawnFn: (cmd, args, opts) => { spawnCalls.push({ cmd, args, opts }); return { unref: () => { unrefCalled += 1; } }; },
      fetchFn: async (url) => {
        if (url === RELEASES_LIST_API) {
          return { ok: true, status: 200, json: async () => ([{ tag_name: 'v1.0.4', draft: false, prerelease: false, html_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/tag/v1.0.4', assets: [{ name: 'obsidian-prism-installer.exe', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.4/obsidian-prism-installer.exe' }, { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.4/SHA256SUMS.txt' }] }]) };
        }
        if (url.endsWith('/SHA256SUMS.txt')) return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => Buffer.from(`${validHash}  obsidian-prism-installer.exe\n`, 'utf8') };
        return { ok: true, status: 200, headers: new Map([['content-length', String(validPayload.length)]]), arrayBuffer: async () => validPayload };
      },
    });
    const okApply = await svcValid.applyReleaseUpdate({ confirm: true, auto: false });
    assert.equal(okApply.ok, true);
    assert.equal(okApply.sha256Verified, true);
    assert.equal(okApply.targetVersion, '1.0.4');
    assert.deepEqual(spawnCalls[0].args, ['--install', '--silent', '--no-relaunch-prompt']);
    assert.equal(spawnCalls[0].opts.detached, true);
    assert.equal(spawnCalls[0].opts.windowsHide, true);
    assert.equal(unrefCalled, 1);

    const tamperRoot = mkTempDir('prism-upd-tamper-');
    let tamperSpawned = 0;
    const svcTamper = new UpdateService({
      platform: 'win32', currentVersion: '1.0.3', tmpRoot: tamperRoot,
      spawnFn: () => { tamperSpawned += 1; return { unref: () => {} }; },
      fetchFn: async (url) => url === RELEASES_LIST_API
        ? { ok: true, status: 200, json: async () => ([{ tag_name: 'v1.0.5', draft: false, prerelease: false, assets: [{ name: 'obsidian-prism-installer.exe', digest: `sha256:${'f'.repeat(64)}`, browser_download_url: 'https://objects.githubusercontent.com/tampered.exe' }] }]) }
        : { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => Buffer.from('corrupted') },
    });
    const badApply = await svcTamper.applyReleaseUpdate({ confirm: true, auto: true });
    assert.equal(badApply.error, 'sha256_mismatch');
    assert.equal(tamperSpawned, 0);
    assert.deepEqual(fs.readdirSync(tamperRoot), []);
    assert.equal((await svcTamper.applyReleaseUpdate({ confirm: true, auto: true })).skippedFailedTag, true);
    fs.rmSync(tamperRoot, { recursive: true, force: true });

    let exeDownloaded = false;
    const svcNoSha = new UpdateService({
      platform: 'win32', currentVersion: '1.0.3', tmpRoot,
      spawnFn: () => { throw new Error('must not spawn'); },
      fetchFn: async (url) => {
        if (url === RELEASES_LIST_API) return { ok: true, status: 200, json: async () => ([{ tag_name: 'v1.0.6', draft: false, prerelease: false, assets: [{ name: 'obsidian-prism-installer.exe', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.6/obsidian-prism-installer.exe' }] }]) };
        exeDownloaded = true;
        return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => Buffer.from('MZ') };
      },
    });
    assert.equal((await svcNoSha.applyReleaseUpdate({ confirm: true, auto: false })).error, 'sha256_unavailable');
    assert.equal(exeDownloaded, false);

    const selWrong = svcNoSha._selectReleaseAssets({ html_url: 'https://github.com/evil/other/releases/tag/v1.0.6', assets: [{ name: 'obsidian-prism-installer.exe', browser_download_url: 'https://github.com/evil/other/releases/download/v1.0.6/obsidian-prism-installer.exe' }, { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/evil/other/releases/download/v1.0.6/SHA256SUMS.txt' }] });
    assert.equal(selWrong.downloadUrl, null);
    assert.equal(selWrong.shaAsset, null);

    const svcSymTmp = new UpdateService({
      platform: 'win32', currentVersion: '1.0.3', tmpRoot,
      lstatSyncFn: (p) => (p === tmpRoot ? { isSymbolicLink: () => true, isDirectory: () => false } : fs.lstatSync(p)),
      fetchFn: async (url) => url === RELEASES_LIST_API
        ? { ok: true, status: 200, json: async () => ([{ tag_name: 'v1.0.7', draft: false, prerelease: false, assets: [{ name: 'obsidian-prism-installer.exe', digest: `sha256:${validHash}`, browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.7/obsidian-prism-installer.exe' }] }]) }
        : { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => validPayload },
    });
    assert.equal((await svcSymTmp.applyReleaseUpdate({ confirm: true, auto: false })).error, 'refused_symlink_tmproot');

    const cleanRoot = mkTempDir('prism-upd-clean-');
    try {
      const staleDir = path.join(cleanRoot, 'ag-prism-upd-stale');
      const freshDir = path.join(cleanRoot, 'ag-prism-upd-fresh');
      const otherDir = path.join(cleanRoot, 'unrelated-dir');
      for (const d of [staleDir, freshDir, otherDir]) fs.mkdirSync(d);
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      fs.utimesSync(staleDir, twoHoursAgo, twoHoursAgo);
      assert.equal(await new UpdateService({ tmpRoot: cleanRoot })._cleanupStaleTempDirs(), 1);
      assert.equal(fs.existsSync(staleDir), false);
      assert.equal(fs.existsSync(freshDir) && fs.existsSync(otherDir), true);
    } finally {
      fs.rmSync(cleanRoot, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('UpdateService TTL cache, single-flight lock, macOS manual mode, dual channels (stable/beta) & Linux .tar.gz updater', async () => {
  let now = 1_000_000;
  let fetchCount = 0;
  let releasePayload = { tag_name: 'v1.0.4', draft: false, prerelease: false, html_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/tag/v1.0.4', assets: [{ name: 'Obsidian-Prism-macOS-universal.dmg', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.4/Obsidian-Prism-macOS-universal.dmg' }] };
  const svcMac = new UpdateService({
    platform: 'darwin', currentVersion: '1.0.3', checkTtlMs: 6 * 3600 * 1000, manualCooldownMs: 10_000, nowFn: () => now,
    fetchFn: async () => { fetchCount += 1; await new Promise((r) => setTimeout(r, 15)); return { ok: true, status: 200, json: async () => releasePayload }; },
  });
  const [r1, r2] = await Promise.all([svcMac.checkForUpdates(), svcMac.checkForUpdates()]);
  assert.equal(fetchCount, 1);
  assert.equal(r1.hasUpdate && r2.hasUpdate, true);
  now += 60_000;
  assert.equal((await svcMac.checkForUpdates()).cached, true);
  assert.equal((await svcMac.checkForUpdates({ force: true })).hasUpdate, true);
  assert.equal(fetchCount, 2);
  const macApply = await svcMac.applyReleaseUpdate({ confirm: true, auto: false });
  assert.equal(macApply.manualRequired, true);
  assert.ok(macApply.downloadUrl.endsWith('.dmg'));

  releasePayload = { tag_name: 'v2.0.0-draft.1', draft: true, prerelease: true, assets: [] };
  assert.equal((await svcMac.checkForUpdates({ force: true })).hasUpdate, false);
  releasePayload = { tag_name: 'v2.0.0-rc.1', draft: false, prerelease: true, assets: [] };
  const rPre = await svcMac.checkForUpdates({ force: true });
  assert.equal(rPre.hasUpdate && rPre.isPrerelease, true);

  // Dual channels: stable/beta, promotion, gentle switch-back & release.yml --prerelease
  assert.equal(normalizeUpdateChannel('beta'), 'beta');
  assert.equal(normalizeUpdateChannel('stable'), 'stable');
  assert.equal(normalizeUpdateChannel('invalid'), 'stable');
  let releasesList = [
    { tag_name: 'v1.0.8-beta.1', draft: true, prerelease: true, assets: [] },
    { tag_name: 'v1.0.7-beta.1', draft: false, prerelease: true, assets: [{ name: 'obsidian-prism-installer.exe', digest: `sha256:${'1'.repeat(64)}`, browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.7-beta.1/obsidian-prism-installer.exe' }] },
    { tag_name: 'v1.0.6', draft: false, prerelease: false, assets: [] },
  ];
  const mockChFetch = async (url) => (url === RELEASES_LIST_API ? { ok: true, status: 200, json: async () => releasesList } : { ok: false, status: 404, json: async () => ({}) });
  const svc = new UpdateService({ platform: 'win32', currentVersion: '1.0.6', channel: 'stable', fetchFn: mockChFetch });
  assert.equal((await svc.checkForUpdates({ force: false })).latestTag, 'v1.0.7-beta.1');
  assert.equal(svc.setChannel('beta'), true);
  assert.equal(svc.getStatus().checkedAt, null);
  assert.equal((await svc.checkForUpdates({ force: false, manual: true })).latestVersion, '1.0.7-beta.1');
  releasesList = [{ tag_name: 'v1.0.7', draft: false, prerelease: false, assets: [] }, { tag_name: 'v1.0.7-beta.2', draft: false, prerelease: true, assets: [] }, ...releasesList];
  const promoted = await svc.checkForUpdates({ force: true });
  assert.equal(promoted.latestVersion, '1.0.7');
  assert.equal(promoted.isPrerelease, false);

  const svcOnBeta = new UpdateService({ platform: 'win32', currentVersion: '1.0.7-beta.1', channel: 'stable', fetchFn: mockChFetch });
  releasesList = [{ tag_name: 'v1.0.6', draft: false, prerelease: false, assets: [] }];
  assert.equal((await svcOnBeta.checkForUpdates({ force: true })).hasUpdate, false);
  releasesList = [{ tag_name: 'v1.0.7', draft: false, prerelease: false, assets: [] }];
  assert.equal((await svcOnBeta.checkForUpdates({ force: true })).latestVersion, '1.0.7');

  const wfYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.ok(wfYml.includes('[[ "${TAG_NAME#v}" == *-* && "${TAG_NAME#v}" != *-oyatsu* ]]') && wfYml.includes('--prerelease') && wfYml.includes('index(trimmed, "## [" ver "]") == 1'));

  // Linux .tar.gz selection, SHA256SUMS.txt fallback, extraction & spawn install-plugin.cjs --install
  const makeTarGz = (filePath, contentStr) => {
    const body = Buffer.from(contentStr, 'utf8');
    const hdr = Buffer.alloc(512, 0);
    hdr.write(filePath, 0, Math.min(filePath.length, 100), 'utf8');
    hdr.write('0000755\0', 100, 'utf8');
    hdr.write('0000000\0', 108, 'utf8');
    hdr.write('0000000\0', 116, 'utf8');
    hdr.write(body.length.toString(8).padStart(11, '0') + '\0', 124, 'utf8');
    hdr.write('00000000000\0', 136, 'utf8');
    hdr.write('        ', 148, 'utf8');
    hdr[156] = 48;
    hdr.write('ustar\0', 257, 'utf8');
    hdr.write('00', 263, 'utf8');
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += hdr[i];
    hdr.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'utf8');
    return zlib.gzipSync(Buffer.concat([hdr, body, Buffer.alloc((512 - (body.length % 512)) % 512, 0), Buffer.alloc(1024, 0)]));
  };
  const linuxTarGzBuf = makeTarGz('obsidian-prism-linux/native-plugin/tools/install-plugin.cjs', 'console.log("stub");\n');
  const linuxDigest = crypto.createHash('sha256').update(linuxTarGzBuf).digest('hex');
  const fallbackDigest = '1'.repeat(64);
  const shaUrl = 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.8-beta.1/SHA256SUMS.txt';
  const linuxExactUrl = 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.8-beta.1/obsidian-prism-linux-portable.tar.gz';
  const linuxFallbackUrl = 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.8-beta.1/obsidian-prism-linux-x64.tar.gz';
  const shaText = `${linuxDigest}  obsidian-prism-linux-portable.tar.gz\n${fallbackDigest}  obsidian-prism-linux-x64.tar.gz\n`;
  let activeLinuxRel = {
    tag_name: 'v1.0.8-beta.1', draft: false, prerelease: true,
    assets: [
      { name: 'obsidian-prism-linux-x64.tar.gz', browser_download_url: linuxFallbackUrl, digest: `sha256:${fallbackDigest}` },
      { name: 'obsidian-prism-linux-portable.tar.gz', browser_download_url: linuxExactUrl, digest: `sha256:${linuxDigest}` },
      { name: 'SHA256SUMS.txt', browser_download_url: shaUrl },
    ],
  };
  const linuxTmp = mkTempDir('prism-upd-linux-');
  const linuxSpawns = [];
  try {
    const svcLinux = new UpdateService({
      platform: 'linux', currentVersion: '1.0.7', channel: 'beta', tmpRoot: linuxTmp,
      spawnFn: (cmd, args, opts) => { linuxSpawns.push({ cmd, args, opts }); return { on() {}, unref() {} }; },
      fetchFn: async (url) => {
        if (url === RELEASES_LIST_API) return { ok: true, status: 200, json: async () => [activeLinuxRel] };
        if (url === shaUrl) return { ok: true, status: 200, headers: {}, arrayBuffer: async () => Buffer.from(shaText, 'utf8') };
        if (url === linuxExactUrl) return { ok: true, status: 200, headers: { 'content-length': String(linuxTarGzBuf.length) }, arrayBuffer: async () => linuxTarGzBuf };
        return { ok: false, status: 404, json: async () => ({}) };
      },
    });
    const st = await svcLinux.checkForUpdates({ force: true });
    assert.equal(st.mode, 'installer');
    assert.equal(st.assetName, 'obsidian-prism-linux-portable.tar.gz');
    const applyRes = await svcLinux.applyReleaseUpdate({ confirm: true, auto: false });
    assert.equal(applyRes.ok && applyRes.sha256Verified, true);
    assert.ok(linuxSpawns[0].args[0].endsWith(path.join('obsidian-prism-linux', 'native-plugin', 'tools', 'install-plugin.cjs')) && linuxSpawns[0].args[1] === '--install');

    const selNoDig = svcLinux._selectReleaseAssets({ ...activeLinuxRel, assets: activeLinuxRel.assets.map((a) => (a.name === 'obsidian-prism-linux-portable.tar.gz' ? { name: a.name, browser_download_url: a.browser_download_url } : a)) });
    assert.equal(await svcLinux._resolveExpectedSha256(selNoDig), linuxDigest);

    activeLinuxRel = { ...activeLinuxRel, assets: activeLinuxRel.assets.filter((a) => a.name !== 'obsidian-prism-linux-portable.tar.gz') };
    assert.equal((await svcLinux.checkForUpdates({ force: true })).assetName, 'obsidian-prism-linux-x64.tar.gz');
  } finally {
    fs.rmSync(linuxTmp, { recursive: true, force: true });
  }
});

test('PrismDaemon update RPCs, git hard-reload detection, updateChannel sync & settings-panel update UI', async () => {
  assert.ok(collectNativePluginEntries(null).some((e) => e.name === 'native-plugin/sidecars/daemon/update-service.mjs'));
  assert.equal(cdp.DEFAULT_CONFIG.autoUpdate, 'on');
  assert.deepEqual(settingsPanel.PRISM_SETTINGS_SCHEMA.autoUpdate.allowed, ['on', 'off']);
  assert.equal(new RegExp(['api', 'github', 'com'].join('\\.'), 'i').test(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG)), false);

  for (const lang of ['zh-CN', 'en', 'ja', 'de']) {
    const ui = i18nLocales.getUiStrings(lang);
    for (const k of ['setAutoUpdateTitle', 'setAutoUpdateDesc', 'updCheckBtn', 'updApplyBtn', 'updUpToDate', 'updAvailTpl', 'updUpdating', 'updHotDone', 'updManualHint', 'updHotNote']) {
      assert.ok(typeof ui[k] === 'string' && ui[k].trim().length > 0, `Missing ${k} for ${lang}`);
    }
  }

  const workDir = mkTempDir('prism-daemon-upd-');
  try {
    const pluginDir = path.join(workDir, 'plugin');
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'cdp.js'), path.join(pluginDir, 'cdp.js'));
    for (const f of cdp.SYNC_ROOT_FILES) {
      const src = path.join(ROOT, f);
      if (fs.existsSync(src)) { fs.mkdirSync(path.dirname(path.join(pluginDir, f)), { recursive: true }); fs.copyFileSync(src, path.join(pluginDir, f)); }
    }
    for (const sub of ['assets', 'src', 'vendor']) {
      if (fs.existsSync(path.join(ROOT, sub))) fs.cpSync(path.join(ROOT, sub), path.join(pluginDir, sub), { recursive: true });
    }

    let applyCalls = 0;
    const fakeSvc = {
      currentVersion: '1.0.3', applying: false, _checked: false,
      getStatus() { return { ok: true, currentVersion: '1.0.3', latestVersion: this._checked ? '1.0.4' : '1.0.3', latestTag: this._checked ? 'v1.0.4' : null, hasUpdate: this._checked, mode: 'installer', hotReloadCapable: true, manualRequired: false, releaseUrl: 'https://github.com/RMvdesi/obsidian-prism/releases', downloadUrl: null, checkedAt: this._checked ? 123456 : null, lastError: null }; },
      async checkForUpdates() { this._checked = true; return this.getStatus(); },
      async applyReleaseUpdate({ confirm, auto }) { applyCalls += 1; return { ok: true, applied: true, scheduled: true, hotReloadExpected: true, needsHardReloadHint: true, mode: 'installer', targetVersion: '1.0.4', confirm, auto }; },
    };

    const daemon = new PrismDaemon({ rootDir: pluginDir, silent: true, enableAutoUpdateTimer: false, _testUpdateService: fakeSvc });
    assert.equal((await daemon.executeRepoAction({ action: 'update-status' })).autoUpdate, 'on');
    daemon.updateConfigSetting('autoUpdate', 'off');
    assert.equal((await daemon.runUpdateCheck({ force: true, allowAutoApply: true })).hasUpdate, true);
    assert.equal(applyCalls, 0);
    daemon.updateConfigSetting('autoUpdate', 'on');
    await daemon.runUpdateCheck({ force: true, allowAutoApply: true });
    assert.equal(applyCalls, 1);
    assert.equal((await daemon.executeRepoAction({ action: 'apply-update' })).error, 'confirmation_required');
    assert.equal((await daemon.executeRepoAction({ action: 'apply-update', confirm: true })).applied, true);
    assert.equal(applyCalls, 2);

    // REPO_BINDING forwards force & manual
    const receivedRepoActions = [];
    const origExec = daemon.executeRepoAction.bind(daemon);
    daemon.executeRepoAction = async (inp) => { receivedRepoActions.push(inp); return { ok: true }; };
    await daemon.handleBindingCall({ session: { send: async () => {} }, mainFrameId: 'f1', contextFrames: new Map([[1, { isDefault: true, type: 'default', frameId: 'f1' }]]) }, { name: '__agPrismRepoCall', payload: JSON.stringify({ id: 7, action: 'check-update', force: true, manual: true }), executionContextId: 1 });
    assert.equal(receivedRepoActions[0].force && receivedRepoActions[0].manual, true);
    daemon.executeRepoAction = origExec;

    // Git repo apply-update sets needsHardReload when cdp.js changes
    const remoteGit = path.join(workDir, 'remote.git');
    const localGit = path.join(workDir, 'local-git');
    const pusherGit = path.join(workDir, 'pusher-git');
    execFileSync('git', ['init', '--bare', remoteGit], { stdio: 'ignore' });
    execFileSync('git', ['clone', remoteGit, localGit], { stdio: 'ignore' });
    execFileSync('git', ['-C', localGit, 'config', 'user.email', 'test@obsidian-prism.local'], { stdio: 'ignore' });
    execFileSync('git', ['-C', localGit, 'config', 'user.name', 'Test'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(localGit, 'cdp.js'), "module.exports={PLUGIN_VERSION:'1.0.3',DEFAULT_CONFIG:{autoUpdate:'off'},SYNC_ROOT_FILES:['cdp.js'],readConfig:()=>({autoUpdate:'off'}),validateConfigEntry:()=>true,buildInjectExpression:()=>'(()=>{})()'};\n", 'utf8');
    execFileSync('git', ['-C', localGit, 'add', 'cdp.js'], { stdio: 'ignore' });
    execFileSync('git', ['-C', localGit, 'commit', '-m', 'init'], { stdio: 'ignore' });
    const branch = execFileSync('git', ['-C', localGit, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
    execFileSync('git', ['-C', localGit, 'push', '-u', 'origin', branch], { stdio: 'ignore' });
    execFileSync('git', ['clone', remoteGit, pusherGit], { stdio: 'ignore' });
    execFileSync('git', ['-C', pusherGit, 'config', 'user.email', 'test@obsidian-prism.local'], { stdio: 'ignore' });
    execFileSync('git', ['-C', pusherGit, 'config', 'user.name', 'Test'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(pusherGit, 'cdp.js'), "module.exports={PLUGIN_VERSION:'1.0.4',DEFAULT_CONFIG:{autoUpdate:'off'},SYNC_ROOT_FILES:['cdp.js'],readConfig:()=>({autoUpdate:'off'}),validateConfigEntry:()=>true,buildInjectExpression:()=>'(()=>{/*v2*/})()'};\n", 'utf8');
    execFileSync('git', ['-C', pusherGit, 'add', 'cdp.js'], { stdio: 'ignore' });
    execFileSync('git', ['-C', pusherGit, 'commit', '-m', 'core change'], { stdio: 'ignore' });
    execFileSync('git', ['-C', pusherGit, 'push', 'origin', branch], { stdio: 'ignore' });

    const gitDaemon = new PrismDaemon({ rootDir: pluginDir, gitRepoDir: localGit, silent: true, enableAutoUpdateTimer: false, _testUpdateService: { currentVersion: '1.0.3', applying: false, getStatus: () => ({ ok: true, hasUpdate: false }), checkForUpdates: async () => ({ ok: true, hasUpdate: false }) } });
    const gitChk = await gitDaemon.executeRepoAction({ action: 'check-update' });
    assert.equal(gitChk.mode, 'git');
    assert.equal(gitChk.behind, 1);
    assert.equal((await gitDaemon.executeRepoAction({ action: 'apply-update' })).error, 'confirmation_required');
    assert.equal((await gitDaemon.executeRepoAction({ action: 'apply-update', confirm: true })).needsHardReload, true);

    // Settings-panel mock DOM flow for Windows hot-reload & macOS manual link
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStorage = globalThis.localStorage;
    try {
      const { doc } = createSettingsMiniDom();
      const sMap = new Map();
      const storage = { getItem: (k) => sMap.get(k) ?? null, setItem: (k, v) => sMap.set(k, String(v)), removeItem: (k) => sMap.delete(k) };
      let mode = 'win';
      const bridgeCalls = [];
      globalThis.document = doc;
      globalThis.localStorage = storage;
      globalThis.window = {
        document: doc, localStorage: storage,
        __agPrismRepoBridge: (p) => {
          bridgeCalls.push(p);
          if (p.action === 'update-status' || p.action === 'check-update') {
            return mode === 'mac'
              ? { ok: true, currentVersion: '1.0.3', latestVersion: '1.0.4', hasUpdate: true, manualRequired: true, mode: 'manual', downloadUrl: 'https://github.com/RMvdesi/obsidian-prism/releases/download/v1.0.4/Obsidian-Prism-macOS-universal.dmg', releaseUrl: 'https://github.com/RMvdesi/obsidian-prism/releases/tag/v1.0.4' }
              : { ok: true, currentVersion: '1.0.3', latestVersion: '1.0.4', hasUpdate: true, manualRequired: false, hotReloadCapable: true, mode: 'installer' };
          }
          if (p.action === 'apply-update') return { ok: true, applied: true, hotReloadExpected: true, needsHardReloadHint: true };
          return { ok: true };
        },
      };
      const state = settingsPanel.getDefaultSettingsPatch();
      settingsPanel.mountOrSyncSettingsSection({
        version: '1.0.3', getLang: () => state.language, uiText: (l) => i18nLocales.getUiStrings(l), isZh: () => true, i18nCore,
        formatSettingsSummary: () => 'summary', resolveSettingRowActiveValue: (k) => state[k],
        isSettingButtonMatch: (_k, valJson, cur) => JSON.parse(valJson) === cur,
        saveSetting: (k, v) => { state[k] = v; }, saveSettingsBatch: (p) => Object.assign(state, p),
        getThoughtTranslateMode: () => state.thoughtTranslate, handledGroupClicks: new WeakSet(), runSettingsGroupGlide: () => {}, runGuardedMut: (fn) => fn(),
      });
      await new Promise((r) => setTimeout(r, 15));
      const sec = doc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      assert.equal(sec.querySelectorAll('button[data-ag-cs-key="autoUpdate"]').find((b) => b.getAttribute('data-ag-cs-val') === '"on"').getAttribute('aria-pressed'), 'true');
      assert.equal(sec.querySelector('[data-ag-cs-update-badge="1"]').hidden, false);
      const applyBtn = sec.querySelector('[data-ag-cs-update-apply="1"]');
      assert.equal(applyBtn.hidden, false);
      assert.ok(sec.querySelector('[data-ag-cs-update-note="1"]').textContent.includes('Ctrl+R'));
      applyBtn.click();
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(bridgeCalls.some((c) => c.action === 'apply-update' && c.confirm === true));

      mode = 'mac';
      sec.querySelector('[data-ag-cs-update-check="1"]').click();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(sec.querySelector('[data-ag-cs-update-link="1"]').getAttribute('rel'), 'noopener noreferrer');
      assert.equal(applyBtn.hidden, true);
    } finally {
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
      if (prevStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevStorage;
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('isCoreDaemonReloadPath & hot-upgrade daemon auto-restart: frontend-only skips; core/channel/ESM drift restarts safely', async () => {
  for (const p of ['src/daemon/index.mjs', 'src/daemon/update-storage-subsystem.mjs', 'src/channels/registry.cjs', 'sidecars/daemon/main.mjs', 'vendor/pulse-dashboard/sidecars/telemetry-server.mjs', 'vendor/omni-viewer/omni-server.mjs', 'vendor/thought-translator/proxy.mjs', 'cdp.js', 'package.json', 'installer/win-installer.cjs', '.\\src\\daemon\\daemon-loop.mjs']) {
    assert.equal(isCoreDaemonReloadPath(p), true);
  }
  for (const p of ['style.css', 'ui-runtime.js', 'home-studio-panel.js', 'vendor/periodic-picker/ui.js', 'docs/README.md', '']) {
    assert.equal(isCoreDaemonReloadPath(p), false);
  }

  const workDir = mkTempDir('prism-hot-restart-');
  const bareDir = path.join(workDir, 'remote.git');
  const seedDir = path.join(workDir, 'seed');
  const repoDir = path.join(workDir, 'repo');
  const pluginDir = path.join(workDir, 'plugin');
  const runGit = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_AUTHOR_NAME: 'Prism Test', GIT_AUTHOR_EMAIL: 't@p.local', GIT_COMMITTER_NAME: 'Prism Test', GIT_COMMITTER_EMAIL: 't@p.local' } });
  const writeCdpStub = (dir, version, channelIds) => {
    fs.writeFileSync(path.join(dir, 'cdp.js'), `module.exports = { PLUGIN_VERSION: ${JSON.stringify(version)}, CHANNEL_REGISTRY: ${JSON.stringify(channelIds.map((id) => ({ id })))}, SYNC_ROOT_FILES: ['cdp.js', 'style.css', 'package.json'], SYNC_SUBDIRS: ['src', 'sidecars', 'vendor'], DEFAULT_CONFIG: { autoUpdate: 'off', updateChannel: 'stable' }, readConfig: () => ({ autoUpdate: 'off', updateChannel: 'stable', omniModule: 'off' }), validateConfigEntry: () => true, buildInjectExpression: () => '(()=>{})()', buildConfigRefreshExpression: () => '(()=>({refreshed:true}))()' };\n`, 'utf8');
  };

  try {
    for (const d of [bareDir, seedDir, pluginDir]) fs.mkdirSync(d, { recursive: true });
    runGit(bareDir, ['init', '--bare', '-b', 'main']);
    runGit(seedDir, ['init', '-b', 'main']);
    for (const sub of ['sidecars/daemon', 'src/daemon', 'vendor/pulse-dashboard/sidecars']) fs.mkdirSync(path.join(seedDir, ...sub.split('/')), { recursive: true });
    fs.writeFileSync(path.join(seedDir, 'package.json'), '{"name":"prism-stub","version":"1.0.7"}\n', 'utf8');
    fs.writeFileSync(path.join(seedDir, 'style.css'), '/* v1 */\n', 'utf8');
    fs.writeFileSync(path.join(seedDir, 'sidecars/daemon/main.mjs'), '// v1\n', 'utf8');
    fs.writeFileSync(path.join(seedDir, 'src/daemon/loop.mjs'), 'export const rev = 1;\n', 'utf8');
    fs.writeFileSync(path.join(seedDir, 'vendor/pulse-dashboard/sidecars/telemetry-server.mjs'), 'export const t = 1;\n', 'utf8');
    writeCdpStub(seedDir, '1.0.7', ['main', 'homeStudio']);
    runGit(seedDir, ['add', '.']);
    runGit(seedDir, ['commit', '-m', 'init']);
    runGit(seedDir, ['remote', 'add', 'origin', bareDir]);
    runGit(seedDir, ['push', '-u', 'origin', 'main']);

    runGit(workDir, ['clone', bareDir, repoDir]);
    for (const rel of ['package.json', 'cdp.js', 'style.css', 'sidecars/daemon/main.mjs', 'src/daemon/loop.mjs', 'vendor/pulse-dashboard/sidecars/telemetry-server.mjs']) {
      const dst = path.join(pluginDir, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(repoDir, ...rel.split('/')), dst);
    }

    // 1) Pure CSS pull does NOT restart daemon
    fs.writeFileSync(path.join(seedDir, 'style.css'), '/* v1 tweak */\n', 'utf8');
    runGit(seedDir, ['add', 'style.css']);
    runGit(seedDir, ['commit', '-m', 'css']);
    runGit(seedDir, ['push', 'origin', 'main']);
    const events1 = [];
    const daemonCss = new PrismDaemon({
      rootDir: pluginDir, gitRepoDir: repoDir, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false,
      _testRestartHooks: { allowInTest: true, delayMs: 5, argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs')], execArgv: [], stop: async () => events1.push('stop'), spawn: () => { events1.push('spawn'); return { on() {}, unref() {} }; }, exit: (c) => events1.push(c) },
    });
    const cssRes = await daemonCss.executeRepoAction({ action: 'pull' });
    assert.equal(cssRes.ok && cssRes.updated, true);
    assert.equal(cssRes.shouldRestartDaemon || cssRes.daemonRestartScheduled, false);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(events1.length, 0);

    // 2) Core sidecar + version upgrade triggers stop(skipAutoArchive) -> spawn(ELECTRON_RUN_AS_NODE=1) -> unref -> exit(0)
    fs.writeFileSync(path.join(seedDir, 'vendor/pulse-dashboard/sidecars/telemetry-server.mjs'), 'export const t = 2;\n', 'utf8');
    fs.writeFileSync(path.join(seedDir, 'package.json'), '{"name":"prism-stub","version":"1.0.8"}\n', 'utf8');
    writeCdpStub(seedDir, '1.0.8', ['main', 'homeStudio', 'telemetry']);
    runGit(seedDir, ['add', '.']);
    runGit(seedDir, ['commit', '-m', 'core 1.0.8']);
    runGit(seedDir, ['push', 'origin', 'main']);

    const order = [];
    let spawnCall = null;
    let stopArgs = null;
    await new Promise((resolve) => {
      const daemonCore = new PrismDaemon({
        rootDir: pluginDir, gitRepoDir: repoDir, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false,
        _testRestartHooks: {
          allowInTest: true, delayMs: 10, execPath: 'C:\\Program Files\\Antigravity\\Antigravity.exe',
          argv: ['Antigravity.exe', path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs'), '--root', pluginDir], execArgv: [],
          spawn: (cmd, args, opts) => { order.push('spawn'); spawnCall = { cmd, args, opts }; return { on() {}, unref() { order.push('unref'); } }; },
          exit: (code) => { order.push(`exit:${code}`); resolve(); },
        },
      });
      daemonCore.stop = async (cleanDom, opts) => { order.push('stop'); stopArgs = { cleanDom, opts }; };
      daemonCore.executeRepoAction({ action: 'pull' }).then((pullRes) => {
        assert.equal(pullRes.needsHardReload && pullRes.shouldRestartDaemon && pullRes.daemonRestartScheduled, true);
        assert.equal(daemonCore.scheduleDaemonRestart({ reason: 'dup' }).alreadyScheduled, true);
      });
    });
    assert.deepEqual(order, ['stop', 'spawn', 'unref', 'exit:0']);
    assert.deepEqual(stopArgs, { cleanDom: false, opts: { skipAutoArchive: true } });
    assert.equal(spawnCall.opts.env?.ELECTRON_RUN_AS_NODE, '1');

    // 3) Channel-set drift & external disk ESM drift & spawn error exit(1) & --once / unsafe entrypoint guards
    const chEvents = [];
    await new Promise((resolve) => {
      const dCh = new PrismDaemon({
        rootDir: pluginDir, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false,
        _testRestartHooks: { allowInTest: true, delayMs: 5, argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs')], execArgv: [], stop: async () => chEvents.push('stop'), spawn: () => { chEvents.push('spawn'); return { on() {}, unref() {} }; }, exit: (c) => { chEvents.push(`exit:${c}`); resolve(); } },
      });
      writeCdpStub(pluginDir, '1.0.8', ['main', 'homeStudio', 'telemetry', 'extraChannel']);
      dCh.rebuildBundle({ forceReloadCdp: true });
    });
    assert.deepEqual(chEvents, ['stop', 'spawn', 'exit:0']);

    const sigBefore = computeCoreEsmSignature(pluginDir);
    assert.equal(sigBefore.length, 24);
    const driftEvents = [];
    await new Promise((resolve) => {
      const dDrift = new PrismDaemon({
        rootDir: pluginDir, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false,
        _testRestartHooks: { allowInTest: true, delayMs: 5, driftConfirmMs: 20, argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs')], execArgv: [], stop: async () => driftEvents.push('stop'), spawn: () => { driftEvents.push('spawn'); return { on() {}, unref() {} }; }, exit: (c) => { driftEvents.push(`exit:${c}`); resolve(); } },
      });
      fs.writeFileSync(path.join(pluginDir, 'src/daemon/loop.mjs'), 'export const rev = 999;\n', 'utf8');
      assert.notEqual(computeCoreEsmSignature(pluginDir), sigBefore);
      assert.equal(dDrift.checkCoreRuntimeDrift({ force: true }).reason, 'core-esm-drift');
    });
    assert.deepEqual(driftEvents, ['stop', 'spawn', 'exit:0']);

    let errExitCode = null;
    await new Promise((resolve) => {
      const dErr = new PrismDaemon({
        rootDir: pluginDir, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false,
        _testRestartHooks: { allowInTest: true, delayMs: 5, argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs')], execArgv: [], stop: async () => {}, spawn: () => { throw new Error('EACCES'); }, exit: (c) => { errExitCode = c; resolve(); } },
      });
      dErr.scheduleDaemonRestart({ reason: 'spawn-fail' });
    });
    assert.equal(errExitCode, 1);

    assert.equal(new PrismDaemon({ rootDir: pluginDir, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, _testRestartHooks: { allowInTest: true, argv: [process.execPath, path.join(pluginDir, 'sidecars', 'daemon', 'main.mjs'), '--once'] } }).scheduleDaemonRestart({ reason: 'once' }).skipped, 'once_mode');
    const outsideEntry = path.join(workDir, 'evil-entry.mjs');
    fs.writeFileSync(outsideEntry, '// outside\n', 'utf8');
    assert.equal(new PrismDaemon({ rootDir: pluginDir, silent: true, enableAutoUpdateTimer: false, enableStorageGuardTimer: false, _testRestartHooks: { allowInTest: true, argv: [process.execPath, outsideEntry] } }).scheduleDaemonRestart({ reason: 'outside' }).skipped, 'unsafe_entrypoint');

    const subSrc = fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'update-storage-subsystem.mjs'), 'utf8');
    const coordSrc = fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'repo-update-coordinator.mjs'), 'utf8');
    assert.equal(/SIGKILL/i.test(subSrc + '\n' + coordSrc), false);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. Online Repo-Sync Upgrade & SYNC_SUBDIRS Single Source of Truth
// ============================================================================

function runLegacyPreModularRepoSync(repoDir, pluginDir, fallbackFilesList) {
  const repoRoot = path.resolve(repoDir);
  const pluginRoot = path.resolve(pluginDir);
  if (repoRoot.toLowerCase() === pluginRoot.toLowerCase()) return 0;
  const isSafeRel = (rel) => typeof rel === 'string' && rel.trim() && !rel.includes('\0') && !path.isAbsolute(rel.trim()) && !rel.trim().split(/[\\/]+/).filter(Boolean).some((p) => p === '.' || p === '..');
  const isWithin = (rootP, candP, eq = false) => { const r = path.relative(rootP, candP); return r === '' ? eq : !r.startsWith('..') && !path.isAbsolute(r); };
  const hasSym = (rootD, tgt) => {
    const rel = path.relative(rootD, tgt);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return true;
    let cur = rootD;
    for (const part of rel.split(path.sep).filter(Boolean)) {
      cur = path.join(cur, part);
      try { if (fs.lstatSync(cur).isSymbolicLink()) return true; } catch (e) { if (e && e.code === 'ENOENT') break; return true; }
    }
    return false;
  };
  fs.mkdirSync(pluginRoot, { recursive: true });
  const realRepo = fs.realpathSync(repoRoot);
  const realPlugin = fs.realpathSync(pluginRoot);
  const repoCdpPath = path.join(repoRoot, 'cdp.js');
  delete require.cache[require.resolve(repoCdpPath)];
  const freshRepoCdp = require(repoCdpPath);
  const files = (Array.isArray(freshRepoCdp?.SYNC_ROOT_FILES) && freshRepoCdp.SYNC_ROOT_FILES.length > 0) ? freshRepoCdp.SYNC_ROOT_FILES : (fallbackFilesList || ['cdp.js']);
  const safeCopy = (rel) => {
    if (!isSafeRel(rel)) return false;
    const src = path.resolve(repoRoot, rel);
    const dst = path.resolve(pluginRoot, rel);
    if (!isWithin(repoRoot, src) || !isWithin(pluginRoot, dst) || hasSym(repoRoot, src) || hasSym(pluginRoot, dst)) return false;
    let st;
    try { st = fs.lstatSync(src); } catch { return false; }
    if (st.isSymbolicLink() || !st.isFile() || !isWithin(realRepo, fs.realpathSync(src))) return false;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (hasSym(pluginRoot, dst) || !isWithin(realPlugin, fs.realpathSync(path.dirname(dst)), true)) return false;
    fs.copyFileSync(src, dst);
    return true;
  };
  let synced = 0;
  for (const rel of files) if (safeCopy(rel)) synced += 1;
  const syncSubDir = (sub) => {
    const sDir = path.resolve(repoRoot, sub);
    const dDir = path.resolve(pluginRoot, sub);
    if (!fs.existsSync(sDir) || fs.lstatSync(sDir).isSymbolicLink()) return;
    fs.mkdirSync(dDir, { recursive: true });
    for (const ent of fs.readdirSync(sDir, { withFileTypes: true })) {
      if (ent.name === '__pycache__' || ent.name === '.DS_Store' || ent.isSymbolicLink()) continue;
      const childRel = path.join(sub, ent.name);
      const st = fs.lstatSync(path.join(sDir, ent.name));
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) syncSubDir(childRel);
      else if (st.isFile() && safeCopy(childRel)) synced += 1;
    }
  };
  for (const s of ['assets', 'vendor', 'sidecars']) syncSubDir(s);
  return synced;
}

test('SYNC_ROOT_FILES dynamically derives src/ runtime files, legacy pre-modular sync boots with 0 MODULE_NOT_FOUND, and repo-sync.cjs honors SYNC_SUBDIRS safely', () => {
  const actualSrcFiles = collectManagedSubdirFiles(ROOT, 'src');
  assert.ok(actualSrcFiles.length >= 70);
  const rootSet = new Set(cdp.SYNC_ROOT_FILES);
  assert.equal(rootSet.size, cdp.SYNC_ROOT_FILES.length);
  for (const rel of cdp.SYNC_ROOT_FILES) {
    assert.equal(rel.includes('\\'), false);
    assert.equal(isSafeManagedRelPath(rel), true);
    assert.equal(shouldExcludeSyncRelPath(rel), false);
    assert.equal(isProtectedUserPath(rel, PROTECTED_USER_PATHS), false);
  }
  for (const rel of actualSrcFiles) assert.ok(rootSet.has(rel), `SYNC_ROOT_FILES missing ${rel}`);
  assert.deepEqual([...cdp.SYNC_SUBDIRS], [...DEFAULT_SYNC_SUBDIRS]);
  assert.deepEqual([...cdp.SYNC_SUBDIRS], ['assets', 'src', 'vendor', 'sidecars']);

  assert.deepEqual(normalizeSyncSubdirs(null), [...DEFAULT_SYNC_SUBDIRS]);
  assert.deepEqual(
    normalizeSyncSubdirs(['assets', 'src', 'SRC', 'runtime-plugins/', '../outside', '/etc/passwd', 'C:\\Windows', '.git', 'assets/screenshots', 'wallpapers', 'backups', 'config.json'], { isProtectedPath: (p) => isProtectedUserPath(p, PROTECTED_USER_PATHS) }),
    ['assets', 'src', 'runtime-plugins']
  );

  const tmpDir = mkTempDir('prism-repo-sync-');
  try {
    // 1) Dynamic discovery excludes junk/hidden/tests/symlinks
    const dynRoot = path.join(tmpDir, 'dyn');
    fs.mkdirSync(path.join(dynRoot, 'src', 'feature', '.hidden-dir'), { recursive: true });
    fs.mkdirSync(path.join(dynRoot, 'src', '__pycache__'), { recursive: true });
    for (const [f, c] of [['new-helper.cjs', '1'], ['worker.mjs', '1'], ['rules.json', '{}'], ['browser.js', '0'], ['scratch.tmp', 'x'], ['debug.log', 'x'], ['.DS_Store', 'x'], ['.env', 'x'], ['NOTES.md', 'x'], ['unit.test.mjs', 'x']]) {
      fs.writeFileSync(path.join(dynRoot, 'src', 'feature', f), c, 'utf8');
    }
    const outsideTarget = path.join(tmpDir, 'outside-secret');
    fs.mkdirSync(outsideTarget, { recursive: true });
    fs.writeFileSync(path.join(outsideTarget, 'stolen.cjs'), '1', 'utf8');
    try { fs.symlinkSync(outsideTarget, path.join(dynRoot, 'src', 'linked-escape'), process.platform === 'win32' ? 'junction' : 'dir'); } catch {}
    assert.deepEqual(collectManagedSubdirFiles(dynRoot, 'src'), ['src/feature/browser.js', 'src/feature/new-helper.cjs', 'src/feature/rules.json', 'src/feature/worker.mjs']);
    const builtRoot = partPreprocess.buildSyncRootFiles(dynRoot);
    assert.ok(builtRoot.includes('src/feature/new-helper.cjs') && !builtRoot.includes('src/feature/unit.test.mjs') && !builtRoot.includes('src/feature/.env'));

    // 2) Legacy pre-modular online sync cleanly lands complete src/ & boots cdp.js + daemon in fresh Node
    const legacyDir = path.join(tmpDir, 'legacy-beta3');
    fs.mkdirSync(path.join(legacyDir, 'wallpapers'), { recursive: true });
    fs.writeFileSync(path.join(legacyDir, 'cdp.js'), '// stale\n', 'utf8');
    fs.writeFileSync(path.join(legacyDir, 'config.json'), '{"palette":"warm"}\n', 'utf8');
    fs.writeFileSync(path.join(legacyDir, 'custom.css'), '/* keep */\n', 'utf8');
    fs.writeFileSync(path.join(legacyDir, 'wallpapers', 'user.png'), 'WP-DATA');
    const cfgSha = computeFileSha256(path.join(legacyDir, 'config.json'));
    const cssSha = computeFileSha256(path.join(legacyDir, 'custom.css'));
    const wpSha = computeFileSha256(path.join(legacyDir, 'wallpapers', 'user.png'));

    assert.ok(runLegacyPreModularRepoSync(ROOT, legacyDir, ['cdp.js', 'style.css', 'ui-runtime.js']) >= 100);
    for (const rel of actualSrcFiles) {
      assert.equal(computeFileSha256(path.join(legacyDir, ...rel.split('/'))), computeFileSha256(path.join(ROOT, ...rel.split('/'))));
    }
    assert.equal(computeFileSha256(path.join(legacyDir, 'config.json')), cfgSha);
    assert.equal(computeFileSha256(path.join(legacyDir, 'custom.css')), cssSha);
    assert.equal(computeFileSha256(path.join(legacyDir, 'wallpapers', 'user.png')), wpSha);

    const probeRaw = execFileSync(process.execPath, ['-e', `const path=require('node:path');const {pathToFileURL}=require('node:url');const dir=process.env.PRISM_UPGRADED_DIR;const cdpMod=require(path.join(dir,'cdp.js'));const expr=cdpMod.buildInjectExpression({...cdpMod.DEFAULT_CONFIG,language:'zh-CN'});(async()=>{const d=await import(pathToFileURL(path.join(dir,'sidecars','daemon','main.mjs')).href);process.stdout.write(JSON.stringify({version:cdpMod.PLUGIN_VERSION,hasSrc:cdpMod.SYNC_SUBDIRS.includes('src'),bytes:Buffer.byteLength(expr,'utf8'),daemon:typeof d.PrismDaemon==='function',sync:typeof d.copyUpdatedRuntimeFromRepo==='function'}));})();`], { cwd: legacyDir, env: { ...process.env, PRISM_UPGRADED_DIR: legacyDir }, encoding: 'utf8', windowsHide: true });
    const probe = JSON.parse(probeRaw);
    assert.equal(probe.version, cdp.PLUGIN_VERSION);
    assert.equal(probe.hasSrc && probe.daemon && probe.sync && probe.bytes > 10000, true);

    // 3) copyUpdatedRuntimeFromRepo honors fresh SYNC_SUBDIRS, blocks hostile entries, and falls back to manifest & DEFAULT_SYNC_SUBDIRS
    const repoA = path.join(tmpDir, 'repo-dyn');
    const pluginA = path.join(tmpDir, 'plugin-dyn');
    for (const d of [path.join(repoA, 'extensions', 'nested'), path.join(repoA, 'src', 'core'), path.join(repoA, 'wallpapers'), path.join(repoA, 'assets', 'screenshots'), path.join(repoA, '.git'), path.join(pluginA, 'wallpapers'), path.join(pluginA, 'backups')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(repoA, 'cdp.js'), "module.exports = { SYNC_ROOT_FILES: ['cdp.js'], SYNC_SUBDIRS: ['src', 'extensions', '../outside', '/etc', '.git', 'assets/screenshots', 'wallpapers', 'backups', 'config.json'] };\n", 'utf8');
    fs.writeFileSync(path.join(repoA, 'src', 'core', 'boot.cjs'), 'module.exports = 1;\n', 'utf8');
    fs.writeFileSync(path.join(repoA, 'extensions', 'nested', 'ext.mjs'), 'export const ext = 42;\n', 'utf8');
    fs.writeFileSync(path.join(repoA, 'wallpapers', 'evil.png'), 'BAD', 'utf8');
    fs.writeFileSync(path.join(repoA, 'assets', 'screenshots', 'demo.webp'), 'HUGE', 'utf8');
    fs.writeFileSync(path.join(pluginA, 'config.json'), '{"keep":true}\n', 'utf8');
    fs.writeFileSync(path.join(pluginA, 'wallpapers', 'user.png'), 'USER', 'utf8');
    assert.equal(copyUpdatedRuntimeFromRepo(repoA, pluginA, ['cdp.js']), 3);
    assert.equal(fs.readFileSync(path.join(pluginA, 'extensions', 'nested', 'ext.mjs'), 'utf8'), 'export const ext = 42;\n');
    assert.equal(fs.existsSync(path.join(pluginA, 'wallpapers', 'evil.png')), false);
    assert.equal(fs.existsSync(path.join(pluginA, 'assets', 'screenshots', 'demo.webp')), false);
    assert.equal(fs.readFileSync(path.join(pluginA, 'wallpapers', 'user.png'), 'utf8'), 'USER');

    const repoB = path.join(tmpDir, 'repo-man');
    const pluginB = path.join(tmpDir, 'plugin-man');
    fs.mkdirSync(path.join(repoB, 'modules'), { recursive: true });
    fs.writeFileSync(path.join(repoB, 'cdp.js'), "module.exports = { SYNC_ROOT_FILES: ['cdp.js'] };\n", 'utf8');
    fs.writeFileSync(path.join(repoB, 'modules', 'feature.cjs'), 'module.exports = "manifest";\n', 'utf8');
    fs.writeFileSync(path.join(repoB, INSTALL_MANIFEST_FILENAME), JSON.stringify({ ...buildInstallManifest({ version: '1.0.9', entries: [{ path: 'cdp.js', scope: 'plugin', data: Buffer.from("module.exports = { SYNC_ROOT_FILES: ['cdp.js'] };\n") }] }), syncSubdirs: ['modules', '../escape'] }), 'utf8');
    assert.equal(copyUpdatedRuntimeFromRepo(repoB, pluginB, ['cdp.js']), 2);
    assert.equal(fs.readFileSync(path.join(pluginB, 'modules', 'feature.cjs'), 'utf8'), 'module.exports = "manifest";\n');

    const repoC = path.join(tmpDir, 'repo-def');
    const pluginC = path.join(tmpDir, 'plugin-def');
    fs.mkdirSync(path.join(repoC, 'src', 'utils'), { recursive: true });
    fs.mkdirSync(path.join(repoC, 'sidecars', 'daemon'), { recursive: true });
    fs.writeFileSync(path.join(repoC, 'cdp.js'), "module.exports = { SYNC_ROOT_FILES: ['cdp.js'] };\n", 'utf8');
    fs.writeFileSync(path.join(repoC, 'src', 'utils', 'u.cjs'), 'module.exports = 7;\n', 'utf8');
    fs.writeFileSync(path.join(repoC, 'sidecars', 'daemon', 'm.mjs'), 'export const m = 7;\n', 'utf8');
    assert.equal(copyUpdatedRuntimeFromRepo(repoC, pluginC, ['cdp.js']), 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. CDP Relaunch Helper, Pure-Node .lnk Binary Editor & Process Probe
// ============================================================================

test('Pure-Node MS-SHLLINK .lnk round-trip (Unicode/ANSI/CJK/ExtraData), oversized/symlink rejection & relaunch module hygiene', () => {
  for (const rel of ['cdp.js', 'src/platform/process-probe.cjs']) {
    const src = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
    for (const pat of [/powershell\.exe/i, /\bCreateShortcut\b/i, /\bTerminateProcess\b/i, /\bSIGKILL\b/i]) {
      assert.equal(pat.test(src), false, `${rel} must not match ${pat}`);
    }
  }
  const winLnkSrc = fs.readFileSync(path.join(ROOT, 'src', 'platform', 'win-lnk.cjs'), 'utf8');
  for (const pat of [/powershell/i, /\bpwsh\b/i, /\bwmic\b/i]) {
    assert.equal(pat.test(winLnkSrc), false, `src/platform/win-lnk.cjs must not match ${pat}`);
  }

  const idList = Buffer.from([0x0a, 0x00, 0x1f, 0x50, 0x01, 0x02, 0x03, 0x04, 0x00, 0x00]);
  const extraData = Buffer.concat([Buffer.from([0x18, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0xa0]), Buffer.from('EXTRA_TAIL_BYTES'), Buffer.alloc(4)]);
  const origUnicodeBuf = buildSyntheticLnk({
    isUnicode: true, idListPayload: idList,
    localBasePath: 'C:\\Users\\测试用户\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    name: 'Antigravity 快捷方式', relativePath: '..\\Programs\\antigravity\\Antigravity.exe',
    workingDir: 'C:\\Users\\测试用户\\AppData\\Local\\Programs\\antigravity',
    arguments: '--user-data-dir="C:\\工作空间\\Antigravity 配置"',
    iconLocation: 'C:\\Users\\测试用户\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe',
    extraData,
  });

  const p1 = cdp.parseWindowsLnkBuffer(origUnicodeBuf);
  assert.equal(p1.targetPath, 'C:\\Users\\测试用户\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe');
  assert.equal(p1.arguments, '--user-data-dir="C:\\工作空间\\Antigravity 配置"');
  const updatedBuf = cdp.updateWindowsLnkArguments(origUnicodeBuf, cdp.appendCdpFlagToArguments(p1.arguments).args);
  const p2 = cdp.parseWindowsLnkBuffer(updatedBuf);
  assert.equal(p2.arguments, '--user-data-dir="C:\\工作空间\\Antigravity 配置" --remote-debugging-port=0');
  assert.equal(updatedBuf.subarray(p2.offsets.extraDataStart).equals(extraData), true);
  assert.equal(cdp.updateWindowsLnkArguments(updatedBuf, cdp.stripCdpFlagFromArguments(p2.arguments).args).equals(origUnicodeBuf), true);

  const noArgsBuf = buildSyntheticLnk({ isUnicode: true, localBasePath: 'C:\\Programs\\antigravity\\Antigravity.exe', workingDir: 'C:\\Programs\\antigravity', iconLocation: 'C:\\Programs\\antigravity\\Antigravity.exe', extraData });
  assert.equal(cdp.updateWindowsLnkArguments(cdp.updateWindowsLnkArguments(noArgsBuf, '--remote-debugging-port=0'), '').equals(noArgsBuf), true);

  const ansiBuf = buildSyntheticLnk({ isUnicode: false, linkInfoUnicode: false, localBasePath: 'C:\\Apps\\antigravity\\Antigravity.exe', name: 'Antigravity', workingDir: 'C:\\Apps\\antigravity', iconLocation: 'C:\\Apps\\antigravity\\Antigravity.exe', extraData });
  assert.equal(cdp.parseWindowsLnkBuffer(cdp.updateWindowsLnkArguments(ansiBuf, '--remote-debugging-port=0')).isUnicode, false);
  const ansiCnUpd = cdp.updateWindowsLnkArguments(ansiBuf, '--label="中文标签" --remote-debugging-port=0');
  const pAnsiCn = cdp.parseWindowsLnkBuffer(ansiCnUpd);
  assert.equal(pAnsiCn.isUnicode, true);
  assert.equal(pAnsiCn.arguments, '--label="中文标签" --remote-debugging-port=0');
  assert.equal(ansiCnUpd.subarray(pAnsiCn.offsets.extraDataStart).equals(extraData), true);

  assert.throws(() => cdp.parseWindowsLnkBuffer(Buffer.alloc(32)), /shorter than 76-byte/);
  assert.throws(() => cdp.parseWindowsLnkBuffer(Buffer.alloc(80)), /Invalid .lnk HeaderSize/);
  assert.throws(() => cdp.parseWindowsLnkBuffer(Buffer.alloc(cdp.LNK_MAX_FILE_BYTES + 1)), /exceeds/);

  const tmpDir = mkTempDir('prism-lnk-sec-');
  try {
    const oversizedPath = path.join(tmpDir, 'huge.lnk');
    fs.writeFileSync(oversizedPath, Buffer.alloc(cdp.LNK_MAX_FILE_BYTES + 16));
    assert.throws(() => cdp.readWindowsLnkFileSync(oversizedPath), /oversized/);
    const realLnk = path.join(tmpDir, 'Antigravity.lnk');
    fs.writeFileSync(realLnk, noArgsBuf);
    const linkPath = path.join(tmpDir, 'Symlink.lnk');
    let symlinkCreated = false;
    try { fs.symlinkSync(realLnk, linkPath, 'file'); symlinkCreated = true; } catch {}
    if (symlinkCreated) {
      assert.throws(() => cdp.readWindowsLnkFileSync(linkPath), /symbolic link/i);
      assert.throws(() => cdp.writeWindowsLnkArgumentsSync(linkPath, '--remote-debugging-port=0'), /symbolic link/i);
      assert.equal(cdp.collectWindowsLnkFilesSync([tmpDir], []).some((p) => p.toLowerCase() === linkPath.toLowerCase()), false);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

test('Real Windows Antigravity .lnk read-only copy round-trip verification', { skip: process.platform !== 'win32' ? 'Windows-only real .lnk verification' : false }, () => {
  const realCandidates = [
    path.join(os.homedir(), 'Desktop', 'Antigravity.lnk'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity.lnk'),
  ].filter((p) => p && fs.existsSync(p));
  if (realCandidates.length === 0) return;

  const tmpDir = mkTempDir('prism-real-lnk-copy-');
  try {
    for (let i = 0; i < realCandidates.length; i++) {
      const copyPath = path.join(tmpDir, `Antigravity-${i}.lnk`);
      const origBytes = fs.readFileSync(realCandidates[i]);
      fs.writeFileSync(copyPath, origBytes);
      const info = cdp.readWindowsLnkFileSync(copyPath);
      assert.equal(cdp.isAntigravityShortcutTarget(info.targetPath), true);
      const origExtra = origBytes.subarray(info.parsed.offsets.extraDataStart);
      const stripped = cdp.stripCdpFlagFromArguments(info.arguments).args;
      cdp.writeWindowsLnkArgumentsSync(copyPath, stripped);
      const afterStrip = cdp.readWindowsLnkFileSync(copyPath);
      assert.equal(cdp.hasRemoteDebuggingPortSwitch(afterStrip.arguments), false);
      assert.equal(fs.readFileSync(copyPath).subarray(afterStrip.parsed.offsets.extraDataStart).equals(origExtra), true);
      const reAdded = cdp.appendCdpFlagToArguments(afterStrip.arguments).args;
      cdp.writeWindowsLnkArgumentsSync(copyPath, reAdded);
      const afterReAdd = cdp.readWindowsLnkFileSync(copyPath);
      assert.equal(cdp.hasRemoteDebuggingPortSwitch(afterReAdd.arguments), true);
      if (info.arguments === reAdded) assert.equal(fs.readFileSync(copyPath).equals(origBytes), true);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

test('Windows tasklist CSV probe, inspectProcessSync, CLI prompt notice, app_storage.json suspend/restore & loopback Browser.close', async () => {
  const csvSample = [
    '"Antigravity.exe","25004","Console","1","503,372 K","Running","PC\\User","1:52:28","N/A"',
    '"Antigravity.exe","19352","Console","1","248,272 K","Running","PC\\User","0:11:00","Workspace - Antigravity"',
    '"Antigravity.exe","29084","Console","1","110,124 K","Running","PC\\User","0:02:29","OleMainThreadWndName"',
    '"node.exe","9988","Console","1","45,000 K","Running","PC\\User","0:00:05","N/A"',
  ].join('\r\n');
  const parsed = cdp.parseWindowsTasklistCsv(csvSample);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[1].pid, 19352);

  const liveSrv = await createMockBrowserCdpServer();
  const chromeSrv = await createMockBrowserCdpServer({
    browser: 'Chrome/132.0', userAgent: 'Mozilla/5.0 Chrome/132.0',
    targets: [{ id: 'TAB_1', type: 'page', title: 'Google Search', url: 'https://www.google.com/', webSocketDebuggerUrl: 'ws://127.0.0.1:1/devtools/page/TAB_1' }],
  });
  try {
    const liveHost = await cdp.detectRunningAntigravityHost({
      platformOverride: 'win32', cdpPort: liveSrv.port, exePath: 'C:\\Programs\\antigravity\\Antigravity.exe', excludePids: [25004],
      execFileFn: (bin, args, _opts, cb) => { assert.equal(bin, 'tasklist'); cb(null, csvSample, ''); },
    });
    assert.equal(liveHost.pid, 19352);
    assert.equal(liveHost.hasDebugPortSwitch, true);

    const bareHost = cdp.detectRunningAntigravityHostSync({
      platformOverride: 'win32', cdpPort: 0, exePath: 'C:\\Programs\\antigravity\\Antigravity.exe',
      execFileSyncFn: () => csvSample,
    });
    assert.equal(bareHost.pid, 19352);
    assert.equal(bareHost.hasDebugPortSwitch, false);

    const selfInfo = cdp.inspectProcessSync(process.pid);
    assert.ok(selfInfo && selfInfo.pid === process.pid && selfInfo.startTime > 0);
    assert.equal(cdp.inspectProcessSync(process.pid, { platform: 'win32', execFileSyncFn: () => `"node.exe","${process.pid}","Console","1","32,000 K"\r\n` }).imageName, 'node.exe');
    const macInfo = cdp.inspectProcessSync(process.pid, {
      platform: 'darwin',
      execFileSyncFn: (_b, args, opts) => {
        assert.equal(opts?.env?.TZ, 'UTC');
        const fmt = args.at(-1);
        if (fmt === 'comm=') return 'node\n';
        if (fmt === 'args=') return '/usr/local/bin/node server.js\n';
        return 'Thu Nov 26 01:50:35 2026\n';
      },
    });
    assert.equal(macInfo.startTime, Date.parse('Thu Nov 26 01:50:35 2026 UTC'));

    // Loopback Browser.close dual check
    assert.equal(await cdp.requestLoopbackCdpBrowserClose(liveSrv.port, { timeoutMs: 2000 }), true);
    assert.deepEqual(liveSrv.receivedMethods, ['Browser.close']);
    assert.equal(await cdp.requestLoopbackCdpBrowserClose(chromeSrv.port, { timeoutMs: 1500 }), false);
    assert.deepEqual(chromeSrv.receivedMethods, []);
  } finally {
    await liveSrv.close();
    await chromeSrv.close();
  }

  // Windows promptUserForHostRelaunch emits CLI notice without spawning PowerShell
  let execCalled = false;
  let notice = null;
  assert.equal(await cdp.promptUserForHostRelaunch({ platformOverride: 'win32', lang: 'zh-CN', execFileFn: () => { execCalled = true; }, onCliNotice: (n) => { notice = n; } }), false);
  assert.equal(execCalled, false);
  assert.ok(notice?.handledBy === 'cli-notice' && notice.body.includes('--remote-debugging-port=0'));

  // app_storage.json runInBackground suspend/restore with 3x 50ms retry, 8MB cap & symlink guard
  const tmpDir = mkTempDir('prism-app-storage-');
  try {
    const storagePath = path.join(tmpDir, 'app_storage.json');
    fs.writeFileSync(storagePath, JSON.stringify({ runInBackground: 'true', keepMe: 123 }, null, 2), 'utf8');
    const suspended = cdp.suspendAntigravityRunInBackground(storagePath);
    assert.equal(suspended.modified, true);
    assert.equal(JSON.parse(fs.readFileSync(storagePath, 'utf8')).runInBackground, 'false');

    const midObj = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    midObj.lastWindowBounds = '1440x900';
    fs.writeFileSync(storagePath, JSON.stringify(midObj, null, 2), 'utf8');

    let readAttempts = 0;
    const sleepCalls = [];
    const restored = await cdp.restoreAntigravityRunInBackground(storagePath, suspended, {
      retries: 3, retryDelayMs: 50, sleep: async (ms) => sleepCalls.push(ms),
      readFileSync: (p) => { if (++readAttempts < 3) { const e = new Error('EBUSY'); e.code = 'EBUSY'; throw e; } return fs.readFileSync(p, 'utf8'); },
    });
    assert.equal(restored.restored && restored.attempts === 3, true);
    assert.deepEqual(sleepCalls, [50, 50]);
    const finalObj = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    assert.equal(finalObj.runInBackground, 'true');
    assert.equal(finalObj.lastWindowBounds, '1440x900');

    const hugePath = path.join(tmpDir, 'huge.json');
    fs.writeFileSync(hugePath, Buffer.alloc(cdp.APP_STORAGE_MAX_BYTES + 128, 0x20));
    assert.match(cdp.suspendAntigravityRunInBackground(hugePath).skippedReason || '', /oversized/i);

    const linkStorage = path.join(tmpDir, 'link.json');
    let symOk = false;
    try { fs.symlinkSync(storagePath, linkStorage, 'file'); symOk = true; } catch {}
    if (symOk) assert.match(cdp.suspendAntigravityRunInBackground(linkStorage).skippedReason || '', /symbolic link/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

test('runWindowsDetachedRelaunchTask transaction sequence, timeout restore, E2E --run-relaunch-task & spawnBreakawayNodeProcess', async () => {
  const tmpDir = mkTempDir('prism-e2e-relaunch-');
  let dummyHost = null;
  let mockCdp = null;
  try {
    const appStoragePath = path.join(tmpDir, 'app_storage.json');
    const fakeExe = path.join(tmpDir, 'Antigravity.exe');
    fs.writeFileSync(fakeExe, 'stub', 'utf8');
    fs.writeFileSync(appStoragePath, JSON.stringify({ runInBackground: 'true', marker: 'v1' }, null, 2), 'utf8');

    const timeline = [];
    let polls = 0;
    const seqRes = await cdp.runWindowsDetachedRelaunchTask(
      { hostPid: 556677, exePath: fakeExe, cdpPort: 45555, appStoragePath, maxWaitMs: 2000, pollMs: 20, settleMs: 0 },
      {
        sleep: async () => {},
        requestCdpClose: async (p) => { assert.equal(p, 45555); assert.equal(JSON.parse(fs.readFileSync(appStoragePath, 'utf8')).runInBackground, 'false'); timeline.push('cdp-close'); return true; },
        isHostStillRunning: async () => {
          if (++polls === 2) {
            const o = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
            o.flushedOnExit = true;
            fs.writeFileSync(appStoragePath, JSON.stringify(o, null, 2), 'utf8');
            timeline.push('host-exited');
            return false;
          }
          return true;
        },
        spawnFn: (exe, args, opts) => {
          const disk = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
          assert.equal(disk.runInBackground, 'true');
          assert.equal(disk.flushedOnExit, true);
          assert.equal(opts.env.ELECTRON_RUN_AS_NODE, undefined);
          timeline.push(`spawn:${path.basename(exe)}:${args.join(',')}`);
          return { pid: 889900, on() {}, unref() {} };
        },
      }
    );
    assert.equal(seqRes.relaunched && seqRes.cdpClosed && seqRes.restoreRes.restored, true);
    assert.deepEqual(timeline, ['cdp-close', 'host-exited', 'spawn:Antigravity.exe:--remote-debugging-port=0']);

    let spawnedOnTimeout = false;
    const timeoutRes = await cdp.runWindowsDetachedRelaunchTask(
      { hostPid: 556677, exePath: fakeExe, cdpPort: 45555, appStoragePath, maxWaitMs: 200, pollMs: 25, settleMs: 0 },
      { requestCdpClose: async () => true, isHostStillRunning: async () => true, spawnFn: () => { spawnedOnTimeout = true; return { pid: 1, on() {}, unref() {} }; } }
    );
    assert.equal(timeoutRes.reason, 'host-did-not-exit');
    assert.equal(spawnedOnTimeout, false);
    assert.equal(JSON.parse(fs.readFileSync(appStoragePath, 'utf8')).runInBackground, 'true');

    // E2E cdp.js --run-relaunch-task & spawnBreakawayNodeProcess
    const stateDir = path.join(tmpDir, 'state');
    const e2eStorage = path.join(tmpDir, 'e2e_app_storage.json');
    const launchMarker = path.join(tmpDir, 'launched.json');
    const markerScript = path.join(tmpDir, 'mark-launched.cjs');
    fs.writeFileSync(e2eStorage, JSON.stringify({ runInBackground: 'true', keep: 'ok' }, null, 2), 'utf8');
    fs.writeFileSync(markerScript, `const fs=require('node:fs');const s=JSON.parse(fs.readFileSync(${JSON.stringify(e2eStorage)},'utf8'));fs.writeFileSync(${JSON.stringify(launchMarker)},JSON.stringify({argv:process.argv.slice(2),electronRunAsNode:process.env.ELECTRON_RUN_AS_NODE||null,runInBackgroundAtLaunch:s.runInBackground,exitFlushPreserved:Boolean(s.exitFlush)}),'utf8');`, 'utf8');

    dummyHost = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    mockCdp = await createMockBrowserCdpServer({
      onBrowserClose: () => {
        const cur = JSON.parse(fs.readFileSync(e2eStorage, 'utf8'));
        cur.exitFlush = true;
        fs.writeFileSync(e2eStorage, JSON.stringify(cur, null, 2), 'utf8');
        try { dummyHost.kill(); } catch {}
      },
    });
    const spawnRes = cdp.spawnDetachedHostRelaunchHelper(
      { hostPid: dummyHost.pid, exePath: process.execPath, args: [markerScript, cdp.CDP_OPT_IN_SWITCH], cdpPort: mockCdp.port, appStoragePath: e2eStorage, maxWaitMs: 6000, pollMs: 50, settleMs: 50 },
      { platformOverride: 'win32', stateDir }
    );
    assert.equal(spawnRes.spawned, true);
    assert.equal(spawnRes.method, 'node-detached-helper');
    const markerData = await waitFor(() => (fs.existsSync(launchMarker) ? JSON.parse(fs.readFileSync(launchMarker, 'utf8')) : null), 8000, 80);
    assert.deepEqual(markerData.argv, ['--remote-debugging-port=0']);
    assert.equal(markerData.electronRunAsNode, null);
    assert.equal(markerData.runInBackgroundAtLaunch, 'true');
    assert.equal(markerData.exitFlushPreserved, true);
    assert.equal(fs.existsSync(spawnRes.taskFile), false);

    const breakawayMarker = path.join(tmpDir, 'breakaway-ok.txt');
    const bRes = processProbe.spawnBreakawayNodeProcess(['-e', `require('node:fs').writeFileSync(${JSON.stringify(breakawayMarker)}, 'OK', 'utf8')`], { cwd: os.tmpdir() });
    assert.equal(bRes.spawned && bRes.method === 'node-detached-windowshide', true);
    assert.equal(await waitFor(() => (fs.existsSync(breakawayMarker) ? fs.readFileSync(breakawayMarker, 'utf8') : null), 5000, 60), 'OK');
    await waitFor(() => !processProbe.isPidAlive(bRes.pid) && !processProbe.isPidAlive(spawnRes.pid), 5000, 40);
  } finally {
    if (dummyHost) { try { dummyHost.kill(); } catch {} }
    if (mockCdp) await mockCdp.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 50 });
  }
});

// ============================================================================
// 4. Windows .lnk User Shell Folders (GB18030/UTF-8 reg.exe + Process Cache)
// ============================================================================

test('win-lnk reg.exe dual-encoding decoder (GB18030/UTF-8/collision), async Symbol.for cache, env/platform isolation & redirected Desktop E2E', async (t) => {
  const tmpRoot = mkTempDir('prism-relocated-desk-');
  t.after(() => {
    winLnk._setWindowsRegExecForTest(null);
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  winLnk._resetWindowsShellDesktopCacheForTest();

  // 1) Pure decoder: REG_EXPAND_SZ, GB18030, UTF-8, UTF-8/GB18030 collision & unresolved env filter
  const env = { USERPROFILE: 'C:\\Users\\Alice', PUBLIC: 'C:\\Users\\Public' };
  const usfKey = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders';
  assert.equal(winLnk.decodeRegQueryPath(buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_EXPAND_SZ', Buffer.from('%USERPROFILE%\\Desktop', 'ascii')), 'Desktop', env), 'C:\\Users\\Alice\\Desktop');
  assert.equal(winLnk.decodeRegQueryPath(buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_EXPAND_SZ', Buffer.concat([Buffer.from('D:\\', 'ascii'), GB18030_ZHUOMIAN])), 'Desktop', env), 'D:\\桌面');
  assert.equal(winLnk.decodeRegQueryPath(buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_EXPAND_SZ', Buffer.concat([Buffer.from('%USERPROFILE%\\', 'ascii'), GB18030_ZHUOMIAN])), 'Desktop', env), 'C:\\Users\\Alice\\桌面');
  assert.equal(winLnk.decodeRegQueryPath(buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_SZ', Buffer.from('E:\\我的 桌面\\Antigravity', 'utf8')), 'Desktop', env), 'E:\\我的 桌面\\Antigravity');

  const dualBytes = Buffer.from('D:\\中文', 'utf8');
  const dualBuf = buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_SZ', dualBytes);
  const gbCollision = new TextDecoder('gb18030').decode(dualBytes);
  assert.equal(winLnk.decodeRegQueryPath(dualBuf, 'Desktop', env, (p) => p === gbCollision), gbCollision);
  assert.equal(winLnk.decodeRegQueryPath(dualBuf, 'Desktop', env, (p) => p === 'D:\\中文'), 'D:\\中文');
  assert.equal(winLnk.decodeRegQueryPath(buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_EXPAND_SZ', Buffer.from('%UNKNOWN_CUSTOM_ROOT%\\Desktop', 'ascii')), 'Desktop', env), '');

  // 2) Concurrent async deduplication & Symbol.for cache hit (0 extra spawns)
  const calls = [];
  const mockExec = (file, args, options, cb) => {
    calls.push({ file, args, options });
    setTimeout(() => {
      if (args[3] === 'Desktop') cb(null, buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_EXPAND_SZ', Buffer.concat([Buffer.from('D:\\', 'ascii'), GB18030_ZHUOMIAN])), Buffer.alloc(0));
      else cb(null, buildRegStdoutBuffer('HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', 'Common Desktop', 'REG_EXPAND_SZ', Buffer.from('E:\\SharedDesktop', 'ascii')), Buffer.alloc(0));
    }, 10);
  };
  const mockEnv = { USERPROFILE: 'C:\\Users\\Alice', APPDATA: 'C:\\Users\\Alice\\AppData\\Roaming', PUBLIC: 'C:\\Users\\Public', ProgramData: 'C:\\ProgramData' };
  const [d1, d2, d3] = await Promise.all([
    winLnk.getDefaultWindowsShortcutDirsAsync(mockEnv, { execFile: mockExec, platform: 'win32', useCache: true }),
    winLnk.getDefaultWindowsShortcutDirsAsync(mockEnv, { execFile: mockExec, platform: 'win32', useCache: true }),
    winLnk.getDefaultWindowsShortcutDirsAsync(mockEnv, { execFile: mockExec, platform: 'win32', useCache: true }),
  ]);
  assert.equal(calls.length, 2);
  assert.deepEqual(d1, d2);
  assert.deepEqual(d2, d3);
  assert.equal(d1[0], 'D:\\桌面');
  assert.ok(d1.includes('E:\\SharedDesktop') && d1.includes('C:\\Users\\Alice\\Desktop'));
  assert.deepEqual(winLnk.getDefaultWindowsShortcutDirs(mockEnv, { execFileSync: () => { throw new Error('must hit cache'); }, platform: 'win32', useCache: true }), d1);

  // 3) Custom env & non-win32 isolation + graceful ETIMEDOUT fallback
  let unexpectedSpawns = 0;
  winLnk._setWindowsRegExecForTest({ platform: 'win32', execFile: (...a) => { unexpectedSpawns++; a[3](new Error('no')); }, execFileSync: () => { unexpectedSpawns++; throw new Error('no'); } });
  const customEnv = { USERPROFILE: 'C:\\Users\\MockOnly', APPDATA: 'C:\\Users\\MockOnly\\AppData\\Roaming', PUBLIC: 'C:\\Users\\Public', ProgramData: 'C:\\ProgramData' };
  assert.deepEqual(await winLnk.getDefaultWindowsShortcutDirsAsync(customEnv), winLnk.getDefaultWindowsShortcutDirs(customEnv));
  winLnk._setWindowsRegExecForTest({ platform: 'darwin', execFile: (...a) => { unexpectedSpawns++; a[3](new Error('no')); }, execFileSync: () => { unexpectedSpawns++; throw new Error('no'); } });
  winLnk.getDefaultWindowsShortcutDirs(process.env);
  await winLnk.getDefaultWindowsShortcutDirsAsync(process.env);
  assert.equal(unexpectedSpawns, 0);
  const failingDirs = await winLnk.getDefaultWindowsShortcutDirsAsync(customEnv, { platform: 'win32', execFile: (_f, _a, _o, cb) => cb(Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' })) });
  assert.ok(failingDirs.includes('C:\\Users\\MockOnly\\Desktop'));

  // 4) E2E redirected Chinese Desktop .lnk patch + cached re-scan + restore
  const pluginDir = path.join(tmpRoot, 'plugin');
  const relocatedDesktop = path.join(tmpRoot, '桌面');
  const fakeProfile = path.join(tmpRoot, 'fake-profile');
  const fakeAppData = path.join(fakeProfile, 'AppData', 'Roaming');
  const fakePublic = path.join(tmpRoot, 'fake-public');
  const fakeProgramData = path.join(tmpRoot, 'fake-programdata');
  for (const d of [pluginDir, relocatedDesktop, fakeAppData, fakePublic, fakeProgramData]) fs.mkdirSync(d, { recursive: true });
  const lnkPath = path.join(relocatedDesktop, 'Antigravity.lnk');
  fs.writeFileSync(lnkPath, buildSyntheticLnk({ localBasePath: 'C:\\Users\\Alice\\AppData\\Local\\Programs\\antigravity\\Antigravity.exe' }));

  const prefixWithSep = tmpRoot.endsWith(path.sep) ? tmpRoot : `${tmpRoot}${path.sep}`;
  const desktopValueBytes = !Buffer.from(prefixWithSep, 'utf8').some((b) => b > 0x7f) ? Buffer.concat([Buffer.from(prefixWithSep, 'ascii'), GB18030_ZHUOMIAN]) : Buffer.from(relocatedDesktop, 'utf8');
  let asyncRegSpawns = 0;
  let syncRegSpawns = 0;
  winLnk._setWindowsRegExecForTest({
    platform: 'win32',
    defaultEnv: { USERPROFILE: fakeProfile, APPDATA: fakeAppData, PUBLIC: fakePublic, ProgramData: fakeProgramData },
    execFile: (file, args, options, cb) => {
      asyncRegSpawns += 1;
      assert.equal(file, 'reg.exe');
      assert.equal(options.windowsHide && options.encoding === 'buffer', true);
      if (args[3] === 'Desktop') cb(null, buildRegStdoutBuffer(usfKey, 'Desktop', 'REG_EXPAND_SZ', desktopValueBytes), Buffer.alloc(0));
      else cb(new Error('HKLM absent'));
    },
    execFileSync: () => { syncRegSpawns += 1; throw new Error('must reuse async cache'); },
  });

  const firstRes = await shortcutGuard.ensureAntigravityShortcutsCdpFlagAsync({ pluginDir, platformOverride: 'win32' });
  assert.equal(firstRes.supported && asyncRegSpawns === 2, true);
  assert.equal(firstRes.patched.some((p) => path.resolve(p).toLowerCase() === path.resolve(lnkPath).toLowerCase()), true);
  assert.equal(winLnk.readWindowsLnkFileSync(lnkPath).arguments, '--remote-debugging-port=0');

  const secondRes = await shortcutGuard.ensureAntigravityShortcutsCdpFlagAsync({ pluginDir, platformOverride: 'win32' });
  assert.equal(asyncRegSpawns, 2);
  assert.equal(secondRes.alreadySet.some((p) => path.resolve(p).toLowerCase() === path.resolve(lnkPath).toLowerCase()), true);

  const restoreRes = shortcutGuard.restoreAntigravityShortcutsCdpFlag({ pluginDir, platformOverride: 'win32' });
  assert.equal(syncRegSpawns, 0);
  assert.equal(restoreRes.restored.some((p) => path.resolve(p).toLowerCase() === path.resolve(lnkPath).toLowerCase()), true);
  assert.equal(winLnk.readWindowsLnkFileSync(lnkPath).arguments, '');
});

test('Linux daemon ownership accepts numeric Node heap limits only for the expected script', () => {
  const root = '/plugins/obsidian-prism', main = root + '/sidecars/daemon/main.mjs';
  const matches = (...args) => processProbe.matchesExpectedDaemonSignature('node-MainThread', '', {
    argv: ['/usr/bin/node', ...args], matchedLockPid: true, lockFile: root + '/.daemon.pid',
  });
  const heap = '--max-old-space-size=768';
  assert.equal(matches(heap, main), true);
  assert.equal(matches(heap, '/other/sidecars/daemon/main.mjs'), false);
  assert.equal(matches(heap, '--eval=1', main), false);
  assert.equal(matches('--max-old-space-size=768x', main), false);
});

test('Upstream #354 (ff35f59c): stageAndSpawnLinuxUpgrade forwards --target when targetDir is provided', async () => {
  const { stageAndSpawnLinuxUpgrade } = await import('../src/daemon/linux-release-updater.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-lin-upd-'));
  try {
    const entryName = 'obsidian-prism-linux/native-plugin/tools/install-plugin.cjs';
    const content = Buffer.from('// stub\n', 'utf8');
    const hdr = Buffer.alloc(512, 0);
    hdr.write(entryName, 0, 'utf8');
    hdr.write('0000644\0', 100, 'ascii');
    hdr.write('0000000\0', 108, 'ascii');
    hdr.write('0000000\0', 116, 'ascii');
    hdr.write(content.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
    hdr.write('00000000000\0', 136, 'ascii');
    hdr.write('        ', 148, 'ascii');
    hdr[156] = 0x30;
    hdr.write('ustar\0', 257, 'ascii');
    hdr.write('00', 263, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i];
    hdr.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
    const pad = Buffer.alloc((512 - (content.length % 512)) % 512, 0);
    const tar = Buffer.concat([hdr, content, pad, Buffer.alloc(1024, 0)]);
    const gz = zlib.gzipSync(tar);

    let spawnedArgs = null;
    const customTarget = path.join(tmpDir, 'custom-plugin-dir');
    stageAndSpawnLinuxUpgrade({
      buf: gz,
      tmpDir,
      targetDir: customTarget,
      spawnFn: (_bin, args) => { spawnedArgs = args; return { on() {}, unref() {} }; },
    });
    assert.ok(Array.isArray(spawnedArgs), 'must invoke spawnFn');
    assert.equal(spawnedArgs[1], '--install');
    assert.equal(spawnedArgs[2], '--target');
    assert.equal(spawnedArgs[3], path.resolve(customTarget));
    assert.ok(spawnedArgs.includes('--preserve-existing'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('unchanged Git HEAD retries incomplete file deployment and rejected windows across restarts', async t => {
  const { executeGitPullHotReload } = await import('../src/daemon/repo-update-coordinator.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-retry-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const repoDir = path.join(tmp, 'source'), rootDir = path.join(tmp, 'plugin');
  fs.mkdirSync(repoDir);
  fs.mkdirSync(rootDir);
  fs.writeFileSync(path.join(rootDir, 'cdp.js'), 'previous');
  fs.writeFileSync(path.join(rootDir, 'retired.js'), 'old');
  fs.mkdirSync(path.join(repoDir, 'src', 'platform'), { recursive: true });
  fs.writeFileSync(path.join(repoDir, 'src', 'platform', 'install-manifest.cjs'),
    "exports.DEFAULT_OBSOLETE_PATHS=['retired.js']");
  fs.writeFileSync(path.join(repoDir, 'cdp.js'), "exports.SYNC_ROOT_FILES=['cdp.js','payload.js']");
  let head = 'a'.repeat(40);
  const git = async args => {
    if (args[0] === 'pull') { head = 'b'.repeat(40); return 'ok'; }
    if (args[0] === 'diff') return 'payload.js';
    assert.equal(args[0], 'rev-parse');
    return args.includes('--short') ? head.slice(0, 7) : head;
  };
  const attempt = fail => executeGitPullHotReload({
    rootDir, getCdp: () => ({}), log() {}, invokeRebuildBundle() {},
    getSessions: () => [{ session: {} }, { session: {}, second: true }],
    invokeApplyToEntry: async e => { if (fail && e.second) throw new Error('window closed'); return { status: 'ok' }; },
  }, { repoDir, commit: head.slice(0, 7) }, 'pull', git);
  const missing = await attempt(false);
  assert.match(missing.error, /payload.js/);
  assert.ok(fs.existsSync(path.join(rootDir, 'retired.js')));
  assert.equal(fs.readFileSync(path.join(rootDir, 'cdp.js'), 'utf8'), 'previous');
  fs.writeFileSync(path.join(repoDir, 'payload.js'), 'ready');
  const rejected = await attempt(true);
  assert.equal(rejected.hotReloaded, false);
  assert.equal(rejected.hasUpdate, true);
  assert.match(rejected.error, /window closed/);
  const recovered = await attempt(false);
  assert.equal(recovered.updated, true);
  assert.equal(recovered.hotReloaded, true);
  assert.ok(!fs.existsSync(path.join(rootDir, 'retired.js')));
  assert.equal(fs.readFileSync(path.join(rootDir, 'payload.js'), 'utf8'), 'ready');
  assert.equal((await attempt(false)).updated, false);
});

test('a failed enabled channel keeps the Git deployment pending until the same HEAD applies successfully', async t => {
  const { executeGitPullHotReload } = await import('../src/daemon/repo-update-coordinator.mjs');
  const { deploymentStatus } = await import('../src/daemon/repo-deployment.mjs');
  const repoDir = mkTempDir('prism-channel-retry-');
  t.after(() => fs.rmSync(repoDir, { recursive: true, force: true }));
  const daemon = new PrismDaemon({ rootDir: ROOT, silent: true, bundleCachePath: false });
  const orch = daemon.channelOrchestrator;
  orch.injectExpr = 'main';
  orch.isChannelEnabled = spec => spec?.id === 'telemetry';
  orch.hasChannelFile = () => true;
  orch.getChannelExpr = orch.ensureChannelExpr = spec => spec.id || spec;
  let fail = true;
  const entry = { sidebarDocument: 1, session: {
    async send() { return { identifier: 'registered' }; },
    async evaluate(expr) {
      if (fail && expr === 'telemetry') throw new Error('Pulse failed');
      return { ok: true, status: 'ok' };
    },
  } };
  const upd = {
    rootDir: repoDir, getCdp: () => ({}), log() {}, invokeRebuildBundle() {},
    getSessions: () => [entry], invokeApplyToEntry: item => daemon.applyToEntry(item),
  };
  let head = 'a'.repeat(40);
  const git = async args => {
    if (args[0] === 'pull') { head = 'b'.repeat(40); return 'ok'; }
    if (args[0] === 'diff') return 'theme.css';
    return args.includes('--short') ? head.slice(0, 7) : head;
  };
  const apply = () => executeGitPullHotReload(upd, { repoDir, commit: head.slice(0, 7) }, 'pull', git);
  const failed = await apply();
  assert.equal(failed.ok, false);
  assert.match(failed.error, /telemetry: Pulse failed/);
  assert.equal(failed.hotReloaded, false);
  assert.equal(failed.pendingDeployment, true);
  assert.equal(failed.hasUpdate, true);
  assert.equal(deploymentStatus(upd, repoDir, head).pending, true);
  assert.equal(entry.fsmState, 'HEALING');
  assert.equal(entry.verifyDirty, true);
  fail = false;
  const retried = await apply();
  assert.equal(retried.hotReloaded, true, retried.error);
  assert.equal(deploymentStatus(upd, repoDir, head).pending, false);
  assert.equal(entry.fsmState, 'HEALTHY_BACKOFF');
  const { createCh1Templates } = require('../src/compiler/ch1-templates.cjs');
  const wrapper = createCh1Templates({ pluginVersion: 'test' }).getInjectWrapperTemplate();
  const initFailure = vm.runInNewContext(wrapper, {
    window: {}, document: { documentElement: {}, addEventListener() {} }, clearTimeout,
    __AG_INJ_BOOTCFG__: {}, __AG_INJ_CODEHASH__: 'current', __AG_INJ_BUNDLE__() { throw new Error('Ch1 failed'); },
  });
  const evaluate = entry.session.evaluate;
  for (const result of [initFailure, { status: 'error: Ch1 failed' }, { status: 'unexpected' }, { ok: true }]) {
    entry.session.evaluate = async expr => expr === 'main' ? result : evaluate(expr);
    const attempt = await apply();
    assert.equal(attempt.hotReloaded, false);
    assert.equal(attempt.pendingDeployment, true);
    assert.match(attempt.error, result === initFailure ? /Ch1 failed/ : /Ch1/);
    assert.equal(entry.fsmState, 'HEALING');
  }
  entry.session.evaluate = async () => ({ status: 'deferred' });
  assert.equal((await apply()).hotReloaded, true);
  assert.equal(entry.fsmState, 'AWAITING_DOM');
  entry.session.send = async () => ({});
  const deferred = await apply();
  assert.equal(deferred.hotReloaded, false);
  assert.equal(deferred.pendingDeployment, true);
  assert.match(deferred.error, /Ch1: new document script registration failed/);
  assert.equal(entry.fsmState, 'HEALING');
  entry.session.evaluate = evaluate;
  // Even without a new commit, failed registration must remain retryable.
  entry.session.send = async () => ({});
  const unregistered = await apply();
  assert.equal(unregistered.hotReloaded, false);
  assert.equal(unregistered.pendingDeployment, true);
  assert.match(unregistered.error, /Ch1: new document script registration failed/);
  assert.match(unregistered.error, /telemetry: new document script registration failed/);
  assert.equal(entry.fsmState, 'HEALING');
});
