import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import {
  WORKBENCH_I18N,
  detectWorkbenchKind,
  parseDelimitedTable,
  parseJsonLinesTable,
  formatTimecodeMs,
  renderWorkbenchHtml,
} from '../vendor/omni-viewer/workbench-page.mjs';
import {
  OmniServer,
  OMNI_BINDING,
  OMNI_VERSION,
  isSensitiveFilePath,
  isBlockedUncPath,
  detectPreviewKind,
} from '../vendor/omni-viewer/omni-server.mjs';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const WORKBENCH_FILE = path.resolve(__dirname, '../vendor/omni-viewer/workbench-page.mjs');
const CLIENT_PATH = path.join(ROOT_DIR, 'vendor', 'omni-viewer', 'omni-client.js');
const SELF_TEST_FILE = fileURLToPath(import.meta.url);
const omniMod = require(CLIENT_PATH);

// ── Lightweight DOM + VM Harness for Executing Rendered Workbench Pages ─────

class MockStyle {
  constructor() {
    this._props = new Map();
  }
  setProperty(k, v) {
    this._props.set(k, String(v));
  }
  getPropertyValue(k) {
    return this._props.get(k) || '';
  }
}

class MockElement {
  constructor(tagName, ownerDoc) {
    this.tagName = String(tagName || 'div').toUpperCase();
    this.ownerDocument = ownerDoc;
    this.id = '';
    this.className = '';
    this.title = '';
    this.type = '';
    this.value = '';
    this.placeholder = '';
    this.src = '';
    this.srcdoc = '';
    this.href = '';
    this.download = '';
    this.alt = '';
    this.hidden = false;
    this.disabled = false;
    this.controls = false;
    this.loop = false;
    this.playsInline = false;
    this.selected = false;
    this.style = new MockStyle();
    this.children = [];
    this.parentNode = null;
    this._attrs = new Map();
    this._listeners = new Map();
    this._text = '';
    this._innerHTML = '';
    this.clientWidth = this.tagName === 'CANVAS' ? 600 : 800;
    this.clientHeight = this.tagName === 'CANVAS' ? 112 : 500;

    // Media simulation fields
    this.readyState = 4;
    this.paused = true;
    this.ended = false;
    this.currentTime = 0;
    this.duration = 12.5;
    this.playbackRate = 1;
    this.videoWidth = 1920;
    this.videoHeight = 1080;

    // Canvas simulation fields
    this.width = 300;
    this.height = 150;
    this._drawCalls = 0;
  }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [];
    this._innerHTML = '';
    this._text = String(v ?? '');
  }

  get innerHTML() {
    if (!this._innerHTML && this.children.length > 0) {
      return this.children.map((c) => c._serializeMockXml()).join('');
    }
    return this._innerHTML;
  }
  set innerHTML(v) {
    const html = String(v ?? '');
    this._innerHTML = html;
    this._text = '';
    this.children = [];
    if (/<svg[\s>]/i.test(html)) {
      const svgNode = new MockElement('svg', this.ownerDocument);
      const vb = html.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
      if (vb) svgNode.setAttribute('viewBox', vb[1]);
      svgNode.parentNode = this;
      this.children.push(svgNode);
    }
  }

  _serializeMockXml() {
    const escTxt = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const escAtt = (s) => escTxt(s).replace(/"/g, '&quot;');
    if (this._isText) return escTxt(this._text);
    const name = this._origTag || this.tagName.toLowerCase();
    let out = `<${name}`;
    for (const [k, v] of this._attrs.entries()) {
      out += ` ${k}="${escAtt(v)}"`;
    }
    if (this.children.length === 0 && !this._text) {
      return `${out}/>`;
    }
    out += '>';
    if (this._text) out += escTxt(this._text);
    for (const c of this.children) {
      out += c._serializeMockXml();
    }
    out += `</${name}>`;
    return out;
  }

  setAttribute(k, v) {
    const val = String(v);
    this._attrs.set(k, val);
    if (k === 'id') this.id = val;
    if (k === 'class') this.className = val;
  }
  getAttribute(k) {
    return this._attrs.has(k) ? this._attrs.get(k) : null;
  }
  removeAttribute(k) {
    this._attrs.delete(k);
    if (k === 'src') this.src = '';
  }

  get firstChild() {
    return this.children[0] || null;
  }

  insertBefore(child, refNode) {
    if (!child) return child;
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx >= 0) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    const refIdx = refNode ? this.children.indexOf(refNode) : -1;
    if (refIdx >= 0) this.children.splice(refIdx, 0, child);
    else this.children.push(child);
    return child;
  }

  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx >= 0) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        const span = new MockElement('span', this.ownerDocument);
        span.textContent = n;
        this.appendChild(span);
      } else if (n) {
        this.appendChild(n);
      }
    }
  }

  replaceChildren(...nodes) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._text = '';
    this._innerHTML = '';
    this.append(...nodes);
  }

  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  contains(target) {
    if (target === this) return true;
    for (const c of this.children) {
      if (c.contains(target)) return true;
    }
    return false;
  }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  dispatchEvent(type, init = {}) {
    const ev = {
      type,
      target: this,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...init,
    };
    const set = this._listeners.get(type);
    if (set) {
      for (const fn of Array.from(set)) fn(ev);
    }
    const propHandler = this[`on${type}`];
    if (typeof propHandler === 'function') propHandler(ev);
    return ev;
  }

  click() {
    return this.dispatchEvent('click', { button: 0 });
  }
  select() {}
  setPointerCapture() {}
  releasePointerCapture() {}

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  play() {
    this.paused = false;
    this.dispatchEvent('play');
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.dispatchEvent('pause');
  }
  load() {}

  getContext(kind) {
    if (kind !== '2d') return null;
    const self = this;
    return {
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      setTransform() {},
      clearRect() {},
      fillRect() {
        self._drawCalls += 1;
      },
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {
        self._drawCalls += 1;
      },
      drawImage() {
        self._drawCalls += 1;
      },
    };
  }

  toBlob(cb, mime = 'image/png') {
    const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: mime });
    cb(blob);
  }

  matchesSelector(sel) {
    if (this._isText) return false;
    if (sel.startsWith('#')) return this.id === sel.slice(1);
    if (sel.startsWith('.')) {
      const cls = sel.slice(1);
      return this.className.split(/\s+/).includes(cls);
    }
    return this.tagName === sel.toUpperCase();
  }

  querySelector(sel) {
    for (const c of this.children) {
      if (c.matchesSelector(sel)) return c;
      const found = c.querySelector(sel);
      if (found) return found;
    }
    return null;
  }

  querySelectorAll(sel) {
    const out = [];
    for (const c of this.children) {
      if (c.matchesSelector(sel)) out.push(c);
      out.push(...c.querySelectorAll(sel));
    }
    return out;
  }
}

function bootRenderedWorkbenchInVm(html, options = {}) {
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
  assert.ok(scriptMatch, 'rendered HTML should contain an inline <script>');
  const inlineCode = scriptMatch[1];

  // Validate syntax via vm.Script compilation
  const compiled = new vm.Script(inlineCode, { filename: 'workbench-inline.js' });

  const doc = {
    title: '',
    documentElement: null,
    body: null,
    fonts: {
      added: [],
      add(face) {
        this.added.push(face);
      },
    },
    createElement(tag) {
      const el = new MockElement(tag, doc);
      el._origTag = String(tag || 'div');
      return el;
    },
    createElementNS(_ns, tag) {
      const el = new MockElement(tag, doc);
      el._origTag = String(tag || 'svg');
      return el;
    },
    createTextNode(txt) {
      const t = new MockElement('#text', doc);
      t._isText = true;
      t._text = String(txt ?? '');
      return t;
    },
    getElementById(id) {
      return doc.documentElement.querySelector(`#${id}`);
    },
    execCommand() {
      return true;
    },
  };

  const htmlEl = new MockElement('html', doc);
  const htmlTagMatch = html.match(/<html\s+([^>]+)>/i);
  if (htmlTagMatch) {
    const attrRe = /([a-z0-9_-]+)="([^"]*)"/gi;
    for (const m of htmlTagMatch[1].matchAll(attrRe)) {
      htmlEl.setAttribute(m[1], m[2]);
    }
  }
  const bodyEl = new MockElement('body', doc);
  htmlEl.appendChild(bodyEl);
  doc.documentElement = htmlEl;
  doc.body = bodyEl;

  for (const [id, tag, cls] of [
    ['wb-kind-badge', 'span', 'wb-badge'],
    ['wb-title', 'span', 'wb-filename'],
    ['wb-meta-pills', 'div', 'wb-top-left'],
    ['wb-mode-tools', 'div', 'wb-top-right'],
    ['wb-stage', 'main', ''],
    ['wb-toast', 'div', ''],
  ]) {
    const node = new MockElement(tag, doc);
    node.setAttribute('id', id);
    if (cls) node.className = cls;
    bodyEl.appendChild(node);
  }

  let nextRafId = 1;
  const rafCallbacks = new Map();
  const requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafCallbacks.set(id, cb);
    return id;
  };
  const cancelAnimationFrame = (id) => {
    rafCallbacks.delete(id);
  };
  const flushRaf = (maxTurns = 5) => {
    let turns = 0;
    while (rafCallbacks.size > 0 && turns < maxTurns) {
      turns += 1;
      const batch = Array.from(rafCallbacks.entries());
      rafCallbacks.clear();
      for (const [, fn] of batch) fn(16 * turns);
    }
  };

  const fetchCalls = [];
  const defaultFetch = async (url) => {
    fetchCalls.push(String(url));
    if (typeof options.onFetch === 'function') {
      const custom = await options.onFetch(String(url));
      if (custom) return custom;
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true, size: 1024, mime: 'text/plain', textSlice: 'default text' };
      },
      async text() {
        return 'default text';
      },
      async arrayBuffer() {
        return new ArrayBuffer(16);
      },
    };
  };

  const clipboardLog = { texts: [], items: [] };
  const downloads = [];
  const parentMessages = [];
  const winListeners = new Map();

  const origAppend = bodyEl.appendChild.bind(bodyEl);
  bodyEl.appendChild = (node) => {
    if (node && node.tagName === 'A' && node.download) {
      downloads.push({ download: node.download, href: node.href });
    }
    return origAppend(node);
  };

  class MockImage extends MockElement {
    constructor() {
      super('img', doc);
      this.naturalWidth = 1024;
      this.naturalHeight = 512;
    }
    set src(v) {
      this._src = String(v || '');
      if (!this._src) return;
      queueMicrotask(() => {
        if (typeof this.onload === 'function') this.onload();
      });
    }
    get src() {
      return this._src || '';
    }
  }

  class MockFontFace {
    constructor(family, source) {
      this.family = family;
      this.source = source;
    }
    load() {
      if (options.failFontLoad) return Promise.reject(new Error('corrupted font table'));
      return Promise.resolve(this);
    }
  }

  class MockClipboardItem {
    constructor(record) {
      this.record = record;
    }
  }

  const urlObj = new URL(options.locationHref || 'http://127.0.0.1:43199/viewer');
  const win = {
    devicePixelRatio: 2,
    location: {
      href: urlObj.href,
      origin: urlObj.origin,
      search: urlObj.search,
      hash: urlObj.hash,
    },
    parent: null,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchWindowEvent(type, ev = {}) {
      const set = winListeners.get(type);
      if (set) {
        for (const fn of Array.from(set)) fn({ type, ...ev });
      }
    },
    postMessageToSelf(data, customSource) {
      const set = winListeners.get('message');
      const src = customSource === undefined ? win.parent : customSource;
      if (set) {
        for (const fn of Array.from(set)) fn({ data, source: src });
      }
    },
  };
  win.parent = options.topLevelTab
    ? win
    : {
        postMessage(msg) {
          parentMessages.push(msg);
        },
      };

  const CustomURL = Object.assign(
    function (...args) {
      return new URL(...args);
    },
    {
      createObjectURL() {
        return 'blob:http://127.0.0.1:43199/mock-blob-id';
      },
      revokeObjectURL() {},
    }
  );

  const sandbox = {
    window: win,
    document: doc,
    location: win.location,
    navigator: {
      clipboard: {
        async writeText(t) {
          clipboardLog.texts.push(String(t));
        },
        async write(items) {
          clipboardLog.items.push(...items);
        },
      },
    },
    URL: CustomURL,
    URLSearchParams,
    Blob,
    Image: MockImage,
    FontFace: MockFontFace,
    ClipboardItem: MockClipboardItem,
    fetch: defaultFetch,
    requestAnimationFrame,
    cancelAnimationFrame,
    setTimeout,
    clearTimeout,
    getComputedStyle(elNode) {
      const accent = elNode.getAttribute('data-wb-accent') || 'follow';
      const accentMap = {
        cobalt: '#669DF6',
        iris: '#A58AF8',
        amber: '#F2B84B',
        mono: '#D4D7E0',
        follow: '#669DF6',
      };
      return {
        getPropertyValue(prop) {
          if (prop === '--wb-accent') return accentMap[accent] || '#669DF6';
          if (prop === '--wb-muted') return '#8A8A98';
          if (prop === '--wb-accent-soft') return 'rgba(102,157,246,0.15)';
          return '';
        },
      };
    },
  };

  compiled.runInNewContext(sandbox);

  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setImmediate(r));
    }
  };

  return {
    doc,
    win,
    htmlEl,
    stageEl: doc.getElementById('wb-stage'),
    toolsEl: doc.getElementById('wb-mode-tools'),
    pillsEl: doc.getElementById('wb-meta-pills'),
    badgeEl: doc.getElementById('wb-kind-badge'),
    titleEl: doc.getElementById('wb-title'),
    toastEl: doc.getElementById('wb-toast'),
    fetchCalls,
    clipboardLog,
    downloads,
    parentMessages,
    flushRaf,
    pendingRafCount: () => rafCallbacks.size,
    settle,
  };
}

// ── 1. Unit Tests: Pure Parsers, Formatters & Kind Detection ────────────────

test('detectWorkbenchKind covers all media, vector, sandbox, table, font & fallback types', () => {
  assert.equal(detectWorkbenchKind('/clips/demo.MP4'), 'video');
  assert.equal(detectWorkbenchKind('C:\\media\\capture.webm?token=123#t=5'), 'video');
  assert.equal(detectWorkbenchKind('/sound/voice.flac'), 'audio');
  assert.equal(detectWorkbenchKind('/sound/podcast.m4a'), 'audio');
  assert.equal(detectWorkbenchKind('/icons/logo.svg#L10-L20'), 'svg');
  assert.equal(detectWorkbenchKind('/shots/hero.webp'), 'image');
  assert.equal(detectWorkbenchKind('/shots/transparent.avif'), 'image');
  assert.equal(detectWorkbenchKind('/pages/landing.html'), 'html');
  assert.equal(detectWorkbenchKind('/docs/manual.pdf'), 'pdf');
  assert.equal(detectWorkbenchKind('/data/metrics.csv'), 'table');
  assert.equal(detectWorkbenchKind('/data/export.tsv'), 'table');
  assert.equal(detectWorkbenchKind('/logs/events.jsonl'), 'table');
  assert.equal(detectWorkbenchKind('/logs/stream.ndjson'), 'table');
  assert.equal(detectWorkbenchKind('/fonts/JetBrainsMono.woff2'), 'font');
  assert.equal(detectWorkbenchKind('/fonts/Inter.ttf'), 'font');
  assert.equal(detectWorkbenchKind('/diagrams/flow.mmd'), 'mermaid');

  // Extensionless paths resolved via MIME fallback
  assert.equal(detectWorkbenchKind('/blob/raw-1', 'video/quicktime; charset=binary'), 'video');
  assert.equal(detectWorkbenchKind('/blob/raw-2', 'audio/ogg'), 'audio');
  assert.equal(detectWorkbenchKind('/blob/raw-3', 'image/svg+xml'), 'svg');
  assert.equal(detectWorkbenchKind('/blob/raw-4', 'image/png'), 'image');
  assert.equal(detectWorkbenchKind('/blob/raw-5', 'application/pdf'), 'pdf');
  assert.equal(detectWorkbenchKind('/blob/raw-6', 'application/x-ndjson'), 'table');
  assert.equal(detectWorkbenchKind('/blob/raw-7', 'font/otf'), 'font');
  assert.equal(detectWorkbenchKind('/notes/README.md', 'text/markdown'), 'text');
  assert.equal(detectWorkbenchKind('', ''), 'text');
});

test('parseDelimitedTable handles RFC4180 quotes, embedded CRLF newlines, BOM & TSV auto-detect', () => {
  const csv =
    '\uFEFFid,title,notes\r\n' +
    '1,"Alpha, ""Core""",normal\r\n' +
    '2,"Multi\r\nLine\nCell",42\r\n' +
    '3,short\r\n';
  const res = parseDelimitedTable(csv);
  assert.equal(res.delimiter, ',');
  assert.deepEqual(res.headers, ['id', 'title', 'notes']);
  assert.equal(res.rows.length, 3);
  assert.deepEqual(res.rows[0], ['1', 'Alpha, "Core"', 'normal']);
  assert.deepEqual(res.rows[1], ['2', 'Multi\r\nLine\nCell', '42']);
  assert.deepEqual(res.rows[2], ['3', 'short', '']);

  const tsv = 'metric\tp50\tp99\nlatency_ms\t12.4\t48.9\n';
  const tsvRes = parseDelimitedTable(tsv);
  assert.equal(tsvRes.delimiter, '\t');
  assert.deepEqual(tsvRes.headers, ['metric', 'p50', 'p99']);
  assert.deepEqual(tsvRes.rows, [['latency_ms', '12.4', '48.9']]);
});

test('parseJsonLinesTable collects union columns and tolerates malformed lines without throwing', () => {
  const jsonl = [
    '{"step":1,"status":"ok","meta":{"ms":12}}',
    'not-valid-json-line',
    '{"step":2,"extra":"yes"}',
    '[1,2,3]',
    '',
  ].join('\n');

  const res = parseJsonLinesTable(jsonl);
  assert.equal(res.malformedCount, 1);
  assert.deepEqual(res.headers, ['step', 'status', 'meta', '_raw_invalid', 'extra', 'value']);
  assert.equal(res.rows.length, 4);
  assert.equal(res.rows[0][0], '1');
  assert.equal(res.rows[0][2], '{"ms":12}');
  assert.equal(res.rows[1][3], 'not-valid-json-line');
  assert.equal(res.rows[2][4], 'yes');
  assert.equal(res.rows[3][5], '[1,2,3]');
});

test('formatTimecodeMs formats millisecond precision and guards invalid inputs', () => {
  assert.equal(formatTimecodeMs(0), '00:00.000');
  assert.equal(formatTimecodeMs(65.042), '01:05.042');
  assert.equal(formatTimecodeMs(3723.5), '01:02:03.500');
  assert.equal(formatTimecodeMs(-9), '00:00.000');
  assert.equal(formatTimecodeMs(Number.NaN), '00:00.000');
});

// ── 2. SSR Security, Zero-CDN & Theme/URL Contract Tests ────────────────────

