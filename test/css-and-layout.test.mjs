import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseHtmlToReadonlyDoc } from '../scripts/probe-host-compat.mjs';
import { createSettingsMiniDom } from './helpers/mini-dom.mjs';

describe("css-compositor-zero-has", () => {
  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');
  const STYLE_PATH = path.join(ROOT, 'src/frontend/style.css');
  const UPSTREAM_PATH = path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js');

  const styleBuf = fs.readFileSync(STYLE_PATH);
  const styleCss = styleBuf.toString('utf8');
  const upstreamSrc = fs.readFileSync(UPSTREAM_PATH, 'utf8');
  const upstreamMod = require(UPSTREAM_PATH);
  const cdp = require(path.join(ROOT, 'cdp.js'));
  const { minifyCss, flattenNestedCss } = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));
  const flatStyleCss = minifyCss(flattenNestedCss(minifyCss(styleCss)));

  test('compact model selector keeps the slider hit area and shrinks badges first', () => {
    assert.ok(upstreamSrc.includes('.ces-inline{width:100%;padding-top:3px}'));
    assert.ok(upstreamSrc.includes('.ces-ag-effort-row{padding:3px 8px 6px;'));
    assert.ok(upstreamSrc.includes('.ces-track{position:relative;width:100%;height:28px;'));
    assert.ok(flatStyleCss.includes('[data-testid="model-selector-panel"] .agy-overlay-item{min-height:28px!important;padding-block:3px!important}'));
    assert.ok(flatStyleCss.includes('[data-testid="model-selector-orchestrator"] .rounded-full{flex-shrink:99!important;min-width:26px}'));
  });

  test('Orchestrator keeps its canvas and CSS fill visible at every ambient level', () => {
    for (const level of ['0', '0.35', '0.7']) {
      const rules = flatStyleCss.split('}').filter(rule => rule.includes(`[data-ag-cs-ambient="${level}"]`));
      assert.ok(rules.length && rules.every(rule => !rule.includes('.ag-cs-orch-canvas')));
    }
    assert.ok(flatStyleCss.includes('.ces-ag-effort-row[data-ag-orch-p] .ces-fill{background:linear-gradient('));
    assert.ok(!flatStyleCss.includes('--knob-px'));
  });

  test('expanded tool steps wrap headers and hide empty search results', () => {
    const scope = ':is([data-testid="conversation-view"],[data-side-panel-body]) :is([data-step-rows],[data-step-list],[data-testid="progress-updates-timeline"]) div.group[role="button"]';
    const expanded = scope + '[aria-expanded="true"]:not([aria-haspopup])';
    const source = fs.readFileSync(path.join(ROOT, 'src/frontend/step-expand.css'), 'utf8');
    assert.doesNotMatch(source, /[^\x00-\x7f]|\r|:has\(|\*|\[aria-expanded="false"\]/);
    const combined = cdp.readCss();
    assert.ok(combined.includes(minifyCss(styleCss)));
    assert.ok(combined.includes(minifyCss(source)));
    const flat = minifyCss(flattenNestedCss(combined));
    assert.ok(!flat.includes('&'));
    assert.ok(!flat.includes(scope + '[aria-expanded="false"]'));
    const prefix = 'html[data-ag-cs-style] ' + expanded;
    const rules = flat.split('}').filter(rule => rule.startsWith(prefix));
    assert.equal(rules.join('}') + '}', minifyCss(flattenNestedCss(minifyCss(source))));
    assert.deepEqual(rules.map(rule => rule.slice(prefix.length) + '}'), [
      '{align-items:flex-start!important}',
      '>div:first-child{align-items:flex-start!important}',
      '>div.shrink-0{min-height:1.45em;align-items:center}',
      '>div:first-child>span.truncate:not(.animate-shimmer-text),' + prefix + ' .shimmer-text-content :is(.truncate,.whitespace-nowrap){white-space:normal!important;overflow:visible!important;text-overflow:clip!important;overflow-wrap:anywhere!important}',
      ' .shimmer-text-content .whitespace-nowrap{align-items:flex-start!important}',
      ' .shimmer-text-content{white-space:normal!important;overflow-wrap:anywhere!important}',
      ' .shimmer-text-content .whitespace-nowrap>span:first-child:not(:last-child):not(.truncate){flex-shrink:0}',
      ' .shimmer-text-content .whitespace-nowrap>.inline-flex{display:block!important;min-width:0!important}',
      '+div .hidden-if-empty>div:only-child:empty{display:none!important}',
    ]);

    const doc = parseHtmlToReadonlyDoc(`<html data-ag-cs-style><div data-testid="conversation-view">
      <div class="group" role="button" aria-expanded="true"></div>
      <div data-step-rows>
        <div class="group" role="button" aria-expanded="false"></div>
        <div class="group" role="button" aria-expanded="true" aria-haspopup="menu"></div>
        <button class="group" role="button" aria-expanded="true"></button>
        <div id="step" class="group" role="button" aria-expanded="true">
          <div><span id="title" class="truncate"><span class="shimmer-text-mask"><span class="shimmer-text-track">
            <span id="content" class="shimmer-text-content"><span id="row" class="whitespace-nowrap">
              <span id="icon"></span><span id="label" class="inline-flex"></span>
            </span></span>
          </span></span></span></div><div class="shrink-0"></div>
        </div>
        <div><div class="hidden-if-empty"><div id="empty"></div></div></div>
      </div></div></html>`);
    // The snapshot matcher has no :is() or adjacent sibling support.
    function expandIs(selector) {
      const group = /:is\(([^)]+)\)/.exec(selector);
      return group ? group[1].split(',').flatMap(part => expandIs(selector.replace(group[0], part))) : [selector];
    }
    const selectors = rules.map(rule => rule.split('{')[0]);
    const ids = selector => doc.querySelectorAll(expandIs(selector).join(',')).map(node => node.attrs.id);
    assert.deepEqual(ids(selectors[0]), ['step']);
    assert.deepEqual(ids(selectors[3]), ['title', 'row']);
    assert.deepEqual(ids(selectors[4]), ['row']);
    assert.deepEqual(ids(selectors[5]), ['content']);
    assert.deepEqual(ids(selectors[6]), ['icon']);
    assert.deepEqual(ids(selectors[7]), ['label']);
    const step = doc.querySelector('#step');
    const sibling = step.parent.children[step.parent.children.indexOf(step) + 1];
    const empty = doc.querySelector(selectors[8].split('+')[1]);
    assert.equal(empty.parent.parent, sibling);
    assert.equal(empty.parent.children.length, 1);
    assert.equal(empty.children.length, 0);
  });

  test('Ch1 CSS and source caches invalidate when either stylesheet changes', (t) => {
    const { createCh1Compiler } = require('../src/compiler/ch1-bundle.cjs');
    const { createBundleCacheIo } = require('../src/compiler/bundle-cache-io.cjs');
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-css-'));
    t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
    for (const rel of ['cdp.js', ...cdp.RUNTIME_PARTS]) {
      const file = path.join(rootDir, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '');
    }
    const files = ['style.css', 'step-expand.css'].map(name => path.join(rootDir, 'src/frontend', name));
    for (const file of files) fs.writeFileSync(file, 'a{color:red}');
    const compiler = createCh1Compiler({ rootDir });
    const cache = createBundleCacheIo({ rootDir, pluginVersion: cdp.PLUGIN_VERSION });
    for (const file of files) {
      const css = compiler.readCss();
      const hash = cache.computeBundleSourceHash();
      const stats = cache.getBundleSourceStatSig();
      fs.appendFileSync(file, 'b{color:blue}');
      assert.notEqual(compiler.readCss(), css);
      assert.notEqual(cache.computeBundleSourceHash(), hash);
      assert.notEqual(cache.getBundleSourceStatSig(), stats);
    }
  });

  function extractKeyframesBody(css, name) {
    const re = new RegExp(`@keyframes\\s+${name}\\s*\\{`);
    const m = re.exec(css);
    if (!m) return null;
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < css.length && depth > 0; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') depth -= 1;
    }
    return depth === 0 ? css.slice(start, i - 1) : null;
  }

  function makeMiniEnv() {
    const mkNode = (tag, opts = {}) => {
      const attrs = new Map(Object.entries(opts.attrs || {}));
      const styles = new Map();
      const classes = new Set(String(opts.className || '').split(/\s+/).filter(Boolean));
      const listeners = new Map();
      const node = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        parentElement: null,
        parentNode: null,
        children: [],
        childNodes: [],
        isConnected: true,
        _text: opts.text || '',
        get className() { return [...classes].join(' '); },
        set className(v) { classes.clear(); String(v || '').split(/\s+/).filter(Boolean).forEach((c) => { classes.add(c); }); },
        classList: {
          add: (...cs) => cs.forEach((c) => { classes.add(c); }),
          remove: (...cs) => cs.forEach((c) => { classes.delete(c); }),
          contains: (c) => classes.has(c),
          toggle: (c, force) => { const on = force === undefined ? !classes.has(c) : Boolean(force); on ? classes.add(c) : classes.delete(c); return on; },
        },
        style: {
          setProperty: (k, v) => styles.set(k, String(v)),
          getPropertyValue: (k) => styles.get(k) || '',
          removeProperty: (k) => styles.delete(k),
        },
        get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join(' ') : this._text; },
        set textContent(v) { this._text = String(v); },
        get firstChild() { return this.childNodes[0] || null; },
        get firstElementChild() { return this.children[0] || null; },
        get lastElementChild() { return this.children[this.children.length - 1] || null; },
        get nextSibling() {
          const p = this.parentNode;
          if (!p) return null;
          const idx = p.childNodes.indexOf(this);
          return idx >= 0 ? p.childNodes[idx + 1] || null : null;
        },
        get nextElementSibling() {
          const p = this.parentElement;
          if (!p) return null;
          const idx = p.children.indexOf(this);
          return idx >= 0 ? p.children[idx + 1] || null : null;
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(child) {
          if (child.parentNode) child.parentNode.removeChild(child);
          child.parentNode = this;
          child.parentElement = this;
          this.children.push(child);
          this.childNodes.push(child);
          return child;
        },
        insertBefore(child, ref) {
          if (child.parentNode) child.parentNode.removeChild(child);
          child.parentNode = this;
          child.parentElement = this;
          const idx = ref ? this.children.indexOf(ref) : -1;
          if (idx >= 0) {
            this.children.splice(idx, 0, child);
            this.childNodes.splice(idx, 0, child);
          } else {
            this.children.push(child);
            this.childNodes.push(child);
          }
          return child;
        },
        removeChild(child) {
          const idx = this.children.indexOf(child);
          if (idx >= 0) this.children.splice(idx, 1);
          const cidx = this.childNodes.indexOf(child);
          if (cidx >= 0) this.childNodes.splice(cidx, 1);
          child.parentNode = null;
          child.parentElement = null;
          return child;
        },
        remove() { if (this.parentNode) this.parentNode.removeChild(this); },
        contains(other) {
          for (let c = other; c; c = c.parentNode) if (c === this) return true;
          return false;
        },
        matches(sel) {
          return String(sel).split(',').some((part) => {
            const s = part.trim();
            if (!s) return false;
            if (s.startsWith('div[')) {
              if (this.tagName !== 'DIV') return false;
              return this.matches(s.slice(3));
            }
            if (s.startsWith('button[')) {
              if (this.tagName !== 'BUTTON') return false;
              return this.matches(s.slice(6));
            }
            if (s.startsWith('.')) return classes.has(s.slice(1));
            if (s.startsWith('#')) return attrs.get('id') === s.slice(1);
            const attrMatches = [...s.matchAll(/\[([^\]=^]+)(?:(\^)?=["']?([^"'\]]*)["']?)?\]/g)];
            if (attrMatches.length > 0 && attrMatches.map((m) => m[0]).join('') === s) {
              return attrMatches.every(([, k, caret, val]) => {
                if (!attrs.has(k)) return false;
                if (val === undefined) return true;
                const cur = attrs.get(k);
                return caret ? cur.startsWith(val) : cur === val;
              });
            }
            return this.tagName === s.toUpperCase();
          });
        },
        closest(sel) {
          for (let c = this; c; c = c.parentElement) if (c.matches(sel)) return c;
          return null;
        },
        querySelectorAll(sel) {
          const out = [];
          const walk = (n) => {
            for (const ch of n.children) {
              if (ch.matches(sel)) out.push(ch);
              walk(ch);
            }
          };
          walk(this);
          return out;
        },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
        dispatch(type, ev = {}) {
          const e = Object.assign({ type, target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }, ev);
          for (const fn of [...(listeners.get(type) || [])]) fn(e);
        },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 220, height: 28, right: 220, bottom: 28 }),
        clientWidth: 220,
      };
      return node;
    };
    const html = mkNode('html');
    const head = mkNode('head');
    const body = mkNode('body');
    html.appendChild(head);
    html.appendChild(body);
    const doc = {
      documentElement: html,
      head,
      body,
      createElement: (t) => mkNode(t),
      getElementById: (id) => html.querySelector(`#${id}`),
      querySelector: (s) => html.querySelector(s),
      querySelectorAll: (s) => html.querySelectorAll(s),
      addEventListener() {},
      removeEventListener() {},
    };
    const win = {
      document: doc,
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      matchMedia: () => ({ matches: false }),
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      MutationObserver: class { observe() {} disconnect() {} },
    };
    doc.defaultView = win;
    return { mkNode, html, head, body, doc, win };
  }

  test('1. Zero :has() across upstream-client.js (source + compiled Ch14) & style.css', () => {
    assert.equal((upstreamSrc.match(/:has\(/g) || []).length, 0, 'upstream-client.js must contain 0 :has() selectors');
    assert.equal((styleCss.match(/:has\(/g) || []).length, 0, 'style.css must contain 0 :has() selectors');

    const ch14 = cdp.buildEffortSliderChannelExpression(cdp.DEFAULT_CONFIG);
    assert.ok(ch14.length > 0, 'Channel 14 effortSlider must compile');
    assert.equal((ch14.match(/:has\(/g) || []).length, 0, 'Compiled Channel 14 effortSlider must contain 0 :has()');
  });

  test('2. All target animations use pure GPU compositor transform/opacity while preserving default frosted-glass & 300Hz smoothness', () => {
    // 2a) style.css: 5 converted @keyframes use only transform/opacity (no --_fa, background-position, box-shadow, background-color)
    for (const name of ['ag-f-ob', 'ag-c-sw', 'ag-sp-t', 'ag-cs-sonar-pulse', 'ag-cs-sonar-pulse-light']) {
      const body = extractKeyframesBody(styleCss, name);
      assert.ok(body, `style.css must keep @keyframes ${name}`);
      assert.equal(/--_fa|background-position|box-shadow|background-color/.test(body), false, `@keyframes ${name} must not animate non-composited properties: ${body}`);
      assert.ok(/transform|opacity/.test(body), `@keyframes ${name} must animate GPU compositor transform/opacity`);
    }
    assert.equal(/@property\s+--_fa\b/.test(styleCss), false, 'style.css must remove @property --_fa');
    assert.equal(/var\(--_fa\)/.test(styleCss), false, 'style.css must remove all var(--_fa) references');

    // Overview running breathing preserves 4s ease-in-out + isolated paint layer (0 will-change)
    const ovShellLine = styleCss.split('\n').find((l) => l.includes('& [data-ag-cs-overview-shell="1"]{')) || '';
    const ovBrLine = styleCss.split('\n').find((l) => l.includes('[data-ag-overview-running="1"]::after') && l.includes('ag-ov-br 4s ease-in-out infinite')) || '';
    assert.ok(ovShellLine.includes('isolation:isolate;'), 'overview shell must set isolation:isolate');
    assert.ok(ovBrLine.includes('contain:paint;transform:translateZ(0);'), 'ag-ov-br::after must isolate paint & promote compositor layer');
    assert.equal(ovBrLine.includes('will-change'), false, 'ag-ov-br::after must not declare static will-change');

    // Preserve default frosted-glass backdrop-filter (300Hz quality redline)
    assert.ok(styleCss.includes('backdrop-filter:blur(16px) saturate(140%)!important'), 'default frosted-glass backdrop-filter must remain intact');

    // 2b) style.css: exact Tailwind classes, precomputed --ag-stream-f0..f4 tokens, .agy-scroll-bottom contain & safe transition
    assert.equal(styleCss.includes('[class*="animate-spin"]'), false);
    assert.equal(styleCss.includes('[class*="animate-pulse"]'), false);
    assert.equal(styleCss.includes('[class*="animate-bounce"]'), false);
    assert.ok(styleCss.includes('.animate-spin,.animate-pulse,.animate-bounce'), 'win-blur pause must use exact .animate-* classes');
    for (let i = 0; i <= 4; i += 1) {
      assert.ok(styleCss.includes(`:root::highlight(ag-stream-f${i}){color:var(--ag-stream-f${i})}`), `::highlight(ag-stream-f${i}) must reference precomputed --ag-stream-f${i}`);
      assert.match(styleCss, new RegExp(`--ag-stream-f${i}:#[0-9A-Fa-f]{8}\\b`), `style.css must precompute static 8-digit hex --ag-stream-f${i} tokens for built-in palettes`);
    }
    const scrollLine = styleCss.split('\n').find((l) => l.includes('& .agy-scroll-bottom{')) || '';
    assert.ok(scrollLine.includes('contain:layout style paint;'), '.agy-scroll-bottom must set contain:layout style paint');
    assert.equal(scrollLine.includes('margin-left'), false, '.agy-scroll-bottom transition must not animate non-composited margin-left');

    // 2c) upstream-client.js: GPU ces-glow-flash / ces-text-bloom, 0 redundant @property, drag-only will-change, explicit .ces-set-opt transition
    const sliderCss = JSON.parse((upstreamSrc.match(/var SLIDER_CSS = ("(?:\\.|[^"\\])*");/) || [])[1] || '""');
    for (const name of ['ces-glow-flash', 'ces-text-bloom']) {
      const body = extractKeyframesBody(sliderCss, name);
      assert.ok(body, `SLIDER_CSS must define @keyframes ${name}`);
      assert.equal(/filter\s*:|text-shadow\s*:/.test(body), false, `@keyframes ${name} must not animate filter or text-shadow: ${body}`);
      assert.ok(/transform|opacity/.test(body), `@keyframes ${name} must animate transform/opacity`);
    }
    assert.equal(/@property\b/.test(sliderCss), false, 'SLIDER_CSS must remove all 3 uninterpolated @property rules');
    const knobRule = (sliderCss.match(/\.ces-knob\{[^}]*\}/) || [])[0] || '';
    assert.equal(knobRule.includes('will-change'), false, '.ces-knob must not declare static will-change');
    assert.ok(sliderCss.includes(".ces-root[data-ces-dragging='1'] .ces-knob{will-change:transform}"), '.ces-knob must apply will-change:transform only while dragging');
    const setOptRule = (sliderCss.match(/\.ces-set-opt\{[^}]*\}/) || [])[0] || '';
    assert.equal(setOptRule.includes('transition:all'), false, '.ces-set-opt must not use transition:all');
    assert.ok(setOptRule.includes('transition:background-color .12s ease,border-color .12s ease,color .12s ease'));
  });

  test('3. Offscreen pause hook [data-ag-offscreen="1"] pauses offscreen indicators only and never affects visible elements', () => {
    const offMatch = flatStyleCss.match(/[^{}]*\[data-ag-offscreen="1"\][^{}]*\{animation-play-state:paused!important\}/);
    assert.ok(offMatch, 'flattened style.css must define [data-ag-offscreen="1"] pause rule');
    const offRule = offMatch[0];
    for (const sel of [
      'html[data-ag-cs-style] [data-ag-offscreen="1"]',
      'html[data-ag-cs-style] [data-ag-offscreen="1"]::before',
      'html[data-ag-cs-style] [data-ag-offscreen="1"]::after',
      'html[data-ag-cs-style] [data-ag-offscreen="1"] [data-agent-state-dot]:first-child',
    ]) {
      assert.ok(offRule.includes(sel), `offscreen pause rule missing selector: ${sel}`);
    }
    assert.ok(offRule.includes('animation-play-state:paused!important'), 'offscreen hook must set animation-play-state:paused!important');
    // Must appear strictly after status-loading-spinner rule so equal-specificity !important wins for offscreen dots
    const spinnerIdx = flatStyleCss.indexOf('[data-testid="status-loading-spinner"]{contain:strict;');
    const offIdx = flatStyleCss.indexOf(offRule);
    assert.ok(spinnerIdx > 0 && offIdx > spinnerIdx, 'offscreen pause rule must follow status-loading-spinner declaration');
    // Every selector in the offscreen rule must be gated by [data-ag-offscreen="1"] so visible rows stay 300Hz
    const selList = offRule.slice(0, offRule.indexOf('{')).split(',');
    for (const s of selList) {
      assert.ok(s.includes('[data-ag-offscreen="1"]'), `every selector in offscreen rule must require [data-ag-offscreen="1"], got: ${s}`);
    }
  });

  test('4. Runtime attribute tagging replaces all 15 :has() rules in upstream-client.js & toggles drag-only will-change cleanly', () => {
    const env = makeMiniEnv();
    const opts = [
      { label: 'Gemini 4 Carbon (Low)', value: 'c-low' },
      { label: 'Gemini 4 Carbon (High)', value: 'c-high' },
      { label: 'Orchestrator', value: 'orch' },
    ];
    const effortIdx = new Map([['Gemini 4 Carbon', new Map([['low', opts[0]], ['high', opts[1]]])]]);
    const gmFiber = {
      memoizedProps: { value: { setModelConfigByLabelForConversation() {}, setCurrentModelConfigByLabel() {} } },
      return: null,
    };
    const fiber = {
      memoizedProps: {
        value: {
          effortIndex: effortIdx,
          modelOptions: opts,
          selectedModel: opts[1],
          orchestratorPlanners: [opts[0], opts[1]],
          orchestratorPlannerIndex: effortIdx,
          orchestratorDefaultPlanner: opts[1],
          orchestratorPick: { model: opts[1].value, select() {} },
        },
      },
      return: gmFiber,
    };

    const trigger = env.mkNode('button', { attrs: { 'data-testid': 'model-selector-trigger', 'aria-expanded': 'true' }, text: 'Gemini 4 Carbon High' });
    trigger.__reactFiber$t = fiber;
    env.body.appendChild(trigger);

    const panel = env.mkNode('div', { attrs: { 'data-testid': 'model-selector-panel' } });
    panel.__reactFiber$t = fiber;
    const listWrap = env.mkNode('div');
    const groupItem = env.mkNode('div', { attrs: { role: 'menuitem' } });
    const groupSpan = env.mkNode('span', { attrs: { 'data-testid': 'model-selector-effort-group', 'data-model-base': 'Gemini 4 Carbon' }, text: 'Gemini 4 Carbon' });
    groupItem.appendChild(groupSpan);
    listWrap.appendChild(groupItem);
    panel.appendChild(listWrap);
    env.body.appendChild(panel);

    // Native effort option submenu + presentation wrapper (should be tagged data-ces-hide-panel="1")
    const effPres = env.mkNode('div', { attrs: { role: 'presentation' } });
    const effMenu = env.mkNode('div', { attrs: { role: 'menu' } });
    effMenu.appendChild(env.mkNode('div', { attrs: { 'data-testid': 'model-selector-effort-option' }, text: 'High' }));
    effPres.appendChild(effMenu);
    env.body.appendChild(effPres);

    // L2 orchestrator submenu with trailing non-check icon span and nested L3 effort menu
    const l2Pres = env.mkNode('div', { attrs: { role: 'presentation' } });
    const l2Menu = env.mkNode('div', { attrs: { role: 'menu' } });
    const l2Row = env.mkNode('div', { attrs: { role: 'menuitem', 'data-testid': 'orchestrator-picker-row' } });
    l2Row.appendChild(env.mkNode('span', { text: 'Gemini 4 Carbon' }));
    const chevWrap = env.mkNode('span');
    chevWrap.appendChild(env.mkNode('svg', { className: 'lucide-chevron-right' }));
    l2Row.appendChild(chevWrap);
    l2Menu.appendChild(l2Row);

    const l3Pres = env.mkNode('div', { attrs: { role: 'presentation' } });
    const l3Menu = env.mkNode('div', { attrs: { role: 'menu' } });
    const l3Eff = env.mkNode('div', { attrs: { 'data-testid': 'orchestrator-picker-effort' }, text: 'High' });
    l3Menu.appendChild(l3Eff);
    l3Pres.appendChild(l3Menu);
    l2Menu.appendChild(l3Pres);
    l2Pres.appendChild(l2Menu);
    env.body.appendChild(l2Pres);

    const obs = upstreamMod.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
    try {
      assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1');
      assert.equal(groupItem.getAttribute('data-ces-effort-group-item'), '1', 'effort-group menuitem must get data-ces-effort-group-item=1');
      assert.equal(effMenu.getAttribute('data-ces-hide-panel'), '1', 'native effort submenu must get data-ces-hide-panel=1');
      assert.equal(effPres.getAttribute('data-ces-hide-panel'), '1', 'native effort presentation wrapper must get data-ces-hide-panel=1');
      assert.equal(l2Menu.getAttribute('data-ag-cs-orch-l2'), '1');
      assert.equal(l2Menu.hasAttribute('data-ces-hide-panel'), false, 'L2 menu must never get data-ces-hide-panel');
      assert.equal(l2Pres.hasAttribute('data-ces-hide-panel'), false, 'L2 presentation wrapper must never get data-ces-hide-panel');
      assert.equal(chevWrap.getAttribute('data-ces-has-icon'), '1', 'L2 row trailing non-check icon span must get data-ces-has-icon=1');
      assert.equal(l3Eff.getAttribute('data-ces-hide-panel'), '1');
      assert.equal(l3Menu.getAttribute('data-ces-hide-panel'), '1');
      assert.equal(l3Pres.getAttribute('data-ces-hide-panel'), '1');

      // Drag-only will-change hook on .ces-root
      const sliderRoot = panel.querySelector('.ces-root');
      const track = panel.querySelector('.ces-track');
      assert.ok(sliderRoot && track);
      assert.equal(sliderRoot.hasAttribute('data-ces-dragging'), false, 'idle slider must not set data-ces-dragging');
      track.dispatch('pointerdown', { button: 0, clientX: 60, pointerId: 1 });
      assert.equal(sliderRoot.getAttribute('data-ces-dragging'), '1', 'dragging slider must set data-ces-dragging=1');
      track.dispatch('pointerup', { button: 0, clientX: 120, pointerId: 1 });
      assert.equal(sliderRoot.hasAttribute('data-ces-dragging'), false, 'pointerup must clear data-ces-dragging');
    } finally {
      obs.stop();
    }

    // Symmetric cleanup after stop()
    assert.equal(groupItem.hasAttribute('data-ces-effort-group-item'), false);
    assert.equal(effMenu.hasAttribute('data-ces-hide-panel'), false);
    assert.equal(effPres.hasAttribute('data-ces-hide-panel'), false);
    assert.equal(chevWrap.hasAttribute('data-ces-has-icon'), false);
    assert.equal(l3Menu.hasAttribute('data-ces-hide-panel'), false);
  });

  test('5. style.css .agy-overlay button sizing rule uses zero :has(), skips palette="host", and exempts agy-powertools popups and subagent buttons', () => {
    assert.equal(styleCss.includes(':has('), false, 'style.css must keep strictly 0 :has()');
    assert.equal(flatStyleCss.includes(':has('), false, 'flattened style.css must keep strictly 0 :has()');

    const rawRuleLine = styleCss
      .split('\n')
      .find((l) => l.includes('.agy-overlay:not([data-hover-card-popup])') && l.includes('min-height:30px!important'));
    assert.ok(rawRuleLine, 'style.css must contain the .agy-overlay menu item sizing rule');
    assert.ok(
      rawRuleLine.startsWith('&:not([data-ag-cs-palette="host"]) .agy-overlay:not('),
      '.agy-overlay item sizing rule must gate on &:not([data-ag-cs-palette="host"]) just like the overlay shell rule'
    );
    for (const requiredExcl of [
      ':not([data-testid="agy-context-popup"])',
      ':not([data-testid="agy-subagent-popover"])',
      ':not([data-testid="agy-stats-popup"])',
      ':not([data-testid^="agy-subagent-ctx-"])',
      ':not([data-testid="agy-subagent-open-btn"])',
      ':not(:is([data-testid="agy-context-popup"],[data-testid="agy-subagent-popover"],[data-testid="agy-stats-popup"]) :is(.agy-overlay-item,[role],button))',
    ]) {
      assert.ok(rawRuleLine.includes(requiredExcl), `style.css .agy-overlay rule missing exclusion: ${requiredExcl}`);
    }

    // Verify flattened output preserves host-palette guard, all agy-powertools popup/descendant exclusions (zero universal *) & normal menu item styling
    const flatMatch = flatStyleCss.match(/[^{}]*agy-context-popup[^{}]*\{[^}]*min-height:30px!important[^}]*\}/);
    assert.ok(flatMatch, 'flattened CSS must retain .agy-overlay sizing rule with agy-context-popup exclusion');
    const flatSel = flatMatch[0].slice(0, flatMatch[0].indexOf('{'));
    assert.ok(flatSel.includes('html[data-ag-cs-style]:not([data-ag-cs-palette="host"])'), 'flattened selector must keep :not([data-ag-cs-palette="host"])');
    assert.ok(
      flatSel.includes(':not([data-testid="agy-context-popup"]):not([data-testid="agy-subagent-popover"]):not([data-testid="agy-stats-popup"])'),
      'flattened selector must exempt all 3 agy-powertools popup containers'
    );
    assert.ok(flatSel.includes('button:not(.ces-knob):not([data-testid^="permissions-"]):not([data-testid^="agy-subagent-ctx-"]):not([data-testid="agy-subagent-open-btn"])'), 'flattened selector must exempt agy-powertools subagent buttons');
    assert.ok(
      flatSel.includes(':not(:is([data-testid="agy-context-popup"],[data-testid="agy-subagent-popover"],[data-testid="agy-stats-popup"]) :is(.agy-overlay-item,[role],button))'),
      'flattened selector must preserve all 3 agy-powertools descendant exclusions using explicit tags/attrs without universal *'
    );
    assert.equal(flatSel.replace(/\[[^\]]*\*[^\]]*\]/g, '').includes('*'), false, '.agy-overlay flattened selector must contain 0 universal *');
    assert.ok(flatSel.includes('.agy-overlay-item') && flatSel.includes('[role="menuitem"]'), 'normal host overlay menu items must stay styled');
  });

  test('6. style.css bottom-0 fade overlay mask rule excludes [data-testid="conversation-navigator"] and full-height side rails with 0 :has()', () => {
    assert.equal(styleCss.includes(':has('), false, 'style.css must keep strictly 0 :has()');
    assert.equal(flatStyleCss.includes(':has('), false, 'flattened style.css must keep strictly 0 :has()');

    const rawLine = styleCss
      .split('\n')
      .find((l) => l.includes('div.pointer-events-none[class*="bottom-0"]') && l.includes('opacity:0!important'));
    assert.ok(rawLine, 'style.css must define the bottom-0 fade overlay hide rule');

    const splitTopLevelSelectors = (selText) => {
      const out = [];
      let pDepth = 0;
      let bDepth = 0;
      let quote = '';
      let start = 0;
      for (let i = 0; i < selText.length; i += 1) {
        const ch = selText[i];
        if (quote) {
          if (ch === '\\') { i += 1; continue; }
          if (ch === quote) quote = '';
          continue;
        }
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '(') pDepth += 1;
        else if (ch === ')') pDepth = Math.max(0, pDepth - 1);
        else if (ch === '[') bDepth += 1;
        else if (ch === ']') bDepth = Math.max(0, bDepth - 1);
        else if (ch === ',' && pDepth === 0 && bDepth === 0) {
          out.push(selText.slice(start, i).trim());
          start = i + 1;
        }
      }
      out.push(selText.slice(start).trim());
      return out.filter(Boolean);
    };

    const requiredExcl = ':not([data-testid="conversation-navigator"]):not([class*="inset-y-0"]):not([class*="top-0"])';
    const rawBodyStart = rawLine.indexOf('{');
    const rawBranches = splitTopLevelSelectors(rawLine.slice(0, rawBodyStart));
    assert.equal(rawBranches.length, 2, `expected 2 selector branches on bottom-0 fade rule, got ${rawBranches.length}`);
    for (const branch of rawBranches) {
      assert.ok(
        branch.includes(`div.pointer-events-none[class*="bottom-0"]${requiredExcl}`),
        `source branch must restrict to bottom-0 and exclude conversation-navigator & full-height rails: ${branch}`
      );
    }

    const flatMatches = [...flatStyleCss.matchAll(/([^{}]+)\{([^{}]*opacity:0!important[^{}]*)\}/g)];
    const fadeRules = flatMatches.filter((m) => m[1].includes('pointer-events-none'));
    assert.equal(fadeRules.length, 1, `expected exactly 1 flattened pointer-events-none opacity:0 rule, got ${fadeRules.length}`);

    const flatBranches = splitTopLevelSelectors(fadeRules[0][1]);
    assert.equal(flatBranches.length, 2, 'flattened bottom-0 fade rule must preserve both branches');
    for (const branch of flatBranches) {
      assert.ok(
        branch.includes(`div.pointer-events-none[class*="bottom-0"]${requiredExcl}`),
        `flattened branch must restrict to bottom-0 and exclude conversation-navigator & full-height rails: ${branch}`
      );
    }

    // Evaluate simplified selector semantics against real host DOM shapes for conversation-navigator vs bottom fade overlay
    const matchesTargetDiv = (branch, divSpec) => {
      const tail = branch.slice(branch.lastIndexOf('div.pointer-events-none'));
      const cls = String(divSpec.className || '');
      const testId = String(divSpec.testId || '');
      if (!cls.split(/\s+/).includes('pointer-events-none')) return false;
      if (tail.includes('[class*="bottom-0"]') && !cls.includes('bottom-0')) return false;
      if (tail.includes(':not([data-testid="conversation-navigator"])') && testId === 'conversation-navigator') return false;
      if (tail.includes(':not([class*="inset-y-0"])') && cls.includes('inset-y-0')) return false;
      if (tail.includes(':not([class*="top-0"])') && cls.includes('top-0')) return false;
      return true;
    };

    // Host left Q&A dot rail variants must NEVER be hidden by either branch
    const protectedRails = [
      { testId: 'conversation-navigator', className: 'pointer-events-none absolute inset-y-0 left-0 flex flex-col' },
      { testId: 'conversation-navigator', className: 'pointer-events-none absolute left-0 top-0 bottom-0' },
      { testId: 'conversation-navigator', className: 'pointer-events-none flex' },
      { testId: '', className: 'pointer-events-none absolute inset-y-0 left-0 z-10' },
      { testId: '', className: 'pointer-events-none absolute top-0 bottom-0 left-0 z-10' },
    ];
    for (const rail of protectedRails) {
      for (const branch of flatBranches) {
        assert.equal(
          matchesTargetDiv(branch, rail),
          false,
          `bottom-0 fade branch must NEVER match host nav rail (${JSON.stringify(rail)}): ${branch}`
        );
      }
    }

    // Genuine bottom fade overlay must STILL be matched and hidden by both branches
    const realBottomMask = { testId: '', className: 'pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t' };
    for (const branch of flatBranches) {
      assert.equal(matchesTargetDiv(branch, realBottomMask), true, `genuine bottom fade mask must still match: ${branch}`);
    }

    // Confirm conversation-navigator pointer-events rule remains intact and no other opacity:0 rule targets it
    assert.ok(
      flatStyleCss.includes('html[data-ag-cs-style] [data-testid="conversation-navigator"]{pointer-events:auto!important}'),
      'flattened CSS must preserve [data-testid="conversation-navigator"]{pointer-events:auto!important}'
    );
    for (const [, sel] of flatMatches) {
      assert.equal(
        /(?:^|[\s,>~+])\[data-testid="conversation-navigator"\]/.test(sel),
        false,
        `no opacity:0!important rule may directly target [data-testid="conversation-navigator"]: ${sel}`
      );
    }
  });

  test('sidebar conversation rows unify padding-left:30px!important so pinned rows align with grouped rows and clear the left accent bar', () => {
    const targetSel = 'html[data-ag-cs-style][data-ag-cs-sidebar="on"] [data-testid="conversation-row-sidebar"]';
    const flatRules = [...flatStyleCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const baseRowRule = flatRules.find((m) => m[1].trim() === targetSel && m[2].includes('padding-block:4px!important'));
    assert.ok(baseRowRule, `flattened CSS must contain base sidebar row rule for ${targetSel}`);
    const decls = baseRowRule[2];
    assert.ok(
      decls.includes('padding-left:30px!important'),
      `base sidebar row rule must enforce padding-left:30px!important to align px-2 pinned rows with pl-[30px] normal rows: ${decls}`
    );
    assert.equal(
      /(?:^|;)padding(?:-right|-inline)?\s*:/.test(decls),
      false,
      `base sidebar row rule must not use padding/padding-right/padding-inline shorthand that could clobber host pr-2 or trigger CSSOM bugs: ${decls}`
    );

    // Compact sidebar mode must keep inheriting padding-left:30px without resetting horizontal padding
    const compactSel = 'html[data-ag-cs-style][data-ag-cs-sidebar="on"][data-ag-cs-sidebar-compact="on"] [data-testid="conversation-row-sidebar"]';
    const compactRowRule = flatRules.find((m) => m[1].trim() === compactSel);
    assert.ok(compactRowRule, `flattened CSS must retain compact sidebar row rule for ${compactSel}`);
    assert.equal(
      /padding-left\s*:/.test(compactRowRule[2]),
      false,
      `compact sidebar row rule must inherit padding-left:30px!important without overriding it: ${compactRowRule[2]}`
    );

    // Top sidebar nav buttons and project headers must NEVER receive padding-left:30px!important
    const pl30Rules = flatRules.filter((m) => m[2].includes('padding-left:30px!important'));
    assert.equal(pl30Rules.length, 1, `expected exactly 1 padding-left:30px!important rule, got ${pl30Rules.length}`);
    assert.equal(pl30Rules[0][1].trim(), targetSel);
    for (const excluded of ['new-conversation-button', 'automations-button', 'project-header']) {
      assert.equal(
        pl30Rules[0][1].includes(excluded),
        false,
        `padding-left:30px!important must never target ${excluded}`
      );
    }
  });

  test('Wave P3-B: overview-panel frosted-glass GPU layer decoupling & Top expensive selector pruning (0 :has, 0 steps, 100% ASCII)', () => {
    // 1) 100% ASCII, 0 :has(, 0 steps(
    assert.equal(Array.from(styleCss).some((ch) => ch.charCodeAt(0) > 127), false, 'style.css must remain 100% ASCII');
    assert.equal(styleCss.includes(':has('), false, 'style.css must contain 0 :has(');
    assert.equal(styleCss.includes('steps('), false, 'style.css must contain 0 steps(');
    assert.equal(flatStyleCss.includes('steps('), false, 'flattened style.css must contain 0 steps(');

    // 2) overview-panel shell decouples backdrop-filter onto static ::before compositor layer while preserving blur(16px) saturate(140%) & ag-ov-br
    const ovShellLine = styleCss.split('\n').find((l) => l.includes('& [data-ag-cs-overview-shell="1"]{')) || '';
    assert.ok(ovShellLine.includes('isolation:isolate;contain:layout style;'), 'overview-shell must isolate stacking context and layout/style containment');
    assert.equal(ovShellLine.includes('position:relative'), false, 'overview-shell must never force position:relative (keeps host fixed positioning)');

    const ovDecoupleLine = styleCss
      .split('\n')
      .find((l) => l.includes(':is([data-ag-cs-overview-shell="1"],.animate-overview-panel){background:0 0!important;backdrop-filter:none!important;')) || '';
    assert.ok(ovDecoupleLine, 'style.css must strip backdrop-filter from overview shell container itself');
    assert.ok(
      ovDecoupleLine.includes('backdrop-filter:none!important;isolation:isolate;'),
      'overview shell and .animate-overview-panel must set isolation:isolate so ::before z-index:-1 cannot bleed into parent stacking context'
    );
    assert.ok(
      ovDecoupleLine.includes('&::before{content:"";position:absolute;inset:0;z-index:-1;border-radius:inherit;pointer-events:none;contain:layout style paint;transform:translateZ(0);') &&
        ovDecoupleLine.includes('backdrop-filter:blur(16px) saturate(140%)!important'),
      'overview shell must host static blur(16px) saturate(140%) on isolated GPU ::before layer'
    );

    // Prism mirror ::before must exclude overview shell so it never collides with the decoupled frosted-glass ::before layer
    const mirrorLine = styleCss.split('\n').find((l) => l.includes('[data-ag-cs-prism-mirror="1"]:not([data-ag-cs-prism-cv="1"])')) || '';
    assert.ok(
      mirrorLine.includes(':not([data-ag-cs-overview-shell="1"]):not(.animate-overview-panel)::before'),
      'prism mirror ::before fallback must exclude overview-shell and .animate-overview-panel'
    );

    // Light theme & running overview shell must route background-color / background-image onto ::before
    const ovLightLine = styleCss
      .split('\n')
      .find((l) => l.includes(':is([data-ag-cs-overview-shell="1"],.animate-overview-panel){background:0 0!important;&::before{background-color:var(--ag-cs-menu-bg-l')) || '';
    assert.ok(ovLightLine, 'light theme must route overview shell background onto decoupled ::before layer');
    assert.ok(
      styleCss.includes('& [data-ag-cs-overview-shell="1"][data-ag-overview-running="1"]::before,'),
      'light running overview shell glow must paint onto decoupled ::before layer'
    );

    // Performance / motion="off" blur degradation must cover decoupled ::before layers
    const perfDegradeLine = styleCss.split('\n').find((l) => l.includes(':is([data-ag-cs-perf-mode="performance"],[data-ag-cs-motion="off"])')) || '';
    assert.ok(
      perfDegradeLine.includes(':is([data-ag-cs-overview-shell="1"],.animate-overview-panel)::before{backdrop-filter:none!important}'),
      'performance/motion="off" blur suppression must also target decoupled overview ::before layers'
    );

    // Inner overview panel & running rows isolate layout/style containment and GPU-promote pulse/spinner indicators
    const ovPanelLine = styleCss.split('\n').find((l) => l.includes('& [data-testid="overview-panel"]{')) || '';
    const ovRowLine = styleCss.split('\n').find((l) => l.includes('& :is([data-testid^="overview-panel-row-"],[data-testid="subagent-node"],[data-testid="artifact-row"]){')) || '';
    const ovRunLine = styleCss.split('\n').find((l) => l.includes('& :is([data-testid="subagent-node"],[data-testid="running-row"],[data-testid="background-task-row"])[data-ag-sub-running="1"]{')) || '';
    assert.ok(ovPanelLine.includes('contain:layout style;'), 'overview-panel must set contain:layout style');
    assert.ok(ovPanelLine.includes('.divide-y>div:not([hidden])~div:not([hidden])'), 'overview-panel divider must avoid universal rightmost :not([hidden])');
    assert.ok(ovRowLine.includes('contain:layout style;'), 'overview rows must set contain:layout style');
    assert.ok(ovRunLine.includes('contain:layout style;') && ovRunLine.includes('contain:paint;transform:translateZ(0);'), 'running rows must isolate layout/style and GPU-promote pulse bar');

    // 3) Top expensive rules pruned cleanly without regressing exemptions
    const homeChildLine = styleCss.split('\n').find((l) => l.includes('.agy-home>div:not([data-plugin-theme-wallpaper]):not(.ag-cs-ripple-host)')) || '';
    assert.ok(homeChildLine, 'L200 must narrow .agy-home>* to .agy-home>div:not(...)');
    const toolGroupLine = styleCss.split('\n').find((l) => l.includes('[data-testid="tool-group-collapsible"],[data-testid="worked-for-collapsible"])+div{')) || '';
    assert.ok(toolGroupLine.includes('&>:is(span,div){font-size:12.5px!important;line-height:18px!important}'), 'L253 must narrow descendant :is(span,div) to direct child &>:is(span,div)');
    assert.equal(styleCss.includes(':not([class*="ag-cs-"])'), false, 'L765 must replace expensive [class*="ag-cs-"] substring scan with zero-universal :not(:where(#ag-cs-settings-sec :is(input,select,textarea)))');
    assert.ok(styleCss.includes(':not(:where(#ag-cs-settings-sec :is(input,select,textarea)))'), 'L765 must exempt settings section via zero-specificity :where(#ag-cs-settings-sec :is(input,select,textarea)) without universal *');
  });

  test('PR #150: classic obsidian home restores obsidian background and hides host wallpaper without :has() or universal rules', () => {
    assert.equal(styleCss.includes(':has('), false, 'style.css must contain 0 :has(');
    assert.equal(/&/.test(flatStyleCss), false, 'flattened style.css must expand all nested & cleanly');

    const prefix = 'html[data-ag-cs-style][data-ag-cs-palette=obsidian][data-ag-cs-home=classic]:not([data-ag-prism-wallpaper=on])';
    const bgSel = `${prefix}>body:not([data-has-browser-hole=true]):not([data-has-drawer-browser-hole=true]) .agy-home:not([data-has-browser-hole=true])`;
    const wpSel = `${prefix} .agy-home>:is([data-plugin-theme-wallpaper="home"],img[data-testid=plugin-theme-home-wallpaper])`;
    assert.ok(flatStyleCss.includes('.agy-home>div:not([data-plugin-theme-wallpaper])'), 'wallpaper wrappers stay below foreground content');

    const flatRules = [...flatStyleCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const bgRule = flatRules.find((m) => m[1].trim() === bgSel);
    const wpRule = flatRules.find((m) => m[1].trim() === wpSel);

    assert.ok(bgRule, `flattened CSS must contain obsidian classic home background restore rule: ${bgSel}`);
    assert.ok(bgRule[2].includes('background-color:var(--_cv)!important'), `expected background-color:var(--_cv)!important, got ${bgRule[2]}`);
    assert.ok(wpRule, `flattened CSS must contain host home wallpaper hide rule: ${wpSel}`);
    assert.ok(wpRule[2].includes('display:none!important'), `expected display:none!important, got ${wpRule[2]}`);
    assert.equal(bgSel.includes('*') || wpSel.includes('*'), false, 'PR #150 rules must never introduce universal * selectors');
  });

  test('Sidebar status-loading-spinner rotation regression: explicit 0% rotate(0deg) keyframe and no conflicting translateZ(0)', () => {
    const rawKf = extractKeyframesBody(styleCss, 'ag-cs-orbit-spin');
    const flatKf = extractKeyframesBody(flatStyleCss, 'ag-cs-orbit-spin');
    assert.ok(rawKf, 'style.css must define @keyframes ag-cs-orbit-spin');
    assert.ok(flatKf, 'flattened style.css must preserve @keyframes ag-cs-orbit-spin');
    assert.ok(
      /(?:0%|from)\s*\{\s*transform\s*:\s*rotate\(0(?:deg)?\)\s*;?\s*\}/.test(rawKf) &&
        /(?:100%|to)\s*\{\s*transform\s*:\s*rotate\(360deg\)\s*;?\s*\}/.test(rawKf),
      `ag-cs-orbit-spin must explicitly interpolate rotate(0deg) -> rotate(360deg) to prevent 0deg==360deg matrix deadlock: ${rawKf}`
    );
    assert.ok(
      /(?:0%|from)\{transform:rotate\(0(?:deg)?\)\}/.test(flatKf) && /(?:100%|to)\{transform:rotate\(360deg\)\}/.test(flatKf),
      `flattened ag-cs-orbit-spin must keep explicit 0% -> to rotation frames: ${flatKf}`
    );

    const flatRules = [...flatStyleCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const beforeRule = flatRules.find(
      (m) => m[1].trim() === 'html[data-ag-cs-style] [data-testid="status-loading-spinner"]::before'
    );
    const dotRule = flatRules.find(
      (m) => m[1].trim() === 'html[data-ag-cs-style] [data-testid="status-loading-spinner"] [data-agent-state-dot]:first-child'
    );
    assert.ok(beforeRule, 'flattened CSS must define status-loading-spinner::before rule');
    assert.ok(dotRule, 'flattened CSS must define status-loading-spinner [data-agent-state-dot]:first-child rule');

    assert.equal(
      /transform\s*:\s*translateZ\(0\)/i.test(beforeRule[2]),
      false,
      `status-loading-spinner::before must not declare conflicting transform:translateZ(0): ${beforeRule[2]}`
    );
    assert.equal(
      /transform\s*:\s*translateZ\(0\)/i.test(dotRule[2]),
      false,
      `status-loading-spinner dot must not declare conflicting transform:translateZ(0): ${dotRule[2]}`
    );
    assert.ok(
      beforeRule[2].includes('animation:ag-cs-orbit-spin 2.4s linear infinite'),
      `status-loading-spinner::before must keep smooth linear infinite spin animation: ${beforeRule[2]}`
    );
    assert.ok(
      dotRule[2].includes('animation:ag-st-p 2.2s ease-in-out infinite!important'),
      `status-loading-spinner dot must keep smooth ease-in-out pulse animation: ${dotRule[2]}`
    );
  });

  test('PR #183 lite: sidebar background running rows drop row wash & left bar while selected running rows keep dark/light highlight and spinner stays alive', () => {
    assert.equal(styleCss.includes(':has('), false, 'style.css must contain 0 :has()');
    assert.equal(styleCss.includes('ag-cs-row-breathe'), false, 'style.css must not introduce ag-cs-row-breathe keyframe');
    for (const [, body] of styleCss.matchAll(/@keyframes\s+[\w-]+\s*\{([^}]*(?:\{[^}]*\}[^}]*)*)\}/g)) {
      assert.equal(/box-shadow\s*:/.test(body), false, `no @keyframes may animate non-composited box-shadow: ${body}`);
    }

    // Keep #101 ignore-rm guard & default-mode live win-blur behavior intact (decoupled onto data-ag-cs-blur-p="1")
    assert.ok(styleCss.includes(':root:not([data-ag-cs-ignore-rm="1"])'), 'reduced-motion rule must preserve #101 :root:not([data-ag-cs-ignore-rm="1"]) guard');
    assert.ok(
      styleCss.includes('html[data-ag-cs-style][data-ag-cs-blur-p="1"]{'),
      'win-blur pause must bind strictly to decoupled data-ag-cs-blur-p="1" (only set in performance/eco) so default mode keeps running indicators alive with 0 Blink recalc'
    );

    const flatRules = [...flatStyleCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const splitTopSels = (s) => {
      const out = [];
      let p = 0;
      let b = 0;
      let st = 0;
      for (let i = 0; i < s.length; i += 1) {
        const ch = s[i];
        if (ch === '(') p += 1;
        else if (ch === ')') p = Math.max(0, p - 1);
        else if (ch === '[') b += 1;
        else if (ch === ']') b = Math.max(0, b - 1);
        else if (ch === ',' && p === 0 && b === 0) {
          out.push(s.slice(st, i).trim());
          st = i + 1;
        }
      }
      out.push(s.slice(st).trim());
      return out.filter(Boolean);
    };
    const isSidebarRowSel = (sel) => sel.includes('conversation-row-sidebar') || sel.includes('agy-sidebar-row');
    const isRunningRule = (rule) =>
      splitTopSels(rule[1]).some((sel) => isSidebarRowSel(sel) && sel.includes('[data-ag-cs-row-running="1"]'));

    // 1) Unselected background running rows must NOT receive background-image wash or left ::before/::after/border-left bar
    const unselectedRunningRules = flatRules.filter(
      (rule) =>
        isRunningRule(rule) &&
        splitTopSels(rule[1]).some((sel) => isSidebarRowSel(sel) && sel.includes('[data-ag-cs-row-running="1"]') && !sel.includes('[data-selected="true"]'))
    );
    assert.ok(unselectedRunningRules.length > 0, 'flattened CSS must retain foreground running row text clarity rules');
    for (const [fullRule, sel, body] of unselectedRunningRules) {
      // Exclude motion/reduced-motion animation:none rules; inspect visual paint rules only
      if (/animation\s*:\s*none|animation-play-state\s*:\s*paused/.test(body)) continue;
      assert.equal(
        /background-image\s*:|border-left\s*:/.test(body),
        false,
        `unselected background running row rule must not apply gradient wash or border-left (${sel}): ${fullRule}`
      );
      assert.equal(
        splitTopSels(sel).some((p) => isSidebarRowSel(p) && p.includes('[data-ag-cs-row-running="1"]') && !p.includes('[data-selected="true"]') && /::(?:before|after)/.test(p)),
        false,
        `unselected background running row must not get ::before/::after bar (${sel}): ${fullRule}`
      );
    }

    // 2) Selected running rows preserve dark & light gradient wash, highlight border, and left --_rb bar
    const darkSelectedRun = flatRules.find(
      ([, sel, body]) =>
        sel.trim() === 'html[data-ag-cs-style][data-ag-cs-sidebar="on"] :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row)[data-ag-cs-row-running="1"][data-selected="true"]' &&
        body.includes('var(--ag-cs-run-wash)')
    );
    assert.ok(darkSelectedRun, 'dark/base selected running row must retain radial-gradient + var(--ag-cs-run-wash) and highlight box-shadow');
    assert.ok(darkSelectedRun[2].includes('radial-gradient(58% 130% at 0% 50%') && darkSelectedRun[2].includes('box-shadow:inset 0 1px 0 rgba(255,255,255,.18)'), darkSelectedRun[0]);

    const darkSelectedRunBar = flatRules.find(
      ([, sel]) =>
        sel.trim() === 'html[data-ag-cs-style][data-ag-cs-sidebar="on"] :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row)[data-ag-cs-row-running="1"][data-selected="true"]::before'
    );
    assert.ok(darkSelectedRunBar, 'selected running row must retain left ::before rainbow bar');
    assert.ok(darkSelectedRunBar[2].includes('background:var(--_rb)'), darkSelectedRunBar[0]);

    const lightSelectedRun = flatRules.find(
      ([, sel, body]) =>
        sel.trim() === 'html[data-ag-cs-style][data-ag-cs-theme="light"] :is([data-testid="conversation-row-sidebar"],.agy-sidebar-row)[data-selected="true"][data-ag-cs-row-running="1"]' &&
        body.includes('var(--ag-cs-run-wash)')
    );
    assert.ok(lightSelectedRun, 'light selected running row must retain radial-gradient + var(--ag-cs-run-wash) and highlight box-shadow');
    assert.ok(lightSelectedRun[2].includes('radial-gradient(54% 130% at 0% 50%') && lightSelectedRun[2].includes('box-shadow:inset 0 1px 0 #FFF'), lightSelectedRun[0]);

    // 3) Spinner animations remain intact for background & selected running rows
    const spinnerBefore = flatRules.find(([, sel]) => sel.trim() === 'html[data-ag-cs-style] [data-testid="status-loading-spinner"]::before');
    assert.ok(spinnerBefore && spinnerBefore[2].includes('animation:ag-cs-orbit-spin 2.4s linear infinite'), 'status-loading-spinner::before must keep active spin animation');
  });

  test('MRI Top 3 & PR #193 CSS decoupling: 0 universal * selectors in style.css & inline-diff, 0 data-ag-cs-win-blur/resizing root selectors, leaf data-ag-cs-rz contract', () => {
    const inlineDiffMod = require(path.join(ROOT, 'vendor', 'inline-diff', 'inline-diff-client.js'));

    // 1) Strictly 0 universal * selectors across flattened style.css rules (excluding [attr*=] substrings)
    const flatRules = [...flatStyleCss.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const uniRules = [];
    for (const [, sel] of flatRules) {
      const cleaned = sel.replace(/\[[^\]]*\*[^\]]*\]/g, '');
      if (cleaned.includes('*')) uniRules.push(sel.trim());
    }
    assert.deepEqual(uniRules, [], `flattened style.css must contain strictly 0 universal * selectors, found: ${uniRules.join(' | ')}`);

    // .no-transitions session-switch freeze preserves explicit tag list without *
    assert.ok(
      styleCss.includes('html[data-ag-cs-style]:not(#_) :is(.no-transitions,.no-transitions :is(div,span,p,a,button,svg,path,circle,section,article,aside,header,footer,main,nav,ul,ol,li,pre,code,input,textarea,select,label,img,canvas,table,tr,td,th,kbd)){transition:none!important;animation:none!important}'),
      'style.css .no-transitions freeze must enumerate explicit tags with 0 universal *'
    );

    // 2) PR #193 CSS decoupling contracts in style.css
    assert.equal(styleCss.includes('data-ag-cs-win-blur'), false, 'style.css must contain 0 data-ag-cs-win-blur selectors');
    assert.equal(styleCss.includes('data-ag-cs-resizing'), false, 'style.css must contain 0 data-ag-cs-resizing selectors');
    assert.ok(
      flatStyleCss.includes('html[data-ag-cs-style][data-ag-cs-blur-p="1"] [data-testid="status-loading-spinner"]::before'),
      'flattened style.css must pause performance-mode animations via decoupled data-ag-cs-blur-p="1"'
    );
    assert.ok(
      flatStyleCss.includes('html[data-ag-cs-style] [data-ag-cs-rz="1"]{transition:none!important}'),
      'flattened style.css must freeze resize transitions via direct leaf [data-ag-cs-rz="1"] selector'
    );

    // 3) inline-diff CSS hygiene: 0 :has(, 0 universal *, 0 non-ASCII, 0 data-ag-cs-win-blur
    assert.equal(inlineDiffMod.INLINE_DIFF_CSS.includes(':has('), false, 'INLINE_DIFF_CSS must have 0 :has(');
    assert.equal(Array.from(inlineDiffMod.INLINE_DIFF_CSS).some((ch) => ch.charCodeAt(0) > 127), false, 'INLINE_DIFF_CSS must be 100% ASCII');
    assert.equal(inlineDiffMod.INLINE_DIFF_CSS.includes('data-ag-cs-win-blur'), false, 'INLINE_DIFF_CSS must use decoupled data-ag-cs-blur-p="1"');
    assert.equal(
      inlineDiffMod.INLINE_DIFF_CSS.replace(/\[[^\]]*\*[^\]]*\]/g, '').includes('*'),
      false,
      'INLINE_DIFF_CSS must contain 0 universal * selectors'
    );
  });
});

