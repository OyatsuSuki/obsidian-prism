// Cohesive Inline Diff test suite: RPC/security/git-diff boundaries + UX/portal/pointerover regressions
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

import {
  PrismDaemon,
  INLINE_DIFF_BINDING,
  OMNI_BINDING,
  readSafeInlineDiff,
} from '../sidecars/daemon/main.mjs';
import { parseInlineUnifiedDiff } from '../src/daemon/inline-diff-filter.mjs';

const require = createRequire(import.meta.url);
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const installPluginTool = require(path.join(ROOT_DIR, 'tools', 'install-plugin.cjs'));
const inlineDiff = require(path.join(ROOT_DIR, 'vendor', 'inline-diff', 'inline-diff-client.js'));
const cdp = require(path.join(ROOT_DIR, 'cdp.js'));

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

function initTempGitRepo(prefix = 'ag-prism-inline-diff-') {
  const repoDir = makeTempDir(prefix);
  runGit(repoDir, ['init']);
  runGit(repoDir, ['config', 'user.name', 'Prism Test']);
  runGit(repoDir, ['config', 'user.email', 'prism-test@example.invalid']);
  runGit(repoDir, ['config', 'core.autocrlf', 'false']);
  return repoDir;
}

function createInlineDiffTestDom(lang = 'zh-CN', { deferRaf = false } = {}) {
  const winListeners = new Map();
  const rafQueue = [];
  let rafSeq = 1;

  const makeNode = (tag, attrs = {}) => {
    const am = new Map(Object.entries(attrs));
    const kids = [];
    const cls = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    const elListeners = new Map();
    const scrollCalls = [];
    const n = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: kids,
      childNodes: kids,
      parentNode: null,
      parentElement: null,
      isConnected: true,
      scrollTop: 0,
      _scrollCalls: scrollCalls,
      _txt: '',
      style: {
        cssText: '',
        setProperty(k, v) { this[k] = String(v); },
        removeProperty(k) { delete this[k]; },
        getPropertyValue(k) { return this[k] || ''; },
      },
      get id() { return am.get('id') || ''; },
      set id(v) { if (v) am.set('id', String(v)); else am.delete('id'); },
      get className() { return [...cls].join(' '); },
      set className(v) {
        cls.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) cls.add(c);
        if (cls.size) am.set('class', [...cls].join(' '));
        else am.delete('class');
      },
      classList: {
        add: (...c) => { for (const x of c) cls.add(x); am.set('class', [...cls].join(' ')); },
        remove: (...c) => { for (const x of c) cls.delete(x); if (cls.size) am.set('class', [...cls].join(' ')); else am.delete('class'); },
        contains: (c) => cls.has(c),
      },
      get firstChild() { return kids[0] || null; },
      get textContent() { return kids.length && !n._txt ? kids.map((c) => c.textContent).join('') : n._txt; },
      set textContent(v) { kids.length = 0; n._txt = String(v ?? ''); },
      get offsetParent() { return n.parentElement; },
      get offsetTop() {
        if (!n.parentElement) return 0;
        const idx = n.parentElement.children.indexOf(n);
        return idx >= 0 ? idx * 24 : 0;
      },
      scrollTo(arg) {
        scrollCalls.push(arg);
        if (arg && typeof arg === 'object' && Number.isFinite(arg.top)) n.scrollTop = arg.top;
      },
      setAttribute(k, v) { am.set(k, String(v)); if (k === 'class') n.className = v; },
      getAttribute(k) { return am.has(k) ? am.get(k) : null; },
      hasAttribute(k) { return am.has(k); },
      removeAttribute(k) { am.delete(k); if (k === 'class') cls.clear(); },
      appendChild(c) {
        if (c.parentNode && Array.isArray(c.parentNode.children)) {
          const i = c.parentNode.children.indexOf(c);
          if (i >= 0) c.parentNode.children.splice(i, 1);
        }
        c.parentNode = c.parentElement = n;
        kids.push(c);
        return c;
      },
      insertBefore(c, ref) {
        if (c.parentNode && Array.isArray(c.parentNode.children)) {
          const prev = c.parentNode.children.indexOf(c);
          if (prev >= 0) c.parentNode.children.splice(prev, 1);
        }
        c.parentNode = c.parentElement = n;
        const i = ref ? kids.indexOf(ref) : -1;
        if (i >= 0) kids.splice(i, 0, c);
        else kids.push(c);
        return c;
      },
      removeChild(c) {
        const i = kids.indexOf(c);
        if (i >= 0) kids.splice(i, 1);
        c.parentNode = c.parentElement = null;
        return c;
      },
      remove() { n.parentNode?.removeChild(n); },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === n) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      addEventListener(t, fn) { if (!elListeners.has(t)) elListeners.set(t, new Set()); elListeners.get(t).add(fn); },
      removeEventListener(t, fn) { elListeners.get(t)?.delete(fn); },
      dispatchEvent(ev) {
        const e = { target: n, preventDefault() {}, stopPropagation() {}, ...ev };
        for (const fn of elListeners.get(e.type) || []) fn(e);
      },
      click() { n.dispatchEvent({ type: 'click' }); },
      get nextElementSibling() {
        if (!n.parentNode) return null;
        const i = n.parentNode.children.indexOf(n);
        return i >= 0 ? n.parentNode.children[i + 1] || null : null;
      },
      matches(sel) {
        return String(sel || '').split(',').map((p) => p.trim()).some((part) => {
          if (!part) return false;
          if (part.startsWith('.')) return part.slice(1).split('.').every((c) => cls.has(c));
          if (part.startsWith('#')) return am.get('id') === part.slice(1);
          const m = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(part);
          if (m) return m[2] === undefined ? am.has(m[1]) : am.get(m[1]) === m[2];
          return n.tagName === part.toUpperCase();
        });
      },
      closest(s) { let p = n; while (p) { if (p.matches?.(s)) return p; p = p.parentElement; } return null; },
      querySelector(s) { return n.querySelectorAll(s)[0] || null; },
      querySelectorAll(s) {
        const out = [];
        const walk = (x) => { for (const k of x.children) { if (k.matches?.(s)) out.push(k); walk(k); } };
        walk(n);
        return out;
      },
      getBoundingClientRect: () => ({ left: 0, top: n.offsetTop, width: 720, height: 24 }),
    };
    return n;
  };

  const html = makeNode('html', { 'data-ag-cs-lang': lang, 'data-ag-cs-style': '1' });
  const head = makeNode('head');
  const body = makeNode('body');
  html.appendChild(head);
  html.appendChild(body);
  const doc = {
    documentElement: html,
    head,
    body,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };
  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle: (el) => ({ display: 'flex', flexDirection: el?.className?.includes('flex-col') ? 'column' : 'row' }),
    addEventListener(t, fn) { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(fn); },
    removeEventListener(t, fn) { winListeners.get(t)?.delete(fn); },
    dispatchEvent(ev) {
      const e = { preventDefault() {}, stopPropagation() {}, ...ev };
      for (const fn of winListeners.get(e.type) || []) fn(e);
    },
    requestAnimationFrame(fn) {
      const id = rafSeq++;
      if (deferRaf) rafQueue.push({ id, fn });
      else fn(16);
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((r) => r.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    setTimeout,
    clearTimeout,
  };
  const flushRaf = () => { while (rafQueue.length) { const item = rafQueue.shift(); item.fn(16); } };
  return { win, doc, html, body, makeNode, flushRaf };
}