test('renderWorkbenchHtml escapes XSS vectors, embeds zero external CDNs, and respects theme contract', () => {
  const xssPayload = '</script><script>globalThis.__xss = 1;</script>';
  const html = renderWorkbenchHtml({
    path: `/project/${xssPayload}.svg`,
    name: `bad"${xssPayload}`,
    rawContent: `<svg viewBox="0 0 100 50"><text>${xssPayload}</text></svg>`,
    theme: 'light',
    palette: 'warm',
    lightPreset: 'alabaster',
    accent: 'amber',
    corners: 'sharp',
    lang: 'en',
  });

  assert.ok(!html.includes('<script>globalThis.__xss'), 'must escape </script> breakout inside inline JS and HTML');
  assert.match(html, /data-wb-theme="light"/);
  assert.match(html, /data-wb-palette="warm"/);
  assert.match(html, /data-wb-light-preset="alabaster"/);
  assert.match(html, /data-wb-accent="amber"/);
  assert.match(html, /data-wb-corners="sharp"/);
  assert.match(html, /lang="en"/);

  // Verify zero external HTTP(S) resources (only W3C SVG namespace literal is allowed)
  const urls = html.match(/https?:\/\/[^\s"'<>\\]+/g) || [];
  for (const u of urls) {
    assert.equal(u, 'http://www.w3.org/2000/svg', `unexpected external URL in self-contained workbench: ${u}`);
  }
});

// ── 3. Interactive Engine Tests in VM + Mock DOM ────────────────────────────

test('Engine 1 (Video & Audio): frame stepping, A-B loop, PNG frame capture, markers & 0fps audio pause', async () => {
  // Part A: Video Workbench driven via client URL query parameters on empty renderWorkbenchHtml({})
  const videoHtml = renderWorkbenchHtml({});
  const videoEnv = bootRenderedWorkbenchInVm(videoHtml, {
    locationHref: 'http://127.0.0.1:43199/viewer?token=tok1&path=%2Fmedia%2Fdemo.mp4&theme=dark&lang=zh-CN',
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'demo.mp4', size: 10485760, mime: 'video/mp4', isBinary: true };
          },
        };
      }
      return null;
    },
  });
  await videoEnv.settle();

  assert.equal(videoEnv.badgeEl.textContent, 'VIDEO');
  const videoEl = videoEnv.stageEl.querySelector('video');
  assert.ok(videoEl, 'video element should be mounted');
  assert.match(videoEl.src, /\/stream\?token=tok1&path=%2Fmedia%2Fdemo\.mp4/);

  videoEl.dispatchEvent('loadedmetadata');
  assert.match(videoEnv.pillsEl.textContent, /1920×1080/);
  assert.match(videoEnv.pillsEl.textContent, /10\.00 MB/);

  const buttons = videoEnv.stageEl.querySelectorAll('button');
  const findBtn = (txt) => buttons.find((b) => b.textContent.includes(txt));

  // Frame stepping (+1F / -1F = 1/30s)
  videoEl.currentTime = 1.0;
  findBtn('1帧 >').click();
  assert.ok(Math.abs(videoEl.currentTime - (1.0 + 1 / 30)) < 1e-6);
  findBtn('< 1帧').click();
  assert.ok(Math.abs(videoEl.currentTime - 1.0) < 1e-6);

  // A-B Loop wraparound
  videoEl.currentTime = 2.0;
  findBtn('设 A 点').click();
  videoEl.currentTime = 4.0;
  findBtn('设 B 点').click();
  videoEl.currentTime = 4.25;
  videoEl.dispatchEvent('timeupdate');
  assert.equal(videoEl.currentTime, 2.0, 'reaching B point should loop back to A point');

  // Frame PNG download & clipboard copy
  findBtn('下载帧 PNG').click();
  assert.equal(videoEnv.downloads.length, 1);
  assert.match(videoEnv.downloads[0].download, /^frame-.*\.png$/);

  findBtn('复制帧').click();
  await videoEnv.settle();
  assert.equal(videoEnv.clipboardLog.items.length, 1);

  // Markers add & copy
  videoEl.currentTime = 5.123;
  findBtn('+ 打点').click();
  findBtn('复制时间点').click();
  await videoEnv.settle();
  assert.ok(videoEnv.clipboardLog.texts.includes('00:05.123'));

  // Part B: Audio Waveform scrubbing, theme refresh & strict 0fps pause discipline
  const audioHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok2',
    path: '/audio/sample.wav',
    lang: 'en',
  });
  const audioEnv = bootRenderedWorkbenchInVm(audioHtml, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'sample.wav', size: 512000, mime: 'audio/wav', isBinary: true };
          },
        };
      }
      return null;
    },
  });
  await audioEnv.settle();
  audioEnv.flushRaf(1);

  assert.equal(audioEnv.badgeEl.textContent, 'AUDIO');
  const audioEl = audioEnv.stageEl.querySelector('audio');
  const waveCanvas = audioEnv.stageEl.querySelector('.wb-wave-canvas');
  assert.ok(audioEl && waveCanvas, 'audio element and waveform canvas must mount');

  // Scrubbing waveform seeks audio
  audioEl.duration = 20;
  waveCanvas.clientWidth = 400;
  waveCanvas.dispatchEvent('pointerdown', { clientX: 200, pointerId: 1 });
  waveCanvas.dispatchEvent('pointerup', { clientX: 200, pointerId: 1 });
  assert.equal(audioEl.currentTime, 10);

  // Play starts rAF loop; pause immediately cancels rAF to 0fps
  await audioEl.play();
  assert.equal(audioEnv.pendingRafCount(), 1, 'playing audio schedules rAF');
  audioEl.pause();
  assert.equal(audioEnv.pendingRafCount(), 0, 'paused audio must drop to 0 pending rAF (0fps)');

  // Live theme sync redraws paused waveform in 1 shot without starting rAF loop
  const drawsBefore = waveCanvas._drawCalls;
  audioEnv.win.postMessageToSelf({
    type: 'ag-prism-workbench-sync',
    theme: 'light',
    accent: 'cobalt',
  });
  assert.ok(waveCanvas._drawCalls > drawsBefore, 'paused waveform redraws on theme change');
  assert.equal(audioEnv.pendingRafCount(), 0, 'theme redraw stays at 0fps');
});

test('Engine 2 & 5 (SVG & Mermaid Vector Lens): XSS sanitization, wheel zoom, drag pan, PNG export & postMessage sync', async () => {
  const html = renderWorkbenchHtml({
    kind: 'mermaid',
    lang: 'zh-CN',
  });
  const env = bootRenderedWorkbenchInVm(html);
  await env.settle();

  // Initially waiting for diagram payload
  assert.match(env.stageEl.textContent, /等待传入图表数据/);

  // Inject SVG with malicious script & onload via ag-prism-workbench-sync and switch to Japanese + Alabaster
  env.win.postMessageToSelf({
    type: 'ag-prism-workbench-sync',
    theme: 'light',
    palette: 'warm',
    lightPreset: 'alabaster',
    accent: 'iris',
    corners: 'soft',
    lang: 'ja',
    kind: 'mermaid',
    title: 'Architecture Flow',
    rawContent:
      '<svg viewBox="0 0 400 200" onload="evil()"><script>evil()</script><rect width="400" height="200"/></svg>',
  });
  await env.settle();
  env.flushRaf(2);

  assert.equal(env.htmlEl.getAttribute('data-wb-theme'), 'light');
  assert.equal(env.htmlEl.getAttribute('data-wb-light-preset'), 'alabaster');
  assert.equal(env.htmlEl.getAttribute('data-wb-accent'), 'iris');
  assert.equal(env.htmlEl.getAttribute('data-wb-corners'), 'soft');
  assert.equal(env.htmlEl.getAttribute('lang'), 'ja');
  assert.equal(env.titleEl.textContent, 'Architecture Flow');
  assert.match(env.pillsEl.textContent, /400×200/);

  const viewport = env.stageEl.querySelector('.wb-panzoom-viewport');
  const layer = env.stageEl.querySelector('.wb-panzoom-layer');
  assert.ok(viewport && layer);
  assert.ok(!layer.innerHTML.includes('<script'), 'sanitizeSvgMarkup must strip <script>');
  assert.ok(!/onload\s*=/i.test(layer.innerHTML), 'sanitizeSvgMarkup must strip inline event handlers');

  // Wheel zoom & pointer drag pan
  const initialTransform = layer.style.transform;
  viewport.dispatchEvent('wheel', { clientX: 200, clientY: 150, deltaY: -120 });
  assert.notEqual(layer.style.transform, initialTransform, 'wheel should update layer scale/pan transform');

  const afterWheelTransform = layer.style.transform;
  viewport.dispatchEvent('pointerdown', { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
  viewport.dispatchEvent('pointermove', { clientX: 160, clientY: 135, pointerId: 1 });
  viewport.dispatchEvent('pointerup', { clientX: 160, clientY: 135, pointerId: 1 });
  assert.notEqual(layer.style.transform, afterWheelTransform, 'pointer drag should pan layer');

  // Backdrop switch & 2x PNG export
  const toolBtns = env.toolsEl.querySelectorAll('button');
  const darkBgBtn = toolBtns.find((b) => b.getAttribute('data-bg-id') === 'dark');
  darkBgBtn.click();
  assert.equal(viewport.getAttribute('data-backdrop'), 'dark');

  const png2xBtn = toolBtns.find((b) => b.textContent === '2x PNG');
  png2xBtn.click();
  await env.settle();
  assert.equal(env.downloads.length, 1);
  assert.match(env.downloads[0].download, /-2x\.png$/);

  assert.ok(
    env.parentMessages.some((m) => m.type === 'ag-prism-workbench-ready' && m.kind === 'mermaid'),
    'must notify parent frame when workbench is ready'
  );
  assert.equal(env.pendingRafCount(), 0, 'stationary vector canvas stays at 0fps');
});

test('Engine 3 (HTML Responsive Sandbox & PDF): /sandbox-init mount, viewport presets, split mode & PDF iframe', async () => {
  const html = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-sbx',
    path: '/site/index.html',
    lang: 'en',
  });
  const env = bootRenderedWorkbenchInVm(html, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'index.html', size: 2048, mime: 'text/html', textSlice: '<h1>Hello</h1>' };
          },
        };
      }
      if (url.includes('/sandbox-init')) {
        return {
          ok: true,
          async json() {
            return { ok: true, url: '/sandbox/tok-sbx/m1/index.html' };
          },
        };
      }
      return null;
    },
  });
  await env.settle();

  const frameWrap = env.stageEl.querySelector('.wb-sandbox-frame-wrap');
  const frame = env.stageEl.querySelector('.wb-sandbox-frame');
  assert.equal(frame.src, 'http://127.0.0.1:43199/sandbox/tok-sbx/m1/index.html');

  const toolBtns = env.toolsEl.querySelectorAll('button');
  toolBtns.find((b) => b.getAttribute('data-vp') === 'mobile').click();
  assert.equal(frameWrap.style.width, '390px');
  toolBtns.find((b) => b.getAttribute('data-vp') === 'tablet').click();
  assert.equal(frameWrap.style.width, '768px');

  toolBtns.find((b) => b.textContent === 'Split').click();
  await env.settle();
  const srcPane = env.stageEl.querySelector('.wb-source-pane');
  assert.equal(srcPane.hidden, false);
  assert.equal(srcPane.textContent, '<h1>Hello</h1>');

  // PDF stream reader check
  const pdfHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-pdf',
    path: '/docs/spec.pdf',
  });
  const pdfEnv = bootRenderedWorkbenchInVm(pdfHtml, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'spec.pdf', size: 40960, mime: 'application/pdf', isBinary: true };
          },
        };
      }
      return null;
    },
  });
  await pdfEnv.settle();
  const pdfFrame = pdfEnv.stageEl.querySelector('.wb-pdf-frame');
  assert.ok(pdfFrame);
  assert.match(pdfFrame.src, /\/stream\?token=tok-pdf&path=%2Fdocs%2Fspec\.pdf/);
});

test('Engine 4 (CSV/JSONL Table & Font Waterfall): filter, numeric sort, chunked Load More & FontFace waterfall', async () => {
  // Part A: Table with numeric sort, search filter, and incremental /meta?offset= Load More
  const csvPart1 = 'name,score\nzeta,9\nalpha,100\nbeta,25\n';
  const csvPart2 = 'omega,500\n';

  const tblHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-csv',
    path: '/data/scores.csv',
    lang: 'en',
  });
  const tblEnv = bootRenderedWorkbenchInVm(tblHtml, {
    onFetch: async (url) => {
      if (url.includes('offset=0')) {
        return {
          ok: true,
          async json() {
            return {
              ok: true,
              name: 'scores.csv',
              size: 4096,
              mime: 'text/csv',
              textSlice: csvPart1,
              truncated: true,
              nextOffset: csvPart1.length,
            };
          },
        };
      }
      if (url.includes(`offset=${csvPart1.length}`)) {
        return {
          ok: true,
          async json() {
            return {
              ok: true,
              textSlice: csvPart2,
              truncated: false,
              nextOffset: 0,
            };
          },
        };
      }
      return null;
    },
  });
  await tblEnv.settle();

  const getBodyColumnValues = (colIndex) => {
    const tbody = tblEnv.stageEl.querySelector('tbody');
    return tbody.children.map((tr) => tr.children[colIndex + 1].textContent);
  };

  assert.deepEqual(getBodyColumnValues(0), ['zeta', 'alpha', 'beta']);

  // Click 'score' header -> numeric ascending (9, 25, 100), NOT lexicographical ('100', '25', '9')
  const headers = tblEnv.stageEl.querySelectorAll('th');
  headers[2].click();
  assert.deepEqual(getBodyColumnValues(1), ['9', '25', '100']);

  // Second click -> numeric descending (100, 25, 9)
  headers[2].click();
  const headersAfterAsc = tblEnv.stageEl.querySelectorAll('th');
  assert.match(headersAfterAsc[2].textContent, /↓/);
  assert.deepEqual(getBodyColumnValues(1), ['100', '25', '9']);

  // Incremental chunk Load More
  const loadMoreBtn = tblEnv.stageEl.querySelectorAll('button').find((b) => b.textContent === 'Load More');
  assert.equal(loadMoreBtn.hidden, false);
  await loadMoreBtn.onclick();
  await tblEnv.settle();
  assert.deepEqual(getBodyColumnValues(1), ['500', '100', '25', '9']);
  assert.equal(loadMoreBtn.hidden, true, 'Load More hides once truncated=false');

  // Search filter
  const searchInput = tblEnv.stageEl.querySelector('input');
  searchInput.value = 'bet';
  searchInput.oninput();
  assert.deepEqual(getBodyColumnValues(0), ['beta']);

  // Part B: Font specimen waterfall (12 / 16 / 24 / 36 / 56px + FontFace load + ligature toggle)
  const fontHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-font',
    path: '/fonts/PrismMono.woff2',
    lang: 'en',
  });
  const fontEnv = bootRenderedWorkbenchInVm(fontHtml, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'PrismMono.woff2', size: 88120, mime: 'font/woff2', isBinary: true };
          },
        };
      }
      return null;
    },
  });
  await fontEnv.settle();

  assert.equal(fontEnv.doc.fonts.added.length, 1, 'FontFace should load from /stream and register in document.fonts');
  const samples = fontEnv.stageEl.querySelectorAll('.wb-font-sample');
  assert.equal(samples.length, 5, 'must render 12/16/24/36/56px waterfall rows');
  assert.deepEqual(
    samples.map((s) => s.style.fontSize),
    ['12px', '16px', '24px', '36px', '56px']
  );

  const fontInput = fontEnv.toolsEl.querySelector('input');
  fontInput.value = 'Custom Glyph Preview !== =>';
  fontInput.oninput();
  assert.ok(samples.every((s) => s.textContent === 'Custom Glyph Preview !== =>'));

  const ligaBtn = fontEnv.toolsEl.querySelector('button');
  assert.match(samples[0].style.fontFeatureSettings, /"liga" 1/);
  ligaBtn.click();
  assert.match(samples[0].style.fontFeatureSettings, /"liga" 0/);
});

test('Bitmap Image pan-zoom, JSONL grid mounting & 5-locale + host theme-change postMessage compatibility', async () => {
  // Bitmap image natural dimensions & 1:1 zoom
  const imgHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-img',
    path: '/assets/sprite.webp',
    lang: 'yue',
  });
  const imgEnv = bootRenderedWorkbenchInVm(imgHtml, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'sprite.webp', size: 65536, mime: 'image/webp', isBinary: true };
          },
        };
      }
      return null;
    },
  });
  await imgEnv.settle();
  imgEnv.flushRaf(2);

  assert.equal(imgEnv.badgeEl.textContent, 'IMAGE');
  assert.match(imgEnv.pillsEl.textContent, /1024×512/);
  const btns = imgEnv.toolsEl.querySelectorAll('button');
  assert.ok(btns.some((b) => b.textContent === '棋盘格'), 'Legacy yue locale must migrate smoothly to zh-CN label');
  btns.find((b) => b.textContent === '1:1').click();
  assert.match(imgEnv.toolsEl.textContent, /100%/);

  // Host theme-change compatibility message
  imgEnv.win.postMessageToSelf({
    type: 'theme-change',
    payload: {
      themeType: 'light',
      cssVariables: { '--wb-accent': '#2563EB' },
    },
  });
  assert.equal(imgEnv.htmlEl.getAttribute('data-wb-theme'), 'light');
  assert.equal(imgEnv.htmlEl.style.getPropertyValue('--wb-accent'), '#2563EB');

  // Switch to zh-TW (migrated to zh-CN) JSONL grid via ag-prism-workbench-sync
  imgEnv.win.postMessageToSelf({
    type: 'ag-prism-workbench-sync',
    lang: 'zh-TW',
    kind: 'table',
    path: '/logs/trace.jsonl',
    rawContent: '{"id":1,"msg":"init"}\n{"id":2,"msg":"ready"}\n',
  });
  await imgEnv.settle();
  assert.equal(imgEnv.badgeEl.textContent, 'TABLE');
  assert.match(imgEnv.stageEl.textContent, /ready/);
  assert.ok(
    imgEnv.toolsEl.querySelectorAll('button').some((b) => b.textContent === '纯文本'),
    'Migrated zh-TW -> zh-CN locale label should render'
  );
});

test('Plain text fallback stage supports line-wrap toggle, clipboard copy & chunked Load More', async () => {
  const txtHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-txt',
    path: '/logs/daemon.log',
    lang: 'zh-CN',
  });
  const txtEnv = bootRenderedWorkbenchInVm(txtHtml, {
    onFetch: async (url) => {
      if (url.includes('offset=0')) {
        return {
          ok: true,
          async json() {
            return {
              ok: true,
              name: 'daemon.log',
              size: 512,
              mime: 'text/plain',
              textSlice: 'line-1\n',
              truncated: true,
              nextOffset: 7,
            };
          },
        };
      }
      if (url.includes('offset=7')) {
        return {
          ok: true,
          async json() {
            return { ok: true, textSlice: 'line-2\n', truncated: false, nextOffset: 0 };
          },
        };
      }
      return null;
    },
  });
  await txtEnv.settle();

  const pre = txtEnv.stageEl.querySelector('pre');
  assert.equal(pre.getAttribute('data-wrap'), '1');
  const btns = txtEnv.toolsEl.querySelectorAll('button');
  btns.find((b) => b.textContent === '自动换行').click();
  assert.equal(pre.getAttribute('data-wrap'), '0');

  const moreBtn = btns.find((b) => b.textContent === '加载更多切片');
  await moreBtn.onclick();
  await txtEnv.settle();
  assert.equal(pre.textContent, 'line-1\nline-2\n');
  assert.equal(moreBtn.hidden, true);
});

test('Security & resilience regressions: opaque HTML sandbox, foreignObject/SMIL SVG strip, parent-only postMessage, truncated JSONL & corrupt font', async () => {
  // 1. HTML sandbox must NOT carry allow-same-origin
  const sbxHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-sec',
    path: '/untrusted/app.html',
    sandboxUrl: 'http://127.0.0.1:43199/sandbox/subtok/m1/app.html',
  });
  const sbxEnv = bootRenderedWorkbenchInVm(sbxHtml, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return { ok: true, async json() { return { ok: true, name: 'app.html', size: 120, mime: 'text/html' }; } };
      }
      return null;
    },
  });
  await sbxEnv.settle();
  const sbxFrame = sbxEnv.stageEl.querySelector('.wb-sandbox-frame');
  const sbxAttr = sbxFrame.getAttribute('sandbox') || '';
  assert.equal(sbxAttr.includes('allow-same-origin'), false, 'HTML sandbox must not include allow-same-origin');
  assert.equal(sbxFrame.src, 'http://127.0.0.1:43199/sandbox/subtok/m1/app.html');

  // 2. Spoofed postMessage from child iframe (ev.source !== window.parent) must be rejected
  sbxEnv.win.postMessageToSelf(
    { type: 'ag-prism-workbench-sync', theme: 'light', path: '/etc/passwd' },
    { spoofedChildFrame: true }
  );
  await sbxEnv.settle();
  assert.equal(sbxEnv.htmlEl.getAttribute('data-wb-theme'), 'dark', 'spoofed child postMessage must be ignored');

  // 3. SVG sanitizer strips <!DOCTYPE/!ENTITY> XML bombs, nested <scr<script>ipt>, <foreignObject>, <iframe>, <animate>, <set>, @import/external CSS url(), javascript: href & external <image>
  sbxEnv.win.postMessageToSelf({
    type: 'ag-prism-workbench-sync',
    kind: 'mermaid',
    rawContent:
      '<!DOCTYPE svg [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;">]>' +
      '<svg viewBox="0 0 200 100">' +
      '<style>@import url("https://198.51.100.7/evil-ext-css"); .ok-node { fill: url(#grad-ok); background: url("https://198.51.100.7/evil-ext-bg"); width: expression(alert(1)); }</style>' +
      '<script>if (1 < 2) evil()</script>' +
      '<scr<script>ipt>nestedEvil()</scr</script>ipt>' +
      '<foreignObject><div><img src="x"><iframe srcdoc="evil"></iframe></div></foreignObject>' +
      '<animate attributeName="href" to="javascript:evil()"/>' +
      '<set attributeName="onload" to="evil()"/>' +
      '<a href="javascript:evil()"><text>bad &amp; escaped</text></a>' +
      '<image href="https://198.51.100.7/evil-ext-img"/>' +
      '<image href="data:image/png;base64,iVBORw0KGgo=" width="10" height="10"/>' +
      '<use href="#ok-id"/>' +
      '</svg>',
  });
  await sbxEnv.settle();
  const svgLayer = sbxEnv.stageEl.querySelector('.wb-panzoom-layer');
  assert.ok(!/foreignObject|iframe|<animate|<set|<script|javascript:|evil-ext-|@import|expression/i.test(svgLayer.innerHTML));
  assert.match(svgLayer.innerHTML, /#ok-id/);
  assert.match(svgLayer.innerHTML, /#grad-ok/);
  assert.match(svgLayer.innerHTML, /data:image\/png;base64,iVBORw0KGgo=/);

  const wbSrc = fs.readFileSync(WORKBENCH_FILE, 'utf8');
  assert.equal(/DOMParser|XMLSerializer|\.innerHTML\s*=/.test(wbSrc), false, 'workbench-page.mjs must contain zero DOMParser/XMLSerializer/innerHTML sinks');

  // 4. Truncated >256KB JSONL slice strips trailing half-line until Load More completes it
  const jlPart1 = '{"id":1,"status":"ok"}\n{"id":2,"stat';
  const jlPart2 = 'us":"done"}\n';
  const jlHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-jl',
    path: '/logs/big.jsonl',
    lang: 'en',
  });
  const jlEnv = bootRenderedWorkbenchInVm(jlHtml, {
    onFetch: async (url) => {
      if (url.includes('offset=0')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'big.jsonl', size: 300000, mime: 'application/jsonl', textSlice: jlPart1, truncated: true, nextOffset: jlPart1.length };
          },
        };
      }
      if (url.includes(`offset=${jlPart1.length}`)) {
        return {
          ok: true,
          async json() {
            return { ok: true, textSlice: jlPart2, truncated: false, nextOffset: 0 };
          },
        };
      }
      return null;
    },
  });
  await jlEnv.settle();
  const thTextsBefore = jlEnv.stageEl.querySelectorAll('th').map((t) => t.textContent);
  assert.ok(!thTextsBefore.includes('_raw_invalid'), 'trailing half-line of truncated slice must not create _raw_invalid column');
  const moreBtn = jlEnv.stageEl.querySelectorAll('button').find((b) => b.textContent === 'Load More');
  await moreBtn.onclick();
  await jlEnv.settle();
  assert.match(jlEnv.stageEl.textContent, /done/);

  // 5. Corrupt font surfaces loadError instead of silent success
  const badFontHtml = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-badf',
    path: '/fonts/broken.ttf',
    lang: 'en',
  });
  const badFontEnv = bootRenderedWorkbenchInVm(badFontHtml, {
    failFontLoad: true,
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return { ok: true, async json() { return { ok: true, name: 'broken.ttf', size: 128, mime: 'font/ttf', isBinary: true }; } };
      }
      return null;
    },
  });
  await badFontEnv.settle();
  assert.match(badFontEnv.pillsEl.textContent, /Failed to load file/);

  // 6. Top-level native Browser Tab mode (window.parent === window): #raw=... Mermaid hash, hashchange & Prism Omni title
  const svg1 = '<svg viewBox="0 0 280 90"><rect width="280" height="90"/></svg>';
  const svg2 = '<svg viewBox="0 0 640 360"><circle cx="50" cy="50" r="40"/></svg>';
  const tabHtml = renderWorkbenchHtml({ kind: 'mermaid', name: 'Sequence Flow' });
  assert.match(tabHtml, /<title>Sequence Flow · Prism Omni<\/title>/);
  assert.equal(/Antigravity/i.test(tabHtml), false, 'Workbench HTML must never include host title keyword Antigravity');

  const tabEnv = bootRenderedWorkbenchInVm(tabHtml, {
    topLevelTab: true,
    locationHref: `http://127.0.0.1:43199/viewer?token=t1&kind=mermaid#raw=${encodeURIComponent(svg1)}`,
  });
  await tabEnv.settle();
  tabEnv.flushRaf(2);
  assert.equal(tabEnv.doc.title, 'Sequence Flow · Prism Omni');
  assert.match(tabEnv.pillsEl.textContent, /280×90/);
  assert.equal(tabEnv.parentMessages.length, 0, 'top-level Browser Tab must not postMessage to itself');

  // Dynamic #raw=... hashchange updates Mermaid canvas in-place without full reload
  tabEnv.win.location.hash = `#raw=${encodeURIComponent(svg2)}&title=Updated%20Flow`;
  tabEnv.win.dispatchWindowEvent('hashchange');
  await tabEnv.settle();
  tabEnv.flushRaf(2);
  assert.equal(tabEnv.doc.title, 'Updated Flow · Prism Omni');
  assert.match(tabEnv.pillsEl.textContent, /640×360/);

  // 7. style.css preserves transparent browser-hole cutout for host native wcvBrowser
  const styleCss = fs.readFileSync(path.resolve(__dirname, '../src/frontend/style.css'), 'utf8');
  assert.match(styleCss, /body:not\(\[data-has-browser-hole="true"\]\)/);
  assert.match(styleCss, /\.agy-shell[\s\S]{0,120}:not\(\[data-has-browser-hole="true"\]\)/);
  assert.match(styleCss, /\.browser-hole-ancestor\[data-has-browser-hole="true"\][\s\S]{0,360}background-color:transparent\s*!important/);
});

