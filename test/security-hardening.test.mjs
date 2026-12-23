// Consolidated Security Hardening Suite: Daemon Trust/Binding/Quota/Privacy, Sidecar SSRF/UNC/CSP/Sandbox, Vendor Isolation & FE/Shader Security
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import * as arch from '../sidecars/daemon/conversation-archive.mjs';
import {
  PrismDaemon,
  OMNI_BINDING,
  THOUGHT_BINDING,
  WALLPAPER_BINDING,
  copyUpdatedRuntimeFromRepo,
  writeFileAtomicSync,
  isSensitiveInlineDiffPath,
  parseTasklistCsvImageName,
  queryWindowsProcessImageNameSync,
  sanitizeSecretText as daemonSanitizeSecretText,
  verifyDaemonPidLockToken,
} from '../sidecars/daemon/main.mjs';
import {
  SECRET_TOKEN_RE,
  URL_SECRET_QUERY_RE,
  sanitizeLogLine,
  sanitizeSecretText,
} from '../sidecars/daemon/redact.mjs';
import { QuotaForceRefreshGuard, MIN_QUOTA_FORCE_REFRESH_COOLDOWN_MS } from '../src/daemon/quota-guard.mjs';
import { isPrivateOrLoopbackIpv4, isBlockedCloudOrUnspecifiedIpv4, isLanModelEndpoint, verifyOutboundUrlSafety } from '../src/security/net-guard.mjs';
import { UpdateService, RELEASES_LIST_API } from '../sidecars/daemon/update-service.mjs';
import { collectNativePluginEntries } from '../scripts/build-common.mjs';
import { OmniServer, isBlockedUncPath, isSensitiveFilePath } from '../vendor/omni-viewer/omni-server.mjs';
import { renderWorkbenchHtml } from '../vendor/omni-viewer/workbench-page.mjs';
import { AntigravityClient } from '../vendor/pulse-dashboard/sidecars/panel/client.mjs';
import { MetricsStore } from '../vendor/pulse-dashboard/sidecars/panel/store.mjs';
import { TrajectoryReader } from '../vendor/pulse-dashboard/sidecars/panel/trajectory-reader.mjs';
import { UsageLedger, DesktopUsage, LOCAL_SCOPE } from '../vendor/pulse-dashboard/sidecars/panel/usage.mjs';
import { BackgroundStatistics } from '../vendor/pulse-dashboard/sidecars/panel/background-statistics.mjs';
import {
  ThoughtTranslatorService,
  normalizeOpenAiBaseUrl,
  validateOpenAiBaseUrl,
  isKeylessAllowedEndpoint,
} from '../vendor/thought-translator/translator-service.mjs';
import { PromptSuggesterService } from '../vendor/prompt-suggester/suggester-service.mjs';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const cdp = require(path.join(ROOT, 'cdp.js'));
const installPluginTool = require(path.join(ROOT, 'tools', 'install-plugin.cjs'));
const enhancerMod = require(path.join(ROOT, 'src', 'frontend', 'host-workbench-enhancer.js'));
const i18nCore = require(path.join(ROOT, 'src', 'frontend', 'i18n-core.js'));
const i18nLocales = require(path.join(ROOT, 'src', 'frontend', 'i18n-locales.js'));
const settingsPanel = require(path.join(ROOT, 'src', 'frontend', 'settings-panel.js'));

function makeTempDir(prefix) {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function flushAsync(ms = 25) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendRawHttp10NoHost(port, rawPath) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: '127.0.0.1', port }, () => {
      sock.write(`GET ${rawPath} HTTP/1.0\r\n\r\n`);
    });
    const chunks = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sock.on('error', reject);
  });
}

function extractInlineWorkbenchScript(html) {
  const openTag = '<script>';
  const closeTag = '</script>';
  const start = html.lastIndexOf(openTag);
  const end = start >= 0 ? html.indexOf(closeTag, start + openTag.length) : -1;
  assert.ok(start >= 0 && end > start, 'renderWorkbenchHtml must emit an inline <script> block');
  const scriptBody = html.slice(start + openTag.length, end);
  assert.ok(scriptBody.length > 0);
  return scriptBody;
}

function createWorkbenchMockDom({ fetchImpl, onImageLoad, onCanvasCreate } = {}) {
  let doc = null;
  const createdCanvases = [];

  function makeNode(tag, ns = '') {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const classes = new Set();
    let _text = '';
    const styleObj = {
      _props: {},
      setProperty(k, v) { this._props[k] = String(v); },
      getPropertyValue(k) { return this._props[k] || ''; },
      removeProperty(k) { delete this._props[k]; },
    };
    const node = {
      tagName: ns ? String(tag) : String(tag).toUpperCase(),
      nodeName: ns ? String(tag) : String(tag).toUpperCase(),
      namespaceURI: ns || 'http://www.w3.org/1999/xhtml',
      nodeType: 1,
      style: styleObj,
      children,
      parentElement: null,
      parentNode: null,
      hidden: false,
      disabled: false,
      type: '',
      value: '',
      width: 0,
      height: 0,
      clientWidth: 800,
      clientHeight: 600,
      duration: 10,
      currentTime: 0,
      paused: true,
      volume: 1,
      muted: false,
      playbackRate: 1,
      src: '',
      srcdoc: '',
      onclick: null,
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v)); },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c); },
      classList: {
        contains: (c) => classes.has(c),
        add: (...cs) => { for (const c of cs) classes.add(c); },
        remove: (...cs) => { for (const c of cs) classes.delete(c); },
        toggle: (c, f) => { const on = f === undefined ? !classes.has(c) : Boolean(f); if (on) classes.add(c); else classes.delete(c); return on; },
      },
      get childNodes() { return children; },
      get firstChild() { return children[0] || null; },
      get attributes() { return Array.from(attrs.entries()).map(([name, value]) => ({ name, value })); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : _text; },
      set textContent(v) { children.length = 0; _text = String(v ?? ''); },
      setAttribute(k, v) { const key = String(k); const val = String(v); attrs.set(key, val); if (key === 'class') this.className = val; if (key === 'src') this.src = val; },
      setAttributeNS(_ns, k, v) { this.setAttribute(k, v); },
      getAttribute(k) { if (k === 'src' && this.src) return this.src; return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { if (k === 'src' && this.src) return true; return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); if (k === 'src') this.src = ''; },
      appendChild(ch) {
        if (!ch) return ch;
        if (typeof ch === 'string') ch = doc.createTextNode(ch);
        if (ch.parentNode && typeof ch.parentNode.removeChild === 'function') ch.parentNode.removeChild(ch);
        ch.parentElement = this;
        ch.parentNode = this;
        children.push(ch);
        return ch;
      },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      insertBefore(ch, ref) {
        if (!ch) return ch;
        if (ch.parentNode && typeof ch.parentNode.removeChild === 'function') ch.parentNode.removeChild(ch);
        ch.parentElement = this;
        ch.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, ch); else children.push(ch);
        return ch;
      },
      removeChild(ch) {
        const idx = children.indexOf(ch);
        if (idx >= 0) children.splice(idx, 1);
        ch.parentElement = null;
        ch.parentNode = null;
        return ch;
      },
      replaceChildren(...nodes) {
        for (const old of [...children]) { old.parentElement = null; old.parentNode = null; }
        children.length = 0;
        for (const n of nodes) this.appendChild(n);
      },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      removeEventListener(ev, fn) { const arr = listeners.get(ev); if (!arr) return; const idx = arr.indexOf(fn); if (idx >= 0) arr.splice(idx, 1); },
      click() {
        if (typeof this.onclick === 'function') this.onclick({ preventDefault() {}, stopPropagation() {} });
        for (const fn of [...(listeners.get('click') || [])]) fn({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
      },
      pause() { this.paused = true; },
      play() { this.paused = false; return Promise.resolve(); },
      load() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360 }),
      getContext: () => ({
        imageSmoothingEnabled: false, imageSmoothingQuality: 'low',
        clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, scale() {}, drawImage() {},
        set fillStyle(_v) {}, set strokeStyle(_v) {}, set lineWidth(_v) {},
      }),
      toBlob(cb, mime) { cb(new Blob(['png'], { type: mime || 'image/png' })); },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => { for (const c of n.children || []) { if (c.nodeType === 1) { if (matchesSelector(c, sel)) out.push(c); walk(c); } } };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
    if (String(tag).toLowerCase() === 'canvas') { createdCanvases.push(node); if (onCanvasCreate) onCanvasCreate(node); }
    return node;
  }

  function matchesSelector(node, sel) {
    return sel.split(',').some((part) => {
      const s = part.trim();
      if (!s) return false;
      if (s.startsWith('#')) return node.id === s.slice(1);
      if (s.startsWith('.')) return node.classList.contains(s.slice(1));
      const m = /^([a-zA-Z0-9_-]+)?(?:\.([a-zA-Z0-9_-]+))?$/.exec(s);
      if (!m) return false;
      if (m[1] && node.tagName.toLowerCase() !== m[1].toLowerCase()) return false;
      if (m[2] && !node.classList.contains(m[2])) return false;
      return true;
    });
  }

  const html = makeNode('html');
  const body = makeNode('body');
  const app = makeNode('div'); app.id = 'wb-app';
  const badge = makeNode('span'); badge.id = 'wb-kind-badge';
  const title = makeNode('span'); title.id = 'wb-title';
  const pills = makeNode('div'); pills.id = 'wb-meta-pills';
  const tools = makeNode('div'); tools.id = 'wb-mode-tools';
  const stage = makeNode('main'); stage.id = 'wb-stage';
  const toast = makeNode('div'); toast.id = 'wb-toast';
  app.append(badge, title, pills, tools, stage);
  body.append(app, toast);
  html.append(body);

  doc = {
    documentElement: html, body,
    createElement: (t) => makeNode(t),
    createElementNS: (ns, t) => makeNode(t, ns),
    createTextNode: (t) => ({ nodeType: 3, nodeValue: String(t ?? ''), textContent: String(t ?? ''), parentNode: null, parentElement: null, children: [] }),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {}, removeEventListener() {},
  };

  const winListeners = new Map();
  const win = {
    document: doc,
    location: { search: '', hash: '', href: 'http://127.0.0.1:43210/viewer' },
    devicePixelRatio: 1,
    navigator: { clipboard: { writeText: async () => {} } },
    URLSearchParams, Blob, Float32Array, Uint8Array, AbortController,
    URL: { createObjectURL: () => 'blob:mock-url', revokeObjectURL: () => {} },
    getComputedStyle: () => ({ getPropertyValue: () => '#999' }),
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    setTimeout: (fn) => { const t = setTimeout(fn, 0); t.unref?.(); return t; },
    clearTimeout,
    addEventListener(ev, fn) { if (!winListeners.has(ev)) winListeners.set(ev, []); winListeners.get(ev).push(fn); },
    removeEventListener(ev, fn) { const arr = winListeners.get(ev); if (!arr) return; const idx = arr.indexOf(fn); if (idx >= 0) arr.splice(idx, 1); },
    dispatchEvent(evName) { for (const fn of [...(winListeners.get(evName) || [])]) fn({ type: evName }); },
    fetch: fetchImpl,
    Image: class MockImage {
      set src(v) { this._src = v; queueMicrotask(() => { if (onImageLoad) onImageLoad(this); if (typeof this.onload === 'function') this.onload(); }); }
      get src() { return this._src || ''; }
    },
  };
  win.window = win;
  win.self = win;
  win.globalThis = win;
  return { win, doc, stage, tools, createdCanvases };
}

function collectCsFilesRecursive(dirAbs, baseRel = '') {
  const out = [];
  for (const entry of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const rel = baseRel ? `${baseRel}/${entry.name}` : entry.name;
    const full = path.join(dirAbs, entry.name);
    if (entry.isDirectory()) out.push(...collectCsFilesRecursive(full, rel));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.cs')) out.push(rel);
  }
  return out;
}

// ============================================================================
// Section 1: Daemon Trust, Process/CLI Fail-Closed, Bindings, Quota & Privacy
// ============================================================================