describe("css-flatten-and-dom-bus", () => {
  // Wave 3A 综合单测：编译期 CSS 扁平化 (#102) + 共享 DOM 总线 dom-bus.js + 无损 performanceMode (8 语种)
  // + Blink CSS 降载 / Issue #97 模型名弹性宽度 + PR #103 微优化 + 完整 Teardown

  const require = createRequire(import.meta.url);
  const ROOT = path.resolve(import.meta.dirname, '..');

  const cdp = require(path.join(ROOT, 'cdp.js'));
  const cssFlatten = require(path.join(ROOT, 'src', 'compiler', 'css-flatten.cjs'));
  const cssPack = require(path.join(ROOT, 'src', 'compiler', 'css-pack.cjs'));
  const domBusMod = require(path.join(ROOT, 'src', 'runtime', 'dom-bus.js'));
  const settingsPanel = require(path.join(ROOT, 'src/frontend/settings-panel.js'));
  const i18nLocales = require(path.join(ROOT, 'src/frontend/i18n-locales.js'));
  const i18nCore = require(path.join(ROOT, 'src/frontend/i18n-core.js'));

  const CANONICAL_4_LOCALES = ['zh-CN', 'en', 'ja', 'de'];
  const NON_CJK_LOCALES = ['en', 'de'];
  const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
  const FORBIDDEN_TERM_RE = /八方旅人|octopath/i;

  function createMockHostEnv() {
    const attrs = new Map();
    const dataset = {};
    const html = {
      nodeType: 1,
      tagName: 'HTML',
      dataset,
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'data-ag-cs-perf-mode') dataset.agCsPerfMode = String(v);
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'data-ag-cs-perf-mode') delete dataset.agCsPerfMode;
      },
    };
    const winListeners = [];
    const winEvents = [];
    const observers = [];
    class MockMutationObserver {
      constructor(cb) {
        this.cb = cb;
        this.connected = false;
        this.target = null;
        this.opts = null;
        observers.push(this);
      }
      observe(target, opts) {
        this.connected = true;
        this.target = target;
        this.opts = opts;
      }
      disconnect() {
        this.connected = false;
      }
      emit(records) {
        if (this.connected) this.cb(records);
      }
    }
    const win = {
      document: null,
      MutationObserver: MockMutationObserver,
      addEventListener(type, fn, opts) {
        winListeners.push({ type, fn, opts, active: true });
      },
      removeEventListener(type, fn, opts) {
        for (const rec of winListeners) {
          if (rec.active && rec.type === type && rec.fn === fn && Boolean(rec.opts?.capture ?? rec.opts) === Boolean(opts?.capture ?? opts)) {
            rec.active = false;
          }
        }
      },
      dispatchEvent(ev) {
        winEvents.push(ev);
        for (const rec of winListeners) {
          if (rec.active && rec.type === ev.type) rec.fn(ev);
        }
        return true;
      },
    };
    const doc = {
      documentElement: html,
      body: { nodeType: 1, tagName: 'BODY' },
      defaultView: win,
    };
    win.document = doc;
    return { doc, win, html, winListeners, winEvents, observers };
  }

  test('Compile-time css-flatten.cjs: semantic equivalence across @media/@supports/@container/@keyframes/@font-face, &, :is(), strings, attrs, and url()', () => {
    const { flattenNestedCss } = cssFlatten;

    // 1) Declarations with var() inside shorthands survive verbatim
    assert.equal(
      flattenNestedCss('html[x]{& .a{border:1px solid var(--c);background:var(--bg) center/cover no-repeat;}}'),
      'html[x] .a{border:1px solid var(--c);background:var(--bg) center/cover no-repeat;}'
    );

    // 2) Parent list splitting preserves specificity; mixed specificity falls back to :is()
    assert.equal(
      flattenNestedCss('.a,.b{&:hover{color:red}> .k{x:1}.p &{y:2}}'),
      '.a:hover,.b:hover{color:red;}\n.a > .k,.b > .k{x:1;}\n.p .a,.p .b{y:2;}'
    );
    assert.equal(
      flattenNestedCss('.a,#b{& .c{color:red}}'),
      ':is(.a,#b) .c{color:red;}'
    );

    // 3) & in middle of compound or after ancestor uses :is(parent) for complex parent
    assert.equal(
      flattenNestedCss('html[x] .q{.y&{a:1}.z &{b:2}&.w{c:3}}'),
      '.y:is(html[x] .q){a:1;}\n.z :is(html[x] .q){b:2;}\nhtml[x] .q.w{c:3;}'
    );

    // 4) Interleaved CSSNestedDeclarations + nested @media/@supports/@container preserve order
    assert.equal(
      flattenNestedCss('.a{color:red;@media (min-width:600px){&:hover{b:1}c:2}@supports (display:grid){& .g{display:grid}}@container (width > 300px){& .c{gap:4px}}d:3}'),
      '.a{color:red;}\n@media (min-width:600px){.a:hover{b:1;}\n.a{c:2;}}\n@supports (display:grid){.a .g{display:grid;}}\n@container (width > 300px){.a .c{gap:4px;}}\n.a{d:3;}'
    );

    // 5) @keyframes, @font-face, @property copied verbatim without mangling
    const atVerbatim =
      '@font-face{font-family:"PrismTest";src:url("https://example.com/a;b{c}.woff2") format("woff2");}' +
      '@property --_fa{syntax:"<angle>";inherits:false;initial-value:0deg;}' +
      '@keyframes k{0%{opacity:0}to{opacity:1}}';
    assert.equal(
      flattenNestedCss(atVerbatim),
      '@font-face{font-family:"PrismTest";src:url("https://example.com/a;b{c}.woff2") format("woff2");}\n' +
        '@property --_fa{syntax:"<angle>";inherits:false;initial-value:0deg;}\n' +
        '@keyframes k{0%{opacity:0}to{opacity:1}}'
    );

    // 6) Protect :not(:is(...)), forgiving vendor :is(), quoted strings, attribute selectors, comments & url()
    const guarded =
      '/* { fake } & */html[x] .card{&:not(:is(.a,.b)){display:block;}' +
      '& [data-x=":is(p,q)&{;}"]{content:"& { ; }";background:url(https://cdn.example/x;y&z.png);}' +
      '& :is(.ok,::-moz-bad){opacity:.5;}}';
    const flatGuarded = flattenNestedCss(guarded);
    assert.ok(flatGuarded.includes('html[x] .card:not(:is(.a,.b)){display:block;}'));
    assert.ok(flatGuarded.includes('html[x] .card [data-x=":is(p,q)&{;}"]{content:"& { ; }";background:url(https://cdn.example/x;y&z.png);}'));
    assert.ok(flatGuarded.includes('html[x] .card :is(.ok,::-moz-bad){opacity:.5;}'), 'forgiving :is() with vendor pseudo must not expand');

    // 6b) computeSelectorSpecificity handles :is([a],[b]) & :where([a]) without double-counting, and foldDescendantList preserves cascade order across interleaved specificities
    assert.equal(cssFlatten.computeSelectorSpecificity(':is([data-a="1"],[data-b="2"])'), 1000);
    assert.equal(cssFlatten.computeSelectorSpecificity(':where([data-a="1"],[data-b="2"])'), 0);
    const cascadeCss = '.box{& .a{color:red}& #mid{color:blue}& .b{color:green}}';
    const flatCascade = flattenNestedCss(cascadeCss);
    assert.ok(flatCascade.indexOf('.box .a') < flatCascade.indexOf('.box #mid') && flatCascade.indexOf('.box #mid') < flatCascade.indexOf('.box .b'), 'Interleaved specificities must preserve source cascade order');

    // 7) Real repository style.css compile-time flattening via packCssJsExpr: single-block flat CSS, 0 bucket markers, 0 bare &, smaller LZSS than bucketed
    const rawStyleCss = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    const minStyleCss = cssPack.minifyCss(rawStyleCss);
    const flatMinExpected = cssPack.minifyCss(cssFlatten.flattenNestedCss(minStyleCss));
    const packedExpr = cssPack.packCssJsExpr(minStyleCss);
    const legacyBucketedExpr = cssPack.packCssJsExpr(minStyleCss, { bucketize: true });
    const unpackedCss = vm.runInNewContext(packedExpr);
    assert.equal(unpackedCss, flatMinExpected, 'Default packCssJsExpr must unpack to exact single-block flattened CSS without rule reordering');
    assert.equal(unpackedCss.includes('/*@ag:'), false, 'Single-block packed CSS must contain 0 /*@ag: bucket markers');
    assert.ok(
      Buffer.byteLength(packedExpr, 'utf8') < Buffer.byteLength(legacyBucketedExpr, 'utf8'),
      `Single-block LZSS (${Buffer.byteLength(packedExpr, 'utf8')} B) must beat legacy bucketed LZSS (${Buffer.byteLength(legacyBucketedExpr, 'utf8')} B)`
    );
    assert.equal((unpackedCss.match(/(?<!["'=\w])&(?![\w])/g) || []).length, 0, 'Compiled Ch1 CSS must have 0 residual & nesting');
    assert.ok(unpackedCss.includes('html[data-ag-cs-style]'), 'Flattened CSS must retain root scope selectors');
    assert.ok(unpackedCss.includes('div[role="dialog"]') && unpackedCss.includes('#ag-cs-settings-sec'), 'Single-block CSS must always ship nested dialog & settings rules unconditionally');
    assert.ok(unpackedCss.includes('@keyframes ag-cs-orbit-spin'), 'Flattened CSS must preserve @keyframes verbatim');
    assert.ok(unpackedCss.includes('@property --ag-origin-x'), 'Flattened CSS must preserve @property verbatim');
    assert.ok(unpackedCss.includes('data-ag-cs-perf-mode="performance"'), 'Flattened CSS must include performance-mode blur degradation rules');
    assert.equal(unpackedCss.includes('data-ag-perf-busy="1"'), false, 'Flattened CSS must not strip overlay blur on transient data-ag-perf-busy');
  });

  test('dom-bus.js Read/Write Batcher: Proxy DOM asserts strict 0 Forced Reflow (all reads before any write) + key deduplication', () => {
    const { doc, win } = createMockHostEnv();
    const bus = domBusMod.createInstance(doc, win);
    const ops = [];
    let widthVal = 100;

    const target = { width: 100, dirty: false };
    const proxyEl = new Proxy(target, {
      get(obj, prop) {
        if (prop === 'offsetHeight' || prop === 'clientWidth') {
          ops.push(`R:${String(prop)}`);
          return obj.width;
        }
        if (prop === 'setWidth') {
          return (v) => {
            ops.push(`W:width=${v}`);
            obj.width = v;
          };
        }
        return obj[prop];
      },
    });

    // Interleave measure / mutate / measure / mutate / duplicate key
    bus.measure('m1', () => { widthVal = proxyEl.offsetHeight; });
    bus.mutate('w1', () => { proxyEl.setWidth(widthVal + 1); }); // overwritten by same key 'w1'
    bus.measure('m2', () => { void proxyEl.clientWidth; });
    bus.mutate('w1', () => { proxyEl.setWidth(widthVal + 10); });
    bus.measure('m3', () => { void proxyEl.offsetHeight; });
    bus.mutate('w2', () => { proxyEl.setWidth(widthVal + 20); });

    bus.flushNow();

    assert.equal(ops.length, 5, 'Duplicate mutate key w1 must deduplicate (3 reads + 2 writes)');
    const firstWriteIdx = ops.findIndex((x) => x.startsWith('W:'));
    const lastReadIdx = ops.map((x) => x.startsWith('R:')).lastIndexOf(true);
    assert.ok(firstWriteIdx > lastReadIdx && lastReadIdx === 2, `0 Forced Reflow violated: ops=${JSON.stringify(ops)}`);
    assert.deepEqual(ops, ['R:offsetHeight', 'R:clientWidth', 'R:offsetHeight', 'W:width=110', 'W:width=120']);
    bus.dispose(doc, win);
  });

  test('dom-bus.js runChunked: slices work under < 4ms per slice budget and supports abort/dispose', async () => {
    const { doc, win } = createMockHostEnv();
    const bus = domBusMod.createInstance(doc, win);

    // Use deterministic items that burn ~1.2ms each so a 2.5ms budget must yield across multiple slices, each < 4ms
    const items = Array.from({ length: 12 }, (_, i) => i);
    const visited = [];
    const sliceDurations = [];
    let curSliceStart = performance.now();
    let lastSliceIdx = 0;

    // Measure actual runChunked slicing
    const res = await bus.runChunked(
      items,
      (x) => {
        visited.push(x);
        const t0 = performance.now();
        while (performance.now() - t0 < 0.7) {
          // busy work < 1ms per item
        }
        const elapsed = performance.now() - curSliceStart;
        if (elapsed > 1.8) {
          sliceDurations.push(elapsed);
          lastSliceIdx++;
        }
      },
      { budgetMs: 2.0 }
    );
    assert.equal(res.aborted, false);
    assert.equal(res.processed, 12);
    assert.equal(visited.length, 12);
    assert.ok(res.slices >= 2, `Expected multiple time slices for 12 items @ 2ms budget, got ${res.slices}`);
    assert.ok(lastSliceIdx >= 1 || res.slices >= 2);

    // Verify AbortSignal halts cleanly
    const ac = new AbortController();
    const seenAbort = [];
    const abortRes = await bus.runChunked(
      [1, 2, 3, 4, 5],
      (v) => {
        seenAbort.push(v);
        if (v === 2) ac.abort();
      },
      { budgetMs: 3.5, signal: ac.signal }
    );
    assert.equal(abortRes.aborted, true);
    assert.deepEqual(seenAbort, [1, 2]);

    bus.dispose(doc, win);
  });

  test('dom-bus.js Single Root Observer, streaming low-priority throttling (160-200ms), passive scroll/wheel busy pulse & 200ms release', async () => {
    const { doc, win, html, winListeners, observers } = createMockHostEnv();
    const bus = domBusMod.createInstance(doc, win);

    const highBatches = [];
    const lowBatches = [];
    const unsubHigh = bus.subscribe('high-sub', (m) => highBatches.push(m.length), {
      priority: 'high',
      observeOptions: { childList: true, subtree: true },
    });
    const unsubLow = bus.subscribe('low-sub', (m) => lowBatches.push(m.length), {
      priority: 'low',
      observeOptions: { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] },
    });

    // Single shared root MutationObserver
    assert.equal(observers.length, 2, 'Observer only re-created when merged observeOptions changed');
    assert.equal(observers[0].connected, false);
    assert.equal(observers[1].connected, true);

    // Passive scroll & wheel listeners attached with { capture: true, passive: true }
    const activeListeners = winListeners.filter((l) => l.active);
    assert.equal(activeListeners.length, 2);
    for (const l of activeListeners) {
      assert.ok(l.type === 'scroll' || l.type === 'wheel');
      assert.equal(l.opts?.passive, true, `${l.type} listener must be passive: true`);
      assert.equal(l.opts?.capture, true, `${l.type} listener must be capture: true`);
    }

    // Trigger scroll -> immediate in-memory isBusy()/isPerfBusy() without writing data-ag-perf-busy onto <html>
    win.dispatchEvent({ type: 'scroll' });
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false, 'Scroll busy must remain pure in-memory and never mutate <html> attribute');
    assert.equal(bus.isBusy(), true);
    assert.equal(bus.isPerfBusy(), true);
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(bus.isBusy(), true, 'Busy flag must remain held before 200ms idle');
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(bus.isBusy(), false, 'Busy flag must auto-release 200ms after scroll stops');
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false);

    // Streaming active -> sets in-memory busy, high-priority delivers synchronously, low-priority throttles (~180ms)
    bus.setStreaming(true);
    assert.equal(bus.isBusy(), true);
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false, 'Streaming busy must not mutate <html> data-ag-perf-busy');
    const rootMo = observers[observers.length - 1];
    rootMo.emit([{ type: 'childList' }]); // first low-priority executes (elapsed > waitMs since 0)
    const lowAfterFirst = lowBatches.length;
    rootMo.emit([{ type: 'childList' }, { type: 'childList' }]);
    rootMo.emit([{ type: 'childList' }]);
    assert.equal(highBatches.length, 3, 'High-priority subscriber must receive all 3 mutation batches immediately');
    assert.equal(lowBatches.length, lowAfterFirst, 'Low-priority subscriber must be throttled during AI streaming');
    await new Promise((r) => setTimeout(r, 220));
    assert.equal(lowBatches.length, lowAfterFirst + 1, 'Low-priority subscriber must flush coalesced batch after 160-200ms throttle');
    assert.equal(lowBatches[lowBatches.length - 1], 3, 'Coalesced low-priority batch must contain all 3 queued mutations');

    bus.setStreaming(false);
    assert.equal(bus.isBusy(), false, 'Clearing streaming releases in-memory busy state');
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false);

    // Unsubscribing all disconnects root observer
    unsubHigh();
    unsubLow();
    assert.equal(rootMo.connected, false, 'Root MO must disconnect when subscriber count drops to 0');

    bus.dispose(doc, win);
    assert.equal(winListeners.filter((l) => l.active).length, 0, 'dispose() must remove all scroll/wheel listeners');
  });

  test('Lossless performanceMode: schema aliases, __agPrismPerfCaps() caps, zero mutation of visual settings, 8-locale 0 CJK leak, settings UI & teardown', () => {
    // 1) Schema & aliases
    assert.equal(cdp.DEFAULT_CONFIG.performanceMode, 'balanced');
    assert.equal(cdp.validateConfigEntry('performanceMode', 'performance'), true);
    assert.equal(cdp.validateConfigEntry('performanceMode', 'balanced'), true);
    assert.equal(cdp.validateConfigEntry('performanceMode', 'quality'), true);
    assert.equal(cdp.validateConfigEntry('performanceMode', 'auto'), true);
    assert.equal(cdp.validateConfigEntry('performanceMode', 'eco'), true);
    assert.equal(cdp.validateConfigEntry('performanceMode', 'turbo-invalid'), false);
    assert.equal(cdp.reconcileConfigAliases({ performanceMode: 'auto' }).performanceMode, 'balanced');
    assert.equal(cdp.reconcileConfigAliases({ performanceMode: 'eco' }).performanceMode, 'performance');

    const exampleCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
    assert.equal(exampleCfg.performanceMode, 'balanced');

    // 2) Runtime lossless switching: never alters motionLevel / targetFps / homeRipple / convRipple / mascot
    const { doc, win, html } = createMockHostEnv();
    const bus = domBusMod.createInstance(doc, win);
    const userCfg = {
      motionLevel: 'ultra',
      targetFps: '180',
      homeRipple: true,
      convRipple: 'full',
      mascot: 'quad',
      performanceMode: 'balanced',
    };
    const snapshotBefore = JSON.stringify({
      motionLevel: userCfg.motionLevel,
      targetFps: userCfg.targetFps,
      homeRipple: userCfg.homeRipple,
      convRipple: userCfg.convRipple,
      mascot: userCfg.mascot,
    });

    bus.applyPerformanceMode('performance', doc, win);
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'performance');
    assert.equal(html.dataset.agCsPerfMode, 'performance');
    const perfCaps = bus.getPerfCaps(null, doc);
    assert.equal(perfCaps.mode, 'performance');
    assert.equal(perfCaps.maxFps, 60);
    assert.equal(perfCaps.disableHeavyBlur, true);
    assert.ok(perfCaps.maxDpr <= 1);

    bus.applyPerformanceMode('quality', doc, win);
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'quality');
    const qualCaps = bus.getPerfCaps(null, doc);
    assert.equal(qualCaps.mode, 'quality');
    assert.equal(qualCaps.maxFps, 0);
    assert.equal(qualCaps.disableHeavyBlur, false);
    assert.equal(qualCaps.maxDpr, 2);

    bus.applyPerformanceMode('auto', doc, win);
    assert.equal(html.getAttribute('data-ag-cs-perf-mode'), 'balanced');
    assert.equal(bus.getPerfCaps(null, doc).mode, 'balanced');

    assert.equal(
      JSON.stringify({
        motionLevel: userCfg.motionLevel,
        targetFps: userCfg.targetFps,
        homeRipple: userCfg.homeRipple,
        convRipple: userCfg.convRipple,
        mascot: userCfg.mascot,
      }),
      snapshotBefore,
      'Switching performanceMode must never mutate user visual preferences'
    );

    // 3) 4-locale i18n-locales completeness & 0 CJK leak in non-CJK locales
    const perfI18nKeys = [
      'setPerformanceModeTitle',
      'setPerformanceModeDesc',
      'optPerfPerformance',
      'optPerfBalanced',
      'optPerfQuality',
    ];
    for (const loc of CANONICAL_4_LOCALES) {
      const dict = i18nLocales.getUiStrings(loc);
      for (const k of perfI18nKeys) {
        assert.ok(typeof dict[k] === 'string' && dict[k].trim().length > 0, `${loc}.${k} missing`);
        assert.equal(FORBIDDEN_TERM_RE.test(dict[k]), false, `Forbidden term in ${loc}.${k}`);
        if (NON_CJK_LOCALES.includes(loc)) {
          assert.equal(CJK_RE.test(dict[k]), false, `CJK leak in ${loc}.${k}: "${dict[k]}"`);
        }
      }
    }

    // 4) Settings panel segmented selector updates ONLY performanceMode (never touches motion/fps/ripple/mascot)
    const { doc: sDoc } = createSettingsMiniDom();
    const sState = {
      ...settingsPanel.getDefaultSettingsPatch(),
      language: 'zh-CN',
      performanceMode: 'balanced',
      motionLevel: 'ultra',
      targetFps: '180',
      homeRipple: true,
      convRipple: 'medium',
      mascot: 'crab',
    };
    const savedKeys = [];
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevBus = globalThis.__agPrismDomBus;
    const sWin = { document: sDoc, __agPrismDomBus: domBusMod.createInstance(sDoc, null) };
    sDoc.defaultView = sWin;
    globalThis.document = sDoc;
    globalThis.window = sWin;
    globalThis.__agPrismDomBus = sWin.__agPrismDomBus;
    try {
      settingsPanel.mountOrSyncSettingsSection({
        version: cdp.PLUGIN_VERSION,
        lazyFold: false,
        getLang: () => sState.language,
        uiText: (l) => i18nLocales.getUiStrings(l),
        isZh: () => true,
        i18nCore,
        formatSettingsSummary: () => 'summary',
        resolveSettingRowActiveValue: (k) => sState[k],
        isSettingButtonMatch: (k, valJson, cur) => JSON.stringify(cur) === valJson,
        saveSetting: (k, v) => { sState[k] = v; savedKeys.push([k, v]); },
        saveSettingsBatch: (p) => Object.assign(sState, p),
        getThoughtTranslateMode: () => 'off',
        handledGroupClicks: new WeakSet(),
        runSettingsGroupGlide: () => {},
        runGuardedMut: (fn) => fn(),
      });
      const sec = sDoc.getElementById('ag-cs-settings-sec');
      const perfRow = sec.querySelector('[data-ag-cs-row="performanceMode"]');
      assert.ok(perfRow, 'Settings panel must mount performanceMode segmented row');
      const perfBtn = perfRow.querySelector('button[data-ag-cs-ext-perf="performance"]');
      assert.ok(perfBtn);
      perfBtn.click();
      assert.deepEqual(savedKeys, [['performanceMode', 'performance']]);
      assert.equal(sDoc.documentElement.getAttribute('data-ag-cs-perf-mode'), 'performance');
      assert.equal(sState.motionLevel, 'ultra');
      assert.equal(sState.targetFps, '180');
      assert.equal(sState.homeRipple, true);
      assert.equal(sState.convRipple, 'medium');
      assert.equal(sState.mascot, 'crab');
      sWin.__agPrismDomBus.dispose(sDoc, sWin);
    } finally {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      if (prevBus === undefined) delete globalThis.__agPrismDomBus; else globalThis.__agPrismDomBus = prevBus;
    }

    // 4b) applyPerformanceMode is idempotent and skips redundant attribute/dataset writes when unchanged
    {
      let setAttrCalls = 0;
      let datasetWrites = 0;
      let curAttr = null;
      let curDataset = undefined;
      const mockHtml = {
        dataset: Object.defineProperty({}, 'agCsPerfMode', {
          get: () => curDataset,
          set: (v) => { datasetWrites += 1; curDataset = v; },
        }),
        getAttribute: (k) => (k === 'data-ag-cs-perf-mode' ? curAttr : null),
        setAttribute: (k, v) => { if (k === 'data-ag-cs-perf-mode') { setAttrCalls += 1; curAttr = String(v); curDataset = String(v); } },
      };
      const mockDoc = { documentElement: mockHtml, hidden: false };
      const idempBus = domBusMod.createInstance(mockDoc, {});
      idempBus.applyPerformanceMode('balanced', mockDoc, {});
      assert.equal(setAttrCalls, 1);
      assert.equal(datasetWrites, 0, 'real-DOM dataset already synced by setAttribute must not be redundantly rewritten');
      idempBus.applyPerformanceMode('balanced', mockDoc, {});
      idempBus.applyPerformanceMode('balanced', mockDoc, {});
      assert.equal(setAttrCalls, 1, 'unchanged performanceMode must trigger 0 extra attribute writes');
      assert.equal(datasetWrites, 0);
      idempBus.dispose(mockDoc, {});
    }

    // 5) Full REMOVE_EXPRESSION teardown cleans __agPrismDomBus, __agPrismPerfCaps, data-ag-perf-busy, data-ag-cs-perf-mode & data-ag-cs-stream-active
    html.setAttribute('data-ag-perf-busy', '1');
    html.setAttribute('data-ag-cs-perf-mode', 'performance');
    html.setAttribute('data-ag-cs-stream-active', '1');
    const remDoc = {
      documentElement: html,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    let disposedFlag = false;
    const remWin = {
      document: remDoc,
      __agPrismDomBus: { dispose: () => { disposedFlag = true; bus.dispose(remDoc, remWin); } },
      __agPrismPerfCaps: bus.getPerfCaps,
    };
    remWin.window = remWin;
    remWin.globalThis = remWin;
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, remWin);
    assert.equal(disposedFlag, true, 'REMOVE_EXPRESSION must call __agPrismDomBus.dispose()');
    assert.equal(remWin.__agPrismDomBus, undefined);
    assert.equal(remWin.__agPrismPerfCaps, undefined);
    assert.equal(html.hasAttribute('data-ag-perf-busy'), false);
    assert.equal(html.hasAttribute('data-ag-cs-perf-mode'), false);
    assert.equal(html.hasAttribute('data-ag-cs-stream-active'), false);
  });

  test('Issue #97 flexible model selector width, Blink CSS pruning, scoped motion="off" (0 universal *), and PR #103 micro-optimizations', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    // Issue #97 problem 2: no hardcoded 164px or min(300px,100%) truncation on model selector trigger
    assert.equal(css.includes('max-width:164px'), false, 'model selector label must not be hardcoded to max-width:164px');
    assert.equal(css.includes('max-width:min(300px,100%)'), false, 'model selector wrapper must not be hardcoded to min(300px,100%)');
    assert.ok(
      css.includes('&>div:nth-child(1)>div.flex>div.flex>div.no-focus-agent-input{flex:0 1 auto !important;min-width:0 !important;max-width:100% !important;'),
      'model selector wrapper must flex to 100% available space'
    );
    assert.ok(
      css.includes('& [data-testid="model-selector-trigger"]>span:not(.ag-cs-model-glyph){flex:0 1 auto !important;max-width:100% !important;min-width:0 !important;overflow:hidden !important;text-overflow:ellipsis !important;'),
      'model selector text span must allow full width while keeping ellipsis shrink'
    );
    // Narrow collapse guard & v2.38 native model-selector-icon flex-shrink/mono filter still intact
    assert.ok(css.includes('&[data-t~="1"] [data-testid="model-selector-trigger"]>span:not(.ag-cs-model-glyph)'));
    assert.ok(css.includes('& [data-testid="model-selector-trigger"]>[data-testid="model-selector-icon"]{flex-shrink:0!important}'));
    assert.ok(css.includes('html[data-ag-cs-style][data-ag-cs-accent="mono"] [data-testid="model-selector-icon"]'));

    // Blink content-visibility legacy guards + bleed exemption + sticky-safe pre/turn exclusion (PR #138) + non-flickering performance/motion=off blur suppression
    const flatCss = cssFlatten.flattenNestedCss(css);
    assert.ok(css.includes('[data-testid="conversation-row-history"]:not([data-ag-cs-bleed="1"]){content-visibility:auto;contain-intrinsic-size:auto 44px;'));
    assert.equal(/\[data-markdown-root\]\s*pre[^\n{]*\{[^}]*content-visibility:\s*auto/.test(css), false, 'style.css must not apply content-visibility:auto on markdown pre blocks (preserves sticky headers)');
    assert.equal(/\[data-markdown-root\]\s*pre[^{]*\{[^}]*content-visibility:\s*auto/.test(flatCss), false, 'flattened CSS must not apply content-visibility:auto on markdown pre blocks');
    assert.equal(/div\.flex\.items-start[^\n{]*\{[^\n}]*content-visibility:\s*auto/.test(css), false, 'style.css must not apply content-visibility:auto on whole turn items');
    assert.equal(/div\.flex\.items-start(?::not\([^)]*\))*\{[^}]*content-visibility:\s*auto/.test(flatCss), false, 'flattened CSS must not apply content-visibility:auto directly on whole turn items');
    assert.ok(css.includes(':is([data-ag-cs-perf-mode="performance"],[data-ag-cs-motion="off"])'));
    assert.equal(css.includes('data-ag-perf-busy="1"'), false, 'style.css must not toggle backdrop-filter on transient perf-busy');
    assert.equal(css.includes('data-ag-cs-stream-active="1"'), false, 'style.css must not toggle backdrop-filter on transient stream-active');

    // ui-runtime.js motion="off" has ZERO universal * wildcard injection
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.equal(uiSrc.includes('& *::before,& *::after'), false, 'ui-runtime.js must not inject full-tree * wildcard CSS for motion="off"');
    assert.equal(domBusMod.MOTION_OFF_SCOPED_CSS.includes('*'), false, 'dom-bus MOTION_OFF_SCOPED_CSS must contain 0 universal * selectors');

    // PR #103 micro-optimizations wired cleanly
    const motionSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/motion-engine.js'), 'utf8');
    assert.ok(motionSrc.includes('ICON_HOST_SEL') && motionSrc.includes('findTarget(e.target,true)'));
    assert.ok(
      fs.statSync(path.join(ROOT, 'src/frontend/motion-engine.js')).size + fs.statSync(path.join(ROOT, 'src/frontend/animated-icons.js')).size < 35840
    );
    const omniSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'omni-viewer', 'omni-client.js'), 'utf8');
    assert.ok(omniSrc.includes('batchCache') && omniSrc.includes("addEventListener('scroll', onWindowBlurOrScroll, { capture: true, passive: true })"));
    assert.ok(uiSrc.includes('const isOwnPluginNode = (t, selfOnly) =>') && uiSrc.includes("D.getElementsByClassName('md-table-host')"));

    // Budgets check
    const ch1Bytes = Buffer.byteLength(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'auto' }, { noDiskCache: true }), 'utf8');
    const refBytes = Buffer.byteLength(cdp.buildConfigRefreshExpression({ performanceMode: 'performance' }), 'utf8');
    assert.ok(ch1Bytes < 390000, `Ch1 auto ${ch1Bytes} B must stay < 390,000 B`);
    assert.ok(refBytes < 4096, `configRefresh ${refBytes} B must stay < 4,096 B`);
  });

  test('Conversation viewport stability: bottom-16 content-visibility exemption & crab 75cqh bottom clearance parity', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    const flat = cssFlatten.flattenNestedCss(css);

    // 1) Remove sticky-breaking whole-turn & markdown pre content-visibility:auto (PR #138),
    //    while keeping expanded thinking/tool/step virtualization scoped outside bottom 16 turns (PR #127)
    //    so dynamic takeover/ask_question viewport height changes never trigger Chromium DisplayLock blanking.
    const turnCvAnchor =
      '[data-testid="conversation-view"] [data-testid="autoscroll-viewport"] .relative.flex.flex-col>div.flex.items-start:not(:nth-last-child(-n+16)):not([data-ag-cs-bleed="1"])';
    assert.equal(
      flat.includes(`html[data-ag-cs-style] ${turnCvAnchor}{content-visibility:auto`),
      false,
      'flattened CSS must not apply content-visibility:auto directly on whole turn rows'
    );
    assert.equal(
      flat.includes('[data-markdown-root] pre:not(:last-child):not([data-ag-cs-bleed="1"]){content-visibility:auto'),
      false,
      'flattened CSS must not apply content-visibility:auto on markdown pre blocks'
    );
    assert.equal(
      flat.includes(`html[data-ag-cs-style] ${turnCvAnchor} :is([data-testid="thinking-collapsible-trigger"],[data-testid="tool-group-collapsible"],[data-testid="worked-for-collapsible"])[aria-expanded="true"]+div:not([data-ag-cs-bleed="1"]){content-visibility:auto;contain-intrinsic-size:auto 140px`),
      false,
      'PR #279: flattened CSS must NOT apply estimated-size content-visibility:auto to active autoscroll thinking/tool bodies'
    );
    assert.equal(
      flat.includes(`html[data-ag-cs-style] ${turnCvAnchor} :is([data-testid="tool-group-collapsible"],[data-testid="worked-for-collapsible"])[aria-expanded="true"]+div:not([data-ag-cs-bleed="1"]) .flex.flex-col>div.flex.flex-row:not(:last-child):not([data-ag-cs-bleed="1"]){content-visibility:auto;contain-intrinsic-size:auto 26px`),
      false,
      'PR #279: flattened CSS must NOT apply estimated-size content-visibility:auto to active autoscroll tool-group step rows'
    );

    // 2) Eliminate double-counted native 48px spacer and recalibrate native 75cqh turn min-height under 76px crab clearance
    const crabNonChat = 'html[data-ag-cs-style][data-ag-cs-has-crab="1"]:not([data-ag-prism-mode="chat"])';
    assert.ok(
      flat.includes(`${crabNonChat} [data-testid="conversation-view"] [data-testid="autoscroll-viewport"] .relative.flex.flex-col+.h-px+div[style*="height"]{height:0 !important`),
      'flattened CSS must zero out duplicate native 48px bottom spacer when crab clearance is active'
    );
    assert.ok(
      flat.includes(`${crabNonChat} [data-testid="conversation-view"] [data-testid="autoscroll-viewport"] .relative.flex.flex-col>div.flex.items-start[style*="75cqh"]{min-height:max(0px,calc(75cqh - 77px)) !important`),
      'flattened CSS must recalibrate native 75cqh last-turn min-height to keep total footprint at 75cqh'
    );
  });

  test('Wave P3-B (Refs #151): two-tier top-level :is() expansion eliminates runtime universal-via-:is (230+ -> 0) with 0 static Ch1 bloat', () => {
    const { flattenNestedCss, expandTopLevelIsCss, classifySelectorSubject } = cssFlatten;

    // 1) classifySelectorSubject准确按 Blink RuleSet 桶归类
    assert.equal(classifySelectorSubject('html[x] #main'), 'id');
    assert.equal(classifySelectorSubject('html[x] .card:hover'), 'class');
    assert.equal(classifySelectorSubject('html[x] [data-testid="a"]::before'), 'attr');
    assert.equal(classifySelectorSubject('html[x] div:not(.a)'), 'tag');
    assert.equal(classifySelectorSubject('html[x] :is(.a,.b)'), 'universal-via-:is');
    assert.equal(classifySelectorSubject('html[x] .divide-y>:not([hidden])'), 'universal-other');

    // 2) css-flatten.cjs 升级能力：根前缀复杂分支、伪元素后置、嵌套 :is()、混合特异性、边界与安全保护
    assert.equal(
      flattenNestedCss('html[data-ag-cs-style]{& :is(.a .b,.c>.d){color:red}}', { expandTopLevelIs: true }),
      'html[data-ag-cs-style] .a .b,html[data-ag-cs-style] .c>.d{color:red;}'
    );
    assert.equal(
      flattenNestedCss('html[x]{& :is(.a,.b)::before{content:""}}', { expandTopLevelIs: true }),
      'html[x] .a::before,html[x] .b::before{content:"";}'
    );
    // 同权重保护（默认 expandMixedSpecificity=false 时不拆混杂权重，显式开启或 expandTopLevelIs:'all' 时展开）
    assert.equal(
      flattenNestedCss('html[x]{& :is(.a,div){color:red}}', { expandTopLevelIs: true }),
      'html[x] :is(.a,div){color:red;}'
    );
    assert.equal(
      flattenNestedCss('html[x]{& :is(.a,div){color:red}}', { expandTopLevelIs: true, expandMixedSpecificity: true }),
      'html[x] .a,html[x] div{color:red;}'
    );
    // 严格保护 :not(:is(...))、:where(...)、vendor 伪元素、祖先语义反转、引号/url/@keyframes 及上限 fail-open
    const guardedCss =
      'html[x] :not(:is(.a,.b)){opacity:1}' +
      'html[x] :where(.a,.b){opacity:1}' +
      'html[x] :is(.ok,::-moz-bad){opacity:.5}' +
      '.wrap :is(html[x] .inner,.plain){color:blue}' +
      'html[x] :is(.a::before,.b) span{display:block}' +
      'html[x] [data-v=":is(.a,.b)"]{content:":is(.x,.y)";background:url(https://ex.test/:is(a,b).png)}' +
      '@keyframes k{0%{opacity:0}to{opacity:1}}' +
      '@media (prefers-reduced-motion:reduce){html[x] :is(.p,.q){animation:none}}';
    const expandedGuarded = expandTopLevelIsCss(guardedCss);
    assert.ok(expandedGuarded.includes('html[x] :not(:is(.a,.b)){opacity:1}'), ':not(:is(...)) must stay intact');
    assert.ok(expandedGuarded.includes('html[x] :where(.a,.b){opacity:1}'), ':where(...) must stay intact');
    assert.ok(expandedGuarded.includes('html[x] :is(.ok,::-moz-bad){opacity:.5}'), 'vendor forgiving :is() must stay intact');
    assert.ok(expandedGuarded.includes('.wrap :is(html[x] .inner,.plain){color:blue}'), 'root-prefix ancestor inversion must never expand');
    assert.ok(expandedGuarded.includes('html[x] :is(.a::before,.b) span{display:block}'), 'pseudo-element followed by descendant must never expand');
    assert.ok(expandedGuarded.includes('[data-v=":is(.a,.b)"]{content:":is(.x,.y)";background:url(https://ex.test/:is(a,b).png)}'), 'attrs/strings/url must survive verbatim');
    assert.ok(expandedGuarded.includes('@keyframes k{0%{opacity:0}to{opacity:1}}'), '@keyframes must survive verbatim');
    assert.ok(expandedGuarded.includes('@media (prefers-reduced-motion:reduce){html[x] .p,html[x] .q{animation:none}}'), '@media nested subject :is() must expand');

    // 上限保护：超过 maxPerRule 安全回退原选择器，且 subjectOnly 下二次展开若已归入 class 桶则自动止步
    const overLimitRule = 'html[x] :is(.a,.b,.c){color:red}';
    assert.equal(expandTopLevelIsCss(overLimitRule, { maxPerRule: 2 }), overLimitRule, 'exceeding maxPerRule must fail-open to original prelude');
    const dualIsRule = 'html[x] :is(.a,.b):is(.c,.d){color:red}';
    assert.equal(
      expandTopLevelIsCss(dualIsRule, { maxPerRule: 2 }),
      'html[x] .a:is(.c,.d),html[x] .b:is(.c,.d){color:red}',
      'subjectOnly stops once each expanded branch has a class subject key'
    );

    // 3) 真实 Ch1 VM 沙盒验证：加载期一次性展开进 adoptedStyleSheets，universal-via-:is 降至 0，总 universal 降幅 >= 85%
    const flatMin = cssPack.minifyCss(flattenNestedCss(cdp.readCss()));
    const countBuckets = (css) => {
      const counts = { id: 0, class: 0, attr: 0, tag: 0, 'universal-via-:is': 0, 'universal-other': 0 };
      const walk = (src) => {
        for (const r of cssPack.splitTopLevelCssRules(src)) {
          const bIdx = r.indexOf('{');
          if (bIdx < 0) continue;
          const pre = r.slice(0, bIdx).trim();
          const body = r.slice(bIdx + 1, r.lastIndexOf('}'));
          if (pre.startsWith('@')) {
            if (/^@(?:media|supports|container|layer|starting-style|scope)\b/i.test(pre)) walk(body);
            continue;
          }
          let d = 0, q = '', st = 0;
          for (let i = 0; i <= pre.length; i++) {
            const c = pre[i] || ',';
            if (c === '\\') { i++; continue; }
            if (q) { if (c === q) q = ''; continue; }
            if (c === '"' || c === "'") { q = c; continue; }
            if (c === '(' || c === '[') d++;
            else if ((c === ')' || c === ']') && d) d--;
            else if (c === ',' && !d) {
              const sel = pre.slice(st, i).trim();
              if (sel) counts[classifySelectorSubject(sel)] += 1;
              st = i + 1;
            }
          }
        }
      };
      walk(css);
      counts.totalUniversal = counts['universal-via-:is'] + counts['universal-other'];
      return counts;
    };

    const staticBuckets = countBuckets(flatMin);
    assert.ok(staticBuckets['universal-via-:is'] >= 150, `Static flatMin keeps compact :is() (${staticBuckets['universal-via-:is']}) for 0 Ch1 bloat`);

    const exprAuto = cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: 'auto' }, { noDiskCache: true });
    assert.ok(Buffer.byteLength(exprAuto, 'utf8') <= 389200, `Ch1[auto] (${Buffer.byteLength(exprAuto, 'utf8')} B) must stay <= 389,200 B`);

    const sheets = [];
    class MockCSSStyleSheet { replaceSync(txt) { this.cssText = txt; } }
    const styleById = new Map();
    const mkNode = (tag) => {
      const attrs = new Map();
      return {
        tagName: tag.toUpperCase(), textContent: '', parentNode: null, lastElementChild: null,
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        hasAttribute: (k) => attrs.has(k),
        removeAttribute: (k) => attrs.delete(k),
        appendChild(ch) { if (ch.id) styleById.set(ch.id, ch); ch.parentNode = this; this.lastElementChild = ch; return ch; },
        remove() {},
      };
    };
    const html = mkNode('html'), head = mkNode('head'), body = mkNode('body');
    body.classList = { contains: (c) => c === 'monaco-workbench' };
    const doc = {
      documentElement: html, head, body, title: 'Antigravity', readyState: 'complete',
      adoptedStyleSheets: sheets,
      createElement: (t) => mkNode(t),
      getElementById: (id) => styleById.get(id) || null,
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {},
    };
    const codeHashMatch = exprAuto.match(/codeHash==?"([a-f0-9]+)"/);
    const sandbox = {
      document: doc, location: { href: 'vscode-file://vscode-app/workbench.html' },
      CSSStyleSheet: MockCSSStyleSheet,
      addEventListener() {}, removeEventListener() {},
      setTimeout, clearTimeout, performance,
      __agPrism: {
        version: cdp.PLUGIN_VERSION,
        codeHash: codeHashMatch ? codeHashMatch[1] : '',
        refreshConfig() {},
        getState: () => ({ cfg: cdp.DEFAULT_CONFIG }),
      },
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInNewContext(exprAuto, sandbox);

    assert.equal(doc.adoptedStyleSheets.length, 1, 'Ch1 must mount exactly 1 adoptedStyleSheet');
    const runtimeCss = doc.adoptedStyleSheets[0].cssText;
    assert.equal(runtimeCss, expandTopLevelIsCss(flatMin), 'Runtime adopted CSS must match expandTopLevelIsCss(flatMin) byte-for-byte');
    const runtimeBuckets = countBuckets(runtimeCss);
    assert.equal(runtimeBuckets['universal-via-:is'], 0, `Runtime universal-via-:is must drop to 0, got ${runtimeBuckets['universal-via-:is']}`);
    const dropRatio = 1 - runtimeBuckets.totalUniversal / staticBuckets.totalUniversal;
    assert.ok(
      dropRatio >= 0.85,
      `Runtime total universal_rules_ must drop >= 85% (${staticBuckets.totalUniversal} -> ${runtimeBuckets.totalUniversal}, ${(dropRatio * 100).toFixed(2)}%)`
    );
    assert.equal(runtimeCss.includes(':has('), false, 'Runtime expanded CSS must contain 0 :has(');
    assert.equal(runtimeCss.includes('steps('), false, 'Runtime expanded CSS must contain 0 steps(');
  });
});