// ── Part 1: Inline Diff RPC, Git Diff & Security Boundaries ─────────────────

test('inline-diff-rpc 1: reads modified git diff, staged (--cached) diff, untracked new file, snapshot, and enforces line/char/byte limits', async () => {
  const repoDir = initTempGitRepo('ag-prism-idiff-git-');
  const outsideDir = makeTempDir('ag-prism-idiff-nongit-');
  try {
    const modFile = path.join(repoDir, 'app.js');
    const stagedFile = path.join(repoDir, 'staged.js');
    const cleanFile = path.join(repoDir, 'clean.js');
    const longFile = path.join(repoDir, 'long.js');

    fs.writeFileSync(modFile, 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n', 'utf8');
    fs.writeFileSync(stagedFile, 'export const v = 1;\nexport const keep = true;\n', 'utf8');
    fs.writeFileSync(cleanFile, 'line1\nline2\n', 'utf8');
    fs.writeFileSync(
      longFile,
      Array.from({ length: 150 }, (_, i) => `const base_${i} = ${i};`).join('\n') + '\n',
      'utf8'
    );

    runGit(repoDir, ['add', '.']);
    runGit(repoDir, ['commit', '-m', 'init']);

    fs.writeFileSync(modFile, 'const a = 1;\nconst b = 200;\nconst b2 = 201;\nconst c = 3;\nconst d = 4;\n', 'utf8');
    const modUri = pathToFileURL(modFile).href;
    const modRes = await readSafeInlineDiff(`${modUri}#L2-L3`);
    assert.equal(modRes.ok, true);
    assert.equal(modRes.mode, 'git-diff');
    assert.equal(modRes.fileName, 'app.js');
    assert.equal(modRes.additions, 2);
    assert.equal(modRes.deletions, 1);
    assert.equal(modRes.truncated, false);
    assert.ok(modRes.lines.some((l) => l.kind === 'hunk' && l.sign === '@@'));
    assert.ok(modRes.lines.some((l) => l.kind === 'del' && l.sign === '-' && l.text === 'const b = 2;'));
    assert.ok(modRes.lines.some((l) => l.kind === 'add' && l.sign === '+' && l.text === 'const b = 200;'));
    assert.ok(modRes.lines.some((l) => l.kind === 'add' && l.sign === '+' && l.text === 'const b2 = 201;'));
    assert.ok(modRes.lines.some((l) => l.kind === 'ctx' && l.sign === ' ' && l.text === 'const a = 1;'));

    if (process.platform === 'win32') {
      const encodedWinUri = modUri.replace(/^file:\/\/\/([A-Za-z]):/, (_, drv) => `file:///${drv.toLowerCase()}%3A`);
      const encodedRes = await readSafeInlineDiff(encodedWinUri);
      assert.equal(encodedRes.ok, true);
      assert.equal(encodedRes.mode, 'git-diff');
      assert.equal(encodedRes.additions, 2);
      assert.equal(encodedRes.deletions, 1);
    }

    fs.writeFileSync(stagedFile, 'export const v = 2;\nexport const keep = true;\nexport const added = 3;\n', 'utf8');
    runGit(repoDir, ['add', 'staged.js']);
    const stagedRes = await readSafeInlineDiff(stagedFile);
    assert.equal(stagedRes.ok, true);
    assert.equal(stagedRes.mode, 'git-diff');
    assert.equal(stagedRes.fileName, 'staged.js');
    assert.equal(stagedRes.additions, 2);
    assert.equal(stagedRes.deletions, 1);
    assert.ok(stagedRes.lines.some((l) => l.kind === 'del' && l.text === 'export const v = 1;'));
    assert.ok(stagedRes.lines.some((l) => l.kind === 'add' && l.text === 'export const added = 3;'));

    const newSubDir = path.join(repoDir, 'fresh-dir');
    fs.mkdirSync(newSubDir, { recursive: true });
    const untrackedFile = path.join(newSubDir, 'brand-new.ts');
    fs.writeFileSync(untrackedFile, 'export const x = 1;\nexport const y = 2;\n', 'utf8');
    const untrackedRes = await readSafeInlineDiff(pathToFileURL(untrackedFile).href);
    assert.equal(untrackedRes.ok, true);
    assert.equal(untrackedRes.mode, 'new-file');
    assert.equal(untrackedRes.fileName, 'brand-new.ts');
    assert.equal(untrackedRes.additions, 2);
    assert.equal(untrackedRes.deletions, 0);
    assert.equal(untrackedRes.truncated, false);
    assert.deepEqual(untrackedRes.lines, [
      { kind: 'add', ln: '1', sign: '+', text: 'export const x = 1;' },
      { kind: 'add', ln: '2', sign: '+', text: 'export const y = 2;' },
    ]);

    const cleanRes = await readSafeInlineDiff(cleanFile);
    assert.equal(cleanRes.ok, true);
    assert.equal(cleanRes.mode, 'snapshot');
    assert.equal(cleanRes.fileName, 'clean.js');
    assert.equal(cleanRes.lines.every((l) => l.kind === 'ctx' && l.sign === ' '), true);
    assert.equal(cleanRes.lines.length, 2);

    const outsideFile = path.join(outsideDir, 'notes.txt');
    fs.writeFileSync(outsideFile, 'hello\nworld\n', 'utf8');
    const outsideRes = await readSafeInlineDiff(outsideFile);
    assert.equal(outsideRes.ok, true);
    assert.equal(outsideRes.mode, 'snapshot');
    assert.equal(outsideRes.fileName, 'notes.txt');
    assert.equal(outsideRes.additions, 0);
    assert.equal(outsideRes.deletions, 0);
    assert.equal(outsideRes.truncated, false);
    assert.deepEqual(outsideRes.lines, [
      { kind: 'ctx', ln: '1', sign: ' ', text: 'hello' },
      { kind: 'ctx', ln: '2', sign: ' ', text: 'world' },
    ]);

    const outsideSecret = path.join(outsideDir, '.env');
    fs.writeFileSync(outsideSecret, 'SECRET_KEY=1\n', 'utf8');
    const outsideSecretRes = await readSafeInlineDiff(outsideSecret);
    assert.equal(outsideSecretRes.ok, false);
    assert.equal(outsideSecretRes.error, 'blocked_sensitive');

    const hugeLine = `const wide = "${'x'.repeat(400)}";`;
    fs.writeFileSync(
      longFile,
      [hugeLine, ...Array.from({ length: 149 }, (_, i) => `const updated_${i} = ${i + 1};`)].join('\n') + '\n',
      'utf8'
    );
    const cappedDiff = await readSafeInlineDiff(longFile);
    assert.equal(cappedDiff.ok, true);
    assert.equal(cappedDiff.mode, 'git-diff');
    assert.equal(cappedDiff.truncated, true);
    assert.equal(cappedDiff.lines.length, 120);
    assert.equal(cappedDiff.lines.every((l) => l.text.length <= 240), true);

    const multiHunkBase = Array.from({ length: 180 }, (_, i) => `const keep_${i} = ${i};`);
    const multiHunkFile = path.join(repoDir, 'multi-hunk.js');
    fs.writeFileSync(multiHunkFile, multiHunkBase.join('\n') + '\n', 'utf8');
    runGit(repoDir, ['add', 'multi-hunk.js']);
    runGit(repoDir, ['commit', '-m', 'add multi-hunk']);
    const leadingAdds = Array.from({ length: 140 }, (_, i) => `const top_insert_${i} = true;`);
    const modifiedMulti = [
      ...leadingAdds,
      ...multiHunkBase.slice(0, 170),
      'const replaced_a = 999;',
      'const replaced_b = 1000;',
      ...multiHunkBase.slice(172),
    ];
    fs.writeFileSync(multiHunkFile, modifiedMulti.join('\n') + '\n', 'utf8');
    const hintedRes = await readSafeInlineDiff(multiHunkFile, { hints: { additions: 2, deletions: 2 } });
    assert.equal(hintedRes.ok, true);
    assert.equal(hintedRes.focused, true);
    assert.ok(hintedRes.lines.some((l) => l.kind === 'del' && l.text.includes('keep_170')));

    const manyNewLinesFile = path.join(repoDir, 'many-lines.txt');
    fs.writeFileSync(
      manyNewLinesFile,
      Array.from({ length: 105 }, (_, i) => `row-${i}-${'z'.repeat(280)}`).join('\n') + '\n',
      'utf8'
    );
    const cappedNew = await readSafeInlineDiff(manyNewLinesFile);
    assert.equal(cappedNew.ok, true);
    assert.equal(cappedNew.mode, 'new-file');
    assert.equal(cappedNew.truncated, true);
    assert.ok(cappedNew.lines.length <= 80);
    assert.equal(cappedNew.lines.every((l) => l.kind === 'add' && l.text.length <= 240), true);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('inline-diff-rpc 2: detects and safely reports binary files (both untracked NUL bytes and git binary diffs)', async () => {
  const repoDir = initTempGitRepo('ag-prism-idiff-bin-');
  try {
    const trackedBin = path.join(repoDir, 'asset.png');
    const untrackedBin = path.join(repoDir, 'raw.bin');
    fs.writeFileSync(trackedBin, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]));
    runGit(repoDir, ['add', 'asset.png']);
    runGit(repoDir, ['commit', '-m', 'add png']);

    fs.writeFileSync(trackedBin, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03]));
    const trackedBinRes = await readSafeInlineDiff(trackedBin);
    assert.equal(trackedBinRes.ok, true);
    assert.equal(trackedBinRes.mode, 'binary');
    assert.equal(trackedBinRes.fileName, 'asset.png');
    assert.deepEqual(trackedBinRes.lines, []);

    fs.writeFileSync(untrackedBin, Buffer.from([0x41, 0x42, 0x00, 0x43, 0x44]));
    const untrackedBinRes = await readSafeInlineDiff(untrackedBin);
    assert.equal(untrackedBinRes.ok, true);
    assert.equal(untrackedBinRes.mode, 'binary');
    assert.equal(untrackedBinRes.fileName, 'raw.bin');
    assert.deepEqual(untrackedBinRes.lines, []);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('inline-diff-rpc 3: blocks UNC/SMB paths, traversal, null bytes, invalid schemes, and sensitive files (including symlink escape)', async () => {
  const tmpDir = makeTempDir('ag-prism-idiff-sec-');
  try {
    for (const unc of [
      '\\\\attacker.invalid\\share\\leak.txt',
      '//attacker.invalid/share/leak.txt',
      '\\\\?\\UNC\\attacker.invalid\\share\\leak.txt',
      '\\\\.\\UNC\\attacker.invalid\\share\\leak.txt',
      '\\/attacker.invalid\\share\\leak.txt',
      '/\\attacker.invalid/share/leak.txt',
      'file://attacker.invalid/share/leak.txt',
      'file:////attacker.invalid/share/leak.txt',
      'file://localhost/c$/Windows/win.ini',
      'file:///%5C%5Cattacker.invalid%5Cshare%5Cleak.txt',
      '\\\\?\\C:\\Windows\\win.ini',
    ]) {
      const res = await readSafeInlineDiff(unc);
      assert.equal(res.ok, false, `UNC path must be rejected: ${unc}`);
      assert.equal(res.error, 'blocked_unc', `Expected blocked_unc for: ${unc}`);
    }

    const sampleFile = path.join(tmpDir, 'safe.js');
    fs.writeFileSync(sampleFile, 'const ok = 1;\n', 'utf8');
    const subDir = path.join(tmpDir, 'sub');
    fs.mkdirSync(subDir, { recursive: true });
    for (const trav of [
      `${subDir}${path.sep}..${path.sep}safe.js`,
      `${pathToFileURL(subDir).href}/../safe.js`,
      `${pathToFileURL(subDir).href}/%2e%2e/safe.js`,
      `${pathToFileURL(subDir).href}/%2E%2E%5Csafe.js`,
    ]) {
      const res = await readSafeInlineDiff(trav);
      assert.equal(res.ok, false, `Traversal must be rejected: ${trav}`);
      assert.equal(res.error, 'blocked_traversal', `Expected blocked_traversal for: ${trav}`);
    }

    for (const bad of [
      '',
      '   ',
      'relative/path/file.js',
      './file.js',
      'http://127.0.0.1:8080/a.js',
      'javascript:alert(1)',
      `${sampleFile}\0.js`,
      `${pathToFileURL(sampleFile).href}%00`,
      'x'.repeat(2049),
    ]) {
      const res = await readSafeInlineDiff(bad);
      assert.equal(res.ok, false, `Invalid URI must be rejected: ${bad.slice(0, 40)}`);
      assert.equal(res.error, 'invalid_uri');
    }

    if (process.platform === 'win32') {
      const adsRes = await readSafeInlineDiff(`${sampleFile}::$DATA`);
      assert.equal(adsRes.ok, false);
      assert.equal(adsRes.error, 'invalid_uri');
    }

    const dirRes = await readSafeInlineDiff(subDir);
    assert.equal(dirRes.ok, false);
    assert.equal(dirRes.error, 'not_a_file');

    const sensitiveRelFiles = [
      'config.json', 'CONFIG.JSON', '.env', '.env.local', '.env.production',
      'tls.key', 'private.pem', 'cert.p12', 'cert.pfx',
      'obsidian-prism-thought.json', 'obsidian-prism-thought-cache.json',
      'model-hub.config.json', 'secrets.json',
      path.join('.ssh', 'id_rsa'), path.join('.aws', 'credentials'),
      path.join('.gnupg', 'secring.gpg'), path.join('.kube', 'config'),
      path.join('.git', 'config'),
    ];
    for (const rel of sensitiveRelFiles) {
      const fp = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      fs.writeFileSync(fp, 'TOP_SECRET=1\n', 'utf8');
      const resRaw = await readSafeInlineDiff(fp);
      assert.equal(resRaw.ok, false, `Sensitive file must be blocked (raw): ${rel}`);
      assert.equal(resRaw.error, 'blocked_sensitive');
      const resUri = await readSafeInlineDiff(pathToFileURL(fp).href);
      assert.equal(resUri.ok, false, `Sensitive file must be blocked (uri): ${rel}`);
      assert.equal(resUri.error, 'blocked_sensitive');
      assert.equal(JSON.stringify(resUri).includes(tmpDir), false, 'Error response must never leak host path');
    }

    for (const sysPath of ['/etc/shadow', 'file:///etc/shadow']) {
      const res = await readSafeInlineDiff(sysPath);
      assert.equal(res.ok, false);
      assert.equal(res.error, 'blocked_sensitive');
    }

    const envTarget = path.join(tmpDir, '.env');
    const benignLink = path.join(tmpDir, 'innocent-readme.txt');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(envTarget, benignLink, 'file');
      symlinkCreated = true;
    } catch {}
    if (symlinkCreated) {
      const linkRes = await readSafeInlineDiff(benignLink);
      assert.equal(linkRes.ok, false, 'Symlink to .env must be blocked after realpathSync');
      assert.equal(linkRes.error, 'blocked_sensitive');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('inline-diff-rpc 4: PrismDaemon registers INLINE_DIFF_BINDING regardless of omniModule, enforces main-frame/docGen/payload guards, and resolves cleanly', async () => {
  const workDir = makeTempDir('ag-prism-idiff-daemon-');
  const targetPluginDir = path.join(workDir, 'obsidian-prism');
  const repoDir = initTempGitRepo('ag-prism-idiff-cdp-repo-');
  let daemon = null;

  try {
    const trackedFile = path.join(repoDir, 'feature.js');
    fs.writeFileSync(trackedFile, 'const x = 1;\n', 'utf8');
    runGit(repoDir, ['add', 'feature.js']);
    runGit(repoDir, ['commit', '-m', 'init']);
    fs.writeFileSync(trackedFile, 'const x = 42;\n', 'utf8');

    await installPluginTool.installPlugin({
      targetDir: targetPluginDir,
      noCdp: true,
      skipHostConfig: true,
      startDaemon: false,
    });
    fs.writeFileSync(
      path.join(targetPluginDir, 'config.json'),
      JSON.stringify({ omniModule: 'off', sidebarStudio: 'off', hostLocalization: 'off' }, null, 2),
      'utf8'
    );

    daemon = new PrismDaemon({
      rootDir: targetPluginDir,
      overridePort: 19991,
      pollIntervalMs: 5000,
      enableAutoUpdateTimer: false,
      silent: true,
    });

    const addedBindings = [];
    const evalCalls = [];
    const listeners = new Map();
    const fakeSession = {
      closed: false,
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      emit(ev, params) {
        for (const fn of listeners.get(ev) || []) fn(params);
      },
      async send(method, params = {}) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'MAIN_F' } } };
        if (method === 'Runtime.enable') {
          this.emit('Runtime.executionContextCreated', { context: { id: 1, auxData: { frameId: 'MAIN_F', isDefault: true, type: 'default' } } });
          this.emit('Runtime.executionContextCreated', { context: { id: 2, auxData: { frameId: 'SUB_IFRAME_F', isDefault: true, type: 'default' } } });
          this.emit('Runtime.executionContextCreated', { context: { id: 3, auxData: { frameId: 'MAIN_F', isDefault: false, type: 'isolated' } } });
          return {};
        }
        if (method === 'Runtime.addBinding') { addedBindings.push(params.name); return {}; }
        if (method === 'Runtime.evaluate') { evalCalls.push({ contextId: params.contextId, expression: String(params.expression || '') }); return {}; }
        if (method === 'Page.addScriptToEvaluateOnNewDocument') return { identifier: 'sc-inline-diff' };
        return {};
      },
      async evaluate() { return { status: 'ok' }; },
      close() { this.closed = true; },
    };

    const origConnect = daemon.cdp.CdpSession.connect;
    daemon.cdp.CdpSession.connect = async () => fakeSession;
    const entry = await daemon.attachTarget({
      id: 'T_INLINE_DIFF',
      title: 'Antigravity',
      url: 'vscode-file://vscode-app/workbench.html',
      webSocketDebuggerUrl: 'ws://127.0.0.1:19991/devtools/page/T_INLINE_DIFF',
    });
    daemon.cdp.CdpSession.connect = origConnect;

    assert.equal(INLINE_DIFF_BINDING, '__agPrismInlineDiffCall');
    assert.ok(addedBindings.includes(INLINE_DIFF_BINDING));
    assert.equal(addedBindings.includes(OMNI_BINDING), false);

    evalCalls.length = 0;
    const validPayload = JSON.stringify({ id: 17, action: 'readInlineDiff', uri: pathToFileURL(trackedFile).href });
    await daemon.handleBindingCall(entry, { name: INLINE_DIFF_BINDING, payload: validPayload, executionContextId: 1 });
    assert.equal(evalCalls.length, 1);
    assert.equal(evalCalls[0].contextId, 1);
    assert.ok(evalCalls[0].expression.startsWith('window.__agPrismInlineDiffResolve?.(17, '));

    let capturedId = null;
    let capturedResp = null;
    const runner = new Function('window', evalCalls[0].expression);
    runner({ __agPrismInlineDiffResolve(id, resp) { capturedId = id; capturedResp = resp; } });
    assert.equal(capturedId, 17);
    assert.equal(capturedResp.ok, true);
    assert.equal(capturedResp.mode, 'git-diff');
    assert.equal(capturedResp.fileName, 'feature.js');
    assert.equal(capturedResp.additions, 1);
    assert.equal(capturedResp.deletions, 1);

    evalCalls.length = 0;
    for (const badCtxId of [2, 3, 999, undefined]) {
      await daemon.handleBindingCall(entry, { name: INLINE_DIFF_BINDING, payload: validPayload, executionContextId: badCtxId });
    }
    assert.equal(evalCalls.length, 0);

    const asciiHuge = JSON.stringify({ id: 21, action: 'readInlineDiff', uri: `file:///${'a'.repeat(17000)}` });
    const utf8Huge = JSON.stringify({ id: 22, action: 'readInlineDiff', uri: '中'.repeat(6000) });
    assert.ok(utf8Huge.length < 16384 && Buffer.byteLength(utf8Huge, 'utf8') > 16384);
    for (const p of [
      null, 12345, '{bad-json', asciiHuge, utf8Huge,
      JSON.stringify({ id: 23, action: 'readInlineDiff', uri: `file:///${'b'.repeat(2050)}` }),
      JSON.stringify({ id: '1', action: 'readInlineDiff', uri: trackedFile }),
      JSON.stringify({ id: -1, action: 'readInlineDiff', uri: trackedFile }),
      JSON.stringify({ id: 24, action: 'execArbitrary', uri: trackedFile }),
      JSON.stringify({ id: 25, action: 'readInlineDiff', uri: 999 }),
    ]) {
      await daemon.handleBindingCall(entry, { name: INLINE_DIFF_BINDING, payload: p, executionContextId: 1 });
    }
    assert.equal(evalCalls.length, 0);

    evalCalls.length = 0;
    const inFlight = daemon.handleBindingCall(entry, {
      name: INLINE_DIFF_BINDING,
      payload: JSON.stringify({ id: 88, action: 'readInlineDiff', uri: pathToFileURL(trackedFile).href }),
      executionContextId: 1,
    });
    fakeSession.emit('Page.frameNavigated', { frame: { id: 'MAIN_F', url: 'https://untrusted.example/navigated' } });
    await inFlight;
    assert.equal(evalCalls.length, 0);

    await daemon.handleBindingCall(entry, {
      name: INLINE_DIFF_BINDING,
      payload: JSON.stringify({ id: 89, action: 'readInlineDiff', uri: pathToFileURL(trackedFile).href }),
      executionContextId: 1,
    });
    assert.equal(evalCalls.length, 0);

    fakeSession.emit('Runtime.executionContextCreated', {
      context: { id: 4, auxData: { frameId: 'MAIN_F', isDefault: true, type: 'default' } },
    });
    const inFlightDestroy = daemon.handleBindingCall(entry, {
      name: INLINE_DIFF_BINDING,
      payload: JSON.stringify({ id: 90, action: 'readInlineDiff', uri: pathToFileURL(trackedFile).href }),
      executionContextId: 4,
    });
    fakeSession.emit('Runtime.executionContextDestroyed', { executionContextId: 4 });
    await inFlightDestroy;
    assert.equal(evalCalls.length, 0);

    const diffSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'inline-diff-service.mjs'), 'utf8');
    const diffFnStart = diffSrc.indexOf('function execGitInlineDiff(');
    assert.ok(diffFnStart > 0);
    const diffSection = diffSrc.slice(diffFnStart);
    assert.ok(diffSection.includes("execFile(\n      'git',"));
    assert.equal(diffSection.includes('shell: true'), false);
    assert.equal(/(?<!\.)\b(?:exec|execSync)\s*\(/.test(diffSection), false);
  } finally {
    if (daemon) await daemon.stop(false).catch(() => {});
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

test('inline-diff-rpc 5: inline-diff-service guards promise.finally with .catch() and never emits UnhandledPromiseRejection on failure paths', async () => {
  const diffSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'daemon', 'inline-diff-service.mjs'), 'utf8');
  assert.match(
    diffSrc,
    /void promise\.finally\(\(\) => \{\s*if \(repoStatusInFlight\.get\(repoKey\) === entry\) repoStatusInFlight\.delete\(repoKey\);\s*\}\)\.catch\(\(\) => \{\}\);/
  );
  assert.match(diffSrc, /INLINE_DIFF_UNSAFE_GIT_CONFIG_FILTER_RE\s*=\s*\/\^\[ \\t\]\*\\\[filter\\s\+\/im;/);

  const rejections = [];
  const onUnhandled = (reason) => { rejections.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  const repoDir = initTempGitRepo('ag-prism-idiff-err-');
  try {
    const fileA = path.join(repoDir, 'a.js');
    fs.writeFileSync(fileA, 'export const a = 1;\n', 'utf8');
    runGit(repoDir, ['add', '.']);
    runGit(repoDir, ['commit', '-m', 'init']);
    fs.writeFileSync(path.join(repoDir, '.git', 'config'), '[core]\n  bare = false\n\t[filter "evil"]\n\tsmudge = calc.exe\n', 'utf8');
    fs.writeFileSync(fileA, 'export const a = 2;\n', 'utf8');
    const results = await Promise.all([
      readSafeInlineDiff(fileA),
      readSafeInlineDiff(path.join(repoDir, 'missing.js')),
    ]);
    assert.equal(results[0].ok, true);
    assert.equal(results[0].mode, 'snapshot');
    assert.equal(results[1].ok, false);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(rejections.length, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    fs.rmSync(repoDir, { recursive: true, force: true });
  }
});

// ── Part 2: Inline Diff UX, Portal Isolation & Performance Regressions ──────

test('Inline Diff UX 1: fixed top header sits outside scrollable body with non-overlapping right-aligned actions (both notice & compact modes)', async () => {
  const { win, doc, body, makeNode } = createInlineDiffTestDom('zh-CN');
  const col = makeNode('div', { class: 'flex flex-col' });
  const cumRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/demo.js' });
  const cumBadge = makeNode('span', { 'data-testid': 'diff-line-count' });
  cumBadge.textContent = '+1 -0';
  cumRow.appendChild(cumBadge);
  col.appendChild(cumRow);

  const exactRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row' });
  const exactBadge = makeNode('span', {
    'data-testid': 'diff-line-count',
    'data-ag-diff-json': JSON.stringify({ file: 'exact.js', startLine: 11, oldText: 'const a = 1;', newText: 'const a = 2;' }),
  });
  exactBadge.textContent = '+1 -1';
  exactRow.appendChild(exactBadge);
  col.appendChild(exactRow);
  body.appendChild(col);

  win.__agPrismInlineDiffCall = (raw) => {
    const req = JSON.parse(raw);
    queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
      ok: true,
      mode: 'git-diff',
      fileName: 'demo.js',
      additions: 4,
      deletions: 3,
      cumulativeDiff: true,
      focused: true,
      focusHunk: 1,
      truncated: false,
      totalLines: 10,
      lines: [
        { kind: 'hunk', ln: '', sign: '@@', text: '@@ -3,4 +3,4 @@' },
        { kind: 'del', ln: '3', sign: '-', text: 'const old3 = 1;' },
        { kind: 'del', ln: '4', sign: '-', text: 'const old4 = 2;' },
        { kind: 'del', ln: '5', sign: '-', text: 'const old5 = 3;' },
        { kind: 'add', ln: '3', sign: '+', text: 'const new3 = 10;' },
        { kind: 'add', ln: '4', sign: '+', text: 'const new4 = 20;' },
        { kind: 'add', ln: '5', sign: '+', text: 'const new5 = 30;' },
        { kind: 'hunk', ln: '', sign: '@@', text: '@@ -11,2 +11,3 @@' },
        { kind: 'ctx', ln: '11', sign: ' ', text: 'function keep() {' },
        { kind: 'add', ln: '12', sign: '+', text: '  return 42;' },
      ],
    }));
  };

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'zh-CN' });
  try {
    assert.equal(client.toggleInlineDiffPreview(cumBadge, { noAnim: true }), true);
    assert.equal(client.toggleInlineDiffPreview(exactBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));

    const cumBox = cumRow.nextElementSibling;
    const cumCard = cumBox.querySelector('.ag-cs-inline-diff-card');
    const cumTop = cumCard.querySelector('.ag-cs-inline-diff-top');
    const cumBody = cumCard.querySelector('.ag-cs-inline-diff-body');
    const cumNote = cumTop?.querySelector('.ag-cs-inline-diff-note');
    const cumActs = cumTop?.querySelector('.ag-cs-inline-diff-float-acts');
    assert.ok(cumTop && cumBody);
    assert.equal(cumCard.children[0], cumTop);
    assert.equal(cumCard.children[1], cumBody);
    assert.equal(cumTop.classList.contains('is-compact'), false);
    assert.ok(cumNote && cumNote.textContent.includes('(+4 -3)'));
    assert.equal(cumBody.querySelector('.ag-cs-inline-diff-note'), null);
    assert.ok(cumActs);
    assert.equal(cumBody.querySelector('.ag-cs-inline-diff-float-acts'), null);
    assert.equal(cumBox.querySelector('.ag-cs-inline-diff-head'), null);
    assert.equal(cumBox.querySelector('.ag-cs-inline-diff-bar'), null);

    const exactBox = exactRow.nextElementSibling;
    const exactTop = exactBox.querySelector('.ag-cs-inline-diff-top');
    const exactBody = exactBox.querySelector('.ag-cs-inline-diff-body');
    assert.ok(exactTop && exactTop.classList.contains('is-compact'));
    assert.equal(exactTop.querySelector('.ag-cs-inline-diff-note'), null);
    assert.ok(exactTop.querySelector('.ag-cs-inline-diff-float-acts'));
    assert.equal(exactBody.querySelector('[data-ag-diff-focus="1"]'), null);

    assert.ok(inlineDiff.INLINE_DIFF_CSS.includes('.ag-cs-inline-diff-top{display:flex;'));
    assert.ok(inlineDiff.INLINE_DIFF_CSS.includes('.ag-cs-inline-diff-float-acts{position:static;'));

    const snapRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/non-git/readme.md' });
    const snapBadge = makeNode('span', { 'data-testid': 'diff-line-count' });
    snapBadge.textContent = '+2 -0';
    snapRow.appendChild(snapBadge);
    col.appendChild(snapRow);
    win.__agPrismInlineDiffCall = (raw) => {
      const req = JSON.parse(raw);
      queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
        ok: true,
        mode: 'snapshot',
        fileName: 'readme.md',
        additions: 0,
        deletions: 0,
        truncated: false,
        totalLines: 2,
        lines: [
          { kind: 'ctx', ln: '1', sign: ' ', text: '# Doc' },
          { kind: 'ctx', ln: '2', sign: ' ', text: 'Hello' },
        ],
      }));
    };
    assert.equal(client.toggleInlineDiffPreview(snapBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));
    const snapBox = snapRow.nextElementSibling;
    const snapTop = snapBox.querySelector('.ag-cs-inline-diff-top');
    const snapBody = snapBox.querySelector('.ag-cs-inline-diff-body');
    assert.ok(snapTop && !snapTop.classList.contains('is-compact') && snapTop.querySelector('.ag-cs-inline-diff-note'));
    assert.equal(snapBody.querySelector('.ag-cs-inline-diff-note'), null);
    assert.equal(snapBody.querySelector('[data-ag-diff-focus="1"]'), null);
  } finally {
    client.destroy();
  }
});