test('Compliance & copy hygiene: zero machine path leaks, zero secret patterns, zero hyperbolic copy', () => {
  const bannedPatterns = [
    new RegExp(['work', 'space_', 'program'].join(''), 'i'),
    new RegExp(['Users', 'Administrator'].join('\\\\'), 'i'),
    new RegExp(['ema', '_', 'persona'].join(''), 'i'),
    new RegExp(['\\bs', 'k-[A-Za-z0-9]{10,}'].join('')),
    new RegExp(
      [
        ['宇宙', '第一'].join(''),
        ['颠覆', '性'].join(''),
        ['史诗', '级'].join(''),
        ['吊', '打'].join(''),
        ['遥遥', '领先'].join(''),
        ['黑科', '技'].join(''),
      ].join('|')
    ),
  ];

  for (const file of [WORKBENCH_FILE, CLIENT_PATH, SELF_TEST_FILE]) {
    const content = fs.readFileSync(file, 'utf8');
    for (const re of bannedPatterns) {
      assert.equal(re.test(content), false, `compliance check failed (${re}) in ${path.basename(file)}`);
    }
  }
});

test('WO-MAIN-001C: omni-client pre-paints dark overlay against white flash & workbench-page syncs --ag-cs-tonal-* + --font-sans', async () => {
  const clientSrc = fs.readFileSync(path.resolve(__dirname, '../vendor/omni-viewer/omni-client.js'), 'utf8');
  assert.ok(clientSrc.includes('opacity:0;transition:opacity 140ms ease'), 'omni-client overlay must start hidden until ready to prevent white flash');
  assert.ok(clientSrc.includes('data-wb-ready="1"'), 'omni-client overlay must reveal via data-wb-ready="1"');
  assert.ok(clientSrc.includes('ag-prism-workbench-ready'), 'omni-client must listen for ag-prism-workbench-ready');

  const html = renderWorkbenchHtml({ kind: 'text', name: 'demo.md' });
  assert.ok(html.includes('Google Sans'), 'workbench-page must default to zero-external Google Sans stack');
  assert.ok(html.includes('ag-prism-workbench-ready'), 'workbench-page must notify parent when ready');

  const env = bootRenderedWorkbenchInVm(html, {
    locationHref: 'http://127.0.0.1:43199/viewer?token=t1&kind=text',
  });
  await env.settle();
  env.win.dispatchWindowEvent('message', {
    source: env.win.parent,
    data: {
      type: 'theme-change',
      payload: {
        themeType: 'dark',
        cssVariables: {
          '--ag-cs-tonal-0': '#09090b',
          '--ag-cs-tonal-1': '#0e0e11',
          '--ag-cs-tonal-2': '#151519',
          '--ag-cs-tonal-3': '#1c1c22',
          '--font-sans': "'Google Sans', sans-serif",
        },
      },
    },
  });
  assert.equal(env.htmlEl.style.getPropertyValue('--wb-bg'), '#09090b');
  assert.equal(env.htmlEl.style.getPropertyValue('--wb-surface'), '#0e0e11');
  assert.equal(env.htmlEl.style.getPropertyValue('--wb-panel'), '#151519');
  assert.equal(env.htmlEl.style.getPropertyValue('--wb-elevated'), '#1c1c22');
  assert.equal(env.htmlEl.style.getPropertyValue('--wb-font-sans'), "'Google Sans', sans-serif");
});

test('Battle 3: strict HTML sandbox="allow-scripts", srcdoc CSP meta, /sandbox-init fail-closed, SVG light/dark checker & XSS strip, and full 8+1 locales (0 CJK in non-CJK)', async () => {
  // 1. HTML iframe sandbox MUST strictly equal 'allow-scripts' + referrerpolicy='no-referrer' + sandbox badge
  const htmlFilePage = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-b3-html',
    path: '/workspace/demo.html',
    lang: 'en',
  });
  const htmlEnv = bootRenderedWorkbenchInVm(htmlFilePage, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        return {
          ok: true,
          async json() {
            return { ok: true, name: 'demo.html', size: 128, mime: 'text/html', textSlice: '<h1>Demo</h1><script>1+1</script>' };
          },
        };
      }
      if (url.includes('/sandbox-init')) {
        return {
          ok: true,
          async json() {
            return { ok: true, url: '/sandbox/subtok99/m1/demo.html' };
          },
        };
      }
      return null;
    },
  });
  await htmlEnv.settle();

  const htmlFrame = htmlEnv.stageEl.querySelector('.wb-sandbox-frame');
  assert.ok(htmlFrame);
  assert.equal(htmlFrame.getAttribute('sandbox'), 'allow-scripts', 'HTML iframe sandbox must strictly equal allow-scripts');
  assert.equal(htmlFrame.getAttribute('referrerpolicy'), 'no-referrer', 'HTML iframe must set referrerpolicy="no-referrer"');
  for (const forbidden of ['allow-same-origin', 'allow-top-navigation', 'allow-popups', 'allow-forms', 'allow-modals']) {
    assert.equal(htmlFrame.getAttribute('sandbox').includes(forbidden), false, `HTML sandbox must never contain ${forbidden}`);
  }
  const htmlBadge = htmlEnv.toolsEl.querySelector('.wb-sandbox-badge');
  assert.ok(htmlBadge, 'HTML toolbar must show sandbox isolation badge');
  assert.equal(htmlBadge.textContent, 'Sandbox Isolated');

  // 2. HTML srcdoc mode injects connect-src 'none'; form-action 'none' CSP meta while keeping raw source unmodified
  const rawHtml = '<!doctype html><html><body><div id="a">hi</div><script>window.x=1;</script></body></html>';
  const srcdocPage = renderWorkbenchHtml({
    kind: 'html',
    lang: 'zh-CN',
    rawContent: rawHtml,
  });
  const srcdocEnv = bootRenderedWorkbenchInVm(srcdocPage);
  await srcdocEnv.settle();
  const srcdocFrame = srcdocEnv.stageEl.querySelector('.wb-sandbox-frame');
  assert.ok(srcdocFrame);
  assert.equal(srcdocFrame.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(srcdocFrame.getAttribute('referrerpolicy'), 'no-referrer');
  assert.ok(
    String(srcdocFrame.srcdoc || '').includes('<meta http-equiv="Content-Security-Policy" content="connect-src \'none\'; form-action \'none\'">'),
    'srcdoc must inject strict connect-src/form-action CSP meta'
  );
  assert.ok(String(srcdocFrame.srcdoc || '').includes('<script>window.x=1;</script>'), 'srcdoc must preserve inline script animations');
  const srcdocSourcePane = srcdocEnv.stageEl.querySelector('.wb-source-pane');
  assert.equal(srcdocSourcePane.textContent, rawHtml, 'Source view must preserve original HTML unmodified');

  // 3. /sandbox-init failure must NEVER downgrade to /stream
  const failFetches = [];
  const failPage = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-fail',
    path: '/workspace/broken.html',
    lang: 'en',
  });
  const failEnv = bootRenderedWorkbenchInVm(failPage, {
    onFetch: async (url) => {
      failFetches.push(url);
      if (url.includes('/meta')) {
        return { ok: true, async json() { return { ok: true, name: 'broken.html', size: 32, mime: 'text/html' }; } };
      }
      if (url.includes('/sandbox-init')) {
        return { ok: false, status: 500, async json() { return { ok: false, error: 'mount failed' }; } };
      }
      return null;
    },
  });
  await failEnv.settle();
  assert.equal(failFetches.some((u) => u.includes('/stream')), false, '/sandbox-init failure must never fall back to /stream');
  assert.ok(failEnv.stageEl.querySelector('.wb-empty'), '/sandbox-init failure must render .wb-empty error box');

  // 4. SVG file stage: XSS stripping + light/dark transparent checkerboard switching + Fit/1:1/+/- zoom + sandbox badge
  let svgMetaCalls = 0;
  const svgPage = renderWorkbenchHtml({
    baseUrl: 'http://127.0.0.1:43199',
    token: 'tok-svg',
    path: '/assets/logo.svg',
    lang: 'zh-CN',
  });
  const svgEnv = bootRenderedWorkbenchInVm(svgPage, {
    onFetch: async (url) => {
      if (url.includes('/meta')) {
        svgMetaCalls += 1;
        return {
          ok: true,
          async json() {
            return {
              ok: true,
              name: 'logo.svg',
              size: 256,
              mime: 'image/svg+xml',
              textSlice:
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" onload="xss()">' +
                '<script>alert(1)</script><foreignObject><div>evil</div></foreignObject>' +
                '<rect width="120" height="80" fill="#669DF6"/></svg>',
            };
          },
        };
      }
      return null;
    },
  });
  await svgEnv.settle();
  svgEnv.flushRaf(2);

  const svgViewport = svgEnv.stageEl.querySelector('.wb-panzoom-viewport');
  const svgLayer = svgEnv.stageEl.querySelector('.wb-panzoom-layer');
  assert.ok(svgViewport && svgLayer);
  assert.equal(svgViewport.getAttribute('data-backdrop'), 'checker');
  assert.ok(!/<script|onload|foreignObject/i.test(svgLayer.innerHTML), 'SVG DOM must strip script/onload/foreignObject');
  assert.ok(svgLayer.innerHTML.includes('<rect'), 'Safe SVG geometry must remain');
  const svgBadge = svgEnv.toolsEl.querySelector('.wb-sandbox-badge');
  assert.ok(svgBadge);
  assert.equal(svgBadge.textContent, '沙盒隔离');

  const svgBtns = svgEnv.toolsEl.querySelectorAll('button');
  for (const bgId of ['checker-light', 'checker-dark', 'dark', 'light', 'checker']) {
    const btn = svgBtns.find((b) => b.getAttribute('data-bg-id') === bgId);
    assert.ok(btn, `SVG toolbar must include backdrop button data-bg-id="${bgId}"`);
    btn.click();
    assert.equal(svgViewport.getAttribute('data-backdrop'), bgId);
  }

  const tfBeforeZoom = svgLayer.style.transform;
  svgBtns.find((b) => b.textContent === '+').click();
  assert.notEqual(svgLayer.style.transform, tfBeforeZoom, '+ zoom button must update transform');
  const tfAfterZoomIn = svgLayer.style.transform;
  svgBtns.find((b) => b.textContent === '−').click();
  assert.notEqual(svgLayer.style.transform, tfAfterZoomIn, '− zoom button must update transform');
  svgBtns.find((b) => b.textContent === '1:1').click();
  assert.match(svgEnv.toolsEl.textContent, /100%/);
  svgBtns.find((b) => b.textContent === '适应窗口').click();

  // Visible-state reload message refreshes once; hidden-state skips refresh
  const callsBeforeReload = svgMetaCalls;
  svgEnv.doc.visibilityState = 'hidden';
  svgEnv.win.postMessageToSelf({ type: 'ag-prism-workbench-reload', path: '/assets/logo.svg' });
  await svgEnv.settle();
  assert.equal(svgMetaCalls, callsBeforeReload, 'Hidden document must ignore reload message');
  svgEnv.doc.visibilityState = 'visible';
  svgEnv.win.postMessageToSelf({ type: 'ag-prism-workbench-reload', path: '/assets/logo.svg' });
  await svgEnv.settle();
  assert.equal(svgMetaCalls, callsBeforeReload + 1, 'Visible document must reload on parent reload message');

  // 5. Full 4 locales coverage & strict 0 CJK in non-CJK locales (en/de)
  const cjkRe = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  const localeCols = ['zh-CN', 'en', 'ja', 'de'];
  for (const [key, row] of Object.entries(WORKBENCH_I18N)) {
    assert.equal(row.length, localeCols.length, `WORKBENCH_I18N.${key} must provide all 4 locale columns`);
    for (let i = 0; i < localeCols.length; i++) {
      assert.ok(typeof row[i] === 'string' && row[i].length > 0, `WORKBENCH_I18N.${key}[${localeCols[i]}] must be non-empty`);
      if (['en', 'de'].includes(localeCols[i])) {
        assert.equal(cjkRe.test(row[i]), false, `WORKBENCH_I18N.${key}[${localeCols[i]}] must contain 0 CJK chars: ${row[i]}`);
      }
    }
  }

  for (const [lang, expectedBadge, expectedLightChecker] of [
    ['en', 'Sandbox Isolated', 'Light Checker'],
    ['de', 'Sandbox-isoliert', 'Helles Raster'],
  ]) {
    const p = renderWorkbenchHtml({
      kind: 'svg',
      lang,
      rawContent: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>',
    });
    assert.ok(p.includes(`<html lang="${lang}"`), `renderWorkbenchHtml must emit lang="${lang}"`);
    const e = bootRenderedWorkbenchInVm(p);
    await e.settle();
    assert.equal(e.toolsEl.querySelector('.wb-sandbox-badge')?.textContent, expectedBadge);
    assert.ok(
      e.toolsEl.querySelectorAll('button').some((b) => b.textContent === expectedLightChecker),
      `${lang} toolbar must render localized light checkerboard label`
    );
  }
});

// ── Omni Client Harness (DOM + Highlight + Portal + MutationObserver) ───────