describe("sidebar-hover-cascade-and-css-flatten", () => {
  const require = createRequire(import.meta.url);
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const ROOT = path.resolve(__dirname, '..');
  const cdp = require('../cdp.js');

  test('ui-runtime isolates sidebar hover mutations (0 sync/icon cascade), detects stop-button SVGs, guards flattenCss on CSS Nesting, throttles wakeWinBlur, and avoids 5s darkAura poll drift', () => {
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    let moCb = null;
    let pollCb = null;
    let timerSeq = 1;
    const timers = new Map();
    let blurTimerCreations = 0;
    let now = 2000;
    let hasFocusVal = true;
    const winListeners = new Map();
    let styleRewrites = 0;

    function mkNode(tag, attrs = {}) {
      const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      const children = [];
      const node = {
        nodeType: 1, tagName: String(tag).toUpperCase(), parentElement: null, parentNode: null,
        children, childNodes: children, isConnected: true, hidden: false, style: { setProperty() {}, removeProperty() {} },
        get firstElementChild() { return children[0] || null; },
        get lastElementChild() { return children[children.length - 1] || null; },
        get className() { return attrMap.get('class') || ''; },
        set className(v) { attrMap.set('class', String(v || '')); },
        get id() { return attrMap.get('id') || ''; },
        set id(v) { attrMap.set('id', String(v || '')); },
        classList: {
          contains: (c) => (attrMap.get('class') || '').split(/\s+/).includes(c),
          add() {}, remove() {},
        },
        getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
        setAttribute(k, v) { attrMap.set(k, String(v)); },
        hasAttribute: (k) => attrMap.has(k),
        removeAttribute(k) { attrMap.delete(k); },
        appendChild(c) { c.parentElement = c.parentNode = this; children.push(c); return c; },
        removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = c.parentNode = null; return c; },
        matches(sel) {
          return sel.split(',').some((p) => {
            const s = p.trim();
            if (s === 'aside') return this.tagName === 'ASIDE';
            if (s === 'button') return this.tagName === 'BUTTON';
            if (s === 'svg') return this.tagName === 'SVG';
            if (s.startsWith('.')) return this.classList.contains(s.slice(1));
            const tidM = s.match(/\[data-testid="([^"]+)"\]/);
            if (tidM) return this.getAttribute('data-testid') === tidM[1];
            return false;
          });
        },
        closest(sel) {
          let cur = this;
          while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentElement; }
          return null;
        },
        querySelector(sel) {
          for (const c of children) {
            if (c.matches?.(sel)) return c;
            const hit = c.querySelector?.(sel);
            if (hit) return hit;
          }
          return null;
        },
        querySelectorAll(sel) {
          const out = [];
          const walk = (el) => {
            for (const c of el.children) {
              if (c.matches?.(sel)) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
        contains(other) {
          let cur = other;
          while (cur) { if (cur === this) return true; cur = cur.parentElement; }
          return false;
        },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 32, right: 240, bottom: 32 }),
      };
      return node;
    }

    const html = mkNode('html', { 'data-ag-cs-style': '1' });
    const body = mkNode('body');
    const aside = mkNode('aside');
    const row = mkNode('div', { 'data-testid': 'conversation-row-sidebar' });
    aside.appendChild(row);
    body.appendChild(aside);
    const divSidebar = mkNode('div', { 'data-testid': 'sidebar-split' });
    const divRow = mkNode('div', { 'data-testid': 'conversation-row-sidebar' });
    divSidebar.appendChild(divRow);
    body.appendChild(divSidebar);
    html.appendChild(body);

    let rawCss = 'html[data-ag-cs-style]{& .a{color:red;}}';
    const prismStyleEl = {
      id: 'ag-prism-css',
      attrs: new Map([['data-ag-cs-css-hash', 'h1']]),
      sheet: { cssRules: [{ type: 1, selectorText: 'html[data-ag-cs-style]', style: { cssText: '' }, cssRules: [] }] },
      get textContent() { return rawCss; },
      set textContent(v) { styleRewrites += 1; rawCss = String(v); },
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
    };

    let opticsRefreshes = 0;
    const rafs = [];
    const doc = {
      documentElement: html, body, head: mkNode('head'), hidden: false,
      hasFocus: () => hasFocusVal,
      getElementById: (id) => (id === 'ag-prism-css' ? prismStyleEl : null),
      createElement: (t) => mkNode(t),
      querySelector: (s) => html.querySelector(s),
      querySelectorAll: (s) => html.querySelectorAll(s),
      addEventListener() {}, removeEventListener() {},
    };
    const sb = {
      document: doc, location: { pathname: '/' }, navigator: { language: 'en' }, devicePixelRatio: 1,
      CSS: { supports: (q) => q === 'selector(&)' },
      performance: { now: () => now },
      requestAnimationFrame: (fn) => { rafs.push(fn); return rafs.length; },
      cancelAnimationFrame() {},
      setTimeout(fn, ms = 0) {
        const id = timerSeq++;
        if (ms === 1200) blurTimerCreations += 1;
        timers.set(id, { fn, ms });
        return id;
      },
      clearTimeout(id) { timers.delete(id); },
      setInterval(fn) { pollCb = fn; return 1; },
      clearInterval() {},
      MutationObserver: class { constructor(cb) { moCb = cb; } observe() {} disconnect() {} },
      ResizeObserver: class { observe() {} disconnect() {} },
      matchMedia: () => ({ matches: false }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      addEventListener(t, fn) { if (!winListeners.has(t)) winListeners.set(t, new Set()); winListeners.get(t).add(fn); },
      removeEventListener(t, fn) { winListeners.get(t)?.delete(fn); },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      __agAnimatedIcons: { renderIcon: () => '<svg></svg>' },
      __agPrismConvAura: {
        createController: () => ({
          prime() {}, sync() {}, wake() {}, triggerStart() {}, triggerError() {}, setActiveView() {},
          refreshTheme() { opticsRefreshes += 1; },
          getState: () => ({}),
          destroy() {},
        }),
      },
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, Promise, RegExp, JSON,
    };
    sb.window = sb; sb.globalThis = sb;
    vm.runInNewContext(uiSrc, sb);
    sb.__agCsUiMain({ motionLevel: 'ultra', sidebarRestyle: true, homeLayout: 'off', homeRipple: false, darkAura: 'vivid', darkAuraStyle: 'neon' });

    // 0) Red-Team Hardening #1: flattenMainStyleSheet() skips BOTH startup and hot-sync flattenCss() when CSS.supports('selector(&)') is true
    assert.equal(styleRewrites, 0, 'startup must skip flattenMainStyleSheet when CSS Nesting is natively supported');
    sb.__agPrism.flattenCss();
    assert.equal(styleRewrites, 0, 'hot-sync W.__agPrism.flattenCss() must also early-return when CSS Nesting is natively supported');

    // 0b) Red-Team Hardening #3: 5s poll expectedThemeKey includes darkAura & darkAuraStyle (0 spurious theme refreshes)
    assert.equal(html.getAttribute('data-ag-cs-dark-aura'), 'vivid');
    assert.equal(html.getAttribute('data-ag-cs-dark-aura-style'), 'neon');
    const opticsBeforePoll = opticsRefreshes;
    assert.equal(typeof pollCb, 'function', '5s poll timer must be registered');
    pollCb();
    pollCb();
    assert.equal(opticsRefreshes, opticsBeforePoll, '5s poll must NOT spuriously refresh optics when darkAura/darkAuraStyle is unchanged');

    // 1) 20 sidebar hover button (with SVG, in both <aside> and non-<aside> <div> wrappers) -> 0 runSync & 0 iconIncrementalRuns
    const perf0 = sb.__agPrism.getState().perf;
    for (let i = 0; i < 20; i++) {
      const targetRow = i % 2 === 0 ? row : divRow;
      const hoverBtn = mkNode('button', { class: 'hover-act' });
      hoverBtn.appendChild(mkNode('svg', { class: 'lucide lucide-ellipsis' }));
      targetRow.appendChild(hoverBtn);
      moCb([{ type: 'childList', target: targetRow, addedNodes: [hoverBtn], removedNodes: [] }]);
      targetRow.removeChild(hoverBtn);
      moCb([{ type: 'childList', target: targetRow, addedNodes: [], removedNodes: [hoverBtn] }]);
    }
    while (rafs.length) { now += 16; rafs.shift()(now); }
    const perf1 = sb.__agPrism.getState().perf;
    assert.equal(perf1.syncCount, perf0.syncCount, 'Sidebar hover button add/remove must trigger 0 runSync calls');
    assert.equal(perf1.iconIncrementalRuns, perf0.iconIncrementalRuns, 'Sidebar hover button must trigger 0 iconIncrementalRuns');

    // 1b) Red-Team Hardening #2: Stop button SVG (.lucide-square / .lucide-circle-stop) inside sidebar row MUST trigger runSync
    const stopBtn = mkNode('button', { class: 'stop-act' });
    stopBtn.appendChild(mkNode('svg', { class: 'lucide lucide-square' }));
    row.appendChild(stopBtn);
    moCb([{ type: 'childList', target: row, addedNodes: [stopBtn], removedNodes: [] }]);
    while (rafs.length) { now += 16; rafs.shift()(now); }
    const perfAfterSquare = sb.__agPrism.getState().perf;
    assert.ok(perfAfterSquare.syncCount > perf1.syncCount, '.lucide-square stop button inside sidebar row must schedule sidebar sync');

    const circleStopSvg = mkNode('svg', { class: 'lucide lucide-circle-stop' });
    Object.defineProperty(circleStopSvg, 'className', { get: () => ({ baseVal: 'lucide lucide-circle-stop' }) });
    divRow.appendChild(circleStopSvg);
    moCb([{ type: 'childList', target: divRow, addedNodes: [circleStopSvg], removedNodes: [] }]);
    while (rafs.length) { now += 16; rafs.shift()(now); }
    const perfAfterCircleStop = sb.__agPrism.getState().perf;
    assert.ok(perfAfterCircleStop.syncCount > perfAfterSquare.syncCount, 'SVGAnimatedString .lucide-circle-stop inside sidebar row must schedule sidebar sync');

    // 2) Unfocused pointermove wakes BLUR_ATTR in 0ms and throttles rapid re-arms within 400ms
    hasFocusVal = false;
    blurTimerCreations = 0;
    for (const fn of winListeners.get('blur') || []) fn();
    assert.equal(blurTimerCreations, 1);
    for (const [id, t] of [...timers.entries()]) { if (t.ms === 1200) { timers.delete(id); t.fn(); } }
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), '1');

    blurTimerCreations = 0;
    const pmFns = [...(winListeners.get('pointermove') || [])];
    for (const fn of pmFns) fn({ clientX: 10, clientY: 10 });
    assert.equal(html.getAttribute('data-ag-cs-win-blur'), null, 'First pointermove must wake blur attr in 0ms');
    assert.equal(blurTimerCreations, 1, 'First wake re-arms 1 blur timer');

    for (let i = 0; i < 30; i++) {
      now += 6;
      for (const fn of pmFns) fn({ clientX: 10 + i, clientY: 20 + i });
    }
    assert.equal(blurTimerCreations, 1, 'Rapid pointermove within 400ms must throttle blur timer re-arms');
    sb.__agPrism.destroy();
  });

  test('style.css excludes hover-card-popup from backdrop-filter and enforces Light Mode contrast & mascot clearance', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(
      css.includes('.agy-overlay:not([data-hover-card-popup]):not([data-testid="model-selector-panel"]),.surface-glass:not([data-hover-card-popup]),'),
      'style.css must exclude [data-hover-card-popup] from backdrop-filter on both .agy-overlay and .surface-glass'
    );
    assert.ok(css.includes('padding-bottom:76px !important;'), 'conversation viewport must reserve 76px bottom clearance for dual mascots');
    assert.equal(css.includes('padding-bottom:72px !important;'), false, 'studio home must keep native bottom spacing above toolbar');
    assert.ok(css.includes('--muted-foreground:#4B5B73 !important;'), 'Crystal light muted foreground must meet WCAG AA contrast');
    assert.ok(css.includes('--muted-foreground:#574F45 !important;'), 'Alabaster light muted foreground must meet WCAG AA contrast');
  });

  test('PR #76 real sidebar-split, 2-level Base UI HoverCard portal isolation', async () => {
    function mkEl(tag, attrs = {}) {
      const a = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
      const ch = [];
      const el = {
        nodeType: 1, tagName: String(tag).toUpperCase(), parentElement: null, parentNode: null,
        children: ch, childNodes: ch, isConnected: true, hidden: false, style: { setProperty() {}, removeProperty() {} },
        get firstElementChild() { return ch.find((n) => n.nodeType === 1) || null; },
        get lastElementChild() { for (let i = ch.length - 1; i >= 0; i--) if (ch[i].nodeType === 1) return ch[i]; return null; },
        get nextElementSibling() {
          const p = this.parentElement;
          if (!p) return null;
          const idx = p.children.indexOf(this);
          return idx >= 0 ? p.children.slice(idx + 1).find((n) => n.nodeType === 1) || null : null;
        },
        get className() { return a.get('class') || ''; },
        set className(v) { a.set('class', String(v || '')); },
        get id() { return a.get('id') || ''; },
        set id(v) { a.set('id', String(v || '')); },
        get textContent() { return ch.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join(''); },
        set textContent(v) { ch.length = 0; if (v) ch.push({ nodeType: 3, nodeValue: String(v), parentElement: this, parentNode: this, isConnected: true }); },
        classList: { contains: (c) => (a.get('class') || '').split(/\s+/).includes(c), add() {}, remove() {} },
        getAttribute: (k) => (a.has(k) ? a.get(k) : null),
        setAttribute(k, v) { a.set(k, String(v)); },
        hasAttribute: (k) => a.has(k),
        removeAttribute(k) { a.delete(k); },
        appendChild(c) { c.parentElement = c.parentNode = this; ch.push(c); return c; },
        removeChild(c) { const i = ch.indexOf(c); if (i >= 0) ch.splice(i, 1); c.parentElement = c.parentNode = null; return c; },
        remove() { this.parentElement?.removeChild(this); this.isConnected = false; },
        matches(sel) {
          return String(sel).split(',').some((raw) => {
            const s = raw.trim();
            if (s === '[data-testid="sidebar-split"]>div:first-child') {
              return this.tagName === 'DIV' && this.parentElement?.getAttribute?.('data-testid') === 'sidebar-split' && this.parentElement.children[0] === this;
            }
            if (s === 'aside') return this.tagName === 'ASIDE';
            if (s === 'button') return this.tagName === 'BUTTON';
            if (s === 'svg') return this.tagName === 'SVG';
            if (s === '[data-hover-card-popup]') return this.hasAttribute('data-hover-card-popup');
            const tidM = s.match(/^\[data-testid="([^"]+)"\]$/);
            if (tidM) return this.getAttribute('data-testid') === tidM[1];
            const clsM = s.match(/^\.([a-zA-Z0-9_-]+)$/);
            if (clsM) return this.classList.contains(clsM[1]);
            return false;
          });
        },
        closest(sel) { let cur = this; while (cur) { if (cur.matches?.(sel)) return cur; cur = cur.parentElement; } return null; },
        querySelector(sel) {
          for (const c of ch) {
            if (c.nodeType !== 1) continue;
            if (c.matches?.(sel)) return c;
            const hit = c.querySelector?.(sel);
            if (hit) return hit;
          }
          return null;
        },
        querySelectorAll(sel) {
          const out = [];
          const walk = (n) => {
            for (const c of n.children || []) {
              if (c.nodeType !== 1) continue;
              if (c.matches?.(sel)) out.push(c);
              walk(c);
            }
          };
          walk(this);
          return out;
        },
        contains(o) { let cur = o; while (cur) { if (cur === this) return true; cur = cur.parentElement; } return false; },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 32, right: 240, bottom: 32 }),
      };
      return el;
    }

    function mkTwoLevelHoverCard(text = 'Updated 2 days ago', withFocusGuard = false) {
      const portal = mkEl('div', { 'data-base-ui-portal': '' });
      if (withFocusGuard) portal.appendChild(mkEl('span', { 'data-floating-ui-focus-guard': '' }));
      const pos = mkEl('div', { role: 'presentation' });
      const popup = mkEl('div', { 'data-hover-card-popup': '', class: 'agy-overlay surface-glass' });
      const span = mkEl('span');
      span.textContent = text;
      popup.appendChild(span);
      pos.appendChild(popup);
      portal.appendChild(pos);
      return { portal, pos, popup, span };
    }

    // 1) prism-rim-canvas: clears lit rim once on entering real sidebar-split>div:first-child, then schedules 0 rAFs even after markDirty()
    {
      const rimSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'), 'utf8');
      let now = 1000, rafSeq = 1, rafCalls = 0, strokes = 0, clears = 0;
      const rafs = new Map();
      const html = mkEl('html', { 'data-ag-cs-motion': 'ultra', 'data-ag-cs-ambient': '100' });
      const body = mkEl('body');
      const split = mkEl('div', { 'data-testid': 'sidebar-split' });
      const sbPane = mkEl('div');
      const projHdr = mkEl('button', { 'data-testid': 'project-header' });
      const convRow = mkEl('div', { 'data-testid': 'conversation-row-sidebar' });
      sbPane.appendChild(projHdr);
      sbPane.appendChild(convRow);
      split.appendChild(sbPane);
      const compBox = mkEl('div', { 'data-ag-cs-prism-box': '1', class: 'surface-composer-card' });
      compBox.getBoundingClientRect = () => ({ left: 320, top: 600, width: 600, height: 80, right: 920, bottom: 680 });
      body.appendChild(split);
      body.appendChild(compBox);
      html.appendChild(body);
      const hc = mkTwoLevelHoverCard();
      body.appendChild(hc.portal);

      const mkCtx = () => ({
        save() {}, restore() {}, translate() {}, clip() {}, beginPath() {}, roundRect() {},
        clearRect() { clears++; }, stroke() { strokes++; }, fillRect() {},
        createRadialGradient: () => ({ addColorStop() {} }),
        createLinearGradient: () => ({ addColorStop() {} }),
      });
      const doc = {
        documentElement: html, body, hidden: false,
        createElement(t) {
          const n = mkEl(t);
          if (t === 'canvas') { n.width = 0; n.height = 0; n.getContext = () => mkCtx(); }
          return n;
        },
        querySelector: (s) => html.querySelector(s),
        querySelectorAll: (s) => (s === '[data-ag-cs-prism-box="1"]' ? [compBox] : html.querySelectorAll(s)),
        getElementById: () => null,
        addEventListener() {}, removeEventListener() {},
      };
      const sb = {
        document: doc, devicePixelRatio: 1, performance: { now: () => now },
        requestAnimationFrame(cb) { rafCalls++; const id = rafSeq++; rafs.set(id, cb); return id; },
        cancelAnimationFrame(id) { rafs.delete(id); },
        setTimeout: () => 1, clearTimeout() {},
        getComputedStyle: () => ({ borderTopLeftRadius: '12px' }),
        addEventListener() {}, removeEventListener() {},
        Map, Set, Array, Object, Math, Number, String, Boolean, RegExp,
      };
      sb.window = sb; sb.globalThis = sb;
      vm.runInNewContext(rimSrc, sb);
      const ctl = sb.__agPrismRimCanvas.createPrismRimCanvasController({
        isDestroyed: () => false, isDarkTheme: () => true, motionReduced: () => false,
        getMinFrameGapMs: () => 0, getAmbientIntensity: () => 1, getAccentTone: () => 'follow',
        canMountRealCanvas: () => true, setAttrIfChanged: (e, k, v) => e.setAttribute(k, v),
        runGuardedMut: (fn) => fn(), getActiveCrystalTrack: () => null,
      });
      const flushRafs = () => { const list = [...rafs.values()]; rafs.clear(); for (const fn of list) { now += 16; fn(now); } };

      ctl.onPointerMove({ clientX: 420, clientY: 630, target: compBox });
      flushRafs();
      assert.ok(strokes > 0, 'Composer rim should draw when pointer is over composer');

      const rafBeforeEnter = rafCalls;
      ctl.onPointerMove({ clientX: 120, clientY: 220, target: projHdr });
      assert.equal(rafCalls - rafBeforeEnter, 1, 'Entering sidebar with lit rim should schedule 1 clear rAF');
      flushRafs();
      assert.equal(ctl.getLastPointerPos().x, -9999);

      ctl.markDirty();
      const rafAfterClear = rafCalls, strokesAfterClear = strokes, clearsAfterClear = clears;
      const targets = [sbPane, projHdr, convRow, hc.popup];
      for (let i = 0; i < 16; i++) {
        ctl.onPointerMove({ clientX: 100 + i, clientY: 160 + i * 20, target: targets[i % targets.length] });
      }
      assert.equal(rafCalls, rafAfterClear, 'Sidebar & HoverCard pointermoves must schedule 0 rAFs even when dirty');
      assert.equal(strokes, strokesAfterClear, 'Sidebar & HoverCard pointermoves must execute 0 strokes');
      assert.equal(clears, clearsAfterClear, 'Sidebar & HoverCard pointermoves must execute 0 clearRects');
      ctl.teardown();
    }

    // 2) ui-runtime: 2-level Base UI HoverCard portals, data-state/class/aria-expanded flips, and sibling hover buttons trigger 0 runSync
    {
      const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
      let moCb = null, now = 2000;
      const html = mkEl('html', { 'data-ag-cs-style': '1' });
      const body = mkEl('body');
      const split = mkEl('div', { 'data-testid': 'sidebar-split' });
      const sbPane = mkEl('div');
      const projHdr = mkEl('button', { 'data-testid': 'project-header' });
      const convList = mkEl('div', { 'data-testid': 'conversation-list-sidebar' });
      const rowWrap = mkEl('div', { class: 'group relative' });
      const rowEl = mkEl('button', { 'data-testid': 'conversation-row-sidebar', 'data-selected': 'false' });
      rowWrap.appendChild(rowEl);
      convList.appendChild(rowWrap);
      sbPane.appendChild(projHdr);
      sbPane.appendChild(convList);
      split.appendChild(sbPane);
      body.appendChild(split);
      html.appendChild(body);
      const rafs = [];
      const doc = {
        documentElement: html, body, head: mkEl('head'), hidden: false,
        hasFocus: () => true, getElementById: () => null,
        createElement: (t) => mkEl(t),
        querySelector: (s) => html.querySelector(s),
        querySelectorAll: (s) => html.querySelectorAll(s),
        addEventListener() {}, removeEventListener() {},
      };
      const sb = {
        document: doc, location: { pathname: '/' }, navigator: { language: 'en' }, devicePixelRatio: 1,
        CSS: { supports: () => true }, performance: { now: () => now },
        requestAnimationFrame: (fn) => { rafs.push(fn); return rafs.length; },
        cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
        MutationObserver: class { constructor(cb) { moCb = cb; } observe() {} disconnect() {} },
        ResizeObserver: class { observe() {} disconnect() {} },
        matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ getPropertyValue: () => '' }),
        addEventListener() {}, removeEventListener() {},
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        __agAnimatedIcons: { renderIcon: () => '<svg></svg>' },
        Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean, Date, Promise, RegExp, JSON,
      };
      sb.window = sb; sb.globalThis = sb;
      vm.runInNewContext(uiSrc, sb);
      sb.__agCsUiMain({ motionLevel: 'ultra', sidebarRestyle: true, homeLayout: 'off', homeRipple: false });

      const p0 = sb.__agPrism.getState().perf;
      for (let i = 0; i < 10; i++) {
        const hc = mkTwoLevelHoverCard(`Updated ${i}d ago`, i % 2 === 1);
        body.appendChild(hc.portal);
        moCb([{ type: 'childList', target: body, addedNodes: [hc.portal], removedNodes: [] }]);
        body.removeChild(hc.portal);
        moCb([{ type: 'childList', target: body, addedNodes: [], removedNodes: [hc.portal] }]);

        rowEl.setAttribute('data-state', i % 2 === 0 ? 'open' : 'closed');
        moCb([
          { type: 'attributes', attributeName: 'data-state', target: rowEl },
          { type: 'attributes', attributeName: 'aria-expanded', target: rowEl },
          { type: 'attributes', attributeName: 'class', target: rowEl },
        ]);

        const actBtn = mkEl('button');
        actBtn.appendChild(mkEl('svg'));
        const host = i % 2 === 0 ? projHdr : rowWrap;
        host.appendChild(actBtn);
        moCb([{ type: 'childList', target: host, addedNodes: [actBtn], removedNodes: [] }]);
        host.removeChild(actBtn);
        moCb([{ type: 'childList', target: host, addedNodes: [], removedNodes: [actBtn] }]);
      }
      while (rafs.length) { now += 16; rafs.shift()(now); }
      const p1 = sb.__agPrism.getState().perf;
      assert.equal(p1.syncCount, p0.syncCount, 'HoverCard portals, data-state flips, and sibling hover buttons must trigger 0 runSync calls');
      assert.equal(p1.iconIncrementalRuns, p0.iconIncrementalRuns, 'HoverCard portals and sibling hover buttons must trigger 0 iconIncrementalRuns');

      rowEl.setAttribute('data-selected', 'true');
      moCb([{ type: 'attributes', attributeName: 'data-selected', target: rowEl }]);
      while (rafs.length) { now += 16; rafs.shift()(now); }
      assert.ok(sb.__agPrism.getState().perf.syncCount > p1.syncCount, 'Real data-selected change must still sync');
      sb.__agPrism.destroy();
    }

    // 3) telemetry-bar.js & effort-slider slider-coexist: clean sidebar/HoverCard isolation
    {
      const telMod = require(path.join(ROOT, 'vendor/pulse-dashboard/telemetry-bar.js'));
      const html = mkEl('html'), body = mkEl('body');
      const split = mkEl('div', { 'data-testid': 'sidebar-split' });
      const sbPane = mkEl('div');
      const projHdr = mkEl('button', { 'data-testid': 'project-header' });
      const convRow = mkEl('div', { 'data-testid': 'conversation-row-sidebar' });
      sbPane.appendChild(projHdr); sbPane.appendChild(convRow); split.appendChild(sbPane);
      body.appendChild(split); html.appendChild(body);
      let qsaCount = 0;
      const doc = {
        documentElement: html, body, head: mkEl('head'), hidden: false,
        getElementById: () => null, createElement: (t) => mkEl(t),
        querySelector: (s) => html.querySelector(s),
        querySelectorAll: (s) => { qsaCount++; return html.querySelectorAll(s); },
        addEventListener() {}, removeEventListener() {},
      };
      let busUnsub = false;
      const busSubs = [];
      const sb = {
        document: doc, location: { href: 'http://localhost/', pathname: '/' },
        __agPrismDomBus: {
          subscribe(name, cb, opts) { busSubs.push({ name, cb, opts }); return () => { busUnsub = true; }; },
        },
        addEventListener() {}, removeEventListener() {},
      };
      const ctl = telMod.createTelemetryController({ win: sb, doc });
      ctl.sync({ telemetryModule: 'auto' });
      assert.equal(busSubs.length, 1, 'telemetry-bar must subscribe to shared __agPrismDomBus instead of spawning a raw observer when bus exists');
      assert.equal(busSubs[0].opts?.throttleMs, 250);
      const hc = mkTwoLevelHoverCard('Updated 2 days ago', true);
      const q0 = qsaCount;
      busSubs[0].cb();
      assert.equal(qsaCount, q0, 'telemetry-bar onDomActivity without expanded context trigger must perform 0 querySelectorAll calls');
      ctl.destroy();
      assert.equal(busUnsub, true, 'telemetry-bar destroy must unsubscribe from __agPrismDomBus');

      const slSrc = fs.readFileSync(path.join(ROOT, 'vendor/effort-slider/slider-coexist.js'), 'utf8');
      let slMoCb = null;
      const slSb = {
        document: doc,
        MutationObserver: class { constructor(cb) { slMoCb = cb; } observe() {} disconnect() {} takeRecords() { return []; } },
        AntigravityCodexEffortSlider: {
          installCodexEffortSlider({ MutationObserver: MO }) {
            const o = new MO(() => {});
            o.observe(doc.body, { childList: true, subtree: true });
            return { stop() { o.disconnect(); }, rescan() {}, setRememberEffort() {} };
          },
        },
        setTimeout: () => 1, clearTimeout() {},
        Map, Set, WeakMap, Array, Object, Math, Number, String, Boolean, Date, RegExp, JSON,
      };
      slSb.window = slSb; slSb.globalThis = slSb;
      vm.runInNewContext(slSrc, slSb);
      const slCtl = slSb.__agPrismEffortSlider.createEffortSliderController({ window: slSb, document: doc });
      slCtl.sync({ effortSliderModule: 'on' });
      assert.ok(slMoCb, 'slider-coexist must attach throttled MutationObserver');
      const st0 = slCtl.getState().perfStats;
      slMoCb([{ type: 'childList', target: body, addedNodes: [hc.portal], removedNodes: [] }]);
      slMoCb([{ type: 'childList', target: body, addedNodes: [], removedNodes: [hc.portal] }]);
      slMoCb([{ type: 'childList', target: projHdr, addedNodes: [mkEl('button')], removedNodes: [] }]);
      slMoCb([{ type: 'childList', target: sbPane, addedNodes: [mkEl('span')], removedNodes: [] }]);
      const st1 = slCtl.getState().perfStats;
      assert.equal(st1.executedScans, st0.executedScans, 'slider-coexist must execute 0 scans on HoverCard portals & sidebar-split');
      assert.equal(st1.skippedIrrelevant - st0.skippedIrrelevant, 4, 'slider-coexist must classify all 4 HoverCard/sidebar batches as skippedIrrelevant');
      slCtl.destroy();
    }

    // 4) Vendor sidebar-split selector parity
    for (const rel of ['vendor/omni-viewer/omni-client.js', 'vendor/prompt-suggester/suggester-client.js']) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.ok(src.includes('sidebar-split'), `${rel} must cover real [data-testid="sidebar-split"] sidebar container`);
    }
  });
});

