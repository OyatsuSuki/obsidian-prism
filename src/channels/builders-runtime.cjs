// 下沉运行期独立通道构建器：通道 13（Telemetry 遥测栏与原生弹窗融合）、通道 14（Effort Slider 推理档位滑条）、
// 通道 15（Workbench Enhancer 工作台深度增强）
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  getFileSig,
  sha256Text,
  computeHash,
  serializeJsonForEval,
} = require('../utils/fs-safe.cjs');
const { reconcileConfigAliases } = require('../config/schema.cjs');
const { resolveBundleCachePathOption } = require('../compiler/cache-validate.cjs');
const { tokenizeJs } = require('../compiler/js-tokenizer.cjs');
const { mangleSafeLocals } = require('../compiler/js-mangler.cjs');
const { minifyEmbeddedCssTemplate } = require('../compiler/js-serializer.cjs');
const {
  minifyJs,
  minifySingleSource,
  scanModulePoolCandidates,
  applyModulePoolReplacements,
} = require('../compiler/js-string-pool.cjs');
const { packDeflateBase91Expr } = require('../compiler/pack-deflate-b91.cjs');
const { minifyEmbeddedGlslTemplates, stripUnusedUpstreamMenuObserver } = require('../compiler/part-preprocess.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

function unwrapConfigAndOpts(config, opts, cfgKeys) {
  let resolvedCfg = config;
  let resolvedOpts = opts;
  if (
    !resolvedOpts &&
    config &&
    typeof config === 'object' &&
    ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config) &&
    !cfgKeys.some((k) => k in config)
  ) {
    resolvedOpts = config;
    resolvedCfg = null;
  }
  return { resolvedCfg, resolvedOpts };
}

const { CHANNEL_STATIC_SPECS } = require('./registry.cjs');
const runtimeSpecs = new Map(CHANNEL_STATIC_SPECS.map(spec => [spec.id, spec]));

function expressionBuilder(id, compile) {
  const spec = runtimeSpecs.get(id);
  const build = (...args) => build.detailed(...args).expr;
  build.detailed = (...args) => {
    const result = compile(...args);
    if (!result) return { expr: '', codeHash: '', configSig: '' };
    const { expr, codeHash, cfg } = result;
    return { expr, codeHash, configSig: spec.cfgSig(cfg) + ':' + codeHash };
  };
  return build;
}