function splitSelectorTopLevelCommas(selectorList) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < selectorList.length; i++) {
    const ch = selectorList[i];
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function matchesSimpleToken(el, rawSel) {
  if (!el || el.nodeType !== 1) return false;
  const sel = rawSel.trim();
  if (!sel) return false;
  if (sel === '*') return true;

  if (/\s/.test(sel)) {
    const tokens = sel.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/);
    let idx = tokens.length - 1;
    if (!matchesSimpleToken(el, tokens[idx])) return false;
    idx--;
    let cur = el.parentElement;
    while (idx >= 0) {
      if (tokens[idx] === '>') {
        idx--;
        if (!cur || !matchesSimpleToken(cur, tokens[idx])) return false;
        cur = cur.parentElement;
        idx--;
      } else {
        while (cur && !matchesSimpleToken(cur, tokens[idx])) cur = cur.parentElement;
        if (!cur) return false;
        cur = cur.parentElement;
        idx--;
      }
    }
    return true;
  }

  let rem = sel;
  const notStyleMatch = rem.match(/:not\(\[style\*="([^"]+)"\]\)/);
  if (notStyleMatch) {
    if (String(el.getAttribute('style') || '').includes(notStyleMatch[1])) return false;
    rem = rem.replace(notStyleMatch[0], '');
  }
  const idMatch = rem.match(/#([A-Za-z0-9_\\.-]+)/);
  if (idMatch) {
    if (el.id !== idMatch[1].replace(/\\/g, '')) return false;
    rem = rem.replace(idMatch[0], '');
  }
  const tagMatch = rem.match(/^[A-Za-z0-9-]+/);
  if (tagMatch) {
    if (el.tagName.toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    rem = rem.slice(tagMatch[0].length);
  }
  for (const cm of rem.matchAll(/\.([A-Za-z0-9_-]+)/g)) {
    if (!el.classList.contains(cm[1])) return false;
  }
  rem = rem.replace(/\.[A-Za-z0-9_-]+/g, '');
  for (const am of rem.matchAll(/\[([A-Za-z0-9_:-]+)(?:(\^=|\*=|=)"([^"]*)")?\]/g)) {
    const [, attrName, op, expected] = am;
    if (!el.hasAttribute(attrName)) return false;
    if (op) {
      const actual = String(el.getAttribute(attrName) ?? '');
      if (op === '=' && actual !== expected) return false;
      if (op === '^=' && !actual.startsWith(expected)) return false;
      if (op === '*=' && !actual.includes(expected)) return false;
    }
  }
  return true;
}

function matchesSelectorList(el, selectorList) {
  for (const part of splitSelectorTopLevelCommas(String(selectorList || ''))) {
    if (matchesSimpleToken(el, part)) return true;
  }
  return false;
}

function createFakeDomEnvironment(opts = {}) {
  const mutationObservers = new Set();
  const bodyDirectAppends = [];
  let caretCalls = 0;
  let copyTaParentId = '';

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = init.cancelable !== false;
      this.button = init.button ?? 0;
      this.ctrlKey = Boolean(init.ctrlKey);
      this.metaKey = Boolean(init.metaKey);
      this.shiftKey = Boolean(init.shiftKey);
      this.altKey = Boolean(init.altKey);
      this.clientX = init.clientX ?? 120;
      this.clientY = init.clientY ?? 140;
      this.key = init.key || '';
      this.data = init.data ?? null;
      this.origin = init.origin ?? '';
      this.source = init.source ?? null;
      this.inputType = init.inputType || '';
      this.defaultPrevented = false;
      this._stopped = false;
      this.target = null;
      this.currentTarget = null;
    }
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
    stopPropagation() { this._stopped = true; }
  }

  function notifyMutations(record) {
    for (const obs of Array.from(mutationObservers)) obs._deliver([record]);
  }

  class FakeNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
      this._listeners = new Map();
    }
    get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
    get firstChild() { return this.childNodes[0] || null; }
    get isConnected() {
      let cur = this;
      while (cur.parentNode) cur = cur.parentNode;
      return cur === doc || cur === doc.documentElement;
    }
    addEventListener(type, fn, optsOrCap = false) {
      const capture = typeof optsOrCap === 'boolean' ? optsOrCap : Boolean(optsOrCap?.capture);
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push({ fn, capture });
    }
    removeEventListener(type, fn, optsOrCap = false) {
      const capture = typeof optsOrCap === 'boolean' ? optsOrCap : Boolean(optsOrCap?.capture);
      const list = this._listeners.get(type);
      if (!list) return;
      this._listeners.set(type, list.filter((item) => !(item.fn === fn && item.capture === capture)));
    }
    dispatchEvent(ev) {
      if (!ev.target) ev.target = this;
      const chain = [];
      let cur = this;
      while (cur) { chain.push(cur); cur = cur.parentNode; }
      for (let i = chain.length - 1; i >= 0; i--) {
        if (ev._stopped) break;
        const node = chain[i];
        for (const item of [...(node._listeners.get(ev.type) || [])]) {
          if (item.capture) { ev.currentTarget = node; item.fn.call(node, ev); if (ev._stopped) break; }
        }
      }
      const maxBubble = ev.bubbles ? chain.length : 1;
      for (let i = 0; i < maxBubble; i++) {
        if (ev._stopped) break;
        const node = chain[i];
        for (const item of [...(node._listeners.get(ev.type) || [])]) {
          if (!item.capture) { ev.currentTarget = node; item.fn.call(node, ev); if (ev._stopped) break; }
        }
      }
      return !ev.defaultPrevented;
    }
  }

  class FakeTextNode extends FakeNode {
    constructor(text) { super(3); this._val = String(text ?? ''); }
    get nodeValue() { return this._val; }
    set nodeValue(v) {
      this._val = String(v ?? '');
      notifyMutations({ type: 'characterData', target: this, addedNodes: [], removedNodes: [] });
    }
    get textContent() { return this._val; }
    set textContent(v) { this.nodeValue = v; }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  }

  class FakeFragment extends FakeNode {
    constructor() { super(11); }
    appendChild(node) {
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
      return node;
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName) {
      super(1);
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this._attrs = new Map();
      this.style = {};
      this.hidden = false;
      this.disabled = false;
      this.tabIndex = 0;
      this.value = '';
      this._rect = { left: 800, top: 60, width: 520, height: 760, x: 800, y: 60 };
      const self = this;
      const clsSet = new Set();
      this.classList = {
        _sync(str) {
          clsSet.clear();
          for (const t of String(str || '').split(/\s+/).filter(Boolean)) clsSet.add(t);
        },
        add(...toks) {
          for (const t of toks) if (t) clsSet.add(t);
          self._attrs.set('class', Array.from(clsSet).join(' '));
        },
        remove(...toks) {
          for (const t of toks) clsSet.delete(t);
          const s = Array.from(clsSet).join(' ');
          if (s) self._attrs.set('class', s);
          else self._attrs.delete('class');
        },
        contains(t) { return clsSet.has(t); },
      };
      if (this.tagName === 'IFRAME') {
        this._postedMessages = [];
        this.contentWindow = {
          postMessage: (msg, origin) => { this._postedMessages.push({ msg, origin }); },
        };
      }
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(v) { if (v) this.setAttribute('id', v); else this.removeAttribute('id'); }
    get className() { return this._attrs.get('class') || ''; }
    set className(v) { this.setAttribute('class', v); }
    get src() { return this._attrs.get('src') || ''; }
    set src(v) { this.setAttribute('src', v); }
    get title() { return this._attrs.get('title') || ''; }
    set title(v) { this.setAttribute('title', v); }
    get firstElementChild() { return this.childNodes.find((n) => n.nodeType === 1) || null; }
    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
    set textContent(v) {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      if (v !== '' && v !== null && v !== undefined) {
        const tn = new FakeTextNode(String(v));
        tn.parentNode = this;
        this.childNodes.push(tn);
      }
    }
    get outerHTML() {
      const attrs = Array.from(this._attrs.entries())
        .map(([k, val]) => `${k}="${String(val).replace(/"/g, '&quot;')}"`)
        .join(' ');
      const open = attrs ? `<${this.tagName.toLowerCase()} ${attrs}>` : `<${this.tagName.toLowerCase()}>`;
      const inner = this.childNodes.map((c) => (c.nodeType === 1 ? c.outerHTML : c.nodeValue)).join('');
      return `${open}${inner}</${this.tagName.toLowerCase()}>`;
    }
    setAttribute(name, val) {
      const s = String(val);
      this._attrs.set(name, s);
      if (name === 'class') this.classList._sync(s);
      notifyMutations({ type: 'attributes', target: this, attributeName: name, addedNodes: [], removedNodes: [] });
    }
    getAttribute(name) { return this._attrs.has(name) ? this._attrs.get(name) : null; }
    hasAttribute(name) { return this._attrs.has(name); }
    removeAttribute(name) {
      this._attrs.delete(name);
      if (name === 'class') this.classList._sync('');
      notifyMutations({ type: 'attributes', target: this, attributeName: name, addedNodes: [], removedNodes: [] });
    }
    appendChild(node) {
      if (node.nodeType === 11) {
        const moved = [...node.childNodes];
        node.childNodes = [];
        for (const ch of moved) { ch.parentNode = this; this.childNodes.push(ch); }
        notifyMutations({ type: 'childList', target: this, addedNodes: moved, removedNodes: [] });
        return node;
      }
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.childNodes.push(node);
      if (this === doc.body) bodyDirectAppends.push(node);
      notifyMutations({ type: 'childList', target: this, addedNodes: [node], removedNodes: [] });
      return node;
    }
    insertBefore(newNode, refNode) {
      const idx = this.childNodes.indexOf(refNode);
      if (idx === -1) throw new Error("NotFoundError: Failed to execute 'insertBefore' on 'Node'");
      if (newNode.nodeType === 11) {
        const moved = [...newNode.childNodes];
        newNode.childNodes = [];
        for (const ch of moved) ch.parentNode = this;
        this.childNodes.splice(idx, 0, ...moved);
        notifyMutations({ type: 'childList', target: this, addedNodes: moved, removedNodes: [] });
        return newNode;
      }
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      newNode.parentNode = this;
      this.childNodes.splice(idx, 0, newNode);
      notifyMutations({ type: 'childList', target: this, addedNodes: [newNode], removedNodes: [] });
      return newNode;
    }
    replaceChild(newNode, oldNode) {
      const idx = this.childNodes.indexOf(oldNode);
      if (idx === -1) throw new Error("NotFoundError: Failed to execute 'replaceChild' on 'Node'");
      oldNode.parentNode = null;
      if (newNode.nodeType === 11) {
        const moved = [...newNode.childNodes];
        newNode.childNodes = [];
        for (const ch of moved) ch.parentNode = this;
        this.childNodes.splice(idx, 1, ...moved);
        notifyMutations({ type: 'childList', target: this, addedNodes: moved, removedNodes: [oldNode] });
        return oldNode;
      }
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      newNode.parentNode = this;
      this.childNodes.splice(idx, 1, newNode);
      notifyMutations({ type: 'childList', target: this, addedNodes: [newNode], removedNodes: [oldNode] });
      return oldNode;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx === -1) throw new Error("NotFoundError: Failed to execute 'removeChild' on 'Node'");
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
      notifyMutations({ type: 'childList', target: this, addedNodes: [], removedNodes: [child] });
      return child;
    }
    remove() { if (this.parentNode) this.parentNode.removeChild(this); }
    normalize() {
      const merged = [];
      for (const ch of this.childNodes) {
        if (ch.nodeType === 3 && merged.length && merged[merged.length - 1].nodeType === 3) {
          merged[merged.length - 1]._val += ch._val;
          ch.parentNode = null;
        } else {
          merged.push(ch);
        }
      }
      this.childNodes = merged;
    }
    matches(sel) { return matchesSelectorList(this, sel); }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.nodeType === 1 && matchesSelectorList(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const hits = [];
      const walk = (n) => {
        for (const ch of n.childNodes) {
          if (ch.nodeType === 1) {
            if (matchesSelectorList(ch, sel)) hits.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return hits;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    getBoundingClientRect() { return { ...this._rect }; }
    focus() { doc.activeElement = this; }
    select() {}
    click() {
      const ev = new FakeEvent('click', { bubbles: true, cancelable: true, button: 0 });
      this.dispatchEvent(ev);
    }
  }

  class FakeMutationObserver {
    constructor(cb) { this._cb = cb; this._opts = null; this._target = null; }
    observe(target, options = {}) { this._target = target; this._opts = options; mutationObservers.add(this); }
    disconnect() { mutationObservers.delete(this); }
    _deliver(records) {
      if (!this._opts) return;
      const filtered = records.filter((r) => {
        if (r.type === 'attributes') {
          if (!this._opts.attributes) return false;
          if (this._target && r.target !== this._target && !this._opts.subtree) return false;
          if (Array.isArray(this._opts.attributeFilter) && !this._opts.attributeFilter.includes(r.attributeName)) return false;
          return true;
        }
        return Boolean(this._opts.childList || this._opts.characterData);
      });
      if (filtered.length) this._cb(filtered);
    }
  }

  const doc = new FakeNode(9);
  doc.hidden = false;
  doc.documentElement = new FakeElement('HTML');
  doc.documentElement.parentNode = doc;
  doc.childNodes.push(doc.documentElement);
  doc.head = new FakeElement('HEAD');
  doc.body = new FakeElement('BODY');
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.activeElement = doc.body;

  doc.createElement = (tag) => new FakeElement(tag);
  doc.createTextNode = (txt) => new FakeTextNode(txt);
  doc.createDocumentFragment = () => new FakeFragment();
  doc.querySelectorAll = (sel) => doc.documentElement.querySelectorAll(sel);
  doc.querySelector = (sel) => doc.documentElement.querySelector(sel);
  doc.getElementById = (id) => doc.querySelector(`#${id}`);
  doc.createTreeWalker = (root) => {
    const list = [];
    const walk = (n) => {
      for (const c of n.childNodes || []) {
        if (c.nodeType === 3) list.push(c);
        else walk(c);
      }
    };
    walk(root);
    let idx = -1;
    return { nextNode: () => (++idx < list.length ? list[idx] : null) };
  };
  doc.execCommand = (cmd) => {
    if (cmd === 'copy') {
      const ta = doc.querySelector('textarea');
      copyTaParentId = ta?.parentElement?.id || '';
      return true;
    }
    return false;
  };

  let clipboardText = '';
  let selectionText = '';
  let mockCaretHit = null;

  const win = new FakeNode(9);
  win.document = doc;
  win.innerWidth = 1440;
  win.innerHeight = 900;
  win.NodeFilter = { SHOW_TEXT: 4 };
  win.location = opts.location || {
    href: 'https://127.0.0.1:1714/c/11111111-2222-4333-8444-555555555555',
    pathname: '/c/11111111-2222-4333-8444-555555555555',
    search: '',
  };
  win.Event = FakeEvent;
  win.InputEvent = FakeEvent;
  win.MutationObserver = FakeMutationObserver;

  if (opts.enableCssHighlights) {
    win.Highlight = class FakeHighlight extends Set {};
    win.CSS = { highlights: new Map() };
    doc.createRange = () => ({
      startContainer: null,
      startOffset: 0,
      endContainer: null,
      endOffset: 0,
      setStart(n, o) { this.startContainer = n; this.startOffset = o; },
      setEnd(n, o) { this.endContainer = n; this.endOffset = o; },
      getClientRects() { return [{ left: 10, top: 10, right: 500, bottom: 40 }]; },
    });
    doc.caretRangeFromPoint = () => {
      caretCalls += 1;
      return mockCaretHit;
    };
  }

  if (!opts.disableClipboardApi) {
    win.navigator = {
      clipboard: {
        writeText: async (txt) => { clipboardText = String(txt); },
      },
    };
  }
  win.getSelection = () => ({ toString: () => selectionText });

  const externalOpened = [];
  const revealedFiles = [];
  const rpcCalls = [];

  win.electronNative = {
    openExternal: async (target) => { externalOpened.push(target); },
    revealInFilePicker: async (target) => { revealedFiles.push(target); },
    ...(opts.wcvBrowser ? { wcvBrowser: opts.wcvBrowser } : {}),
  };

  win.__agPrismOmniCall = (jsonStr) => {
    const req = JSON.parse(jsonStr);
    rpcCalls.push(req);
    if (typeof opts.onRpc === 'function') {
      const reply = opts.onRpc(req);
      if (reply !== undefined) {
        queueMicrotask(() => { win.__agPrismOmniResolve?.(req.id, reply); });
      }
    }
  };

  return {
    window: win,
    document: doc,
    FakeEvent,
    externalOpened,
    revealedFiles,
    rpcCalls,
    bodyDirectAppends,
    getClipboard: () => clipboardText,
    getCaretCalls: () => caretCalls,
    getCopyTaParentId: () => copyTaParentId,
    setSelection: (txt) => { selectionText = txt; },
    setCaretHit: (node, offset) => {
      mockCaretHit = node ? { startContainer: node, startOffset: offset } : null;
    },
  };
}

function mountMockHostRoot(document, { withBrowserCtx = true, withV2 = true, overviewOpen = false } = {}) {
  const cascadeId = '11111111-2222-4333-8444-555555555555';
  const dispatched = [];
  const state = {
    multiConvoLayout: { rootNode: { type: 'pane', id: 'pane-1', cascadeId }, focusedPaneId: 'pane-1' },
    sidePanel: { conversationPanes: { [cascadeId]: { tabs: [], activeTabId: 'overview', isPaneOpen: false } } },
    ...(withV2
      ? {
          sidePanelV2: {
            conversationPanes: { [cascadeId]: { tabs: [], activeTabId: undefined } },
            overviewPanelOpen: { [cascadeId]: overviewOpen },
          },
        }
      : {}),
  };

  const store = {
    getState: () => state,
    dispatch: (action) => {
      dispatched.push(action);
      const { type, payload } = action || {};
      if (type === 'sidePanel/setSidePanelOpen' && payload?.treeId?.kind === 'cascadeId') {
        const cid = payload.treeId.cascadeId;
        state.sidePanel.conversationPanes[cid] ??= { tabs: [], isPaneOpen: false };
        state.sidePanel.conversationPanes[cid].isPaneOpen = Boolean(payload.isOpen);
      } else if (type === 'sidePanelV2/setOverviewPanelOpen' && payload?.cascadeId) {
        state.sidePanelV2.overviewPanelOpen[payload.cascadeId] = Boolean(payload.open);
      } else if (type === 'sidePanelV2/setContent' && (payload?.panelScope || payload?.treeId)?.kind === 'cascadeId') {
        const cid = (payload.panelScope || payload.treeId).cascadeId;
        if (!state.sidePanelV2.conversationPanes[cid]) {
          state.sidePanelV2.conversationPanes[cid] = { tabs: [] };
        }
        const pane = state.sidePanelV2.conversationPanes[cid];
        const idx = pane.tabs.findIndex((t) => t.id === payload.tabId);
        const tabObj = { id: payload.tabId, content: payload.content, isPreview: false };
        if (idx >= 0) pane.tabs[idx] = tabObj;
        else pane.tabs.push(tabObj);
        if (!payload.background) pane.activeTabId = payload.tabId;
      } else if (type === 'sidePanelV2/setActiveTab' && (payload?.panelScope || payload?.treeId)?.kind === 'cascadeId') {
        const pane = state.sidePanelV2.conversationPanes[(payload.panelScope || payload.treeId).cascadeId];
        if (pane) pane.activeTabId = payload.tabId;
      } else if (type === 'sidePanel/setContent' && payload?.treeId?.kind === 'cascadeId') {
        const cid = payload.treeId.cascadeId;
        if (!state.sidePanel.conversationPanes[cid]) {
          state.sidePanel.conversationPanes[cid] = { tabs: [] };
        }
        const pane = state.sidePanel.conversationPanes[cid];
        const idx = pane.tabs.findIndex((t) => t.id === payload.tabId);
        const tabObj = { id: payload.tabId, content: payload.content, isPreview: false };
        if (idx >= 0) pane.tabs[idx] = tabObj;
        else pane.tabs.push(tabObj);
        if (!payload.background) pane.activeTabId = payload.tabId;
      }
      return action;
    },
  };

  const contextCalls = [];
  const browserCtxNode = withBrowserCtx
    ? {
        memoizedProps: {
          value: {
            isBrowserPaneAvailable: true,
            getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId }),
            openUrlInBrowserPane: (url, opts = {}) => {
              contextCalls.push({ url, opts });
              const tabId = opts.preferredTabId || `browser__native_${contextCalls.length}`;
              store.dispatch({
                type: withV2 ? 'sidePanelV2/setContent' : 'sidePanel/setContent',
                payload: {
                  treeId: opts.targetTreeId || { kind: 'cascadeId', cascadeId },
                  tabId,
                  keepOpen: true,
                  background: false,
                  content: {
                    type: 'customView',
                    customView: { customPaneKey: 'browser', serializedInputs: JSON.stringify({ tabId, initialUrl: url, entryUrl: url }) },
                  },
                },
              });
              return true;
            },
          },
        },
        child: null,
        sibling: null,
      }
    : null;

  const rootEl = document.createElement('div');
  rootEl.id = 'root';
  rootEl.__reactContainer$test = { memoizedProps: { store }, child: browserCtxNode, sibling: null };
  document.body.appendChild(rootEl);
  return { rootEl, store, state, dispatched, contextCalls, cascadeId };
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 18));
}

// ── Omni Client Tests ───────────────────────────────────────────────────────

test('omni-client: URI decoding, line range parsing, relative path calculation, stable hash & preview kind mapping', () => {
  const winParsed = omniMod.parseFileUriToPath('file:///d%3A/projects/prism-app/src/main.tsx#L18-L42');
  assert.equal(winParsed.filePath, 'd:\\projects\\prism-app\\src\\main.tsx');
  assert.equal(winParsed.lineStart, 18);
  assert.equal(winParsed.lineEnd, 42);

  const posixParsed = omniMod.parseFileUriToPath('file:///opt/work/demo/report.csv:95:4');
  assert.equal(posixParsed.filePath, '/opt/work/demo/report.csv');
  assert.equal(posixParsed.lineStart, 95);
  assert.equal(posixParsed.lineEnd, null);

  const ideScheme = omniMod.parseFileUriToPath('antigravity-ide://file/d:/projects/prism-app/README.md#L7');
  assert.equal(ideScheme.filePath, 'd:\\projects\\prism-app\\README.md');
  assert.equal(ideScheme.lineStart, 7);

  assert.equal(
    omniMod.computeRelativePath('D:\\projects\\prism-app\\src\\ui\\card.ts#L10-L20', 'd:/projects/prism-app'),
    'src/ui/card.ts#L10-L20'
  );
  assert.equal(omniMod.shortStableHash('assets/intro.mp4'), omniMod.shortStableHash('assets/intro.mp4'));
  assert.notEqual(omniMod.shortStableHash('assets/intro.mp4'), omniMod.shortStableHash('assets/outro.mp4'));
  assert.equal(omniMod.detectPreviewKind('/media/demo.mp4'), 'video');
  assert.equal(omniMod.detectPreviewKind('/media/voice.wav'), 'audio');
  assert.equal(omniMod.detectPreviewKind('/media/icon.svg'), 'svg');
  assert.equal(omniMod.detectPreviewKind('/media/data.jsonl'), 'table');
  assert.equal(omniMod.detectPreviewKind('/media/mono.woff2'), 'font');
  assert.equal(omniMod.detectPreviewKind('/media/page.html'), 'html');
  assert.equal(omniMod.detectPreviewKind('/media/spec.pdf'), 'pdf');
});

test('omni-client: yields host-native http(s) <a href>, routes .ag-prism-thought-overlay links with Ctrl/Cmd inversion & purges .ag-omni-dock', async () => {
  const env = createFakeDomEnvironment();
  const { window, document, FakeEvent, externalOpened } = env;
  const host = mountMockHostRoot(document, { withBrowserCtx: true, withV2: true, overviewOpen: true });

  const auxSplit = document.createElement('div');
  auxSplit.setAttribute('data-testid', 'aux-pane-split');
  const mainPane = document.createElement('div');
  mainPane.style.flex = '1 1 0%';
  mainPane.style.minWidth = '320px';
  const staleDock = document.createElement('aside');
  staleDock.className = 'ag-omni-dock';
  staleDock.setAttribute('data-testid', 'ag-omni-dock');
  auxSplit.appendChild(mainPane);
  auxSplit.appendChild(staleDock);

  const resp = document.createElement('div');
  resp.setAttribute('data-testid', 'planner-response-text');

  const hostLink = document.createElement('a');
  hostLink.setAttribute('href', 'https://antigravity.google/docs');
  hostLink.textContent = 'Host Native Link';
  resp.appendChild(hostLink);

  const thoughtOverlay = document.createElement('div');
  thoughtOverlay.className = 'ag-prism-thought-overlay';
  const link = document.createElement('a');
  link.setAttribute('href', 'https://github.com/org/repo');
  link.textContent = 'GitHub Repo';
  thoughtOverlay.appendChild(link);
  resp.appendChild(thoughtOverlay);

  const dlLink = document.createElement('a');
  dlLink.setAttribute('href', 'https://example.org/release.zip');
  dlLink.setAttribute('download', 'release.zip');
  dlLink.textContent = 'Download ZIP';
  thoughtOverlay.appendChild(dlLink);

  mainPane.appendChild(resp);
  document.body.appendChild(auxSplit);

  const client = omniMod.createOmniClient({ window, document });
  client.sync({ omniModule: 'on', linkTarget: 'builtin' }, { baseUrl: 'http://127.0.0.1:43999', token: 'tok123' });

  assert.equal(document.querySelector('.ag-omni-dock'), null);
  assert.equal(mainPane.style.flex, '');
  assert.equal(mainPane.style.flexGrow, '1');
  assert.equal(mainPane.style.minWidth, '300px');

  const hostClickEv = new FakeEvent('click', { bubbles: true, cancelable: true, button: 0 });
  hostLink.dispatchEvent(hostClickEv);
  assert.equal(hostClickEv.defaultPrevented, false);
  assert.equal(host.contextCalls.length, 0);

  const hostCtxEv = new FakeEvent('contextmenu', { bubbles: true, cancelable: true });
  hostLink.dispatchEvent(hostCtxEv);
  assert.equal(hostCtxEv.defaultPrevented, false);
  assert.equal(document.querySelector('[data-testid="ag-omni-context-menu"]'), null);

  const dlEv = new FakeEvent('click', { bubbles: true, cancelable: true, button: 0 });
  dlLink.dispatchEvent(dlEv);
  assert.equal(dlEv.defaultPrevented, false);

  const clickEv1 = new FakeEvent('click', { bubbles: true, cancelable: true, button: 0 });
  link.dispatchEvent(clickEv1);
  await flushMicrotasks();

  assert.equal(clickEv1.defaultPrevented, true);
  assert.equal(externalOpened.length, 0);
  assert.equal(document.querySelector('.ag-omni-dock'), null);
  assert.equal(host.contextCalls.length, 1);
  assert.equal(host.contextCalls[0].url, 'https://github.com/org/repo');
  assert.equal(host.state.sidePanel.conversationPanes[host.cascadeId].isPaneOpen, true);
  assert.equal(host.state.sidePanelV2.overviewPanelOpen[host.cascadeId], false);
  assert.equal(client.getState().lastOpenedTab?.method, 'context');

  link.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
  await flushMicrotasks();
  assert.deepEqual(externalOpened, ['https://github.com/org/repo']);

  client.sync({ linkTarget: 'external' });
  link.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  await flushMicrotasks();
  assert.equal(externalOpened.length, 2);

  link.setAttribute('href', 'https://github.com/org/repo/pulls');
  link.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true, button: 0, metaKey: true }));
  await flushMicrotasks();
  assert.equal(host.contextCalls.length, 2);
  assert.equal(host.contextCalls[1].url, 'https://github.com/org/repo/pulls');

  client.destroy();
});