describe("step-plan-style", () => {
  const require = createRequire(import.meta.url);
  const cdp = require('../cdp.js');

  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  test('step-plan checklist card and home-panel align with Obsidian Prism floating overview-shell optics across light and dark themes', () => {
    const rawBuf = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'));
    assert.equal(rawBuf[0] === 0xef && rawBuf[1] === 0xbb && rawBuf[2] === 0xbf, false, 'style.css must have 0 UTF-8 BOM');
    const css = rawBuf.toString('utf8');
    assert.equal(css.includes('\r'), false, 'style.css must have 0 CRLF');

    const lightBlockIdx = css.indexOf('html[data-ag-cs-style][data-ag-cs-theme="light"]');
    assert.ok(lightBlockIdx > 0, 'style.css must contain light-theme override block');

    const baseSection = css.slice(0, lightBlockIdx);
    const lightSection = css.slice(lightBlockIdx);

    const spLine = css.split('\n').find((l) => l.includes('[data-testid="step-plan-item"]{')) || '';
    assert.ok(spLine.length > 0, 'must style step-plan-item');

    // PR #43 + v1.0.8 layered monochrome mirror optics & 5-state obsidian star-core icons on step-plan
    assert.ok(spLine.includes('& [data-testid="step-plan"]{'), 'must style step-plan card');
    assert.match(spLine, /border-radius:13px\s*!important;/, 'step-plan must match overview-shell 13px radius');
    assert.ok(spLine.includes('var(--ag-cs-menu-bg,var(--ag-cs-panel-bg,rgba(14,16,22,.94)))'), 'step-plan must share overview-shell dark obsidian surface');
    assert.match(spLine, /radial-gradient\(108% 52px at 50% 0%?,rgba\(168,200,255,\.048\)(?: 0%)?,transparent 74%\),var\(--ag-cs-menu-sheen\)/, 'step-plan must layer restrained cool-silver top diffusion over sheen');
    assert.ok(spLine.includes('var(--ag-cs-menu-bd)'), 'step-plan must share overview-shell 1px stepped border');
    assert.ok(spLine.includes('inset 0 1px 0 rgba(235,243,255,.14)'), 'step-plan must render crisp icy-silver top specular edge');
    assert.ok(spLine.includes('&[data-ag-sp-running="1"]{') && spLine.includes('rgba(56,176,255,.15)'), 'running step-plan must render nebula cyan-violet top ambient glow');
    assert.ok(spLine.includes('& [data-testid="step-plan-chip"]{'), 'must style step-plan-chip');
    assert.ok(spLine.includes('&[data-status="in_progress"]{--_sc:var(--warning);') && spLine.includes('&>svg{'), 'must differentiate paused in_progress svg with static amber obsidian core');
    assert.ok(spLine.includes('&[data-status="done"]{--_sc:var(--success);') && !spLine.includes('drop-shadow(') && spLine.includes('border:solid color-mix('), 'done state must render obsidian star-core emerald ring + zero-filter checkmark highlight');
    assert.ok(spLine.includes('&[data-status="pending"]{') && spLine.includes('width:3.5px;height:3.5px;'), 'pending state must render obsidian well + centered 3.5px dormant star dot');
    assert.ok(spLine.includes('&[data-status="failed"]{--_sc:var(--error);'), 'failed state must render obsidian core + crimson ring + cross');
    assert.ok(spLine.includes('&[data-status="skipped"]{') && spLine.includes('width:6px;height:1.5px;'), 'skipped state must render dashed ring + centered 6x1.5px dash');
    assert.match(spLine, /translate:-50% -50%;?/, 'pseudo-element centering must use individual translate before individual rotate');
    assert.equal(spLine.includes('transform:translate('), false, 'pseudo-element centering must avoid shorthand transform:translate(');
    assert.equal(spLine.includes('opacity:'), false, 'step-plan-item text must not stack low opacity over --muted-foreground');

    // Overview-shell & step-plan 4s GPU opacity breathing ambient + strict pause guards
    assert.ok(baseSection.includes('@keyframes ag-ov-br{'), 'must define GPU-only opacity breathing keyframe for running ambient');
    assert.match(baseSection, /animation:ag-ov-br 4s (?:steps\(24\)|ease-in-out) infinite;?/, 'running overview-shell & step-plan ::after must breathe over 4s');
    assert.ok(baseSection.includes('[data-ag-overview-running="1"]::after,& [data-ag-sp-running="1"]::after,') && baseSection.includes('animation-play-state:paused !important;'), 'win-blur/pp-open must pause running ambient breathing');
    assert.match(baseSection, /html\[data-ag-cs-style\]:not\(#_\) :is\(\.no-transitions,\.no-transitions :is\([a-z0-9,]+\)\)\{transition:none\s*!important;animation:none\s*!important;?\}/, 'must preserve v2.35.1 .no-transitions session-switch freeze with zero universal *');
    assert.match(baseSection, /& \[data-lexical-editor="true"\]\{min-height:40px\s*!important;font-size:14px\s*!important;line-height:22px\s*!important;transition:none\s*!important;?\}/, 'must disable lexical editor 100ms collapse transition');
    assert.ok(baseSection.includes(':not([data-testid*="home-wallpaper"]):not([class*="home-wallpaper"])'), 'must yield to v2.35.1 native home-wallpaper layer');

    // State transition keyframe, reduced-motion (--_sa:none), and Windows High Contrast fallback
    const kfLine = css.split('\n').find((l) => l.includes('@keyframes ag-sp-in{')) || '';
    assert.ok(kfLine.length > 0, 'must define restrained ag-sp-in transition keyframe');
    assert.equal(kfLine.includes('scale(1.08)'), false, 'step-plan transition must avoid bounce overshoot');
    assert.match(baseSection, /@media \(forced-colors:active\)\{\[data-testid="step-plan-item"\]>:first-child\{&>svg\{display:block\s*!important;/, 'forced-colors must restore native SVG icons');
    assert.ok(baseSection.includes('--ag-spring-sidebar:linear;--_sa:none;'), 'motion="off" must disable step-plan state animations via --_sa:none');
    assert.match(
      baseSection,
      /@media \(prefers-reduced-motion:reduce\)\{:root:not\(\[data-ag-cs-ignore-rm="1"\]\)\{&\[data-ag-cs-style\]\{--_sa:none;?\}/,
      'prefers-reduced-motion must disable step-plan state animations via --_sa:none unless data-ag-cs-ignore-rm="1" is explicitly enabled'
    );
    assert.ok(baseSection.includes('--ag-cs-run-core:#FFFFFF;--_si:#000;'), 'light theme must flip inner glyph tint polarity via --_si:#000');

    // Home panel upgraded to floating overview-shell material while preserving backdrop-filter:none & zero blur(
    const homePanelLine = css.split('\n').find((l) => l.startsWith('.ag-cs-home-panel{')) || '';
    assert.ok(homePanelLine.includes('border-radius:13px;'), '.ag-cs-home-panel must share overview-shell 13px radius');
    assert.ok(homePanelLine.includes('var(--ag-cs-menu-bg,'), '.ag-cs-home-panel must share overview-shell obsidian surface');
    assert.ok(homePanelLine.includes('var(--ag-cs-menu-sheen)'), '.ag-cs-home-panel must share overview-shell top-light sheen');
    assert.ok(homePanelLine.includes('backdrop-filter:none') && !homePanelLine.includes('blur('), '.ag-cs-home-panel must keep backdrop-filter:none with zero blur(');

    // Shared inset:0 prism-rim canvas positioning for overview-shell, step-plan, and home-panel
    assert.ok(baseSection.includes('[data-ag-cs-prism-mirror="1"]>.ag-cs-prism-rim-cv,& [data-testid="step-plan"]>.ag-cs-prism-rim-cv,& .ag-cs-home-panel>.ag-cs-prism-rim-cv{'), 'step-plan and home-panel must mount inset:0 prism-rim canvas');

    // Light theme crystal floating surface alignment
    assert.ok(lightSection.includes('& [data-testid="step-plan"]{background-color:var(--ag-cs-menu-bg-l,'), 'light theme must align step-plan with crystal overview-shell');
    assert.ok(lightSection.includes('& .ag-cs-home-panel{background-color:var(--ag-cs-menu-bg-l,'), 'light theme must align home-panel with crystal overview-shell');

    // CSS hygiene & brace balance & Channel 1 budget
    assert.equal(/:has\(/.test(css), false, 'style.css must have 0 :has() selectors');
    assert.equal(Array.from(css).some((ch) => ch.charCodeAt(0) > 0x7f), false, 'style.css must remain pure ASCII');
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      assert.ok(depth >= 0, 'style.css must never close unopened brace');
    }
    assert.equal(depth, 0, 'style.css braces must be balanced');

    const minified = cdp.minifyCss(css);
    assert.ok(minified.includes('[data-testid="step-plan"]'), 'minified CSS must retain step-plan rules');
    assert.ok(minified.includes('[data-testid="step-plan-item"]'), 'minified CSS must retain step-plan-item rules');
    for (const lang of ['auto', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de']) {
      const ch1Bytes = Buffer.byteLength(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, language: lang }, { bundleCachePath: '' }), 'utf8');
      assert.ok(ch1Bytes < 549500, `Channel 1 (${lang}) bundle (${ch1Bytes} B) must stay < 549,500 B`);
    }
  });

  test('prism-rim-canvas caps step-plan rims to newest 2 visible expanded cards, mounts/recycles home-panel rim, and honors pp-open & motion=off 0fps sleep', () => {
    const rimSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/prism-rim-canvas.js'), 'utf8');
    let now = 1000;
    let rafSeq = 1;
    const rafs = new Map();
    let ioCb = null;
    const ioObserved = new Set();

    const makeEl = (tag, opts = {}) => {
      const attrs = new Map(Object.entries(opts.attrs || {}));
      const kids = [];
      const el = {
        tagName: tag.toUpperCase(),
        className: opts.className || '',
        isConnected: true,
        hidden: false,
        parentElement: null,
        style: {
          display: '',
          visibility: '',
          setProperty() {},
          removeProperty() {},
        },
        _rect: opts.rect || { left: 100, top: 100, right: 500, bottom: 260, width: 400, height: 160 },
        get children() { return kids; },
        get firstElementChild() { return kids[0] || null; },
        get nextElementSibling() {
          const p = this.parentElement;
          if (!p) return null;
          const idx = p.children.indexOf(this);
          return idx >= 0 ? p.children[idx + 1] || null : null;
        },
        classList: { contains: (c) => el.className.split(/\s+/).includes(c) },
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        hasAttribute: (k) => attrs.has(k),
        removeAttribute: (k) => attrs.delete(k),
        appendChild(c) { c.parentElement = el; c.isConnected = true; kids.push(c); return c; },
        remove() {
          this.isConnected = false;
          if (this.parentElement) {
            const i = this.parentElement.children.indexOf(this);
            if (i >= 0) this.parentElement.children.splice(i, 1);
            this.parentElement = null;
          }
        },
        querySelector: (s) => (s === '.ag-cs-prism-rim-cv' ? kids.find((k) => k.classList.contains('ag-cs-prism-rim-cv')) || null : null),
        getBoundingClientRect: () => el._rect,
      };
      if (tag === 'canvas') {
        el.width = 0;
        el.height = 0;
        el._strokeStops = [];
        el.getContext = (t) => (t === '2d' ? {
          globalAlpha: 1,
          lineWidth: 1,
          strokeStyle: null,
          fillStyle: null,
          save() {},
          restore() {},
          clip() {},
          fillRect() {},
          translate() {},
          clearRect() {},
          beginPath() {},
          roundRect() {},
          moveTo() {},
          lineTo() {},
          closePath() {},
          fill() {},
          stroke() { if (this.strokeStyle?._stops) el._strokeStops = this.strokeStyle._stops.slice(); },
          createRadialGradient: () => { const _stops = []; return { _stops, addColorStop(o, c) { _stops.push([o, c]); } }; },
          createLinearGradient: () => ({ addColorStop() {} }),
        } : null);
      }
      return el;
    };

    // 4 step-plan cards: sp0 (oldest, visible), sp1 (visible), sp2 (newest visible), sp3 (offscreen below viewport)
    const sp0 = makeEl('div', { attrs: { 'data-testid': 'step-plan' }, rect: { left: 80, top: 60, right: 480, bottom: 180, width: 400, height: 120 } });
    const sp1 = makeEl('div', { attrs: { 'data-testid': 'step-plan' }, rect: { left: 80, top: 220, right: 480, bottom: 340, width: 400, height: 120 } });
    const sp2 = makeEl('div', { attrs: { 'data-testid': 'step-plan' }, rect: { left: 80, top: 380, right: 480, bottom: 500, width: 400, height: 120 } });
    const sp3 = makeEl('div', { attrs: { 'data-testid': 'step-plan' }, rect: { left: 80, top: 1200, right: 480, bottom: 1320, width: 400, height: 120 } });
    const homePanel = makeEl('section', { className: 'ag-cs-home-panel', attrs: { 'data-ag-cs-prism-box': '1' }, rect: { left: 120, top: 120, right: 640, bottom: 440, width: 520, height: 320 } });
    const allPlans = [sp0, sp1, sp2, sp3];
    const allHosts = () => [...allPlans, homePanel].filter((e) => e.isConnected);

    const htmlAttrs = new Map([['data-ag-cs-motion', 'standard'], ['data-ag-cs-ambient', '1']]);
    const htmlEl = {
      getAttribute: (k) => (htmlAttrs.has(k) ? htmlAttrs.get(k) : null),
      setAttribute: (k, v) => htmlAttrs.set(k, String(v)),
      removeAttribute: (k) => htmlAttrs.delete(k),
      addEventListener() {},
      removeEventListener() {},
    };

    const fakeDoc = {
      hidden: false,
      documentElement: htmlEl,
      createElement: (t) => makeEl(t),
      getElementById: () => null,
      addEventListener() {},
      removeEventListener() {},
      querySelectorAll(sel) {
        if (sel.includes('[data-testid="step-plan"]')) return allPlans.filter((e) => e.isConnected);
        if (sel.includes('[data-ag-cs-prism-box="1"]')) return allHosts().filter((e) => e.getAttribute('data-ag-cs-prism-box') === '1');
        if (sel.includes('.ag-cs-prism-rim-cv')) return allHosts().map((h) => h.querySelector('.ag-cs-prism-rim-cv')).filter(Boolean);
        if (sel.includes('[data-ag-cs-prism-cv]')) return allHosts().filter((h) => h.hasAttribute('data-ag-cs-prism-cv'));
        return [];
      },
    };

    const flushRaf = (dt = 16) => {
      now += dt;
      const list = [...rafs.values()];
      rafs.clear();
      list.forEach((fn) => { fn(now); });
    };

    const sb = {
      document: fakeDoc,
      innerWidth: 1440,
      innerHeight: 900,
      devicePixelRatio: 1,
      performance: { now: () => now },
      requestAnimationFrame: (fn) => { const id = rafSeq++; rafs.set(id, fn); return id; },
      cancelAnimationFrame: (id) => rafs.delete(id),
      setTimeout: () => 0,
      clearTimeout() {},
      getComputedStyle: () => ({ borderTopLeftRadius: '13px' }),
      IntersectionObserver: class {
        constructor(cb) { ioCb = cb; }
        observe(el) { ioObserved.add(el); }
        unobserve(el) { ioObserved.delete(el); }
        disconnect() { ioObserved.clear(); }
      },
      addEventListener() {},
      removeEventListener() {},
      Set, WeakSet, Map, Array, Math, Number, String, Boolean,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.runInNewContext(rimSrc, sb);

    const ctl = sb.__agPrismRimCanvas.createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      getAmbientIntensity: () => 1,
      getAccentTone: () => 'follow',
      canMountRealCanvas: () => true,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });

    // 1) Initial pointer move mounts ONLY newest 2 visible expanded step-plans (sp2, sp1) + homePanel with monochrome ice-silver mirror rim
    ctl.onPointerMove({ clientX: 200, clientY: 300 });
    flushRaf();
    assert.equal(sp2.getAttribute('data-ag-cs-prism-box'), '1');
    assert.equal(sp1.getAttribute('data-ag-cs-prism-box'), '1');
    assert.equal(sp2.getAttribute('data-ag-cs-prism-mirror'), '1', 'mounted step-plan must enable monochrome mirror rim');
    assert.equal(sp1.getAttribute('data-ag-cs-prism-mirror'), '1', 'mounted step-plan must enable monochrome mirror rim');
    assert.equal(homePanel.getAttribute('data-ag-cs-prism-mirror'), '1', 'home-panel must enable monochrome mirror rim');
    assert.equal(sp0.getAttribute('data-ag-cs-prism-box'), null, '3rd older step-plan must not mount rim canvas');
    assert.equal(sp0.getAttribute('data-ag-cs-prism-mirror'), null, 'unmounted step-plan must not carry prism-mirror');
    assert.equal(sp3.getAttribute('data-ag-cs-prism-box'), null, 'offscreen step-plan must not mount rim canvas');
    assert.ok(sp2.querySelector('.ag-cs-prism-rim-cv'));
    assert.ok(sp1.querySelector('.ag-cs-prism-rim-cv'));
    assert.equal(sp0.querySelector('.ag-cs-prism-rim-cv'), null);
    const homeCv1 = homePanel.querySelector('.ag-cs-prism-rim-cv');
    assert.ok(homeCv1 && homeCv1.width === 520 && homeCv1.height === 320, 'home-panel rim canvas must mount at exact inset:0 bounds');
    assert.ok(homeCv1._strokeStops.some(([, c]) => c === 'rgba(232,240,252,0.56)'), 'home-panel rim must stroke ice-silver monochrome mirror edge (no rainbow)');
    assert.ok(sp1.querySelector('.ag-cs-prism-rim-cv')._strokeStops.some(([, c]) => c === 'rgba(232,240,252,0.56)'), 'step-plan rim must stroke ice-silver monochrome mirror edge (no rainbow)');

    // 2) Scrolling sp2 out of viewport via IntersectionObserver immediately unmounts & reclaims 0x0 VRAM, promoting sp0
    const sp2Cv = sp2.querySelector('.ag-cs-prism-rim-cv');
    ioCb([
      { target: sp0, isIntersecting: true, boundingClientRect: sp0._rect },
      { target: sp1, isIntersecting: true, boundingClientRect: sp1._rect },
      { target: sp2, isIntersecting: false, boundingClientRect: { left: 80, top: -200, right: 480, bottom: -80, width: 400, height: 120 } },
      { target: sp3, isIntersecting: false, boundingClientRect: sp3._rect },
    ]);
    assert.equal(sp2.getAttribute('data-ag-cs-prism-box'), null, 'scrolled-out step-plan must lose prism-box immediately');
    assert.equal(sp2.getAttribute('data-ag-cs-prism-mirror'), null, 'scrolled-out step-plan must lose prism-mirror immediately');
    assert.equal(sp2.querySelector('.ag-cs-prism-rim-cv'), null, 'scrolled-out step-plan canvas must be removed immediately');
    assert.equal(sp2Cv.width, 0, 'scrolled-out step-plan canvas VRAM must shrink to 0x0');
    assert.equal(sp0.getAttribute('data-ag-cs-prism-box'), '1', 'visible expanded sp0 should be promoted into top-2 slot');
    assert.equal(sp0.getAttribute('data-ag-cs-prism-mirror'), '1', 'promoted sp0 must gain prism-mirror immediately');

    // 3) Collapsing sp1 immediately unmounts its rim canvas on markDirty()
    const sp1Cv = sp1.querySelector('.ag-cs-prism-rim-cv');
    sp1.setAttribute('aria-expanded', 'false');
    ctl.markDirty();
    assert.equal(sp1.getAttribute('data-ag-cs-prism-box'), null, 'collapsed step-plan must lose prism-box immediately');
    assert.equal(sp1.getAttribute('data-ag-cs-prism-mirror'), null, 'collapsed step-plan must lose prism-mirror immediately');
    assert.equal(sp1.querySelector('.ag-cs-prism-rim-cv'), null);
    assert.equal(sp1Cv.width, 0, 'collapsed step-plan canvas VRAM must shrink to 0x0');

    // 4) Periodic picker open (data-ag-pp-open="1") keeps prism/mirror rims responsive while win-blur/hidden still sleeps & reclaims
    ctl.onPointerMove({ clientX: 210, clientY: 140 });
    flushRaf();
    assert.ok(homePanel.querySelector('.ag-cs-prism-rim-cv').width > 0);
    htmlEl.setAttribute('data-ag-pp-open', '1');
    ctl.pauseForOverlay();
    assert.ok(homePanel.querySelector('.ag-cs-prism-rim-cv').width > 0, 'pp-open must keep prism/mirror rim canvases active');
    ctl.onPointerMove({ clientX: 220, clientY: 160 });
    assert.ok(rafs.size > 0, 'pp-open must stay responsive on pointermove');
    flushRaf();
    assert.ok(homePanel.querySelector('.ag-cs-prism-rim-cv').width > 0);
    // Real window blur / document hidden still pauses 0fps & reclaims VRAM
    htmlEl.setAttribute('data-ag-cs-win-blur', '1');
    ctl.pauseForOverlay();
    ctl.onPointerMove({ clientX: 225, clientY: 165 });
    assert.equal(rafs.size, 0, 'win-blur must stay 0fps on pointermove');
    fakeDoc.hidden = true;
    ctl.pauseForOverlay();
    assert.equal(homePanel.querySelector('.ag-cs-prism-rim-cv').width, 0, 'hidden document must reclaim rim canvas to 0x0');
    fakeDoc.hidden = false;
    htmlEl.removeAttribute('data-ag-cs-win-blur');
    htmlEl.removeAttribute('data-ag-pp-open');

    // 5) Home panel innerHTML reset (tab switch) self-heals rim canvas on next move, and detaching home-panel reclaims immediately
    homePanel.querySelector('.ag-cs-prism-rim-cv').remove();
    ctl.onPointerMove({ clientX: 240, clientY: 200 });
    flushRaf();
    const homeCv2 = homePanel.querySelector('.ag-cs-prism-rim-cv');
    assert.ok(homeCv2 && homeCv2 !== homeCv1 && homeCv2.width === 520, 'home-panel rim canvas must self-heal after tab re-render');

    homePanel.isConnected = false;
    ctl.markDirty();
    assert.equal(homeCv2.width, 0, 'leaving home view must immediately reclaim home-panel rim canvas to 0x0');

    // 6) motion="off" immediately reclaims all canvases to 0x0 & stops rAF
    htmlEl.setAttribute('data-ag-cs-motion', 'off');
    ctl.markDirty();
    assert.equal(sp0.querySelector('.ag-cs-prism-rim-cv'), null);
    ctl.onPointerMove({ clientX: 240, clientY: 100 });
    assert.equal(rafs.size, 0, 'motion=off must stay 0fps');

    ctl.teardown();
  });

  test('model-selector trigger uses flexible 100% container cap (Issue #97) and protects native v2.38 model-selector-icon & Orchestrator glyph', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    // 1) Issue #97: 外层容器放宽至 100% 弹性可用空间，空间充裕时完整展示长模型名，窄窗按 flex:0 1 auto 收缩
    assert.ok(
      css.includes('div.no-focus-agent-input{flex:0 1 auto !important;min-width:0 !important;max-width:100% !important;overflow:hidden !important;}'),
      'no-focus-agent-input must use flex:0 1 auto and flexible max-width:100% (Issue #97)',
    );
    // 2) v2.38 原生 model-selector-icon 保持 flex-shrink:0 & mono 滤镜，常规与窄窗 data-t~="1" 折叠规则排除 .ag-cs-model-glyph
    assert.ok(
      css.includes('& [data-testid="model-selector-trigger"]>[data-testid="model-selector-icon"]{flex-shrink:0!important}'),
      'native model-selector-icon must keep flex-shrink:0',
    );
    assert.ok(
      css.includes('& [data-testid="model-selector-trigger"]>span:not(.ag-cs-model-glyph){'),
      'normal model-selector label span rule must exclude .ag-cs-model-glyph',
    );
    assert.ok(
      css.includes('&[data-t~="1"] [data-testid="model-selector-trigger"]>span:not(.ag-cs-model-glyph),&[data-t~="2"] [data-testid="permissions-selector-trigger"]>span{'),
      'compact data-t~="1" collapse rule must exclude .ag-cs-model-glyph',
    );
    assert.ok(
      css.includes('html[data-ag-cs-style][data-ag-cs-accent="mono"] [data-testid="model-selector-icon"]{filter:grayscale(1) contrast(1.06) opacity(.86)!important}'),
      'mono accent must apply grayscale filter to native model-selector-icon',
    );
  });

  test('host-workbench-enhancer detects status-task-running, enforces grid-rows-[1fr], stamps data-ag-sp-running on active step-plan, and cleans up on destroy', () => {
    const enhancerMod = require('../src/frontend/host-workbench-enhancer.js');
    const makeNode = (tag, opts = {}) => {
      const attrs = new Map(Object.entries(opts.attrs || {}));
      const kids = [];
      const n = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        className: opts.className || '',
        parentElement: null,
        children: kids,
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        setAttribute: (k, v) => attrs.set(k, String(v)),
        hasAttribute: (k) => attrs.has(k),
        removeAttribute: (k) => attrs.delete(k),
        appendChild(c) { c.parentElement = n; kids.push(c); return c; },
        remove() {},
        matches(sel) {
          return String(sel).split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
            const tokens = part.split(/\s+/);
            const leaf = tokens[tokens.length - 1];
            const matchLeaf = (el, expr) => {
              if (!el) return false;
              let rem = expr;
              const cls = [];
              rem = rem.replace(/\.((?:\\.|[^.\[\s])+)/g, (_, c) => { cls.push(c.replace(/\\/g, '')); return ''; });
              const attrRe = /\[([^=\]]+)(?:="([^"]*)")?\]/g;
              for (const m of rem.matchAll(attrRe)) {
                if (m[2] !== undefined ? el.getAttribute(m[1]) !== m[2] : !el.hasAttribute(m[1])) return false;
              }
              const tagPart = rem.replace(attrRe, '').trim();
              if (tagPart && el.tagName !== tagPart.toUpperCase()) return false;
              const cList = String(el.className || '').split(/\s+/).filter(Boolean);
              return cls.every((c) => cList.includes(c));
            };
            if (!matchLeaf(n, leaf)) return false;
            if (tokens.length === 1) return true;
            let cur = n.parentElement;
            for (let i = tokens.length - 2; i >= 0; i--) {
              while (cur && !matchLeaf(cur, tokens[i])) cur = cur.parentElement;
              if (!cur) return false;
              cur = cur.parentElement;
            }
            return true;
          });
        },
        querySelectorAll(sel) {
          const out = [];
          const walk = (x) => { for (const c of x.children) { if (c.matches(sel)) out.push(c); walk(c); } };
          walk(n);
          return out;
        },
        querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
      };
      return n;
    };

    const doc = makeNode('document');
    const html = makeNode('html');
    const body = makeNode('body');
    doc.appendChild(html);
    html.appendChild(body);
    doc.documentElement = html;
    doc.body = body;

    // 1) Collapsed running-items-panel (grid-rows-[0fr]) containing a task-running icon must NOT falsely trigger overview-running
    const runPanel = makeNode('div', { className: 'grid grid-rows-[0fr]', attrs: { 'data-testid': 'running-items-panel' } });
    const bgRowHidden = makeNode('div', { attrs: { 'data-testid': 'background-task-row' } });
    bgRowHidden.appendChild(makeNode('svg', { attrs: { 'data-testid': 'status-task-running' } }));
    runPanel.appendChild(bgRowHidden);

    const ovShell = makeNode('div', { attrs: { 'data-ag-cs-overview-shell': '1' } });
    const ovPanel = makeNode('div', { attrs: { 'data-testid': 'overview-panel' } });
    const sec = makeNode('div', { className: 'p-1' });
    const secBtn = makeNode('button');
    const bgRowOv = makeNode('div', { attrs: { 'data-testid': 'background-task-row' } });
    sec.appendChild(secBtn);
    sec.appendChild(bgRowOv);
    ovPanel.appendChild(sec);
    ovShell.appendChild(ovPanel);

    // 2) Two step-plan cards: spActive has in_progress + status-loading-spinner; spPaused has in_progress + static svg only
    const spActive = makeNode('div', { attrs: { 'data-testid': 'step-plan' } });
    const itemActive = makeNode('div', { attrs: { 'data-testid': 'step-plan-item', 'data-status': 'in_progress' } });
    itemActive.appendChild(makeNode('span', { attrs: { 'data-testid': 'status-loading-spinner' } }));
    spActive.appendChild(itemActive);

    const spPaused = makeNode('div', { attrs: { 'data-testid': 'step-plan' } });
    const itemPaused = makeNode('div', { attrs: { 'data-testid': 'step-plan-item', 'data-status': 'in_progress' } });
    itemPaused.appendChild(makeNode('svg'));
    spPaused.appendChild(itemPaused);

    body.appendChild(runPanel);
    body.appendChild(ovShell);
    body.appendChild(spActive);
    body.appendChild(spPaused);

    const ctl = enhancerMod.createHostEnhancerController({
      doc,
      win: { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) },
      getConfig: () => ({}),
      isDestroyed: () => false,
      runGuardedMut: (fn) => fn(),
    });

    ctl.sync({ o: true });
    assert.equal(ovShell.getAttribute('data-ag-overview-running'), null, 'collapsed 0fr running-items-panel must not trigger overview-running');
    assert.equal(spActive.getAttribute('data-ag-sp-running'), '1', 'active step-plan with spinner must receive data-ag-sp-running="1"');
    assert.equal(spPaused.getAttribute('data-ag-sp-running'), null, 'paused step-plan without spinner must not receive data-ag-sp-running');

    // Expanding running-items-panel to grid-rows-[1fr] or mounting status-task-running inside overview activates ambient
    runPanel.className = 'grid grid-rows-[1fr]';
    ctl.sync({ o: true });
    assert.equal(ovShell.getAttribute('data-ag-overview-running'), '1', 'expanded 1fr running-items-panel with status-task-running must activate overview-running');

    runPanel.className = 'grid grid-rows-[0fr]';
    const portal = makeNode('div', { attrs: { 'data-testid': 'running-items-card' } });
    body.appendChild(portal);
    ctl.sync({ o: true });
    assert.equal(ovShell.hasAttribute('data-ag-overview-running'), false, 'empty sheet is not running');
    portal.appendChild(makeNode('svg', { attrs: { 'data-testid': 'status-task-running' } }));
    ctl.sync({ o: true });
    assert.equal(ovShell.getAttribute('data-ag-overview-running'), '1', 'a portaled v2.42 task activates the overview');
    portal.setAttribute('data-state', 'closed');
    ctl.sync({ o: true });
    assert.equal(ovShell.hasAttribute('data-ag-overview-running'), false, 'closed popover cannot keep the overview running');
    bgRowOv.appendChild(makeNode('svg', { attrs: { 'data-testid': 'status-task-running' } }));
    ctl.sync({ o: true });
    assert.equal(bgRowOv.getAttribute('data-ag-sub-running'), '1', 'background-task-row with status-task-running must get data-ag-sub-running="1"');
    assert.equal(secBtn.getAttribute('data-ag-sub-sec-running'), '1');
    assert.equal(ovShell.getAttribute('data-ag-overview-running'), '1');

    ctl.destroy();
    assert.equal(spActive.getAttribute('data-ag-sp-running'), null, 'destroy() must strip data-ag-sp-running');
    assert.equal(ovShell.getAttribute('data-ag-overview-running'), null, 'destroy() must strip data-ag-overview-running');
  });

  test('stream-choreography decouples triggerHeroALiftoff / triggerHeroBHomeReturn from v2.35.1 animate-fade-in & no-transitions', () => {
    const scMod = require('../src/frontend/stream-choreography.js');
    const springCalls = [];
    const staggerCalls = [];
    const motionEngine = {
      spring(el, kfs, opts) { springCalls.push({ el, kfs, opts }); },
      stagger(els, kfs, opts) { staggerCalls.push({ els, kfs, opts }); },
    };

    const makeEl = (attrs = {}, cls = '', rect = { left: 0, top: 600, width: 640, height: 100 }) => {
      const m = new Map(Object.entries(attrs));
      const el = {
        nodeType: 1,
        tagName: 'DIV',
        className: cls,
        parentElement: null,
        children: [],
        style: { setProperty() {}, removeProperty() {} },
        classList: { contains: (c) => String(el.className || '').split(/\s+/).includes(c), remove() {} },
        getAttribute: (k) => (m.has(k) ? m.get(k) : null),
        setAttribute: (k, v) => m.set(k, String(v)),
        hasAttribute: (k) => m.has(k),
        removeAttribute: (k) => m.delete(k),
        appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
        remove() {},
        getBoundingClientRect: () => rect,
        matches(sel) {
          return String(sel).split(',').map((s) => s.trim()).some((s) => {
            if (s.startsWith('.')) return el.classList.contains(s.slice(1));
            const am = s.match(/^\[([^=\]]+)="([^"]*)"\]$/);
            return am ? el.getAttribute(am[1]) === am[2] : false;
          });
        },
        closest(sel) { let c = el; while (c) { if (c.matches(sel)) return c; c = c.parentElement; } return null; },
        querySelectorAll(sel) {
          const out = [];
          const walk = (x) => { for (const c of x.children) { if (c.matches(sel)) out.push(c); walk(c); } };
          walk(el);
          return out;
        },
        querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      };
      return el;
    };

    const prevDoc = globalThis.document;
    const body = makeEl();
    const home = makeEl({}, 'agy-home animate-fade-in');
    home.appendChild(makeEl({ 'data-testid': 'home-greeting' }, '', { left: 0, top: 120, width: 520, height: 40 }));
    home.appendChild(makeEl({}, 'ag-cs-home-panel', { left: 0, top: 180, width: 520, height: 280 }));
    home.appendChild(makeEl({ 'data-testid': 'agent-input-box' }, '', { left: 0, top: 480, width: 520, height: 96 }));

    const conv = makeEl({ 'data-testid': 'conversation-view' });
    const fadeWrap = makeEl({}, 'w-full transition-opacity animate-fade-in');
    const convInput = makeEl({ 'data-testid': 'agent-input-box' }, '', { left: 0, top: 820, width: 640, height: 96 });
    fadeWrap.appendChild(convInput);
    conv.appendChild(fadeWrap);
    body.appendChild(home);
    body.appendChild(conv);

    globalThis.document = {
      body,
      documentElement: makeEl(),
      createElement: () => makeEl(),
      querySelector: (s) => body.querySelector(s),
      querySelectorAll: (s) => body.querySelectorAll(s),
    };

    try {
      const ctl = scMod.createStreamChoreographyController({
        motionEngine,
        isDestroyed: () => false,
        isMotionStandardOrUltra: () => true,
        isMotionUltra: () => true,
        setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
        runGuardedMut: (fn) => fn(),
      });
      // 1) Initialize in Home -> samples home composer rect (top=480)
      ctl.syncHeroRouteChoreography({ inHome: true, formalConv: null, checkCaustics: false });
      // 2) Transition Home -> Conv (input wrapped in v2.35.1 .animate-fade-in) -> triggers triggerHeroALiftoff with clamped dy
      ctl.syncHeroRouteChoreography({ inHome: false, formalConv: conv, convInputRect: { left: 0, top: 820, width: 640, height: 96 }, checkCaustics: false });
      assert.equal(springCalls.length, 1);
      const dyMatch = springCalls[0].kfs[0].transform.match(/translateY\((-?\d+)px\)/);
      assert.ok(dyMatch, 'liftoff spring must animate translateY');
      const dy = Number(dyMatch[1]);
      assert.ok(dy >= -24 && dy <= 0, `liftoff under .animate-fade-in must clamp dy to [-24, 0], got ${dy}`);

      // 3) Transition Conv -> Home -> triggers triggerHeroBHomeReturn without conflicting opacity keyframe
      ctl.syncHeroRouteChoreography({ inHome: true, formalConv: null, checkCaustics: false });
      assert.equal(staggerCalls.length, 1);
      assert.equal('opacity' in staggerCalls[0].kfs[0], false, 'triggerHeroBHomeReturn must omit conflicting opacity keyframe');
      assert.equal('opacity' in staggerCalls[0].kfs[1], false, 'triggerHeroBHomeReturn must omit conflicting opacity keyframe');
      ctl.flushAllStreamArtifacts();
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
    }
  });

  test('PR #153 安全拆拣：两段切页 GPU 动效、双分屏滑入、发送发射动效、model-overlay 防冲突、Wave P3-B 毛玻璃保留及 performance/motion=off 降级', () => {
    const scMod = require('../src/frontend/stream-choreography.js');
    const styleCss = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    const scSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/stream-choreography.js'), 'utf8');
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');

    // 1) 已根治孤儿锁（style.css 不含 data-ag-cs-swapping/vp-live 硬隐藏），且 100% 保留 Wave P3-B overview-shell 静态 ::before 毛玻璃（绝无画质降级）
    assert.equal(styleCss.includes('data-ag-cs-swapping'), false, 'style.css 不应残留 data-ag-cs-swapping 孤儿锁规则');
    assert.equal(styleCss.includes('data-ag-cs-vp-live'), false, 'style.css 不应残留 data-ag-cs-vp-live 孤儿锁规则');
    assert.match(styleCss, /:is\(\[data-ag-cs-overview-shell="1"\],\.animate-overview-panel\)\{[^}]*&::before\{[^}]*contain:layout style paint;[^}]*backdrop-filter:blur\(16px\)/, 'Wave P3-B overview-shell 静态 ::before 毛玻璃必须完整保留');
    assert.ok(scSrc.includes("setAttrIfChanged(p, 'data-ag-cs-prism-box', '1')") && scSrc.includes("setAttrIfChanged(p, 'data-ag-cs-prism-mirror', '1')"), 'overview-panel prism 边框与镜面必须保留');
    assert.ok(scSrc.includes('if (idx >= 12) break;'), '弹窗交错入场必须保持 12 条上限');
    assert.ok(uiSrc.includes("ga(ov, 'data-ag-cs-model-overlay') === '1'"), 'syncPopupOverlayMirrors 必须跳过模型面板 overlay 避免双重镜像');
    assert.ok(uiSrc.includes('const maybeBumpAuxResize ='), 'ui-runtime 必须使用 maybeBumpAuxResize 避免单击分屏误触发 resizing 脉冲');
    const auraSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/conv-aura.js'), 'utf8');
    assert.equal(auraSrc.includes('!switchedPane'), false, 'conv-aura 切入第 2 分屏必须避免 !switchedPane 同步回流强制阻断');
    assert.ok(scSrc.includes('const [t, br, s, il, sg] = sparkQueue.pop()') && scSrc.includes("if (s === 'done' && !il) doneSparkCache.set(t, sg)"), 'stepHydration 消费 sparkQueue 必须解构 5 元组并回写 doneSparkCache');

    // 2) 构建轻量 DOM + 可观测 WAAPI（含 cancel()） + 单 rAF 队列
    const anims = [];
    const makeEl = (tag = 'DIV', attrs = {}, cls = '', rect = { left: 0, top: 0, width: 300, height: 40 }) => {
      const m = new Map(Object.entries(attrs));
      const el = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        id: attrs.id || '',
        className: cls,
        parentElement: null,
        children: [],
        isConnected: true,
        style: { cssText: '', setProperty() {}, removeProperty() {} },
        classList: { contains: (c) => String(el.className || '').split(/\s+/).includes(c), add() {}, remove() {} },
        getAttribute: (k) => (m.has(k) ? m.get(k) : null),
        setAttribute: (k, v) => m.set(k, String(v)),
        hasAttribute: (k) => m.has(k),
        removeAttribute: (k) => m.delete(k),
        appendChild(c) { c.parentElement = el; el.children.push(c); return c; },
        remove() { if (el.parentElement) { const i = el.parentElement.children.indexOf(el); if (i >= 0) el.parentElement.children.splice(i, 1); el.parentElement = null; } },
        getBoundingClientRect: () => rect,
        animate(kfs, opts) {
          const rec = {
            el, kfs, opts, paused: false, played: false, canceled: false,
            pause() { this.paused = true; },
            play() { this.played = true; },
            cancel() { this.canceled = true; },
          };
          anims.push(rec);
          return rec;
        },
        matches(sel) {
          return String(sel).split(',').map((s) => s.trim()).some((s) => {
            if (s.startsWith('.')) return el.classList.contains(s.slice(1));
            if (s.startsWith('#')) return el.id === s.slice(1);
            const am = s.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
            return am ? (am[2] !== undefined ? el.getAttribute(am[1]) === am[2] : el.hasAttribute(am[1])) : false;
          });
        },
        closest(sel) { let c = el; while (c) { if (c.matches(sel)) return c; c = c.parentElement; } return null; },
        querySelectorAll(sel) {
          const out = [];
          const walk = (x) => { for (const c of x.children) { if (c.matches(sel)) out.push(c); walk(c); } };
          walk(el);
          return out;
        },
        querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      };
      return el;
    };

    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    const rafs = [];
    let rafId = 1;
    const flushRafFrame = () => { const list = rafs.splice(0, rafs.length); for (const fn of list) fn(); };

    const html = makeEl('HTML', { 'data-ag-cs-motion': 'ultra', 'data-ag-cs-perf-mode': 'balanced' });
    const body = makeEl('BODY');
    html.appendChild(body);

    const list = makeEl('DIV');
    const rowA = makeEl('DIV', { 'data-testid': 'conversation-row-sidebar', 'data-selected': 'true', 'data-cascade-id': 'cid-a' }, '', { left: 10, top: 40, width: 220, height: 34 });
    const rowB = makeEl('DIV', { 'data-testid': 'conversation-row-sidebar', 'data-selected': 'false', 'data-cascade-id': 'cid-b' }, '', { left: 10, top: 82, width: 220, height: 34 });
    list.appendChild(rowA);
    list.appendChild(rowB);
    body.appendChild(list);

    const seat = makeEl('DIV', { 'data-ag-cs-conv-seat': '1' });
    const conv = makeEl('DIV', { 'data-testid': 'conversation-view', 'data-cascade-id': 'cid-a' });
    const vpWrap = makeEl('DIV', { 'data-ag-cs-vp-wrap': '1' });
    const vp = makeEl('DIV', { 'data-testid': 'autoscroll-viewport' });
    const oldBubble = makeEl('DIV', { 'data-testid': 'user-message-bubble' });
    vp.appendChild(oldBubble);
    vpWrap.appendChild(vp);
    const inputBox = makeEl('DIV', { 'data-testid': 'agent-input-box' });
    const card = makeEl('DIV', {}, 'surface-composer-card');
    const sendBtn = makeEl('BUTTON', { 'data-testid': 'input-send-button' });
    card.appendChild(sendBtn);
    inputBox.appendChild(card);
    conv.appendChild(vpWrap);
    conv.appendChild(inputBox);
    seat.appendChild(conv);
    body.appendChild(seat);

    const split = makeEl('DIV', { 'data-testid': 'aux-pane-split' });
    const paneL = makeEl('DIV');
    const paneSep = makeEl('DIV');
    const paneR = makeEl('DIV');
    split.appendChild(paneL);
    split.appendChild(paneSep);
    split.appendChild(paneR);
    body.appendChild(split);

    globalThis.document = {
      documentElement: html,
      body,
      getElementById: (id) => body.querySelector(`#${id}`),
      createElement: (t) => makeEl(t),
      querySelector: (s) => body.querySelector(s),
      querySelectorAll: (s) => body.querySelectorAll(s),
    };
    globalThis.requestAnimationFrame = (fn) => { rafs.push(fn); return rafId++; };
    globalThis.cancelAnimationFrame = () => {};

    const glideCalls = [];
    const ctl = scMod.createStreamChoreographyController({
      motionEngine: { glideIndicator: (...a) => glideCalls.push(a) },
      isDestroyed: () => false,
      isMotionStandardOrUltra: () => html.getAttribute('data-ag-cs-motion') !== 'off',
      isMotionUltra: () => html.getAttribute('data-ag-cs-motion') === 'ultra',
      isConvRunning: () => false,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });

    try {
      // 2a) 初始化侧栏基线后测试单行 90ms press-dip -> 取消(必 cancel forwards) -> exit(无 scale/无孤儿锁) -> React 复用视口切页必 cancel 退场 forwards
      ctl.syncSidebarSelectionGlide(ctl.measureSidebarSelectionSnapshot());
      anims.length = 0;

      ctl.prepareConvPressDip(rowB);
      assert.equal(anims.length, 1, '按下未选中侧栏行应仅对单个 row 启动 90ms 轻按反馈');
      assert.equal(anims[0].el, rowB, 'prepareConvPressDip 不得按压整页视口，只能作用于目标侧栏行');
      assert.equal(anims[0].opts.duration, 90);
      assert.equal(anims[0].opts.fill, 'forwards');
      const dipAnim = anims[0];

      ctl.prepareConvPressDip(null);
      assert.equal(dipAnim.canceled, true, '指针取消/抬起时必须显式 cancel() 悬挂的 fill:forwards dip 动画');
      assert.equal(anims.length, 2, '指针取消/抬起时应回弹恢复原位');
      assert.equal(anims[1].el, rowB);

      ctl.prepareConvSwitchExit(rowB);
      assert.equal(seat.getAttribute('data-ag-cs-swapping'), null, '切页退场不再写入 data-ag-cs-swapping 孤儿锁');
      assert.equal(vp.getAttribute('data-ag-cs-vp-live'), null, '切页退场不再写入 data-ag-cs-vp-live 孤儿锁');
      assert.equal(anims.length, 3, '切页退场应启动纯 translate3d+opacity WAAPI exit 动画');
      const exitAnim = anims[2];
      assert.equal(exitAnim.el, vpWrap);
      assert.equal(exitAnim.opts.fill, 'forwards');
      assert.ok(exitAnim.kfs.every((k) => !String(k.transform || '').includes('scale(')), '巨型视口退场严禁使用 scale() 触发重光栅化');

      // 模拟切换完成至 cid-b（React 复用同一 vpWrap/vp DOM）
      rowA.setAttribute('data-selected', 'false');
      rowB.setAttribute('data-selected', 'true');
      conv.setAttribute('data-cascade-id', 'cid-b');
      anims.length = 0;
      ctl.syncSidebarSelectionGlide(ctl.measureSidebarSelectionSnapshot());

      assert.equal(exitAnim.canceled, true, 'P0 回归门禁：切页入场前必须显式 cancel() 退场 fill:forwards 句柄，绝不卡死 opacity: 0.04');
      const portal = body.querySelector('#ag-prism-overlay-portal');
      assert.ok(portal && portal.querySelector('.ag-cs-sidebar-glide-pill'), '侧栏滑轨胶囊必须仍挂载在 #ag-prism-overlay-portal 内');
      assert.equal(vp.getAttribute('data-ag-cs-stage-glide'), 'up', 'Hero B2 data-ag-cs-stage-glide 必须保持完整');
      assert.equal(oldBubble.getAttribute('data-ag-cs-glide-item'), null, '冗余 data-ag-cs-glide-item 必须已清理');
      assert.equal(anims.length, 1, '新对话入场应创建单条 Frame 0 backwards translate3d+opacity WAAPI');
      assert.equal(anims[0].opts.duration, 240);
      assert.equal(anims[0].opts.fill, 'backwards');
      assert.equal(anims[0].kfs[0].opacity, 0.85);
      assert.ok(anims[0].kfs.every((k) => !String(k.transform || '').includes('scale(')), '巨型视口入场严禁使用 scale()');
      assert.ok(anims[0].paused && !anims[0].played, '单 rAF 同步点到达前，入场动画必须处于 paused 状态');

      flushRafFrame();
      assert.equal(anims[0].played, true, '单 rAF 后必须立即 play() 入场动画');

      // 2a-2) P0 回归：React 复用同一视口切回原对话 cid-a，以及切回 .agy-home / 无 sidebarSnap 的 sw 必清理全部 forwards 句柄
      anims.length = 0;
      ctl.prepareConvSwitchExit(rowA);
      assert.equal(anims.length, 1);
      const exitBackAnim = anims[0];
      assert.equal(exitBackAnim.opts.fill, 'forwards');
      rowB.setAttribute('data-selected', 'false');
      rowA.setAttribute('data-selected', 'true');
      conv.setAttribute('data-cascade-id', 'cid-a');
      anims.length = 0;
      ctl.syncSidebarSelectionGlide(ctl.measureSidebarSelectionSnapshot());
      assert.equal(exitBackAnim.canceled, true, 'React 复用同一视口切回原对话后，退场 fill:forwards 必须被 cancel()');
      const entryBackAnim = anims[0];
      assert.ok(entryBackAnim && entryBackAnim.paused && !entryBackAnim.played);
      // 模拟在 rAF 触发前切回 .agy-home：不仅取消退场，也取消尚未播出的入场，且后续 rAF 绝不复活它
      ctl.syncHeroRouteChoreography({ inHome: true, formalConv: null, checkCaustics: false });
      assert.equal(entryBackAnim.canceled, true, '切回 .agy-home 必须立即 cancel() 残留 swap 句柄');
      flushRafFrame();
      assert.equal(entryBackAnim.played, false, '已 cancel 的 deferred 句柄绝不能被滞后 rAF 复活 play()');
      assert.equal(seat.getAttribute('data-ag-cs-swapping'), null, '切回 .agy-home 无残留 swapping 锁');
      assert.equal(vp.getAttribute('data-ag-cs-vp-live'), null, '切回 .agy-home 无残留 vp-live 锁');

      // 再测：exit 启动后立刻切回 .agy-home，或发生无 sidebarSnap 的 sw 路由跳转，均必 cancel 退场 forwards 句柄
      anims.length = 0;
      ctl.prepareConvSwitchExit(rowB);
      const exitToHomeAnim = anims[0];
      assert.equal(exitToHomeAnim.opts.fill, 'forwards');
      ctl.syncHeroRouteChoreography({ inHome: true, formalConv: null, checkCaustics: false });
      assert.equal(exitToHomeAnim.canceled, true, '退场期间切回 .agy-home 必须显式 cancel() 0.04 forwards 句柄');

      anims.length = 0;
      ctl.prepareConvSwitchExit(rowB);
      const exitNoSnapAnim = anims[0];
      ctl.syncHeroRouteChoreography({ inHome: false, formalConv: conv, sw: true, sidebarSnap: null, checkCaustics: false });
      assert.equal(exitNoSnapAnim.canceled, true, '无 sidebarSnap 的 sw 路由跳转必须显式 cancel() 0.04 forwards 句柄');

      // 2b) 双分屏 GPU 滑入 / 收回（零 paneL 重光栅化 + 单 rAF + splitAnims 追踪取消）
      anims.length = 0;
      ctl.triggerSplitTransition(split, true);
      assert.equal(anims.length, 2, '开启双分屏应仅创建右栏位(240ms 纯位移淡入)与分隔线(180ms 淡入)共 2 条 GPU WAAPI，不碰 3000-el 左主栏');
      assert.equal(anims[0].el, paneR);
      assert.equal(anims[0].opts.duration, 240);
      assert.equal(anims[0].opts.delay, 0);
      assert.ok(anims[0].kfs.every((k) => !String(k.transform || '').includes('scale(')), '分屏右栏位严禁使用 scale()');
      assert.equal(anims[1].el, paneSep);
      assert.equal(anims[1].opts.duration, 180);
      assert.ok(anims.every((a) => a.el !== paneL), '严禁对左主栏 paneL 执行动画');
      assert.ok(anims.every((a) => a.paused && !a.played));
      flushRafFrame();
      assert.ok(anims.every((a) => a.played), '单 rAF 后必须统一 play() 分屏动画');
      const prevSplitAnims = [...anims];

      anims.length = 0;
      ctl.triggerSplitTransition(split, false);
      assert.equal(anims.length, 0, '关闭双分屏不动画 3000-el 左主栏 paneL，0 WAAPI 创建');
      assert.ok(prevSplitAnims.every((a) => a.canceled), '关闭双分屏必须取消并清空 splitAnims');

      // 2c) 发送发射动效 + 新发送气泡浮入
      anims.length = 0;
      ctl.triggerSendLaunch(sendBtn, sendBtn);
      assert.equal(anims.length, 2, 'triggerSendLaunch 应驱动输入框卡片微沉与按钮上扬 2 条 GPU WAAPI');
      const freshBubble = makeEl('DIV', { 'data-testid': 'user-message-bubble' });
      vp.appendChild(freshBubble);
      ctl.syncHeroRouteChoreography({ inHome: false, formalConv: conv, checkCaustics: false });
      assert.equal(anims.length, 3, '新发送用户气泡应通过 markFreshSentBubble 触发 1 条浮入 WAAPI');
      assert.equal(anims[2].el, freshBubble);
      // 再次 sync 不重复播放
      ctl.syncHeroRouteChoreography({ inHome: false, formalConv: conv, checkCaustics: false });
      assert.equal(anims.length, 3, '同一已播气泡绝不重复触发发射动画');

      // 2d) performance 模式与 motion="off" 优雅降级：0 WAAPI、0 残留锁
      for (const [attr, val] of [['data-ag-cs-perf-mode', 'performance'], ['data-ag-cs-motion', 'off']]) {
        html.setAttribute('data-ag-cs-perf-mode', 'balanced');
        html.setAttribute('data-ag-cs-motion', 'ultra');
        html.setAttribute(attr, val);
        anims.length = 0;
        ctl.prepareConvPressDip(rowB);
        ctl.prepareConvSwitchExit(rowB);
        ctl.triggerSplitTransition(split, true);
        ctl.triggerSendLaunch(sendBtn, sendBtn);
        assert.equal(anims.length, 0, `${attr}="${val}" 下必须完全降级：0 WAAPI 创建`);
        assert.equal(seat.getAttribute('data-ag-cs-swapping'), null, `${attr}="${val}" 下严禁残留 data-ag-cs-swapping`);
      }

      // 2e) 380ms 兜底定时触发时必先 cancel() 退场 fill:forwards 句柄再恢复，且 clearTransientTimers / destroy 必清空全部悬挂动画
      html.setAttribute('data-ag-cs-perf-mode', 'balanced');
      html.setAttribute('data-ag-cs-motion', 'ultra');
      const prevSetTimeout = globalThis.setTimeout;
      const prevClearTimeout = globalThis.clearTimeout;
      const capturedTimers = [];
      try {
        globalThis.setTimeout = (fn, ms) => { const id = capturedTimers.length + 1; capturedTimers.push({ id, fn, ms, cleared: false }); return id; };
        globalThis.clearTimeout = (id) => { const t = capturedTimers.find((x) => x.id === id); if (t) t.cleared = true; };
        anims.length = 0;
        ctl.prepareConvSwitchExit(rowB);
        assert.equal(anims.length, 1);
        const fallbackExitAnim = anims[0];
        assert.equal(fallbackExitAnim.opts.fill, 'forwards');
        const fallbackTimer = capturedTimers.find((t) => !t.cleared && t.ms === 380);
        assert.ok(fallbackTimer, 'prepareConvSwitchExit 必须设置 380ms 兜底恢复定时器');
        fallbackTimer.fn();
        assert.equal(fallbackExitAnim.canceled, true, '380ms 兜底触发前必须显式 cancel() 0.04 forwards 退场句柄');
        assert.equal(anims.length, 2, '380ms 兜底取消退场句柄后应播恢复动画回到 opacity:1');
        assert.equal(anims[1].el, vpWrap);
      } finally {
        globalThis.setTimeout = prevSetTimeout;
        globalThis.clearTimeout = prevClearTimeout;
      }

      anims.length = 0;
      ctl.prepareConvSwitchExit(rowB);
      ctl.triggerSplitTransition(split, true);
      assert.equal(anims.length, 3);
      ctl.clearTransientTimers();
      assert.ok(anims.every((a) => a.canceled), 'clearTransientTimers 必须显式 cancel() 全部悬挂 swapAnims 与 splitAnims');
      ctl.flushAllStreamArtifacts(true);
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCaf;
    }
  });

  test('composer horizontal inset and narrow footer 28px rail alignment contracts', () => {
    const css = fs.readFileSync(path.join(ROOT, 'src/frontend/style.css'), 'utf8');
    assert.ok(
      css.includes('&>div.relative.w-full{position:relative!important;') &&
        css.includes('padding:2px 0!important;') &&
        css.includes('& :is([data-lexical-editor="true"],p.pointer-events-none){padding-inline:6px!important}') &&
        css.includes('& p.pointer-events-none{inset-inline:0!important}'),
      'composer editor wrapper must tighten horizontal inset to 14px total and keep placeholder aligned'
    );
    assert.ok(
      css.includes('& :is([data-testid="send-button"],[data-testid="input-cancel-button"]){position:relative!important;inset:auto!important;width:28px!important;height:28px!important;min-width:28px!important;'),
      'send/cancel button must match the 28px footer rail'
    );
    assert.equal(css.includes('&[data-t~="5"]'), false, 'dead data-t~="5" footer rule must be replaced');
    assert.ok(
      css.includes('&[data-t~="2"]{gap:4px!important;&>div,&>div>div.flex{gap:4px!important}}'),
      'narrow footer data-t~="2" must tighten footer gaps'
    );
    assert.ok(
      css.includes('&[data-t~="2"] [data-testid="permissions-selector-trigger"]{gap:0!important;width:28px!important;min-width:28px!important;padding:0!important;justify-content:center!important}'),
      'narrow permissions trigger must center shield icon in a 28px square'
    );
    assert.ok(
      css.includes('& :is([data-testid="voice-live-pill"],[data-tooltip-id="input-send-button-record-tooltip"]){display:inline-flex!important;align-items:center!important;justify-content:center!important;flex-shrink:0!important;height:28px!important;width:28px!important;'),
      'voice-live-pill must center its child button cleanly via inline-flex'
    );
    const active = '.bg-red-600,[data-recording="true"],[data-phase="recording"],[data-phase="paused"]';
    assert.ok(css.includes(`[data-testid="voice-live-pill"]:is(${active}){width:auto!important;height:auto!important;min-height:28px!important}`));
    assert.ok(css.includes(`[data-testid="voice-live-pill"]:not(${active})>span:nth-child(2)`));
    assert.ok(!css.includes('[data-testid="voice-live-pill"]>span:nth-child(2)'));
    const pillLine = css.split('\n').find((l) => l.includes(':is([data-testid="entity-pill"],.inline-pill){text-decoration:none')) || '';
    assert.ok(
      pillLine.includes('max-width:100%!important') &&
        pillLine.includes('min-width:0!important') &&
        pillLine.includes('overflow:hidden!important') &&
        pillLine.includes('text-overflow:ellipsis!important') &&
        pillLine.includes('& :is(svg,img){flex-shrink:0}'),
      'entity-pill and inline-pill must truncate cleanly inside narrow panes without clipping border or shrinking icons'
    );
    const toolGroupLine = css.split('\n').find((l) => l.includes(':is([data-testid="tool-group-collapsible"],[data-testid="worked-for-collapsible"])+div{')) || '';
    assert.ok(
      toolGroupLine.includes('& .flex.flex-row{min-width:0;max-width:100%}'),
      'tool-group flex rows must allow horizontal shrinking within narrow panes'
    );
    const spBase = css.split('\n').find((l) => l.includes('[data-testid="step-plan-item"]{')) || '';
    assert.equal(spBase.includes('0 16px 38px'), false, 'inline step-plan card must not cast oversized 38px dark drop shadow across neighboring rows');
    const spLight = css.split('\n').find((l) => l.includes('& [data-testid="step-plan"]{background-color:var(--ag-cs-menu-bg-l,')) || '';
    assert.ok(spLight.includes('--ag-prism-sps:') && spLight.includes('var(--ag-prism-sps)!important'), 'light-mode step-plan must use tight grounded shadow (--ag-prism-sps) instead of bare --_fs2');
    assert.ok(
      css.includes('&[data-t~="2"] [data-testid="model-selector-trigger"]{gap:3px!important;padding:0 6px!important;&>svg:last-of-type{display:none!important}}') &&
        css.includes('&>svg{flex-shrink:0!important}'),
      'narrow data-t~="2" model trigger must keep SVG icons unshrunk and hide trailing chevron so quota gauge does not clip during running tasks'
    );
    const modelTrigBase = css.split('\n').find((l) => l.startsWith('& [data-testid="model-selector-trigger"]{')) || '';
    assert.ok(
      modelTrigBase.includes('display:flex!important;') && modelTrigBase.includes('min-width:28px!important;'),
      'model-selector-trigger must use display:flex (avoid block wrapper baseline offset) and min-width:28px'
    );
    assert.ok(
      css.includes(
        '&[data-t~="2"] [data-testid="model-selector-trigger"]{min-width:28px!important;padding:0 4px!important;justify-content:center!important;&>span:not(.ag-cs-model-glyph){display:none!important;margin:0!important}}'
      ),
      'narrow data-t~="2" model trigger must hide text span and center icon symmetrically'
    );
  });
});

