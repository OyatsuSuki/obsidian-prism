/**
 * Obsidian Prism — Channel 4 Conservative Static-Shell Host Localization Runtime (zh-CN)
 *
 * Design (v2.38+ / ADR-007):
 *   - Translates ONLY whitelisted static shell regions (sidebar nav/section headers,
 *     title menu bar, settings dialog body, static home shell).
 *   - NEVER attaches pointerenter / click / contextmenu listeners.
 *   - NEVER mutates aria-label / title / data-tooltip attributes.
 *   - NEVER touches floating overlays, popovers, hover cards, menus, tooltips,
 *     dropdowns, chat streams, agent steps, composers, or user project/conversation names.
 *   - Preserves WeakMap reversible text restoration, `off`-mode reverse English restore
 *     (via reverse-patterns.js), external-plugin yield (`auto`), and blur hibernation.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    const api = factory(root);
    if (root) root.__agPrismHostI18nFactory = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function (root) {
  'use strict';

  const hasOwn = Object.prototype.hasOwnProperty;
  const ZH_CHAR_RE = /[\u4e00-\u9fa5]/;
  const EN_ALPHA_RE = /[a-zA-Z]/;

  const IGNORED_TAGS = Object.assign(Object.create(null), {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, CODE: 1, PRE: 1, SVG: 1, PATH: 1, CANVAS: 1,
    INPUT: 1, TEXTAREA: 1, SELECT: 1, OPTION: 1, KBD: 1, IFRAME: 1, VIDEO: 1, AUDIO: 1, TITLE: 1,
  });

  const PRISM_OWNED_IDS = Object.assign(Object.create(null), {
    'ag-cs-settings-sec': 1, 'ag-prism-settings-sec': 1, 'ag-prism-pulse-bar': 1,
    'ag-pulse-status-bar': 1, 'ag-prism-overlay-portal': 1, 'ag-prism-storage-guard': 1,
  });
  const PRISM_OWNED_ATTRS = [
    'data-ag-prism-pulse-bar', 'data-ag-prism-ui', 'data-ag-cs-ui', 'data-ag-no-i18n',
    'data-ag-owned', 'data-ces-part', 'data-ag-prism-omni-owned', 'data-ag-prism-native-telemetry',
    'data-ag-localization-skip',
  ];
  const PRISM_CLASS_PREFIXES = ['ag-cs-', 'ag-prism-', 'ag-v2-', 'ag-omni-', 'ces-', 'ag-anim-'];
  const EXTERNAL_OWNED_IDS = Object.assign(Object.create(null), {
    'agy-theme-switcher': 1, 'agy-theme-menu': 1, 'antigravity-quota-widget': 1,
    'antigravity-translation-audit': 1, 'ag-usage-monitor-capsule': 1, 'ag-usage-monitor-portal': 1,
  });

  const BLOCKED_SELECTORS = [
    '.agy-overlay', '[role="menu"]', '[role="listbox"]', '[role="tooltip"]',
    '[data-hover-card-popup]', '[data-base-ui-portal]', '[data-side]',
    '[data-testid="model-selector-panel"]', '[data-testid="context-menu-popup"]',
    '[data-testid="context-menu-submenu-popup"]', '[data-testid="permissions-menu"]',
    '[data-testid="slash-command-menu"]', '.agy-fastpick',
    '[data-testid="conversation-view"]', '[data-testid="agent-input-box"]',
    '[data-testid="subagent-tab-conversation"]', '[data-testid="side-question-panel"]',
    '[data-testid="conversation-row-sidebar"]', '[contenteditable="true"]',
    '[data-testid="project-header"]', '[data-testid="workspace-switcher"]',
    '[data-testid="home-greeting"]', '[data-testid="editor-tabs"]', '[data-testid="file-tabs"]',
    '[data-resource-name]', '[data-uri]', '[data-file-path]',
    '.monaco-editor', '.monaco-diff-editor', '.xterm', '.code-block', '.prose', '.markdown-body',
  ].join(',');

  const STATIC_SHELL_SELECTORS = [
    '[data-testid="sidebar-navigation-items"]',
    '[data-testid="new-conversation-button"]',
    '[data-testid="automations-button"]',
    '[data-testid="settings-button"]',
    '[data-testid="section-header"]',
    '[data-testid="pinned-section-header"]',
    '[data-testid="coordinator-section-header"]',
    '[data-testid="title-menu-bar-item"]',
    '[role="dialog"]:not(.agy-overlay):not([data-hover-card-popup])',
    '.agy-home',
  ].join(',');

  const EXTERNAL_GLOBAL_GROUPS = [
    { provider: 'antigravity-cn-community', keys: ['__agySidebarDragFixInstalled'] },
    { provider: 'yuexps/Antigravity-Hans', keys: ['__antigravityZhPatchInstalled', '__antigravityZhSetLang', '__antigravityZhPatchObserver'] },
    { provider: 'yiheng8023', keys: ['__AGY_I18N_INITIALIZED__', '__AGY_I18N_DATA__', '__AGY_CREATE_ENGINE__', '__AGY_I18N__'] },
    { provider: '3169657175', keys: ['__agyI18n', '__agyTranslateEnhancementText'] },
    { provider: 'renkeshui', keys: ['__antigravity_i18n_runner_active', '__ANTIGRAVITY_I18N_DATA__'] },
    { provider: 'nianshou555qiansui', keys: ['__ag_hanhua_engine__'] },
    { provider: 'Ace2025001', keys: ['__AGY_ZHCN__', '__AGY_ZHCN_LOOKUP__'] },
    { provider: 'Zero-Touch', keys: ['__antigravityZh', '__antigravityZhDict'] },
    { provider: 'yunjuanyunshu', keys: ['__AG_ZH__'] },
    { provider: 'agy-powertools', keys: ['__agyLocalization'] },
    { provider: 'generic-external', keys: ['__ANTIGRAVITY_CN__', '__ANTIGRAVITY_I18N__', '__AG_I18N__', '__AG_CN_PATCH__', '__AGY_CN__', '__I18N_PATCHED__'] },
  ];
  const KNOWN_EXTERNAL_ATTRS = ['data-agy-i18n', 'data-ag-cn', 'data-i18n-patched', 'data-translated'];
  const CHROME_ZH_ANCHORS = Object.assign(Object.create(null), {
    设置: 1, 偏好设置: 1, 新建对话: 1, 扩展: 1, 终端: 1, 源代码管理: 1, 工作区: 1, 视图: 1, 窗口: 1, 自动化: 1, 项目列表: 1,
  });

  function isFn(v) { return typeof v === 'function'; }
  function getAttr(el, name) { return el && isFn(el.getAttribute) ? el.getAttribute(name) : null; }
  function hasAttr(el, name) { return Boolean(el && (isFn(el.hasAttribute) ? el.hasAttribute(name) : getAttr(el, name) !== null)); }

  function isPrismOwnedElement(el) {
    for (let cur = el, depth = 0; cur && depth < 64; cur = cur.parentElement, depth++) {
      if (cur.id && PRISM_OWNED_IDS[cur.id]) return true;
      if (getAttr(cur, 'translate') === 'no') return true;
      for (let i = 0; i < PRISM_OWNED_ATTRS.length; i++) {
        if (hasAttr(cur, PRISM_OWNED_ATTRS[i])) return true;
      }
      const cls = typeof cur.className === 'string' ? cur.className : '';
      if (cls) {
        const parts = cls.split(/\s+/);
        for (let j = 0; j < parts.length; j++) {
          for (let p = 0; p < PRISM_CLASS_PREFIXES.length; p++) {
            if (parts[j].indexOf(PRISM_CLASS_PREFIXES[p]) === 0) return true;
          }
        }
      }
    }
    return false;
  }

  function isExternalOwnedElement(el) {
    for (let cur = el, depth = 0; cur && depth < 32; cur = cur.parentElement, depth++) {
      if (cur.id && EXTERNAL_OWNED_IDS[cur.id]) return true;
      if (hasAttr(cur, 'data-agy-hans-ui')) return true;
    }
    return false;
  }

  function isBlockedContainer(el) {
    if (!el || el.nodeType !== 1) return true;
    if (IGNORED_TAGS[String(el.tagName || '').toUpperCase()]) return true;
    if (el.isContentEditable === true || getAttr(el, 'contenteditable') === 'true') return true;
    if (isPrismOwnedElement(el) || isExternalOwnedElement(el)) return true;
    if (isFn(el.closest)) {
      try {
        if (el.closest(BLOCKED_SELECTORS)) return true;
        if (el.closest('[data-testid="conversation-list-sidebar"]') &&
            !el.closest('[data-testid="conversation-list-sidebar"] [data-testid="section-header"]')) return true;
      } catch {}
    }
    return false;
  }

  function isStaticShellAllowed(el) {
    if (!el || el.nodeType !== 1) return false;
    if (isBlockedContainer(el)) return false;
    if (isFn(el.closest)) {
      try { return Boolean(el.closest(STATIC_SHELL_SELECTORS)); } catch {}
    }
    return false;
  }

  function hasNativeLocale(doc) {
    const html = doc?.documentElement;
    const lang = String(html?.lang || getAttr(html, 'lang') || '').trim();
    return (lang && !/^en(?:$|[-_])/i.test(lang) && !hasAttr(html, 'data-ag-prism-lang-owned')) ||
      doc?.querySelector?.('[data-testid="auto-locale-butter-bar"]');
  }

  const nativeLocale = { detected: true, provider: 'native-host-i18n', reason: 'native-host-i18n' };

  function detectExternalLocalization(win, doc) {
    if (hasNativeLocale(doc)) return { ...nativeLocale };
    if (win) {
      for (let i = 0; i < EXTERNAL_GLOBAL_GROUPS.length; i++) {
        const g = EXTERNAL_GLOBAL_GROUPS[i];
        for (let j = 0; j < g.keys.length; j++) {
          try {
            if (win[g.keys[j]]) return { detected: true, provider: g.provider, reason: 'external-global:' + g.keys[j] };
          } catch {}
        }
      }
    }
    if (doc && isFn(doc.querySelector)) {
      for (let a = 0; a < KNOWN_EXTERNAL_ATTRS.length; a++) {
        try {
          if (doc.querySelector('[' + KNOWN_EXTERNAL_ATTRS[a] + ']')) {
            return { detected: true, provider: 'generic-external', reason: 'external-attr:' + KNOWN_EXTERNAL_ATTRS[a] };
          }
        } catch {}
      }
      let hits = 0;
      try {
        const chrome = doc.querySelectorAll('[data-testid="sidebar-navigation-items"] *, [data-testid="title-menu-bar-item"]');
        for (let k = 0; k < chrome.length && hits < 3; k++) {
          const el = chrome[k];
          if (isPrismOwnedElement(el)) continue;
          const txt = String(el.textContent || '').trim();
          if (txt && CHROME_ZH_ANCHORS[txt]) hits++;
        }
      } catch {}
      if (hits >= 3) return { detected: true, provider: 'native-or-external-zh', reason: 'external-ui-zh' };
    }
    return { detected: false, provider: null, reason: null };
  }

  function resolveReverseModule(g) {
    if (g && g.__agPrismHostI18nReversePatterns) return g.__agPrismHostI18nReversePatterns;
    if (typeof module === 'object' && typeof require === 'function') {
      try { return require('./reverse-patterns.js'); } catch {}
    }
    return null;
  }

  function createHostI18nEngine(options) {
    const opts = options || {};
    const rawDict = opts.dict && typeof opts.dict === 'object' ? opts.dict : Object.create(null);
    const dict = rawDict.exact && typeof rawDict.exact === 'object' ? rawDict.exact : rawDict;
    const exact = Object.create(null);
    const exactLower = Object.create(null);
    const reverseExact = Object.create(null);
    const revMod = opts.reverseModule || resolveReverseModule(opts.root || root);
    const reverseRegexes = [];

    const keys = Object.keys(dict);
    for (let i = 0; i < keys.length; i++) {
      const en = keys[i];
      const zh = dict[en];
      if (typeof zh !== 'string' || !zh) continue;
      exact[en] = zh;
      const lo = en.toLowerCase();
      if (!hasOwn.call(exactLower, lo)) exactLower[lo] = zh;
      if (!hasOwn.call(reverseExact, zh)) reverseExact[zh] = en;
    }

    if (revMod && revMod.REVERSE_EXACT_OVERRIDES) {
      const oKeys = Object.keys(revMod.REVERSE_EXACT_OVERRIDES);
      for (let oi = 0; oi < oKeys.length; oi++) {
        reverseExact[oKeys[oi]] = revMod.REVERSE_EXACT_OVERRIDES[oKeys[oi]];
      }
    }
    if (revMod && Array.isArray(revMod.REVERSE_PATTERNS)) {
      for (let pi = 0; pi < revMod.REVERSE_PATTERNS.length; pi++) {
        const pat = revMod.REVERSE_PATTERNS[pi];
        if (!pat || !pat.regex) continue;
        try {
          reverseRegexes.push({ re: new RegExp(pat.regex), rep: pat.replacement });
        } catch {}
      }
    }

    function translateText(raw) {
      if (typeof raw !== 'string') return null;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 180 || !EN_ALPHA_RE.test(trimmed)) return null;
      const hit = hasOwn.call(exact, trimmed) ? exact[trimmed] : exactLower[trimmed.toLowerCase()];
      if (!hit || hit === trimmed) return null;
      const lead = raw.slice(0, raw.indexOf(trimmed));
      const trail = raw.slice(raw.indexOf(trimmed) + trimmed.length);
      return lead + hit + trail;
    }

    function reverseText(raw) {
      if (typeof raw !== 'string') return null;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 220 || !ZH_CHAR_RE.test(trimmed)) return null;
      let hit = hasOwn.call(reverseExact, trimmed) ? reverseExact[trimmed] : null;
      if (!hit) {
        for (let i = 0; i < reverseRegexes.length; i++) {
          const r = reverseRegexes[i];
          if (r.re.test(trimmed)) {
            hit = trimmed.replace(r.re, r.rep);
            break;
          }
        }
      }
      if (!hit || hit === trimmed) return null;
      const lead = raw.slice(0, raw.indexOf(trimmed));
      const trail = raw.slice(raw.indexOf(trimmed) + trimmed.length);
      return lead + hit + trail;
    }

    return {
      translateText: translateText,
      reverseText: reverseText,
    };
  }

  function mountHostI18n(options) {
    const opts = options || {};
    const win = opts.root || (typeof window !== 'undefined' ? window : root);
    const doc = opts.doc || (win && win.document) || (typeof document !== 'undefined' ? document : null);
    const mode = opts.mode === 'on' || opts.mode === 'off' ? opts.mode : 'auto';
    const engine = createHostI18nEngine({ dict: opts.dict, root: win, reverseModule: opts.reverseModule });

    const translations = new WeakMap();
    let pruneCursor;
    const trackedNodes = new Set();
    const state = {
      active: false,
      mode: mode,
      status: 'off',
      reason: null,
      detectedProvider: null,
      yielded: false,
      destroyed: false,
    };
    let unsubBus = null;
    let unsubLocale = null;
    let mutObs = null;
    let hibernating = false;
    let scanScheduled = false;
    let domReadyHandler = null;

    function setRootAttr(val) {
      try {
        if (!doc || !doc.documentElement) return;
        if (val) doc.documentElement.setAttribute('data-ag-prism-host-i18n', val);
        else doc.documentElement.removeAttribute('data-ag-prism-host-i18n');
      } catch {}
    }

    function countTracked() {
      let count = 0;
      trackedNodes.forEach(function (node) {
        if (node && node.isConnected !== false) count++;
        else trackedNodes.delete(node);
      });
      return count;
    }

    function reconcileTracked() {
      pruneCursor ||= trackedNodes.values();
      for (let i = 0; i < 64; i++) {
        const { value: node, done } = pruneCursor.next();
        if (done) { pruneCursor = null; break; }
        if (node.isConnected === false) trackedNodes.delete(node);
      }
    }

    function restoreAll() {
      trackedNodes.forEach(function (node) {
        const record = translations.get(node);
        if (record && node.nodeValue === record.translated) node.nodeValue = record.host;
        translations.delete(node);
      });
      pruneCursor = null;
      trackedNodes.clear();
      try {
        if (doc && isFn(doc.querySelectorAll)) {
          doc.querySelectorAll('[data-prism-anchor="appearance"]').forEach(function (el) {
            el.removeAttribute('data-prism-anchor');
          });
        }
      } catch {}
    }

    function processTextNode(node, isOffReverse) {
      if (!node || node.nodeType !== 3 || node.isConnected === false) return;
      const parent = node.parentElement;
      if (!parent || isBlockedContainer(parent)) return;
      const cur = node.nodeValue;
      const record = translations.get(node);
      if (record) {
        if (cur === record.translated) { trackedNodes.add(node); return; }
        // React retained the text node but supplied new host text.
        translations.delete(node);
        trackedNodes.delete(node);
      }
      if (!cur || !cur.trim()) return;
      const next = isOffReverse ? engine.reverseText(cur) : engine.translateText(cur);
      if (!next || next === cur) return;
      translations.set(node, { host: cur, translated: next });
      trackedNodes.add(node);
      node.nodeValue = next;
      if (!isOffReverse && cur.trim() === 'Appearance' && /^H[1-6]$/.test(String(parent.tagName || '').toUpperCase()) && isFn(parent.closest) && parent.closest('[role="dialog"]')) {
        if (getAttr(parent, 'data-prism-anchor') !== 'appearance') {
          try { parent.setAttribute('data-prism-anchor', 'appearance'); } catch {}
        }
      }
    }

    function scanContainer(container, isOffReverse) {
      if (!container || isBlockedContainer(container)) return;
      if (doc && isFn(doc.createTreeWalker)) {
        const walker = doc.createTreeWalker(container, 4 /* NodeFilter.SHOW_TEXT */);
        let cur = walker.nextNode();
        while (cur) {
          processTextNode(cur, isOffReverse);
          cur = walker.nextNode();
        }
        return;
      }
      const stack = [container];
      while (stack.length) {
        const n = stack.pop();
        if (!n) continue;
        if (n.nodeType === 3) { processTextNode(n, isOffReverse); continue; }
        if (n.nodeType === 1 && isBlockedContainer(n)) continue;
        const ch = n.childNodes || [];
        for (let i = ch.length - 1; i >= 0; i--) stack.push(ch[i]);
      }
    }

    function yieldTo(ext) {
      state.active = false;
      state.status = 'yielded';
      state.reason = ext.reason;
      state.detectedProvider = ext.provider;
      state.yielded = true;
      setRootAttr('yielded');
    }

    function runScan() {
      scanScheduled = false;
      if (state.destroyed || !state.active || !doc) return;
      // The locale bar may mount after early injection, once React renders the shell.
      if (state.mode === 'auto' && hasNativeLocale(doc)) {
        disconnectObservers();
        restoreAll();
        return yieldTo(nativeLocale);
      }
      reconcileTracked();
      const isOffReverse = state.mode === 'off';
      if (isOffReverse) {
        if (doc.body) scanContainer(doc.body, true);
        return;
      }
      if (!isFn(doc.querySelectorAll)) return;
      const roots = doc.querySelectorAll(STATIC_SHELL_SELECTORS);
      for (let i = 0; i < roots.length; i++) {
        scanContainer(roots[i], false);
      }
    }

    function scheduleScan() {
      if (state.destroyed || !state.active || hibernating || scanScheduled) return;
      scanScheduled = true;
      if (win && isFn(win.requestAnimationFrame)) win.requestAnimationFrame(runScan);
      else setTimeout(runScan, 32);
    }

    function onBlur() { hibernating = true; }
    function onFocus() {
      if (!hibernating) return;
      hibernating = false;
      scheduleScan();
    }
    function onVisibility() {
      if (doc && doc.hidden) hibernating = true;
      else onFocus();
    }

    function disconnectObservers() {
      if (isFn(unsubBus)) { try { unsubBus(); } catch {} unsubBus = null; }
      if (isFn(unsubLocale)) { try { unsubLocale(); } catch {} unsubLocale = null; }
      if (mutObs) { try { mutObs.disconnect(); } catch {} mutObs = null; }
      if (win && isFn(win.removeEventListener)) {
        try { win.removeEventListener('blur', onBlur); } catch {}
        try { win.removeEventListener('focus', onFocus); } catch {}
      }
      if (doc && isFn(doc.removeEventListener)) {
        try { doc.removeEventListener('visibilitychange', onVisibility); } catch {}
        if (domReadyHandler) {
          try { doc.removeEventListener('DOMContentLoaded', domReadyHandler); } catch {}
          domReadyHandler = null;
        }
      }
    }

    function attachObservers() {
      if (!doc || unsubBus || unsubLocale || mutObs) return;
      runScan();
      if (!state.active) return;
      const bus = (win && win.__agPrismDomBus) || (root && root.__agPrismDomBus);
      const MO = opts.MutationObserver || (win && win.MutationObserver) || (typeof MutationObserver === 'function' ? MutationObserver : null);
      if (bus && isFn(bus.subscribe)) {
        unsubBus = bus.subscribe('host-i18n', function () { scheduleScan(); }, { priority: 'low', throttleMs: 350 });
      } else if (MO && doc.body) {
        mutObs = new MO(function () { scheduleScan(); });
        mutObs.observe(doc.body, { childList: true, subtree: true });
      }
      if (state.mode === 'auto' && doc.documentElement) {
        const attributeFilter = ['lang', 'data-ag-prism-lang-owned'];
        if (isFn(bus?.subscribe)) {
          try {
            unsubLocale = bus.subscribe('host-i18n-locale', scheduleScan, {
              observeOptions: { childList: false, subtree: false, attributes: true, attributeFilter },
            });
          } catch {}
        }
        if (!isFn(unsubLocale) && MO) {
          const observer = new MO(scheduleScan);
          observer.observe(doc.documentElement, { attributes: true, attributeFilter });
          unsubLocale = () => observer.disconnect();
        }
      }
      if (win && isFn(win.addEventListener)) {
        win.addEventListener('blur', onBlur);
        win.addEventListener('focus', onFocus);
      }
      if (doc && isFn(doc.addEventListener)) {
        doc.addEventListener('visibilitychange', onVisibility);
      }
    }

    function boot(nextMode) {
      state.mode = nextMode;
      state.yielded = false;
      state.reason = null;
      state.detectedProvider = null;
      hibernating = false;
      if (nextMode === 'off') {
        state.active = true;
        state.status = 'off-enforced';
        setRootAttr('off-enforced');
      } else {
        if (nextMode === 'auto') {
          const ext = detectExternalLocalization(win, doc);
          if (ext.detected) return yieldTo(ext);
        }
        state.active = true;
        state.status = 'active';
        setRootAttr('active');
      }
      if (!doc) return;
      if (doc.readyState === 'loading' && isFn(doc.addEventListener)) {
        domReadyHandler = function () {
          domReadyHandler = null;
          if (!state.destroyed && state.active) attachObservers();
        };
        doc.addEventListener('DOMContentLoaded', domReadyHandler, { once: true });
      } else {
        attachObservers();
      }
    }

    function teardown(finalDestroy) {
      disconnectObservers();
      restoreAll();
      state.active = false;
      state.status = 'off';
      state.yielded = false;
      if (finalDestroy) {
        state.destroyed = true;
        setRootAttr(null);
        if (win && win.__agPrismHostI18n === instance) {
          try { delete win.__agPrismHostI18n; } catch {}
        }
      }
    }

    const instance = {
      getStatus: function () {
        const modUnits = countTracked();
        const isOffMode = state.mode === 'off';
        return {
          active: state.active,
          mode: state.mode,
          status: state.status,
          reason: state.reason,
          detectedProvider: state.detectedProvider,
          translatedCount: isOffMode ? 0 : modUnits,
          restoredCount: isOffMode ? modUnits : 0,
          blockedCount: 0,
          yielded: state.yielded,
        };
      },
      setMode: function (nextMode, forceReboot) {
        const norm = nextMode === 'on' || nextMode === 'off' ? nextMode : 'auto';
        if (!forceReboot && !state.destroyed && norm === state.mode && state.active) {
          return instance.getStatus();
        }
        teardown(false);
        boot(norm);
        return instance.getStatus();
      },
      scan: function () {
        if (!state.destroyed && state.active) {
          hibernating = false;
          runScan();
        }
        return instance.getStatus();
      },
      destroy: function () {
        teardown(true);
      },
    };

    boot(mode);
    if (win) win.__agPrismHostI18n = instance;
    return instance;
  }

  return {
    createHostI18nEngine: createHostI18nEngine,
    mountHostI18n: mountHostI18n,
    detectExternalLocalization: detectExternalLocalization,
    isPrismOwnedElement: isPrismOwnedElement,
    isExternalOwnedElement: isExternalOwnedElement,
    isBlockedContainer: isBlockedContainer,
    isStaticShellAllowed: isStaticShellAllowed,
  };
});