function createRuntimeChannelBuilders({ rootDir, readConfig, bundleCache }) {
  // ── Channel 13: Telemetry Bar & Native Popover Fusion ──
  function shouldEnableTelemetry(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return cfg.telemetryModule !== 'off' && cfg.telemetryModule !== false;
  }

  function readCompiledTelemetryAssets(opts = null) {
    const { assets, files: rels } = runtimeSpecs.get('telemetry');
    const absPaths = rels.map((rel) => path.join(rootDir, ...rel.split('/')));
    if (absPaths.some((p) => !fs.existsSync(p))) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const sig = absPaths.map((p) => getFileSig(p)).join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('telemetry');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = rels.map((rel, i) => ({ rel, fullPath: absPaths[i] }));
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'telemetry',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const minParts = absPaths.map((p, idx) => {
          let rawSrc = fs.readFileSync(p, 'utf8');
          if (assets[idx].preprocess === 'glsl') rawSrc = minifyEmbeddedGlslTemplates(rawSrc);
          else if (assets[idx].preprocess === 'css') rawSrc = minifyEmbeddedCssTemplate(rawSrc);
          return minifySingleSource(rawSrc, { allowMemberProps: false });
        });
        const minRuntime = minParts.join(';\n');
        const codeHash = computeHash(minRuntime);
        return { minRuntime, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        codeHash: entry.codeHash,
      }),
    });
  }

  let _telWrapperTpl = null;
  function getTelemetryWrapperTpl() {
    if (_telWrapperTpl) return _telWrapperTpl;
    const raw = `(() => {
${CHANNEL_MAIN_FRAME_HOST_GUARD}
    const cleanupTelemetry = () => {
      try { (window.__agPrism || window.__agClaudeStyle)?.detachTelemetry?.(); } catch {}
      try { (window.__agPrismTelemetry || globalThis.__agPrismTelemetry)?.destroy?.(); } catch {}
      try { document.querySelectorAll?.('#ag-prism-pulse-bar,#ag-prism-pulse-card-portal,#ag-prism-tel-fusion-css,#ag-prism-native-qbadge-css,[data-ag-prism-pulse-bar],[data-ag-prism-classic-card="1"],[data-ag-prism-native-telemetry="1"],[data-ag-prism-fallback="1"],[data-ag-prism-ctx-acts="1"],[data-ag-prism-compact-btn="1"],[data-ag-prism-vial-rail="1"],[data-ag-prism-quota-badge="1"],[data-ag-prism-quota-strip="1"]')?.forEach?.((n) => n.remove()); } catch {}
      try { document.querySelectorAll?.('[data-ag-prism-qrow="1"]')?.forEach?.(n => n.removeAttribute('data-ag-prism-qrow')); } catch {}
      try { document.querySelectorAll?.('[data-ag-prism-qhdr="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-qhdr')); } catch {}
      try { document.querySelectorAll?.('[data-ag-prism-ctx-host="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-ctx-host')); } catch {}
      try { document.querySelectorAll?.('[data-ag-prism-vial-on="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-vial-on')); } catch {}
      try { delete window.__agPrismTelemetry; delete window.__agPrismTelFusion; delete window.__agPrismClassicCardStyle; delete window.__agPrismQuotaPaceView; delete window.__agVialCore; delete window.__agVial2d; delete window.__agVialShader; } catch {}
      try { delete globalThis.__agPrismTelemetry; delete globalThis.__agPrismTelFusion; delete globalThis.__agPrismClassicCardStyle; delete globalThis.__agPrismQuotaPaceView; delete globalThis.__agVialCore; delete globalThis.__agVial2d; delete globalThis.__agVialShader; } catch {}
    };
    const getLiveCfg = () => {
      try {
        const st = (window.__agPrism || window.__agClaudeStyle)?.getState?.();
        return st && st.cfg && typeof st.cfg === 'object' ? st.cfg : null;
      } catch { return null; }
    };
    const bootCfg = __AG_TEL_BOOT__;
    const targetHash = __AG_TEL_HASH__;
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const liveCfg = getLiveCfg();
      if (liveCfg && (liveCfg.telemetryModule === 'off' || liveCfg.telemetryModule === false)) {
        cleanupTelemetry();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const effectiveCfg = liveCfg || bootCfg;
      const existing = window.__agPrismTelemetry || globalThis.__agPrismTelemetry;
      if (existing && !existing.isDestroyed?.() && existing.__prismCodeHash === targetHash) {
        try { existing.sync?.(effectiveCfg); } catch {}
        try { (window.__agPrism || window.__agClaudeStyle)?.syncTelemetry?.(); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }
      cleanupTelemetry();
      __AG_TEL_RT__();
      const mounted = window.__agPrismTelemetry || globalThis.__agPrismTelemetry;
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismTelemetry = mounted; } catch {}
        try { globalThis.__agPrismTelemetry = mounted; } catch {}
      }
      try { mounted?.sync?.(effectiveCfg); } catch {}
      try { (window.__agPrism || window.__agClaudeStyle)?.syncTelemetry?.(); } catch {}
      try { (window.__agPrism || window.__agClaudeStyle)?.syncAbsorbed?.(); } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };
    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
})()`;
    _telWrapperTpl = `(()=>{try{let __r;${minifySingleSource(`__r=${raw}`, { allowMemberProps: false })};return __r}catch(err){return{ok:false,status: 'error', channel: 'telemetry',error:String(err&&err.message||err).slice(0,300),stack:String(err&&err.stack||'').slice(0,600)}}})()`;
    return _telWrapperTpl;
  }

  function compileTelemetry(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, ['telemetryModule', 'telemetryMetrics', 'telemetryPopoverStyle', 'language', 'lang']);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableTelemetry(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledTelemetryAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';
    const slimCfg = {
      telemetryModule: cfg.telemetryModule,
      telemetryMetrics: cfg.telemetryMetrics || '',
      telemetryPopoverStyle: cfg.telemetryPopoverStyle === 'native' ? 'native' : 'classic',
      language: cfg.language || cfg.lang || 'auto',
    };
    const tokenMap = {
      __AG_TEL_BOOT__: serializeJsonForEval(slimCfg),
      __AG_TEL_HASH__: serializeJsonForEval(codeHash),
      '__AG_TEL_RT__();': `;${minRuntime};`,
    };
    const expr = getTelemetryWrapperTpl().replace(/__AG_TEL_BOOT__|__AG_TEL_HASH__|__AG_TEL_RT__\(\);/g, (m) => tokenMap[m]);
    return { expr, codeHash, cfg };
  }

  // ── Channel 14: Effort Slider (crystal-prism-core + upstream-client + slider-coexist) ──
  function shouldEnableEffortSlider(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const raw = cfg.effortSliderModule !== undefined ? cfg.effortSliderModule : cfg.effortSlider;
    return raw !== 'off' && raw !== false;
  }

  function readCompiledEffortSliderAssets(opts = null) {
    const cpRel = 'src/frontend/crystal-prism-core.js';
    const eiRel = 'vendor/effort-slider/effort-i18n.js';
    const upRel = 'vendor/effort-slider/upstream-client.js';
    const coRel = 'vendor/effort-slider/slider-coexist.js';
    const cpPath = path.join(rootDir, 'src', 'frontend', 'crystal-prism-core.js');
    const eiPath = path.join(rootDir, 'vendor', 'effort-slider', 'effort-i18n.js');
    const upPath = path.join(rootDir, 'vendor', 'effort-slider', 'upstream-client.js');
    const coPath = path.join(rootDir, 'vendor', 'effort-slider', 'slider-coexist.js');
    if (!fs.existsSync(cpPath) || !fs.existsSync(upPath) || !fs.existsSync(coPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const hasEi = fs.existsSync(eiPath);
    const sig = `${getFileSig(cpPath)}|${hasEi ? getFileSig(eiPath) : 'noei'}|${getFileSig(upPath)}|${getFileSig(coPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('effortSlider');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [{ rel: cpRel, fullPath: cpPath }];
    if (hasEi) fileEntries.push({ rel: eiRel, fullPath: eiPath });
    fileEntries.push({ rel: upRel, fullPath: upPath }, { rel: coRel, fullPath: coPath });
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'effortSlider',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const cpPre = minifyEmbeddedGlslTemplates(fs.readFileSync(cpPath, 'utf8'));
        const cpMin = minifySingleSource(cpPre, { allowMemberProps: false });
        const eiMin = hasEi ? minifySingleSource(fs.readFileSync(eiPath, 'utf8'), { allowMemberProps: false }) : '';
        const upPre = stripUnusedUpstreamMenuObserver(fs.readFileSync(upPath, 'utf8'));
        const upMin = minifySingleSource(upPre, { allowMemberProps: false });
        const coMin = minifySingleSource(fs.readFileSync(coPath, 'utf8'), { allowMemberProps: false });
        const minRuntime =
          `${cpMin};\n` +
          (eiMin ? `${eiMin};\n` : '') +
          'globalThis.__agCodexEffortSliderDisableAutoBoot=!0;if(typeof window!=="undefined")window.__agCodexEffortSliderDisableAutoBoot=!0;\n' +
          `${upMin};\n${coMin}`;
        const codeHash = computeHash(minRuntime);
        return { minRuntime, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        codeHash: entry.codeHash,
      }),
    });
  }

  function compileEffortSlider(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, ['effortSliderModule', 'effortSlider', 'effortMemory']);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableEffortSlider(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledEffortSliderAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const bootCfgJson = serializeJsonForEval(cfg);
    const hashJson = serializeJsonForEval(codeHash);

    const expr = `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const cleanupEffortSlider = () => {
      try { (window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider)?.destroy?.(); } catch {}
      try {
        if (window.__agCodexEffortSliderInstance && window.__agCodexEffortSliderInstance.__prismOwned) {
          try { window.__agCodexEffortSliderInstance.stop?.(); } catch {}
          delete window.__agCodexEffortSliderInstance;
        }
      } catch {}
      try { document.querySelector?.('#ag-codex-effort-slider-styles[data-ag-prism-slider="1"]')?.remove?.(); } catch {}
      try { document.getElementById?.('ag-prism-effort-slider-hide')?.remove?.(); } catch {}
      try { document.documentElement?.removeAttribute?.('data-ces-slider-ready'); } catch {}
      for (const k of ['__agCrystalPrismCore','__agEffortSliderI18n','__agPrismEffortSlider','AntigravityCodexEffortSlider','__agCodexEffortSliderDisableAutoBoot']) {
        try { delete window[k]; } catch {}
        try { delete globalThis[k]; } catch {}
      }
    };
    const getLiveCfg = () => {
      try {
        const st = (window.__agPrism || window.__agClaudeStyle)?.getState?.();
        return st && st.cfg && typeof st.cfg === 'object' ? st.cfg : null;
      } catch { return null; }
    };

    const bootCfg = ${bootCfgJson};
    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const liveCfg = getLiveCfg();
      const liveMode = liveCfg ? (liveCfg.effortSliderModule !== undefined ? liveCfg.effortSliderModule : liveCfg.effortSlider) : undefined;
      if (liveMode === 'off' || liveMode === false) {
        cleanupEffortSlider();
        return { ok: true, status: 'off', skippedByLiveCfg: true };
      }
      const effectiveCfg = liveCfg || bootCfg;
      const existing = window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider;
      const hasCrystal = Boolean(window.__agCrystalPrismCore || globalThis.__agCrystalPrismCore);
      if (existing && existing.__prismCodeHash === targetHash && hasCrystal && typeof existing.sync === 'function') {
        try { existing.sync(effectiveCfg); } catch {}
        try { (window.__agPrism || window.__agClaudeStyle)?.syncAbsorbed?.(); } catch {}
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupEffortSlider();
      ;${minRuntime};

      const cp = globalThis.__agCrystalPrismCore || window.__agCrystalPrismCore;
      if (cp) { try { window.__agCrystalPrismCore = cp; globalThis.__agCrystalPrismCore = cp; } catch {} }
      const mounted = window.__agPrismEffortSlider || globalThis.__agPrismEffortSlider;
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismEffortSlider = mounted; } catch {}
        try { globalThis.__agPrismEffortSlider = mounted; } catch {}
      }
      try { mounted?.sync?.(effectiveCfg); } catch {}
      try { (window.__agPrism || window.__agClaudeStyle)?.syncAbsorbed?.(); } catch {}
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'effortSlider', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
    return { expr, codeHash, cfg };
  }

  // ── Channel 15: Workbench Enhancer (host-workbench-enhancer.js) ────────────
  function shouldEnableWorkbenchEnhancer(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    if (cfg.workbenchEnhancer === 'off' || cfg.workbenchEnhancer === false) return false;
    if (
      cfg.sidebarRestyle === false &&
      (cfg.scrollBottomMotion === 'instant' || cfg.scrollBottomMotion === 'off') &&
      (cfg.motionLevel === 'off' || cfg.motionLevel === 'minimal')
    ) {
      return false;
    }
    return true;
  }

  function readCompiledWorkbenchEnhancerAssets(opts = null) {
    const clipPath = path.join(rootDir, 'src', 'runtime', 'overlay-scrollbar-clip.js');
    const permPath = path.join(rootDir, 'src', 'runtime', 'permission-icons.js');
    const focusPath = path.join(rootDir, 'src', 'runtime', 'strict-input-focus.js');
    const filePath = path.join(rootDir, 'src', 'frontend', 'host-workbench-enhancer.js');
    if (!fs.existsSync(filePath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const hasClip = fs.existsSync(clipPath);
    const hasPerm = fs.existsSync(permPath);
    const hasFocus = fs.existsSync(focusPath);
    const sig = `${hasClip ? getFileSig(clipPath) : '0'}|${hasPerm ? getFileSig(permPath) : '0'}|${hasFocus ? getFileSig(focusPath) : '0'}|${getFileSig(filePath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('workbenchEnhancer');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [];
    if (hasClip) fileEntries.push({ rel: 'src/runtime/overlay-scrollbar-clip.js', fullPath: clipPath });
    if (hasPerm) fileEntries.push({ rel: 'src/runtime/permission-icons.js', fullPath: permPath });
    if (hasFocus) fileEntries.push({ rel: 'src/runtime/strict-input-focus.js', fullPath: focusPath });
    fileEntries.push({ rel: 'src/frontend/host-workbench-enhancer.js', fullPath: filePath });
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'workbenchEnhancer',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const prep = (p) => minifyEmbeddedCssTemplate(fs.readFileSync(p, 'utf8'));
        const rawParts = [];
        if (hasClip) rawParts.push(prep(clipPath));
        if (hasPerm) rawParts.push(prep(permPath));
        if (hasFocus) {
          rawParts.push(
            prep(focusPath)
              .replace(/const COMPOSER_(?:CONTAINER|INPUT_TARGETS|SEND_BUTTONS)_SELECTOR = '[^']+';\r?\n/g, '')
              .replace(/COMPOSER_CONTAINER_SELECTOR, COMPOSER_INPUT_TARGETS_SELECTOR, COMPOSER_SEND_BUTTONS_SELECTOR, /, '')
          );
        }
        rawParts.push(prep(filePath));
        const combined = rawParts
          .map((s) => minifyJs(s))
          .join('\n;\n')
          .replace(/(?:^|[;\n])\s*(['"])use strict\1\s*;?/g, '\n');
        let packedParts = '';
        try {
          const tokens = mangleSafeLocals(tokenizeJs(combined));
          const occurrences = scanModulePoolCandidates(tokens, true);
          const selected = [];
          for (const [strVal, list] of occurrences.entries()) {
            const valBytes = Buffer.byteLength(strVal, 'utf8');
            const totalOrig = list.reduce((s, x) => s + x.origBytes, 0);
            const hasStrLit = list.some((x) => x.kind === 'str');
            if ((list.length >= 2 && totalOrig > valBytes * 0.35 + 4 + list.length * 2) || (hasStrLit && valBytes >= 8)) {
              selected.push({ strVal, list, totalOrig });
            }
          }
          if (selected.length > 0) {
            selected.sort((a, b) => b.list.length - a.list.length || b.totalOrig - a.totalOrig);
            const candidate = applyModulePoolReplacements(tokens, selected, (activeItems, bodyCode) => {
              const varNames = activeItems.map((x) => x.varName);
              const joined = activeItems.map((x) => x.strVal).join('\x7f');
              const poolExpr = packDeflateBase91Expr(joined, { lzThreshold: 760, sharedGlobal: true });
              return `{const[${varNames.join(',')}]=${poolExpr}.split("\\x7f");${bodyCode}}`;
            });
            if (candidate) {
              new vm.Script(candidate, { filename: 'workbench-enhancer-bundle.js' });
              const minCand = minifyJs(candidate);
              packedParts = Buffer.byteLength(minCand, 'utf8') < Buffer.byteLength(candidate, 'utf8') ? minCand : candidate;
            }
          }
        } catch {}
        const wrapRaw = (body) => `return(()=>{const W=window,G=globalThis,D=document,T=f=>{try{f()}catch{}},F=k=>W[k]||G[k],A=()=>F('__agPrism')||F('__agClaudeStyle'),K='__agPrismHostEnhancer',I='__agPrismStrictInputFocus';let sf=1;try{sf=W.self!==W.top}catch{}if(sf)return{ok:!1,status:'skipped-subframe'};const h=String(W.location?.href||'');if(/^(?:devtools:\\/\\/|(?:data|chrome(?:-extension)?|edge|blob|plugin):)/i.test(h))return{ok:!1,status:'skipped-non-host'};
const S=()=>T(()=>{const a=A(),c=a?.getState?.()?.cfg;if(typeof a?.syncHostEnhancer==='function')a.syncHostEnhancer();else a?.sync?.();const f=F(I);if(f){if(c?.strictInputFocus!==!1&&c?.strictInputFocus!=='off')f.mountStrictInputFocus?.({win:W,doc:D,enabled:!0});else f.dispose?.(D,W);}});
const C=()=>{T(()=>A()?.detachHostEnhancer?.());T(()=>F(I)?.dispose?.(D,W));T(()=>F('__agPrismPermIcons')?.destroy?.(D));T(()=>{D.getElementById?.('ag-prism-perm-icons-css')?.remove?.();D.querySelectorAll?.('[data-ag-perm-preset]')?.forEach?.(n=>n.removeAttribute('data-ag-perm-preset'));});T(()=>{D.querySelectorAll?.('.ag-cs-code-fold-btn,.ag-cs-nav-outline-popover,.ag-cs-nav-outline-trigger')?.forEach?.(n=>n.remove());D.querySelectorAll?.('[data-ag-sb-clip]')?.forEach?.(e=>{if(e.style)e.style.clipPath='';e.removeAttribute('data-ag-sb-clip');});});for(const k of['__agPrismScrollbarClip','__agPrismPermIcons',I,K])for(const o of[W,G])T(()=>{delete o[k]});};
const off=()=>{try{const c=A()?.getState?.()?.cfg;if(!c||typeof c!=='object')return!1;return c.workbenchEnhancer==='off'||c.workbenchEnhancer===!1||(c.sidebarRestyle===!1&&c.scrollBottomMotion==='instant'&&c.motionLevel==='off');}catch{return!1;}};
const M=()=>{if(off()){C();return{ok:!0,status:'off',skippedByLiveCfg:!0};}const e=F(K);if(e&&e.__prismCodeHash===targetHash){S();return{ok:!0,reused:!0,codeHash:targetHash};}C();${body};const m=G[K]||W[K];if(m&&typeof m==='object'){m.__prismCodeHash=targetHash;T(()=>{W[K]=m});T(()=>{G[K]=m});}S();return{ok:!0,status:'mounted',codeHash:targetHash};};
if(!D.documentElement&&typeof D.addEventListener==='function'){D.addEventListener('DOMContentLoaded',()=>T(M),{once:!0});return{ok:!0,status:'deferred',codeHash:targetHash};}
return M();})()`;
        const baseline = minifySingleSource(wrapRaw(combined), { allowMemberProps: false });
        const pooledWrap = packedParts ? minifyJs(wrapRaw(packedParts)) : '';
        const minRuntime = pooledWrap && Buffer.byteLength(pooledWrap, 'utf8') < Buffer.byteLength(baseline, 'utf8') ? pooledWrap : baseline;
        const codeHash = computeHash(minRuntime);
        return { minRuntime, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        codeHash: entry.codeHash,
      }),
    });
  }

  function compileWorkbenchEnhancer(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, [
      'workbenchEnhancer', 'sidebarRestyle', 'sidebar', 'scrollBottomMotion', 'motionLevel',
    ]);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableWorkbenchEnhancer(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledWorkbenchEnhancerAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const hashJson = serializeJsonForEval(codeHash);
    const expr = `(()=>{try{const targetHash=${hashJson};${minRuntime}}catch(e){return{ok:!1,status: 'error', channel: 'workbenchEnhancer',error:String(e&&e.message||e).slice(0,300),stack:String(e&&e.stack||'').slice(0,600)}}})()`;
    return { expr, codeHash, cfg };
  }

  return {
    shouldEnableTelemetry,
    buildTelemetryChannelExpression: expressionBuilder('telemetry', compileTelemetry),
    shouldEnableEffortSlider,
    buildEffortSliderChannelExpression: expressionBuilder('effortSlider', compileEffortSlider),
    shouldEnableWorkbenchEnhancer,
    buildWorkbenchEnhancerChannelExpression: expressionBuilder('workbenchEnhancer', compileWorkbenchEnhancer),
  };
}

module.exports = {
  createRuntimeChannelBuilders,
};