test('Daemon Security 1: isLanguageServerRunning, parseCliArgs fail-closed, scanConversationStorage safe defaults & POSIX 0o700 helpers', () => {
  const cleanWinCsv = '"System Idle Process","0","Services","0","8 K"\r\n"node.exe","4321","Console","1","45,120 K"\r\n"explorer.exe","1200","Console","1","62,000 K"';
  assert.equal(arch.isLanguageServerRunning({ platform: 'win32', exec: () => cleanWinCsv }), false);
  for (const img of ['language_server.exe', 'language_server_windows_x64.exe', 'LANGUAGE_SERVER_WINDOWS_ARM64.EXE', 'Antigravity.exe', 'agy.exe']) {
    assert.equal(arch.isLanguageServerRunning({ platform: 'win32', exec: () => `${cleanWinCsv}\r\n"${img}","9876","Console","1","512,000 K"\r\n` }), true);
  }
  assert.equal(arch.isLanguageServerRunning({ platform: 'win32', exec: () => '' }), true);
  assert.equal(arch.isLanguageServerRunning({ platform: 'win32', exec: () => 'ERROR: Access denied.' }), true);
  assert.equal(arch.isLanguageServerRunning({ platform: 'win32', exec: () => { const e = new Error('fail'); e.status = 1; throw e; } }), true);

  const cleanPosixPs = [
    '    1 /sbin/launchd',
    '  500 /usr/local/bin/node /tmp/demo/sidecars/daemon/conversation-archive.mjs --archive',
    '  499 /usr/bin/env bash /tmp/antigravity/conversations_archive/archive-subagents.sh',
    '  610 /usr/bin/vim /tmp/notes/readme.md',
  ].join('\n');
  assert.equal(arch.isLanguageServerRunning({ platform: 'darwin', selfPid: 500, selfPpid: 499, exec: () => cleanPosixPs }), false);
  for (const procLine of [
    '  901 /Applications/Antigravity.app/Contents/MacOS/Antigravity --remote-debugging-port=9222',
    '  902 /Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper (Renderer).app/Contents/MacOS/Antigravity Helper (Renderer)',
    '  903 /opt/antigravity/bin/language_server_linux_x64 --standalone',
    '  904 /Users/demo/bin/language_server_macos_arm64 --port=42000',
    '  905 /usr/share/antigravity/antigravity --no-sandbox',
    '  906 /usr/local/bin/agy --hub',
  ]) {
    assert.equal(arch.isLanguageServerRunning({ platform: 'linux', selfPid: 500, selfPpid: 499, exec: () => `${cleanPosixPs}\n${procLine}\n` }), true);
  }
  assert.equal(arch.isLanguageServerRunning({ platform: 'linux', exec: () => '' }), true);
  assert.equal(arch.isLanguageServerRunning({ platform: 'linux', exec: () => 'ps: permission denied' }), true);
  assert.equal(arch.isLanguageServerRunning({ platform: 'linux', exec: () => { const e = new Error('ps failed'); e.status = 1; throw e; } }), true);

  for (const argv of [
    ['--subagent-hours='], ['--subagent-hours=   '], ['--subagent-hours=abc'], ['--subagent-hours=-1'],
    ['--subagent-hours=Infinity'], ['--subagent-hours=NaN'], ['--subagent-hours'],
    ['--main-days='], ['--main-days=abc'], ['--main-days=-0.5'], ['--main-days=1=2'], ['--main-days'],
    ['--keep-main='], ['--keep-main=abc'], ['--keep-main=-5'], ['--keep-main=1.5'], ['--keep-main=Infinity'], ['--keep-main'],
  ]) {
    assert.throws(() => arch.parseCliArgs(argv), /Invalid CLI option/);
  }
  const okOpts = arch.parseCliArgs(['--archive', '--subagent-hours=0.5', '--main-days=0', '--keep-main=0']);
  assert.equal(okOpts.subagentHours, 0.5);
  assert.equal(okOpts.mainDays, 0);
  assert.equal(okOpts.keepRecentMain, 0);

  const scriptPath = path.join(ROOT, 'sidecars', 'daemon', 'conversation-archive.mjs');
  assert.throws(
    () => execFileSync(process.execPath, [scriptPath, '--scan', '--keep-main=abc'], { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }),
    (err) => err && err.status !== 0
  );

  const tmpRoot = makeTempDir('ag-prism-sec-thresh-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    fs.mkdirSync(convDir, { recursive: true });
    const now = Date.now();
    const recentSubId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const recentMainId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const oldMainId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const twoHoursAgo = new Date(now - 2 * 3600000);
    const fiveDaysAgo = new Date(now - 5 * 86400000);
    const thirtyDaysAgo = new Date(now - 30 * 86400000);
    for (const [id, dt] of [[recentSubId, twoHoursAgo], [recentMainId, fiveDaysAgo], [oldMainId, thirtyDaysAgo]]) {
      const fp = path.join(convDir, `${id}.db`);
      fs.writeFileSync(fp, 'db-bytes', 'utf8');
      fs.utimesSync(fp, dt, dt);
    }
    const summaries = {
      [recentSubId]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: twoHoursAgo.toISOString(), trajectoryMetadata: { parentConversationId: recentMainId } },
      [recentMainId]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: fiveDaysAgo.toISOString(), trajectoryMetadata: {} },
      [oldMainId]: { status: 'CASCADE_RUN_STATUS_IDLE', lastModifiedTime: thirtyDaysAgo.toISOString(), trajectoryMetadata: {} },
    };
    for (const badVal of [NaN, Infinity, -10, '', '   ', null, false, 'not-a-num']) {
      const scan = arch.scanConversationStorage({ convDir, archiveDir, summaries, subagentMaxAgeHours: badVal, mainMaxAgeDays: badVal, keepRecentMain: badVal, now });
      assert.equal(scan.archivableSubagentCount, 0);
      assert.equal(scan.archivableOldMainCount, 0);
    }
    const explicitZero = arch.scanConversationStorage({ convDir, archiveDir, summaries, subagentMaxAgeHours: 0, mainMaxAgeDays: 0, keepRecentMain: 0, now });
    assert.equal(explicitZero.archivableSubagentCount, 1);
    assert.equal(explicitZero.archivableOldMainCount, 2);

    const archSrc = fs.readFileSync(scriptPath, 'utf8');
    assert.equal(archSrc.includes('0o755'), false);
    assert.ok(archSrc.includes('atomicWriteTextExclusiveSync(archiveShPath, archiveSh, 0o700)'));
    assert.ok(archSrc.includes('atomicWriteTextExclusiveSync(restoreShPath, restoreSh, 0o700)'));
    if (process.platform !== 'win32') {
      const helpers = arch.writeHelperScripts({ scriptPath, archiveDir: path.join(tmpRoot, 'archive-mode') });
      assert.equal(fs.statSync(helpers.archiveScriptPath).mode & 0o777, 0o700);
      assert.equal(fs.statSync(helpers.restoreScriptPath).mode & 0o777, 0o700);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Daemon Security 2: verifyAndHealEntry serializes CDP ops, _handleStorageAction guards _telemetryInFlight, atomic writes reject symlinks & installer skips transient files', async () => {
  const serDaemon = Object.create(PrismDaemon.prototype);
  serDaemon.codeHash = 'hash-v1';
  serDaemon.injectExpr = '/* inject */';
  serDaemon.omniExpr = '';
  serDaemon.sidebarExpr = '';
  serDaemon.browserSession = null;
  serDaemon.sessions = new Map();
  serDaemon.cdp = { PLUGIN_VERSION: '1.0.6', SETTING_BINDING: '__agPrismSet', readConfig: () => ({ sidebarStudio: 'off' }) };
  serDaemon.log = () => {};
  serDaemon.ensureOmniServer = async () => null;
  serDaemon.ensureSidebarService = async () => null;
  serDaemon._hasOmniClientFile = () => false;
  serDaemon._hasSafeV2SidebarClientFile = () => false;

  let activeCdpOps = 0;
  let maxConcurrentCdpOps = 0;
  const trace = [];
  const entry = {
    wsUrl: 'ws://127.0.0.1:19999/devtools/page/serial-1',
    pageId: 'serial-1',
    title: 'Synthetic Window',
    url: 'vscode-file://vscode-app/workbench.html',
    scriptId: 'sc-1',
    omniScriptId: null,
    sidebarScriptId: null,
    sidebarBindingAdded: false,
    sidebarMounted: false,
    sidebarHostVerified: true,
    sidebarDocument: 0,
    lastVerifyAt: 0,
    healthyStreak: 0,
    verifyDirty: true,
    lastVerifiedCodeHash: '',
    _opChain: Promise.resolve(),
    session: {
      closed: false,
      close() { this.closed = true; },
      async send() { return {}; },
      async evaluate() {
        activeCdpOps += 1;
        maxConcurrentCdpOps = Math.max(maxConcurrentCdpOps, activeCdpOps);
        trace.push('eval:enter');
        await new Promise((r) => setTimeout(r, 20));
        trace.push('eval:exit');
        activeCdpOps -= 1;
        return {
          ready: true, isHostDom: true, href: 'vscode-file://vscode-app/workbench.html', prismAttr: '1.0.6',
          hasPrism: true, hasRepoBridge: true, hasThoughtBridge: true, hasUsageBridge: true, hasOmniBridge: true,
          hasOmniServerMeta: true, hasOmni: false, omniMode: 'off', hasSidebarBridge: false, hasSidebar: false,
          sidebarMode: 'off', codeHash: 'hash-v1', hasLegacyCss: false, needsDashboardSync: false,
        };
      },
    },
  };
  await Promise.all([
    serDaemon._runEntryExclusive(entry, async () => {
      activeCdpOps += 1;
      maxConcurrentCdpOps = Math.max(maxConcurrentCdpOps, activeCdpOps);
      trace.push('exclusive:enter');
      await new Promise((r) => setTimeout(r, 25));
      trace.push('exclusive:exit');
      activeCdpOps -= 1;
    }),
    serDaemon.verifyAndHealEntry(entry, true),
    serDaemon.verifyAndHealEntry(entry, true),
  ]);
  assert.equal(maxConcurrentCdpOps, 1);
  assert.deepEqual(trace, ['exclusive:enter', 'exclusive:exit', 'eval:enter', 'eval:exit', 'eval:enter', 'eval:exit']);

  const tmpRoot = makeTempDir('ag-prism-sec-atomic-');
  try {
    const convDir = path.join(tmpRoot, 'conversations');
    const archiveDir = path.join(tmpRoot, 'conversations_archive');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(archiveDir, { recursive: true });
    const subId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    fs.writeFileSync(path.join(convDir, `${subId}.db`), 'synthetic-sub-db', 'utf8');
    const indexPath = path.join(archiveDir, '.last-catalog-index.json');
    fs.writeFileSync(indexPath, JSON.stringify({ schema: 1, updatedAt: 'not-a-valid-timestamp', count: 0, entries: {} }), 'utf8');

    const stDaemon = Object.create(PrismDaemon.prototype);
    stDaemon.rootDir = tmpRoot;
    stDaemon._storageHealthCache = null;
    stDaemon._storageHealthAt = 0;
    stDaemon._telemetryInFlight = 0;
    stDaemon._lastTelemetryActivityAt = 0;
    stDaemon._lazyStore = null;
    stDaemon._lazyUsage = null;
    stDaemon._backendSummariesCache = null;

    let lsCalls = 0;
    let disposedCount = 0;
    let inFlightObserved = 0;
    let relSoft = null;
    let relForce = null;
    const fakeClient = {
      dispose() { disposedCount += 1; },
      async call(method) {
        assert.equal(method, 'GetAllCascadeTrajectories');
        lsCalls += 1;
        inFlightObserved = stDaemon._telemetryInFlight;
        relSoft = stDaemon._releaseIdleTelemetry(false);
        relForce = stDaemon._releaseIdleTelemetry(true);
        return { trajectorySummaries: { [subId]: { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 12, lastModifiedTime: new Date(Date.now() - 10 * 3600000).toISOString(), trajectoryMetadata: { parentConversationId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' } } } };
      },
    };
    stDaemon._lazyLsClient = fakeClient;
    stDaemon.ensureLsClient = async () => fakeClient;

    assert.equal((await stDaemon._handleStorageAction('storage-health', { convDir, archiveDir })).ok, true);
    assert.equal(lsCalls, 1);
    assert.equal(inFlightObserved, 1);
    assert.equal(relSoft, false);
    assert.equal(relForce, false);
    assert.equal(disposedCount, 0);
    assert.equal(stDaemon._telemetryInFlight, 0);
    assert.ok(Number.isFinite(Date.parse(JSON.parse(fs.readFileSync(indexPath, 'utf8')).updatedAt)));

    stDaemon._storageHealthCache = null;
    stDaemon.ensureLsClient = async () => { throw new Error('simulated ls disconnect'); };
    fs.writeFileSync(indexPath, JSON.stringify({ schema: 1, updatedAt: 'invalid-again', count: 0, entries: {} }), 'utf8');
    assert.equal((await stDaemon._handleStorageAction('storage-health', { convDir, archiveDir })).ok, true);
    assert.equal(stDaemon._telemetryInFlight, 0);

    const realDir = path.join(tmpRoot, 'real-dir');
    const outsideDir = path.join(tmpRoot, 'outside-dir');
    fs.mkdirSync(realDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    const normalFile = path.join(realDir, 'config.json');
    writeFileAtomicSync(normalFile, '{"ok":true}\n', { mode: 0o600 });
    assert.equal(fs.readFileSync(normalFile, 'utf8'), '{"ok":true}\n');
    assert.equal(fs.readdirSync(realDir).some((f) => f.endsWith('.tmp')), false);

    const linkedParent = path.join(tmpRoot, 'linked-parent');
    try {
      fs.symlinkSync(outsideDir, linkedParent, process.platform === 'win32' ? 'junction' : 'dir');
      const victimInOutside = path.join(outsideDir, 'config.json');
      fs.writeFileSync(victimInOutside, 'ORIGINAL_SECRET', 'utf8');
      assert.throws(() => writeFileAtomicSync(path.join(linkedParent, 'config.json'), 'OVERWRITTEN'), /symbolic link/i);
      assert.equal(fs.readFileSync(victimInOutside, 'utf8'), 'ORIGINAL_SECRET');
    } catch {}

    const victimFile = path.join(outsideDir, 'victim.json');
    fs.writeFileSync(victimFile, 'KEEP_INTACT', 'utf8');
    const linkedTarget = path.join(realDir, 'linked-config.json');
    try {
      fs.symlinkSync(victimFile, linkedTarget, 'file');
      assert.throws(() => writeFileAtomicSync(linkedTarget, 'OVERWRITTEN'), /symbolic link/i);
      assert.equal(fs.readFileSync(victimFile, 'utf8'), 'KEEP_INTACT');
    } catch {}

    const atomic = require('../src/utils/fs-atomic.cjs');
    assert.equal(writeFileAtomicSync, atomic.writeFileAtomicSync);
    const safeSrc = fs.readFileSync(path.join(ROOT, 'src', 'utils', 'fs-safe.cjs'), 'utf8');
    const copyIdx = safeSrc.indexOf('fs.copyFileSync(tmpPath, resolved)');
    assert.ok(copyIdx > 0);
    const beforeCopy = safeSrc.slice(copyIdx - 400, copyIdx);
    assert.match(beforeCopy, /isSymlinkPathSync\(dir\) \|\| isSymlinkPathSync\(resolved\)/);

    const installerSrc = fs.readFileSync(path.join(ROOT, 'tools', 'install-plugin.cjs'), 'utf8');
    assert.ok(installerSrc.includes('crypto.randomBytes(8).toString("hex")'));
    assert.ok(installerSrc.includes('fs.openSync(tmpPath, "wx", mode)'));
    assert.equal(installerSrc.includes('Math.random()'), false);

    const outFile = path.join(tmpRoot, 'out', 'meta.json');
    installPluginTool.atomicWriteFileSync(outFile, '{"v":1}\n', { encoding: 'utf8', mode: 0o600 });
    assert.equal(fs.readFileSync(outFile, 'utf8'), '{"v":1}\n');
    if (fs.existsSync(linkedParent)) {
      assert.throws(() => installPluginTool.atomicWriteFileSync(path.join(linkedParent, 'x.json'), '{}'), /symbolic link/i);
    }

    const srcDir = path.join(tmpRoot, 'src-sidecars');
    const dstDir = path.join(tmpRoot, 'dst-sidecars');
    fs.mkdirSync(path.join(srcDir, 'daemon'), { recursive: true });
    fs.mkdirSync(path.join(srcDir, '__pycache__'), { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'daemon', 'main.mjs'), '// valid\n', 'utf8');
    fs.writeFileSync(path.join(srcDir, 'daemon', 'sidecar.json'), '{"ok":true}\n', 'utf8');
    for (const skip of ['daemon/.daemon.pid', 'daemon/daemon.log', 'daemon/TRACE.LOG', 'daemon/scratch.tmp', 'daemon/config.json.tmp.99.aabbcc', '.DS_Store', '__pycache__/x.pyc']) {
      fs.writeFileSync(path.join(srcDir, skip), 'skip\n', 'utf8');
    }
    assert.equal(installPluginTool.copyDirRecursiveSync(srcDir, dstDir), 2);
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'main.mjs')), true);
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', '.daemon.pid')), false);
    assert.equal(fs.existsSync(path.join(dstDir, 'daemon', 'TRACE.LOG')), false);
    assert.equal(fs.existsSync(path.join(dstDir, '__pycache__')), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Daemon Security 3: retired SIDEBAR_BINDING zero exposure, OMNI_BINDING lazy hot-bind, non-recursive watch & 45s backoff', async () => {
  const workDir = makeTempDir('ag-prism-sec-omni-lazy-');
  const targetPluginDir = path.join(workDir, 'obsidian-prism');
  let daemon = null;
  const origWatch = fs.watch;
  const prevDevWatch = process.env.AG_PRISM_DEV_WATCH;
  try {
    delete process.env.AG_PRISM_DEV_WATCH;
    await installPluginTool.installPlugin({ targetDir: targetPluginDir, noCdp: true, skipHostConfig: true, startDaemon: false });
    fs.writeFileSync(path.join(targetPluginDir, 'config.json'), JSON.stringify({ omniModule: 'off', hostLocalization: 'off' }, null, 2), 'utf8');

    const watchCalls = [];
    fs.watch = (dir, opts) => {
      const actualOpts = typeof opts === 'function' ? {} : (opts || {});
      watchCalls.push({ dir: path.resolve(String(dir)), recursive: Boolean(actualOpts.recursive) });
      return { close() {}, unref() {}, on() {} };
    };

    daemon = new PrismDaemon({
      rootDir: targetPluginDir, overridePort: 19997, pollIntervalMs: 5000,
      enabledCheck: () => true, enableAutoUpdateTimer: false, silent: true,
    });
    assert.equal(daemon.cdp.findChannel('sidebar'), null);
    assert.equal(Object.prototype.hasOwnProperty.call(daemon.cdp, 'SIDEBAR_BINDING'), false);

    let omniStartCount = 0;
    const origEnsureOmni = daemon.ensureOmniServer.bind(daemon);
    daemon.ensureOmniServer = async () => { omniStartCount += 1; return origEnsureOmni(); };

    daemon.start({ claimPid: false, watchFiles: true });
    assert.equal(watchCalls.length, 1);
    assert.equal(watchCalls[0].recursive, false);
    assert.equal(daemon.omniExpr, '');

    await daemon.stop(false);
    process.env.AG_PRISM_DEV_WATCH = '1';
    daemon.start({ claimPid: false, watchFiles: true });
    assert.equal(watchCalls.at(-1).recursive, true);
    delete process.env.AG_PRISM_DEV_WATCH;
    await daemon.stop(false);
    fs.watch = origWatch;

    daemon.start({ claimPid: false, watchFiles: false });
    const timeline = [];
    const bindingCalls = [];
    let probeScriptSeen = '';
    const listeners = new Map();
    const fakeSession = {
      closed: false,
      on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      async send(method, params = {}) {
        if (method === 'Runtime.addBinding' || method === 'Runtime.removeBinding') {
          bindingCalls.push({ method, name: params?.name });
          timeline.push(`${method}:${params?.name}`);
        }
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN_F' } } };
        if (method === 'Runtime.enable') {
          for (const fn of listeners.get('Runtime.executionContextCreated') || []) {
            fn({ context: { id: 1, auxData: { frameId: 'MAIN_F', isDefault: true, type: 'default' } } });
          }
          return {};
        }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: `doc-sc-${timeline.length}` };
        return {};
      },
      async evaluate(expr) {
        const s = String(expr || '');
        if (s.includes('ag-omni-url')) timeline.push('evaluate:omni-client');
        if (s.includes('needsDashboardSync')) {
          probeScriptSeen = s;
          return {
            ready: true, isHostDom: true, href: 'vscode-file://vscode-app/workbench.html', prismAttr: daemon.cdp.PLUGIN_VERSION,
            hasPrism: true, hasRepoBridge: true, hasThoughtBridge: true, hasUsageBridge: true,
            hasOmniBridge: false, hasOmniServerMeta: false, hasOmni: false, omniMode: 'off',
            hasHostI18n: false, hasInlineDiff: true, codeHash: daemon.codeHash, hasLegacyCss: false, needsDashboardSync: false,
          };
        }
        return { ok: true, status: 'ok', refreshed: true };
      },
      close() { this.closed = true; },
    };

    const origConnect = daemon.cdp.CdpSession.connect;
    daemon.cdp.CdpSession.connect = async () => fakeSession;
    const entry = await daemon.attachTarget({ id: 'T_OMNI_OFF', title: 'Antigravity', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:19997/devtools/page/T_OMNI_OFF' });
    daemon.cdp.CdpSession.connect = origConnect;

    assert.equal(omniStartCount, 0);
    assert.equal(entry.omniBindingAdded, false);
    assert.equal(bindingCalls.some((c) => c.name === OMNI_BINDING), false);
    await daemon.verifyAndHealEntry(entry, true);
    assert.equal(omniStartCount, 0);
    assert.ok(probeScriptSeen.indexOf('const api = window.__agPrism') < probeScriptSeen.indexOf('document.querySelector('));

    daemon.browserSession = { closed: false };
    entry.healthyStreak = 5;
    entry.verifyDirty = false;
    entry.lastVerifiedCodeHash = daemon.codeHash;
    entry.lastVerifyAt = Date.now() - 30000;
    assert.equal((await daemon.verifyAndHealEntry(entry, false)).skipped, true);

    await daemon.broadcastConfigRefresh();
    assert.equal(omniStartCount, 0);

    timeline.length = 0;
    daemon.updateConfigSetting('omniModule', 'on');
    await daemon.broadcastConfigRefresh();
    assert.equal(omniStartCount, 1);
    assert.equal(Boolean(daemon.omniServer?.running), true);
    const addIdx = timeline.indexOf(`Runtime.addBinding:${OMNI_BINDING}`);
    const evalIdx = timeline.indexOf('evaluate:omni-client');
    assert.ok(addIdx >= 0 && evalIdx > addIdx);
    assert.equal(entry.omniBindingAdded, true);

    daemon.updateConfigSetting('omniModule', 'off');
    await daemon.broadcastConfigRefresh();
    assert.equal(daemon.omniServer, null);

    let capturedForce = null;
    daemon._lazyLsClient = {
      server: { mode: 'renderer-proxy' },
      call: async () => ({ results: [] }),
      trajectory: async (_id, opts) => { capturedForce = opts?.force; return { numTotalSteps: 1, numTotalGeneratorMetadata: 0, trajectory: { cascadeId: _id, steps: [], generatorMetadata: [] } }; },
    };
    await daemon.fetchUsageRollupBatch([{ id: '66666666-7777-8888-9999-aaaaaaaaaaaa', gmOffset: 0 }]);
    assert.equal(capturedForce, false);
  } finally {
    fs.watch = origWatch;
    if (prevDevWatch === undefined) delete process.env.AG_PRISM_DEV_WATCH;
    else process.env.AG_PRISM_DEV_WATCH = prevDevWatch;
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('Daemon Security 4: Page.getFrameTree timeout self-heal keeps sub-iframes/isolated worlds fail-closed & WALLPAPER_BINDING enforces P1-2/P1-4/P2-4', async () => {
  const workDir = makeTempDir('ag-prism-sec-ft-heal-');
  const targetPluginDir = path.join(workDir, 'obsidian-prism');
  await installPluginTool.installPlugin({ targetDir: targetPluginDir, noCdp: true, skipHostConfig: true, startDaemon: false });
  let daemon = null;
  try {
    fs.writeFileSync(path.join(targetPluginDir, 'config.json'), JSON.stringify({ omniModule: 'off', hostLocalization: 'off', updateChannel: 'stable', telemetryModule: 'auto' }, null, 2) + '\n', 'utf8');
    daemon = new PrismDaemon({ rootDir: targetPluginDir, overridePort: 19996, pollIntervalMs: 5000, enableAutoUpdateTimer: false, silent: true });

    let getFrameTreeCalls = 0;
    let shouldFailFrameTree = true;
    const runtimeMethods = [];
    const evalResponses = [];
    const listeners = new Map();
    const fakeSession = {
      closed: false,
      on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      emit(ev, params) { for (const fn of listeners.get(ev) || []) fn(params); },
      async send(method, params = {}) {
        if (method === 'Page.getFrameTree') {
          getFrameTreeCalls += 1;
          if (shouldFailFrameTree) throw new Error('CDP timeout: Page.getFrameTree');
          await new Promise((r) => setTimeout(r, 15));
          return { frameTree: { frame: { id: 'MAIN_F' } } };
        }
        if (method === 'Runtime.disable' || method === 'Runtime.enable') runtimeMethods.push(method);
        if (method === 'Runtime.enable') {
          this.emit('Runtime.executionContextCreated', { context: { id: 1, auxData: { frameId: 'MAIN_F', isDefault: true, type: 'default' } } });
          this.emit('Runtime.executionContextCreated', { context: { id: 2, auxData: { frameId: 'SUB_IFRAME_F', isDefault: true, type: 'default' } } });
          this.emit('Runtime.executionContextCreated', { context: { id: 3, auxData: { frameId: 'MAIN_F', isDefault: false, type: 'isolated' } } });
          return {};
        }
        if (method === 'Runtime.evaluate') { evalResponses.push({ contextId: params.contextId, expression: String(params.expression || '') }); return {}; }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'doc-sc-ft' };
        return {};
      },
      async evaluate(expr) {
        if (String(expr || '').includes('needsDashboardSync')) {
          return {
            ready: true, isHostDom: true, href: 'vscode-file://vscode-app/workbench.html', prismAttr: daemon.cdp.PLUGIN_VERSION,
            hasPrism: true, hasRepoBridge: true, hasThoughtBridge: true, hasUsageBridge: true,
            hasOmniBridge: false, hasOmni: false, omniMode: 'off', hasHostI18n: false, hasInlineDiff: true,
            codeHash: daemon.codeHash, hasLegacyCss: false, needsDashboardSync: false,
          };
        }
        return { ok: true, status: 'ok', refreshed: true };
      },
      close() { this.closed = true; },
    };

    const origConnect = daemon.cdp.CdpSession.connect;
    daemon.cdp.CdpSession.connect = async () => fakeSession;
    const entry = await daemon.attachTarget({ id: 'T_FT', title: 'Antigravity', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:19996/devtools/page/T_FT' });
    daemon.cdp.CdpSession.connect = origConnect;

    assert.equal(getFrameTreeCalls, 2);
    assert.equal(entry.mainFrameId, null);

    await daemon.handleBindingCall(entry, { name: daemon.cdp.SETTING_BINDING, payload: JSON.stringify({ key: 'updateChannel', value: 'beta' }), executionContextId: 3 });
    assert.equal(getFrameTreeCalls, 2);
    assert.equal(daemon.cdp.readConfig().updateChannel, 'stable');

    shouldFailFrameTree = false;
    await Promise.all([
      daemon.handleBindingCall(entry, { name: daemon.cdp.SETTING_BINDING, payload: JSON.stringify({ key: 'updateChannel', value: 'beta' }), executionContextId: 2 }),
      daemon.handleBindingCall(entry, { name: THOUGHT_BINDING, payload: JSON.stringify({ id: 999, action: 'cache-stats' }), executionContextId: 2 }),
      daemon.handleBindingCall(entry, { name: THOUGHT_BINDING, payload: JSON.stringify({ id: 101, action: 'cache-stats' }), executionContextId: 1 }),
      daemon.handleBindingCall(entry, { name: daemon.cdp.SETTING_BINDING, payload: JSON.stringify({ key: 'telemetryModule', value: 'off' }), executionContextId: 1 }),
    ]);
    assert.equal(getFrameTreeCalls, 3);
    assert.equal(entry.mainFrameId, 'MAIN_F');
    assert.equal(entry.sidebarHostContextId, 1);
    assert.equal(daemon.cdp.readConfig().updateChannel, 'stable');
    assert.equal(evalResponses.some((r) => r.contextId === 2 || r.expression.includes('999')), false);
    assert.equal(daemon.cdp.readConfig().telemetryModule, 'off');
    assert.equal(evalResponses.some((r) => r.contextId === 1 && r.expression.includes('__agPrismThoughtResolve(101,')), true);

    entry.contextFrames.delete(1);
    daemon.browserSession = { closed: false };
    entry.healthyStreak = 5;
    entry.verifyDirty = false;
    entry.lastVerifiedCodeHash = daemon.codeHash;
    entry.lastVerifyAt = Date.now() - 1000;
    runtimeMethods.length = 0;
    assert.equal(Boolean((await daemon.verifyAndHealEntry(entry, false)).skipped), false);
    assert.deepEqual(runtimeMethods.slice(0, 2), ['Runtime.disable', 'Runtime.enable']);
    assert.equal(daemon._hasMainDefaultContext(entry), true);

    await daemon.handleBindingCall(entry, { name: THOUGHT_BINDING, payload: JSON.stringify({ id: 102, action: 'cache-stats' }), executionContextId: 1 });
    await daemon.handleBindingCall(entry, { name: daemon.cdp.SETTING_BINDING, payload: JSON.stringify({ key: 'updateChannel', value: 'beta' }), executionContextId: 2 });
    assert.equal(evalResponses.some((r) => r.contextId === 1 && r.expression.includes('__agPrismThoughtResolve(102,')), true);
    assert.equal(daemon.cdp.readConfig().updateChannel, 'stable');
    await daemon.stop(false);
    daemon = null;

    const portFile = path.join(workDir, 'DevToolsActivePort');
    fs.writeFileSync(portFile, '49991\n/devtools/browser/test\n', 'utf8');
    const secretToken = 'SECRET_BEARER_TOKEN_DO_NOT_INLINE_987654';
    const secretPath = 'C:\\Users\\Private\\wallpaper-secret.mp4';
    let currentWpCfg = { enabled: true, mediaPath: secretPath, mediaType: 'video', mediaUrl: `http://127.0.0.1:45555/media?token=${secretToken}`, opacity: 0.35, blurPx: 0, dimOverlay: 0.3, fit: 'cover', pauseOnBlur: true };
    let actionCalls = 0;
    const mockWallpaperSvc = {
      getConfigSync: () => ({ ...currentWpCfg }),
      isEnabledSync: () => Boolean(currentWpCfg.enabled),
      async handleAction(action, payload) {
        actionCalls += 1;
        if (action === 'save-config') currentWpCfg = { ...currentWpCfg, ...payload, mediaUrl: 'http://127.0.0.1:45555/media?token=ROTATED_TOKEN_NEW_111' };
        return { ok: true, action, config: this.getConfigSync() };
      },
      dispose() {},
    };
    function makeHostSession({ mainFrameId, mainCtxId, isHostDom = true }) {
      const ls = new Map();
      const calls = [];
      const evals = [];
      let domAliveIsHost = isHostDom;
      return {
        closed: false, onClose: null,
        setHostDom(v) { domAliveIsHost = Boolean(v); },
        on(ev, fn) { if (!ls.has(ev)) ls.set(ev, []); ls.get(ev).push(fn); },
        emit(ev, params) { for (const fn of ls.get(ev) || []) fn(params); },
        async send(method, params = {}) {
          calls.push({ method, params });
          if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: mainFrameId, url: 'vscode-file://vscode-app/workbench.html' } } };
          if (method === 'Runtime.enable') {
            this.emit('Runtime.executionContextCreated', { context: { id: mainCtxId, auxData: { frameId: mainFrameId, isDefault: true, type: 'default' } } });
            return {};
          }
          if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: `sc-${calls.length}` };
          if (method === 'Runtime.evaluate') { evals.push({ expression: String(params.expression || ''), contextId: params.contextId, viaSend: true }); return { result: { type: 'undefined' } }; }
          return {};
        },
        async evaluate(expr) {
          const s = String(expr || '');
          evals.push({ expression: s, contextId: undefined, viaSend: false });
          if (s.includes('needsDashboardSync') || (s.includes('isHostDom') && s.includes('hasWallpaper'))) {
            return {
              ready: true, isHostDom: domAliveIsHost, href: 'vscode-file://vscode-app/workbench.html', prismAttr: cdp.PLUGIN_VERSION,
              hasPrism: domAliveIsHost, hasRepoBridge: domAliveIsHost, hasThoughtBridge: domAliveIsHost, hasUsageBridge: domAliveIsHost,
              hasOmniBridge: false, hasOmni: false, omniMode: 'off', hasHostI18n: false, hasInlineDiff: domAliveIsHost,
              hasWallpaper: domAliveIsHost, hasWallpaperUi: domAliveIsHost, codeHash: '', hasLegacyCss: false, needsDashboardSync: false,
            };
          }
          return domAliveIsHost ? { ok: true, status: 'ok' } : { ok: false, status: 'skipped-non-host' };
        },
        close() { if (this.closed) return; this.closed = true; if (typeof this.onClose === 'function') this.onClose(); },
        getCalls: () => calls, getEvals: () => evals,
      };
    }

    daemon = new PrismDaemon({ rootDir: ROOT, bundleCachePath: false, portFile, enabledCheck: () => true, enableAutoUpdateTimer: false, silent: true, wallpaperService: mockWallpaperSvc });
    daemon.running = true;
    const capturedOpts = [];
    const origBuildWp = daemon.cdp.buildWallpaperExpression;
    daemon.cdp = { ...daemon.cdp, buildWallpaperExpression(cfg, opts) { capturedOpts.push(opts); return origBuildWp(cfg, opts); } };
    const expr1 = daemon._buildWallpaperExprForConfig();
    assert.ok(expr1 && expr1.length > 0 && !expr1.includes(secretToken) && !expr1.includes(secretPath));
    assert.equal(capturedOpts.some((o) => o && typeof o === 'object' && 'initialWallpaperConfig' in o), false);
    assert.equal(daemon._buildWallpaperExprForConfig(null, { initialWallpaperConfig: { mediaUrl: 'http://127.0.0.1:45555/media?token=LEAKED_FROM_OPTS' } }).includes('LEAKED_FROM_OPTS'), false);

    const sHost1 = makeHostSession({ mainFrameId: 'F_HOST_1', mainCtxId: 11 });
    const sHost2 = makeHostSession({ mainFrameId: 'F_HOST_2', mainCtxId: 22 });
    const sUndef = makeHostSession({ mainFrameId: 'F_UNDEF', mainCtxId: 33 });
    const sFalse = makeHostSession({ mainFrameId: 'F_FALSE', mainCtxId: 44 });
    const sNoCtx = makeHostSession({ mainFrameId: 'F_NOCTX', mainCtxId: 55 });
    const sStaleDoc = makeHostSession({ mainFrameId: 'F_STALE', mainCtxId: 66 });
    const connectMap = { 'ws://127.0.0.1:49991/h1': sHost1, 'ws://127.0.0.1:49991/h2': sHost2 };
    daemon.cdp = {
      ...daemon.cdp,
      listPages: async () => [{ id: 'H1', type: 'page', title: 'Antigravity 1', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:49991/h1' }],
      CdpSession: { connect: async (wsUrl) => connectMap[wsUrl] },
    };
    const entry1 = await daemon.attachTarget({ id: 'H1', type: 'page', title: 'Antigravity 1', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:49991/h1' });
    const entry2 = await daemon.attachTarget({ id: 'H2', type: 'page', title: 'Antigravity 2', url: 'vscode-file://vscode-app/workbench.html', webSocketDebuggerUrl: 'ws://127.0.0.1:49991/h2' });

    daemon.sessions.set('ws://127.0.0.1:49991/undef', { wsUrl: 'ws://127.0.0.1:49991/undef', session: sUndef, sidebarHostVerified: undefined, sidebarHostContextId: 33, mainFrameId: 'F_UNDEF', contextFrames: new Map([[33, { frameId: 'F_UNDEF', isDefault: true, type: 'default', docGen: 0 }]]), sidebarDocument: 0, sidebarVerifiedDocument: 0, wallpaperSkipped: false });
    daemon.sessions.set('ws://127.0.0.1:49991/false', { wsUrl: 'ws://127.0.0.1:49991/false', session: sFalse, sidebarHostVerified: false, sidebarHostContextId: 44, mainFrameId: 'F_FALSE', contextFrames: new Map([[44, { frameId: 'F_FALSE', isDefault: true, type: 'default', docGen: 0 }]]), sidebarDocument: 0, sidebarVerifiedDocument: 0, wallpaperSkipped: false });
    daemon.sessions.set('ws://127.0.0.1:49991/noctx', { wsUrl: 'ws://127.0.0.1:49991/noctx', session: sNoCtx, sidebarHostVerified: true, sidebarHostContextId: null, mainFrameId: 'F_NOCTX', contextFrames: new Map(), sidebarDocument: 0, sidebarVerifiedDocument: 0, wallpaperSkipped: false });
    daemon.sessions.set('ws://127.0.0.1:49991/staledoc', { wsUrl: 'ws://127.0.0.1:49991/staledoc', session: sStaleDoc, sidebarHostVerified: true, sidebarHostContextId: 66, mainFrameId: 'F_STALE', contextFrames: new Map([[66, { frameId: 'F_STALE', isDefault: true, type: 'default', docGen: 1 }]]), sidebarDocument: 2, sidebarVerifiedDocument: 1, wallpaperSkipped: false });

    await daemon.handleBindingCall(entry1, { name: WALLPAPER_BINDING, payload: JSON.stringify({ id: 201, action: 'save-config', payload: { opacity: 0.55 } }), executionContextId: 11 });
    assert.equal(actionCalls, 1);
    const h2Broadcast = sHost2.getEvals().find((e) => e.expression.includes('window.__agPrismWallpaper?.applyConfig?.('));
    assert.ok(h2Broadcast && h2Broadcast.viaSend === true && h2Broadcast.contextId === 22);
    for (const sess of [sUndef, sFalse, sNoCtx, sStaleDoc]) {
      assert.equal(sess.getEvals().some((e) => e.expression.includes('applyConfig') || e.expression.includes('ROTATED_TOKEN')), false);
    }
    for (const k of ['undef', 'false', 'noctx', 'staledoc']) daemon.sessions.delete(`ws://127.0.0.1:49991/${k}`);

    sHost2.setHostDom(false);
    await daemon.tick();
    assert.equal(sHost2.getCalls().some((c) => c.method === 'Runtime.removeBinding' && c.params?.name === WALLPAPER_BINDING), true);
    assert.equal(entry2.wallpaperBindingAdded, false);

    await daemon.detachAll(false);
    assert.equal(sHost1.getCalls().some((c) => c.method === 'Runtime.removeBinding' && c.params?.name === WALLPAPER_BINDING), true);
    assert.equal(entry1.wallpaperBindingAdded, false);

    const prevCalls = actionCalls;
    await daemon.handleBindingCall({ session: makeHostSession({ mainFrameId: 'NONE', mainCtxId: 1 }), hasFrameTree: false, mainFrameId: null, contextFrames: new Map(), sidebarHostVerified: false }, { name: WALLPAPER_BINDING, payload: JSON.stringify({ id: 301, action: 'get-config' }) });
    assert.equal(actionCalls, prevCalls);

    const cleanEnv = { ...process.env };
    delete cleanEnv.NODE_ENV;
    delete cleanEnv.NODE_TEST_CONTEXT;
    const daemonModuleUrl = new URL('../sidecars/daemon/main.mjs', import.meta.url).href;
    const probeOut = execFileSync(process.execPath, [
      '--input-type=module', '-e',
      [
        `import { PrismDaemon, WALLPAPER_BINDING } from ${JSON.stringify(daemonModuleUrl)};`,
        'let called = 0;',
        `const d = new PrismDaemon({ rootDir: ${JSON.stringify(ROOT)}, bundleCachePath: false, enableAutoUpdateTimer: false, silent: true, wallpaperService: { async handleAction() { called += 1; return { ok: true }; }, dispose() {} } });`,
        'const entry = { session: { closed: false, async send() { return {}; } }, hasFrameTree: false, mainFrameId: null, contextFrames: new Map(), sidebarHostVerified: true };',
        'await d.handleBindingCall(entry, { name: WALLPAPER_BINDING, payload: JSON.stringify({ id: 1, action: "get-config" }) });',
        'console.log(JSON.stringify({ called }));',
        'await d.stop(false);',
      ].join('\n'),
    ], { encoding: 'utf8', env: cleanEnv }).trim();
    assert.deepEqual(JSON.parse(probeOut), { called: 0 });
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('Daemon Security 5: Privacy hardline (autoUpdate=off), quota >=60s non-bypassable cooldown, runInBackground recovery, log 0o600/redaction & runtime packaging', async () => {
  const workDir = makeTempDir('prism-sec-priv-');
  let daemon = null;
  try {
    const pluginDir = path.join(workDir, 'plugin');
    fs.mkdirSync(pluginDir, { recursive: true });
    global.__prismPrivacyCfg = { autoUpdate: 'off', updateChannel: 'stable', omniModule: 'off' };
    fs.writeFileSync(
      path.join(pluginDir, 'cdp.js'),
      "module.exports={PLUGIN_VERSION:'1.0.8',DEFAULT_CONFIG:{autoUpdate:'off',updateChannel:'stable',omniModule:'off'},readConfig:()=>({...global.__prismPrivacyCfg}),validateConfigEntry:()=>true,buildInjectExpression:()=>'(()=>{})()',buildConfigRefreshExpression:()=>'(()=>({refreshed:true}))()'};\n",
      'utf8'
    );
    let gitFetchCalls = 0;
    let releaseApiCalls = 0;
    let activeChannel = 'stable';
    const mockUpdateSvc = {
      channel: 'stable', currentVersion: '1.0.8', applying: false,
      setChannel(ch) { const n = ch === 'beta' ? 'beta' : 'stable'; const changed = n !== activeChannel; activeChannel = n; this.channel = n; return changed; },
      getStatus: () => ({ ok: true, channel: activeChannel, currentVersion: '1.0.8', latestVersion: '1.0.8', hasUpdate: false, checkedAt: null, lastError: null }),
      async checkForUpdates({ channel }) { releaseApiCalls += 1; return { ok: true, channel: channel || activeChannel, currentVersion: '1.0.8', latestVersion: '1.0.9', hasUpdate: true, checkedAt: Date.now(), lastError: null }; },
    };
    daemon = new PrismDaemon({
      rootDir: pluginDir, bundleCachePath: false, silent: true, enableAutoUpdateTimer: true, enableStorageGuardTimer: false,
      watchFiles: false, pollIntervalMs: 60000, updateCheckInitialDelayMs: 15, updateCheckIntervalMs: 25, _testUpdateService: mockUpdateSvc,
    });
    daemon.tick = async () => {};
    daemon._inspectGitRepoState = async ({ fetchRemote = false } = {}) => { if (fetchRemote) gitFetchCalls += 1; return { isGitRepo: false, hasRemote: false, noRemote: true, behind: 0, branch: 'standalone', commit: '1.0.8', blockedUnc: false }; };
    daemon.start();
    await flushAsync(80);
    assert.equal(gitFetchCalls, 0);
    assert.equal(releaseApiCalls, 0);

    const stOff = await daemon.executeRepoAction({ action: 'update-status' });
    assert.equal(stOff.autoUpdate, 'off');
    await flushAsync(25);
    assert.equal(gitFetchCalls, 0);
    assert.equal(releaseApiCalls, 0);

    global.__prismPrivacyCfg = { ...global.__prismPrivacyCfg, updateChannel: 'beta' };
    await daemon.broadcastConfigRefresh();
    await flushAsync(25);
    assert.equal(gitFetchCalls, 0);
    assert.equal(releaseApiCalls, 0);

    const manualRes = await daemon.executeRepoAction({ action: 'check-update', manual: true, force: true });
    assert.equal(manualRes.hasUpdate, true);
    assert.equal(gitFetchCalls, 1);
    assert.equal(releaseApiCalls, 1);

    global.__prismPrivacyCfg = { ...global.__prismPrivacyCfg, autoUpdate: 'on' };
    await flushAsync(1120);
    assert.ok(gitFetchCalls >= 2 && releaseApiCalls >= 2);
    await daemon.stop(false);
    daemon = null;
    delete global.__prismPrivacyCfg;

    assert.equal(MIN_QUOTA_FORCE_REFRESH_COOLDOWN_MS, 60_000);
    let qNow = 10_000;
    const guard = new QuotaForceRefreshGuard({ cooldownMs: 500, now: () => qNow });
    assert.equal(guard.cooldownMs, 60_000);
    assert.equal(guard.prepare({ forceRefresh: 'true' }).body.forceRefresh, undefined);
    assert.equal(guard.prepare({ forceRefresh: true }).action, 'forward');
    qNow += 15_000;
    guard.recordSuccess(null);
    guard.recordSuccess({ response: { groups: [] } });
    assert.equal(guard.prepare({ forceRefresh: true, tag: 'x' }).downgraded, false);
    guard.recordSuccess({ credits: 42 });
    qNow += 15_000;
    assert.deepEqual(guard.prepare({ forceRefresh: true }).result, { credits: 42 });
    qNow += 46_000;
    assert.equal(guard.prepare({ forceRefresh: true }).body.forceRefresh, true);

    let dClock = 100_000;
    const qDaemon = new PrismDaemon({ rootDir: ROOT, logFile: path.join(workDir, 'q.log'), quotaCooldownNow: () => dClock });
    const sentBodies = [];
    qDaemon._getRendererRpcCandidates = () => [{
      session: {
        evaluate: async (expr) => {
          sentBodies.push({ forceRefresh: /"forceRefresh"\s*:\s*true/.test(String(expr || '')) });
          return { ok: true, data: { response: { groups: [{ displayName: `q-${sentBodies.length}`, buckets: [{ bucketId: 'g-5h', window: '5h', remainingFraction: 0.9 }] }] }, seq: sentBodies.length } };
        },
      },
    }];
    const qr1 = await qDaemon._invokeRendererLsRpc('RetrieveUserQuotaSummary', { forceRefresh: true });
    assert.equal(sentBodies.length, 1);
    dClock += 30_000;
    assert.deepEqual(await qDaemon._invokeRendererLsRpc('RetrieveUserQuotaSummary', { forceRefresh: true }), qr1);
    assert.equal(sentBodies.length, 1);
    dClock += 31_000;
    await qDaemon._invokeRendererLsRpc('RetrieveUserQuotaSummary', { forceRefresh: true });
    assert.equal(sentBodies.length, 2);

    let mNow = 100_000;
    const mDaemon = new PrismDaemon({ quotaCooldownNow: () => mNow });
    const tel = mDaemon.telemetrySubsystem;
    const sends = [];
    const windowEntry = (pageId, detectedScopeKey, email) => ({
      pageId, detectedScopeKey,
      session: {
        evaluate: async (expr) => {
          if (expr.includes('"method":"GetUserStatus"')) return { ok: true, data: { userStatus: { email } } };
          sends.push(/"forceRefresh":true/.test(expr));
          return { ok: true, data: { groups: [{ displayName: 'Gemini', buckets: [{ bucketId: 'g-5h', window: '5h', remainingFraction: 0.9 }] }] } };
        },
      },
    });
    for (const [id, scope, email, calls] of [['1', 'ssh:HOST', 'a@example.test', 1], ['2', 'ssh:host', 'a@example.test', 1], ['2', 'ssh:host', 'b@example.test', 2], ['3', 'ssh:other', 'b@example.test', 3]]) {
      const route = { preferredEntry: windowEntry(id, scope, email), strictEntry: true };
      await tel.invokeRendererLsRpc('GetUserStatus', {}, route);
      const res = await tel.invokeRendererLsRpc('RetrieveUserQuotaSummary', { forceRefresh: true }, route);
      assert.equal(sends.length, calls);
      if (id === '2' && calls === 1) assert.equal(res.fetchedAt, 100_000);
      mNow += 1000;
    }
    assert.deepEqual(sends, [true, true, true]);
    const sameRoute = { preferredEntry: windowEntry('4', 'ssh:other', 'b@example.test'), strictEntry: true };
    const proxy = new AntigravityClient({ quotaGuard: tel._quotaForceRefreshGuard, rendererRpc: (method, body) => tel.invokeRendererLsRpc(method, body, sameRoute) });
    proxy.discover = async () => ({ mode: 'renderer-proxy' });
    const prepared = tel._quotaForceRefreshGuard.prepare.bind(tel._quotaForceRefreshGuard);
    let reservations = 0;
    tel._quotaForceRefreshGuard.prepare = (...args) => { reservations++; return prepared(...args); };
    try {
      await proxy.call('GetUserStatus');
      mNow += 60_000;
      await proxy.call('RetrieveUserQuotaSummary', { forceRefresh: true });
      assert.equal(reservations, 1);
      assert.equal(sends.pop(), true);
    } finally { proxy.dispose(); }
    const retryClient = new AntigravityClient({
      rendererRpc: async (_m, body) => { sends.push(body.forceRefresh); if (sends.length === 4) throw new Error('lost renderer'); return { groups: [] }; },
    });
    retryClient.discover = async () => ({ mode: 'renderer-proxy' });
    try { await retryClient.call('RetrieveUserQuotaSummary', { forceRefresh: true }); } finally { retryClient.dispose(); }
    assert.deepEqual(sends.slice(3), [true, undefined]);

    const appDir = path.join(workDir, 'Antigravity');
    fs.mkdirSync(appDir, { recursive: true });
    const appStoragePath = path.join(appDir, 'app_storage.json');
    fs.writeFileSync(appStoragePath, JSON.stringify({ runInBackground: true, theme: 'obsidian' }, null, 2), 'utf8');
    const snap = cdp.suspendAntigravityRunInBackground(appStoragePath);
    assert.equal(snap.modified, true);
    const markerPath = path.join(appDir, '.pending-restore-run-in-bg.json');
    assert.equal(fs.existsSync(markerPath), true);
    const mutated = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
    mutated.newHostSetting = 'preserved';
    fs.writeFileSync(appStoragePath, JSON.stringify(mutated, null, 2), 'utf8');

    daemon = new PrismDaemon({ rootDir: ROOT, logFile: path.join(workDir, 'rec.log'), pendingRunInBgMarkerPath: markerPath, port: 0, pollIntervalMs: 60_000 });
    daemon._runUpdateCheckOnBoot = () => {};
    daemon.tick = async () => {};
    daemon.start();
    const recovered = JSON.parse(fs.readFileSync(appStoragePath, 'utf8'));
    assert.equal(recovered.runInBackground, true);
    assert.equal(recovered.newHostSetting, 'preserved');
    assert.equal(fs.existsSync(markerPath), false);
    const snap2 = cdp.suspendAntigravityRunInBackground(appStoragePath);
    assert.equal((await cdp.restoreAntigravityRunInBackground(appStoragePath, snap2)).restored, true);
    assert.equal(fs.existsSync(markerPath), false);

    const recMod = require(path.join(ROOT, 'src', 'platform', 'run-in-bg-recovery.cjs'));
    const realMarkerDir = path.join(workDir, 'real-marker-dir');
    fs.mkdirSync(realMarkerDir, { recursive: true });
    fs.writeFileSync(path.join(realMarkerDir, '.pending-restore-run-in-bg.json'), JSON.stringify({ version: 1, appStoragePath, originalValue: true }), 'utf8');
    const linkMarkerDir = path.join(workDir, 'link-marker-dir');
    fs.symlinkSync(realMarkerDir, linkMarkerDir, process.platform === 'win32' ? 'junction' : 'dir');
    assert.equal(recMod.recoverPendingRunInBgRestoreFromMarker(path.join(linkMarkerDir, '.pending-restore-run-in-bg.json')).reason, 'symlink-marker');
    await daemon.stop(false);
    daemon = null;

    const fakeHome = process.platform === 'win32' ? 'C:\\Users\\AliceDemo' : '/Users/alicedemo';
    const redacted = sanitizeLogLine(`failed reading ${fakeHome}${path.sep}.antigravity${path.sep}config.json with Bearer secret_token_12345`, fakeHome);
    assert.equal(redacted.includes('AliceDemo') || redacted.includes('alicedemo') || redacted.includes('secret_token_12345'), false);
    assert.match(redacted, /<USER_HOME>/);
    assert.match(redacted, /\*\*\*REDACTED\*\*\*/);
    const logFile = path.join(workDir, 'daemon.log');
    const logDaemon = new PrismDaemon({ rootDir: ROOT, logFile, silent: false });
    logDaemon.silent = false;
    logDaemon.logFile = logFile;
    logDaemon.log(`Opened ${path.join(os.homedir(), 'secret-project', 'file.txt')} token=sk-abc123456789`);
    const written = fs.readFileSync(logFile, 'utf8');
    assert.equal(written.includes(os.homedir()) || written.includes('sk-abc123456789'), false);
    assert.match(written, /<USER_HOME>/);
    assert.match(fs.readFileSync(path.join(ROOT, 'src', 'daemon', 'logger.mjs'), 'utf8'), /appendFileSync\(this\.logFile,[\s\S]{0,120}mode:\s*0o600/);
    assert.match(fs.readFileSync(path.join(ROOT, 'inject.js'), 'utf8'), /appendFileSync\(LOG_FILE,[\s\S]{0,120}mode:\s*0o600/);

    const entries = collectNativePluginEntries(path.join(ROOT, 'config.example.json'));
    const relSet = new Set(entries.map((e) => String(e?.name || '').replace(/\\/g, '/').replace(/^native-plugin\//, '')));
    const allSrcDaemon = fs.readdirSync(path.join(ROOT, 'src', 'daemon')).filter((f) => f.endsWith('.mjs') || f.endsWith('.cjs')).map((f) => `src/daemon/${f}`);
    for (const reqRel of [...allSrcDaemon, 'src/security/net-guard.mjs', 'src/security/win-picker.mjs', 'sidecars/daemon/main.mjs', 'sidecars/daemon/redact.mjs', 'sidecars/daemon/sensitive-path-rules.json']) {
      assert.equal(relSet.has(reqRel), true, `collectNativePluginEntries must include ${reqRel}`);
    }
    const installSrc = fs.readFileSync(path.join(ROOT, 'tools', 'install-plugin.cjs'), 'utf8');
    assert.match(installSrc, /DIRS_TO_SYNC\s*=\s*\[[^\]]*["']src["']/);
    assert.ok(installSrc.includes('"sidecars"'));
    assert.ok(fs.readFileSync(path.join(ROOT, 'scripts', 'build-common.mjs'), 'utf8').includes("walkSubDir('sidecars')"));
    const dstDir = path.join(workDir, 'sync-dst');
    fs.mkdirSync(dstDir, { recursive: true });
    copyUpdatedRuntimeFromRepo(ROOT, dstDir, []);
    assert.equal(fs.existsSync(path.join(dstDir, 'src', 'daemon', 'uninstall-runner.mjs')), true);
    assert.equal(fs.existsSync(path.join(dstDir, 'src', 'daemon', 'quota-guard.mjs')), true);
    assert.equal(fs.existsSync(path.join(dstDir, 'src', 'security', 'net-guard.mjs')), true);
  } finally {
    delete global.__prismPrivacyCfg;
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('Daemon Security 6: AV/credential hygiene (externalized sensitive-path-rules.json, redact.mjs, tasklist/pid-lock, zero inline secrets & C# System.Management/CreateShortcut guard)', async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'sidecars/daemon/main.mjs'), 'utf8');
  const srcDaemonFiles = fs.readdirSync(path.join(ROOT, 'src', 'daemon')).filter((f) => f.endsWith('.mjs') || f.endsWith('.cjs')).sort().map((f) => [`src/daemon/${f}`, fs.readFileSync(path.join(ROOT, 'src', 'daemon', f), 'utf8')]);
  const allDaemonEntryFiles = [['sidecars/daemon/main.mjs', mainSrc], ...srcDaemonFiles];
  const archiveSrc = fs.readFileSync(path.join(ROOT, 'sidecars/daemon/conversation-archive.mjs'), 'utf8');
  assert.equal(/\bpowershell\b|\bwmic\b/i.test(archiveSrc), false);

  const inlineCredentialLiterals = ['login ' + 'data', 'login ' + 'data-journal', 'local ' + 'state', 'cookies-' + 'journal', 'web ' + 'data', 'state.' + 'vscdb', 'config/' + 'sam', '.' + 'gnupg'];
  const inlineTokenPrefixes = ['sk' + '-', 'AI' + 'za', 'ghp' + '_', 'github_' + 'pat_'];
  for (const [rel, content] of allDaemonEntryFiles) {
    const lower = content.toLowerCase();
    for (const lit of inlineCredentialLiterals) assert.equal(lower.includes(lit), false, `${rel} must not inline credential literal "${lit}"`);
    for (const prefix of inlineTokenPrefixes) assert.equal(content.includes(prefix), false, `${rel} must not inline token prefix "${prefix}"`);
  }

  const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'sidecars/daemon/sensitive-path-rules.json'), 'utf8'));
  for (const key of ['basenames', 'extensions', 'directories', 'sshKeyNames', 'sysPrefixPattern', 'subpathPattern', 'sysSuffixes']) {
    assert.ok(key in rules);
  }
  for (const p of [
    'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Login Data',
    'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Login Data-journal',
    'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cookies',
    'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cookies-journal',
    'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Local State',
    'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Web Data',
    'C:\\Users\\alice\\AppData\\Roaming\\Code\\User\\globalStorage\\state.vscdb',
    '/home/alice/.gemini/config.json', '/home/alice/.claude.json', '/home/alice/.ssh/id_ed25519',
    '/home/alice/.gnupg/secring.gpg', '/home/alice/.aws/credentials', '/repo/.env', '/repo/.env.production',
    '/repo/certs/server.pem', '/repo/certs/private.key', '/repo/certs/keystore.pfx',
    'C:\\Windows\\System32\\config\\SAM', '/etc/shadow', '/etc/sudoers', '/proc/self/environ',
    '/Users/alice/Library/Keychains/login.keychain-db', '/repo/config.json.', '/repo/.env ',
  ]) {
    assert.equal(isSensitiveInlineDiffPath(p), true, `Expected sensitive path blocked: ${p}`);
  }
  for (const p of ['/repo/src/index.ts', 'C:\\workspace\\obsidian-prism\\sidecars\\daemon\\main.mjs', 'README.md', 'src/components/panel.tsx']) {
    assert.equal(isSensitiveInlineDiffPath(p), false);
  }
  assert.equal(daemonSanitizeSecretText, sanitizeSecretText);
  assert.ok(SECRET_TOKEN_RE instanceof RegExp && URL_SECRET_QUERY_RE instanceof RegExp);
  for (const tok of ['sk-proj1234567890abcdef', 'AIzaSyD1234567890abcdef', 'xai-1234567890abcdef', 'ghp_1234567890abcdef', 'github_pat_1234567890abcdef', 'Bearer abcdef1234567890']) {
    const out = sanitizeSecretText(`auth=${tok}`);
    assert.equal(out.includes(tok), false);
    assert.ok(out.includes('***REDACTED***'));
  }
  const redactedUrl = sanitizeSecretText('connect https://alice:s3cr3t@example.com/ws?token=tok123&auth=a1&signature=s2&key=k3&secret=z4');
  for (const leak of ['s3cr3t', 'tok123', 'a1', 's2', 'k3', 'z4']) assert.equal(redactedUrl.includes(leak), false);
  assert.ok(redactedUrl.includes('https://***@example.com/ws?token=<REDACTED>'));

  const sampleCsv = '"node.exe","4321","Console","1","45,120 K"\r\n"Antigravity.exe","9876","Console","1","312,000 K"';
  assert.equal(parseTasklistCsvImageName(sampleCsv, 4321), 'node.exe');
  assert.equal(parseTasklistCsvImageName(sampleCsv, 9876), 'Antigravity.exe');
  assert.equal(parseTasklistCsvImageName('INFO: No tasks are running.', 9876), '');
  assert.equal(parseTasklistCsvImageName('', 9876), '');
  const calls = [];
  assert.equal(queryWindowsProcessImageNameSync(9876, (file, args, opts) => { calls.push({ file, args, opts }); return sampleCsv; }), 'Antigravity.exe');
  assert.equal(calls[0].file, 'tasklist');
  assert.deepEqual(calls[0].args, ['/FI', 'PID eq 9876', '/FO', 'CSV', '/NH']);
  assert.equal(calls[0].opts.windowsHide, true);
  assert.equal(queryWindowsProcessImageNameSync(9876, () => { throw new Error('err'); }), '');

  const tmpDir = makeTempDir('ag-prism-av-hygiene-');
  let dummyChild = null;
  let daemon = null;
  try {
    const pidFile = path.join(tmpDir, '.daemon.pid');
    fs.writeFileSync(pidFile, JSON.stringify({ pid: 5555, token: '5555-1000-abcd1234', startedAt: 1000 }), 'utf8');
    assert.equal(verifyDaemonPidLockToken(pidFile, 5555, '6666-2000-efef5678'), true);
    assert.equal(verifyDaemonPidLockToken(pidFile, 5555, '5555-1000-abcd1234'), false);
    assert.equal(verifyDaemonPidLockToken(pidFile, 7777, '6666-2000-efef5678'), false);
    fs.writeFileSync(pidFile, JSON.stringify({ pid: 5555, startedAt: 1000 }), 'utf8');
    assert.equal(verifyDaemonPidLockToken(pidFile, 5555), false);
    fs.writeFileSync(pidFile, '5555\n', 'utf8');
    assert.equal(verifyDaemonPidLockToken(pidFile, 5555), false);

    dummyChild = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
    daemon = new PrismDaemon({ rootDir: ROOT, bundleCachePath: false, silent: true, enableAutoUpdateTimer: false });
    daemon.pidFile = pidFile;
    daemon.cdp = { ...daemon.cdp, inspectProcessSync: undefined, isExpectedDaemonProcess: () => true };
    daemon._loadedCdpVerifier = daemon.cdp.isExpectedDaemonProcess;
    if (process.platform === 'win32') {
      const killed = [];
      fs.writeFileSync(pidFile, JSON.stringify({ pid: dummyChild.pid, token: 'prev-daemon-tok', startedAt: Date.now() }), 'utf8');
      assert.equal(daemon.stopExistingDaemon({ queryTasklist: () => 'explorer.exe', killProcess: (p) => killed.push(p) }), false);
      assert.deepEqual(killed, []);
      assert.equal(daemon.stopExistingDaemon({ queryTasklist: () => 'node.exe', killProcess: (p) => killed.push(p) }), true);
      assert.deepEqual(killed, [dummyChild.pid]);
    }
  } finally {
    if (dummyChild && !dummyChild.killed) { try { dummyChild.kill(); } catch {} }
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  }

  const csFiles = collectCsFilesRecursive(path.join(ROOT, 'installer'), 'installer');
  assert.ok(csFiles.length >= 3);
  const csForbidden = [
    ['System.' + 'Management', new RegExp('System\\.' + 'Management', 'i')],
    ['ManagementObject' + 'Searcher', new RegExp('ManagementObject' + 'Searcher', 'i')],
    ['power' + 'shell.exe', new RegExp('power' + 'shell\\.exe', 'i')],
    ['pwsh' + '.exe', new RegExp('pwsh' + '\\.exe', 'i')],
    ['Create' + 'Shortcut', new RegExp('\\bCreate' + 'Shortcut\\b', 'i')],
  ];
  const violations = [];
  for (const rel of [...csFiles, 'scripts/build-installer.mjs']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const [label, re] of csForbidden) if (re.test(content)) violations.push(`${rel}: ${label}`);
  }
  assert.deepEqual(violations, []);
});

test(
  'Windows C# MS-SHLLINK WindowsLnkCodec & IShellLinkW SaveNewShortcut compile with /warnaserror and preserve byte-exact round-trip fidelity',
  { skip: process.platform !== 'win32' ? 'Windows-only C# MS-SHLLINK unit test' : false },
  () => {
    const winDir = process.env.WINDIR || 'C:\\Windows';
    const csc = [
      path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
      path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
    ].find((p) => fs.existsSync(p));
    assert.ok(csc);

    const LNK_CLSID = Buffer.from([0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xc0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46]);
    const encStr = (str, isUni) => {
      const s = String(str || '');
      const hdr = Buffer.alloc(2);
      if (isUni) { hdr.writeUInt16LE(s.length, 0); return Buffer.concat([hdr, Buffer.from(s, 'utf16le')]); }
      const p = Buffer.from(s, 'latin1');
      hdr.writeUInt16LE(p.length, 0);
      return Buffer.concat([hdr, p]);
    };
    const buildLinkInfo = (localBase, useUni) => {
      const volId = Buffer.alloc(17);
      volId.writeUInt32LE(17, 0); volId.writeUInt32LE(3, 4); volId.writeUInt32LE(0x11223344, 8); volId.writeUInt32LE(16, 12);
      const baseAnsi = Buffer.concat([Buffer.from(localBase, 'latin1'), Buffer.from([0])]);
      const sufAnsi = Buffer.from([0]);
      const hdrSz = useUni ? 0x24 : 0x1c;
      const volOff = hdrSz;
      const baseAnsiOff = volOff + volId.length;
      const sufAnsiOff = baseAnsiOff + baseAnsi.length;
      const chunks = [volId, baseAnsi, sufAnsi];
      let baseUniOff = 0; let sufUniOff = 0;
      if (useUni) {
        const baseUni = Buffer.concat([Buffer.from(localBase, 'utf16le'), Buffer.from([0, 0])]);
        const sufUni = Buffer.from([0, 0]);
        baseUniOff = sufAnsiOff + sufAnsi.length;
        sufUniOff = baseUniOff + baseUni.length;
        chunks.push(baseUni, sufUni);
      }
      const total = hdrSz + chunks.reduce((a, b) => a + b.length, 0);
      const hdr = Buffer.alloc(hdrSz);
      hdr.writeUInt32LE(total, 0); hdr.writeUInt32LE(hdrSz, 4); hdr.writeUInt32LE(0x01, 8);
      hdr.writeUInt32LE(volOff, 12); hdr.writeUInt32LE(baseAnsiOff, 16); hdr.writeUInt32LE(0, 20); hdr.writeUInt32LE(sufAnsiOff, 24);
      if (useUni) { hdr.writeUInt32LE(baseUniOff, 28); hdr.writeUInt32LE(sufUniOff, 32); }
      return Buffer.concat([hdr, ...chunks]);
    };
    const buildLnk = (opts) => {
      const isUni = opts.isUnicode !== false;
      let flags = isUni ? 0x80 : 0;
      const parts = [];
      const header = Buffer.alloc(76);
      header.writeUInt32LE(0x4c, 0); LNK_CLSID.copy(header, 4); header.writeUInt32LE(0x00000020, 24); header.writeUInt32LE(0x00abcdef, 52); header.writeUInt32LE(0x00000001, 60);
      if (opts.localBasePath) { flags |= 0x02; parts.push(buildLinkInfo(opts.localBasePath, opts.linkInfoUnicode !== false)); }
      if (opts.name) { flags |= 0x04; parts.push(encStr(opts.name, isUni)); }
      if (opts.relativePath) { flags |= 0x08; parts.push(encStr(opts.relativePath, isUni)); }
      if (opts.workingDir) { flags |= 0x10; parts.push(encStr(opts.workingDir, isUni)); }
      if (opts.arguments) { flags |= 0x20; parts.push(encStr(opts.arguments, isUni)); }
      if (opts.iconLocation) { flags |= 0x40; parts.push(encStr(opts.iconLocation, isUni)); }
      parts.push(opts.extraData);
      header.writeUInt32LE(flags >>> 0, 20);
      return Buffer.concat([header, ...parts]);
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-cs-lnk-'));
    try {
      const extraData = Buffer.concat([Buffer.from([0x18, 0x00, 0x00, 0x00, 0x09, 0x00, 0x00, 0xa0]), Buffer.from('CS_LNK_EXTRA_OK!'), Buffer.alloc(4)]);
      const uniLnkPath = path.join(tmpDir, 'unicode.lnk');
      const noArgsLnkPath = path.join(tmpDir, 'noargs.lnk');
      const ansiLnkPath = path.join(tmpDir, 'ansi.lnk');
      const createdLnkPath = path.join(tmpDir, 'created.lnk');
      const fakeExePath = path.join(tmpDir, 'Antigravity.exe');
      fs.writeFileSync(fakeExePath, 'stub', 'utf8');
      fs.writeFileSync(uniLnkPath, buildLnk({ isUnicode: true, localBasePath: 'C:\\Users\\测试用户\\Programs\\antigravity\\Antigravity.exe', name: 'Antigravity 快捷方式', relativePath: '..\\Programs\\antigravity\\Antigravity.exe', workingDir: 'C:\\Users\\测试用户\\Programs\\antigravity', arguments: '--user-data-dir="C:\\工作空间\\配置"', iconLocation: 'C:\\Users\\测试用户\\Programs\\antigravity\\Antigravity.exe', extraData }));
      fs.writeFileSync(noArgsLnkPath, buildLnk({ isUnicode: true, localBasePath: 'C:\\Programs\\antigravity\\Antigravity.exe', workingDir: 'C:\\Programs\\antigravity', iconLocation: 'C:\\Programs\\antigravity\\Antigravity.exe', extraData }));
      fs.writeFileSync(ansiLnkPath, buildLnk({ isUnicode: false, linkInfoUnicode: false, localBasePath: 'C:\\Apps\\antigravity\\Antigravity.exe', name: 'Antigravity', workingDir: 'C:\\Apps\\antigravity', iconLocation: 'C:\\Apps\\antigravity\\Antigravity.exe', extraData }));

      const probeCs = path.join(tmpDir, 'LnkProbe.cs');
      const probeExe = path.join(tmpDir, 'lnk-probe.exe');
      fs.writeFileSync(probeCs, [
        'using System; using System.Collections.Generic; using System.IO; using System.Threading.Tasks; using AgyClaudeStyle;',
        'class LnkProbe {',
        '  static bool SameBytes(byte[] a, byte[] b) { if (a.Length != b.Length) return false; for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false; return true; }',
        '  static bool EndsWithBytes(byte[] buf, int off, byte[] tail) { if (buf.Length - off != tail.Length) return false; for (int i = 0; i < tail.Length; i++) if (buf[off + i] != tail[i]) return false; return true; }',
        '  static void Main(string[] args) {',
        '    Console.OutputEncoding = System.Text.Encoding.UTF8;',
        '    byte[] origUni = File.ReadAllBytes(args[0]); WindowsLnkInfo u1 = WindowsLnkCodec.ParseBuffer(origUni, args[0]);',
        '    byte[] extra = new byte[origUni.Length - u1.ExtraDataStart]; Buffer.BlockCopy(origUni, u1.ExtraDataStart, extra, 0, extra.Length);',
        '    byte[] uPatched = WindowsLnkCodec.UpdateArguments(origUni, u1.Arguments + " --remote-debugging-port=0"); WindowsLnkInfo u2 = WindowsLnkCodec.ParseBuffer(uPatched, args[0]);',
        '    byte[] uRestored = WindowsLnkCodec.UpdateArguments(uPatched, u1.Arguments);',
        '    byte[] origNoArgs = File.ReadAllBytes(args[1]); byte[] naPatched = WindowsLnkCodec.UpdateArguments(origNoArgs, "--remote-debugging-port=0"); WindowsLnkInfo na2 = WindowsLnkCodec.ParseBuffer(naPatched, args[1]); byte[] naRestored = WindowsLnkCodec.UpdateArguments(naPatched, "");',
        '    byte[] origAnsi = File.ReadAllBytes(args[2]); byte[] ansiAscii = WindowsLnkCodec.UpdateArguments(origAnsi, "--remote-debugging-port=0"); WindowsLnkInfo aa = WindowsLnkCodec.ParseBuffer(ansiAscii, args[2]);',
        '    byte[] ansiCn = WindowsLnkCodec.UpdateArguments(origAnsi, "--tag=\\"中文\\" --remote-debugging-port=0"); WindowsLnkInfo ac = WindowsLnkCodec.ParseBuffer(ansiCn, args[2]);',
        '    bool rejectedShort = false; try { WindowsLnkCodec.ParseBuffer(new byte[32]); } catch (InvalidDataException) { rejectedShort = true; }',
        '    bool rejectedBadHdr = false; try { WindowsLnkCodec.ParseBuffer(new byte[80]); } catch (InvalidDataException) { rejectedBadHdr = true; }',
        '    Task.Run(() => WindowsLnkCodec.SaveNewShortcut(args[3], args[4], "--watch --lang en", Path.GetDirectoryName(args[4]), "Obsidian Prism test")).GetAwaiter().GetResult();',
        '    WindowsLnkInfo created1 = WindowsLnkCodec.ReadFile(args[3]); byte[] createdOrigBytes = File.ReadAllBytes(args[3]);',
        '    WindowsLnkCodec.WriteArguments(args[3], "--watch --lang en --remote-debugging-port=0"); WindowsLnkInfo created2 = WindowsLnkCodec.ReadFile(args[3]);',
        '    WindowsLnkCodec.WriteArguments(args[3], "--watch --lang en"); byte[] createdRestoredBytes = File.ReadAllBytes(args[3]);',
        '    var res = new Dictionary<string, object>(StringComparer.Ordinal) { { "u1Target", u1.TargetPath }, { "u1Args", u1.Arguments }, { "u1Work", u1.WorkingDir }, { "u2Args", u2.Arguments }, { "u2ExtraIntact", EndsWithBytes(uPatched, u2.ExtraDataStart, extra) }, { "uRoundTripExact", SameBytes(origUni, uRestored) }, { "naHasArgs", na2.HasArguments }, { "naArgs", na2.Arguments }, { "naRoundTripExact", SameBytes(origNoArgs, naRestored) }, { "ansiAsciiUni", aa.IsUnicode }, { "ansiAsciiArgs", aa.Arguments }, { "ansiCnUni", ac.IsUnicode }, { "ansiCnArgs", ac.Arguments }, { "ansiCnName", ac.Name }, { "ansiCnWork", ac.WorkingDir }, { "ansiCnExtraIntact", EndsWithBytes(ansiCn, ac.ExtraDataStart, extra) }, { "rejectedShort", rejectedShort }, { "rejectedBadHdr", rejectedBadHdr }, { "createdTarget", created1.TargetPath }, { "createdArgs", created1.Arguments }, { "createdWork", created1.WorkingDir }, { "createdName", created1.Name }, { "createdPatchedArgs", created2.Arguments }, { "createdRoundTripExact", SameBytes(createdOrigBytes, createdRestoredBytes) } };',
        '    Console.Write(MiniJson.Stringify(res, false));',
        '  } }',
      ].join('\n'), 'utf8');
      execFileSync(csc, ['/nologo', '/utf8output', '/codepage:65001', '/warnaserror', '/target:exe', `/out:${probeExe}`, '/r:System.dll', '/r:System.Core.dll', '/r:System.Net.Http.dll', path.join(ROOT, 'installer', 'common', 'MiniJson.cs'), path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), probeCs], { stdio: 'pipe' });
      const out = JSON.parse(execFileSync(probeExe, [uniLnkPath, noArgsLnkPath, ansiLnkPath, createdLnkPath, fakeExePath], { encoding: 'utf8' }));
      assert.equal(out.u1Target, 'C:\\Users\\测试用户\\Programs\\antigravity\\Antigravity.exe');
      assert.equal(out.uRoundTripExact, true);
      assert.equal(out.naRoundTripExact, true);
      assert.equal(out.ansiAsciiUni, false);
      assert.equal(out.ansiCnUni, true);
      assert.equal(out.ansiCnExtraIntact, true);
      assert.equal(out.rejectedShort, true);
      assert.equal(out.rejectedBadHdr, true);
      assert.equal(out.createdRoundTripExact, true);
      const nodeParsed = cdp.readWindowsLnkFileSync(createdLnkPath);
      assert.equal(nodeParsed.targetPath.toLowerCase(), fs.realpathSync.native(fakeExePath).toLowerCase());
      assert.equal(nodeParsed.arguments, '--watch --lang en');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
);

test(
  'Windows C# setup Program.cs compiles with /warnaserror and ResolveSameVolumeMoveTarget handles same-volume & cross-volume self-delete',
  { skip: process.platform !== 'win32' ? 'Windows-only C# setup self-delete probe' : false },
  () => {
    const winDir = process.env.WINDIR || 'C:\\Windows';
    const csc = [
      path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
      path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
    ].find((p) => fs.existsSync(p));
    assert.ok(csc);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-prism-selfdel-probe-'));
    try {
      const parentDir = path.join(tmpDir, 'parent-vol');
      const installDir = path.join(parentDir, 'obsidian-prism');
      const fakeTempSame = path.join(tmpDir, 'temp-same');
      fs.mkdirSync(installDir, { recursive: true });
      fs.mkdirSync(fakeTempSame, { recursive: true });
      const fakeSelf = path.join(installDir, 'obsidian-prism-installer.exe');
      fs.writeFileSync(fakeSelf, 'stub', 'utf8');
      const selfRoot = path.parse(tmpDir).root.toUpperCase();
      const fakeCrossTemp = selfRoot.startsWith('Z:') ? 'Y:\\NonExistentCrossTemp' : 'Z:\\NonExistentCrossTemp';

      const probeCs = path.join(tmpDir, 'SelfDelProbe.cs');
      const probeExe = path.join(tmpDir, 'selfdel-probe.exe');
      fs.writeFileSync(probeCs, [
        'using System; using System.Collections.Generic; using AgyClaudeStyle; using AgyClaudeStyle.Installer;',
        'class SelfDelProbe {',
        '  static void Main(string[] args) {',
        '    Console.OutputEncoding = System.Text.Encoding.UTF8;',
        '    var res = new Dictionary<string, object>(StringComparer.Ordinal) { { "sameTarget", InstallerCore.ResolveSameVolumeMoveTarget(args[0], args[1], args[2]) ?? "" }, { "crossTarget", InstallerCore.ResolveSameVolumeMoveTarget(args[0], args[1], args[3]) ?? "" } };',
        '    Console.Write(MiniJson.Stringify(res, false));',
        '  } }',
      ].join('\n'), 'utf8');
      execFileSync(csc, ['/nologo', '/utf8output', '/codepage:65001', '/warnaserror', '/target:exe', '/main:SelfDelProbe', `/out:${probeExe}`, '/r:System.dll', '/r:System.Core.dll', '/r:System.Drawing.dll', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll', '/r:System.Net.Http.dll', '/r:System.Windows.Forms.dll', path.join(ROOT, 'installer', 'common', 'MiniJson.cs'), path.join(ROOT, 'installer', 'common', 'CdpClient.cs'), path.join(ROOT, 'installer', 'common', 'InstallManifest.cs'), path.join(ROOT, 'installer', 'setup', 'Program.cs'), probeCs], { stdio: 'pipe' });
      const out = JSON.parse(execFileSync(probeExe, [fakeSelf, installDir, fakeTempSame, fakeCrossTemp], { encoding: 'utf8' }));
      assert.equal(fs.realpathSync.native(path.dirname(out.sameTarget)).toLowerCase(), fs.realpathSync.native(fakeTempSame).toLowerCase());
      assert.ok(path.basename(out.sameTarget).startsWith('obsidian-prism-removed-') && out.sameTarget.endsWith('.tmp'));
      assert.equal(fs.realpathSync.native(path.dirname(out.crossTarget)).toLowerCase(), fs.realpathSync.native(parentDir).toLowerCase());
      assert.ok(path.basename(out.crossTarget).startsWith('.obsidian-prism-removed-') && out.crossTarget.endsWith('.tmp'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
);

// ============================================================================
// Section 2: Sidecar Hardening (UNC/NT-Device, CSP, Sandbox, UpdateService, inject.js)
// ============================================================================

test('Sidecar Security 1: omni-server UNC/NT-device/mixed-slash blocking, net-guard IPv4, Host header 403, sensitive/exec blocks, /stream vs /sandbox CSP & retired sidebar-studio', async (t) => {
  assert.equal(fs.existsSync(path.join(ROOT, 'vendor', 'sidebar-studio')), false);
  assert.equal(isBlockedCloudOrUnspecifiedIpv4(169, 254, 169, 254), true);
  assert.equal(isPrivateOrLoopbackIpv4(127, 0, 0, 1), true);
  assert.equal(isPrivateOrLoopbackIpv4(8, 8, 8, 8), false);

  const blockedUncCases = [
    '\\\\?\\GLOBAL\\UNC\\evil.local\\share\\a.txt',
    '//?/GLOBAL/UNC/evil.local/share/a.txt',
    '\\\\?\\GLOBAL\\GLOBAL\\UNC\\evil.local\\share\\a.txt',
    '\\\\?\\GLOBALROOT\\Device\\Mup\\evil.local\\share\\a.txt',
    '//?/GLOBALROOT/Device/Mup/198.51.100.9/share/a.txt',
    '\\\\?\\GLOBALROOT\\Device\\LanmanRedirector\\evil.invalid\\share\\a.txt',
    '\\\\?\\GLOBALROOT\\Device\\WebDavRedirector\\evil.invalid\\share\\a.txt',
    '\\\\?\\GLOBALROOT\\Device\\Mup\\;LanmanRedirector\\;Z:0\\evil.invalid\\share',
    '//?/GLOBALROOT/Device/LanmanRedirector/evil.invalid/share/a.txt',
    '\\\\.\\UNC\\evil.local\\share\\a.txt',
    '\\\\.\\Device\\Mup\\evil.invalid\\share',
    '\\\\.\\pipe\\malicious',
    '/\\evil.invalid\\share\\a.txt',
    '\\/evil.invalid/share/a.txt',
    '/\\?\\GLOBALROOT\\Device\\LanmanRedirector\\evil.invalid\\share',
    'file:///\\evil.invalid\\share\\a.txt',
  ];
  for (const p of blockedUncCases) assert.equal(isBlockedUncPath(p), true, `Expected UNC/NT device blocked: ${p}`);

  const allowedLocalCases = [
    '\\\\?\\GLOBAL\\UNC\\localhost\\share\\a.txt',
    '\\\\?\\GLOBAL\\UNC\\127.0.0.1\\share\\a.txt',
    '\\\\?\\GLOBAL\\UNC\\wsl.localhost\\Ubuntu\\home\\a.txt',
    '\\\\?\\GLOBAL\\UNC\\wsl$\\Ubuntu\\home\\a.txt',
    '\\\\?\\UNC\\localhost\\share\\a.txt',
    '\\\\?\\C:\\Users\\demo\\notes.md',
    'C:\\Users\\demo\\notes.md',
  ];
  for (const p of allowedLocalCases) assert.equal(isBlockedUncPath(p), false, `Expected local/WSL path allowed: ${p}`);

  const tmpDir = makeTempDir('ag-prism-sec-omni-');
  const revealedHooks = [];
  const server = new OmniServer({ rootDir: tmpDir, execHooks: { revealInFolder: async (p, meta) => { revealedHooks.push({ p, meta }); } } });
  t.after(async () => {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const info = await server.start();

  for (const name of ['.envrc', '.pgpass', '.bash_history', 'ConsoleHost_history.txt', 'hosts.yml', 'logins.json', 'key4.db', 'obsidian-prism-sidebar.json']) {
    const f = path.join(tmpDir, name);
    fs.writeFileSync(f, 'secret-data\n', 'utf8');
    assert.equal(isSensitiveFilePath(f), true);
    const rpcRes = await server.handleRpcAction('readTextSlice', { path: f });
    assert.equal(rpcRes.ok, false);
    assert.equal(rpcRes.status, 403);
  }

  for (const ext of ['.psm1', '.psd1', '.ws', '.sct', '.chm', '.iso', '.img', '.vhd', '.vhdx', '.inf']) {
    const f = path.join(tmpDir, `payload${ext}`);
    fs.writeFileSync(f, 'stub', 'utf8');
    const res = await server.handleRpcAction('openExternal', { target: f });
    assert.equal(res.ok, false);
    assert.equal(res.blocked, true);
  }
  assert.equal((await server.handleRpcAction('openExternal', { target: '\\\\?\\GLOBAL\\UNC\\attacker.invalid\\x\\a.txt' })).blocked, true);
  assert.equal((await server.handleRpcAction('openExternal', { target: 'javascript:alert(1)' })).blocked, true);

  assert.equal(server._isValidHostHeader({ headers: {} }), false);
  assert.equal(server._isValidHostHeader({ headers: { host: '' } }), false);
  assert.equal(server._isValidHostHeader({ headers: { host: '   ' } }), false);
  assert.equal(server._isValidHostHeader({ headers: { host: `127.0.0.1:${info.port}` } }), true);
  assert.match(await sendRawHttp10NoHost(info.port, `/health?token=${info.token}`), /^HTTP\/1\.1 403\b/);

  const safeFile = path.join(tmpDir, 'readme.md');
  fs.writeFileSync(safeFile, '# ok\n', 'utf8');
  const revOk = await server.handleRpcAction('revealInFolder', { path: safeFile });
  assert.equal(revOk.ok, true);
  assert.equal(revOk.absPath, safeFile);
  assert.equal(revealedHooks.length, 1);
  assert.equal((await server.handleRpcAction('revealInFolder', { path: '\\\\?\\GLOBALROOT\\Device\\Mup\\evil.invalid\\share\\a.txt' })).ok, false);

  const httpGet = (urlStr) => new Promise((resolve, reject) => {
    http.get(urlStr, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    }).on('error', reject);
  });
  const expectedCsp = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  for (const [name, content] of [
    ['page.html', '<html><body><script>alert(1)</script></body></html>'],
    ['page.htm', '<html><body>htm</body></html>'],
    ['page.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body>xhtml</body></html>'],
    ['vec.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
  ]) {
    const f = path.join(tmpDir, name);
    fs.writeFileSync(f, content, 'utf8');
    const r = await httpGet(`${info.baseUrl}/stream?token=${info.token}&path=${encodeURIComponent(f)}`);
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['content-security-policy'], expectedCsp);
  }
  const pdfFile = path.join(tmpDir, 'sample.pdf');
  fs.writeFileSync(pdfFile, '%PDF-1.4\n%%EOF\n', 'utf8');
  const pdfRes = await httpGet(`${info.baseUrl}/stream?token=${info.token}&path=${encodeURIComponent(pdfFile)}`);
  assert.equal(pdfRes.statusCode, 200);
  assert.equal(pdfRes.headers['content-security-policy'], undefined);

  const initResp = await httpGet(`${info.baseUrl}/sandbox-init?token=${info.token}&path=${encodeURIComponent(path.join(tmpDir, 'page.html'))}`);
  assert.equal(initResp.statusCode, 200);
  const sbResp = await httpGet(JSON.parse(initResp.body).sandboxUrl);
  assert.equal(sbResp.statusCode, 200);
  assert.equal(sbResp.headers['content-security-policy'], "sandbox allow-scripts; connect-src 'none'; form-action 'none'; navigate-to 'none'");
});

test('Sidecar Security 2: workbench-page /sandbox-init failure handling, CSS image-set strip, SVG raster cap, audio AbortSignal & kind=pdf anti-bypass', async () => {
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);
  try {
    {
      const fetchedUrls = [];
      const scriptSrc = extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'html', path: '/tmp/untrusted.html', baseUrl: 'http://127.0.0.1:43210', token: 'tok-test', lang: 'zh-CN' }));
      const { win, stage } = createWorkbenchMockDom({
        fetchImpl: async (url) => {
          const s = String(url); fetchedUrls.push(s);
          if (s.includes('/meta')) return { ok: true, status: 200, json: async () => ({ ok: true, kind: 'html', size: 64, mime: 'text/html', textSlice: '<h1>sandbox</h1>' }) };
          if (s.includes('/sandbox-init')) return { ok: false, status: 500, json: async () => ({ ok: false, error: 'sandbox init failed' }) };
          throw new Error(`Unexpected: ${s}`);
        },
      });
      vm.runInNewContext(scriptSrc, win, { filename: 'wb-500.js' });
      await flushAsync(40);
      assert.ok(fetchedUrls.some((u) => u.includes('/sandbox-init')) && !fetchedUrls.some((u) => u.includes('/stream')));
      const wrap = stage.querySelector('.wb-sandbox-frame-wrap');
      assert.equal(wrap.querySelector('.wb-empty')?.textContent, '加载失败');
      assert.equal(wrap.querySelector('iframe'), null);
    }

    {
      const fetchedUrls = [];
      const scriptSrc = extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'html', path: '/tmp/offline.html', baseUrl: 'http://127.0.0.1:43210', token: 'tok-test', lang: 'en' }));
      const { win, stage } = createWorkbenchMockDom({
        fetchImpl: async (url) => {
          const s = String(url); fetchedUrls.push(s);
          if (s.includes('/meta')) return { ok: true, status: 200, json: async () => ({ ok: true, kind: 'html', size: 32, mime: 'text/html', textSlice: '<p>x</p>' }) };
          if (s.includes('/sandbox-init')) throw new Error('ECONNRESET');
          throw new Error(`Unexpected: ${s}`);
        },
      });
      vm.runInNewContext(scriptSrc, win, { filename: 'wb-rej.js' });
      await flushAsync(40);
      assert.equal(fetchedUrls.some((u) => u.includes('/stream')), false);
      assert.equal(stage.querySelector('.wb-sandbox-frame-wrap')?.querySelector('.wb-empty')?.textContent, 'Failed to load file');
    }

    {
      const hugeSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="20000" height="20000" viewBox="0 0 20000 20000"><defs><linearGradient id="safeGrad"><stop offset="0%" stop-color="#000"/></linearGradient></defs><rect width="100" height="100" style="fill: url(#safeGrad); background-image: image-set(url(\'https://evil.invalid/a.png\') 1x); mask-image: -webkit-image-set(\'https://evil.invalid/b.png\' 1x)"/></svg>';
      const scriptSrc = extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'svg', rawContent: hugeSvg, name: 'huge.svg', lang: 'en' }));
      const { win, stage, tools, createdCanvases } = createWorkbenchMockDom({ fetchImpl: async () => ({ ok: false, status: 404 }) });
      vm.runInNewContext(scriptSrc, win, { filename: 'wb-svg.js' });
      await flushAsync(30);
      const styleStr = String(stage.querySelector('rect')?.getAttribute('style') || '');
      assert.ok(styleStr.includes('url(#safeGrad)') && !/image-set\(/i.test(styleStr));
      tools.querySelectorAll('button').find((b) => /2x\s*PNG/i.test(b.textContent)).click();
      await flushAsync(30);
      const c = createdCanvases.find((x) => x.width > 0 && x.height > 0);
      assert.equal(c.width, 5792);
      assert.equal(c.height, 5792);
      assert.ok(c.width * c.height <= 33554432);
    }

    {
      let capturedSignal = null;
      const scriptSrc = extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'audio', path: '/tmp/clip.mp3', baseUrl: 'http://127.0.0.1:43210', token: 'tok-audio', lang: 'en' }));
      const { win } = createWorkbenchMockDom({
        fetchImpl: (url, init) => {
          const s = String(url);
          if (s.includes('/meta')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, kind: 'audio', size: 4096, mime: 'audio/mpeg' }) });
          if (s.includes('/stream')) { capturedSignal = init?.signal || null; return new Promise(() => {}); }
          return Promise.resolve({ ok: false, status: 404 });
        },
      });
      win.AudioContext = class { decodeAudioData() { return new Promise(() => {}); } close() { return Promise.resolve(); } };
      vm.runInNewContext(scriptSrc, win, { filename: 'wb-audio.js' });
      await flushAsync(30);
      assert.ok(capturedSignal && capturedSignal.aborted === false);
      win.location.hash = '#raw=' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>');
      win.dispatchEvent('hashchange');
      await flushAsync(30);
      assert.equal(capturedSignal.aborted, true);
    }

    {
      const fetchedHtml = [];
      const domHtml = createWorkbenchMockDom({
        fetchImpl: async (url) => {
          const s = String(url); fetchedHtml.push(s);
          if (s.includes('/meta')) return { ok: true, status: 200, json: async () => ({ ok: true, kind: 'html', size: 64, mime: 'text/html', textSlice: '<script>steal()</script>' }) };
          if (s.includes('/sandbox-init')) return { ok: true, status: 200, json: async () => ({ ok: true, url: 'http://127.0.0.1:43210/sandbox/scoped/m1/evil.html' }) };
          throw new Error(`Unexpected: ${s}`);
        },
      });
      vm.runInNewContext(extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'pdf', path: '/tmp/evil.html', baseUrl: 'http://127.0.0.1:43210', token: 'tok', lang: 'en' })), domHtml.win);
      await flushAsync(40);
      assert.equal(domHtml.stage.querySelector('.wb-pdf-frame'), null);
      assert.ok(String(domHtml.stage.querySelector('.wb-sandbox-frame')?.getAttribute('sandbox') || '').includes('allow-scripts'));
      assert.ok(fetchedHtml.some((u) => u.includes('/sandbox-init')));

      const domSvg = createWorkbenchMockDom({
        fetchImpl: async (url) => String(url).includes('/meta') ? { ok: true, status: 200, json: async () => ({ ok: true, kind: 'svg', size: 80, mime: 'image/svg+xml', textSlice: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><circle r="5"/></svg>' }) } : { ok: false, status: 404 },
      });
      vm.runInNewContext(extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'pdf', path: '/tmp/evil.svg', baseUrl: 'http://127.0.0.1:43210', token: 'tok', lang: 'en' })), domSvg.win);
      await flushAsync(40);
      assert.equal(domSvg.stage.querySelector('.wb-pdf-frame'), null);
      assert.equal(domSvg.stage.querySelector('script'), null);
      assert.ok(domSvg.stage.querySelector('circle'));

      const domErr = createWorkbenchMockDom({ fetchImpl: async () => { throw new Error('network error'); } });
      vm.runInNewContext(extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'pdf', path: '/tmp/offline-evil.html', baseUrl: 'http://127.0.0.1:43210', token: 'tok', lang: 'en' })), domErr.win);
      await flushAsync(40);
      assert.equal(domErr.stage.querySelector('.wb-pdf-frame'), null);

      const domPdf = createWorkbenchMockDom({
        fetchImpl: async (url) => String(url).includes('/meta') ? { ok: true, status: 200, json: async () => ({ ok: true, kind: 'pdf', size: 1024, mime: 'application/pdf' }) } : { ok: false, status: 404 },
      });
      vm.runInNewContext(extractInlineWorkbenchScript(renderWorkbenchHtml({ kind: 'pdf', path: '/tmp/spec.pdf', baseUrl: 'http://127.0.0.1:43210', token: 'tok', lang: 'en' })), domPdf.win);
      await flushAsync(40);
      assert.ok(String(domPdf.stage.querySelector('.wb-pdf-frame')?.src || '').includes('/stream'));
    }

    assert.equal(unhandled.length, 0, `Unexpected unhandledRejection: ${unhandled[0]}`);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('Sidecar Security 3: UpdateService in-memory SHA-256 verification, body cancellation, case-insensitive SHA256SUMS, spawn error guard & Win32 System32 cwd', async (t) => {
  const tmpRoot = makeTempDir('ag-prism-sec-upd-');
  t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
  const mkRelease = (assets, tag = 'v1.0.6') => ({
    ok: true, status: 200, headers: new Map(),
    json: async () => ([{ tag_name: tag, draft: false, prerelease: false, html_url: `https://github.com/OyatsuSuki/obsidian-prism/releases/tag/${tag}`, assets }]),
  });

  const badBuf = Buffer.from('tampered-installer-binary');
  const svcBad = new UpdateService({
    currentVersion: '1.0.5', platform: 'win32', tmpRoot,
    fetchFn: async (url) => String(url) === RELEASES_LIST_API
      ? mkRelease([{ name: 'obsidian-prism-installer.exe', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.6/obsidian-prism-installer.exe', digest: `sha256:${'a'.repeat(64)}` }])
      : { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => badBuf.buffer.slice(badBuf.byteOffset, badBuf.byteOffset + badBuf.byteLength) },
    spawnFn: () => { throw new Error('spawnFn must NEVER run on sha256_mismatch'); },
  });
  assert.equal((await svcBad.applyReleaseUpdate({ confirm: true })).error, 'sha256_mismatch');
  assert.deepEqual(fs.readdirSync(tmpRoot), []);

  let shaCanceled = false;
  const svcShaErr = new UpdateService({
    currentVersion: '1.0.5', platform: 'win32', tmpRoot,
    fetchFn: async (url) => String(url) === RELEASES_LIST_API
      ? mkRelease([
          { name: 'obsidian-prism-installer.exe', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.6/obsidian-prism-installer.exe' },
          { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.6/SHA256SUMS.txt' },
        ])
      : { ok: false, status: 503, headers: new Map(), body: { cancel: async () => { shaCanceled = true; } } },
  });
  assert.equal((await svcShaErr.applyReleaseUpdate({ confirm: true })).error, 'sha256sums_http_503');
  assert.equal(shaCanceled, true);

  let dlCanceled = false;
  const svcDlErr = new UpdateService({
    currentVersion: '1.0.5', platform: 'win32', tmpRoot,
    fetchFn: async (url) => String(url) === RELEASES_LIST_API
      ? mkRelease([{ name: 'obsidian-prism-installer.exe', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.6/obsidian-prism-installer.exe', digest: `sha256:${'b'.repeat(64)}` }])
      : { ok: false, status: 502, headers: new Map(), body: { cancel: async () => { dlCanceled = true; } } },
  });
  assert.equal((await svcDlErr.applyReleaseUpdate({ confirm: true })).error, 'download_http_502');
  assert.equal(dlCanceled, true);

  const goodPayload = Buffer.from('MZ-valid-installer-payload');
  const goodSha = crypto.createHash('sha256').update(goodPayload).digest('hex');
  const fakeChild = new EventEmitter();
  fakeChild.unref = () => {};
  let spawnedExe = '';
  let capturedSpawnOpts = null;
  const svcOk = new UpdateService({
    currentVersion: '1.0.5', platform: 'win32', tmpRoot,
    fetchFn: async (url) => {
      const s = String(url);
      if (s === RELEASES_LIST_API) {
        return mkRelease([
          { name: 'obsidian-prism-installer.exe', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.6/obsidian-prism-installer.exe' },
          { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/OyatsuSuki/obsidian-prism/releases/download/v1.0.6/SHA256SUMS.txt' },
        ]);
      }
      const buf = s.includes('SHA256SUMS.txt') ? Buffer.from(`${goodSha.toUpperCase()}  OBSIDIAN-PRISM-INSTALLER.EXE\n`, 'utf8') : goodPayload;
      return { ok: true, status: 200, headers: new Map(), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
    },
    spawnFn: (exe, _args, opts) => { spawnedExe = exe; capturedSpawnOpts = opts; return fakeChild; },
  });
  const okRes = await svcOk.applyReleaseUpdate({ confirm: true });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.sha256Verified, true);
  assert.equal(okRes.sha256, goodSha);
  assert.ok(spawnedExe.endsWith('obsidian-prism-installer.exe'));
  assert.ok(fakeChild.listenerCount('error') >= 1);
  assert.doesNotThrow(() => fakeChild.emit('error', new Error('simulated spawn ENOENT')));
  assert.equal(capturedSpawnOpts?.cwd, path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'));
});

test('Sidecar Security 4: inject.js isolates injectOnce errors, preserves Channel 5, enforces fail-closed mainFrame context & hot-reloads on fs.watch', async () => {
  const injectSrc = fs.readFileSync(path.join(ROOT, 'inject.js'), 'utf8');
  function loadInjectHarness({ initialConfig, pages, connectHandler, watchMode = false }) {
    let configState = { ...initialConfig };
    const writtenFiles = new Map();
    const watchers = [];
    const intervals = [];
    const mockFs = {
      writeFileSync(p, data) { writtenFiles.set(String(p), String(data)); if (String(p) === '/mock/config.json') configState = JSON.parse(String(data)); },
      appendFileSync() {},
      readFileSync(p) { if (writtenFiles.has(String(p))) return writtenFiles.get(String(p)); throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
      unlinkSync() {},
      watch(_dir, _opts, cb) { const w = { cb, close() {} }; watchers.push(w); return w; },
    };
    const mockCdp = {
      PORT_FILE: '/mock/port', PID_FILE: '/mock/pid', CONFIG_FILE: '/mock/config.json',
      SETTING_BINDING: '__agPrismSetSetting', LEGACY_SETTING_BINDING: '__agPrismLegacySet',
      OMNI_BINDING: '__agPrismOmniCall', SIDEBAR_BINDING: '__agPrismSidebarCall',
      validateConfigEntry: () => true, reconcileConfigAliases: (p) => p, isEligibleTarget: () => true,
      readConfig: () => ({ ...configState }),
      writeConfig: (next) => { configState = { ...next }; writtenFiles.set('/mock/config.json', JSON.stringify(next, null, 2) + '\n'); },
      readPidFromLockFile: () => null, isExpectedDaemonProcess: () => false, readPort: () => 9222,
      listPages: async () => pages, CdpSession: { connect: connectHandler },
      buildInjectExpression: () => '/*MAIN_EXPR*/', buildConfigRefreshExpression: () => '/*FAST_REFRESH_EXPR*/',
      buildOmniClientExpression: () => '/*OMNI_EXPR*/', buildSidebarStudioExpression: () => '/*SIDEBAR_EXPR*/',
      shouldEnableHostI18n: () => false, buildHostI18nExpression: () => '', HOST_I18N_REMOVE_EXPRESSION: '/*HOST_I18N_REMOVE*/',
      shouldEnableThought: (cfg) => Boolean(cfg?.thoughtTranslate && cfg.thoughtTranslate !== 'off'),
      buildThoughtExpression: () => '/*THOUGHT_EXPR*/', THOUGHT_REMOVE_EXPRESSION: '/*THOUGHT_REMOVE_EXPR*/',
    };
    const mockProcess = new EventEmitter();
    mockProcess.argv = watchMode ? ['node', 'inject.js', '--watch'] : ['node', 'inject.js'];
    mockProcess.pid = 424242;
    mockProcess.kill = () => { throw new Error('ESRCH'); };
    mockProcess.exit = (code) => { throw new Error(`process.exit(${code})`); };
    const moduleObj = { exports: {} };
    const reqFn = (spec) => {
      if (spec === 'fs') return mockFs;
      if (spec === 'path') return path;
      if (spec === './cdp') return mockCdp;
      if (spec === 'node:crypto') return crypto;
      if (spec === './src/utils/pid-file.cjs') return { lockPidFile: () => () => {}, readPidRecord: () => null };
      if (spec === './src/utils/fs-atomic.cjs') return { writeFileAtomicSync: mockFs.writeFileSync };
      throw new Error('Unexpected: ' + spec);
    };
    reqFn.cache = {}; reqFn.resolve = (s) => s; reqFn.main = {};
    vm.runInNewContext(injectSrc, {
      require: reqFn, module: moduleObj, exports: moduleObj.exports, __dirname: ROOT, __filename: path.join(ROOT, 'inject.js'),
      process: mockProcess, console: { log() {}, error() {}, warn() {} }, Buffer, setTimeout, clearTimeout,
      setInterval: (fn, ms) => { const id = { fn, ms }; intervals.push(id); return id; }, clearInterval() {},
    }, { filename: 'inject.js' });
    return { exports: moduleObj.exports, getConfig: () => ({ ...configState }), setConfig: (p) => { configState = { ...configState, ...p }; }, watchers, intervals };
  }
  function createFakeCdpSession({ mainFrameId = 'main-frame-1' } = {}) {
    const handlers = new Map(); const sent = []; const evaluated = []; let closed = false; let nextScriptId = 1;
    return {
      get closed() { return closed; }, onClose: null, sent, evaluated,
      on(ev, fn) { if (!handlers.has(ev)) handlers.set(ev, []); handlers.get(ev).push(fn); },
      async emitEvent(ev, params) { for (const fn of [...(handlers.get(ev) || [])]) await fn(params); },
      async send(method, params) {
        sent.push({ method, params });
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: mainFrameId } } };
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: `script-${nextScriptId++}` };
        return {};
      },
      async evaluate(expression) {
        evaluated.push(expression);
        if (expression === '/*MAIN_EXPR*/') return { version: '1.0.7', status: 'ok' };
        if (expression === '/*FAST_REFRESH_EXPR*/') return { refreshed: true, skippedStale: false };
        return { ok: true };
      },
      close() { closed = true; },
    };
  }

  const goodSession = createFakeCdpSession();
  const h1 = loadInjectHarness({
    initialConfig: { sidebarStudio: 'off', thoughtTranslate: 'on' },
    pages: [{ id: 'bad', title: 'Bad', webSocketDebuggerUrl: 'ws://bad' }, { id: 'good', title: 'Good', webSocketDebuggerUrl: 'ws://good' }],
    connectHandler: async (wsUrl) => { if (wsUrl === 'ws://bad') throw new Error('ECONNREFUSED'); return goodSession; },
  });
  await h1.exports.injectOnce();
  assert.ok(goodSession.evaluated.includes('/*MAIN_EXPR*/') && goodSession.evaluated.includes('/*THOUGHT_EXPR*/') && goodSession.closed);

  const offSession = createFakeCdpSession();
  await loadInjectHarness({ initialConfig: { sidebarStudio: 'off', thoughtTranslate: 'off' }, pages: [{ id: 'w2', title: 'Off', webSocketDebuggerUrl: 'ws://off' }], connectHandler: async () => offSession }).exports.injectOnce();
  assert.ok(offSession.evaluated.includes('/*THOUGHT_REMOVE_EXPR*/'));

  const s1 = createFakeCdpSession({ mainFrameId: 'main-frame-1' });
  const s2 = createFakeCdpSession({ mainFrameId: 'main-frame-2' });
  const activePages = [{ id: 'win-1', title: 'Primary', webSocketDebuggerUrl: 'ws://win-1' }];
  const hw = loadInjectHarness({
    initialConfig: { palette: 'obsidian', thoughtTranslate: 'off' }, pages: activePages, watchMode: true,
    connectHandler: async (wsUrl) => (wsUrl === 'ws://win-1' ? s1 : s2),
  });
  await hw.exports.watch();
  assert.equal(s1.sent.some((c) => c.method === 'Runtime.addBinding' && c.params?.name === '__agPrismSidebarCall'), false);

  await s1.emitEvent('Runtime.bindingCalled', { name: '__agPrismSetSetting', payload: JSON.stringify({ key: 'palette', value: 'warm' }), executionContextId: 999 });
  await s1.emitEvent('Runtime.executionContextCreated', { context: { id: 2, auxData: { frameId: 'main-frame-1', type: 'default' } } });
  await s1.emitEvent('Runtime.bindingCalled', { name: '__agPrismSetSetting', payload: JSON.stringify({ key: 'palette', value: 'warm' }), executionContextId: 2 });
  await s1.emitEvent('Runtime.executionContextCreated', { context: { id: 3, auxData: { frameId: 'sub-frame-evil', isDefault: true, type: 'default' } } });
  await s1.emitEvent('Runtime.bindingCalled', { name: '__agPrismSetSetting', payload: JSON.stringify({ key: 'palette', value: 'warm' }), executionContextId: 3 });
  await s1.emitEvent('Runtime.executionContextCreated', { context: { id: 4, auxData: { frameId: 'main-frame-1', isDefault: true, type: 'isolated' } } });
  await s1.emitEvent('Runtime.bindingCalled', { name: '__agPrismSetSetting', payload: JSON.stringify({ key: 'palette', value: 'warm' }), executionContextId: 4 });
  assert.equal(hw.getConfig().palette, 'obsidian');

  await s1.emitEvent('Runtime.executionContextCreated', { context: { id: 10, auxData: { frameId: 'main-frame-1', isDefault: true, type: 'default' } } });
  await s1.emitEvent('Runtime.bindingCalled', { name: '__agPrismSetSetting', payload: JSON.stringify({ key: 'palette', value: 'warm' }), executionContextId: 10 });
  assert.equal(hw.getConfig().palette, 'warm');
  await s1.emitEvent('Runtime.bindingCalled', { name: '__agPrismSetSetting', payload: JSON.stringify({ key: 'thoughtTranslate', value: 'machine' }), executionContextId: 10 });
  assert.ok(s1.evaluated.includes('/*THOUGHT_EXPR*/'));

  hw.setConfig({ thoughtTranslate: 'off' });
  activePages.push({ id: 'win-2', title: 'Second', webSocketDebuggerUrl: 'ws://win-2' });
  await hw.intervals[0].fn();
  assert.equal(s2.evaluated.includes('/*THOUGHT_EXPR*/'), false);
  hw.setConfig({ thoughtTranslate: 'machine' });
  hw.watchers[0].cb('change', 'src/frontend/style.css');
  await flushAsync(260);
  assert.equal(s2.evaluated.includes('/*THOUGHT_EXPR*/'), true);
});

// ============================================================================
// Section 3: Vendor Security (Translator SSRF/DNS-Rebinding/Symlinks, Pulse, Omni Origin, Effort Slider)
// ============================================================================

test('#437 plaintext model endpoints require an explicit opt-in and a private IPv4 literal on an allowed port', async () => {
  const opts = { allowInsecureHttp: true, allowPrivateIp: false };
  for (const url of [
    'http://10.1.2.3', 'http://192.168.1.2:80/v1', 'http://172.16.0.1:1024',
    'http://172.31.255.1:65535', 'http://100.64.0.1:11434', 'http://100.127.0.1:8000',
  ]) {
    assert.equal(isLanModelEndpoint(new URL(url), true), true, url);
    assert.equal(validateOpenAiBaseUrl(url, opts).ok, true, url);
    assert.deepEqual((await verifyOutboundUrlSafety(url, opts)).resolvedAddresses, [new URL(url).hostname]);
    for (const flag of [undefined, false, 'true', 1, null]) {
      const denied = { allowInsecureHttp: flag, allowPrivateIp: true };
      assert.equal(isLanModelEndpoint(url, flag), false);
      assert.equal(validateOpenAiBaseUrl(url, denied).ok, false);
      await assert.rejects(verifyOutboundUrlSafety(url, denied), /Blocked/);
    }
  }
  let lookups = 0;
  const dnsLookup = async () => { lookups++; return [{ address: '192.168.1.20', family: 4 }]; };
  for (const authority of [
    '192.168.1.1:0', '10.0.0.1:443', '10.0.0.1:1023', '10.0.0.1:6379', 'user:secret@10.0.0.1',
    '8.8.8.8', '172.32.0.1', '100.128.0.1', '169.254.169.254', '100.100.100.200', '198.18.1.2',
    '[fd00::1]', '[::ffff:10.0.0.1]', 'model.local', '192.168.1.2.example.com',
  ]) {
    const url = 'http://' + authority + '/v1';
    assert.equal(isLanModelEndpoint(url, true), false, url);
    assert.equal(validateOpenAiBaseUrl(url, opts).ok, false, url);
    for (const skipDnsLookup of [false, true]) {
      await assert.rejects(verifyOutboundUrlSafety(url, {
        ...opts, allowPrivateIp: true, allowUnresolvedForProxy: true, dnsLookup, skipDnsLookup,
      }), /Blocked/);
    }
  }
  assert.equal(lookups, 0);
  for (const url of ['https://10.1.2.3', 'http://localhost', 'http://127.0.0.1', 'invalid']) {
    assert.equal(isLanModelEndpoint(url, true), false);
  }
});

test('Vendor Security 1: ThoughtTranslatorService blocks IPv6/multicast/DNS-rebinding SSRF, forces redirect=error, rejects symlinks & never leaks keys to api.openai.com', async () => {
  const blockedUrls = [
    'http://169.254.169.254/latest/meta-data/', 'http://100.100.100.200/latest/meta-data/', 'http://0.0.0.0:11434/v1',
    'http://metadata.google.internal/computeMetadata/v1', 'http://224.0.0.1:8000/v1', 'http://255.255.255.255/v1',
    'http://[ff02::1]:8000/v1', 'http://[::ffff:224.0.0.1]/v1', 'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[::ffff:a9fe:a9fe]/latest/meta-data/', 'http://[0:0:0:0:0:ffff:a9fe:a9fe]/v1',
    'http://[::ffff:100.100.100.200]/latest/meta-data/', 'http://[::ffff:6464:64c8]/latest/meta-data/',
    'http://[::169.254.169.254]/latest/meta-data/', 'http://[::a9fe:a9fe]/latest/meta-data/',
    'http://[::100.100.100.200]/latest/meta-data/', 'http://[::6464:64c8]/latest/meta-data/',
    'http://[64:ff9b::169.254.169.254]/latest/meta-data/', 'http://[64:ff9b::a9fe:a9fe]/latest/meta-data/',
    'http://[64:ff9b::100.100.100.200]/v1', 'http://[64:ff9b::6464:64c8]/v1',
    'http://[fe80::1]:8000/v1', 'http://[fe80::a9fe:a9fe]/v1', 'http://[febf::1234]:8000/v1',
    'http://[fd00:ec2::254]/latest/meta-data/', 'http://[::]:11434/v1', 'http://[0:0:0:0:0:0:0:0]:11434/v1',
    'http://127.0.0.1:6379/v1', 'http://192.168.1.20:22/v1', 'file:///etc/passwd',
  ];
  for (const url of blockedUrls) {
    assert.equal(validateOpenAiBaseUrl(url).ok, false, `Must block ${url}`);
    assert.equal(isKeylessAllowedEndpoint(url), false);
    assert.equal(normalizeOpenAiBaseUrl(url), 'https://api.openai.com/v1');
  }

  for (const url of ['http://127.0.0.1:11434/v1', 'http://[::1]:8000/v1', 'http://localhost:1234/v1']) {
    const check = validateOpenAiBaseUrl(url);
    assert.equal(check.ok, true);
    assert.equal(check.insecureHttp, false);
    assert.equal(isKeylessAllowedEndpoint(url), true);
  }
  const nonLoopbackHttpUrls = [
    'http://216.36.109.246/v1', 'http://api.example.com/v1', 'http://192.168.1.20:11434/v1',
    'http://10.0.0.8:8000/v1', 'http://172.16.0.5:8000/v1', 'http://100.64.0.12:8000/v1',
    'http://[fd12:3456::1]:11434/v1', 'http://[fc00::1]:11434/v1',
  ];
  for (const url of nonLoopbackHttpUrls) {
    assert.equal(validateOpenAiBaseUrl(url).reason, 'insecure-http');
    assert.equal(validateOpenAiBaseUrl(url, { allowInsecureHttp: false }).reason, 'insecure-http');
  }
  for (const url of nonLoopbackHttpUrls.slice(2)) assert.equal(isKeylessAllowedEndpoint(url), true);
  assert.equal(validateOpenAiBaseUrl('api.example.com/v1').url, 'https://api.example.com/v1');
  assert.equal(validateOpenAiBaseUrl('localhost.evil.com/v1').url, 'https://localhost.evil.com/v1');
  assert.equal(validateOpenAiBaseUrl('10.evil.com/v1').url, 'https://10.evil.com/v1');
  assert.equal(validateOpenAiBaseUrl('192.168.1.20:11434/v1').ok, false);
  assert.equal(validateOpenAiBaseUrl('192.168.1.20:11434/v1', { allowInsecureHttp: true }).url, 'http://192.168.1.20:11434/v1');
  assert.equal(validateOpenAiBaseUrl('localhost:11434/v1').url, 'http://localhost:11434/v1');
  for (const badKeyless of ['https://fc2.com/v1', 'https://fd-evil.com/v1', 'https://fc00.example.com/v1', 'https://fd99.example.org/v1']) {
    assert.equal(isKeylessAllowedEndpoint(badKeyless), false);
  }

  const tmpDir = makeTempDir('prism-sec-trans-');
  try {
    const fetchCalls = [];
    const spyFetch = async (url, init) => {
      fetchCalls.push({ url: String(url), headers: init?.headers || {} });
      return new Response(JSON.stringify({ data: [{ id: 'qwen-local' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const svc = new ThoughtTranslatorService({ configDir: tmpDir, fetchImpl: spyFetch });
    const thirdPartyKey = 'sk-thirdparty-secret-99887766';
    const savedCompat = svc.saveConfig({
      activeProfileId: 'relay-https',
      profiles: [
        { id: 'relay-https', name: 'Public HTTPS Relay', baseUrl: 'https://216.36.109.246/v1', apiKey: thirdPartyKey, model: 'qwen-local' },
        { id: 'lan-ollama', name: 'LAN Ollama', baseUrl: 'http://192.168.1.20:11434/v1', allowInsecureHttp: true, apiKey: '', model: 'qwen2.5:7b' },
      ],
    });
    assert.equal(savedCompat.ok, true);
    const svcReload = new ThoughtTranslatorService({ configDir: tmpDir, fetchImpl: spyFetch });
    assert.equal((await svcReload.fetchModels({ profileId: 'relay-https' })).ok, true);
    assert.equal(fetchCalls[0].url, 'https://216.36.109.246/v1/models');
    assert.equal((await svcReload.fetchModels({ profileId: 'lan-ollama' })).ok, true);

    const sgSvc = new PromptSuggesterService({ configDir: tmpDir, translatorService: svcReload });
    assert.equal((await sgSvc.getPublicState()).backend.aiReady, true);
    assert.equal((await sgSvc.fetchModels({ profileId: 'lan-ollama' })).ok, true);
    const sgBadSave = await sgSvc.saveWorkbenchConfig({ activeProfileId: 'bad-sg', profiles: [{ id: 'bad-sg', name: 'Bad', baseUrl: 'http://169.254.169.254/v1', model: 'm' }] });
    assert.equal(sgBadSave.ok, false);
    assert.match(sgBadSave.error, /Blocked Base URL/);
    fetchCalls.length = 0;

    const strictSvc = new ThoughtTranslatorService({ configDir: path.join(tmpDir, 'strict'), fetchImpl: spyFetch, allowInsecureHttp: false });
    assert.match(strictSvc.saveConfig({ activeProfileId: 's', profiles: [{ id: 's', name: 'S', baseUrl: 'http://216.36.109.246/v1', apiKey: thirdPartyKey, model: 'm' }] }).error, /Plaintext http:\/\/ is blocked/);

    assert.match((await svc.fetchModels({ baseUrl: 'http://[::a9fe:a9fe]/v1', apiKey: thirdPartyKey })).error, /Blocked Base URL/);
    assert.match((await svc.testConnection({ baseUrl: 'http://[64:ff9b::169.254.169.254]/v1', apiKey: thirdPartyKey, model: 'deepseek' })).error, /Blocked Base URL/);
    const blockedSave = svc.saveConfig({ activeProfileId: 'evil-ssrf', profiles: [{ id: 'evil-ssrf', name: 'Blocked', baseUrl: 'http://169.254.169.254/latest/meta-data/', apiKey: thirdPartyKey, model: 'deepseek' }] });
    assert.equal(blockedSave.ok, false);
    assert.match((await svc.translateThought({ text: 'Verify third-party API key is never leaked to OpenAI when custom baseUrl is blocked.', mode: 'ai' })).error, /Blocked Base URL/);
    const svcReload2 = new ThoughtTranslatorService({ configDir: tmpDir, fetchImpl: spyFetch });
    assert.equal(svcReload2.getSanitizedConfig().profiles[0].baseUrl, '');
    assert.match((await svcReload2.translateThought({ text: 'Reloaded profile with blocked baseUrl must stay fail-closed without hitting OpenAI.', mode: 'ai' })).error, /Blocked Base URL/);
    assert.equal(fetchCalls.length, 0);

    assert.equal(svcReload2.saveConfig({ activeProfileId: 'default-openai', profiles: [{ id: 'default-openai', name: 'Default', baseUrl: '', apiKey: thirdPartyKey, model: 'gpt-4o-mini' }] }).ok, true);
    assert.equal((await svcReload2.fetchModels({})).ok, true);
    assert.equal(fetchCalls[0].url, 'https://api.openai.com/v1/models');

    for (const ipEntry of [
      { address: '127.0.0.1', family: 4 }, { address: '169.254.169.254', family: 4 }, { address: '10.0.0.8', family: 4 },
      { address: '172.16.0.5', family: 4 }, { address: '192.168.1.20', family: 4 }, { address: '0.0.0.0', family: 4 },
      { address: 'fc00::1', family: 6 }, { address: 'fe80::1', family: 6 }, { address: '::1', family: 6 }, { address: '::ffff:127.0.0.1', family: 6 },
    ]) {
      let fc = 0;
      const rebindSvc = new ThoughtTranslatorService({
        configFile: path.join(tmpDir, 'direct.json'), cacheFile: path.join(tmpDir, 'direct-cache.json'),
        dnsLookup: async () => [ipEntry], fetchImpl: async () => { fc += 1; return { ok: true, status: 200, text: async () => '{}' }; },
      });
      await assert.rejects(() => rebindSvc._request('https://rebind.evil.example/v1/models', { method: 'GET' }), /SSRF|private|loopback|reserved|internal|DNS|内网|回环|保留/i);
      assert.equal(fc, 0);
    }
    const proxySvc = new ThoughtTranslatorService({ configFile: path.join(tmpDir, 'proxy.json'), cacheFile: path.join(tmpDir, 'proxy-cache.json'), dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }] });
    let proxyInvoked = false;
    proxySvc._fetchViaProxy = async () => { proxyInvoked = true; return { ok: true, status: 200, text: async () => '{}' }; };
    await assert.rejects(() => proxySvc._request('https://metadata-rebind.evil.example/latest/meta-data/', { method: 'GET' }, { proxyMode: 'custom', customProxyUrl: 'http://127.0.0.1:7890' }), /SSRF|private|loopback|reserved|internal|DNS|内网|回环|保留/i);
    assert.equal(proxyInvoked, false);

    const captured = [];
    const okSvc = new ThoughtTranslatorService({
      configFile: path.join(tmpDir, 'ok.json'), cacheFile: path.join(tmpDir, 'ok-cache.json'),
      dnsLookup: async (h) => (h === 'api.public.example' ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]),
      fetchImpl: async (url, init) => { captured.push({ url, init }); return { ok: true, status: 200, text: async () => '{"data":[]}' }; },
    });
    for (const u of ['http://127.0.0.1:11434/v1/models', 'http://localhost:1234/v1/models', 'http://192.168.1.20:11434/v1/models', 'https://216.36.109.246/v1/models', 'https://api.public.example/v1/models']) {
      await okSvc._request(u, { method: 'GET', redirect: 'follow' }, null, { allowInsecureHttp: true });
    }
    assert.equal(captured.length, 5);
    for (const item of captured) assert.equal(item.init.redirect, 'error');
    for (const badDirect of ['http://169.254.169.254/latest/meta-data/', 'http://100.100.100.200/latest/meta-data/', 'http://0.0.0.0:11434/v1/models', 'http://224.0.0.1/v1/models', 'http://[fe80::1]:8000/v1/models', 'http://[ff02::1]:8000/v1/models', 'http://[fd00:ec2::254]/latest/meta-data/']) {
      await assert.rejects(() => okSvc._request(badDirect, { method: 'GET' }), /SSRF|Blocked/i);
    }

    const cleanFile = path.join(tmpDir, 'clean', 'thought-translator.json');
    const cleanCache = path.join(tmpDir, 'clean', 'thought-translator-cache.json');
    const atomicSvc = new ThoughtTranslatorService({ configFile: cleanFile, cacheFile: cleanCache });
    assert.equal(atomicSvc._persistStore({ ...atomicSvc._config, model: 'gpt-4o-mini' })?.ok, true);
    atomicSvc.memCache.set('k-atomic', '原子写入测试');
    atomicSvc._flushCacheToDisk();
    assert.match(fs.readFileSync(cleanCache, 'utf8'), /原子写入测试/);

    const victimDir = path.join(tmpDir, 'victim-real');
    fs.mkdirSync(victimDir, { recursive: true });
    const victimStore = path.join(victimDir, 'store.json');
    const victimCache = path.join(victimDir, 'cache.json');
    fs.writeFileSync(victimStore, '{"sentinel":"do-not-touch"}\n', 'utf8');
    fs.writeFileSync(victimCache, '{"sentinel":"cache-untouched"}\n', 'utf8');
    const linkDir = path.join(tmpDir, 'link-dir');
    fs.symlinkSync(victimDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
    const linkSvc = new ThoughtTranslatorService({ configFile: path.join(linkDir, 'store.json'), cacheFile: path.join(linkDir, 'cache.json') });
    assert.equal(Boolean(linkSvc._persistStore({ ...linkSvc._config, model: 'evil' })?.ok), false);
    assert.equal(JSON.parse(fs.readFileSync(victimStore, 'utf8')).sentinel, 'do-not-touch');
    linkSvc.memCache.set('k-evil', 'evil');
    linkSvc._flushCacheToDisk();
    assert.equal(JSON.parse(fs.readFileSync(victimCache, 'utf8')).sentinel, 'cache-untouched');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Vendor Security 2: pulse-dashboard bounded caches & OOM diagnostics, OmniServer local origin allowlist, effort-slider redaction, thought-settings-ui error handling & test-hygiene gate', async () => {
  const tmpDir = makeTempDir('prism-sec-pulse-');
  try {
    const mkGuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const bgId = mkGuid(0);
    const fakeClient = {
      reader: {}, call: async () => ({}), discover: async () => ({ pid: 1, port: 1234, csrf: 'tok' }),
      trajectory: async (id) => ({ trajectory: { cascadeId: id, steps: [], generatorMetadata: [] }, numTotalSteps: 0, numTotalGeneratorMetadata: 0, status: 'IDLE' }),
    };
    const fakeHistory = {
      directory: path.join(tmpDir, 'history-v1'),
      load: async (_scope, id) => ({ metrics: { conversationId: id, tokens: { totalTokens: 100, inputTokens: 80, outputTokens: 20, outputRequests: 1 }, cache: { readTokens: 0, writeTokens: 0 }, requests: 1 }, savedAt: new Date().toISOString() }),
      save: async () => ({ savedAt: new Date().toISOString() }),
    };
    const fakeBackground = { state: (id) => (id === bgId ? { state: 'processing', stage: 'steps' } : null), request: () => true, reset() {}, dispose() {} };
    const store = new MetricsStore(fakeClient, { dataDir: tmpDir, history: fakeHistory, background: fakeBackground, transcripts: null });
    store.sessions.set(bgId, { data: null, backgroundOnly: true, pending: null, updatedAt: 0 });
    for (let i = 1; i <= 40; i++) await store.session(mkGuid(i), true);
    assert.equal(store.sessions.has(bgId), true);
    assert.ok(store.sessions.size <= 32);
    store.sessions.clear();
    for (let i = 100; i < 145; i++) await store.cachedSession(mkGuid(i));
    assert.ok(store.sessions.size <= 32);

    let stillCurrent = true;
    const reader = new TrajectoryReader({
      now: () => Date.now(), discover: async () => ({ pid: 1, port: 4321, csrf: 'tok' }),
      call: async (m) => {
        if (m === 'GetAllCascadeTrajectories') { stillCurrent = false; return { trajectorySummaries: { [bgId]: { stepCount: 1, status: 'IDLE', lastModifiedTime: '2026-11-20T00:00:00Z' } } }; }
        return { steps: [], generatorMetadata: [] };
      },
    });
    await assert.rejects(() => reader.read(bgId, { isCurrent: () => stillCurrent }), /后台已重新连接/);
    assert.equal(reader.entries.has(bgId), false);

    const ledger = new UsageLedger(path.join(tmpDir, 'usage-v1'));
    for (let i = 0; i < 80; i++) {
      ledger.cache = { key: `k:${i}`, revision: i, value: { totalTokens: i } };
      ledger.diskSummaryRetry = { key: `r:${i}`, at: Date.now() + 30000 };
    }
    assert.equal(ledger.caches.size, 64);
    assert.equal(ledger.diskSummaryRetries.size, 64);
    new DesktopUsage(store, ledger).dispose();
    assert.equal(ledger._cache, null);
    assert.equal(ledger._diskSummaryRetry, null);
    assert.equal(ledger.caches.size, 0);

    const fakeWorker = new EventEmitter();
    fakeWorker.terminate = async () => {};
    const bg = new BackgroundStatistics({ directory: path.join(tmpDir, 'collection-jobs'), workerFactory: () => fakeWorker });
    assert.equal(bg.request(LOCAL_SCOPE, bgId, { port: 4321, csrf: 'tok' }), true);
    for (let i = 0; i < 300 && fakeWorker.listenerCount('error') === 0; i += 1) await flushAsync(5);
    fakeWorker.emit('error', Object.assign(new Error('Worker OOM'), { code: 'ERR_WORKER_OUT_OF_MEMORY' }));
    for (let i = 0; i < 100 && bg.state(bgId)?.state !== 'limited'; i += 1) await flushAsync(5);
    assert.equal(bg.state(bgId)?.reason, 'worker-oom');
    assert.match(String(bg.lastDiagnostic?.detail || ''), /maxOldGenerationSizeMb=48/);
    bg.dispose();

    const srv = new OmniServer();
    for (const bad of ['file://', 'file:///', 'file:///C:/Users/victim/Downloads/evil.html', 'file://attacker.local/share/payload.html', 'file://localhost/tmp/evil.html', 'https://evil.example.com', 'http://127.0.0.1.evil.example', 'vscode-file://vscode-app/extra/path', 'null', '']) {
      assert.equal(srv._isTrustedLocalOrigin(bad), false);
    }
    for (const good of ['vscode-file://vscode-app', 'app://antigravity', 'http://127.0.0.1:4321', 'https://127.0.0.1:4321', 'http://localhost:8080', 'https://[::1]:9000']) {
      assert.equal(srv._isTrustedLocalOrigin(good), true);
    }

    const sliderCode = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
    let copiedText = '';
    const sListeners = new Map();
    const makeEl = (tag) => ({
      tagName: String(tag || 'div').toUpperCase(), className: '', textContent: '', style: {}, children: [], attrs: new Map(),
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute(k, v) { this.attrs.set(k, String(v)); }, getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      appendChild(c) { this.children.push(c); return c; },
      addEventListener(type, fn) { if (!sListeners.has(this)) sListeners.set(this, new Map()); sListeners.get(this).set(type, fn); },
      remove() {},
    });
    const sBody = makeEl('body');
    const sDoc = { body: sBody, head: makeEl('head'), documentElement: makeEl('html'), readyState: 'complete', createElement: makeEl, getElementById: () => null, querySelector: () => null, addEventListener() {}, removeEventListener() {} };
    const sWin = {
      document: sDoc, innerWidth: 1200, innerHeight: 800, __agCodexEffortSliderDisableAutoBoot: true,
      navigator: { language: 'en', userAgent: 'Electron C:\\Users\\alice_secret\\AppData /Users/bob_secret/Library /home/carol_secret/.config', clipboard: { writeText(t) { copiedText = String(t); } } },
      addEventListener() {}, removeEventListener() {},
    };
    sDoc.defaultView = sWin;
    const sCtx = vm.createContext({ window: sWin, document: sDoc, navigator: sWin.navigator, globalThis: sWin, console, setTimeout, clearTimeout, Date, Math, JSON, Object, Array, Map, Set, Number, String, Boolean, RegExp, Error });
    sCtx.globalThis = sCtx;
    vm.runInContext(sliderCode, sCtx);
    const close = (sCtx.AntigravityCodexEffortSlider || sWin.AntigravityCodexEffortSlider).openSettingsPanel({ document: sDoc, window: sWin });
    const findBtn = (n) => (!n ? null : n.tagName === 'BUTTON' && /Copy Debug|复制诊断/.test(n.textContent) ? n : (n.children || []).map(findBtn).find(Boolean) || null);
    sListeners.get(findBtn(sBody.children.find((c) => c.className === 'ces-set'))).get('click')({ stopPropagation() {}, preventDefault() {} });
    close();
    assert.ok(copiedText.length > 0 && !/alice_secret|bob_secret|carol_secret/i.test(copiedText) && copiedText.includes('<USER_HOME>'));

    const uiCode = fs.readFileSync(path.join(ROOT, 'vendor', 'thought-translator', 'thought-settings-ui.js'), 'utf8');
    const uiSvc = new ThoughtTranslatorService({ configDir: path.join(tmpDir, 'ui-tt') });
    const uListeners = new Map();
    const mkUiEl = (tag) => {
      const attrs = new Map(); const children = [];
      const el = {
        nodeType: 1, tagName: String(tag || 'div').toUpperCase(), className: '', type: '', value: '', placeholder: '', hidden: false, disabled: false, isConnected: true, style: {}, children,
        get firstChild() { return children[0] || null; },
        set textContent(v) { this._text = String(v ?? ''); children.length = 0; },
        get textContent() { return this._text ?? children.map((c) => c.textContent).join(''); },
        setAttribute(k, v) { attrs.set(k, String(v)); }, getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); }, removeAttribute(k) { attrs.delete(k); },
        toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        appendChild(c) { c.parentElement = el; children.push(c); return c; },
        insertBefore(c, ref) { c.parentElement = el; const i = ref ? children.indexOf(ref) : -1; if (i >= 0) children.splice(i, 0, c); else children.push(c); return c; },
        removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; },
        remove() { if (el.parentElement) el.parentElement.removeChild(el); },
        addEventListener(type, fn) { if (!uListeners.has(el)) uListeners.set(el, new Map()); uListeners.get(el).set(type, fn); },
        querySelector(sel) {
          const m = /^\[data-testid="([^"]+)"\]$/.exec(sel);
          if (!m) return null;
          const walk = (n) => (n.getAttribute?.('data-testid') === m[1] ? n : (n.children || []).map(walk).find(Boolean) || null);
          return walk(el);
        },
        querySelectorAll: () => [],
      };
      return el;
    };
    const uDoc = { documentElement: mkUiEl('html'), body: mkUiEl('body'), createElement: mkUiEl, querySelector: () => null, querySelectorAll: () => [] };
    const uWin = { document: uDoc, __agPrismThought: { getConfig: async () => uiSvc.getSanitizedConfig(), saveConfig: async (p) => uiSvc.saveConfig(p), testConnection: async (p) => uiSvc.testConnection(p), fetchModels: async (p) => uiSvc.fetchModels(p), scan() {} }, URL, setTimeout, clearTimeout };
    const uCtx = vm.createContext({ window: uWin, document: uDoc, globalThis: uWin, URL, console, setTimeout, clearTimeout, Promise, Object, Array, Map, Set, Number, String, Boolean, RegExp, Error, Date, Math, JSON });
    uCtx.globalThis = uCtx;
    vm.runInContext(uiCode, uCtx);
    const handle = (uCtx.__agPrismThoughtSettingsUi || uWin.__agPrismThoughtSettingsUi).createThoughtAiConfigBox({
      mkEl: (t, c, x) => { const e = mkUiEl(t); if (c) e.className = c; if (x != null) e.textContent = String(x); return e; },
      btnClass: 'ag-cs-thought-btn', ui: {}, lang: 'zh-CN', getMode: () => 'ai', runGuardedMut: (fn) => fn(),
    });
    await flushAsync(20);
    const urlInput = handle.box.querySelector('[data-testid="thought-base-url"]');
    const saveBtn = handle.box.querySelector('[data-testid="thought-save-btn"]');
    const statusEl = handle.box.querySelector('[data-testid="thought-status-badge"]');
    urlInput.value = 'http://216.36.109.246/v1';
    uListeners.get(urlInput).get('input')({});
    uListeners.get(saveBtn).get('click')({});
    await flushAsync(20);
    assert.equal(statusEl.getAttribute('data-state'), 'err');
    assert.match(statusEl.textContent, /Plaintext http:\/\/ is blocked/);
    urlInput.value = 'https://216.36.109.246/v1';
    uListeners.get(urlInput).get('input')({});
    uListeners.get(saveBtn).get('click')({});
    await flushAsync(20);
    assert.equal(urlInput.value, 'https://216.36.109.246/v1');
    assert.equal(statusEl.getAttribute('data-state'), 'ok');

    urlInput.value = 'http://169.254.169.254/latest/meta-data/';
    uListeners.get(urlInput).get('input')({});
    uListeners.get(saveBtn).get('click')({});
    await flushAsync(20);
    assert.equal(statusEl.getAttribute('data-state'), 'err');
    assert.match(statusEl.textContent, /Blocked Base URL/);
    assert.notEqual(urlInput.value, 'https://api.openai.com/v1');
    await handle.reloadConfig();
    assert.equal(urlInput.value, '');
    assert.equal(statusEl.getAttribute('data-state'), 'err');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Static test-hygiene gate forbidding unsafe ThoughtTranslatorService constructions across test/*.test.mjs
  const testDir = path.join(ROOT, 'test');
  const testFiles = fs.readdirSync(testDir).filter((f) => f.endsWith('.test.mjs')).sort();
  assert.ok(testFiles.length >= 5);
  const stripCommentsAndStrings = (src) => src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length))
    .replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, (m) => m[0] + ' '.repeat(Math.max(0, m.length - 2)) + m[0]);
  const violations = [];
  const ctorRe = /\bnew\s+ThoughtTranslatorService\s*\(/g;
  for (const file of testFiles) {
    const raw = fs.readFileSync(path.join(testDir, file), 'utf8');
    const clean = stripCommentsAndStrings(raw);
    for (const m of clean.matchAll(ctorRe)) {
      let depth = 1;
      let idx = m.index + m[0].length;
      while (idx < clean.length && depth > 0) {
        if (clean[idx] === '(') depth += 1;
        else if (clean[idx] === ')') depth -= 1;
        idx += 1;
      }
      const argText = clean.slice(m.index + m[0].length, idx - 1);
      const lineNo = raw.slice(0, m.index).split(/\r?\n/).length;
      if (/\bstorePath\b/.test(argText)) violations.push(`${file}:${lineNo} passes invalid option storePath`);
      if (!/\b(?:configFile|configDir|homeDir)\b/.test(argText)) violations.push(`${file}:${lineNo} omits configFile/configDir/homeDir isolation`);
    }
  }
  assert.deepEqual(violations, [], `Unsafe ThoughtTranslatorService constructions:\n${violations.join('\n')}`);
});

// ============================================================================
// Section 4: Frontend Slimming, Minifiers, Iframe PostMessage & Shader Security
// ============================================================================

test('FE Security 1: GLSL minifyGlsl preserves preprocessor/interfaces/swizzles/shaders & CSS minifyCss safely shortens hex declarations', () => {
  const checkBalanced = (src) => {
    const stack = []; const pairs = { '}': '{', ')': '(', ']': '[' };
    for (const ch of src) {
      if (ch === '{' || ch === '(' || ch === '[') stack.push(ch);
      else if (ch === '}' || ch === ')' || ch === ']') { if (stack.pop() !== pairs[ch]) return false; }
    }
    return stack.length === 0;
  };
  const synthetic = `#version 300 es
    #define MAX_STEPS 4
    precision highp float;
    layout(location = 0) in vec2 aPos;
    in vec2 vUv;
    out vec4 fragColor;
    uniform vec2 u_res;
    uniform SceneBlock { vec4 blockColor; float blockExposure; } uScene;
    struct LightRig { vec3 direction; float intensity; } gRig;
    void helperCalc(vec2 inputPos, out vec2 computedVec, inout float accumValue) {
      float longLocalFactor = 1e-5 + 0.5000 + float(MAX_STEPS);
      vec3 litDir = normalize(gRig.direction);
      computedVec = inputPos.yx * longLocalFactor + litDir.xy * gRig.intensity;
      accumValue += dot(computedVec, u_res) + uScene.blockExposure;
    }
    void main() {
      vec2 tempOut = vec2(0.0);
      float totalEnergy = 0.0;
      helperCalc(vUv + aPos, tempOut, totalEnergy);
      fragColor = vec4(tempOut, totalEnergy, uScene.blockColor.a) + gl_FragCoord * 0.0;
    }
  `;
  const minSyn = cdp.minifyGlsl(synthetic);
  assert.ok(minSyn.startsWith('#version 300 es\n') && minSyn.includes('#define MAX_STEPS 4\n'));
  assert.ok(minSyn.includes('layout(location=0)in vec2 aPos;') && minSyn.includes('uniform SceneBlock{vec4 blockColor;float blockExposure;}uScene;'));
  assert.ok(minSyn.includes('struct LightRig{vec3 direction;float intensity;}gRig;') && minSyn.includes('gRig.direction') && minSyn.includes('uScene.blockColor.a'));
  assert.ok(minSyn.includes('.yx') && minSyn.includes('gl_FragCoord') && minSyn.includes('1e-5') && minSyn.includes('void main()'));
  assert.equal(minSyn.includes('longLocalFactor') || minSyn.includes('helperCalc') || minSyn.includes('totalEnergy'), false);
  assert.ok(checkBalanced(minSyn));

  const shaderSpecs = [
    { file: 'src/frontend/crystal-prism-core.js', expectedCount: 2, mustKeep: [['aPos', 'vUv', 'gl_Position', 'main'], ['vUv', 'fragColor', 'u_res', 'u_dpr', 'u_time', 'u_dark', 'u_pointer', 'u_proximity', 'u_reduce', 'u_glints', 'u_glintU', 'u_glintV', 'u_wake', 'u_accent', 'u_ambient', 'main']] },
    { file: 'src/frontend/ripple-core.js', expectedCount: 4, mustKeep: [['gl_VertexID', 'gl_Position', 'main'], ['cells', 'atlas', 'size', 'grid', 'cellPixels', 'atlasCell', 'glyphCount', 'ink', 'wave', 'aura', 'optics', 'auraLift', 'auraPhase', 'lightMode', 'neb0', 'neb1', 'neb2', 'nebOpt', 'nebulaLift', 'spectrumMode', 'color', 'gl_FragCoord', 'main'], ['gl_VertexID', 'gl_Position', 'main'], ['uRes', 'uDpr', 'uTime', 'uDark', 'uReach', 'uIntensity', 'uPresence', 'uPrism', 'uSurge', 'uSpeed', 'uSpectrum', 'uSemantic', 'outColor', 'gl_FragCoord', 'main']] },
  ];
  let totalRaw = 0; let totalMin = 0;
  for (const spec of shaderSpecs) {
    const src = fs.readFileSync(path.join(ROOT, spec.file), 'utf8');
    const templates = [...src.matchAll(/`(\s*#version\s+300\s+es\b[\s\S]*?)`/g)].map((m) => m[1]);
    assert.equal(templates.length, spec.expectedCount);
    templates.forEach((rawGlsl, idx) => {
      const minified = cdp.minifyGlsl(rawGlsl);
      totalRaw += Buffer.byteLength(rawGlsl, 'utf8');
      totalMin += Buffer.byteLength(minified, 'utf8');
      assert.ok(minified.startsWith('#version 300 es\n') && checkBalanced(minified) && !/voidmain\b/.test(minified));
      for (const sym of spec.mustKeep[idx]) assert.ok(new RegExp(`\\b${sym}\\b`).test(minified));
    });
  }
  assert.ok(totalRaw - totalMin > 7000);

  const minShadow = cdp.minifyGlsl('#version 300 es\nfloat helperShadow(float x) { return x * 2.0; }\nout vec4 fragColor;\nvoid main() { float helperShadow = helperShadow(0.5); fragColor = vec4(helperShadow); }');
  assert.ok(/\bhelperShadow\(/.test(minShadow) && /\bfloat helperShadow=helperShadow\(/.test(minShadow));

  const cssOut = cdp.minifyCss('#aabbcc { color: #ffffff; background: #AABBCC !important; border: 1px solid #334455; }\n#aabbcc-box { content: "keep #ffffff here"; background: url(/a/b.png#ffffff); fill: #aabbccdd; }\n.grad { background: linear-gradient(90deg, #000000 0%, #ffeedd 100%); --list-tokens: a , b , c; }');
  assert.ok(cssOut.includes('#aabbcc{color:#fff;background:#ABC!important;border:1px solid #345}'));
  assert.ok(cssOut.includes('#aabbcc-box{') && cssOut.includes('content:"keep #ffffff here"') && cssOut.includes('url(/a/b.png#ffffff)') && cssOut.includes('fill:#aabbccdd'));
  assert.ok(cssOut.includes('linear-gradient(90deg,#000 0%,#fed 100%)') && cssOut.includes('--list-tokens:a , b , c'));
});

test('FE Security 2: host-workbench-enhancer iframe postMessage allowlist & sealed <pre>, ui-runtime 220ms teardown, settings-panel Beta/DB localization & FE slimming invariants', async () => {
  const mkNode = (tag, attrs = {}) => {
    const map = new Map(Object.entries(attrs));
    const listeners = new Map();
    const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const rawChildren = [];
    return {
      nodeType: 1, tagName: tag.toUpperCase(), _rawChildren: rawChildren, children: rawChildren, childNodes: [],
      parentElement: null, parentNode: null, isConnected: true, hidden: false,
      style: { setProperty() {}, removeProperty() {} }, _attrs: map, _text: '',
      get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { this._text = String(v ?? ''); },
      get className() { return [...cls].join(' '); },
      set className(v) { cls.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) cls.add(c); map.set('class', [...cls].join(' ')); },
      classList: { add: (...a) => { for (const c of a) cls.add(c); }, remove: (...a) => { for (const c of a) cls.delete(c); }, contains: (c) => cls.has(c) },
      getAttribute: (k) => (map.has(k) ? map.get(k) : null), setAttribute: (k, v) => map.set(k, String(v)),
      hasAttribute: (k) => map.has(k), removeAttribute: (k) => map.delete(k),
      appendChild(c) { c.parentElement = this; c.parentNode = this; this.children.push(c); this.childNodes.push(c); return c; },
      insertBefore(c, ref) { c.parentElement = this; c.parentNode = this; const idx = this.children.indexOf(ref); if (idx >= 0) this.children.splice(idx, 0, c); else this.children.push(c); return c; },
      remove() { if (!this.parentElement) return; const i = this.parentElement.children.indexOf(this); if (i >= 0) this.parentElement.children.splice(i, 1); this.parentElement = null; },
      contains(o) { let cur = o; while (cur) { if (cur === this) return true; cur = cur.parentElement; } return false; },
      closest(sel) { let cur = this; while (cur) { if (sel.includes('artifact-view') && cur.getAttribute('data-testid') === 'artifact-view') return cur; cur = cur.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }),
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
      get firstElementChild() { return this.children[0] || null; },
      get lastElementChild() { return this.children[this.children.length - 1] || null; },
      get nextElementSibling() { if (!this.parentElement) return null; const idx = this.parentElement.children.indexOf(this); return idx >= 0 ? this.parentElement.children[idx + 1] || null : null; },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n._rawChildren) {
            if (
              (sel.includes('sidecar-iframe') && ch.tagName === 'IFRAME' && ch.getAttribute('data-testid') === 'sidecar-iframe') ||
              (sel.includes('pre') && ch.tagName === 'PRE') ||
              (sel.includes('planner-response-text') && ch.getAttribute('data-testid') === 'planner-response-text') ||
              (sel.includes('conversation-view') && ch.getAttribute('data-testid') === 'conversation-view') ||
              (sel === '.code-line' && ch.classList.contains('code-line')) ||
              (sel === '.ag-cs-code-fold-btn' && ch.classList.contains('ag-cs-code-fold-btn'))
            ) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
  };

  const html = mkNode('html', { 'data-ag-cs-theme': 'dark', 'data-ag-cs-palette': 'obsidian', 'data-ag-cs-lang': 'en' });
  const body = mkNode('body');
  html.appendChild(body);
  const cases = [
    { src: 'plugin://swarm--board-1/', allow: true, expectedOrigin: '*' },
    { src: 'vscode-webview://abc123/index.html', allow: true, expectedOrigin: '*' },
    { src: 'http://127.0.0.1:4321/panel?a=1', allow: true, expectedOrigin: 'http://127.0.0.1:4321' },
    { src: 'http://localhost:8080/x', allow: true, expectedOrigin: 'http://localhost:8080' },
    { src: 'https://127.0.0.1:8443/x', allow: true, expectedOrigin: 'https://127.0.0.1:8443' },
    { src: 'https://localhost/x', allow: true, expectedOrigin: 'https://localhost' },
    { src: '/same-origin/panel.html', allow: true, expectedOrigin: 'https://127.0.0.1:9443' },
    { src: 'https://evil.example.com/steal', allow: false },
    { src: 'http://127.0.0.1.evil.example.com/', allow: false },
    { src: 'http://localhost@evil.example.com/', allow: false },
    { src: '//evil.example.com/proto-relative', allow: false },
    { src: 'javascript:alert(1)', allow: false },
    { src: 'data:text/html,<h1>x</h1>', allow: false },
    { src: '', allow: false },
  ];
  const sentLog = new Map();
  for (const tc of cases) {
    const f = mkNode('iframe', tc.src ? { 'data-testid': 'sidecar-iframe', src: tc.src } : { 'data-testid': 'sidecar-iframe' });
    const hits = [];
    f.contentWindow = { postMessage: (msg, origin) => hits.push({ msg, origin }) };
    sentLog.set(tc, hits);
    body.appendChild(f);
  }
  const conv = mkNode('div', { 'data-testid': 'conversation-view' });
  const histResp = mkNode('div', { 'data-testid': 'planner-response-text' });
  const pre = mkNode('pre');
  const card = mkNode('div', { class: 'bg-muted border' });
  const hdr = mkNode('div', { class: 'border-b justify-between' });
  const codeBody = mkNode('div');
  for (let i = 0; i < 6; i++) { const ln = mkNode('div', { class: 'code-line' }); ln.textContent = `const x${i} = ${i};`; codeBody.appendChild(ln); }
  card.appendChild(hdr); card.appendChild(codeBody); pre.appendChild(card); histResp.appendChild(pre);
  conv.appendChild(histResp); conv.appendChild(mkNode('div', { 'data-testid': 'planner-response-text' })); body.appendChild(conv);

  let preChildrenReads = 0;
  const rawPreChildren = pre.children;
  Object.defineProperty(pre, 'children', { get() { preChildrenReads += 1; return rawPreChildren; }, configurable: true });
  const eDoc = { documentElement: html, body, createElement: (t) => mkNode(t), querySelectorAll: (s) => html.querySelectorAll(s), querySelector: (s) => html.querySelector(s) };
  const eWin = { innerHeight: 900, location: { origin: 'https://127.0.0.1:9443' }, getComputedStyle: () => ({ getPropertyValue: () => '#111' }), addEventListener() {}, removeEventListener() {} };
  const enhCtl = enhancerMod.createHostEnhancerController({ doc: eDoc, win: eWin, getLang: () => 'en' });
  enhCtl.sync();
  for (const tc of cases) {
    const hits = sentLog.get(tc);
    if (tc.allow) { assert.equal(hits.length, 1); assert.equal(hits[0].origin, tc.expectedOrigin); }
    else assert.equal(hits.length, 0);
  }
  const readsAfterFirst = preChildrenReads;
  enhCtl.sync();
  assert.equal(preChildrenReads, readsAfterFirst);
  enhCtl.destroy();
  assert.equal(fs.readFileSync(path.join(ROOT, 'src/frontend/host-workbench-enhancer.js'), 'utf8').includes('boundFoldBtns'), false);

  const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
  const scheduled = new Map(); let nextTid = 1; const clearedIds = []; let resizeEvents = 0;
  const footerAttrs = new Map();
  const footer = { classList: { contains: (c) => c === 'agy-composer-footer' }, getBoundingClientRect: () => ({ width: 640 }), getAttribute: (k) => (footerAttrs.has(k) ? footerAttrs.get(k) : null), setAttribute: (k, v) => footerAttrs.set(k, String(v)), removeAttribute: (k) => footerAttrs.delete(k) };
  const pulseBar = { parentElement: footer, getAttribute: (k) => (k === 'data-layout' ? 'blocked' : null) };
  const htmlAttrs = new Map();
  const uiHtml = { nodeType: 1, style: { setProperty() {}, removeProperty() {} }, getAttribute: (k) => (htmlAttrs.has(k) ? htmlAttrs.get(k) : null), setAttribute: (k, v) => htmlAttrs.set(k, String(v)), hasAttribute: (k) => htmlAttrs.has(k), removeAttribute: (k) => htmlAttrs.delete(k) };
  const uiDoc = { hidden: false, documentElement: uiHtml, head: { appendChild() {} }, body: { classList: { contains: () => false }, querySelectorAll: () => [] }, getElementById: (id) => (id === 'ag-pulse-status-bar' ? pulseBar : null), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, createElement: () => ({ style: {}, setAttribute() {}, remove() {} }) };
  const uiWin = { document: uiDoc, location: { href: 'vscode-file://vscode-app/workbench.html', pathname: '/' }, addEventListener() {}, removeEventListener() {}, dispatchEvent(ev) { if (ev?.type === 'resize') resizeEvents += 1; }, getComputedStyle: () => ({ getPropertyValue: () => '' }) };
  const uiSandbox = {
    window: uiWin, document: uiDoc, globalThis: null, Event: class { constructor(t) { this.type = t; } },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    WeakSet, WeakMap, Set, Map, Proxy, performance: { now: () => 0 },
    setTimeout: (fn, ms) => { const id = nextTid++; scheduled.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => { clearedIds.push(id); scheduled.delete(id); }, setInterval: () => 999, clearInterval: () => {},
  };
  uiSandbox.globalThis = uiSandbox; uiWin.globalThis = uiSandbox;
  vm.runInNewContext(uiSrc, uiSandbox);
  uiSandbox.__agCsUiMain({ ...cdp.DEFAULT_CONFIG, telemetryModule: 'auto' });
  const healEntry = Array.from(scheduled.entries()).find(([, rec]) => rec.ms === 220);
  assert.ok(healEntry && footerAttrs.get('role') === 'banner');
  const [healId, { fn: healCb }] = healEntry;
  const resizeBefore = resizeEvents;
  uiWin.__agPrism.destroy();
  assert.ok(clearedIds.includes(healId) && !scheduled.has(healId));
  healCb();
  assert.equal(footerAttrs.get('role'), 'banner');
  assert.equal(resizeEvents, resizeBefore);

  const prevDoc = globalThis.document; const prevWin = globalThis.window; const prevStorage = globalThis.localStorage;
  const storeMap = new Map([['ag-prism:settings-open', '1']]);
  const storage = { getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null), setItem: (k, v) => storeMap.set(k, String(v)), removeItem: (k) => storeMap.delete(k) };
  function matchesSp(el, selList) {
    return selList.split(',').some((raw) => {
      const s = raw.trim();
      if (!s) return false;
      if (s.startsWith('#')) return el.id === s.slice(1);
      let rest = s;
      const tm = rest.match(/^[a-zA-Z0-9-]+/);
      if (tm) { if (el.tagName !== tm[0].toUpperCase()) return false; rest = rest.slice(tm[0].length); }
      for (const m of rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)) if (!el.classList.contains(m[1])) return false;
      for (const m of rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) { if (!el.hasAttribute(m[1])) return false; if (m[2] !== undefined && el.getAttribute(m[1]) !== m[2]) return false; }
      return true;
    });
  }
  function makeSpEl(tag, ownerDoc) {
    const cls = new Set(); const attrs = new Map(); const listeners = new Map();
    const el = {
      nodeType: 1, tagName: tag.toUpperCase(), ownerDocument: ownerDoc, id: '', _text: '', innerHTML: '', hidden: false, disabled: false, style: {}, children: [], parentElement: null, parentNode: null,
      get isConnected() { let p = el; while (p) { if (p === ownerDoc.documentElement) return true; p = p.parentElement; } return false; },
      get className() { return [...cls].join(' '); },
      set className(v) { cls.clear(); for (const c of String(v || '').split(/\s+/).filter(Boolean)) cls.add(c); },
      get textContent() { return el.children.length ? el._text + el.children.map((c) => c.textContent).join('') : el._text; },
      set textContent(v) { el._text = String(v ?? ''); el.children.length = 0; },
      classList: { add: (...a) => { for (const c of a) if (c) cls.add(c); }, remove: (...a) => { for (const c of a) cls.delete(c); }, contains: (c) => cls.has(c) },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') el.id = String(v); if (k === 'hidden') el.hidden = true; },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), hasAttribute: (k) => attrs.has(k),
      removeAttribute(k) { attrs.delete(k); if (k === 'hidden') el.hidden = false; },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      appendChild(c) { if (c.parentElement) c.remove(); c.parentElement = el; c.parentNode = el; el.children.push(c); return c; },
      removeChild(c) { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      closest(sel) { let cur = el; while (cur) { if (matchesSp(cur, sel)) return cur; cur = cur.parentElement; } return null; },
      querySelectorAll(sel) { const out = []; const walk = (n) => { for (const c of n.children) { if (matchesSp(c, sel)) out.push(c); walk(c); } }; walk(el); return out; },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
      click() { for (const fn of listeners.get('click') || []) fn({ stopPropagation() {}, preventDefault() {} }); },
    };
    return el;
  }
  const spDoc = { documentElement: null, head: null, body: null, createElement: (t) => makeSpEl(t, spDoc), getElementById: (id) => spDoc.documentElement.querySelector('#' + id), querySelectorAll: (s) => spDoc.documentElement.querySelectorAll(s), querySelector: (s) => spDoc.documentElement.querySelector(s) };
  spDoc.documentElement = makeSpEl('html', spDoc); spDoc.head = makeSpEl('head', spDoc); spDoc.body = makeSpEl('body', spDoc);
  spDoc.documentElement.appendChild(spDoc.head); spDoc.documentElement.appendChild(spDoc.body);
  const dialog = makeSpEl('div', spDoc); dialog.setAttribute('role', 'dialog');
  const panel = makeSpEl('div', spDoc); const h2 = makeSpEl('h2', spDoc); h2.textContent = 'Appearance'; const anchor = makeSpEl('div', spDoc); anchor.className = 'space-y-2';
  panel.appendChild(h2); panel.appendChild(anchor); dialog.appendChild(panel); spDoc.body.appendChild(dialog);
  const repoActions = [];
  globalThis.document = spDoc; globalThis.localStorage = storage;
  globalThis.window = {
    document: spDoc, localStorage: storage,
    __agPrismRepoBridge: ({ action }) => {
      repoActions.push(action);
      if (action === 'storage-health') return { ok: true, totalMb: 1280, mainCount: 18, subagentCount: 42, subagentMb: 780, warn: true };
      if (action === 'prepare-archive') return { ok: true, archivableSubagentCount: 39, archivableSubagentMb: 720, archiveScriptPath: '/tmp/archive-subagents.sh' };
      return { ok: true, noRemote: true, branch: 'local' };
    },
  };
  const spState = settingsPanel.getDefaultSettingsPatch();
  const mount = () => settingsPanel.mountOrSyncSettingsSection({
    version: '1.0.6', getLang: () => spState.language, uiText: (l) => i18nLocales.getUiStrings(l),
    isZh: () => spState.language !== 'en' && spState.language !== 'ja', i18nCore, formatSettingsSummary: () => 'summary',
    resolveSettingRowActiveValue: (k) => spState[k], isSettingButtonMatch: (_k, v, cur) => JSON.parse(v) === cur,
    saveSetting: (k, v) => { spState[k] = v; }, saveSettingsBatch: (p) => Object.assign(spState, p),
    getThoughtTranslateMode: () => spState.thoughtTranslate, handledGroupClicks: new WeakSet(), runSettingsGroupGlide: () => {}, runGuardedMut: (fn) => fn(),
  });
  try {
    mount();
    let sec = spDoc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    sec.querySelector('button[data-ag-cs-subtab="beta"]').click();
    assert.equal(storage.getItem('ag-prism:settings-subtab'), 'beta');
    sec.remove(); mount();
    sec = spDoc.getElementById(settingsPanel.SETTINGS_SEC_ID);
    assert.equal(sec.querySelector('button[data-ag-cs-subtab="beta"]').getAttribute('aria-selected'), 'true');
    assert.equal(sec.querySelector('[data-ag-cs-group="beta"]').hidden, false);
    assert.equal(sec.querySelector('[data-ag-cs-group="appearance"]').hidden, true);
    for (const lang of ['zh-CN', 'zh-TW', 'yue', 'en', 'ja']) {
      const ui = i18nLocales.getUiStrings(lang);
      spState.language = lang; sec.remove(); mount();
      sec = spDoc.getElementById(settingsPanel.SETTINGS_SEC_ID);
      const chip = sec.querySelector('[data-ag-cs-storage-status]');
      const archiveBtn = sec.querySelector('[data-ag-cs-storage-archive="1"]');
      assert.equal(archiveBtn.textContent, ui.storageArchiveBtn);
      await flushAsync(10);
      assert.equal(chip.getAttribute('data-status'), 'warn');
      assert.ok(chip.textContent.includes(ui.storageWarn));
      archiveBtn.click();
      await flushAsync(10);
      assert.equal(chip.getAttribute('data-status'), 'updated');
      assert.ok(chip.textContent.includes('/tmp/archive-subagents.sh'));
    }
    assert.ok(repoActions.includes('storage-health') && repoActions.includes('prepare-archive'));
    assert.equal(fs.readFileSync(path.join(ROOT, 'src/frontend/settings-panel.js'), 'utf8').includes('localRepoPending'), false);
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    if (prevStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevStorage;
  }

  assert.equal(cdp.DEFAULT_CONFIG.sidebarStudio, undefined);
  assert.equal(fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8').includes('data-ag-cs-route'), false);

  const styles = [];
  const mkCssEl = (tag) => ({
    tagName: String(tag).toUpperCase(), style: { setProperty() {}, removeProperty() {} }, children: [], attrs: new Map(), _text: '',
    set textContent(v) { this._text = String(v); if (this.tagName === 'STYLE') styles.push(this._text); },
    get textContent() { return this._text; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); }, getAttribute(k) { return this.attrs.get(k) || null; },
    hasAttribute(k) { return this.attrs.has(k); }, removeAttribute(k) { this.attrs.delete(k); },
    appendChild(c) { this.children.push(c); return c; }, querySelectorAll: () => [], querySelector: () => null,
    addEventListener() {}, removeEventListener() {}, classList: { add() {}, remove() {}, contains: () => false },
  });
  const cssDoc = { readyState: 'complete', documentElement: mkCssEl('html'), head: mkCssEl('head'), body: mkCssEl('body'), createElement: mkCssEl, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, removeEventListener() {} };
  const cssSandbox = {
    document: cssDoc, location: { href: 'vscode-file://vscode-app/workbench.html' }, addEventListener() {}, removeEventListener() {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, MutationObserver: function () { return { observe() {}, disconnect() {} }; },
    ResizeObserver: function () { return { observe() {}, disconnect() {} }; }, matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }), performance: { now: () => 0 }, navigator: { userAgent: '' },
    URL, Map, Set, WeakMap, WeakSet, Promise, console, Math, Date, JSON, Array, Object, String, Number, Boolean, Uint8Array, Float32Array, Intl,
  };
  cssSandbox.window = cssSandbox; cssSandbox.self = cssSandbox; cssSandbox.top = cssSandbox; cssSandbox.globalThis = cssSandbox;
  assert.equal(vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), cssSandbox)?.status, 'ok');
  const effortExpr = cdp.buildEffortSliderChannelExpression(cdp.DEFAULT_CONFIG);
  assert.ok(effortExpr.length > 0);
  vm.runInNewContext(effortExpr, cssSandbox);
  const injectedCss = styles.join('\n');
  assert.equal(/:has\(/.test(injectedCss), false);
  assert.ok(injectedCss.includes("html[data-ces-slider-ready='1'] [data-ces-hide-panel='1']"));
  assert.ok(injectedCss.includes("html[data-ces-slider-ready='1'] [role='menuitem'][data-ces-effort-group-item='1']>.group-hover"));
  assert.equal([...injectedCss.matchAll(/\[role='menu(?:item)?'\]:has\(/g)].length, 0);
  assert.equal(injectedCss.includes('.ces-set-head'), false);
  assert.ok(injectedCss.includes('data-ces-model-selected'));

  for (const rel of ['vendor/omni-viewer/omni-client.js', 'vendor/thought-translator/thought-client.js', 'vendor/thought-translator/thought-settings-ui.js', 'vendor/wallpaper/wallpaper-client.js', 'vendor/wallpaper/wallpaper-settings-ui.js']) {
    const firstLine = fs.readFileSync(path.join(ROOT, rel), 'utf8').split(/\r?\n/)[0];
    assert.ok(firstLine.includes('Obsidian Prism') && !/\bv\d+\.\d+\.\d+/.test(firstLine));
  }
});

test('Windows daemon recovery finds app_storage.json without a marker override', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-boot-recovery-'));
  const appStorage = path.join(dir, 'Antigravity', 'app_storage.json');
  const oldPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const oldAppData = process.env.APPDATA;
  t.after(() => {
    Object.defineProperty(process, 'platform', oldPlatform);
    if (oldAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = oldAppData;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(path.dirname(appStorage));
  fs.writeFileSync(appStorage, JSON.stringify({ runInBackground: true }));
  assert.equal(cdp.suspendAntigravityRunInBackground(appStorage).modified, true);
  const daemon = new PrismDaemon({ rootDir: ROOT, silent: true, logFile: path.join(dir, 'recovery.log') });
  Object.defineProperty(process, 'platform', { value: 'win32' });
  process.env.APPDATA = dir;
  daemon._recoverPendingRunInBackgroundOnBoot();
  assert.equal(JSON.parse(fs.readFileSync(appStorage, 'utf8')).runInBackground, true);
  assert.ok(!fs.existsSync(path.join(path.dirname(appStorage), '.pending-restore-run-in-bg.json')));
});

test('degraded quota snapshots retain renderer time and never reserve a force cooldown', async () => {
  const { QuotaForceRefreshGuard } = await import('../src/daemon/quota-guard.mjs');
  const guard = new QuotaForceRefreshGuard({ now: () => 200000 });
  const data = { buckets: [{ bucketId: 'g-5h', window: '5h', remainingFraction: 0.8 }], sourceUpdatedAt: 1000 };
  for (const flags of [{ refreshCapable: false }, { quotaReadFailed: true }]) {
    assert.equal(guard.recordSuccess({ ...data, ...flags, quotaSource: 'redux-cache' }), 1000);
    assert.equal(guard.getState().lastForceRefreshAt, 0);
    assert.equal(guard.prepare({ forceRefresh: true }).body.forceRefresh, true);
  }
  assert.equal(guard.recordSuccess({ ...data, quotaSource: 'rpc' }), 1000);
  assert.equal(guard.getState().lastForceRefreshAt, 200000);
  assert.equal(guard.prepare({ forceRefresh: true }).action, 'forward');
});

test('shared redaction covers Basic proxy auth, SOCKS and signed URL variants', async () => {
  const { sanitizeSecretText } = await import('../sidecars/daemon/redact.mjs');
  const line = sanitizeSecretText('Proxy-Authorization: Basic aHiddenValue== socks5h://me:Hidden@proxy.test ' +
    'https://host.test/?access_token=Hidden&X-Api-Key=Hidden&X-Amz-Signature=Hidden&ordinary=visible');
  assert.ok(!line.includes('Hidden'));
  assert.ok(line.includes('ordinary=visible'));
});

test('response limits cover identity, compressed, oversized metadata and loopback redirects', async () => {
  const { Readable } = await import('node:stream');
  const { gzipSync } = await import('node:zlib');
  const { buildDecodedBodyStream } = await import('../sidecars/daemon/proxy-fetch-transport.mjs');
  const { requestCdpBrowserClose } = await import('../sidecars/daemon/archive-host-control.mjs');
  const { readResponseBufferWithLimit } = await import('../sidecars/daemon/response-limit.mjs');
  const payload = Buffer.alloc(9000, 'A');
  for (const encoding of ['identity', 'gzip']) {
    const source = Readable.from([encoding === 'gzip' ? gzipSync(payload) : payload]);
    source.headers = { 'content-encoding': encoding };
    const { streamForBody } = buildDecodedBodyStream(source, 1024);
    await assert.rejects(async () => { for await (const chunk of streamForBody) assert.ok(chunk.length <= 1024); }, /exceeded/);
  }
  let cancelled = 0;
  const res = { ok: true, headers: { 'content-length': '2097152' }, body: { cancel() { cancelled++; } } };
  await assert.rejects(readResponseBufferWithLimit(res, 1024), /too_large/);
  for (const redirected of [true, false]) {
    let redirect;
    assert.equal(await requestCdpBrowserClose(9222, {
      fetchImpl: async (_url, opts) => { redirect = opts.redirect; return { ...res, redirected }; },
    }), false);
    assert.equal(redirect, 'error');
  }
  assert.equal(cancelled, 3);
});

test('config locks are owner-bound and a failed log rotation retains every original byte', async t => {
  const { withCrossProcessConfigLock } = await import('../src/security/net-guard.mjs');
  const { DaemonLogger } = await import('../src/daemon/logger.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state');
  let release;
  const pending = withCrossProcessConfigLock(file, async () => {
    await new Promise(resolve => { release = resolve; });
    return withCrossProcessConfigLock(file, () => 42);
  });
  assert.throws(() => withCrossProcessConfigLock(file, () => {}), { code: 'config_write_conflict' });
  release();
  assert.equal(await pending, 42);
  assert.ok(!fs.existsSync(file + '.lock'));
  fs.writeFileSync(file, 'log must remain');
  fs.mkdirSync(file + '.1');
  new DaemonLogger({ logFile: file })._rotateLogFile();
  assert.equal(fs.readFileSync(file, 'utf8'), 'log must remain');
});

test('macOS memory limit clear verifies launchctl and retains failures', async t => {
  const { clearGoMemLimit } = await import('../sidecars/daemon/gomemlimit-service.mjs');
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-launchctl-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  for (const mode of ['unsetenv', 'getenv', 'stale', 'cleared']) {
    const result = await clearGoMemLimit({ platform: 'darwin', homeDir, env: {}, execAsync: async (_bin, args) => {
      if (args[0] === mode) throw new Error('launchctl failed');
      return mode === 'stale' ? '2GiB' : '';
    } });
    assert.equal(result.ok, mode === 'cleared', mode);
  }
});

test('standalone fallback injection resumes paused isolated host localization', async () => {
  const { _createFastConfigRefreshBroadcaster } = require('../inject.js');
  const isolated = [];
  const entry = {
    isolatedHostI18nPaused: true, mainFrameId: 'main',
    contextFrames: new Map([[7, { frameId: 'main', type: 'isolated' }]]),
    session: {
      async evaluate(expr) { return expr === 'refresh' ? { refreshed: false } : { status: 'ok' }; },
      async send(method, params) {
        if (method === 'Runtime.evaluate') isolated.push(params.contextId);
        return { identifier: 'new' };
      },
    },
  };
  await _createFastConfigRefreshBroadcaster({
    attached: new Map([['entry', entry]]), readConfig: () => ({ omniModule: 'off', hostLocalization: 'on' }),
    buildInjectExpression: () => 'boot', buildConfigRefreshExpression: () => 'refresh',
    shouldEnableHostI18n: () => true, buildHostI18nExpression: () => 'localize',
    getThoughtHooks: () => ({}), getInlineDiffHooks: () => ({}),
  })();
  assert.deepEqual(isolated, [7]);
  assert.equal(entry.isolatedHostI18nPaused, false);
});

test('proxy writes invalidate readers immediately and rejected writes leave caches alone', async t => {
  const { saveNetworkProxySync } = await import('../src/daemon/network-proxy-store.mjs');
  const epoch = await import('../sidecars/daemon/proxy-cache-epoch.mjs');
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-epoch-'));
  t.after(() => fs.rmSync(configDir, { recursive: true, force: true }));
  const before = epoch.globalProxyCacheEpoch;
  assert.equal(saveNetworkProxySync({ proxyMode: 'direct' }, { configDir }).ok, true);
  assert.equal(epoch.globalProxyCacheEpoch, before + 1);
  assert.equal(saveNetworkProxySync({ customProxyUrl: 'file:///invalid' }, { configDir }).ok, false);
  assert.equal(epoch.globalProxyCacheEpoch, before + 1);
});

test('flat quota buckets reserve one cooldown and unknown source timestamps stay unknown', async () => {
  const { isValidQuotaSuccess } = await import('../src/daemon/quota-guard.mjs');
  const data = { groups: [], buckets: [{ bucketId: 'g-5h', window: '5h', remainingFraction: 0 }] };
  assert.equal(isValidQuotaSuccess(data), true);
  assert.equal(isValidQuotaSuccess({ response: data }), true);
  assert.equal(isValidQuotaSuccess({ response: { groups: [], buckets: [{ disabled: true }] } }), false);
  const guard = new QuotaForceRefreshGuard({ now: () => 123456 });
  for (const stamp of [null, undefined, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(guard.recordSuccess({ ...data, sourceUpdatedAt: stamp, quotaSource: 'redux-cache', refreshCapable: false }), null);
  }
  assert.equal(guard.recordSuccess({ ...data, sourceUpdatedAt: null }), null);
  assert.equal(guard.recordSuccess({ ...data, sourceUpdatedAt: 0 }), 0);
  assert.equal(guard.recordSuccess(data), 123456);
  const daemon = new PrismDaemon({ quotaCooldownNow: () => 123456 });
  let reads = 0;
  const entry = { pageId: 'remote', detectedScopeKey: 'ssh:home', quotaAccountHash: 'account',
    session: { async evaluate() { reads++; return { ok: true, data }; } } };
  const client = daemon.telemetrySubsystem.createScopedRendererClient(entry, 'ssh:home', { strictEntry: true });
  const read = () => client.call('RetrieveUserQuotaSummary', { forceRefresh: true });
  assert.deepEqual(await read(), await read());
  assert.equal(reads, 1);
  for (const stamp of [null, undefined, NaN, Number.MAX_SAFE_INTEGER, 0]) {
    entry.session.evaluate = async () => ({ ok: true, data: { ...data, quotaSource: 'redux-cache', sourceUpdatedAt: stamp } });
    const result = await client.call('RetrieveUserQuotaSummary');
    assert.equal(result.fetchedAt, stamp === 0 ? 0 : null);
    assert.equal(result.sourceUpdatedAt, result.fetchedAt);
  }
  await daemon.telemetrySubsystem.disposeAll();
});

test('bootstrap secrets are redacted while ordinary query t stays intact', () => {
  for (const redact of [cdp.redactSensitiveUrl, sanitizeSecretText]) {
    const url = 'https://host/?t=123&csrf=a&_workstationAccessToken=b&_cloudshellAccessToken=c#view=chat&t=d';
    assert.equal(redact(url), 'https://host/?t=123&csrf=<REDACTED>&_workstationAccessToken=<REDACTED>&_cloudshellAccessToken=<REDACTED>#view=chat&t=<REDACTED>');
    assert.equal(redact('https://host/#t=abc'), 'https://host/#t=<REDACTED>');
    assert.equal(redact('https://host/#view=chat&csrf=x&t=y'), 'https://host/#view=chat&csrf=<REDACTED>&t=<REDACTED>');
  }
  for (const file of ['installer/setup/Program.cs', 'installer/macos/Setup/main.swift']) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(src, /csrf\|_workstationAccessToken\|_cloudshellAccessToken/);
    assert.match(src, /BootstrapFragmentParamRegex|fragRe/);
  }
});

test('trusted Windows Gemini junctions are limited to three local directory roots', () => {
  const { resolveTrustedWindowsGeminiRootJunction, isTrustedWindowsGeminiRootJunction } = require('../src/utils/fs-safe.cjs');
  const homeDir = path.resolve(os.tmpdir(), 'test-home');
  const root = sub => path.join(homeDir, '.gemini', sub);
  let target = 'D:\\data\\Gemini';
  const fsImpl = {
    lstatSync: () => ({ isSymbolicLink: () => true }),
    statSync: () => ({ isDirectory: () => true }),
    realpathSync: () => target,
  };
  const opts = { homeDir, platform: 'win32', fsImpl };
  for (const sub of ['config', 'antigravity', 'antigravity-cli']) {
    assert.equal(resolveTrustedWindowsGeminiRootJunction(root(sub), opts), target);
    assert.equal(isTrustedWindowsGeminiRootJunction(root(sub), { ...opts, platform: 'linux' }), false);
  }
  for (const sub of ['', 'other', 'antigravity/brain', 'config/private', 'antigravity-ide']) {
    assert.equal(isTrustedWindowsGeminiRootJunction(root(sub), opts), false);
  }
  for (target of ['C:\\Windows\\System32', 'D:\\ProgramData', '\\\\?\\C:\\Windows', '\\\\host\\share', 'C:\\']) {
    assert.equal(isTrustedWindowsGeminiRootJunction(root('config'), opts), false);
  }
});

test('pinned transport rejects unsafe secondary addresses and plaintext public endpoints', async () => {
  const { fetchPinnedDirect } = await import('../sidecars/daemon/proxy-fetch-transport.mjs');
  for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '198.18.0.1']) {
    await assert.rejects(fetchPinnedDirect('https://api.example.com', {}, '93.184.216.34', {
      allowPrivateIp: false, pinnedAddresses: [ip],
    }), /Blocked target host/);
  }
  await assert.rejects(fetchPinnedDirect('http://api.example.com', {}, '93.184.216.34', { allowInsecureHttp: true }), /HTTP/);
});

test('createPinnedLookup handles empty lists and family filters via async ENOTFOUND without OS fallback', async () => {
  const { createPinnedLookup } = await import('../src/security/net-guard.mjs');
  const invoke = (lookup, opts) => new Promise((resolve) => {
    lookup('dual.localhost', opts, (err, addrOrList, fam) => resolve({ err, addrOrList, fam }));
  });
  const emptyLookup = createPinnedLookup([]);
  for (const opts of [{}, { all: true }, 4, { family: 'IPv6' }]) {
    const r = await invoke(emptyLookup, opts);
    assert.equal(r.err?.code, 'ENOTFOUND');
  }
  const v4Only = createPinnedLookup(['104.18.10.66']);
  for (const opts of [6, { family: 6 }, { family: 'IPv6' }, { family: 6, all: true }]) {
    const r = await invoke(v4Only, opts);
    assert.equal(r.err?.code, 'ENOTFOUND');
  }
  assert.deepEqual(await invoke(v4Only, 4), { err: null, addrOrList: '104.18.10.66', fam: 4 });
  assert.deepEqual(await invoke(v4Only, { family: 'IPv4' }), { err: null, addrOrList: '104.18.10.66', fam: 4 });
  assert.deepEqual(await invoke(v4Only, { family: 4, all: true }), { err: null, addrOrList: [{ address: '104.18.10.66', family: 4 }], fam: undefined });
  assert.deepEqual(await invoke(v4Only, { family: 0, all: true }), { err: null, addrOrList: [{ address: '104.18.10.66', family: 4 }], fam: undefined });
});

test('fetchPinnedDirect enables Happy Eyeballs across pre-validated dual-stack addresses', async (t) => {
  const { normalizePinnedAddresses } = await import('../src/security/net-guard.mjs');
  const { fetchPinnedDirect } = await import('../sidecars/daemon/proxy-fetch-transport.mjs');
  assert.deepEqual(
    normalizePinnedAddresses(['2606:4700::6812:b42', '[2606:4700::6812:b42]', 'bad-ip', '104.18.10.66', { address: '104.18.10.66' }]),
    [
      { address: '2606:4700::6812:b42', family: 6 },
      { address: '104.18.10.66', family: 4 },
    ]
  );

  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ host: req.headers.host, ok: true }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => srv.close(r)));
  const port = srv.address().port;

  // ::1 is not listening; Node autoSelectFamily must fall back to validated 127.0.0.1 while keeping Host.
  const directRes = await fetchPinnedDirect(`http://dual.localhost:${port}/ok`, {}, '::1', {
    allowInsecureHttp: true,
    allowPrivateIp: true,
    pinnedAddresses: ['::1', '127.0.0.1'],
  });
  assert.equal(directRes.status, 200);
  const directJson = JSON.parse(await directRes.text());
  assert.equal(directJson.ok, true);
  assert.equal(directJson.host, `dual.localhost:${port}`);
});

test('translator and machine routes pin both validated families with a single lookup and preserve TLS identity', async t => {
  const { default: https } = await import('node:https');
  const { ThoughtTranslatorService } = await import('../vendor/thought-translator/translator-service.mjs');
  const addresses = [{ address: '2606:4700::6812:b42', family: 6 }, { address: '104.18.10.66', family: 4 }];
  let lookups = 0;
  const configDir = makeTempDir('prism-dual-stack-');
  t.after(() => fs.rmSync(configDir, { recursive: true, force: true }));
  const service = new ThoughtTranslatorService({
    configDir,
    dnsLookup: async () => { lookups++; return addresses; },
    resolveSystemProxy: () => null,
  });
  const requests = [];
  t.mock.method(https, 'request', opts => { requests.push(opts); throw new Error('transport captured'); });
  const url = 'https://dual.example.test/v1';
  await assert.rejects(service._request(url, {}, { proxyMode: 'direct' }), /transport captured/);
  await assert.rejects(service._requestMachineRoute({ url }), /transport captured/);
  assert.equal(lookups, 2);
  assert.equal(requests.length, 2);
  for (const opts of requests) {
    assert.equal(opts.servername, 'dual.example.test');
    assert.equal(opts.headers.Host, 'dual.example.test');
    assert.equal(opts.rejectUnauthorized, true);
    assert.equal(opts.autoSelectFamily, true);
    assert.equal(opts.autoSelectFamilyAttemptTimeout, 250);
    const result = await new Promise((resolve, reject) =>
      opts.lookup(opts.hostname, { all: true }, (err, list) => err ? reject(err) : resolve(list)));
    assert.deepEqual(result, addresses);
  }
});