describe("model-selector-resilience", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const ROOT = path.resolve(__dirname, '..');
  const require = createRequire(import.meta.url);

  globalThis.__agCodexEffortSliderDisableAutoBoot = true;
  const upstreamLib = require('../vendor/effort-slider/upstream-client.js');
  const sliderCoexist = require('../vendor/effort-slider/slider-coexist.js');
  const mgc = require('../src/frontend/model-glyph-crystal.js');
  const cdp = require('../cdp.js');

  /**
   * 构建支持 CSS 复合选择器、classList、捕获/冒泡事件分发与 React Fiber 挂载的轻量仿真 DOM。
   */
  function createSimEnv(options = {}) {
    const listenersByNode = new WeakMap();
    const winListeners = new Map();
    let fakeNow = 1000;
    let rafSeq = 0;
    const rafQueue = [];

    function makeClassList(el) {
      const tokens = () => String(el.className || '').trim().split(/\s+/).filter(Boolean);
      return {
        add(...cls) {
          const s = new Set(tokens());
          cls.forEach((c) => { if (c) s.add(c); });
          el.className = Array.from(s).join(' ');
        },
        remove(...cls) {
          const drop = new Set(cls);
          el.className = tokens().filter((c) => !drop.has(c)).join(' ');
        },
        contains(c) {
          return tokens().includes(c);
        },
        toggle(c, force) {
          const has = tokens().includes(c);
          const on = force === undefined ? !has : Boolean(force);
          if (on) this.add(c);
          else this.remove(c);
          return on;
        },
      };
    }

    function matchSimple(node, sel) {
      if (!node || node.nodeType !== 1) return false;
      let rest = sel.trim();
      if (!rest) return false;
      // tag prefix
      const tagM = rest.match(/^([a-zA-Z0-9_-]+)/);
      if (tagM) {
        if (node.tagName !== tagM[1].toUpperCase()) return false;
        rest = rest.slice(tagM[0].length);
      }
      while (rest.length > 0) {
        if (rest[0] === '#') {
          const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
          if (!m || node.id !== m[1]) return false;
          rest = rest.slice(m[0].length);
        } else if (rest[0] === '.') {
          const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
          if (!m || !node.classList.contains(m[1])) return false;
          rest = rest.slice(m[0].length);
        } else if (rest[0] === '[') {
          const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:(\^?=)"([^"]*)")?\]/);
          if (!m) return false;
          const val = node.getAttribute(m[1]);
          if (val === null) return false;
          if (m[2] === '=' && val !== m[3]) return false;
          if (m[2] === '^=' && !val.startsWith(m[3])) return false;
          rest = rest.slice(m[0].length);
        } else {
          return false;
        }
      }
      return true;
    }

    function matchesSelector(node, selectorList) {
      return String(selectorList)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .some((sel) => matchSimple(node, sel));
    }

    function makeEl(tag, opts = {}) {
      const attrs = new Map();
      const styleProps = new Map();
      const listeners = { capture: new Map(), bubble: new Map() };
      const el = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        children: [],
        childNodes: [],
        parentNode: null,
        parentElement: null,
        isConnected: true,
        hidden: false,
        className: opts.className || '',
        _text: opts.text || '',
        _visible: opts.visible !== false,
        style: {
          setProperty(k, v) { styleProps.set(k, String(v)); },
          getPropertyValue(k) { return styleProps.get(k) || ''; },
          removeProperty(k) { styleProps.delete(k); },
          get color() { return styleProps.get('color') || ''; },
          set color(v) { if (v) styleProps.set('color', String(v)); else styleProps.delete('color'); },
          get opacity() { return styleProps.get('opacity') || ''; },
          set opacity(v) { if (v) styleProps.set('opacity', String(v)); else styleProps.delete('opacity'); },
          get fontWeight() { return styleProps.get('fontWeight') || ''; },
          set fontWeight(v) { if (v) styleProps.set('fontWeight', String(v)); else styleProps.delete('fontWeight'); },
          get display() { return styleProps.get('display') || ''; },
          set display(v) { if (v) styleProps.set('display', String(v)); else styleProps.delete('display'); },
          get width() { return styleProps.get('width') || ''; },
          set width(v) { styleProps.set('width', String(v)); },
          get left() { return styleProps.get('left') || ''; },
          set left(v) { styleProps.set('left', String(v)); },
          get background() { return styleProps.get('background') || ''; },
          set background(v) { styleProps.set('background', String(v)); },
        },
        get id() { return attrs.get('id') || ''; },
        set id(v) { attrs.set('id', String(v)); },
        get firstChild() { return el.childNodes[0] || null; },
        get firstElementChild() { return el.children[0] || null; },
        get nextSibling() {
          if (!el.parentNode) return null;
          const arr = el.parentNode.childNodes;
          const idx = arr.indexOf(el);
          return idx >= 0 ? arr[idx + 1] || null : null;
        },
        get nextElementSibling() {
          if (!el.parentNode) return null;
          const arr = el.parentNode.children;
          const idx = arr.indexOf(el);
          return idx >= 0 ? arr[idx + 1] || null : null;
        },
        get textContent() {
          if (el.childNodes.length === 0) return el._text;
          return el.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
        },
        set textContent(v) {
          el._text = String(v ?? '');
          el.children = [];
          el.childNodes = [];
        },
        get innerHTML() { return el._innerHTML || ''; },
        set innerHTML(v) {
          el._innerHTML = String(v || '');
          if (!v) { el.children = []; el.childNodes = []; el._text = ''; }
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        hasAttribute(k) { return attrs.has(k); },
        removeAttribute(k) { attrs.delete(k); },
        checkVisibility() { return el._visible; },
        getBoundingClientRect() { return { left: 0, top: 0, width: 220, height: 28, right: 220, bottom: 28 }; },
        blur() {},
        focus() {},
        appendChild(child) {
          if (child.parentNode) child.parentNode.removeChild(child);
          child.parentNode = el;
          child.parentElement = el;
          child.isConnected = el.isConnected;
          el.childNodes.push(child);
          if (child.nodeType === 1) el.children.push(child);
          return child;
        },
        insertBefore(child, ref) {
          if (!ref) return el.appendChild(child);
          if (child.parentNode) child.parentNode.removeChild(child);
          child.parentNode = el;
          child.parentElement = el;
          child.isConnected = el.isConnected;
          const cnIdx = el.childNodes.indexOf(ref);
          if (cnIdx >= 0) el.childNodes.splice(cnIdx, 0, child);
          else el.childNodes.push(child);
          if (child.nodeType === 1) {
            el.children = el.childNodes.filter((n) => n.nodeType === 1);
          }
          return child;
        },
        removeChild(child) {
          const ci = el.childNodes.indexOf(child);
          if (ci >= 0) el.childNodes.splice(ci, 1);
          const ei = el.children.indexOf(child);
          if (ei >= 0) el.children.splice(ei, 1);
          child.parentNode = null;
          child.parentElement = null;
          child.isConnected = false;
          return child;
        },
        remove() { if (el.parentNode) el.parentNode.removeChild(el); },
        contains(other) {
          let cur = other;
          while (cur) {
            if (cur === el) return true;
            cur = cur.parentNode;
          }
          return false;
        },
        closest(sel) {
          let cur = el;
          while (cur && cur.nodeType === 1) {
            if (matchesSelector(cur, sel)) return cur;
            cur = cur.parentElement;
          }
          return null;
        },
        querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
        querySelectorAll(sel) {
          const out = [];
          const walk = (n) => {
            for (const c of n.children || []) {
              if (matchesSelector(c, sel)) out.push(c);
              walk(c);
            }
          };
          walk(el);
          return out;
        },
        addEventListener(type, fn, useCapture) {
          const bucket = useCapture ? listeners.capture : listeners.bubble;
          if (!bucket.has(type)) bucket.set(type, []);
          bucket.get(type).push(fn);
        },
        removeEventListener(type, fn, useCapture) {
          const bucket = useCapture ? listeners.capture : listeners.bubble;
          const arr = bucket.get(type);
          if (!arr) return;
          const idx = arr.indexOf(fn);
          if (idx >= 0) arr.splice(idx, 1);
        },
        dispatchEvent(ev) {
          const pathNodes = [];
          let cur = el;
          while (cur) {
            pathNodes.unshift(cur);
            cur = cur.parentElement;
          }
          ev.target = el;
          ev.defaultPrevented = false;
          ev._stopped = false;
          ev._immStopped = false;
          ev.preventDefault = () => { ev.defaultPrevented = true; };
          ev.stopPropagation = () => { ev._stopped = true; };
          ev.stopImmediatePropagation = () => { ev._stopped = true; ev._immStopped = true; };
          for (const node of pathNodes) {
            const ls = listenersByNode.get(node);
            const fns = ls ? [...(ls.capture.get(ev.type) || [])] : [];
            for (const fn of fns) {
              if (ev._immStopped) break;
              fn(ev);
            }
            if (ev._stopped) return !ev.defaultPrevented;
          }
          for (let i = pathNodes.length - 1; i >= 0; i--) {
            const node = pathNodes[i];
            const ls = listenersByNode.get(node);
            const fns = ls ? [...(ls.bubble.get(ev.type) || [])] : [];
            for (const fn of fns) {
              if (ev._immStopped) break;
              fn(ev);
            }
            if (ev._stopped) return !ev.defaultPrevented;
          }
          return !ev.defaultPrevented;
        },
      };
      el.classList = makeClassList(el);
      listenersByNode.set(el, listeners);
      if (opts.attrs) {
        for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
      }
      return el;
    }

    function makeText(v) {
      return { nodeType: 3, nodeValue: String(v), parentNode: null, parentElement: null };
    }

    const html = makeEl('html');
    const head = makeEl('head');
    const body = makeEl('body');
    html.appendChild(head);
    html.appendChild(body);

    let lsGets = 0;
    const lsMap = new Map();
    const localStorage = {
      getItem(k) { lsGets += 1; return lsMap.has(k) ? lsMap.get(k) : null; },
      setItem(k, v) { lsMap.set(k, String(v)); },
      removeItem(k) { lsMap.delete(k); },
      get _getCount() { return lsGets; },
    };

    const observers = [];
    class FakeMO {
      constructor(cb) {
        this.cb = cb;
        this.records = [];
        this.targets = new Map();
        observers.push(this);
      }
      observe(target, options) { this.targets.set(target, options); }
      disconnect() { this.records = []; this.targets.clear(); }
      takeRecords() { const r = this.records.slice(); this.records = []; return r; }
      trigger(recs) { this.cb(recs, this); }
    }

    const doc = {
      documentElement: html,
      head,
      body,
      hidden: false,
      activeElement: null,
      createElement: (t) => makeEl(t),
      createTextNode: (v) => makeText(v),
      getElementById: (id) => html.querySelector(`#${id}`),
      querySelector: (s) => html.querySelector(s),
      querySelectorAll: (s) => html.querySelectorAll(s),
      addEventListener(t, fn, c) { html.addEventListener(t, fn, c); },
      removeEventListener(t, fn, c) { html.removeEventListener(t, fn, c); },
    };

    const win = {
      document: doc,
      localStorage,
      MutationObserver: FakeMO,
      performance: { now: () => fakeNow },
      requestAnimationFrame(cb) {
        const id = ++rafSeq;
        rafQueue.push({ id, cb });
        return id;
      },
      cancelAnimationFrame(id) {
        const idx = rafQueue.findIndex((r) => r.id === id);
        if (idx >= 0) rafQueue.splice(idx, 1);
      },
      getComputedStyle: () => ({ backgroundColor: 'rgb(14, 14, 18)' }),
      matchMedia: () => ({ matches: false }),
      Event: class { constructor(t) { this.type = t; } },
      CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } },
      addEventListener(t, fn) {
        if (!winListeners.has(t)) winListeners.set(t, []);
        winListeners.get(t).push(fn);
      },
      removeEventListener(t, fn) {
        const arr = winListeners.get(t);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
      dispatchEvent(ev) {
        for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
      },
      __agCodexEffortSliderDisableAutoBoot: true,
      setTimeout,
      clearTimeout,
    };
    doc.defaultView = win;

    function makeTrigger(labelText, effortText = '') {
      const btn = makeEl('button', { attrs: { 'data-testid': 'model-selector-trigger', 'aria-label': `Select model, current: ${labelText}` } });
      const outer = makeEl('span', { className: 'min-w-0' });
      outer.appendChild(makeText(labelText));
      if (effortText) {
        const sp = makeEl('span', { className: 'opacity-70', text: ` ${effortText}` });
        outer.appendChild(sp);
      }
      btn.appendChild(outer);
      return btn;
    }

    function makePanel() {
      const panel = makeEl('div', { attrs: { 'data-testid': 'model-selector-panel' } });
      const listWrap = makeEl('div');
      panel.appendChild(listWrap);
      return { panel, listWrap };
    }

    function addGroupRow(listWrap, baseName, effortLabel) {
      const mi = makeEl('div', { attrs: { role: 'menuitem' }, className: 'agy-overlay-item text-secondary-foreground' });
      const gs = makeEl('span', { attrs: { 'data-testid': 'model-selector-effort-group', 'data-model-base': baseName }, text: baseName });
      const eff = makeEl('span', { text: effortLabel });
      mi.appendChild(gs);
      mi.appendChild(eff);
      listWrap.appendChild(mi);
      return { row: mi, groupSpan: gs, effortSpan: eff };
    }

    function addSingleRow(listWrap, label, omitAttr = false) {
      const attrs = { 'data-testid': 'model-selector-item' };
      if (!omitAttr) attrs['data-model-label'] = label;
      const row = makeEl('div', { attrs, text: label });
      listWrap.appendChild(row);
      return row;
    }

    function attachFiberChain(el, { selectorCtx, popoverProps, convId, globalModelCtx }) {
      const chain = [];
      if (selectorCtx) chain.push({ memoizedProps: { value: selectorCtx } });
      if (popoverProps) chain.push({ memoizedProps: popoverProps });
      if (convId !== undefined) chain.push({ memoizedProps: { conversationId: convId, placement: 'top-start' } });
      if (globalModelCtx) chain.push({ memoizedProps: { value: globalModelCtx } });
      for (let i = 0; i < chain.length - 1; i++) chain[i].return = chain[i + 1];
      el.__reactFiber$test = chain[0] || null;
    }

    function simulateNativeClick(target, nativeOnClick) {
      const pu = { type: 'pointerup', button: 0, bubbles: true };
      const mu = { type: 'mouseup', button: 0, bubbles: true };
      const ck = { type: 'click', button: 0, bubbles: true };
      const host = target.closest('[data-testid="model-selector-panel"],[role="menu"],[role="listbox"],.agy-overlay');
      let nativeCalled = false;
      const handler = (ev) => {
        nativeCalled = true;
        if (typeof nativeOnClick === 'function') nativeOnClick(ev);
      };
      if (host) host.addEventListener('click', handler, false);
      target.dispatchEvent(pu);
      target.dispatchEvent(mu);
      target.dispatchEvent(ck);
      if (host) host.removeEventListener('click', handler, false);
      return { pu, mu, ck, nativeCalled };
    }

    return {
      html, head, body, doc, win, localStorage, observers, rafQueue,
      makeEl, makeText, makeTrigger, makePanel, addGroupRow, addSingleRow, attachFiberChain, simulateNativeClick,
      advanceRaf() {
        const batch = rafQueue.splice(0, rafQueue.length);
        fakeNow += 16;
        for (const item of batch) item.cb(fakeNow);
        return batch.length;
      },
    };
  }

  test('Scenario 1 (Jio / 普通会员): 3.8 Flash 4档(含Minimal)联动保活，Claude (Thinking)/GPT-OSS/二次点击100%放行关闭菜单', () => {
    const env = createSimEnv();
    const flashMin = { label: 'Gemini 3.8 Flash (Minimal)', modelId: 'gemini-3.8-flash-minimal', value: 1317 };
    const flashLow = { label: 'Gemini 3.8 Flash (Low)', modelId: 'gemini-3.8-flash-low', value: 1320 };
    const flashMed = { label: 'Gemini 3.8 Flash (Medium)', modelId: 'gemini-3.8-flash-medium', value: 1319 };
    const flashHigh = { label: 'Gemini 3.8 Flash (High)', modelId: 'gemini-3.8-flash-high', value: 1318 };
    const claudeSon = { label: 'Claude Sonnet 4.6 (Thinking)', modelId: 'claude-sonnet-4-6-thinking', value: 1410 };
    const claudeOpus = { label: 'Claude Opus 4.6 (Thinking)', modelId: 'claude-opus-4-6-thinking', value: 1411 };
    const gptOss = { label: 'GPT-OSS 120B (Medium)', modelId: 'gpt-oss-120b-medium', value: 342 };

    const modelOptions = [flashMin, flashLow, flashMed, flashHigh, claudeSon, claudeOpus, gptOss];
    let selectedModel = claudeSon;
    let isOpen = true;
    const committed = [];

    const selectorCtx = {
      effortIndex: new Map([['gemini-3.8-flash', new Map([['minimal', flashMin], ['low', flashLow], ['medium', flashMed], ['high', flashHigh]])]]),
      modelOptions,
      get selectedModel() { return selectedModel; },
    };
    const popoverProps = {
      modelOptions,
      get selectedModel() { return selectedModel; },
      get open() { return isOpen; },
      setIsOpen(v) { isOpen = Boolean(v); },
      setSelectedModel(opt) { selectedModel = opt; isOpen = false; },
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation(label, convId, keepOpen) {
        committed.push({ label, convId, keepOpen });
        selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
      },
    };

    const trigger = env.makeTrigger('Claude Sonnet 4.6 (Thinking)');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    const flashRow = env.addGroupRow(listWrap, 'Gemini 3.8 Flash', 'Medium');
    const sonRow = env.addSingleRow(listWrap, claudeSon.label);
    const opusRow = env.addSingleRow(listWrap, claudeOpus.label);
    const gptRow = env.addSingleRow(listWrap, gptOss.label);
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, popoverProps, convId: 'conv-jio', globalModelCtx });

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
    assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1', 'Valid ctx + open panel must set data-ces-slider-ready="1"');
    assert.ok(panel.querySelector('.ces-ag-section'), 'Must mount effort slider section');

    // 1) 从 Claude Sonnet 4.6 (Thinking) 点击切换到 Gemini 3.8 Flash -> 拦截保持菜单常开，下方滑条联动为 4 档 (Minimal..High)
    const resSwitch = env.simulateNativeClick(flashRow.groupSpan, () => { isOpen = false; });
    assert.equal(resSwitch.pu._stopped, true);
    assert.equal(resSwitch.ck.defaultPrevented, true);
    assert.equal(resSwitch.nativeCalled, false, 'Switching to a new tunable multi-effort model must keep menu open');
    assert.equal(isOpen, true);
    assert.equal(committed.length, 1);
    assert.equal(committed[0].label, 'Gemini 3.8 Flash (Medium)');
    assert.equal(panel.querySelectorAll('.ces-tick').length, 4, '3.8 Flash must show 4 ticks (Minimal/Low/Medium/High)');

    // 键盘切到 Minimal 档验证联动
    const sliderRoot = panel.querySelector('.ces-root');
    sliderRoot.dispatchEvent({ type: 'keydown', key: 'Home' });
    assert.equal(selectedModel.label, 'Gemini 3.8 Flash (Minimal)');
    assert.equal(panel.querySelector('.ces-ag-effort-value').textContent, 'Minimal');

    // 2) 再次点击当前已选中的 Gemini 3.8 Flash -> 100% 放行原生事件让菜单关闭
    const resSecond = env.simulateNativeClick(flashRow.groupSpan, () => { isOpen = false; });
    assert.equal(resSecond.pu._stopped, false);
    assert.equal(resSecond.ck.defaultPrevented, false);
    assert.equal(resSecond.nativeCalled, true, 'Re-clicking already-selected model must pass through to close menu');
    assert.equal(isOpen, false);

    // 3) 重新打开菜单并点击 Claude Opus 4.6 (Thinking) 与 GPT-OSS 120B (Medium) -> 100% 放行原生关闭
    isOpen = true;
    for (const singleRow of [opusRow, gptRow, sonRow]) {
      isOpen = true;
      const r = env.simulateNativeClick(singleRow, () => { isOpen = false; });
      assert.equal(r.pu._stopped, false, `pointerup must pass through for ${singleRow.getAttribute('data-model-label')}`);
      assert.equal(r.mu._stopped, false);
      assert.equal(r.ck.defaultPrevented, false);
      assert.equal(r.nativeCalled, true);
      assert.equal(isOpen, false);
    }

    // 4) 面板关闭后 data-ces-slider-ready 立刻清除
    panel.remove();
    agObs.rescan();
    assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
    agObs.stop();
  });

  test('Orchestrator keeps the React text node and localized effort across scans, updates and teardown', () => {
    const env = createSimEnv();
    const { panel, listWrap } = env.makePanel();
    const row = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-orchestrator' } });
    const model = env.makeEl('span', { attrs: { 'data-testid': 'model-selector-orchestrator-model' }, className: 'opacity-70 text-sm' });
    const text = env.makeText('Gemini Neon 极高');
    model.appendChild(text);
    row.appendChild(env.makeEl('span', { text: 'Orchestrator' }));
    row.appendChild(model);
    row.appendChild(env.makeEl('svg'));
    listWrap.appendChild(row);
    env.body.appendChild(panel);
    const ctl = sliderCoexist.createEffortSliderController({ window: env.win, document: env.doc });
    const sync = () => ctl.sync({ effortSliderModule: 'on' });
    const parts = () => row.querySelectorAll('[data-ces-part="orch-effort"]');
    try {
      sync();
      const badge = model.nextSibling;
      assert.equal(model.firstChild, text);
      assert.equal(text.nodeValue, 'Gemini Neon');
      assert.equal(badge.getAttribute('data-ag-owned'), '1');
      assert.equal(badge.getAttribute('translate'), 'no');
      assert.equal(badge.style.color, '#8b5cf6');
      assert.equal(badge.style.fontWeight, '600');
      assert.equal(badge.style.opacity, '1');
      assert.equal(row.childNodes.map(n => n.textContent).join(' ').trim(), 'Orchestrator Gemini Neon 极高');
      sync();
      assert.equal(parts().length, 1);
      assert.equal(model.nextSibling, badge);
      const observer = env.observers.find(o => o.targets.get(model)?.characterData);
      const mutation = [{ type: 'characterData', target: text }];
      observer.trigger(mutation);
      assert.equal(ctl.getState().perfStats.executedScans, 0, 'own text edit must not rescan the panel');
      text.nodeValue = 'Claude Sonnet Medium';
      observer.trigger(mutation);
      assert.equal(text.nodeValue, 'Claude Sonnet');
      assert.equal(model.nextSibling.textContent, 'Medium');
      assert.equal(model.nextSibling.style.color, upstreamLib.valueColorFor('Medium', 1, 4, false, false, false));
      env.html.setAttribute('data-ag-cs-accent', 'mono');
      sync();
      assert.equal(model.nextSibling.style.color, '');
      text.nodeValue = 'Gemini Neon';
      sync();
      assert.equal(parts().length, 0);
      text.nodeValue = 'Gemini Neon Extra High';
      env.html.setAttribute('data-ag-cs-accent', 'cobalt');
      sync();
      assert.equal(model.nextSibling.textContent, 'Extra High');
      assert.equal(model.nextSibling.style.color, '#38bdf8');
      ctl.sync({ effortSliderModule: 'off' });
      assert.equal(parts().length, 0);
      assert.equal(text.nodeValue, 'Gemini Neon Extra High');
      env.observers.find(o => o.targets.has(env.body)).trigger([{ type: 'childList', target: model }]);
      assert.equal(parts().length, 0, 'memory guard must not restore tint while the slider is off');
      sync();
      text.nodeValue = 'Gemini Neon 低';
      ctl.destroy();
      assert.equal(text.nodeValue, 'Gemini Neon 低', 'cleanup must preserve newer host text');
      assert.equal(parts().length, 0);
    } finally { ctl.destroy(); }
  });

  test('Orchestrator row supplies the selected planner and uses its real three-level scale', () => {
    const env = createSimEnv();
    const { panel, listWrap } = env.makePanel();
    const row = env.makeEl('div', { attrs: { 'data-testid': 'model-selector-orchestrator' } });
    const model = env.makeEl('span', { attrs: { 'data-testid': 'model-selector-orchestrator-model' } });
    model.appendChild(env.makeText('Gemini Neon 高'));
    row.appendChild(env.makeEl('span', { text: 'Orchestrator' }));
    row.appendChild(model);
    listWrap.appendChild(row);
    env.body.appendChild(env.makeTrigger('Orchestrator'));
    env.body.appendChild(panel);
    const planners = ['Low', 'Medium', 'High'].map((level, i) => ({ label: 'Gemini Neon (' + level + ')', value: i + 1 }));
    const selectedModel = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 4 };
    const selectorCtx = {
      selectedModel, modelOptions: [...planners, selectedModel], effortIndex: new Map(),
      orchestratorPlanners: planners, orchestratorDefaultPlanner: planners[0], orchestratorPick: { select() {} },
    };
    env.attachFiberChain(panel, { selectorCtx });
    const ctl = sliderCoexist.createEffortSliderController({ window: env.win, document: env.doc });
    try {
      ctl.sync({ effortSliderModule: 'on' });
      ctl.sync({ effortSliderModule: 'on' });
      assert.equal(panel.querySelector('.ces-root').getAttribute('aria-valuenow'), '2');
      assert.equal(model.nextSibling.style.color, '#8b5cf6');
      model.firstChild.nodeValue = 'Gemini Neon 中';
      ctl.sync({ effortSliderModule: 'on' });
      assert.equal(panel.querySelector('.ces-root').getAttribute('aria-valuenow'), '1');
      assert.equal(model.nextSibling.style.color, upstreamLib.valueColorFor('Medium', 1, 3, false, false, false));
    } finally { ctl.destroy(); }
    assert.equal(model.textContent, 'Gemini Neon 中');
  });

  test('Orchestrator L2 submenu tints effort spans per model and clears cleanly on teardown', () => {
    const env = createSimEnv();
    const { panel } = env.makePanel();
    const sub = env.makeEl('div', { attrs: { role: 'menu', 'data-ag-cs-orch-l2': '1' } });
    const mkL2Row = (base, effText) => {
      const row = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'orchestrator-picker-row', 'data-model-base': base, 'data-ces-orch-row': '1' } });
      const wrap = env.makeEl('span');
      wrap.appendChild(env.makeEl('img', { attrs: { 'data-testid': 'model-selector-icon' } }));
      wrap.appendChild(env.makeEl('span', { text: base }));
      const eff = env.makeEl('span', { className: 'shrink-0 opacity-70', text: effText });
      wrap.appendChild(eff);
      const chevron = env.makeEl('span', { attrs: { 'data-ces-has-icon': '1' } });
      chevron.appendChild(env.makeEl('svg'));
      row.appendChild(wrap);
      row.appendChild(chevron);
      sub.appendChild(row);
      return { row, eff };
    };
    const neon = mkL2Row('Gemini Neon', '中');
    const claude = mkL2Row('Claude Opus 5.5', 'High');
    env.body.appendChild(panel);
    env.body.appendChild(sub);
    const ctl = sliderCoexist.createEffortSliderController({ window: env.win, document: env.doc });
    try {
      ctl.sync({ effortSliderModule: 'on' });
      assert.equal(neon.eff.getAttribute('data-ces-part'), 'orch-l2-effort');
      assert.equal(neon.eff.style.color, upstreamLib.valueColorFor('Medium', 1, 4, false, false, false));
      assert.equal(neon.eff.style.opacity, '1');
      assert.equal(neon.eff.style.fontWeight, '600');
      assert.equal(claude.eff.getAttribute('data-ces-part'), 'orch-l2-effort');
      assert.equal(claude.eff.style.color, upstreamLib.valueColorFor('High', 2, 4, false, false, false));

      env.html.setAttribute('data-ag-cs-accent', 'mono');
      ctl.sync({ effortSliderModule: 'on' });
      assert.equal(neon.eff.style.color, '');
      assert.equal(neon.eff.style.opacity, '');

      env.html.setAttribute('data-ag-cs-accent', 'follow');
      neon.eff.textContent = '极高';
      ctl.sync({ effortSliderModule: 'on' });
      assert.equal(neon.eff.style.color, '#8b5cf6');

      ctl.sync({ effortSliderModule: 'off' });
      assert.equal(neon.eff.hasAttribute('data-ces-part'), false);
      assert.equal(neon.eff.style.color, '');
      assert.equal(claude.eff.style.color, '');
    } finally { ctl.destroy(); }
  });

  test('Scenario 2 (Ultra 20x + v2.34.0): slug effortIndex + 无 eKa.Provider + 可调 Orchestrator 全链路正常', () => {
    const env = createSimEnv();
    const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
    const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
    const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
    const neonXHigh = { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
    const opusLow = { label: 'Claude Opus 5.5 (Low)', modelId: 'claude-opus-5-5-low', value: 1400 };
    const opusHigh = { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', value: 1402 };
    const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

    const planners = [neonLow, neonMed, neonHigh, neonXHigh];
    const modelOptions = [...planners, opusLow, opusHigh, orchNeon];
    let selectedModel = orchNeon;
    let isOpen = true;
    const orchSelectCalls = [];
    const unwrappedCalls = [];

    const selectorCtx = {
      effortIndex: new Map([
        ['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
        ['claude-opus-5-5', new Map([['low', opusLow], ['high', opusHigh]])],
      ]),
      modelOptions,
      get selectedModel() { return selectedModel; },
      orchestratorPlanners: planners,
      orchestratorPlannerIndex: new Map([['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])]]),
      orchestratorDefaultPlanner: neonXHigh,
      orchestratorPick: {
        model: null,
        select(v) { orchSelectCalls.push(v); this.model = v === 0 ? null : v; },
      },
    };
    const popoverProps = {
      modelOptions,
      get selectedModel() { return selectedModel; },
      get open() { return isOpen; },
      setIsOpen(v) { isOpen = Boolean(v); },
      setSelectedModel(opt) { unwrappedCalls.push(opt.label); selectedModel = opt; },
    };

    const trigger = env.makeTrigger('Orchestrator');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator' });
    listWrap.appendChild(orchRow);
    const opusRow = env.addGroupRow(listWrap, 'Claude Opus 5.5', 'High');
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, popoverProps, convId: 'conv-ultra' }); // 无 globalModelCtx (无 eKa.Provider)

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
    assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1');
    assert.equal(panel.getAttribute('data-ces-orch-tunable'), 'true');

    // 拖动/按键调整 Orchestrator planner 档位
    const sliderRoot = panel.querySelector('.ces-root');
    sliderRoot.dispatchEvent({ type: 'keydown', key: 'Home' });
    assert.equal(orchSelectCalls[0], neonLow.value, 'Orchestrator slider must invoke orchestratorPick.select');

    // 点击 Orchestrator 行本身不吞原生事件
    const rOrch = env.simulateNativeClick(orchRow, () => { isOpen = false; });
    assert.equal(rOrch.ck.defaultPrevented, false);
    assert.equal(rOrch.nativeCalled, true);

    // 点击新多档 Claude Opus 5.5 -> 降级走 unwrappedSetSelectedModel 并保持菜单常开
    isOpen = true;
    const rOpus = env.simulateNativeClick(opusRow.groupSpan);
    assert.equal(rOpus.ck.defaultPrevented, true);
    assert.deepEqual(unwrappedCalls, ['Claude Opus 5.5 (Low)']);
    assert.equal(selectedModel.label, 'Claude Opus 5.5 (Low)');
    assert.equal(isOpen, true);

    panel.remove();
    agObs.rescan();
    assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
    agObs.stop();
  });

  test('Scenario 3 (Antigravity v2.33 旧版): 展示名键 + eKa.Provider 提交正常，且提交失败时严格 Fail-Open', () => {
    const env = createSimEnv();
    const hLow = { label: 'Gemini 4 Hydrogen (Low)', modelId: 'h-low', value: 1 };
    const hHigh = { label: 'Gemini 4 Hydrogen (High)', modelId: 'h-high', value: 2 };
    const cLow = { label: 'Claude 4.5 (Low)', modelId: 'c-low', value: 3 };
    const cHigh = { label: 'Claude 4.5 (High)', modelId: 'c-high', value: 4 };
    let selectedModel = hLow;
    let shouldFailCommit = false;
    const commits = [];

    const selectorCtx = {
      effortIndex: new Map([
        ['Gemini 4 Hydrogen', new Map([['low', hLow], ['high', hHigh]])],
        ['Claude 4.5', new Map([['low', cLow], ['high', cHigh]])],
      ]),
      modelOptions: [hLow, hHigh, cLow, cHigh],
      get selectedModel() { return selectedModel; },
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation(label, convId, keepOpen) {
        if (shouldFailCommit) throw new Error('boom');
        commits.push({ label, convId, keepOpen });
        selectedModel = selectorCtx.modelOptions.find((o) => o.label === label) || selectedModel;
      },
    };

    const trigger = env.makeTrigger('Gemini 4 Hydrogen', 'Low');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    const cRow = env.addGroupRow(listWrap, 'Claude 4.5', 'High');
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, convId: 'conv-233', globalModelCtx });

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
    const rOk = env.simulateNativeClick(cRow.groupSpan);
    assert.equal(rOk.ck.defaultPrevented, true);
    assert.equal(commits.length, 1);
    assert.equal(commits[0].keepOpen, true);

    // 模拟提交失败 -> 切换到另一个未选中行时必须 Fail-Open 放行给原生点击
    shouldFailCommit = true;
    const hRow = env.addGroupRow(listWrap, 'Gemini 4 Hydrogen', 'Low');
    const rFail = env.simulateNativeClick(hRow.groupSpan);
    assert.equal(rFail.ck.defaultPrevented, false, 'Failed _commitAgOpt must NOT swallow click');
    assert.equal(rFail.nativeCalled, true, 'Failed _commitAgOpt must fall through to native click');
    agObs.stop();
  });

  test('Scenario 4 (未知老版 / 未来新版 Fiber 失效): 零挂载、不设 data-ces-slider-ready、点击 0 拦截 100% 透传', () => {
    const env = createSimEnv();
    const trigger = env.makeTrigger('Unknown Model');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    const gRow = env.addGroupRow(listWrap, 'Future Model X', 'High');
    const sRow = env.addSingleRow(listWrap, 'Future Model Y');
    env.body.appendChild(panel);
    // 刻意不挂任何 __reactFiber$

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
    assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false, 'Native submenu CSS must remain unhidden when Fiber ctx is null');
    assert.equal(panel.querySelector('.ces-ag-section'), null, 'Must not mount broken slider section when ctx is null');

    for (const target of [gRow.groupSpan, sRow]) {
      const res = env.simulateNativeClick(target);
      assert.equal(res.pu._stopped, false);
      assert.equal(res.mu._stopped, false);
      assert.equal(res.ck.defaultPrevented, false);
      assert.equal(res.ck._stopped, false);
      assert.equal(res.nativeCalled, true);
    }
    agObs.stop();
  });

  test('Scenario 5 (多触发器分屏 + 自定义模型 + 双 Observer 防互激 + 体积红线): 全部契约达成', async () => {
    const env = createSimEnv();

    // 1) 多触发器分屏：子代理触发器在前且被包裹在 [data-testid="subagent-tab-conversation"]，主触发器在后；panel 自带独立 Fiber
    const subWrap = env.makeEl('div', { attrs: { 'data-testid': 'subagent-tab-conversation' } });
    const subTrigger = env.makeTrigger('Subagent Old Model');
    subWrap.appendChild(subTrigger);
    env.body.appendChild(subWrap);

    const mainTrigger = env.makeTrigger('Main Model');
    env.body.appendChild(mainTrigger);
    const pickedTrig = upstreamLib.findAntigravityTrigger(env.doc);
    assert.equal(pickedTrig, mainTrigger, 'findAntigravityTrigger must skip subagent-tab-conversation trigger');

    // panel 拥有与 mainTrigger 不同的独立 Fiber 上下文，验证 getLiveContext 优先读取 panel
    const fLow = { label: 'Gemini 3.8 Flash (Low)', modelId: 'f-low', value: 10 };
    const fHigh = { label: 'Gemini 3.8 Flash (High)', modelId: 'f-high', value: 11 };
    const customOpt = { label: 'My Custom Endpoint', modelId: 'custom-1', isCustom: true, value: 99 };
    env.attachFiberChain(mainTrigger, {
      selectorCtx: { effortIndex: new Map(), modelOptions: [customOpt], selectedModel: customOpt },
      globalModelCtx: { setModelConfigByLabelForConversation() {} },
    });
    const { panel, listWrap } = env.makePanel();
    const flashRow = env.addGroupRow(listWrap, 'Gemini 3.8 Flash', 'Low');
    const customRow = env.addSingleRow(listWrap, 'My Custom Endpoint', true); // 缺失 data-model-label
    env.body.appendChild(panel);
    let activeModel = customOpt;
    env.attachFiberChain(panel, {
      selectorCtx: {
        effortIndex: new Map([['gemini-3.8-flash', new Map([['low', fLow], ['high', fHigh]])]]),
        modelOptions: [fLow, fHigh, customOpt],
        get selectedModel() { return activeModel; },
      },
      globalModelCtx: {
        setModelConfigByLabelForConversation(l) { activeModel = l === fHigh.label ? fHigh : fLow; },
      },
    });

    // 2) 通过 slider-coexist 启动，验证菜单打开期间 0ms 首开 + 32ms 合并节流
    const ctl = sliderCoexist.createEffortSliderController({ window: env.win, document: env.doc });
    ctl.sync({ effortSliderModule: 'on' });
    assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1');

    // 自定义模型 & 缺失 data-model-label 行 -> 100% 放行原生点击不吞死，且选中态回退匹配文本生效
    assert.equal(customRow.getAttribute('data-ces-model-selected'), 'true');
    const rCustom = env.simulateNativeClick(customRow);
    assert.equal(rCustom.ck.defaultPrevented, false);
    assert.equal(rCustom.nativeCalled, true);

    // 触发 50 次高频 DOM mutation（含 panel 内变化 + 被忽略的 glyph/caret 节点）-> 32ms 合并窗口内节流
    const mo = env.observers[0];
    const baseScans = ctl.getState().perfStats.executedScans;
    const glyphNode = env.makeEl('span', { className: 'ag-cs-panel-row-glyph' });
    panel.appendChild(glyphNode);
    for (let i = 0; i < 20; i++) mo.trigger([{ type: 'childList', target: glyphNode, addedNodes: [] }]);
    assert.equal(ctl.getState().perfStats.executedScans, baseScans, 'Ignored glyph mutations must execute 0 scans');

    for (let i = 0; i < 30; i++) mo.trigger([{ type: 'childList', target: flashRow.row, addedNodes: [] }]);
    const afterImmediate = ctl.getState().perfStats.executedScans;
    assert.ok(afterImmediate <= baseScans + 1, `Expected at most 1 immediate scan on open, got ${afterImmediate - baseScans}`);
    await new Promise((r) => setTimeout(r, 60));
    const afterWindow = ctl.getState().perfStats.executedScans;
    assert.ok(afterWindow <= baseScans + 2, `30 burst mutations inside open menu must coalesce into <=2 scans, got ${afterWindow - baseScans}`);

    // 2b) 菜单刚从 DOM 移除时（仅触发外层 body childList），节流器必须立即放行一次 flush 清理 data-ces-slider-ready
    assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1', 'data-ces-slider-ready must be 1 while panel is mounted');
    panel.remove();
    mo.trigger([{ type: 'childList', target: env.body, addedNodes: [], removedNodes: [panel] }]);
    assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false, 'Closing model panel must immediately clear data-ces-slider-ready without waiting for destroy()');

    // 3) readSettings 内存缓存校验：storage 事件失效后重读 1 次，后续 20 次读取 0 额外 getItem
    const getsBefore = env.localStorage._getCount;
    env.localStorage.setItem('ag.codexEffortSlider.settings.v1', JSON.stringify({ motion: 'fast', ticks: 'highlight' }));
    env.win.dispatchEvent(Object.assign(new env.win.Event('storage'), { key: 'ag.codexEffortSlider.settings.v1' }));
    for (let i = 0; i < 20; i++) {
      assert.equal(upstreamLib.motionMode(env.win, null, env.doc), 'fast');
    }
    assert.equal(env.localStorage._getCount - getsBefore, 1, 'readSettings must cache settings in memory instead of reading localStorage every frame');
    env.localStorage.setItem('ag.codexEffortSlider.settings.v1', JSON.stringify({ motion: 'quick', ticks: 'dim' }));
    env.win.dispatchEvent(Object.assign(new env.win.Event('storage'), { key: 'ag.codexEffortSlider.settings.v1' }));
    assert.equal(upstreamLib.motionMode(env.win, null, env.doc), 'quick', 'storage event must invalidate readSettings cache');
    assert.equal(env.localStorage._getCount - getsBefore, 2);

    // 4) ui-runtime OWN_PLUGIN_SELECTOR & 模型选择器展开保留桌宠交接动画校验
    const uiSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/ui-runtime.js'), 'utf8');
    assert.ok(uiSrc.includes('.ces-ag-section, .ces-set, #ag-codex-effort-slider-styles'));
    assert.equal(uiSrc.includes("document.querySelector?.('[data-testid=\"model-selector-panel\"]')"), false);

    // 5) model-glyph-crystal Orchestrator WebGL2 首帧 rAF 延后挂载与 teardown 取消
    let webglMountCalls = 0;
    const mCtl = mgc.createModelGlyphCrystalController({
      animatedIcons: null,
      crystalPrismCore: {
        mountCrystalPrismBar() {
          webglMountCalls += 1;
          return { step() {}, isIdle: () => true, setPointerClient() {}, setReduceMotion() {}, wake() {}, dispose() {} };
        },
      },
      isDestroyed: () => false,
      isComposerRestyleEnabled: () => true,
      isZh: () => true,
      isDarkTheme: () => true,
      motionReduced: () => false,
      getMinFrameGapMs: () => 0,
      canMountRealCanvas: () => true,
      getLastPointerPos: () => null,
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
    });
    const orchPanelEnv = createSimEnv();
    const { panel: orchPanel, listWrap: orchWrap } = orchPanelEnv.makePanel();
    const orchItem = orchPanelEnv.makeEl('button', { attrs: { 'data-selected': 'true' }, text: 'Orchestrator' });
    orchWrap.appendChild(orchItem);
    orchPanelEnv.body.appendChild(orchPanel);
    const prevDoc = globalThis.document;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;
    globalThis.document = orchPanelEnv.doc;
    globalThis.requestAnimationFrame = orchPanelEnv.win.requestAnimationFrame.bind(orchPanelEnv.win);
    globalThis.cancelAnimationFrame = orchPanelEnv.win.cancelAnimationFrame.bind(orchPanelEnv.win);
    try {
      mCtl.syncModelSelectorPanel({ isOrchestrator: true, brand: 'antigravity', tier: 'auto' });
      assert.equal(webglMountCalls, 0, 'First menu open must defer heavy WebGL2 shader compile to next rAF frame');
      mCtl.teardownCrystalMount();
      orchPanelEnv.advanceRaf();
      assert.equal(webglMountCalls, 0, 'teardownCrystalMount must cancel pending mountRafId before rAF fires');
    } finally {
      globalThis.document = prevDoc;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCaf;
    }

    // 6) 体积红线与 REMOVE_EXPRESSION 清理校验
    const expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
    const bytes = Buffer.byteLength(expr, 'utf8');
    assert.ok(bytes < 690 * 1024, `Default bundle must be strictly < 706,560 B (690 KiB), got ${bytes}`);
    assert.ok(bytes <= 704000, `Default bundle must stay <= 704,000 B, got ${bytes}`);
    const telemetryBytes = fs.statSync(path.join(ROOT, 'vendor', 'pulse-dashboard', 'telemetry-bar.js')).size;
    assert.ok(telemetryBytes < 31000, `telemetry-bar.js must stay < 31,000 B, got ${telemetryBytes}`);
    assert.ok(cdp.REMOVE_EXPRESSION.includes("'data-ces-slider-ready'"));

    ctl.destroy();
    assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
  });

  test('Scenario 6 (Pro 会员矩阵): 含 Argon/Flash/Claude/GPT-OSS 与只含 Argon 的 Orchestrator（无 Carbon），禁用态模型绝不误提交且 100% Fail-Open', () => {
    const env = createSimEnv();
    const argLow = { label: 'Gemini 4 Argon (Low)', modelId: 'gemini-4-argon-low', value: 1201 };
    const argMed = { label: 'Gemini 4 Argon (Medium)', modelId: 'gemini-4-argon-medium', value: 1202 };
    const argHigh = { label: 'Gemini 4 Argon (High)', modelId: 'gemini-4-argon-high', value: 1203 };
    const flashLow = { label: 'Gemini 3.8 Flash (Low)', modelId: 'gemini-3.8-flash-low', value: 1320 };
    const flashHigh = { label: 'Gemini 3.8 Flash (High)', modelId: 'gemini-3.8-flash-high', value: 1318 };
    const claudeSon = { label: 'Claude Sonnet 4.6 (Thinking)', modelId: 'claude-sonnet-4-6-thinking', value: 1410 };
    const gptOss = { label: 'GPT-OSS 120B (Medium)', modelId: 'gpt-oss-120b-medium', value: 342 };
    const neonLockedLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534, disabled: true };
    const neonLockedHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, disabled: true };
    const proDisabledLow = { label: 'Gemini 4 Pro Locked (Low)', modelId: 'gemini-4-pro-locked-low', value: 1550 };
    const proDisabledHigh = { label: 'Gemini 4 Pro Locked (High)', modelId: 'gemini-4-pro-locked-high', value: 1551 };
    const orchArgon = { label: 'Orchestrator (Argon)', modelId: 'gemini-pro-orchestrator-argon', value: 1299 };

    const planners = [argLow, argMed, argHigh]; // 只含 Argon（无 Carbon）
    const modelOptions = [
      argLow, argMed, argHigh, flashLow, flashHigh, claudeSon, gptOss,
      neonLockedLow, neonLockedHigh, proDisabledLow, proDisabledHigh, orchArgon,
    ];
    let selectedModel = orchArgon;
    let isOpen = true;
    const commits = [];
    const orchPicks = [];

    const selectorCtx = {
      effortIndex: new Map([
        ['gemini-4-argon', new Map([['low', argLow], ['medium', argMed], ['high', argHigh]])],
        ['gemini-3.8-flash', new Map([['low', flashLow], ['high', flashHigh]])],
        ['gemini-4-neon', new Map([['low', neonLockedLow], ['high', neonLockedHigh]])],
        ['gemini-4-pro-locked', new Map([['low', proDisabledLow], ['high', proDisabledHigh]])],
      ]),
      modelOptions,
      get selectedModel() { return selectedModel; },
      orchestratorPlanners: planners,
      orchestratorPlannerIndex: new Map([['gemini-4-argon', new Map([['low', argLow], ['medium', argMed], ['high', argHigh]])]]),
      orchestratorDefaultPlanner: argMed,
      orchestratorPick: { model: null, select(v) { orchPicks.push(v); this.model = v === 0 ? null : v; } },
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation(label) {
        commits.push(label);
        selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
      },
    };

    const trigger = env.makeTrigger('Orchestrator');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator' });
    listWrap.appendChild(orchRow);
    const argonRow = env.addGroupRow(listWrap, 'Gemini 4 Argon', 'Medium');
    const flashRow = env.addGroupRow(listWrap, 'Gemini 3.8 Flash', 'Low');
    env.addSingleRow(listWrap, claudeSon.label);
    env.addSingleRow(listWrap, gptOss.label);
    const neonAttrDisabledRow = env.addGroupRow(listWrap, 'Gemini 4 Neon', 'High');
    neonAttrDisabledRow.row.setAttribute('aria-disabled', 'true');
    const dataDisabledRow = env.addGroupRow(listWrap, 'Gemini 4 Pro Locked', 'Low');
    dataDisabledRow.row.setAttribute('data-disabled', '');
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, convId: 'conv-pro', globalModelCtx });

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });
    assert.equal(env.html.getAttribute('data-ces-slider-ready'), '1');

    // 1) 只含 Argon 的 Orchestrator 滑条联动正常，无 Carbon 不触发空引用异常
    const sliderRoot = panel.querySelector('.ces-root');
    assert.equal(panel.querySelectorAll('.ces-tick').length, 3);
    sliderRoot.dispatchEvent({ type: 'keydown', key: 'End' });
    assert.equal(orchPicks[0], argHigh.value);

    // 2) 禁用态行（aria-disabled="true" / targetOption.disabled===true / data-disabled）绝不调用 _commitAgOpt 且 100% 放行原生事件
    const commitsBeforeDisabled = commits.length;
    for (const disTarget of [neonAttrDisabledRow.groupSpan, dataDisabledRow.groupSpan]) {
      const rDis = env.simulateNativeClick(disTarget, () => { isOpen = false; });
      assert.equal(rDis.pu._stopped, false);
      assert.equal(rDis.mu._stopped, false);
      assert.equal(rDis.ck.defaultPrevented, false);
      assert.equal(rDis.nativeCalled, true);
    }
    assert.equal(commits.length, commitsBeforeDisabled, 'Disabled/restricted models must NEVER call _commitAgOpt');

    // 3) 切到可调 Gemini 4 Argon 与 Gemini 3.8 Flash 正常联动并保持菜单常开
    isOpen = true;
    const rArg = env.simulateNativeClick(argonRow.groupSpan);
    assert.equal(rArg.ck.defaultPrevented, true);
    assert.equal(selectedModel.label, 'Gemini 4 Argon (Medium)');
    assert.equal(isOpen, true);

    const rFlash = env.simulateNativeClick(flashRow.groupSpan);
    assert.equal(rFlash.ck.defaultPrevented, true);
    assert.equal(selectedModel.label, 'Gemini 3.8 Flash (Low)');
    assert.equal(panel.querySelectorAll('.ces-tick').length, 2);

    agObs.stop();
  });

  test('Scenario 7 (R1~R5 防风控加固): 拖动松手单次提交 + 零原型链篡改 + startCascade stage 缓存 + 零 Google 直连 + 节流/分帧折叠', async () => {
    // R1: 拖动跨越 4 档 (Low -> Medium -> High -> Extra)，pointerdown/pointermove 期间 0 次提交，pointerup 松手仅提交 1 次
    const env = createSimEnv();
    const commits = [];
    const rowEl = env.makeEl('div', { className: 'ces-ag-effort-row' });
    const valEl = env.makeEl('span', { className: 'ces-ag-effort-value' });
    const container = env.makeEl('div', { className: 'ces-inline' });
    rowEl.appendChild(valEl);
    rowEl.appendChild(container);
    env.body.appendChild(rowEl);

    let official = 'low';
    const mountR1 = upstreamLib.mountCodexEffortSlider({
      container,
      row: rowEl,
      valueElement: valEl,
      document: env.doc,
      window: env.win,
      seat: {
        isClaude: false,
        locked: false,
        effortLevels: [
          { effort: 'low', label: 'Low' },
          { effort: 'medium', label: 'Medium' },
          { effort: 'high', label: 'High' },
          { effort: 'xhigh', label: 'Extra' },
        ],
        get currentEffort() { return official; },
        selectEffort(item) {
          const eff = typeof item === 'string' ? item : item.effort;
          commits.push(eff);
          official = eff;
        },
      },
    });
    const track = container.querySelector('.ces-track');
    assert.ok(track);
    // track rect width = 220, usable = 220 - 28 = 192, centers at x = 14, 78, 142, 206
    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 14, pointerId: 1 });
    track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 78, pointerId: 1 });
    assert.equal(valEl.textContent, 'Medium', 'pointermove must update visual preview immediately');
    track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 142, pointerId: 1 });
    assert.equal(valEl.textContent, 'High');
    track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 206, pointerId: 1 });
    assert.equal(valEl.textContent, 'Extra');
    assert.equal(commits.length, 0, 'R1: dragging across 4 tiers must trigger 0 commits before pointerup');

    track.dispatchEvent({ type: 'pointerup', button: 0, clientX: 206, pointerId: 1 });
    assert.deepEqual(commits, ['xhigh'], 'R1: pointerup must commit exactly 1 time with final tier');

    // 拖出又拖回原档位再松手 -> 0 次提交
    track.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 206, pointerId: 2 });
    track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 78, pointerId: 2 });
    track.dispatchEvent({ type: 'pointermove', buttons: 1, clientX: 206, pointerId: 2 });
    track.dispatchEvent({ type: 'pointerup', button: 0, clientX: 206, pointerId: 2 });
    assert.equal(commits.length, 1, 'R1: dragging away and returning to official tier before pointerup must trigger 0 extra commits');
    mountR1.unmount();

    // R2: 源码与运行时零 HTMLElement.prototype.focus / Element.prototype.focus 篡改
    const upSrc = fs.readFileSync(path.join(ROOT, 'vendor', 'effort-slider', 'upstream-client.js'), 'utf8');
    assert.equal(upSrc.includes('HTMLElement.prototype'), false, 'R2: upstream-client.js must not reference HTMLElement.prototype');
    assert.equal(upSrc.includes('Element.prototype'), false, 'R2: upstream-client.js must not reference Element.prototype');

    const envR2 = createSimEnv();
    const editor = envR2.makeEl('div', { attrs: { contenteditable: 'true' } });
    let blurCalls = 0;
    editor.blur = () => { blurCalls += 1; };
    envR2.body.appendChild(editor);
    const oLow = { label: 'Gemini 4 Neon (Low)', modelId: 'n-low', value: 1 };
    const oHigh = { label: 'Gemini 4 Neon (High)', modelId: 'n-high', value: 2 };
    const cLow = { label: 'Claude 4.5 (Low)', modelId: 'c-low', value: 3 };
    const cHigh = { label: 'Claude 4.5 (High)', modelId: 'c-high', value: 4 };
    let selR2 = oLow;
    const { panel: pR2, listWrap: lwR2 } = envR2.makePanel();
    const cRowR2 = envR2.addGroupRow(lwR2, 'Claude 4.5', 'High');
    envR2.body.appendChild(pR2);
    envR2.attachFiberChain(pR2, {
      selectorCtx: {
        effortIndex: new Map([
          ['Gemini 4 Neon', new Map([['low', oLow], ['high', oHigh]])],
          ['Claude 4.5', new Map([['low', cLow], ['high', cHigh]])],
        ]),
        modelOptions: [oLow, oHigh, cLow, cHigh],
        get selectedModel() { return selR2; },
      },
      popoverProps: {
        modelOptions: [oLow, oHigh, cLow, cHigh],
        get selectedModel() { return selR2; },
        open: true,
        setIsOpen() {},
        setSelectedModel(opt) {
          selR2 = opt;
          envR2.doc.activeElement = editor;
          editor.dispatchEvent({ type: 'focus' });
        },
      },
    });
    const protoFocus = function () {};
    const FakeHTMLElement = { prototype: { focus: protoFocus } };
    const FakeElement = { prototype: { focus: protoFocus } };
    const prevHtmlEl = globalThis.HTMLElement;
    const prevEl = globalThis.Element;
    const prevDoc = globalThis.document;
    globalThis.HTMLElement = FakeHTMLElement;
    globalThis.Element = FakeElement;
    globalThis.document = envR2.doc;
    try {
      const obsR2 = upstreamLib.installAntigravityObserver({ document: envR2.doc, window: envR2.win, MutationObserver: envR2.win.MutationObserver });
      envR2.simulateNativeClick(cRowR2.groupSpan);
      assert.equal(FakeHTMLElement.prototype.focus, protoFocus, 'R2: HTMLElement.prototype.focus must stay untouched');
      assert.equal(FakeElement.prototype.focus, protoFocus, 'R2: Element.prototype.focus must stay untouched');
      assert.ok(blurCalls >= 1, 'R2: scoped focus listener on editor must neutralize focus theft without prototype mutation');
      obsR2.stop();
    } finally {
      if (prevHtmlEl === undefined) delete globalThis.HTMLElement; else globalThis.HTMLElement = prevHtmlEl;
      if (prevEl === undefined) delete globalThis.Element; else globalThis.Element = prevEl;
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    }

    // R3: sidebar-studio channel retired in v2.38 (ADR-007); confirm it is no longer registered
    assert.equal(cdp.findChannel('sidebar'), null, 'R3: sidebar-studio channel must remain retired in v2.38');

    // R4: cdp.js 主编译包零 translate.googleapis.com 直连，Daemon 离线直接提示 offline
    const expr = cdp.buildInjectExpression(cdp.DEFAULT_CONFIG);
    const googleTransRe = new RegExp(['translate', 'googleapis', 'com'].join('\\.'), 'i');
    assert.equal(googleTransRe.test(expr), false, 'R4: compiled bundle must contain zero translate.googleapis.com');
    assert.ok(Buffer.byteLength(expr, 'utf8') <= 704000, 'Default bundle must stay <= 704,000 B (< 690 KiB)');

    // R5: host-workbench-enhancer 分帧折叠（原 0 调用孤儿 compat/inline-widget.cjs 已物理移除）
    const hweSrc = fs.readFileSync(path.join(ROOT, 'src/frontend/host-workbench-enhancer.js'), 'utf8');
    const hweEnv = createSimEnv();
    const conv = hweEnv.makeEl('div', { attrs: { 'data-testid': 'conversation-view' } });
    const turn1 = hweEnv.makeEl('div', { attrs: { 'data-testid': 'user-input-step' } });
    const turn2 = hweEnv.makeEl('div', { attrs: { 'data-testid': 'user-input-step' } });
    conv.appendChild(turn1);
    let foldClicks = 0;
    for (let i = 0; i < 6; i++) {
      const b = hweEnv.makeEl('button', { attrs: { 'data-testid': 'worked-for-collapsible', 'aria-expanded': 'true' } });
      b.click = () => { foldClicks += 1; b.setAttribute('aria-expanded', 'false'); };
      b.compareDocumentPosition = (other) => (other === turn2 ? 2 : 4);
      conv.appendChild(b);
    }
    conv.appendChild(turn2);
    turn2.compareDocumentPosition = () => 2; // preceding relative to earlier nodes
    hweEnv.body.appendChild(conv);

    const hweSb = {
      document: hweEnv.doc,
      window: hweEnv.win,
      requestAnimationFrame: hweEnv.win.requestAnimationFrame.bind(hweEnv.win),
      cancelAnimationFrame: hweEnv.win.cancelAnimationFrame.bind(hweEnv.win),
      performance: hweEnv.win.performance,
      MutationObserver: hweEnv.win.MutationObserver,
      ResizeObserver: class { observe() {} disconnect() {} },
      getComputedStyle: hweEnv.win.getComputedStyle,
      setTimeout,
      clearTimeout,
      Map, Set, WeakMap, WeakSet, Array, Object, Math, Number, String, Boolean,
    };
    hweSb.window = hweSb;
    hweSb.globalThis = hweSb;
    vm.runInNewContext(hweSrc, hweSb);
    const hweCtl = hweSb.__agPrismHostEnhancer.createHostEnhancerController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      isZh: () => true,
      getLang: () => 'zh-CN',
      setAttrIfChanged: (el, k, v) => el.setAttribute(k, v),
      runGuardedMut: (fn) => fn(),
    });
    const totalFold = hweCtl.foldHistoricalSteps();
    assert.equal(totalFold, 6, 'R5: foldHistoricalSteps must return total matched count');
    assert.equal(foldClicks, 2, 'R5: first frame must click only 2 collapsibles');
    hweEnv.advanceRaf();
    assert.equal(foldClicks, 4, 'R5: second frame clicks next 2 collapsibles');
    hweCtl.destroy();
    hweEnv.advanceRaf();
    assert.equal(foldClicks, 4, 'R5: destroy() must cancel remaining pending foldRafId');
  });

  test('Scenario 8 (Orchestrator 集群切入 + 右侧子菜单选型保持常开): 点击集群行与子菜单均不退出选择页且严格 Fail-Open（含中英 L3 与共享外层防误伤）', () => {
    const env = createSimEnv();
    const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
    const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
    const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
    const neonXHigh = { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
    const carbLow = { label: 'Gemini 4 Carbon (Low)', modelId: 'gemini-4-carbon-low', value: 1520 };
    const carbMed = { label: 'Gemini 4 Carbon (Medium)', modelId: 'gemini-4-carbon-medium', value: 1521 };
    const carbHigh = { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522 };
    const opusLow = { label: 'Claude Opus 5.5 (Low)', modelId: 'claude-opus-5-5-low', value: 1400 };
    const opusMed = { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', value: 1401 };
    const opusHigh = { label: 'Claude Opus 5.5 (High)', modelId: 'claude-opus-5-5-high', value: 1402 };
    const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

    const planners = [neonLow, neonMed, neonHigh, neonXHigh, carbLow, carbMed, carbHigh, opusLow, opusMed, opusHigh];
    const modelOptions = [...planners, orchNeon];
    let selectedModel = neonXHigh;
    let isOpen = true;
    const commits = [];
    const orchPicks = [];

    const plannerIdx = new Map([
      ['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
      ['gemini-4-carbon', new Map([['low', carbLow], ['medium', carbMed], ['high', carbHigh]])],
      ['claude-opus-5-5', new Map([['low', opusLow], ['medium', opusMed], ['high', opusHigh]])],
    ]);
    const selectorCtx = {
      effortIndex: plannerIdx,
      modelOptions,
      get selectedModel() { return selectedModel; },
      orchestratorPlanners: planners,
      orchestratorPlannerIndex: plannerIdx,
      orchestratorDefaultPlanner: neonXHigh,
      orchestratorPick: {
        model: null,
        select(v) { orchPicks.push(v); this.model = v === 0 ? null : v; },
      },
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation(label, convId, keepOpen) {
        commits.push({ label, convId, keepOpen });
        selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
      },
    };

    const trigger = env.makeTrigger('Gemini 4 Neon', 'Extra');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    const neonRow = env.addGroupRow(listWrap, 'Gemini 4 Neon', 'Extra');
    const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator Gemini 4 Neon Extra New' });
    listWrap.appendChild(orchRow);
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, convId: 'conv-orch-8', globalModelCtx });

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });

    // 校验 SLIDER_CSS 使用标准合法的顶层选择器（不含 Chromium 静默丢弃的 :is(>svg...)）
    const sliderStyle = env.doc.getElementById('ag-codex-effort-slider-styles');
    assert.ok(sliderStyle, 'Slider style tag must be injected');
    assert.equal(sliderStyle.textContent.includes(':is(>svg'), false, 'SLIDER_CSS must NOT contain invalid :is(>svg...) relative selector');
    assert.equal(
      sliderStyle.textContent.includes("[data-ces-orch-row='1']>svg:last-child:not(:first-child):not(.lucide-check)"),
      true,
      'SLIDER_CSS must use standard top-level selector to hide L2 chevron arrow'
    );

    // 1) 从普通模型 (Gemini 4 Neon) 初次点击 Orchestrator 行 -> 拦截关闭并保持选择页常开
    const rEnterOrch = env.simulateNativeClick(orchRow, () => { isOpen = false; });
    assert.equal(rEnterOrch.pu._stopped, true);
    assert.equal(rEnterOrch.ck.defaultPrevented, true);
    assert.equal(rEnterOrch.nativeCalled, false, 'Switching from normal model to Orchestrator must keep menu open');
    assert.equal(isOpen, true);
    assert.equal(selectedModel, orchNeon);
    assert.equal(panel.getAttribute('data-ces-orch-tunable'), 'true');
    assert.equal(orchRow.getAttribute('data-ces-model-selected'), 'true');
    assert.equal(neonRow.row.getAttribute('data-ces-model-selected'), 'false');

    // 2) 再次点击已选中的 Orchestrator 行 -> 放行原生事件关闭菜单
    const rSecondOrch = env.simulateNativeClick(orchRow, () => { isOpen = false; });
    assert.equal(rSecondOrch.ck.defaultPrevented, false);
    assert.equal(rSecondOrch.nativeCalled, true);
    assert.equal(isOpen, false);
    isOpen = true;

    // 3) 挂载右侧 Orchestrator Layer 2 规划模型子菜单（sibling portal）+ Layer 3 推理档位子菜单（Low / Medium ✓ / High）+ 无关右键菜单
    const subOverlay = env.makeEl('div', { className: 'agy-overlay' });
    const subMenu = env.makeEl('div', { attrs: { role: 'menu' } });
    const subNeon = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Neon Medium' });
    const subCarb = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Carbon Medium' });
    const subOpus = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Claude Opus 5.5 Medium' });
    const subDis = env.makeEl('div', { attrs: { role: 'menuitemradio', 'aria-disabled': 'true' }, text: 'Gemini 4 Carbon Medium' });
    subMenu.appendChild(subNeon);
    subMenu.appendChild(subCarb);
    subMenu.appendChild(subOpus);
    subMenu.appendChild(subDis);
    subOverlay.appendChild(subMenu);
    env.body.appendChild(subOverlay);

    const l3Overlay = env.makeEl('div', { className: 'agy-overlay' });
    const l3Menu = env.makeEl('div', { attrs: { role: 'menu' } });
    l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Low' }));
    l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Medium ✓' }));
    l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'High' }));
    l3Overlay.appendChild(l3Menu);
    env.body.appendChild(l3Overlay);

    // 中文汉化后的 L3 纯档位子菜单，且与 L2 共享同一外层 .agy-overlay 容器 -> 必须仅隐藏中文 L3 菜单，绝不可误藏共享的 subOverlay！
    const zhL3Menu = env.makeEl('div', { attrs: { role: 'menu' } });
    zhL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: '低' }));
    zhL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: '中等 ✓' }));
    zhL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: '高思考' }));
    zhL3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitem' }, text: '超高' }));
    subOverlay.appendChild(zhL3Menu);

    const unrelatedMenu = env.makeEl('div', { attrs: { role: 'menu' } });
    const copyItem = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Copy' });
    const pasteItem = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Paste' });
    unrelatedMenu.appendChild(copyItem);
    unrelatedMenu.appendChild(pasteItem);
    env.body.appendChild(unrelatedMenu);

    agObs.rescan();
    assert.equal(subMenu.getAttribute('data-ag-cs-model-submenu'), '1');
    assert.equal(subMenu.getAttribute('data-ag-cs-orch-l2'), '1');
    assert.equal(subOverlay.getAttribute('data-ag-cs-model-submenu'), '1');
    assert.equal(subNeon.getAttribute('data-ces-orch-row'), '1');
    assert.equal(subNeon.getAttribute('data-ces-model-selected'), 'true');
    assert.equal(l3Menu.getAttribute('data-ag-cs-orch-l3'), '1', 'Redundant Layer 3 effort submenu must be hidden');
    assert.equal(l3Overlay.getAttribute('data-ag-cs-orch-l3'), '1', 'Layer 3 dedicated overlay must be hidden');
    assert.equal(zhL3Menu.getAttribute('data-ag-cs-orch-l3'), '1', 'Localized Chinese Layer 3 effort submenu must be hidden');
    assert.equal(subOverlay.hasAttribute('data-ag-cs-orch-l3'), false, 'Shared overlay containing Layer 2 must NEVER be hidden as Layer 3');
    assert.equal(unrelatedMenu.hasAttribute('data-ag-cs-model-submenu'), false, 'Unrelated context menu must never be touched');
    assert.equal(unrelatedMenu.hasAttribute('data-ag-cs-orch-l3'), false, 'Unrelated context menu must never be hidden as Layer 3');

    // 4) 在 Layer 2 子菜单中点击 Claude Opus 5.5 -> 拦截 pointerdown/mousedown/pointerup/mouseup/click、保持常开并切到 claude 主题
    const pdEv = { type: 'pointerdown', button: 0, bubbles: true };
    const mdEv = { type: 'mousedown', button: 0, bubbles: true };
    subOpus.dispatchEvent(pdEv);
    subOpus.dispatchEvent(mdEv);
    assert.equal(pdEv._stopped, true, 'pointerdown on Layer 2 planner must be stopped');
    assert.equal(mdEv._stopped, true, 'mousedown on Layer 2 planner must be stopped');
    assert.equal(mdEv.defaultPrevented, true, 'mousedown on Layer 2 planner must preventDefault to avoid blur-close');

    const rPickOpus = env.simulateNativeClick(subOpus, () => { isOpen = false; });
    assert.equal(rPickOpus.pu._stopped, true);
    assert.equal(rPickOpus.ck.defaultPrevented, true);
    assert.equal(rPickOpus.nativeCalled, false, 'Clicking new Orchestrator planner in submenu must keep model selector open');
    assert.equal(isOpen, true);
    assert.equal(orchPicks[orchPicks.length - 1], opusMed.value);
    assert.equal(subOpus.getAttribute('data-ces-model-selected'), 'true');
    assert.equal(subNeon.getAttribute('data-ces-model-selected'), 'false');
    assert.equal(panel.querySelector('.ces-root').getAttribute('data-theme'), 'claude');

    // 立即拖动/按键调整刚刚切到的 Claude Opus 5.5 档位 (Home -> Low)
    panel.querySelector('.ces-root').dispatchEvent({ type: 'keydown', key: 'Home' });
    assert.equal(orchPicks[orchPicks.length - 1], opusLow.value);

    // 5) 禁用 planner 与无关菜单 100% Fail-Open
    const picksBeforeDis = orchPicks.length;
    const rDis = env.simulateNativeClick(subDis, () => { isOpen = false; });
    assert.equal(rDis.ck.defaultPrevented, false);
    assert.equal(rDis.nativeCalled, true);
    assert.equal(orchPicks.length, picksBeforeDis);

    isOpen = true;
    const rCopy = env.simulateNativeClick(copyItem, () => { isOpen = false; });
    assert.equal(rCopy.ck.defaultPrevented, false);
    assert.equal(rCopy.nativeCalled, true);

    // 6) 先切回普通模型 Gemini 4 Neon，再直接点无 role="menu" 的 .agy-overlay + <button> 形态 Layer 2 -> 真正拦截冒泡、同时切入 Orchestrator + Carbon 且保持常开
    subOverlay.remove();
    agObs.rescan();
    const btnOverlay = env.makeEl('div', { className: 'agy-overlay' });
    const btnNeon = env.makeEl('button', { text: 'Gemini 4 Neon Medium' });
    const btnCarb = env.makeEl('button', { text: 'Gemini 4 Carbon Medium' });
    btnOverlay.appendChild(btnNeon);
    btnOverlay.appendChild(btnCarb);
    env.body.appendChild(btnOverlay);
    agObs.rescan();
    assert.equal(btnOverlay.getAttribute('data-ag-cs-orch-l2'), '1', 'Overlay without role=menu containing button planner rows must still be detected as Layer 2');

    isOpen = true;
    const rBackNeon = env.simulateNativeClick(neonRow.groupSpan, () => { isOpen = false; });
    assert.equal(rBackNeon.ck.defaultPrevented, true);
    assert.equal(selectedModel.label.startsWith('Gemini 4 Neon'), true);
    assert.equal(isOpen, true);

    // 校验 simulateNativeClick 对 .agy-overlay 真正挂载了冒泡监听，且点击未选中的 btnCarb 会被拦截，再次点击已选中的 btnCarb 会 Fail-Open 触发原生冒泡
    const rDirectCarb = env.simulateNativeClick(btnCarb, () => { isOpen = false; });
    assert.equal(rDirectCarb.ck.defaultPrevented, true);
    assert.equal(rDirectCarb.nativeCalled, false, 'Clicking .agy-overlay button planner must intercept click before bubbling to .agy-overlay');
    assert.equal(isOpen, true);
    assert.equal(selectedModel, orchNeon);
    assert.equal(orchPicks[orchPicks.length - 1], carbMed.value);
    assert.equal(btnCarb.getAttribute('data-ces-model-selected'), 'true');

    const rRepeatCarb = env.simulateNativeClick(btnCarb, () => { isOpen = false; });
    assert.equal(rRepeatCarb.ck.defaultPrevented, false, 'Re-clicking already selected planner must Fail-Open');
    assert.equal(rRepeatCarb.nativeCalled, true, 'simulateNativeClick must actually observe bubbling on .agy-overlay when Fail-Open');

    // 7) 面板关闭后自动解绑 Layer 2 监听并清理 Layer 2 / Layer 3 标记
    panel.remove();
    agObs.rescan();
    assert.equal(btnOverlay.hasAttribute('data-ag-cs-model-submenu'), false);
    assert.equal(btnOverlay.hasAttribute('data-ag-cs-orch-l2'), false);
    assert.equal(btnCarb.hasAttribute('data-ces-orch-row'), false);
    assert.equal(l3Menu.hasAttribute('data-ag-cs-orch-l3'), false);
    assert.equal(l3Overlay.hasAttribute('data-ag-cs-orch-l3'), false);

    // 8) 残留脏属性时 stop() 必须通过 _clrAgDom 彻底兜底清理
    btnOverlay.setAttribute('data-ag-cs-model-submenu', '1');
    btnOverlay.setAttribute('data-ag-cs-orch-l2', '1');
    l3Menu.setAttribute('data-ag-cs-orch-l3', '1');
    btnCarb.setAttribute('data-ces-orch-row', '1');
    env.html.setAttribute('data-ces-slider-ready', '1');
    agObs.stop();
    assert.equal(btnOverlay.hasAttribute('data-ag-cs-model-submenu'), false);
    assert.equal(btnOverlay.hasAttribute('data-ag-cs-orch-l2'), false);
    assert.equal(l3Menu.hasAttribute('data-ag-cs-orch-l3'), false);
    assert.equal(btnCarb.hasAttribute('data-ces-orch-row'), false);
    assert.equal(env.html.hasAttribute('data-ces-slider-ready'), false);
  });

  test('Scenario 9 (PR #12 + Issue #16): valEl 逻辑档位追踪 + _sameEffTxt 覆盖简繁英别名，首次挂载零闪英文/零 rise 闪烁且卸载清缓存', () => {
    const env = createSimEnv();
    const rowEl = env.makeEl('div', { className: 'ces-ag-effort-row' });
    const valEl = env.makeEl('span', { className: 'ces-ag-effort-value' });
    const container = env.makeEl('div', { className: 'ces-inline' });
    rowEl.appendChild(valEl);
    rowEl.appendChild(container);
    env.body.appendChild(rowEl);

    let official = 'medium';
    const mount = upstreamLib.mountCodexEffortSlider({
      container,
      row: rowEl,
      valueElement: valEl,
      document: env.doc,
      window: env.win,
      seat: {
        isClaude: false,
        locked: false,
        effortLevels: [
          { effort: 'minimal', label: 'Minimal' },
          { effort: 'low', label: 'Low' },
          { effort: 'medium', label: 'Medium' },
          { effort: 'high', label: 'High' },
          { effort: 'xhigh', label: 'Extra' },
        ],
        get currentEffort() { return official; },
        selectEffort() {},
      },
    });

    // 1) Initial mount fills empty valEl without replaying ces-text-rise
    assert.equal(valEl.textContent, 'Medium');
    assert.equal(valEl.classList.contains('ces-text-rise'), false, 'Initial mount must not trigger rise flicker');

    // 2) External i18n rewrites (Simplified/Traditional/Parenthesized/Unknown locale) cause 0 overwrites and 0 rise animations
    for (const localized of ['中', '中等', '（中等）', '中等思考', 'Moyen']) {
      valEl.textContent = localized;
      mount.refresh();
      assert.equal(valEl.textContent, localized, `refresh() must preserve external translation "${localized}"`);
      assert.equal(valEl.classList.contains('ces-text-rise'), false);
      assert.equal(valEl.classList.contains('is-claude-changing'), false);
    }

    // 3) Empty DOM with non-empty target must self-heal back to target label
    valEl.textContent = '';
    mount.refresh();
    assert.equal(valEl.textContent, 'Medium', 'Empty valEl must be rewritten when logical label is non-empty');

    // 4) Genuine tier transition updates text and triggers rise animation once
    valEl.textContent = '中等';
    official = 'high';
    mount.refresh();
    assert.equal(valEl.textContent, 'High');
    assert.equal(valEl.classList.contains('ces-text-rise'), true, 'Real tier transition must still trigger rise animation');

    // Traditional Chinese alias for xhigh pre-populated before mount must not flash English or replay rise
    mount.unmount();
    assert.equal(valEl.__cesLastLabel, undefined, 'unmount() must clear __cesLastLabel to avoid stale cache on remount');

    valEl.classList.remove('ces-text-rise', 'is-claude-changing');
    valEl.textContent = '（極高思考）';
    official = 'xhigh';
    const remount = upstreamLib.mountCodexEffortSlider({
      container,
      row: rowEl,
      valueElement: valEl,
      document: env.doc,
      window: env.win,
      seat: {
        isClaude: false,
        locked: false,
        effortLevels: [
          { effort: 'low', label: 'Low' },
          { effort: 'medium', label: 'Medium' },
          { effort: 'high', label: 'High' },
          { effort: 'xhigh', label: 'Extra' },
        ],
        get currentEffort() { return official; },
        selectEffort() {},
      },
    });
    assert.equal(valEl.textContent, '（極高思考）', 'Initial mount on pre-localized Traditional Chinese valEl must not flash English');
    assert.equal(valEl.classList.contains('ces-text-rise'), false, 'Initial mount on pre-localized valEl must not trigger rise');
    remount.unmount();
  });

  test('Scenario 10 (PR #12 + Issue #16): 三处统一防乒乓 (valEl / effortSpan / sib) + allInsideSlider 自激抑制 + 关滑块清缓存', () => {
    const env = createSimEnv();
    const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
    const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
    const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
    const neonXHigh = { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
    const carbLow = { label: 'Gemini 4 Carbon (Low)', modelId: 'gemini-4-carbon-low', value: 1520 };
    const carbMed = { label: 'Gemini 4 Carbon (Medium)', modelId: 'gemini-4-carbon-medium', value: 1521 };
    const carbHigh = { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522 };
    const modelOptions = [neonLow, neonMed, neonHigh, neonXHigh, carbLow, carbMed, carbHigh];
    let selectedModel = neonMed;

    const selectorCtx = {
      effortIndex: new Map([
        ['gemini-4-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
        ['gemini-4-carbon', new Map([['low', carbLow], ['medium', carbMed], ['high', carbHigh]])],
      ]),
      modelOptions,
      get selectedModel() { return selectedModel; },
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation(label) {
        selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
      },
    };

    const trigger = env.makeTrigger('Gemini 4 Neon', 'Medium');
    const effortSpan = trigger.querySelector('span.opacity-70');
    env.body.appendChild(trigger);

    const { panel, listWrap } = env.makePanel();
    const neonRow = env.addGroupRow(listWrap, 'Gemini 4 Neon', 'Medium');
    const carbRow = env.addGroupRow(listWrap, 'Gemini 4 Carbon', 'Medium');
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, convId: 'conv-i18n-10', globalModelCtx });
    env.attachFiberChain(trigger, { selectorCtx, convId: 'conv-i18n-10', globalModelCtx });

    const agObs = upstreamLib.installAntigravityObserver({
      document: env.doc,
      window: env.win,
      MutationObserver: env.win.MutationObserver,
    });

    const valEl = panel.querySelector('.ces-ag-effort-value');
    assert.ok(valEl, 'Slider value element must be mounted');
    assert.equal(valEl.textContent, 'Medium');
    assert.equal(valEl.classList.contains('ces-text-rise'), false, 'Panel mount must not replay ces-text-rise');

    // Simulate external Chinese i18n rewriting all three sites simultaneously
    valEl.textContent = '中等';
    effortSpan.textContent = ' 中等';
    neonRow.effortSpan.textContent = '中等';
    carbRow.effortSpan.textContent = '中思考';

    let valWrites = 0, trigWrites = 0, sibWrites = 0;
    const wrapTextWrite = (el, onWrite) => {
      const desc = Object.getOwnPropertyDescriptor(el, 'textContent');
      Object.defineProperty(el, 'textContent', {
        configurable: true,
        get: desc.get,
        set(v) { onWrite(v); desc.set.call(this, v); },
      });
    };
    wrapTextWrite(valEl, () => { valWrites += 1; });
    wrapTextWrite(effortSpan, () => { trigWrites += 1; });
    wrapTextWrite(neonRow.effortSpan, () => { sibWrites += 1; });

    // Multiple rescans with unchanged tier must cause ZERO overwrites on all 3 sites
    for (let i = 0; i < 5; i += 1) agObs.rescan();
    assert.equal(valWrites, 0, 'valEl must have 0 ping-pong overwrites');
    assert.equal(trigWrites, 0, 'trigger effortSpan must have 0 ping-pong overwrites');
    assert.equal(sibWrites, 0, 'menu row sib must have 0 ping-pong overwrites');
    assert.equal(valEl.textContent, '中等');
    assert.equal(effortSpan.textContent, ' 中等');
    assert.equal(neonRow.effortSpan.textContent, '中等');
    assert.equal(carbRow.effortSpan.textContent, '中思考');

    // allInsideSlider self-trigger guard: mutations strictly inside .ces-ag-section must skip scan()
    const mo = env.observers[env.observers.length - 1];
    let getSelectedReads = 0;
    const origSelDesc = Object.getOwnPropertyDescriptor(selectorCtx, 'selectedModel');
    Object.defineProperty(selectorCtx, 'selectedModel', {
      configurable: true,
      get() { getSelectedReads += 1; return origSelDesc.get(); },
    });
    const readsBeforeInsideMut = getSelectedReads;
    mo.trigger([{ type: 'characterData', target: valEl }]);
    assert.equal(getSelectedReads, readsBeforeInsideMut, 'allInsideSlider mutation must skip scan() completely');

    // Genuine tier switch Medium -> Extra (xhigh) must update all 3 sites cleanly
    selectedModel = neonXHigh;
    agObs.rescan();
    assert.equal(valEl.textContent, 'Extra');
    assert.equal(effortSpan.textContent, ' Extra');
    assert.equal(neonRow.effortSpan.textContent, 'Extra');

    // External i18n translates Extra -> 極高 (Traditional Chinese) -> again 0 ping-pong overwrites
    valEl.textContent = '極高';
    effortSpan.textContent = ' 極高';
    neonRow.effortSpan.textContent = '極高思考';
    const w1 = valWrites, w2 = trigWrites, w3 = sibWrites;
    agObs.rescan();
    agObs.rescan();
    assert.equal(valWrites, w1);
    assert.equal(trigWrites, w2);
    assert.equal(sibWrites, w3);

    // Empty DOM on sib must still be restored when logical label is non-empty
    neonRow.effortSpan.textContent = '';
    agObs.rescan();
    assert.equal(neonRow.effortSpan.textContent, 'Extra', 'Empty sib must be restored even if __cesLastText matched');

    // Stopping observer clears __cesLastText & __cesLastLabel so remount never sees stale cache
    agObs.stop();
    assert.equal(effortSpan.__cesLastText, undefined, '_clrAgDom must clear effortSpan.__cesLastText');
    assert.equal(neonRow.effortSpan.__cesLastText, undefined, '_clrAgDom/_unmntSec must clear sib.__cesLastText');
    assert.equal(valEl.__cesLastLabel, undefined, '_unmntSec must clear valEl.__cesLastLabel');
  });

  test('Scenario 11 (PR #35 / Issue #34 View Usage false-positive Orchestrator L2 regression): View Usage popup containing Gemini 4 Argon quota rows must never be bound as Orchestrator L2 submenu or switch model to Orchestrator on click', () => {
    const env = createSimEnv();
    const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
    const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
    const argonHigh = { label: 'Gemini 4 Argon (High)', modelId: 'gemini-4-argon-high', value: 1417 };
    const argonMed = { label: 'Gemini 4 Argon (Medium)', modelId: 'gemini-4-argon-medium', value: 1418 };
    const argonXHigh = { label: 'Gemini 4 Argon (Extra)', modelId: 'gemini-4-argon-xhigh', value: 1419 };
    const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

    const planners = [neonHigh, neonMed, argonHigh, argonMed, argonXHigh];
    const modelOptions = [...planners, orchNeon];
    let selectedModel = neonHigh;
    const commits = [];
    const orchPicks = [];

    const plannerIdx = new Map([
      ['gemini-4-neon', new Map([['medium', neonMed], ['high', neonHigh]])],
      ['gemini-4-argon', new Map([['medium', argonMed], ['high', argonHigh], ['xhigh', argonXHigh]])],
    ]);
    const selectorCtx = {
      effortIndex: plannerIdx,
      modelOptions,
      get selectedModel() { return selectedModel; },
      orchestratorPlanners: planners,
      orchestratorPlannerIndex: plannerIdx,
      orchestratorDefaultPlanner: neonHigh,
      orchestratorPick: {
        model: argonMed.value,
        select(v) { orchPicks.push(v); this.model = v; },
      },
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation(label, convId, keepOpen) {
        commits.push({ label, convId, keepOpen });
        selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
      },
    };

    const trigger = env.makeTrigger('Gemini 4 Neon', 'High');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    env.addGroupRow(listWrap, 'Gemini 4 Neon', 'High');
    env.addGroupRow(listWrap, 'Gemini 4 Argon', 'Medium');
    const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator Gemini 4 Argon Medium New' });
    listWrap.appendChild(orchRow);
    const viewUsageRow = env.makeEl('div', { attrs: { role: 'menuitem', 'aria-haspopup': 'menu' }, text: 'View Usage' });
    panel.appendChild(viewUsageRow);
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, convId: 'conv-usage-11', globalModelCtx });

    // Build exact Antigravity v2.34 View Usage nested popup:
    // outer <div data-side="right" role="presentation"> wrapping <div data-side="right" tabindex="-1" role="menu" class="agy-overlay">
    const usagePositioner = env.makeEl('div', {
      className: 'z-[6000]',
      attrs: { 'data-side': 'right', 'data-align': 'start', 'data-nested': '', role: 'presentation' },
    });
    const usageMenu = env.makeEl('div', {
      className: 'agy-overlay surface-glass bg-card',
      attrs: { 'data-side': 'right', 'data-align': 'start', 'data-nested': '', tabindex: '-1', role: 'menu' },
    });
    const usageBody = env.makeEl('div', {
      text: 'UsageRefreshing...Gemini ModelsWeekly limit57% leftResets in 5d 14h5h limit97% leftResets in 4h 28mClaude and GPT modelsWeekly limit61% leftResets in 3d 12h5h limit100% leftGemini 4 Argon57% leftWeekly limit, resets in 6d 22h',
    });
    const argonLabelSpan = env.makeEl('span', { text: 'Gemini 4 Argon' });
    usageBody.appendChild(argonLabelSpan);
    usageMenu.appendChild(usageBody);
    usagePositioner.appendChild(usageMenu);
    env.body.appendChild(usagePositioner);

    // Also test a short-text quota card carrying [data-testid="quota-progress-circle"]
    const quotaCard = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
    const quotaRing = env.makeEl('div', { attrs: { 'data-testid': 'quota-progress-circle' } });
    const quotaRow = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Gemini 4 Argon' });
    quotaCard.appendChild(quotaRing);
    quotaCard.appendChild(quotaRow);
    env.body.appendChild(quotaCard);

    // Also test non-prefix container text ("Usage for Gemini 4 Argon") -> must NOT match prefix-only _mPlan
    const nonPrefixBox = env.makeEl('div', { attrs: { role: 'menu', 'data-side': 'right' } });
    const nonPrefixRow = env.makeEl('div', { attrs: { role: 'menuitem' }, text: 'Usage for Gemini 4 Argon' });
    nonPrefixBox.appendChild(nonPrefixRow);
    env.body.appendChild(nonPrefixBox);

    const agObs = upstreamLib.installAntigravityObserver({
      document: env.doc,
      window: env.win,
      MutationObserver: env.win.MutationObserver,
    });
    agObs.rescan();

    // Neither the outer presentation wrapper nor the inner Usage menu / quota-progress-circle / non-prefix box may be bound as Orchestrator L2
    assert.equal(usagePositioner.hasAttribute('data-ag-cs-orch-l2'), false, 'Usage positioner must never be tagged data-ag-cs-orch-l2');
    assert.equal(usageMenu.hasAttribute('data-ag-cs-orch-l2'), false, 'Usage menu must never be tagged data-ag-cs-orch-l2');
    assert.equal(usageMenu.hasAttribute('data-ces-orch-row'), false, 'Usage menu container must never be tagged data-ces-orch-row');
    assert.equal(quotaCard.hasAttribute('data-ag-cs-orch-l2'), false, 'Quota card with quota-progress-circle must never be tagged data-ag-cs-orch-l2');
    assert.equal(nonPrefixBox.hasAttribute('data-ag-cs-orch-l2'), false, 'Non-prefix row "Usage for Gemini 4 Argon" must never match _mPlan');

    // Clicking inside the Usage panel (even without quota-progress-circle testids) must NEVER switch model to Orchestrator
    env.simulateNativeClick(argonLabelSpan, () => {});
    env.simulateNativeClick(usageMenu, () => {});
    env.simulateNativeClick(quotaRow, () => {});
    env.simulateNativeClick(nonPrefixRow, () => {});
    assert.equal(selectedModel, neonHigh, 'Active model must remain Gemini 4 Neon (High) after clicking Usage/quota panels');
    assert.equal(commits.length, 0, 'Clicking Usage panel must trigger 0 model commits');
    assert.equal(orchPicks.length, 0, 'Clicking Usage panel must trigger 0 orchestratorPick.select calls');

    // Genuine Orchestrator L2 submenu with multi-word tail effort ("Gemini 4 Argon Extra High") still works via linear tail stripping
    const realL2 = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
    const realArgon = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Argon Extra High' });
    const realNeon = env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: 'Gemini 4 Neon High' });
    realL2.appendChild(realArgon);
    realL2.appendChild(realNeon);
    env.body.appendChild(realL2);
    agObs.rescan();
    assert.equal(realL2.getAttribute('data-ag-cs-orch-l2'), '1', 'Real Orchestrator L2 with multi-word tail effort must still bind');
    assert.equal(realArgon.getAttribute('data-ces-orch-row'), '1', 'Linear tail stripper must recognize "Gemini 4 Argon Extra High"');
    // Clicking the outer container realL2 directly (it === m / _isBox) must NOT trigger commit
    env.simulateNativeClick(realL2, () => {});
    assert.equal(commits.length, 0, 'Clicking outer L2 box itself must not trigger commit');

    agObs.stop();
  });

  test('Scenario 12 (Issue #80 / v2.35.1 nested Orchestrator L3 inside L2): L2 never hides, unbinds, or gets tagged orch-l3 even with 5 nested effort rows', () => {
    const env = createSimEnv();
    const neonMin = { label: 'Gemini 4 Neon (Minimal)', modelId: 'gemini-4-neon-min', value: 1531 };
    const neonLow = { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1534 };
    const neonMed = { label: 'Gemini 4 Neon (Medium)', modelId: 'gemini-4-neon-medium', value: 1533 };
    const neonHigh = { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 };
    const neonXHigh = { label: 'Gemini 4 Neon (Extra)', modelId: 'gemini-4-neon-xhigh', value: 1535 };
    const carbMed = { label: 'Gemini 4 Carbon (Medium)', modelId: 'gemini-4-carbon-medium', value: 1521 };
    const carbHigh = { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522 };
    const orchNeon = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };

    const planners = [neonMin, neonLow, neonMed, neonHigh, neonXHigh, carbMed, carbHigh];
    const modelOptions = [...planners, orchNeon];
    let selectedModel = orchNeon;
    let isOpen = true;
    const orchPicks = [];

    const plannerIdx = new Map([
      ['gemini-4-neon', new Map([['minimal', neonMin], ['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])],
      ['gemini-4-carbon', new Map([['medium', carbMed], ['high', carbHigh]])],
    ]);
    const selectorCtx = {
      effortIndex: plannerIdx,
      modelOptions,
      get selectedModel() { return selectedModel; },
      orchestratorPlanners: planners,
      orchestratorPlannerIndex: plannerIdx,
      orchestratorDefaultPlanner: neonHigh,
      orchestratorPick: {
        model: neonMed.value,
        select(v) { orchPicks.push(v); this.model = v; },
      },
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation(label) {
        selectedModel = modelOptions.find((o) => o.label === label) || selectedModel;
      },
    };

    const trigger = env.makeTrigger('Orchestrator', 'Medium');
    env.body.appendChild(trigger);
    const { panel, listWrap } = env.makePanel();
    const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator Gemini 4 Neon Medium' });
    listWrap.appendChild(orchRow);
    env.body.appendChild(panel);
    env.attachFiberChain(panel, { selectorCtx, convId: 'conv-issue80-12', globalModelCtx });

    // Build exact v2.35.1 DOM: L2 positioner -> L2 menu (.agy-overlay[data-side]) -> 2 planner rows + nested L3 positioner -> L3 menu -> 5 effort rows
    // Cold-mount L2 + nested L3 simultaneously BEFORE installing observer so L2 is not yet in _boundSubs
    const l2Pos = env.makeEl('div', { attrs: { role: 'presentation', 'data-side': 'right', 'data-nested': '' } });
    const l2Menu = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
    const l2Neon = env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row', 'data-model-base': 'Gemini 4 Neon' }, text: 'Gemini 4 Neon Medium' });
    const l2Carb = env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row', 'data-model-base': 'Gemini 4 Carbon' }, text: 'Gemini 4 Carbon High' });
    l2Menu.appendChild(l2Neon);
    l2Menu.appendChild(l2Carb);

    const l3Pos = env.makeEl('div', { attrs: { role: 'presentation', 'data-side': 'right', 'data-nested': '' } });
    const l3Menu = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
    for (const tier of ['Minimal', 'Low', 'Medium', 'High', 'Extra']) {
      l3Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-effort' }, text: tier }));
    }
    l3Pos.appendChild(l3Menu);
    l2Menu.appendChild(l3Pos);
    l2Pos.appendChild(l2Menu);
    env.body.appendChild(l2Pos);

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });

    // 1) SLIDER_CSS has 0 :has() selectors and hides L3 via html[data-ces-slider-ready='1']-gated attribute hooks without touching L2
    const css = env.doc.getElementById('ag-codex-effort-slider-styles').textContent;
    assert.equal(/:has\(/.test(css), false, 'SLIDER_CSS must contain 0 :has() selectors');
    assert.ok(
      css.includes("html[data-ces-slider-ready='1'] [data-ces-hide-panel='1'],html[data-ces-slider-ready='1'] [data-ag-cs-orch-l3='1']{display:none!important"),
      'SLIDER_CSS must suppress effort/L3 submenus via data-ces-hide-panel and data-ag-cs-orch-l3'
    );
    assert.equal(l2Menu.hasAttribute('data-ces-hide-panel'), false, 'L2 menu must NEVER be tagged data-ces-hide-panel');
    assert.equal(l2Pos.hasAttribute('data-ces-hide-panel'), false, 'Outer L2 positioner must NEVER be tagged data-ces-hide-panel');
    assert.equal(l3Menu.getAttribute('data-ces-hide-panel'), '1', 'Nested L3 menu must be tagged data-ces-hide-panel=1');
    assert.equal(l3Pos.getAttribute('data-ces-hide-panel'), '1', 'Nested L3 positioner must be tagged data-ces-hide-panel=1');

    // 2) Cold-mounted L2 with 5 nested L3 effort items stays bound as L2 and NEVER gets tagged orch-l3
    assert.equal(l2Menu.getAttribute('data-ag-cs-orch-l2'), '1', 'L2 menu must stay bound despite 5 nested L3 effort items');
    assert.equal(l2Menu.getAttribute('data-ag-cs-model-submenu'), '1');
    assert.equal(l2Pos.getAttribute('data-ag-cs-model-submenu'), '1', 'Outer L2 presentation wrapper must receive data-ag-cs-model-submenu=1');
    assert.equal(l2Menu.hasAttribute('data-ag-cs-orch-l3'), false, 'L2 menu must NEVER be tagged data-ag-cs-orch-l3');
    assert.equal(l2Pos.hasAttribute('data-ag-cs-orch-l3'), false, 'Outer L2 positioner must NEVER be tagged data-ag-cs-orch-l3');
    assert.equal(l2Neon.getAttribute('data-ces-orch-row'), '1');
    assert.equal(l2Carb.getAttribute('data-ces-orch-row'), '1');

    // 3) Nested L3 menu & its own L3 wrapper are hidden cleanly
    assert.equal(l3Menu.getAttribute('data-ag-cs-orch-l3'), '1', 'Nested L3 menu must be tagged data-ag-cs-orch-l3');
    assert.equal(l3Pos.getAttribute('data-ag-cs-orch-l3'), '1', 'Nested L3 dedicated positioner must be tagged data-ag-cs-orch-l3');

    // 4) Direct flat nested [data-testid="orchestrator-picker-effort"] container without inner [role="menu"] also never unbinds L2
    l3Pos.remove();
    const flatEffWrap = env.makeEl('div', { attrs: { 'data-testid': 'orchestrator-picker-effort' } });
    for (const tier of ['Minimal', 'Low', 'Medium', 'High', 'Extra']) {
      flatEffWrap.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio' }, text: tier }));
    }
    l2Menu.appendChild(flatEffWrap);
    agObs.rescan();
    assert.equal(l2Menu.getAttribute('data-ag-cs-orch-l2'), '1', 'L2 must stay bound when flat orchestrator-picker-effort children are nested directly');
    assert.equal(l2Menu.hasAttribute('data-ag-cs-orch-l3'), false);
    assert.equal(l2Pos.hasAttribute('data-ag-cs-orch-l3'), false);
    assert.equal(flatEffWrap.getAttribute('data-ag-cs-orch-l3'), '1');

    // 5) Clicking Carbon in L2 still commits smoothly while keeping menu open
    const rCarb = env.simulateNativeClick(l2Carb, () => { isOpen = false; });
    assert.equal(rCarb.ck.defaultPrevented, true);
    assert.equal(rCarb.nativeCalled, false);
    assert.equal(isOpen, true);
    assert.equal(orchPicks[orchPicks.length - 1], carbMed.value);

    // 6) 3-layer Base-UI wrapper (#root > presentation[data-side][data-nested] > .agy-overlay[data-side] > [role=menu]): both outer layers get submenu attr, #root untouched, and cleanup is symmetric
    l2Pos.remove();
    l2Menu.isConnected = false;
    agObs.rescan();
    assert.equal(l2Pos.hasAttribute('data-ag-cs-model-submenu'), false, 'Detached outer L2 positioner must clean up data-ag-cs-model-submenu');
    const appRoot = env.makeEl('div', { attrs: { id: 'root' } });
    const l2Pos3 = env.makeEl('div', { attrs: { role: 'presentation', 'data-side': 'right', 'data-nested': '' } });
    const l2Pop3 = env.makeEl('div', { className: 'agy-overlay', attrs: { 'data-side': 'right' } });
    const l2Menu3 = env.makeEl('div', { attrs: { role: 'menu' } });
    l2Menu3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row' }, text: 'Gemini 4 Neon Medium' }));
    l2Menu3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row' }, text: 'Gemini 4 Carbon High' }));
    const sharedL3 = env.makeEl('div', { attrs: { role: 'menu' } });
    sharedL3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-effort' }, text: 'Low' }));
    sharedL3.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-effort' }, text: 'High' }));
    l2Pop3.appendChild(l2Menu3);
    l2Pop3.appendChild(sharedL3);
    l2Pos3.appendChild(l2Pop3);
    appRoot.appendChild(l2Pos3);
    env.body.appendChild(appRoot);
    agObs.rescan();
    assert.equal(l2Menu3.getAttribute('data-ag-cs-orch-l2'), '1');
    assert.equal(l2Pop3.getAttribute('data-ag-cs-model-submenu'), '1');
    assert.equal(l2Pos3.getAttribute('data-ag-cs-model-submenu'), '1', 'Outer Base-UI presentation wrapper must receive data-ag-cs-model-submenu=1');
    assert.equal(appRoot.hasAttribute('data-ag-cs-model-submenu'), false, '#root must never be tagged data-ag-cs-model-submenu');
    assert.equal(l2Pop3.hasAttribute('data-ag-cs-orch-l3'), false, 'Shared overlay containing orchestrator-picker-row must never be tagged orch-l3');
    assert.equal(l2Pos3.hasAttribute('data-ag-cs-orch-l3'), false, 'Outer L2 positioner must never be tagged orch-l3');
    assert.equal(sharedL3.getAttribute('data-ag-cs-orch-l3'), '1', 'Dedicated sibling L3 effort menu must be hidden');

    agObs.stop();
    assert.equal(l2Menu3.hasAttribute('data-ag-cs-orch-l2'), false);
    assert.equal(l2Pop3.hasAttribute('data-ag-cs-model-submenu'), false);
    assert.equal(l2Pos3.hasAttribute('data-ag-cs-model-submenu'), false);
    assert.equal(sharedL3.hasAttribute('data-ag-cs-orch-l3'), false);
  });

  test('Orchestrator effort slider stabilizes model-selector host overlay width (data-ces-panel-host) against !w-max jitter and cleans up symmetrically', () => {
    const env = createSimEnv();
    const orchOpt = { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537 };
    const neonLow = { label: 'Gemini Neon (Low)', modelId: 'gemini-neon-low', value: 1534 };
    const neonMed = { label: 'Gemini Neon (Medium)', modelId: 'gemini-neon-medium', value: 1533 };
    const neonHigh = { label: 'Gemini Neon (High)', modelId: 'gemini-neon-high', value: 1532 };
    const neonXHigh = { label: 'Gemini Neon (Extra)', modelId: 'gemini-neon-xhigh', value: 1535 };
    const planners = [neonLow, neonMed, neonHigh, neonXHigh];
    const plannerIdx = new Map([['gemini-neon', new Map([['low', neonLow], ['medium', neonMed], ['high', neonHigh], ['xhigh', neonXHigh]])]]);
    const selectorCtx = {
      effortIndex: plannerIdx,
      modelOptions: [...planners, orchOpt],
      selectedModel: orchOpt,
      orchestratorPlanners: planners,
      orchestratorPlannerIndex: plannerIdx,
      orchestratorDefaultPlanner: neonXHigh,
      orchestratorPick: { model: neonXHigh.value, select(v) { this.model = v; } },
      setSelectedModel: () => {},
      setIsOpen: () => {},
    };
    const globalModelCtx = {
      setModelConfigByLabelForConversation: () => {},
    };

    const trigger = env.makeTrigger('Orchestrator', 'Extra High');
    env.body.appendChild(trigger);
    const panelOverlay = env.makeEl('div', { className: 'agy-overlay min-w-64 max-w-80 !w-max', attrs: { role: 'menu' } });
    const { panel, listWrap } = env.makePanel();
    const orchRow = env.makeEl('div', { attrs: { role: 'menuitem', 'data-testid': 'model-selector-orchestrator' }, text: 'Orchestrator Gemini Neon Extra High' });
    listWrap.appendChild(orchRow);
    panelOverlay.appendChild(panel);
    env.body.appendChild(panelOverlay);
    env.attachFiberChain(panel, { selectorCtx, convId: 'conv-orch-width-lock', globalModelCtx });

    const l2Menu = env.makeEl('div', { className: 'agy-overlay', attrs: { role: 'menu', 'data-side': 'right' } });
    l2Menu.appendChild(env.makeEl('div', { attrs: { role: 'menuitemradio', 'data-testid': 'orchestrator-picker-row' }, text: 'Gemini Neon Extra High' }));
    env.body.appendChild(l2Menu);

    const agObs = upstreamLib.installAntigravityObserver({ document: env.doc, window: env.win, MutationObserver: env.win.MutationObserver });

    const css = env.doc.getElementById('ag-codex-effort-slider-styles').textContent;
    assert.equal(/:has\(/.test(css), false, 'SLIDER_CSS must remain free of :has()');
    assert.ok(
      css.includes("@layer utilities{html[data-ces-slider-ready='1'] [data-ces-panel-host='1']{width:min(348px,var(--available-width,calc(100vw - 16px)))!important}}"),
      'SLIDER_CSS must override Tailwind v4 @layer utilities !w-max on the model-selector host overlay while respecting host max-w-* and --available-width'
    );
    assert.equal(panelOverlay.getAttribute('data-ces-panel-host'), '1', 'Model-selector .agy-overlay must receive data-ces-panel-host=1');
    assert.equal(panel.hasAttribute('data-ces-panel-host'), false, 'Inner model-selector-panel must not be tagged data-ces-panel-host');
    assert.equal(env.body.hasAttribute('data-ces-panel-host'), false, 'document.body must never be tagged data-ces-panel-host');
    assert.equal(l2Menu.hasAttribute('data-ces-panel-host'), false, 'Orchestrator L2 submenu overlay must not be tagged data-ces-panel-host');

    // Removing the panel cleans up data-ces-panel-host symmetrically
    panelOverlay.removeChild(panel);
    agObs.rescan();
    assert.equal(panelOverlay.hasAttribute('data-ces-panel-host'), false, 'Closing model-selector-panel must clear data-ces-panel-host');

    // Re-mounting restores it, and stop() clears it cleanly
    panelOverlay.appendChild(panel);
    agObs.rescan();
    assert.equal(panelOverlay.getAttribute('data-ces-panel-host'), '1');
    agObs.stop();
    assert.equal(panelOverlay.hasAttribute('data-ces-panel-host'), false, 'stop() must clear data-ces-panel-host');
  });
});

test('Forked conversation scroll stage uses flex-column so .agy-scroll-bottom never overflows behind composer', () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'frontend', 'style.css'), 'utf8');
  const stageRule = css.split('\n').find((l) => l.includes('[data-testid="conversation-view"]{')) || '';
  assert.ok(stageRule.includes('&>div.self-stretch.min-h-0{'), 'style.css must target conversation scroll stage directly inside conversation-view');
  assert.ok(stageRule.includes('display:flex!important;flex-flow:column!important;'), 'Scroll stage must be a vertical flex column');
  assert.ok(stageRule.includes('&>div{flex-shrink:0!important}'), 'Forked banner / in-flow top siblings must not shrink');
  assert.ok(stageRule.includes('&>:is([data-autoscroll-overlay-host],[data-ag-cs-vp-wrap="1"]){height:auto!important;flex:1!important}'), 'Viewport overlay host must flex-fill remaining height instead of overflowing with h-full');
  assert.equal(stageRule.includes(':has('), false, 'Must not use :has()');
});