function baselineModule(rel) {
  const filename = path.join(ROOT_DIR, rel);
  const source = execFileSync('git', ['show', `5b4d1f10:${rel}`], {
    cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  const module = { exports: {} };
  vm.runInNewContext(source, { require: createRequire(filename), module, setTimeout, clearTimeout, URL, URLSearchParams });
  return module.exports;
}

test('Omni live baseline replies cannot complete new bridge or fallback requests after upgrade', async () => {
  const cdp = require('../cdp.js');
  const oldBuilders = baselineModule('src/channels/builders-core.cjs').createCoreChannelBuilders({
    rootDir: ROOT_DIR, pluginVersion: 'old', readConfig: () => ({}),
  });
  const { window, document, rpcCalls } = createFakeDomEnvironment();
  window.location.href = 'vscode-file://vscode-app/workbench.html';
  const ctx = vm.createContext({ window, location: window.location, document, globalThis: window, setTimeout, clearTimeout });
  vm.runInContext(oldBuilders.buildOmniClientExpression(null, ''), ctx);
  const old = window.__agPrismOmniBridge.resolvePath('old');
  vm.runInContext(cdp.REMOVE_EXPRESSION, ctx);
  assert.equal((await old).disposed, true);
  vm.runInContext(cdp.buildOmniClientExpression(null, ''), ctx);
  const current = window.__agPrismOmniBridge.resolvePath('new');
  window.__agPrismOmniResolve(1, '/old');
  window.__agPrismOmniResolve(rpcCalls[1].id, '/new');
  assert.equal(await current, '/new');
  assert.equal(rpcCalls[0].id, 1);
  assert.ok(rpcCalls[1].id > 100000);
  window.__agPrismOmniSeq = 0x3fffffff;
  const wrapped = window.__agPrismOmniBridge.resolvePath('wrap');
  window.__agPrismOmniResolve(rpcCalls[2].id, '/wrap');
  assert.equal(await wrapped, '/wrap');
  assert.equal(rpcCalls[2].id, 1);
  vm.runInContext(cdp.REMOVE_EXPRESSION, ctx);
});

test('Omni fallback upgrades the baseline client without opening a delayed old path', async () => {
  const { window, document, rpcCalls } = createFakeDomEnvironment();
  mountMockHostRoot(document, { withBrowserCtx: false });
  const mount = mod => {
    const client = mod.createOmniClient({ window, document });
    client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:43999', token: 'test' });
    return client;
  };
  const old = mount(baselineModule('vendor/omni-viewer/omni-client.js'));
  const pending = old.openFile('old.txt');
  old.destroy();
  const current = mount(omniMod);
  try {
    const fresh = current.openFile('new.txt');
    assert.equal(rpcCalls[0].id, 1);
    window.__agPrismOmniResolve(1, { ok: true, absPath: '/old.txt' });
    window.__agPrismOmniResolve(rpcCalls[1].id, { ok: true, absPath: '/new.txt' });
    await Promise.all([pending, fresh]);
    assert.equal(new URL(current.getState().lastOpenedTab.url).searchParams.get('path'), '/new.txt');
    assert.ok(rpcCalls[1].id > 100000);
  } finally { current.destroy(); }
});

test('Omni fallback resumes the window sequence, skips zero on wrap and ignores pre-remount resolvePath replies', async () => {
  const { window, document, rpcCalls } = createFakeDomEnvironment();
  const host = mountMockHostRoot(document, { withBrowserCtx: false });
  window.__agPrismOmniSeq = 0x3ffffffe;
  const mount = () => {
    const client = omniMod.createOmniClient({ window, document });
    client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:43999', token: 'test' });
    return client;
  };
  const old = mount(), pending = old.openFile('old.txt');
  old.destroy();
  const current = mount();
  try {
    const fresh = current.openFile('new.txt');
    assert.deepEqual(rpcCalls.map(r => [r.action, r.id]), [['resolvePath', 0x3fffffff], ['resolvePath', 1]]);
    window.__agPrismOmniResolve(rpcCalls[0].id, { ok: true, absPath: '/old.txt' });
    window.__agPrismOmniResolve(rpcCalls[1].id, { ok: true, absPath: '/new.txt' });
    await Promise.all([pending, fresh]);
    assert.equal(new URL(current.getState().lastOpenedTab.url).searchParams.get('path'), '/new.txt');
    assert.equal(host.dispatched.filter(a => a.type === 'sidePanelV2/setContent').length, 1);
  } finally { current.destroy(); }
});

test('Omni DOM fallback targets the mounted conversation and returns home when only a sidebar row remains', async () => {
  const { window, document } = createFakeDomEnvironment({ location: { pathname: '/', search: '' } });
  const host = mountMockHostRoot(document, { withBrowserCtx: false });
  delete host.state.multiConvoLayout.focusedPaneId;
  const row = document.createElement('div'), view = document.createElement('div');
  row.setAttribute('data-testid', 'conversation-row-sidebar');
  row.setAttribute('data-cascade-id', host.cascadeId);
  document.body.appendChild(row);
  const cascadeId = '22222222-3333-4444-8555-666666666666';
  view.setAttribute('data-testid', 'conversation-view');
  view.setAttribute('data-cascade-id', cascadeId);
  document.body.appendChild(view);
  const client = omniMod.createOmniClient({ window, document });
  const open = async expected => {
    host.dispatched.length = 0;
    await client.openUrl('https://example.org/', 'builtin');
    assert.deepEqual(host.dispatched.map(a => a.payload.treeId), [expected, expected, expected]);
  };
  try {
    await open({ kind: 'cascadeId', cascadeId });
    delete host.state.multiConvoLayout;
    view.removeAttribute('data-cascade-id');
    const nestedRow = document.createElement('div');
    nestedRow.setAttribute('data-testid', 'conversation-row-sidebar');
    nestedRow.setAttribute('data-cascade-id', host.cascadeId);
    view.appendChild(nestedRow);
    const content = document.createElement('div');
    content.setAttribute('data-cascade-id', cascadeId);
    view.appendChild(content);
    await open({ kind: 'cascadeId', cascadeId });
    const other = document.createElement('div');
    other.setAttribute('data-testid', 'conversation-view');
    other.setAttribute('data-cascade-id', host.cascadeId);
    document.body.appendChild(other);
    view.focus();
    const b = { kind: 'cascadeId', cascadeId: host.cascadeId };
    view.hidden = true;
    await open(b);
    other.hidden = true;
    await open({ kind: 'home' });
    view.hidden = false;
    other.hidden = false;
    view.setAttribute('aria-hidden', 'true');
    await open(b);
    view.removeAttribute('aria-hidden');
    window.getComputedStyle = el => el.style;
    view.style.display = 'none';
    await open(b);
    view.style.display = '';
    view.style.visibility = 'hidden';
    await open(b);
    view.style.visibility = '';
    view._rect.width = 0;
    await open(b);
    view._rect.width = 520;
    other.focus();
    await open({ kind: 'cascadeId', cascadeId: host.cascadeId });
    other.remove();
    await open({ kind: 'cascadeId', cascadeId });
    view.remove();
    await open({ kind: 'home' });
  } finally { client.destroy(); }
});

test('omni-client: falls back to Redux sidePanelV2/setContent + setActiveTab when React Context is absent and sets friendly pageTitle', async () => {
  const { window, document } = createFakeDomEnvironment();
  const host = mountMockHostRoot(document, { withBrowserCtx: false, withV2: true });

  const client = omniMod.createOmniClient({ window, document });
  client.sync({ omniModule: 'on', linkTarget: 'builtin' }, { baseUrl: 'http://127.0.0.1:43999', token: 'tok_rdx' });

  await client.openUrl('https://developer.mozilla.org/en-US/docs/Web', 'builtin');
  assert.equal(client.getState().lastOpenedTab?.method, 'redux');
  assert.equal(host.state.sidePanel.conversationPanes[host.cascadeId].isPaneOpen, true);

  const v2SetContent = host.dispatched.find((a) => a.type === 'sidePanelV2/setContent');
  const v2SetActive = host.dispatched.find((a) => a.type === 'sidePanelV2/setActiveTab');
  assert.deepEqual(v2SetContent?.payload?.panelScope, { kind: 'cascadeId', cascadeId: host.cascadeId });
  assert.deepEqual(v2SetActive?.payload?.panelScope, { kind: 'cascadeId', cascadeId: host.cascadeId });

  const paneTabs = host.state.sidePanelV2.conversationPanes[host.cascadeId].tabs;
  assert.equal(paneTabs.length, 1);
  assert.equal(JSON.parse(paneTabs[0].content.customView.serializedInputs).initialUrl, 'https://developer.mozilla.org/en-US/docs/Web');

  await client.openFile('/workspace/demo/video/preview.mp4', { lineStart: 12, lineEnd: 24 });
  assert.equal(paneTabs.length, 2);
  assert.match(paneTabs[1].id, /^prism-omni__[a-z0-9]+$/);
  const parsedFileInputs = JSON.parse(paneTabs[1].content.customView.serializedInputs);
  assert.equal(parsedFileInputs.pageTitle, 'preview.mp4 #L12-L24');
  assert.match(parsedFileInputs.initialUrl, /^http:\/\/127\.0\.0\.1:43999\/viewer\?token=tok_rdx&path=/);

  await client.openFile('/workspace/demo/video/preview.mp4');
  assert.equal(paneTabs.length, 2);
  client.destroy();
});

test('omni-client: right-clicking file pills & thought code chips opens native workbench tab, reveals, inserts @mention, and locks Aux postMessage origin', async () => {
  const env = createFakeDomEnvironment({
    onRpc(req) {
      if (req.action === 'getServerInfo') return { ok: true, baseUrl: 'http://127.0.0.1:45120', token: 'sec_tok_99' };
      if (req.action === 'resolvePath') return { ok: true, exists: true, absPath: '/projects/demo/assets/intro.mp4', relPath: 'assets/intro.mp4' };
      return { ok: true };
    },
  });
  const { window, document, FakeEvent, revealedFiles, getClipboard } = env;
  const host = mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });

  document.documentElement.setAttribute('data-ag-cs-theme', 'dark');
  document.documentElement.setAttribute('data-ag-cs-palette', 'obsidian');
  document.documentElement.setAttribute('data-ag-cs-accent', 'cobalt');
  document.documentElement.setAttribute('data-ag-cs-lang', 'zh-CN');

  const composerBox = document.createElement('div');
  composerBox.setAttribute('data-testid', 'agent-input-box');
  const ce = document.createElement('div');
  ce.setAttribute('contenteditable', 'true');
  ce.textContent = '请检查这个视频';
  composerBox.appendChild(ce);
  document.body.appendChild(composerBox);

  const pill = document.createElement('button');
  pill.className = 'inline-pill';
  pill.setAttribute('data-uri', 'file:///projects/demo/assets/intro.mp4');
  pill.setAttribute('title', '/projects/demo/assets/intro.mp4');
  pill.textContent = 'intro.mp4';
  document.body.appendChild(pill);

  const thoughtCode = document.createElement('code');
  thoughtCode.className = 'ag-prism-thought-code';
  thoughtCode.textContent = 'vendor/omni-viewer/omni-server.mjs#L114';
  document.body.appendChild(thoughtCode);
  const tcMeta = omniMod.extractTargetMeta(thoughtCode);
  assert.equal(tcMeta?.kind, 'file');
  assert.equal(tcMeta?.filePath, 'vendor/omni-viewer/omni-server.mjs');
  assert.equal(tcMeta?.lineStart, 114);

  const binShell = document.createElement('div');
  binShell.className = 'relative h-full w-full';
  const binLeaf = document.createElement('div');
  binLeaf.setAttribute('data-testid', 'binary-file-no-preview');
  binLeaf.setAttribute('data-file-uri', 'file:///projects/demo/assets/intro.mp4');
  binShell.appendChild(binLeaf);
  document.body.appendChild(binShell);

  const client = omniMod.createOmniClient({ window, document });
  client.sync({ omniModule: 'on' });

  const ceCtx = new FakeEvent('contextmenu', { bubbles: true, cancelable: true });
  ce.dispatchEvent(ceCtx);
  assert.equal(ceCtx.defaultPrevented, false);

  pill.dispatchEvent(new FakeEvent('contextmenu', { bubbles: true, cancelable: true }));
  document.querySelector('[data-omni-action="insert-mention"]').click();
  assert.match(ce.textContent, /^请检查这个视频 @[A-Za-z0-9_./-]*intro\.mp4 $/);

  pill.dispatchEvent(new FakeEvent('contextmenu', { bubbles: true, cancelable: true }));
  document.querySelector('[data-omni-action="reveal-folder"]').click();
  await flushMicrotasks();
  assert.equal(revealedFiles.length, 1);

  pill.dispatchEvent(new FakeEvent('contextmenu', { bubbles: true, cancelable: true }));
  document.querySelector('[data-omni-action="copy-rel-path"]').click();
  await flushMicrotasks();
  assert.equal(getClipboard(), 'assets/intro.mp4');

  pill.dispatchEvent(new FakeEvent('contextmenu', { bubbles: true, cancelable: true }));
  document.querySelector('[data-omni-action="open-preview"]').click();
  await flushMicrotasks();

  const paneTabs = host.state.sidePanelV2.conversationPanes[host.cascadeId].tabs;
  assert.equal(paneTabs.length, 1);
  const tabInputs = JSON.parse(paneTabs[0].content.customView.serializedInputs);
  assert.equal(tabInputs.pageTitle, 'intro.mp4');
  assert.match(tabInputs.initialUrl, /^http:\/\/127\.0\.0\.1:45120\/viewer\?token=sec_tok_99/);
  assert.match(tabInputs.initialUrl, /palette=obsidian/);
  assert.match(tabInputs.initialUrl, /accent=cobalt/);

  const auxPortal = document.getElementById('ag-prism-aux-portal');
  assert.ok(auxPortal && (auxPortal.style.zIndex === '20' || /z-index\s*:\s*20\b/.test(auxPortal.style.cssText || '')), 'PR #271: Omni Aux layer must mount in dedicated z-index:20 #ag-prism-aux-portal below host menus');
  const auxLayer = document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]');
  assert.ok(auxLayer);
  assert.equal(binShell.children.length, 1);
  assert.equal(binShell.hasAttribute('data-omni-aux-mounted'), false);
  const switcher = auxLayer.querySelector('[data-testid="ag-omni-aux-switcher"]');
  switcher.children[0].click();
  await flushMicrotasks();

  const auxIframe = auxLayer.querySelector('[data-testid="ag-omni-aux-iframe"]');
  assert.ok(auxIframe);
  assert.equal(auxIframe._postedMessages.at(-1).origin, 'http://127.0.0.1:45120');

  const countBeforeSpoof = auxIframe._postedMessages.length;
  window.dispatchEvent(new FakeEvent('message', { data: { type: 'ag-prism-workbench-ready' }, origin: 'https://evil.example.com', source: auxIframe.contentWindow }));
  assert.equal(auxIframe._postedMessages.length, countBeforeSpoof);

  window.dispatchEvent(new FakeEvent('message', { data: { type: 'ag-prism-workbench-ready' }, origin: 'http://127.0.0.1:45120', source: auxIframe.contentWindow }));
  assert.equal(auxIframe._postedMessages.length, countBeforeSpoof + 1);
  client.destroy();
});

test('omni-client: CSS.highlights (0 TextNode split), span fallback, portal mount & caretRangeFromPoint guard', async () => {
  // Part A: CSS.highlights engine + React 19 removeChild safety + caretRangeFromPoint guard + portal copy textarea
  const env = createFakeDomEnvironment({ enableCssHighlights: true, disableClipboardApi: true });
  const { window, document, FakeEvent, setCaretHit, bodyDirectAppends } = env;
  const host = mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });

  const resp = document.createElement('div');
  resp.setAttribute('data-testid', 'planner-response-text');

  const streamingPara = document.createElement('p');
  streamingPara.setAttribute('data-ag-cs-spark-streaming', '1');
  streamingPara.textContent = 'Streaming https://partial.example.org';
  resp.appendChild(streamingPara);

  const plainPara = document.createElement('p');
  plainPara.textContent = 'Ordinary prose paragraph without any links or paths';
  resp.appendChild(plainPara);

  const para = document.createElement('p');
  const origTextNode = document.createTextNode('Check https://docs.example.com/api(v2)。 Also src/core/engine.ts#L15-L30!');
  para.appendChild(origTextNode);
  resp.appendChild(para);
  document.body.appendChild(resp);
  bodyDirectAppends.length = 0;

  const client = omniMod.createOmniClient({ window, document });
  client.sync({ omniModule: 'on', linkTarget: 'builtin' }, { baseUrl: 'http://127.0.0.1:47000', token: 'tok_hl' });

  assert.equal(client.getState().highlightMode, 'css-highlights');
  assert.equal(para.childNodes.length, 1);
  assert.equal(para.firstChild, origTextNode);
  assert.equal(document.querySelectorAll('.ag-omni-autolink').length, 0);
  assert.equal(window.CSS.highlights.get('ag-omni-url').size, 1);
  assert.equal(window.CSS.highlights.get('ag-omni-path').size, 1);

  // Guard: clicking/right-clicking non-highlighted paragraph triggers 0 caretRangeFromPoint calls
  setCaretHit(origTextNode, 10);
  plainPara.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 50, clientY: 20 }));
  plainPara.dispatchEvent(new FakeEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 20 }));
  assert.equal(env.getCaretCalls(), 0, 'caretRangeFromPoint must NOT be invoked on non-highlighted elements');

  para.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 80, clientY: 20 }));
  assert.equal(para.getAttribute('data-ag-omni-hover-token'), '1');
  assert.equal(document.documentElement.hasAttribute('data-ag-omni-hover-token'), false);

  para.dispatchEvent(new FakeEvent('click', { bubbles: true, cancelable: true, button: 0, clientX: 80, clientY: 20 }));
  await flushMicrotasks();
  assert.equal(host.contextCalls.at(-1)?.url, 'https://docs.example.com/api(v2)');

  // Right-click highlighted paragraph mounts menu & copy fallback textarea in #ag-prism-overlay-portal
  setCaretHit(origTextNode, 10);
  const ctxEv = new FakeEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 20 });
  para.dispatchEvent(ctxEv);
  assert.equal(ctxEv.defaultPrevented, true);
  const portal = document.getElementById('ag-prism-overlay-portal');
  const menu = document.querySelector('[data-testid="ag-omni-context-menu"]');
  assert.ok(portal && portal.getAttribute('data-ag-owned') === '1');
  assert.ok(portal.style.cssText.includes('contain:layout style'));
  assert.ok(menu && menu.parentElement === portal);
  assert.equal(menu.style.pointerEvents, 'auto');
  assert.equal(menu.style.contain, 'layout style');
  assert.equal(bodyDirectAppends.length, 1, 'only the portal itself is appended directly to <body>');

  const copyBtn = menu.querySelector('[data-omni-action="copy-link"]');
  assert.ok(copyBtn);
  copyBtn.click();
  await flushMicrotasks();
  assert.equal(env.getCopyTaParentId(), 'ag-prism-overlay-portal');

  // File path right-click & React 19 commitDeletion safety
  setCaretHit(origTextNode, 52);
  para.dispatchEvent(new FakeEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 20 }));
  assert.ok(document.querySelector('[data-testid="ag-omni-context-menu"]'));
  assert.doesNotThrow(() => para.removeChild(origTextNode));

  client.destroy();
  assert.equal(window.CSS.highlights.size, 0);
  assert.equal(document.getElementById('ag-prism-overlay-portal'), null);

  // Part B: Span fallback when CSS.highlights is unavailable
  const fb = createFakeDomEnvironment({ enableCssHighlights: false });
  const fbResp = fb.document.createElement('div');
  fbResp.setAttribute('data-testid', 'planner-response-text');
  const fbPara = fb.document.createElement('p');
  fbPara.textContent = '(See https://docs.example.com/api(v2))。 Also check localhost:5173/health and src/core/engine.ts#L15-L30!';
  const pre = fb.document.createElement('pre');
  const code = fb.document.createElement('code');
  code.textContent = 'const url = "https://do-not-touch.example.com"; // src/secret/raw.ts';
  pre.appendChild(code);
  const thoughtOverlay = fb.document.createElement('div');
  thoughtOverlay.className = 'ag-prism-thought-overlay';
  thoughtOverlay.textContent = 'Translated thought mentioning https://skip-thought.example.com and lib/a.js';
  fbResp.appendChild(fbPara);
  fbResp.appendChild(pre);
  fbResp.appendChild(thoughtOverlay);
  fb.document.body.appendChild(fbResp);

  const fbClient = omniMod.createOmniClient({ window: fb.window, document: fb.document });
  fbClient.sync({ omniModule: 'on' });
  assert.equal(fbClient.getState().highlightMode, 'span-fallback');
  const autolinks = fbPara.querySelectorAll('.ag-omni-autolink');
  assert.equal(autolinks.length, 3);
  assert.equal(autolinks[0].getAttribute('data-omni-url'), 'https://docs.example.com/api(v2)');
  assert.equal(autolinks[1].getAttribute('data-omni-url'), 'http://localhost:5173/health');
  assert.equal(autolinks[2].getAttribute('data-omni-path'), 'src/core/engine.ts');
  assert.equal(pre.querySelectorAll('.ag-omni-autolink').length, 0);
  assert.equal(thoughtOverlay.querySelectorAll('.ag-omni-autolink').length, 0);

  fbClient.sync({ omniModule: 'off' });
  assert.equal(fb.document.querySelectorAll('.ag-omni-autolink').length, 0);
  assert.equal(fbPara.textContent, '(See https://docs.example.com/api(v2))。 Also check localhost:5173/health and src/core/engine.ts#L15-L30!');
  fbClient.destroy();
});