test('Inline Diff UX 2: strict ascending line numbers (no hunk inversion) + matching step focus highlight & auto smooth scroll inside body', async () => {
  const rawDiff = [
    'diff --git a/demo.js b/demo.js',
    '--- a/demo.js',
    '+++ b/demo.js',
    '@@ -3,4 +3,4 @@',
    '-const a = 1;',
    '-const b = 2;',
    '-const c = 3;',
    '+const a = 10;',
    '+const b = 20;',
    '+const c = 30;',
    ' const keep = true;',
    '@@ -11,4 +11,5 @@',
    ' function tail() {',
    '   const x = 1;',
    '+  const addedInThisStep = 2;',
    '   return x;',
    ' }',
  ].join('\n');

  const parsed = parseInlineUnifiedDiff(rawDiff, { hints: { additions: 1, deletions: 0 } });
  assert.equal(parsed.cumulativeDiff, true);
  assert.equal(parsed.focusedByHint, true);
  assert.equal(parsed.focusHunk, 1);
  const lnSeq = parsed.lines.filter((l) => l.kind !== 'hunk').map((l) => Number(l.ln));
  assert.equal(lnSeq[0], 3);
  assert.ok(lnSeq.indexOf(3) < lnSeq.indexOf(11));
  assert.ok(lnSeq.indexOf(11) < lnSeq.indexOf(13));

  const repoDir = initTempGitRepo('ag-prism-idiff-ux-order-');
  try {
    const fp = path.join(repoDir, 'order.js');
    const base = Array.from({ length: 140 }, (_, i) => `const r_${i + 1} = ${i + 1};`);
    fs.writeFileSync(fp, base.join('\n') + '\n', 'utf8');
    runGit(repoDir, ['add', 'order.js']);
    runGit(repoDir, ['commit', '-m', 'init']);
    const mod = base.map((l, i) => {
      if (i >= 2 && i < 6) return `const early_${i + 1} = ${i + 100};`;
      if (i === 120) return `${l}\nconst single_step_add = true;`;
      return l;
    });
    fs.writeFileSync(fp, mod.join('\n') + '\n', 'utf8');
    const res = await readSafeInlineDiff(fp, { hints: { additions: 1, deletions: 0 }, maxDiffLines: 120 });
    assert.equal(res.ok, true);
    assert.equal(res.cumulativeDiff, true);
    assert.equal(res.focusHunk, 1);
    const earlyPos = res.lines.findIndex((l) => l.text.includes('early_3'));
    const latePos = res.lines.findIndex((l) => l.text.includes('single_step_add'));
    assert.ok(earlyPos >= 0 && latePos > earlyPos);
  } finally {
    fs.rmSync(repoDir, { recursive: true, force: true });
  }

  const { win, doc, body, makeNode, flushRaf } = createInlineDiffTestDom('en', { deferRaf: true });
  const col = makeNode('div', { class: 'flex flex-col' });
  const row = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/demo.js' });
  const badge = makeNode('span', { 'data-testid': 'diff-line-count' });
  badge.textContent = '+1 -0';
  row.appendChild(badge);
  col.appendChild(row);
  body.appendChild(col);

  win.__agPrismInlineDiffCall = (raw) => {
    const req = JSON.parse(raw);
    queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
      ok: true,
      mode: 'git-diff',
      fileName: 'demo.js',
      additions: 4,
      deletions: 3,
      cumulativeDiff: true,
      truncated: false,
      totalLines: parsed.lines.length,
      lines: parsed.lines,
    }));
  };

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'en' });
  try {
    assert.equal(client.toggleInlineDiffPreview(badge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));

    const box = row.nextElementSibling;
    const diffBody = box.querySelector('.ag-cs-inline-diff-body');
    const codeRows = diffBody.querySelectorAll('.ag-cs-inline-diff-line').filter((el) => !el.classList.contains('is-hunk'));
    const renderedLns = codeRows.map((el) => Number(el.querySelector('.ag-cs-inline-diff-ln')?.textContent));
    assert.equal(renderedLns[0], 3);
    assert.ok(renderedLns.indexOf(3) < renderedLns.indexOf(11));

    const stepTag = diffBody.querySelector('.ag-cs-inline-diff-step-tag');
    assert.ok(stepTag);
    assert.equal(stepTag.textContent, 'This step');
    const focusLines = diffBody.querySelectorAll('.ag-cs-inline-diff-line.is-focus');
    assert.ok(focusLines.length >= 4);
    assert.equal(focusLines[0].classList.contains('is-focus-start'), true);
    assert.equal(focusLines[focusLines.length - 1].classList.contains('is-focus-end'), true);
    assert.ok(focusLines.some((el) => el.textContent.includes('addedInThisStep')));

    assert.equal(diffBody._scrollCalls.length, 0);
    flushRaf();
    assert.equal(diffBody._scrollCalls.length, 1);
    assert.ok(diffBody._scrollCalls[0].top > 0);
    assert.equal(diffBody._scrollCalls[0].behavior, 'smooth');

    const leadRow = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/lead.js' });
    const leadBadge = makeNode('span', { 'data-testid': 'diff-line-count' });
    leadBadge.textContent = '+3 -3';
    leadRow.appendChild(leadBadge);
    col.appendChild(leadRow);
    win.__agPrismInlineDiffCall = (raw) => {
      const req = JSON.parse(raw);
      queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, {
        ok: true,
        mode: 'git-diff',
        fileName: 'lead.js',
        additions: 4,
        deletions: 3,
        cumulativeDiff: true,
        focused: true,
        focusHunk: 0,
        truncated: false,
        totalLines: parsed.lines.length,
        lines: parsed.lines,
      }));
    };
    assert.equal(client.toggleInlineDiffPreview(leadBadge, { noAnim: true }), true);
    await new Promise((r) => setTimeout(r, 20));
    const leadBody = leadRow.nextElementSibling.querySelector('.ag-cs-inline-diff-body');
    const leadSep = leadBody.querySelector('.ag-cs-inline-diff-focus-sep');
    assert.ok(leadSep && leadSep.querySelector('.ag-cs-inline-diff-step-tag')?.textContent === 'This step');
    assert.equal(leadBody.children[0], leadSep);
    flushRaf();
  } finally {
    client.destroy();
  }
});