test('Maximized side-panel tabs stay clickable by clearing overlaid pane app-region drag and marking tab strip no-drag', () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'frontend', 'style.css'), 'utf8');
  const lines = css.split('\n');
  const overlaidRule = lines.find((l) => l.includes('[data-split-overlaid="true"] :is(')) || '';
  assert.ok(overlaidRule.includes('[data-main-content-header]'), 'Must reset overlaid main-content-header app-region');
  assert.ok(overlaidRule.includes('[data-main-content-header]>div'), 'Must reset overlaid header child container app-region');
  assert.ok(overlaidRule.includes('[data-main-content-header] [style*="app-region: drag" i]'), 'Must scope inline drag reset to overlaid main-content-header drag regions');
  assert.equal(overlaidRule.includes('[style*="app-region"]'), false, 'Must not strip unrelated drag/no-drag regions across the overlaid pane');
  assert.ok(overlaidRule.includes('-webkit-app-region:none!important;app-region:none!important'), 'Must clear overlaid pane drag region to none');
  assert.equal(overlaidRule.includes(':has('), false, 'Must not use :has()');
  assert.equal(/(?:^|[\s,>:(])\*(?:$|[\s,):{])/.test(overlaidRule), false, 'Must not use a bare universal * selector');

  const noDragRule = lines.find((l) => l.includes('-webkit-app-region:no-drag!important;app-region:no-drag!important')) || '';
  assert.ok(noDragRule.includes('.agy-aux-tab'), 'Must mark .agy-aux-tab as no-drag');
  assert.ok(noDragRule.includes('[data-side-panel-strip] [data-testid="side-panel-tab-strip-scroller"]'), 'Must mark tab strip scroller as no-drag');
  assert.ok(noDragRule.includes('[data-side-panel-strip] [data-testid="side-panel-custom-extra-header"]'), 'Must mark custom extra header as no-drag');
  assert.ok(noDragRule.includes('[data-side-panel-strip] [data-testid="side-panel-custom-trailing-tabs"]'), 'Must mark custom trailing tabs as no-drag');
  assert.equal(noDragRule.includes('side-panel-drag-spacer'), false, 'Must preserve side-panel-drag-spacer as draggable');
  assert.equal(noDragRule.includes('[data-side-panel-strip]{'), false, 'Must not mark the entire side-panel strip as no-drag');
});