test('omni-client: Mermaid zoom #raw=<svg>, >20MB video auto-takeover, .html/.htm/.svg auto-preview & 4-locale sandbox badge', async () => {
  // Part A: Mermaid zoom + real host Aux selectors + re-entrant sync
  {
    const { window, document } = createFakeDomEnvironment();
    const host = mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
    const mermaidWrap = document.createElement('div');
    mermaidWrap.className = 'mermaid';
    const svg = document.createElement('svg');
    svg.setAttribute('id', 'mermaid-diagram-1');
    svg.setAttribute('viewBox', '0 0 200 100');
    mermaidWrap.appendChild(svg);
    document.body.appendChild(mermaidWrap);

    const binShell = document.createElement('div');
    binShell.className = 'relative h-full w-full';
    const binLeaf = document.createElement('div');
    binLeaf.setAttribute('data-testid', 'binary-file-no-preview');
    binLeaf.__reactFiber$mock = { return: { memoizedProps: { fileUri: 'file:///projects/demo/fonts/JetBrainsMono.woff2' } } };
    binShell.appendChild(binLeaf);
    document.body.appendChild(binShell);

    const csvBox = document.createElement('div');
    csvBox.setAttribute('data-testid', 'csv-file-viewer');
    csvBox.__reactFiber$mock = { return: { key: 'file:///projects/demo/data/bench.tsv', memoizedProps: {} } };
    document.body.appendChild(csvBox);

    const normalVideoShell = document.createElement('div');
    normalVideoShell.className = 'relative h-full w-full';
    normalVideoShell.__reactFiber$mock = { return: { memoizedProps: { fileUri: 'file:///projects/demo/media/clip-80mb.mp4' } } };
    normalVideoShell.appendChild(document.createElement('video'));
    document.body.appendChild(normalVideoShell);

    const client = omniMod.createOmniClient({ window, document });
    client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46000', token: 'tok_mmd' });
    mermaidWrap.querySelector('[data-testid="ag-omni-mermaid-zoom"]').click();
    await flushMicrotasks();

    const paneTabs = host.state.sidePanelV2.conversationPanes[host.cascadeId].tabs;
    assert.equal(paneTabs.length, 1);
    assert.equal(paneTabs[0].id, 'prism-omni__mermaid');
    const mmdInputs = JSON.parse(paneTabs[0].content.customView.serializedInputs);
    assert.match(mmdInputs.initialUrl, /^http:\/\/127\.0\.0\.1:46000\/viewer\?token=tok_mmd.*kind=mermaid/);
    assert.match(decodeURIComponent(mmdInputs.initialUrl), /#raw=<svg id="mermaid-diagram-1"/);

    const auxLayers = document.querySelectorAll('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]');
    assert.equal(auxLayers.length, 1);
    assert.equal(binShell.children.length, 1);
    assert.equal(csvBox.querySelectorAll('[data-testid="ag-omni-aux-switcher"]').length, 0);
    assert.equal(normalVideoShell.querySelectorAll('[data-testid="ag-omni-aux-switcher"]').length, 0);

    client.destroy();
    client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46000', token: 'tok_mmd' });
    assert.equal(client.getState().enabled, true);
    client.destroy();
  }

  // Part B: >20MB / >200MB Video Host Error Auto-Takeover & Same-Slot File Switch
  {
    const { window, document } = createFakeDomEnvironment();
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
    const auxSplit = document.createElement('div');
    auxSplit.setAttribute('data-testid', 'aux-pane-split');
    const rightPane = document.createElement('div');
    auxSplit.appendChild(document.createElement('div'));
    auxSplit.appendChild(rightPane);
    document.body.appendChild(auxSplit);

    const fileShell = document.createElement('div');
    fileShell.className = 'relative h-full w-full';
    const fiberState = { memoizedProps: { fileUri: 'file:///d%3A/projects/demo/media/launch-1080p60.mp4', tabId: 'file__mp4_1' } };
    fileShell.__reactFiber$host = { return: fiberState };
    const scrollBox = document.createElement('div');
    scrollBox.className = 'flex flex-col h-full w-full pl-2 overflow-y-auto';
    const errBox = document.createElement('div');
    const errTitle = document.createElement('p');
    errTitle.textContent = 'Failed to read file content';
    const errDetail = document.createElement('p');
    errDetail.textContent = 'File exceeds the 20MB display limit (36MB).';
    errBox.appendChild(errTitle);
    errBox.appendChild(errDetail);
    scrollBox.appendChild(errBox);
    fileShell.appendChild(scrollBox);
    rightPane.appendChild(fileShell);

    const client = omniMod.createOmniClient({ window, document });
    client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46500', token: 'tok_vid' });
    await flushMicrotasks();

    const layer1 = document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]');
    const iframe1 = layer1?.querySelector('[data-testid="ag-omni-aux-iframe"]');
    assert.ok(layer1 && iframe1 && !iframe1.hidden && iframe1.style.opacity === '1');
    assert.equal(fileShell.children.length, 1);
    assert.match(iframe1.src, /^http:\/\/127\.0\.0\.1:46500\/viewer\?token=tok_vid.*launch-1080p60\.mp4/);
    assert.match(iframe1.src, /kind=video/);

    fiberState.memoizedProps = { fileUri: 'file:///d%3A/projects/demo/media/keynote-4k.mp4', tabId: 'file__mp4_2' };
    errDetail.replaceChild(document.createTextNode('File exceeds the 200MB display limit (273MB).'), errDetail.firstChild);
    await new Promise((r) => setTimeout(r, 95));
    assert.match(document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-iframe"]').src, /keynote-4k\.mp4/);

    fiberState.memoizedProps = { fileUri: 'file:///d%3A/projects/demo/media/short-demo-40mb.mp4', tabId: 'file__mp4_3' };
    errBox.remove();
    const nativeVideo = document.createElement('video');
    nativeVideo.setAttribute('src', 'blob:https://127.0.0.1:10725/native-vid');
    scrollBox.appendChild(nativeVideo);
    await new Promise((r) => setTimeout(r, 85));
    assert.equal(document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]'), null);
    client.destroy();
  }

  // Part C: Normal .html/.htm/.svg auto-preview, excluded containers, Source toggle & 4-locale badge
  {
    const { window, document } = createFakeDomEnvironment({
      onRpc: (req) => (req.action === 'resolvePath' ? { ok: true, exists: true, size: 2048 } : { ok: true }),
    });
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
    document.documentElement.setAttribute('data-ag-cs-lang', 'zh-CN');

    const auxSplit = document.createElement('div');
    auxSplit.setAttribute('data-testid', 'aux-pane-split');
    const mainPane = document.createElement('div');
    const convView = document.createElement('div');
    convView.setAttribute('data-testid', 'conversation-view');
    const convShell = document.createElement('div');
    convShell.className = 'relative h-full w-full';
    convShell.__reactFiber$host = { return: { memoizedProps: { fileUri: 'file:///projects/demo/ignored-in-conv.html' } } };
    convView.appendChild(convShell);
    mainPane.appendChild(convView);

    const rightPane = document.createElement('div');
    auxSplit.appendChild(mainPane);
    auxSplit.appendChild(rightPane);
    document.body.appendChild(auxSplit);

    for (const [wrapTag, wrapCls, uri, childSetup] of [
      ['aside', '', 'file:///projects/demo/sidebar.html', null],
      ['div', 'agy-home', 'file:///projects/demo/home.svg', null],
      ['div', '', 'file:///projects/demo/fake.html', (s) => { const c = document.createElement('div'); c.setAttribute('data-testid', 'csv-file-viewer'); s.appendChild(c); }],
      ['div', '', 'file:///projects/demo/fake.svg', (s) => { s.appendChild(document.createElement('video')); }],
    ]) {
      const wrap = document.createElement(wrapTag);
      if (wrapCls) wrap.className = wrapCls;
      const sh = document.createElement('div');
      sh.className = 'relative h-full w-full';
      sh.__reactFiber$host = { return: { memoizedProps: { fileUri: uri } } };
      if (childSetup) childSetup(sh);
      wrap.appendChild(sh);
      rightPane.appendChild(wrap);
    }

    const fileShell = document.createElement('div');
    fileShell.className = 'relative h-full w-full';
    const fiberState = { memoizedProps: { fileUri: 'file:///projects/demo/landing/index.html', tabId: 'file__html_1' } };
    fileShell.__reactFiber$host = { return: fiberState };
    const editorBox = document.createElement('div');
    editorBox.className = 'monaco-editor-host';
    editorBox.textContent = '<!doctype html><h1>Preview Me</h1>';
    fileShell.appendChild(editorBox);
    rightPane.appendChild(fileShell);

    const client = omniMod.createOmniClient({ window, document });
    client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46600', token: 'tok_b3' });
    await flushMicrotasks();

    const allLayers = document.querySelectorAll('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]');
    assert.equal(allLayers.length, 1);
    const layer = allLayers[0];
    const switcher = layer.querySelector('[data-testid="ag-omni-aux-switcher"]');
    const iframe = layer.querySelector('[data-testid="ag-omni-aux-iframe"]');
    const badge = layer.querySelector('[data-testid="ag-omni-sandbox-badge"]');
    assert.ok(switcher && iframe && !iframe.hidden && badge);
    assert.equal(layer.style.pointerEvents, 'none');
    assert.equal(fileShell.children.length, 1);
    assert.equal(editorBox.style.display, undefined);
    assert.match(iframe.src, /landing%2Findex\.html/);
    assert.match(iframe.src, /kind=html/);
    assert.equal(switcher.children[0].textContent, '预览');
    assert.equal(switcher.children[1].textContent, '源码');

    for (const [attr, expected] of [
      ['translate', 'no'], ['data-no-translate', 'true'], ['data-ag-localization-skip', 'true'],
      ['data-agy-no-translate', 'true'], ['data-antigravity-zh-skip', '1'], ['data-ag-no-i18n', ''],
    ]) {
      assert.equal(badge.getAttribute(attr), expected);
      assert.equal(switcher.getAttribute(attr), expected);
    }

    const cjkRe = /[\u3400-\u9FFF\uF900-\uFAFF]/;
    for (const [lang, expectedBadge] of [['zh-CN', '沙盒隔离'], ['zh-TW', '沙盒隔离'], ['en', 'Sandbox Isolated'], ['ja', 'サンドボックス隔離'], ['de', 'Sandbox-isoliert']]) {
      document.documentElement.setAttribute('data-ag-cs-lang', lang);
      client.sync({ omniModule: 'on' });
      assert.equal(badge.textContent, expectedBadge);
      if (['en', 'de'].includes(lang)) assert.equal(cjkRe.test(badge.textContent), false);
    }

    switcher.children[1].click();
    await flushMicrotasks();
    assert.equal(iframe.hidden, true);
    switcher.children[0].click();
    await flushMicrotasks();
    assert.equal(iframe.hidden, false);

    fiberState.memoizedProps = { fileUri: 'file:///projects/demo/legacy/page.htm', tabId: 'file__htm_1' };
    editorBox.appendChild(document.createTextNode(' '));
    await new Promise((r) => setTimeout(r, 90));
    assert.match(layer.querySelector('[data-testid="ag-omni-aux-iframe"]').src, /page\.htm/);

    fiberState.memoizedProps = { fileUri: 'file:///projects/demo/icons/logo.svg', tabId: 'file__svg_1' };
    editorBox.appendChild(document.createTextNode(' '));
    await new Promise((r) => setTimeout(r, 90));
    assert.match(layer.querySelector('[data-testid="ag-omni-aux-iframe"]').src, /kind=svg/);

    fiberState.memoizedProps = { fileUri: 'file:///projects/demo/src/app.ts', tabId: 'file__ts_1' };
    editorBox.appendChild(document.createTextNode(' '));
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]'), null);
    client.destroy();
  }
});

test('omni-client: 0-rAF pointer fast path, dialog/mascot filtering, streaming debounce, 6ms time-sliced queue, >=3px/Range-rect cache & 256-node prune throttle', async () => {
  // Part A: 0-rAF fast path + dialog/mascot filtering + streaming 480ms debounce
  {
    const env = createFakeDomEnvironment({ enableCssHighlights: true });
    const { window, document, FakeEvent, setCaretHit } = env;
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });

    let rafCalls = 0;
    window.requestAnimationFrame = (cb) => { rafCalls += 1; queueMicrotask(() => cb(Date.now())); return rafCalls; };
    window.cancelAnimationFrame = () => {};

    const resp = document.createElement('div');
    resp.setAttribute('data-testid', 'agent-response');
    const hlPara = document.createElement('p');
    const hlText = document.createTextNode('Visit https://fastpath.example.com/docs now');
    hlPara.appendChild(hlText);
    const plainPara = document.createElement('p');
    plainPara.textContent = 'Plain paragraph without any bare links or file paths';
    resp.appendChild(hlPara);
    resp.appendChild(plainPara);
    document.body.appendChild(resp);

    const client = omniMod.createOmniClient({ window, document });
    client.sync({ omniModule: 'on', linkTarget: 'builtin' }, { baseUrl: 'http://127.0.0.1:47000', token: 'tok_perf' });
    const urlHl = window.CSS.highlights.get('ag-omni-url');
    assert.equal(urlHl.size, 1);

    rafCalls = 0;
    for (let i = 0; i < 12; i++) {
      plainPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 40 + i, clientY: 30 }));
      document.body.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 50 + i, clientY: 60 }));
    }
    assert.equal(rafCalls, 0);

    setCaretHit(hlText, 10);
    hlPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 80, clientY: 20 }));
    assert.equal(rafCalls, 1);
    await new Promise((r) => queueMicrotask(r));
    assert.equal(hlPara.getAttribute('data-ag-omni-hover-token'), '1');

    plainPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 40, clientY: 30 }));
    assert.equal(rafCalls, 1);
    assert.equal(hlPara.getAttribute('data-ag-omni-hover-token'), null);

    // Unmarked dialog, settings, sidebar & mascot ignored; [role="dialog"][data-omni-scan="true"] scanned
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.textContent = 'https://ignored-dialog.example.com';
    const settingsSec = document.createElement('section');
    settingsSec.id = 'ag-cs-settings-sec';
    settingsSec.textContent = 'https://ignored-settings.example.com';
    const sidebarRow = document.createElement('button');
    sidebarRow.setAttribute('data-testid', 'conversation-row-sidebar');
    sidebarRow.textContent = 'https://ignored-sidebar.example.com';
    const mascot = document.createElement('div');
    mascot.className = 'ag-v2-mascot-actor ag-v2-chroma-fx ag-cs-smooth-caret';
    mascot.textContent = 'https://ignored-mascot.example.com';
    document.body.appendChild(dialog);
    document.body.appendChild(settingsSec);
    document.body.appendChild(sidebarRow);
    document.body.appendChild(mascot);
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(urlHl.size, 1);

    const optInDialog = document.createElement('div');
    optInDialog.setAttribute('role', 'dialog');
    optInDialog.setAttribute('data-omni-scan', 'true');
    optInDialog.appendChild(document.createTextNode('Opt-in https://dialog-optin.example.com/ok'));
    document.body.appendChild(optInDialog);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(urlHl.size, 2);

    document.documentElement.setAttribute('data-ag-cs-stream-active', '1');
    plainPara.appendChild(document.createTextNode('Streamed https://streamed-fast.example.com/v1'));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(urlHl.size, 2);
    await new Promise((r) => setTimeout(r, 340));
    assert.equal(urlHl.size, 3);
    client.destroy();
  }

  // Part B: domBus 0 characterData + >=3px debounce + Range rect cache + 6ms time-sliced queue
  {
    const env = createFakeDomEnvironment({ enableCssHighlights: true });
    const { window, document, FakeEvent, setCaretHit } = env;
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });

    const domBusSubs = [];
    let domBusCallback = null;
    window.__agDomBus = {
      subscribe(id, cb, opts) {
        domBusSubs.push({ id, opts });
        if (id === 'omni-dom') domBusCallback = cb;
        return () => {};
      },
    };

    const origCreateRange = document.createRange.bind(document);
    document.createRange = () => {
      const r = origCreateRange();
      r.getClientRects = () => [{ left: 70, right: 190, top: 12, bottom: 28, width: 120, height: 16 }];
      return r;
    };
    let caretCalls = 0;
    const origCaret = document.caretRangeFromPoint.bind(document);
    document.caretRangeFromPoint = (x, y) => { caretCalls++; return origCaret(x, y); };

    let rafSeq = 1;
    const rafs = [];
    window.requestAnimationFrame = (cb) => { rafs.push(cb); return rafSeq++; };
    window.cancelAnimationFrame = () => {};

    const resp = document.createElement('div');
    resp.setAttribute('data-testid', 'agent-response');
    const hlPara = document.createElement('p');
    const hlText = document.createTextNode('Visit https://cache-hit.example.com/guide now');
    hlPara.appendChild(hlText);
    resp.appendChild(hlPara);
    document.body.appendChild(resp);

    const client = omniMod.createOmniClient({ window, document });
    try {
      client.sync({ omniModule: 'on', linkTarget: 'builtin' }, { baseUrl: 'http://127.0.0.1:47000', token: 'tok_slice' });
      const omniSub = domBusSubs.find((s) => s.id === 'omni-dom');
      assert.ok(omniSub);
      assert.notEqual(omniSub.opts?.observeOptions?.characterData, true);
      assert.notEqual(omniSub.opts?.characterData, true);

      setCaretHit(hlText, 10);
      caretCalls = 0;
      hlPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 80, clientY: 20 }));
      while (rafs.length) rafs.shift()(16);
      assert.equal(caretCalls, 1);

      hlPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 81, clientY: 20 }));
      hlPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 82, clientY: 21 }));
      assert.equal(rafs.length, 0);
      assert.equal(caretCalls, 1);

      hlPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 110, clientY: 20 }));
      while (rafs.length) rafs.shift()(32);
      hlPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 150, clientY: 22 }));
      while (rafs.length) rafs.shift()(48);
      assert.equal(caretCalls, 1);

      hlPara.dispatchEvent(new FakeEvent('mousemove', { bubbles: true, clientX: 240, clientY: 20 }));
      while (rafs.length) rafs.shift()(64);
      assert.equal(caretCalls, 2);

      const origPerfNow = performance.now;
      let fakePerfNow = 1000;
      performance.now = () => { fakePerfNow += 4; return fakePerfNow; };
      const origSetT = globalThis.setTimeout;
      let sliceYields = 0;
      globalThis.setTimeout = (fn, ms, ...args) => { if (ms === 0) sliceYields++; return origSetT(fn, ms, ...args); };
      try {
        const addedNodes = [];
        for (let i = 0; i < 8; i++) {
          const p = document.createElement('p');
          p.appendChild(document.createTextNode(`Batch link https://slice-${i}.example.com/item`));
          resp.appendChild(p);
          addedNodes.push(p);
        }
        domBusCallback([{ type: 'childList', target: resp, addedNodes, removedNodes: [] }]);
        const deadline = Date.now() + 1500;
        while (Date.now() < deadline && ((window.CSS.highlights.get('ag-omni-url')?.size || 0) < 9 || sliceYields < 2)) {
          await new Promise((r) => origSetT(r, 20));
        }
        assert.ok(sliceYields >= 2);
        assert.equal(window.CSS.highlights.get('ag-omni-url').size, 9);
      } finally {
        performance.now = origPerfNow;
        globalThis.setTimeout = origSetT;
      }
    } finally {
      client.destroy();
    }
  }

  // Part C: Prune throttle at >=256 tracked nodes
  {
    const { window, document } = createFakeDomEnvironment({ enableCssHighlights: true });
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
    const resp = document.createElement('div');
    resp.setAttribute('data-testid', 'agent-response');
    for (let i = 0; i < 264; i++) {
      const p = document.createElement('p');
      p.appendChild(document.createTextNode(`Link https://item-${i}.example.com/doc`));
      resp.appendChild(p);
    }
    document.body.appendChild(resp);
    const client = omniMod.createOmniClient({ window, document });
    try {
      client.sync({ omniModule: 'on', linkTarget: 'builtin' }, { baseUrl: 'http://127.0.0.1:45123', token: 'tok' });
      assert.equal(window.CSS.highlights.get('ag-omni-url').size, 264);
      resp.removeChild(resp.children[0]);
      client._scanRoot(resp);
      assert.equal(window.CSS.highlights.get('ag-omni-url').size, 264);
    } finally {
      client.destroy();
    }
  }
});