test('Inline Diff UX 3: #ag-prism-overlay-portal lazy creation, reuse, contain:layout style, and safe destroy cleanup', () => {
  const { win, doc, body, makeNode } = createInlineDiffTestDom('zh-CN');
  const col = makeNode('div', { class: 'flex flex-col' });
  const row = makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row' });
  const badge = makeNode('span', {
    'data-testid': 'diff-line-count',
    'data-ag-diff-json': JSON.stringify({ file: 'portal.js', uri: 'file:///C:/repo/portal.js', oldText: 'a', newText: 'b' }),
  });
  badge.textContent = '+1 -1';
  row.appendChild(badge);
  col.appendChild(row);
  body.appendChild(col);

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'zh-CN' });
  try {
    let prevented = false;
    win.dispatchEvent({
      type: 'contextmenu',
      target: badge,
      clientX: 180,
      clientY: 220,
      preventDefault() { prevented = true; },
      stopPropagation() {},
    });
    assert.equal(prevented, true);
    const portal = doc.getElementById('ag-prism-overlay-portal');
    assert.ok(portal);
    assert.equal(portal.parentElement, body);
    assert.equal(portal.getAttribute('data-ag-owned'), '1');
    assert.equal(portal.getAttribute('translate'), 'no');
    assert.ok(portal.style.cssText.includes('contain:layout style'));

    const menu = portal.querySelector('.ag-cs-diff-ctx-menu');
    assert.ok(menu && menu.parentElement === portal);
    assert.equal(menu.style.pointerEvents, 'auto');
    assert.equal(menu.style.contain, 'layout style');

    assert.equal(client.closeMenuIfOpen(), true);
    assert.equal(portal.querySelector('.ag-cs-diff-ctx-menu'), null);
    assert.equal(doc.getElementById('ag-prism-overlay-portal'), portal);

    win.dispatchEvent({ type: 'contextmenu', target: badge, clientX: 200, clientY: 240, preventDefault() {}, stopPropagation() {} });
    assert.equal(body.querySelectorAll('#ag-prism-overlay-portal').length, 1);

    const siblingOverlay = makeNode('div', { class: 'ag-cs-ctx-menu' });
    portal.appendChild(siblingOverlay);
    client.destroy();
    assert.equal(portal.querySelector('.ag-cs-diff-ctx-menu'), null);
    assert.equal(doc.getElementById('ag-prism-overlay-portal'), portal);
    assert.equal(siblingOverlay.parentElement, portal);

    siblingOverlay.remove();
    const client2 = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'zh-CN' });
    client2.destroy();
    assert.equal(doc.getElementById('ag-prism-overlay-portal'), null);
  } finally {
    client.destroy();
  }
});

