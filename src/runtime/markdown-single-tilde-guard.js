// Antigravity Markdown single-tilde strikethrough guard (live HAST fallback for already-loaded pages)
(function (root, factory) {
  const api = factory(root);
  if (root) root.__agPrismStGuard = api;
  if (typeof window !== 'undefined' && window && window !== root) {
    window.__agPrismStGuard = api;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function (G) {
  'use strict';

  const STYLE_ID = 'ag-prism-st-css';
  const ATTR = 'data-ag-st';
  const STYLE_CSS =
    'del[data-ag-st]{text-decoration:none!important}del[data-ag-st]::before,del[data-ag-st]::after{content:"~"}';

  let unsubscribe = null;
  let activeDoc = null;

  function isSingleTildeSlice(rawMarkdown, position) {
    const start = position?.start?.offset;
    const end = position?.end?.offset;
    return (
      typeof rawMarkdown === 'string' &&
      typeof start === 'number' &&
      typeof end === 'number' &&
      end > start + 1 &&
      rawMarkdown[start] === '~' &&
      rawMarkdown[start + 1] !== '~' &&
      rawMarkdown[end - 1] === '~' &&
      rawMarkdown[end - 2] !== '~'
    );
  }

  function findReactFiber(el) {
    if (!el || typeof el !== 'object') return null;
    const fiberKey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    return fiberKey ? el[fiberKey] : null;
  }

  function collectHastDels(node, out) {
    if (!node || typeof node !== 'object') return;
    if (node.tagName === 'del') out.push(node);
    const children = node.children;
    if (Array.isArray(children)) {
      for (let i = 0; i < children.length; i++) {
        collectHastDels(children[i], out);
      }
    }
  }

  function isSingleTildeDel(el) {
    let fiber = findReactFiber(el);
    let lastHost = el;
    let hastNode = null;
    let blockEl = null;
    let rawMarkdown = null;

    for (let depth = 28; fiber && depth > 0; depth--, fiber = fiber.return) {
      if (fiber.stateNode?.nodeType === 1) {
        lastHost = fiber.stateNode;
      }
      const props = fiber.memoizedProps;
      if (props) {
        if (!hastNode && props.node?.type === 'element') {
          hastNode = props.node;
          blockEl = lastHost;
        }
        if (typeof props.children === 'string' && props.remarkPlugins) {
          rawMarkdown = props.children;
          break;
        }
      }
    }

    if (rawMarkdown === null || !hastNode) return false;
    if (hastNode.tagName === 'del') {
      return isSingleTildeSlice(rawMarkdown, hastNode.position);
    }

    const hastDels = [];
    collectHastDels(hastNode, hastDels);
    if (!hastDels.length || typeof blockEl?.querySelectorAll !== 'function') return false;
    const idx = Array.from(blockEl.querySelectorAll('del')).indexOf(el);
    return idx >= 0 && isSingleTildeSlice(rawMarkdown, hastDels[idx]?.position);
  }

  function scanRoot(root) {
    if (!root) return 0;
    const targets =
      root.tagName === 'DEL'
        ? [root]
        : typeof root.querySelectorAll === 'function'
          ? root.querySelectorAll('del')
          : [];
    let fixed = 0;
    for (const el of targets) {
      try {
        const hit = isSingleTildeDel(el);
        const marked = typeof el.hasAttribute === 'function' ? el.hasAttribute(ATTR) : false;
        if (hit !== marked) {
          if (hit) el.setAttribute(ATTR, '1');
          else el.removeAttribute(ATTR);
        }
        if (hit) fixed++;
      } catch {}
    }
    return fixed;
  }

  function start(docOverride, opts) {
    const doc = docOverride || (typeof document !== 'undefined' ? document : null);
    const pre = G.__agStGfm === 2;
    if (!doc || (pre && !opts?.force)) return { active: false, pre };

    if (!doc.getElementById?.(STYLE_ID)) {
      const host = doc.head || doc.documentElement;
      if (host) {
        const styleEl = doc.createElement('style');
        styleEl.id = STYLE_ID;
        styleEl.textContent = STYLE_CSS;
        host.appendChild(styleEl);
      }
    }

    const fixed = scanRoot(doc);
    if (unsubscribe && activeDoc && activeDoc !== doc) {
      try { unsubscribe(); } catch {}
      unsubscribe = null;
    }
    activeDoc = doc;
    if (!unsubscribe) {
      unsubscribe =
        G.__agDomBus?.subscribe?.(
          'ag-st',
          (mutations) => {
            for (const rec of mutations || []) {
              if (rec?.type !== 'childList') continue;
              if (rec.target?.tagName === 'DEL') scanRoot(rec.target);
              for (const node of rec.addedNodes || []) {
                if (node?.nodeType === 1) scanRoot(node);
              }
            }
          },
          { childList: true, subtree: true, priority: 'high', ignoreEditor: true, doc }
        ) || null;
    }
    return { active: true, fixed };
  }

  function destroy(docOverride) {
    try {
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      const doc = docOverride || activeDoc || (typeof document !== 'undefined' ? document : null);
      activeDoc = null;
      doc?.getElementById?.(STYLE_ID)?.remove?.();
      for (const el of doc?.querySelectorAll?.('del[' + ATTR + ']') || []) {
        el.removeAttribute(ATTR);
      }
    } catch {}
  }

  return {
    STYLE_ID,
    ATTR,
    isSingleTildeSlice,
    isSingleTildeDel,
    scanRoot,
    start,
    destroy,
    dispose: destroy,
  };
});