test('omni-client: CSS token alignment, zero legacy dock, vm.Script/Channel 2 boot, zero React mutation, async race guards, shallow host error & >128KB circuit breaker', async () => {
  // Part A: Static token alignment & Channel 2 buildOmniClientExpression VM boot
  const clientCode = fs.readFileSync(CLIENT_PATH, 'utf8');
  assert.equal(clientCode.includes('persist:ag-prism-omni'), false);
  assert.equal(clientCode.includes('ensureDockMounted'), false);
  const lines = clientCode.split('\n');
  assert.ok(lines.filter((l) => !l.trim()).length / lines.length < 0.12);
  assert.equal(/\n\n\n/.test(clientCode), false);
  assert.match(clientCode, /--ag-cs-accent/);
  assert.match(clientCode, /--ag-cs-r-lg|--ag-cs-r-sm/);
  assert.match(clientCode, /--ag-cs-popover-bg/);
  assert.match(clientCode, /--ag-cs-mono-stack/);
  assert.equal(/--ag-accent\b|--ag-radius-md\b|--ag-code-font-family\b/.test(clientCode), false);
  assert.doesNotThrow(() => new vm.Script(clientCode, { filename: 'omni-client.js' }));

  const cdp = require(path.join(ROOT_DIR, 'cdp.js'));
  if (typeof cdp.buildOmniClientExpression === 'function') {
    const omniExpr = cdp.buildOmniClientExpression({ baseUrl: 'http://127.0.0.1:48123', token: 'tok_2nd' });
    assert.doesNotThrow(() => new vm.Script(omniExpr, { filename: 'omni-2nd-channel.js' }));
    const env = createFakeDomEnvironment({ enableCssHighlights: true });
    env.document.title = 'Antigravity';
    const ctx = vm.createContext({ window: env.window, document: env.document, globalThis: env.window, setTimeout, clearTimeout, queueMicrotask, Promise });
    assert.equal(vm.runInContext(omniExpr, ctx).ok, true);
    assert.equal(env.window.__agPrismOmni?.getState().highlightMode, 'css-highlights');
    env.window.__agPrismOmni.destroy();
  }

  // Part B: Zero React DOM mutation + ResizeObserver/resize/disconnect rect sync
  {
    const { window, document, FakeEvent } = createFakeDomEnvironment({
      onRpc: (req) => (req.action === 'resolvePath' ? { ok: true, exists: true, size: 1024 } : { ok: true }),
    });
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
    const resizeObservers = [];
    window.ResizeObserver = class FakeResizeObserver {
      constructor(cb) { this.cb = cb; this.targets = new Set(); resizeObservers.push(this); }
      observe(el) { this.targets.add(el); }
      unobserve(el) { this.targets.delete(el); }
      disconnect() { this.targets.clear(); }
    };

    const auxSplit = document.createElement('div');
    auxSplit.setAttribute('data-testid', 'aux-pane-split');
    const fileShell = document.createElement('div');
    fileShell.className = 'relative h-full w-full';
    fileShell._rect = { left: 640, top: 48, width: 500, height: 700, x: 640, y: 48 };
    fileShell.__reactFiber$host = { return: { memoizedProps: { fileUri: 'file:///projects/demo/small.html' } } };
    const editorBox = document.createElement('div');
    editorBox.textContent = '<h1>Small HTML</h1>';
    fileShell.appendChild(editorBox);
    auxSplit.appendChild(fileShell);
    document.body.appendChild(auxSplit);

    let reactMutations = 0;
    for (const m of ['insertBefore', 'appendChild', 'removeChild', 'setAttribute']) {
      const orig = fileShell[m].bind(fileShell);
      fileShell[m] = (...a) => { reactMutations++; return orig(...a); };
    }

    const client = omniMod.createOmniClient({ window, document });
    try {
      client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46700', token: 'tok_220a' });
      await flushMicrotasks();
      assert.equal(reactMutations, 0);
      assert.deepEqual(Object.keys(fileShell.style), []);
      const layer = document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]');
      assert.equal(layer.style.left, '640px');
      assert.equal(layer.style.width, '500px');
      fileShell._rect = { left: 720, top: 64, width: 420, height: 610 };
      resizeObservers[0].cb();
      assert.equal(layer.style.left, '720px');
      fileShell._rect = { left: 720, top: 64, width: 0, height: 610 };
      window.dispatchEvent(new FakeEvent('resize'));
      assert.equal(layer.style.display, 'none');
      fileShell._rect = { left: 700, top: 50, width: 480, height: 600 };
      window.dispatchEvent(new FakeEvent('resize'));
      assert.equal(layer.style.display, 'flex');
      fileShell.remove();
      resizeObservers[0].cb();
      assert.equal(layer.style.display, 'none');
    } finally {
      client.destroy();
    }
  }

  // Part C: Async ensureServerMeta disconnect race & userToggled manual override
  {
    const pendingReplies = [];
    const { window, document } = createFakeDomEnvironment({
      onRpc(req) {
        if (req.action === 'getServerInfo') { pendingReplies.push(req); return undefined; }
        return { ok: true, exists: true, size: 1024 };
      },
    });
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
    const auxSplit = document.createElement('div');
    auxSplit.setAttribute('data-testid', 'aux-pane-split');
    const binShell = document.createElement('div');
    binShell.className = 'relative h-full w-full';
    const binLeaf = document.createElement('div');
    binLeaf.setAttribute('data-testid', 'binary-file-no-preview');
    binLeaf.setAttribute('data-file-uri', 'file:///projects/demo/media/big.mp4');
    binShell.appendChild(binLeaf);
    auxSplit.appendChild(binShell);
    document.body.appendChild(auxSplit);

    const client = omniMod.createOmniClient({ window, document });
    client.sync({ omniModule: 'on' });
    binShell.remove();
    const firstId = pendingReplies.shift().id;
    window.__agPrismOmniResolve(firstId, { ok: true, baseUrl: 'http://127.0.0.1:46701', token: 'tok_race1' });
    await flushMicrotasks();
    assert.equal(document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-iframe"]'), null);
    client.destroy();

    const binShell2 = document.createElement('div');
    binShell2.className = 'relative h-full w-full';
    const binLeaf2 = document.createElement('div');
    binLeaf2.setAttribute('data-testid', 'binary-file-no-preview');
    binLeaf2.setAttribute('data-file-uri', 'file:///projects/demo/media/big2.mp4');
    binShell2.appendChild(binLeaf2);
    auxSplit.appendChild(binShell2);
    const client2 = omniMod.createOmniClient({ window, document });
    try {
      client2.sync({ omniModule: 'on' });
      const switcher = document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-switcher"]');
      switcher.children[1].click();
      assert.ok(pendingReplies[0].id > firstId);
      window.__agPrismOmniResolve(firstId, { ok: true, baseUrl: 'http://127.0.0.1:46701', token: 'old' });
      window.__agPrismOmniResolve(pendingReplies.shift().id, { ok: true, baseUrl: 'http://127.0.0.1:46702', token: 'tok_race2' });
      await flushMicrotasks();
      assert.equal(document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-iframe"]'), null);
      assert.equal(switcher.children[1].getAttribute('data-active'), '1');
    } finally {
      client2.destroy();
    }
  }

  // Part D: matchesShallowHostError short-circuits large/monaco/>4096 subtrees without .textContent
  {
    const { window, document } = createFakeDomEnvironment();
    mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
    const poison = (el) => {
      Object.defineProperty(el, 'textContent', { configurable: true, get() { throw new Error('FORBIDDEN_TEXTCONTENT'); } });
    };
    const bigShell = document.createElement('div');
    bigShell.className = 'relative h-full w-full';
    for (let i = 0; i < 15; i++) { const p = document.createElement('p'); p.appendChild(document.createTextNode('Failed to read file content')); bigShell.appendChild(p); }
    poison(bigShell);
    assert.equal(omniMod.matchesShallowHostError(bigShell), false);

    const commentWrap = document.createElement('div');
    commentWrap.className = 'relative h-full w-full';
    const commentBox = document.createElement('div');
    commentBox.setAttribute('data-testid', 'commentable-content');
    commentBox.appendChild(document.createTextNode('Failed to read file content'));
    commentWrap.appendChild(commentBox);
    poison(commentWrap);
    poison(commentBox);
    assert.equal(omniMod.matchesShallowHostError(commentWrap), false);

    const longTextShell = document.createElement('div');
    longTextShell.className = 'relative h-full w-full';
    longTextShell.appendChild(document.createTextNode('x'.repeat(5000) + ' Failed to read file content'));
    poison(longTextShell);
    assert.equal(omniMod.matchesShallowHostError(longTextShell), false);

    const shallowErr = document.createElement('div');
    shallowErr.className = 'relative h-full w-full';
    const card = document.createElement('div');
    const t = document.createElement('p');
    t.appendChild(document.createTextNode('Failed to read file content'));
    card.appendChild(t);
    shallowErr.appendChild(card);
    poison(shallowErr);
    poison(card);
    assert.equal(omniMod.matchesShallowHostError(shallowErr), true);

    const auxSplit = document.createElement('div');
    auxSplit.setAttribute('data-testid', 'aux-pane-split');
    auxSplit.appendChild(bigShell);
    auxSplit.appendChild(commentWrap);
    auxSplit.appendChild(longTextShell);
    document.body.appendChild(auxSplit);
    const client = omniMod.createOmniClient({ window, document });
    try {
      assert.doesNotThrow(() => client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46703', token: 'tok_shallow' }));
      assert.equal(document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]'), null);
    } finally {
      client.destroy();
    }
  }

  // Part E: >128KB HTML/SVG circuit breaker (RPC, sync hint, /meta fallback, manual override & slot reset)
  {
    assert.equal(omniMod.AUTO_PREVIEW_MAX_BYTES, 131072);
    let rpcSize = 200 * 1024;
    const env1 = createFakeDomEnvironment({
      onRpc: (req) => (req.action === 'resolvePath' ? { ok: true, exists: true, size: rpcSize } : { ok: true }),
    });
    mountMockHostRoot(env1.document, { withBrowserCtx: true, withV2: true });
    env1.document.documentElement.setAttribute('data-ag-cs-lang', 'zh-CN');
    const auxSplit1 = env1.document.createElement('div');
    auxSplit1.setAttribute('data-testid', 'aux-pane-split');
    const fileShell1 = env1.document.createElement('div');
    fileShell1.className = 'relative h-full w-full';
    const fiber1 = { memoizedProps: { fileUri: 'file:///projects/demo/huge-report.html' } };
    fileShell1.__reactFiber$host = { return: fiber1 };
    const editor1 = env1.document.createElement('div');
    editor1.appendChild(env1.document.createTextNode('<html><body>huge</body></html>'));
    fileShell1.appendChild(editor1);
    auxSplit1.appendChild(fileShell1);
    env1.document.body.appendChild(auxSplit1);

    const client1 = omniMod.createOmniClient({ window: env1.window, document: env1.document });
    try {
      client1.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46704', token: 'tok_big1' });
      await flushMicrotasks();
      const layer1 = env1.document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-layer"]');
      assert.equal(layer1.querySelector('[data-testid="ag-omni-aux-iframe"]'), null);
      const notice = layer1.querySelector('[data-testid="ag-omni-large-file-notice"]');
      assert.ok(notice && notice.textContent.includes('128KB'));

      const cjkRe = /[\u3400-\u9FFF\uF900-\uFAFF]/;
      for (const lang of ['zh-CN', 'en', 'ja', 'de']) {
        env1.document.documentElement.setAttribute('data-ag-cs-lang', lang);
        client1.sync({ omniModule: 'on' });
        assert.ok(notice.textContent.includes('128KB'));
        if (['en', 'de'].includes(lang)) assert.equal(cjkRe.test(notice.textContent), false);
      }

      layer1.querySelector('[data-testid="ag-omni-aux-switcher"]').children[0].click();
      await flushMicrotasks();
      const manualIframe = layer1.querySelector('[data-testid="ag-omni-aux-iframe"]');
      assert.ok(manualIframe && !manualIframe.hidden);

      fiber1.memoizedProps = { fileUri: 'file:///projects/demo/huge-report-2.html' };
      editor1.appendChild(env1.document.createTextNode(' '));
      await new Promise((r) => setTimeout(r, 95));
      assert.equal(manualIframe.hidden, true);

      rpcSize = 4096;
      fiber1.memoizedProps = { fileUri: 'file:///projects/demo/icon-small.svg' };
      editor1.appendChild(env1.document.createTextNode(' '));
      await new Promise((r) => setTimeout(r, 95));
      assert.equal(manualIframe.hidden, false);
      assert.equal(layer1.querySelector('[data-testid="ag-omni-large-file-notice"]'), null);
    } finally {
      client1.destroy();
    }

    // Sync size hint short-circuits with 0 RPC calls
    const env2 = createFakeDomEnvironment();
    mountMockHostRoot(env2.document, { withBrowserCtx: true, withV2: true });
    const auxSplit2 = env2.document.createElement('div');
    auxSplit2.setAttribute('data-testid', 'aux-pane-split');
    const fileShell2 = env2.document.createElement('div');
    fileShell2.className = 'relative h-full w-full';
    fileShell2.setAttribute('data-omni-file-size', String(180 * 1024));
    fileShell2.__reactFiber$host = { return: { memoizedProps: { fileUri: 'file:///projects/demo/sync-big.html' } } };
    auxSplit2.appendChild(fileShell2);
    env2.document.body.appendChild(auxSplit2);
    const client2 = omniMod.createOmniClient({ window: env2.window, document: env2.document });
    try {
      client2.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46705', token: 'tok_big2' });
      await flushMicrotasks();
      assert.equal(env2.rpcCalls.length, 0);
      assert.equal(env2.document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-iframe"]'), null);
    } finally {
      client2.destroy();
    }

    // No RPC bridge -> /meta?headBytes=1 fetch fallback
    const env3 = createFakeDomEnvironment();
    delete env3.window.__agPrismOmniCall;
    const fetchedUrls = [];
    env3.window.fetch = async (url) => { fetchedUrls.push(String(url)); return { ok: true, json: async () => ({ ok: true, size: 256 * 1024 }) }; };
    mountMockHostRoot(env3.document, { withBrowserCtx: true, withV2: true });
    const auxSplit3 = env3.document.createElement('div');
    auxSplit3.setAttribute('data-testid', 'aux-pane-split');
    const fileShell3 = env3.document.createElement('div');
    fileShell3.className = 'relative h-full w-full';
    fileShell3.__reactFiber$host = { return: { memoizedProps: { fileUri: 'file:///projects/demo/fetch-big.html' } } };
    auxSplit3.appendChild(fileShell3);
    env3.document.body.appendChild(auxSplit3);
    const client3 = omniMod.createOmniClient({ window: env3.window, document: env3.document });
    try {
      client3.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46706', token: 'tok_big3' });
      await flushMicrotasks();
      assert.equal(fetchedUrls.length, 1);
      assert.match(fetchedUrls[0], /\/meta\?token=tok_big3&path=.*fetch-big\.html&headBytes=1$/);
      assert.equal(env3.document.querySelector('#ag-prism-aux-portal [data-testid="ag-omni-aux-iframe"]'), null);
    } finally {
      client3.destroy();
    }
  }
});

// ── Omni Server HTTP, Range, Sandbox, RPC & Hardening Tests ─────────────────

function httpReqRaw(method, port, rawPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: rawPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ statusCode: res.statusCode, headers: res.headers, body, text: body.toString('utf8') });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function httpGetRaw(urlStr, headers = {}) {
  const u = new URL(urlStr);
  return httpReqRaw('GET', Number(u.port), u.pathname + u.search, headers);
}

test('OmniServer: loopback token auth, /meta bounded slice, /stream HTTP 206 Range + abort cleanup & sensitive-file 403', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-omni-srv-'));
  const server = new OmniServer({ rootDir: tmpDir });
  t.after(async () => {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const info = await server.start();

  assert.equal(OMNI_BINDING, '__agPrismOmniCall');
  assert.equal(info.ok, true);
  assert.match(info.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(info.token, /^[0-9a-f]{64}$/);
  assert.equal(info.version, OMNI_VERSION);

  assert.equal((await httpGetRaw(`${info.baseUrl}/health`)).statusCode, 401);
  assert.equal((await httpGetRaw(`${info.baseUrl}/health?token=${'0'.repeat(64)}`)).statusCode, 401);
  const queryOk = await httpGetRaw(`${info.baseUrl}/health?token=${info.token}`);
  assert.equal(queryOk.statusCode, 200);
  assert.equal(JSON.parse(queryOk.text).pid, process.pid);
  assert.equal((await httpGetRaw(`${info.baseUrl}/health`, { 'x-prism-token': info.token })).statusCode, 200);

  // /meta paged CSV slice
  const csvPath = path.join(tmpDir, 'metrics.csv');
  fs.writeFileSync(csvPath, ['id,model,latency_ms', ...Array.from({ length: 120 }, (_, i) => `${i + 1},carbon-high,${101 + i}`)].join('\n') + '\n', 'utf8');
  const meta1 = JSON.parse((await httpGetRaw(`${info.baseUrl}/meta?token=${info.token}&path=${encodeURIComponent(csvPath)}&headBytes=64&offset=0`)).text);
  assert.equal(meta1.ok, true);
  assert.equal(meta1.previewKind, 'table');
  assert.equal(meta1.truncated, true);
  assert.equal(meta1.nextOffset, 64);
  assert.equal(Buffer.byteLength(meta1.textSlice, 'utf8'), 64);

  // /stream 200 / 206 Range / 416 / mid-stream abort safety
  const mp4Path = path.join(tmpDir, 'demo-clip.mp4');
  const totalBytes = 4096;
  const binaryBuf = Buffer.alloc(totalBytes);
  for (let i = 0; i < totalBytes; i++) binaryBuf[i] = i % 251;
  fs.writeFileSync(mp4Path, binaryBuf);

  const mp4Meta = JSON.parse((await httpGetRaw(`${info.baseUrl}/meta?token=${info.token}&path=${encodeURIComponent(mp4Path)}`)).text);
  assert.equal(mp4Meta.isBinary, true);
  assert.equal(mp4Meta.previewKind, 'video');
  assert.equal(mp4Meta.textSlice, undefined);

  const streamUrl = `${info.baseUrl}/stream?token=${info.token}&path=${encodeURIComponent(mp4Path)}`;
  const fullRes = await httpGetRaw(streamUrl);
  assert.equal(fullRes.statusCode, 200);
  assert.ok(fullRes.body.equals(binaryBuf));

  const r1 = await httpGetRaw(streamUrl, { Range: 'bytes=0-127' });
  assert.equal(r1.statusCode, 206);
  assert.equal(r1.headers['content-range'], `bytes 0-127/${totalBytes}`);
  assert.ok(r1.body.equals(binaryBuf.subarray(0, 128)));

  const r2 = await httpGetRaw(streamUrl, { Range: 'bytes=500-999' });
  assert.equal(r2.statusCode, 206);
  assert.ok(r2.body.equals(binaryBuf.subarray(500, 1000)));

  const rSuffix = await httpGetRaw(streamUrl, { Range: 'bytes=-64' });
  assert.equal(rSuffix.statusCode, 206);
  assert.ok(rSuffix.body.equals(binaryBuf.subarray(totalBytes - 64)));

  const r416 = await httpGetRaw(streamUrl, { Range: `bytes=${totalBytes + 100}-${totalBytes + 200}` });
  assert.equal(r416.statusCode, 416);

  const largePath = path.join(tmpDir, 'large-video.webm');
  fs.writeFileSync(largePath, crypto.randomBytes(512 * 1024));
  await new Promise((resolve, reject) => {
    const req = http.get(`${info.baseUrl}/stream?token=${info.token}&path=${encodeURIComponent(largePath)}`, { headers: { Range: 'bytes=0-500000' } }, (res) => {
      res.once('data', () => { req.destroy(); setTimeout(resolve, 40); });
    });
    req.on('error', () => resolve());
    setTimeout(() => reject(new Error('stream abort test timed out')), 3000);
  });
  assert.equal((await httpGetRaw(`${info.baseUrl}/health?token=${info.token}`)).statusCode, 200);

  // Sensitive file 403 across HTTP routes and RPC
  for (const name of ['.env', '.env.local', 'tls-cert.pem', 'service.key', 'keys.txt', 'credentials.json', 'secrets.json', 'obsidian-prism-proxy.json']) {
    const fp = path.join(tmpDir, name);
    fs.writeFileSync(fp, 'TOP_SECRET=1\n', 'utf8');
    assert.equal(isSensitiveFilePath(fp), true);
    for (const route of ['meta', 'stream', 'sandbox-init', 'viewer']) {
      assert.equal((await httpGetRaw(`${info.baseUrl}/${route}?token=${info.token}&path=${encodeURIComponent(fp)}`)).statusCode, 403);
    }
    assert.equal((await server.handleRpcAction('readTextSlice', { path: fp })).ok, false);
  }
});

test('OmniServer: /sandbox-init HMAC isolation, traversal/symlink blocking, TTL expiry, strict CSP & /viewer 4-locale + 5 RPC actions', async (t) => {
  const outerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-omni-sbx-'));
  const siteDir = path.join(outerDir, 'webapp');
  fs.mkdirSync(path.join(siteDir, 'assets'), { recursive: true });
  const outsideSecret = path.join(outerDir, 'outside-secret.txt');
  fs.writeFileSync(outsideSecret, 'OUTSIDE_DATA', 'utf8');

  const htmlFile = path.join(siteDir, 'index.html');
  const htmFile = path.join(siteDir, 'legacy.htm');
  const cssFile = path.join(siteDir, 'style.css');
  const jsFile = path.join(siteDir, 'assets', 'app.js');
  const svgFile = path.join(siteDir, 'badge.svg');
  const xhtmlFile = path.join(siteDir, 'doc.xhtml');
  const tsFile = path.join(siteDir, 'assets', 'widget.ts');
  const unsafeScript = path.join(siteDir, 'danger.bat');

  fs.writeFileSync(htmlFile, '<!doctype html><link rel="stylesheet" href="./style.css"><script src="./assets/app.js"></script>', 'utf8');
  fs.writeFileSync(htmFile, '<!doctype html><h1>HTM</h1>', 'utf8');
  fs.writeFileSync(cssFile, 'body { color: #222; }', 'utf8');
  fs.writeFileSync(jsFile, 'window.__sandboxLoaded = true;', 'utf8');
  fs.writeFileSync(svgFile, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>', 'utf8');
  fs.writeFileSync(xhtmlFile, '<html xmlns="http://www.w3.org/1999/xhtml"><body>x</body></html>', 'utf8');
  fs.writeFileSync(tsFile, 'export const answer = 42;\nexport const label = "prism";\n', 'utf8');
  fs.writeFileSync(unsafeScript, '@echo off\r\n', 'utf8');
  fs.writeFileSync(path.join(siteDir, '.env'), 'HIDDEN=1', 'utf8');

  let hasOutsideSymlink = false;
  try { fs.symlinkSync(outsideSecret, path.join(siteDir, 'escape-link.txt')); hasOutsideSymlink = true; } catch {}

  const revealed = [];
  const openedExternal = [];
  const server = new OmniServer({
    rootDir: siteDir,
    execHooks: {
      revealInFolder: async (p) => { revealed.push(p); },
      openExternal: async (target) => { openedExternal.push(target); },
    },
  });
  t.after(async () => {
    await server.stop();
    fs.rmSync(outerDir, { recursive: true, force: true });
  });
  const info = await server.start();

  // /sandbox-init token isolation, traversal, symlink & CSP
  const initJson = JSON.parse((await httpGetRaw(`${info.baseUrl}/sandbox-init?token=${info.token}&path=${encodeURIComponent(htmlFile)}`)).text);
  assert.equal(initJson.ok, true);
  assert.equal(initJson.sandboxUrl.includes(info.token), false);
  const sandboxMatch = /\/sandbox\/([0-9a-f]{64})\/([0-9a-f]{16,32})\/index\.html$/.exec(initJson.sandboxUrl);
  assert.ok(sandboxMatch);
  const sandboxTok = sandboxMatch[1];
  assert.notEqual(sandboxTok, info.token);

  assert.equal((await httpGetRaw(`${info.baseUrl}/sandbox/${info.token}/${initJson.mountId}/index.html`)).statusCode, 401);
  assert.equal((await httpGetRaw(`${info.baseUrl}/meta?token=${sandboxTok}&path=${encodeURIComponent(htmlFile)}`)).statusCode, 401);
  assert.equal((await httpGetRaw(`${info.baseUrl}/stream?token=${sandboxTok}&path=${encodeURIComponent(htmlFile)}`)).statusCode, 401);

  const expectedSandboxCsp = "sandbox allow-scripts; connect-src 'none'; form-action 'none'; navigate-to 'none'";
  const entryHtmlRes = await httpGetRaw(initJson.sandboxUrl);
  assert.equal(entryHtmlRes.statusCode, 200);
  assert.equal(entryHtmlRes.headers['content-security-policy'], expectedSandboxCsp);
  const initHtm = JSON.parse((await httpGetRaw(`${info.baseUrl}/sandbox-init?token=${info.token}&path=${encodeURIComponent(htmFile)}`)).text);
  assert.equal((await httpGetRaw(initHtm.sandboxUrl)).headers['content-security-policy'], expectedSandboxCsp);

  const baseMountUrl = `${info.baseUrl}/sandbox/${sandboxTok}/${initJson.mountId}`;
  assert.equal((await httpGetRaw(`${baseMountUrl}/style.css`)).statusCode, 200);
  assert.equal((await httpGetRaw(`${baseMountUrl}/assets/app.js`)).statusCode, 200);

  const strictDocCsp = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
  for (const assetName of ['badge.svg', 'doc.xhtml']) {
    assert.equal((await httpGetRaw(`${baseMountUrl}/${assetName}`)).headers['content-security-policy'], strictDocCsp);
  }

  const rawMountPrefix = `/sandbox/${sandboxTok}/${initJson.mountId}`;
  for (const trav of ['/../outside-secret.txt', '/%2e%2e/outside-secret.txt', '/%2e%2e%5coutside-secret.txt']) {
    assert.equal((await httpReqRaw('GET', info.port, `${rawMountPrefix}${trav}`)).statusCode, 403);
  }
  assert.equal((await httpGetRaw(`${baseMountUrl}/.env`)).statusCode, 403);
  if (hasOutsideSymlink) assert.equal((await httpGetRaw(`${baseMountUrl}/escape-link.txt`)).statusCode, 403);

  // Sliding TTL expiration
  const ttlServer = new OmniServer({ rootDir: siteDir, sandboxTtlMs: 40 });
  const ttlInfo = await ttlServer.start();
  try {
    const ttlInit = JSON.parse((await httpGetRaw(`${ttlInfo.baseUrl}/sandbox-init?token=${ttlInfo.token}&path=${encodeURIComponent(htmlFile)}`)).text);
    assert.equal((await httpGetRaw(ttlInit.sandboxUrl)).statusCode, 200);
    await new Promise((r) => setTimeout(r, 65));
    assert.equal((await httpGetRaw(ttlInit.sandboxUrl)).statusCode, 404);
  } finally {
    await ttlServer.stop();
  }

  // /viewer corners + 4 locales + legacy zh-TW/yue migration
  const viewerSvg = await httpGetRaw(`${info.baseUrl}/viewer?token=${info.token}&path=${encodeURIComponent(svgFile)}&theme=dark&palette=obsidian&accent=amber&lang=zh-CN`);
  assert.equal(viewerSvg.statusCode, 200);
  assert.ok(viewerSvg.text.includes('data-ag-cs-corners="balanced"') || viewerSvg.text.includes('"corners":"balanced"'));
  const viewerSharp = await httpGetRaw(`${info.baseUrl}/viewer?token=${info.token}&kind=mermaid&corners=sharp&lang=en`);
  assert.ok(viewerSharp.text.includes('data-ag-cs-corners="sharp"') || viewerSharp.text.includes('"corners":"sharp"'));
  for (const lang of ['zh-CN', 'en', 'ja', 'de']) {
    assert.ok((await httpGetRaw(`${info.baseUrl}/viewer?token=${info.token}&kind=mermaid&lang=${encodeURIComponent(lang)}`)).text.includes(`<html lang="${lang}"`));
  }
  for (const legacyZh of ['zh-TW', 'yue']) {
    assert.ok((await httpGetRaw(`${info.baseUrl}/viewer?token=${info.token}&kind=mermaid&lang=${legacyZh}`)).text.includes('<html lang="zh-CN"'));
  }
  assert.ok((await httpGetRaw(`${info.baseUrl}/viewer?token=${info.token}&kind=mermaid&lang=xx-INVALID`)).text.includes('<html lang="en"'));

  // 5 RPC actions
  const srvInfo = await server.handleRpcAction('getServerInfo', {});
  assert.equal(srvInfo.port, info.port);
  assert.equal(srvInfo.token, info.token);

  const relResolved = await server.handleRpcAction('resolvePath', { rawPath: '@assets/widget.ts#L2-L5', workspaceHint: siteDir });
  assert.equal(relResolved.ok, true);
  assert.equal(relResolved.path, tsFile);
  assert.equal(relResolved.line, 2);
  assert.equal(relResolved.endLine, 5);
  assert.equal(detectPreviewKind('.svg', 'image/svg+xml', false), 'svg');

  assert.equal((await server.handleRpcAction('revealInFolder', { path: tsFile })).ok, true);
  assert.deepEqual(revealed, [tsFile]);
  assert.equal((await server.handleRpcAction('openExternal', { target: 'https://github.com/RMvdesi/obsidian-prism' })).ok, true);
  assert.equal((await server.handleRpcAction('openExternal', { target: svgFile })).ok, true);
  assert.equal((await server.handleRpcAction('openExternal', { target: 'javascript:alert(1)' })).ok, false);
  assert.equal((await server.handleRpcAction('openExternal', { target: unsafeScript })).ok, false);
  assert.equal(openedExternal.length, 2);

  const sliceRes = await server.handleRpcAction('readTextSlice', { path: tsFile, offset: 0, maxBytes: 24 });
  assert.equal(sliceRes.textSlice, 'export const answer = 42');
});

test('OmniServer: Host/Origin/CORS/CSP hardening, UNC/executable/symlink blocks & UTF-8 multibyte boundary slicing', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-omni-hardening-'));
  const server = new OmniServer({ rootDir: tmpDir });
  t.after(async () => {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const info = await server.start();

  // Anti-DNS-Rebinding Host, Origin & Sec-Fetch-Site checks
  assert.equal((await httpReqRaw('GET', info.port, `/health?token=${info.token}`, { Host: 'rebind.attacker.invalid' })).statusCode, 403);
  assert.equal((await httpGetRaw(`${info.baseUrl}/health?token=${info.token}`, { Origin: 'https://evil.example.com' })).statusCode, 403);
  assert.equal((await httpGetRaw(`${info.baseUrl}/health?token=${info.token}`, { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'empty' })).statusCode, 403);

  const hostHealth = await httpGetRaw(`${info.baseUrl}/health?token=${info.token}`, { Origin: 'vscode-file://vscode-app' });
  assert.equal(hostHealth.statusCode, 200);
  assert.equal(hostHealth.headers['referrer-policy'], 'no-referrer');
  assert.equal(hostHealth.headers['access-control-allow-origin'], undefined);

  const iframeViewer = await httpGetRaw(`${info.baseUrl}/viewer?token=${info.token}&kind=mermaid`, {
    'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Mode': 'navigate',
  });
  assert.equal(iframeViewer.statusCode, 200);
  assert.match(String(iframeViewer.headers['content-security-policy'] || ''), /connect-src 'self'/);
  assert.match(String(iframeViewer.headers['content-security-policy'] || ''), /base-uri 'none'/);
  assert.match(String(iframeViewer.headers['content-security-policy'] || ''), /object-src 'none'/);

  // CORS reflection (zero wildcard *, /sandbox/ null Origin with Vary: Origin)
  const htmlFile = path.join(tmpDir, 'index.html');
  const txtFile = path.join(tmpDir, 'sample.txt');
  fs.writeFileSync(htmlFile, '<!doctype html><h1>Sandbox</h1>', 'utf8');
  fs.writeFileSync(txtFile, 'hello omni cors', 'utf8');
  const streamUrl = `${info.baseUrl}/stream?token=${info.token}&path=${encodeURIComponent(txtFile)}`;
  const sbInit = JSON.parse((await httpGetRaw(`${info.baseUrl}/sandbox-init?token=${info.token}&path=${encodeURIComponent(htmlFile)}`)).text);
  const sbUrlObj = new URL(sbInit.sandboxUrl);
  const streamUrlObj = new URL(streamUrl);

  const noOrigin = await httpGetRaw(streamUrl);
  assert.equal(noOrigin.headers['access-control-allow-origin'], undefined);
  assert.equal(noOrigin.headers.vary, 'Origin');

  for (const okOrigin of ['vscode-file://vscode-app', info.baseUrl, 'http://localhost:3000']) {
    const g = await httpGetRaw(streamUrl, { Origin: okOrigin });
    assert.equal(g.headers['access-control-allow-origin'], okOrigin);
    assert.equal(g.headers.vary, 'Origin');
    const o = await httpReqRaw('OPTIONS', info.port, streamUrlObj.pathname + streamUrlObj.search, { Origin: okOrigin });
    assert.equal(o.statusCode, 204);
    assert.equal(o.headers['access-control-allow-origin'], okOrigin);
  }
  assert.equal((await httpGetRaw(sbInit.sandboxUrl, { Origin: 'null' })).headers['access-control-allow-origin'], 'null');
  assert.equal((await httpReqRaw('OPTIONS', info.port, sbUrlObj.pathname, { Origin: 'null' })).headers['access-control-allow-origin'], 'null');
  assert.equal((await httpGetRaw(streamUrl, { Origin: 'null' })).headers['access-control-allow-origin'], undefined);
  assert.equal((await httpReqRaw('OPTIONS', info.port, streamUrlObj.pathname + streamUrlObj.search, { Origin: 'https://evil.example.com' })).statusCode, 403);

  // UNC, dangerous extensions, expanded sensitive files & symlink guard
  assert.equal(isBlockedUncPath('\\\\198.51.100.42\\share\\ diagram.svg'), true);
  assert.equal(isBlockedUncPath('file://198.51.100.42/share/diagram.svg'), true);
  assert.equal(isBlockedUncPath('\\\\wsl.localhost\\Ubuntu\\home\\dev\\notes.md'), false);
  assert.equal((await httpGetRaw(`${info.baseUrl}/meta?token=${info.token}&path=${encodeURIComponent('\\\\198.51.100.42\\share\\secret.txt')}`)).statusCode, 403);
  assert.equal((await server.handleRpcAction('resolvePath', { rawPath: '\\\\198.51.100.42\\share\\secret.txt' })).ok, false);

  for (const ext of ['.lnk', '.url', '.scf', '.exe', '.dll', '.js', '.mjs']) {
    const f = path.join(tmpDir, `payload${ext}`);
    fs.writeFileSync(f, 'test', 'utf8');
    assert.equal((await server.handleRpcAction('openExternal', { target: f })).ok, false);
  }
  for (const name of ['obsidian-prism-thought.json', '.git-credentials', '.pypirc', 'kubeconfig', 'Cookies', 'Login Data', 'vault.kdbx', 'deploy.ppk']) {
    const p = path.join(tmpDir, name);
    fs.writeFileSync(p, '{"apiKey":"secret"}', 'utf8');
    assert.equal(isSensitiveFilePath(p), true);
    assert.equal((await httpGetRaw(`${info.baseUrl}/meta?token=${info.token}&path=${encodeURIComponent(p)}`)).statusCode, 403);
  }
  const benignAlias = path.join(tmpDir, 'public-notes.txt');
  let createdSymlink = false;
  try { fs.symlinkSync(path.join(tmpDir, 'obsidian-prism-thought.json'), benignAlias); createdSymlink = true; } catch {}
  if (createdSymlink) {
    assert.equal((await httpGetRaw(`${info.baseUrl}/meta?token=${info.token}&path=${encodeURIComponent(benignAlias)}`)).statusCode, 403);
    assert.equal((await server.handleRpcAction('readTextSlice', { path: benignAlias })).ok, false);
  }

  // Multibyte UTF-8 boundary rollback
  const utf8Sample = '曜石棱镜光学引擎🚀跨分片多字节边界无损还原验证！\n'.repeat(12);
  const utf8File = path.join(tmpDir, 'utf8-multibyte.md');
  fs.writeFileSync(utf8File, utf8Sample, 'utf8');
  let cursor = 0;
  let assembled = '';
  let guardSteps = 0;
  while (guardSteps++ < 500) {
    const chunkRes = await server.handleRpcAction('readTextSlice', { path: utf8File, offset: cursor, maxBytes: 17 });
    assert.equal(chunkRes.ok, true);
    assert.equal(chunkRes.textSlice.includes('\uFFFD'), false);
    assembled += chunkRes.textSlice;
    if (!chunkRes.truncated) break;
    assert.ok(chunkRes.nextOffset > cursor);
    cursor = chunkRes.nextOffset;
  }
  assert.equal(assembled, utf8Sample);
});

test('Omni rejects proxy credentials and atomic staging files', async () => {
  const { NETWORK_PROXY_FILENAME } = await import('../src/daemon/network-proxy-store.mjs');
  for (const name of [NETWORK_PROXY_FILENAME, NETWORK_PROXY_FILENAME.toUpperCase(), '.' + NETWORK_PROXY_FILENAME + '.123.abcdef.tmp']) {
    assert.equal(isSensitiveFilePath('/config/' + name), true);
    assert.equal(isSensitiveFilePath('C:\\config\\' + name), true);
  }
  assert.equal(isSensitiveFilePath('/docs/proxy.json'), false);
  assert.equal(isSensitiveFilePath('/docs/obsidian-prism-proxy-example.json'), false);
});

test('Omni mounts the 2.42 PDF and generic fallback surfaces and bounds live tab mappings', async () => {
  const { window, document } = createFakeDomEnvironment();
  const host = mountMockHostRoot(document);
  for (const id of ['artifact-pdf-fallback', 'artifact-no-preview']) {
    const shell = document.createElement('div');
    shell.className = 'relative h-full w-full';
    const leaf = document.createElement('div');
    leaf.setAttribute('data-testid', id);
    leaf.setAttribute('data-file-uri', 'file:///projects/demo/' + id + '.pdf');
    shell.appendChild(leaf);
    document.body.appendChild(shell);
  }
  const client = omniMod.createOmniClient({ window, document });
  try {
    client.sync({ omniModule: 'on' }, { baseUrl: 'http://127.0.0.1:46000', token: 'fixture' });
    await flushMicrotasks();
    assert.equal(document.querySelectorAll('[data-testid="ag-omni-aux-switcher"]').length, 2);
    const open = i => client.openInHostNativeBrowserTab('https://example.org/' + i, { preferredTabId: 'viewer-' + i });
    for (let i = 0; i < 70; i++) assert.equal(open(i), true);
    assert.equal(client.getState().mappedTabsCount, 64);
    const pane = host.state.sidePanelV2.conversationPanes[host.cascadeId];
    pane.tabs = pane.tabs.slice(-2);
    open(71);
    assert.equal(client.getState().mappedTabsCount, 3);
  } finally { client.destroy(); }
});

test('Omni leaves host schemes to Antigravity in tokens, pills, clicks and context menus', async () => {
  const { window, document, FakeEvent, externalOpened } = createFakeDomEnvironment();
  const host = mountMockHostRoot(document, { withBrowserCtx: true, withV2: true });
  const client = omniMod.createOmniClient({ window, document });
  client.sync({ omniModule: 'on', linkTarget: 'builtin' }, { baseUrl: 'http://127.0.0.1:43999', token: 'tok' });
  try {
    for (const scheme of ['agy-favicon', 'agy-browser-stream', 'agy-mcp-app', 'plugin', 'DEVTOOLS', 'chrome', 'chrome-extension']) {
      const uri = scheme + '://host/view.html?src=https://example.org/icon.png';
      assert.equal(omniMod.parseFileUriToPath(uri).filePath, '');
      assert.equal(omniMod.tokenizeBareText(uri), null);
      assert.equal(await client.openUrl(uri), false);
      assert.equal(await client.openFile(uri), false);
      for (const [tag, attr, cls] of [
        ['button', 'data-uri', 'inline-pill'], ['a', 'href', 'inline-pill'],
        ['span', 'data-omni-url', 'ag-omni-autolink'], ['span', 'data-omni-path', 'ag-omni-autolink'],
        ['div', 'data-code-file', 'code-block-header'],
      ]) {
        const node = document.createElement(tag);
        node.className = cls;
        node.setAttribute(attr, uri);
        document.body.appendChild(node);
        assert.equal(omniMod.extractTargetMeta(node), null, attr);
        for (const type of ['click', 'contextmenu']) {
          const event = new FakeEvent(type, { bubbles: true, cancelable: true, button: 0 });
          node.dispatchEvent(event);
          assert.equal(event.defaultPrevented, false, scheme + ' ' + attr);
        }
      }
    }
    assert.equal(host.contextCalls.length, 0);
    assert.equal(externalOpened.length, 0);
    const tokens = omniMod.tokenizeBareText('plugin://view/index.html https://example.org/docs src/app.js');
    assert.deepEqual(tokens.filter(t => t.type !== 'text').map(t => t.display), ['https://example.org/docs', 'src/app.js']);
  } finally { client.destroy(); }
});