test('Inline Diff UX 4: 300Hz anti-degradation redline, 4-locale step badge 0-CJK, merged chip CSS & budgets', () => {
  const css = inlineDiff.INLINE_DIFF_CSS;
  const blurNoneRules = css.split('\n').filter((l) => /backdrop-filter\s*:\s*none/i.test(l));
  assert.ok(blurNoneRules.length >= 1);
  for (const rule of blurNoneRules) {
    assert.equal(rule.includes('data-ag-cs-win-blur'), false);
    assert.equal(rule.includes('data-ag-pp-open'), false);
    assert.equal(rule.includes('data-ag-cs-resizing'), false);
    assert.equal(rule.includes('data-ag-scrolling'), false);
  }
  assert.ok(blurNoneRules.some((r) => r.includes('data-ag-cs-perf-mode="performance"') && r.includes('data-ag-cs-motion="off"')));

  const src = fs.readFileSync(path.join(ROOT_DIR, 'vendor/inline-diff/inline-diff-client.js'), 'utf8');
  const m = /inlineDiffStepBadge\s*:\s*\{([^\n]+)\}/.exec(src);
  assert.ok(m, 'DIFF_FALLBACK must define inlineDiffStepBadge');
  const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  for (const loc of ['zh-CN', 'en', 'ja', 'de']) {
    const lm = new RegExp(`['"]?${loc}['"]?\\s*:\\s*'([^']+)'`).exec(m[1]);
    assert.ok(lm && lm[1].length > 0, `inlineDiffStepBadge[${loc}] missing`);
    if (['en', 'de'].includes(loc)) {
      assert.equal(CJK_RE.test(lm[1]), false, `inlineDiffStepBadge[${loc}] leaked CJK: ${lm[1]}`);
    }
  }

  const chipLine = css.split('\n').find((l) => l.includes('[data-ag-diff-chip="1"]{')) || '';
  assert.ok(chipLine.includes('min-width:0 !important;max-width:100% !important;flex:0 1 auto;'));
  assert.ok(chipLine.includes('margin:0 !important;') && !/margin\s*:\s*0\s+-/.test(chipLine));
  assert.ok(chipLine.includes('[data-ag-diff-chip-file="1"] :is([data-testid="entity-pill"],.inline-pill){background:transparent !important;border-color:transparent !important;border-width:0 !important;'));

  const srcBytes = fs.statSync(path.join(ROOT_DIR, 'vendor/inline-diff/inline-diff-client.js')).size;
  assert.ok(srcBytes <= 69394, `inline-diff-client.js ${srcBytes} B exceeds 69,394 B ratchet`);
  const report = cdp.getChannelBudgetReport(cdp.DEFAULT_CONFIG, { noDiskCache: true });
  const ch6 = report.channels.find((c) => c.id === 'inlineDiff');
  assert.ok(ch6 && ch6.bytes > 0 && ch6.bytes <= 57344, `Channel 6 inlineDiff ${ch6?.bytes} B exceeds 57,344 B budget`);
});

test('Inline Diff UX 5: window pointerover executes strictly 0 getComputedStyle and 0 getBoundingClientRect while prefetching conversation diff badges', async () => {
  const { win, doc, body, makeNode } = createInlineDiffTestDom('zh-CN');
  let gcsCalls = 0;
  let rectCalls = 0;
  let prefetchCalls = 0;

  const origGcs = win.getComputedStyle;
  win.getComputedStyle = (el) => { gcsCalls++; return origGcs(el); };
  const wrapRect = (el) => {
    const orig = el.getBoundingClientRect;
    el.getBoundingClientRect = () => { rectCalls++; return orig(); };
    return el;
  };

  let cur = wrapRect(makeNode('div', { class: 'prose-root' }));
  body.appendChild(cur);
  for (let i = 0; i < 20; i++) {
    const next = wrapRect(makeNode('div', { class: `nested-lvl-${i}` }));
    cur.appendChild(next);
    cur = next;
  }
  const deepSpan = wrapRect(makeNode('span'));
  deepSpan.textContent = 'ordinary text';
  cur.appendChild(deepSpan);

  const conv = wrapRect(makeNode('div', { 'data-testid': 'conversation-view' }));
  const row = wrapRect(makeNode('div', { class: 'group flex w-full', 'data-testid': 'tool-call-row', 'data-ag-diff-uri': 'file:///C:/repo/fast.js' }));
  const badge = wrapRect(makeNode('span', { 'data-testid': 'diff-line-count' }));
  badge.textContent = '+3 -1';
  row.appendChild(badge);
  conv.appendChild(row);
  body.appendChild(conv);

  win.__agPrismInlineDiffCall = (raw) => {
    prefetchCalls++;
    const req = JSON.parse(raw);
    queueMicrotask(() => win.__agPrismInlineDiffResolve?.(req.id, { ok: true, mode: 'git-diff', fileName: 'fast.js', additions: 3, deletions: 1, totalLines: 1, lines: [] }));
  };

  const client = inlineDiff.createInlineDiffClient({ win, doc, getLang: () => 'zh-CN' });
  try {
    for (let i = 0; i < 10; i++) {
      win.dispatchEvent({ type: 'pointerover', target: deepSpan });
    }
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(gcsCalls, 0);
    assert.equal(rectCalls, 0);
    assert.equal(prefetchCalls, 0);

    win.dispatchEvent({ type: 'pointerover', target: badge });
    await new Promise((r) => setTimeout(r, 140));
    assert.equal(gcsCalls, 0);
    assert.equal(rectCalls, 0);
    assert.equal(prefetchCalls, 1);
  } finally {
    client.destroy();
  }
});

test('Inline Diff retries synchronous failures, deduplicates live requests and ignores late replies after remount', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { win, doc, body, makeNode } = createInlineDiffTestDom();
  const conv = makeNode('div', { 'data-testid': 'conversation-view' });
  const row = makeNode('div', { class: 'group flex w-full', 'data-ag-diff-uri': 'file:///repo/change.js' });
  const badge = makeNode('span', { 'data-testid': 'diff-line-count' });
  badge.textContent = '+3 -1';
  row.appendChild(badge);
  conv.appendChild(row);
  body.appendChild(conv);
  const ids = [];
  const hover = () => {
    win.dispatchEvent({ type: 'pointerover', target: badge });
    t.mock.timers.tick(111);
  };
  let client = inlineDiff.createInlineDiffClient({ win, doc });
  win.__agPrismInlineDiffCall = raw => {
    const id = JSON.parse(raw).id;
    ids.push(id);
    if (ids.length === 1) throw new Error('offline');
    if (ids.length === 2) win.__agPrismInlineDiffResolve(id, { ok: false, error: 'temporary' });
  };
  try {
    hover();
    hover();
    assert.equal(ids.length, 2);
    assert.equal(client.getDebugState().pendingSize, 0);
    hover();
    hover();
    assert.equal(ids.length, 3);
    t.mock.timers.tick(5500);
    hover();
    assert.equal(ids.length, 4);
    client.destroy();
    assert.equal(client.getDebugState().pendingSize, 0);
    client = inlineDiff.createInlineDiffClient({ win, doc });
    hover();
    assert.ok(ids[4] > ids[3]);
    win.__agPrismInlineDiffResolve(ids[3], { ok: true });
    assert.equal(client.getDebugState().pendingSize, 1);
    win.__agPrismInlineDiffResolve(ids[4], { ok: true });
    hover();
    assert.equal(ids.length, 5, 'successful response cached');
    for (let i = 0; i < 34; i++) {
      row.setAttribute('data-ag-diff-uri', 'file:///repo/change-' + i + '.js');
      hover();
    }
    assert.equal(client.getDebugState().pendingSize, 32);
    row.setAttribute('data-ag-diff-uri', 'file:///repo/change-0.js');
    hover();
    assert.equal(ids.length, 40, 'evicted requests can be retried');
  } finally { client.destroy(); }
});
