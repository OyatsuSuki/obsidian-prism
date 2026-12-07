// 下沉运行期独立通道构建器：通道 13（Telemetry 遥测栏与原生弹窗融合）、通道 14（Effort Slider 推理档位滑条）、
// 通道 15（Workbench Enhancer 工作台深度增强）
'use strict';

const fs = require('fs');
const path = require('path');
const {
  getFileSig,
  sha256Text,
  computeHash,
  serializeJsonForEval,
} = require('../utils/fs-safe.cjs');
const { reconcileConfigAliases } = require('../config/schema.cjs');
const { resolveBundleCachePathOption } = require('../compiler/cache-validate.cjs');
const { minifyEmbeddedCssTemplate } = require('../compiler/js-serializer.cjs');
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');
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

function createRuntimeChannelBuilders({ rootDir, readConfig, bundleCache }) {
  // ── Channel 13: Telemetry Bar & Native Popover Fusion ──
  function shouldEnableTelemetry(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return cfg.telemetryModule !== 'off' && cfg.telemetryModule !== false;
  }

  function readCompiledTelemetryAssets(opts = null) {
    const rels = ['vendor/pulse-dashboard/telemetry-popover-fusion.js', 'vendor/pulse-dashboard/telemetry-bar.js'];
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
        const minParts = absPaths.map((p) => {
          const rawSrc = minifyEmbeddedCssTemplate(fs.readFileSync(p, 'utf8'));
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
      try { document.querySelectorAll?.('#ag-prism-pulse-bar,#ag-prism-tel-fusion-css,[data-ag-prism-pulse-bar],[data-ag-prism-native-telemetry="1"],[data-ag-prism-fallback="1"],[data-ag-prism-compact-btn="1"],[data-ag-prism-vial-rail="1"],[data-ag-prism-quota-badge="1"],[data-ag-prism-quota-strip="1"]')?.forEach?.((n) => n.remove()); } catch {}
      try { document.querySelectorAll?.('[data-ag-prism-ctx-host="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-ctx-host')); } catch {}
      try { document.querySelectorAll?.('[data-ag-prism-vial-on="1"]')?.forEach?.((n) => n.removeAttribute('data-ag-prism-vial-on')); } catch {}
      try { delete window.__agPrismTelemetry; delete window.__agPrismTelFusion; } catch {}
      try { delete globalThis.__agPrismTelemetry; delete globalThis.__agPrismTelFusion; } catch {}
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

  function buildTelemetryChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, ['telemetryModule', 'telemetryMetrics', 'language', 'lang']);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableTelemetry(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledTelemetryAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';
    const slimCfg = {
      telemetryModule: cfg.telemetryModule,
      telemetryMetrics: cfg.telemetryMetrics || '',
      language: cfg.language || cfg.lang || 'auto',
    };
    const tokenMap = {
      __AG_TEL_BOOT__: serializeJsonForEval(slimCfg),
      __AG_TEL_HASH__: serializeJsonForEval(codeHash),
      '__AG_TEL_RT__();': `;${minRuntime};`,
    };
    return getTelemetryWrapperTpl().replace(/__AG_TEL_BOOT__|__AG_TEL_HASH__|__AG_TEL_RT__\(\);/g, (m) => tokenMap[m]);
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

  function buildEffortSliderChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, ['effortSliderModule', 'effortSlider', 'effortMemory']);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableEffortSlider(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledEffortSliderAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const bootCfgJson = serializeJsonForEval(cfg);
    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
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
    const filePath = path.join(rootDir, 'src', 'frontend', 'host-workbench-enhancer.js');
    if (!fs.existsSync(filePath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const hasClip = fs.existsSync(clipPath);
    const hasPerm = fs.existsSync(permPath);
    const sig = `${hasClip ? getFileSig(clipPath) : '0'}|${hasPerm ? getFileSig(permPath) : '0'}|${getFileSig(filePath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('workbenchEnhancer');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [];
    if (hasClip) fileEntries.push({ rel: 'src/runtime/overlay-scrollbar-clip.js', fullPath: clipPath });
    if (hasPerm) fileEntries.push({ rel: 'src/runtime/permission-icons.js', fullPath: permPath });
    fileEntries.push({ rel: 'src/frontend/host-workbench-enhancer.js', fullPath: filePath });
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'workbenchEnhancer',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const parts = [];
        if (hasClip) parts.push(minifySingleSource(fs.readFileSync(clipPath, 'utf8'), { allowMemberProps: false }));
        if (hasPerm) parts.push(minifySingleSource(fs.readFileSync(permPath, 'utf8'), { allowMemberProps: false }));
        parts.push(minifySingleSource(fs.readFileSync(filePath, 'utf8'), { allowMemberProps: false }));
        const minRuntime = parts.join(';\n');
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

  function buildWorkbenchEnhancerChannelExpression(config = null, opts = null) {
    const { resolvedCfg, resolvedOpts } = unwrapConfigAndOpts(config, opts, [
      'workbenchEnhancer', 'sidebarRestyle', 'sidebar', 'scrollBottomMotion', 'motionLevel',
    ]);
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableWorkbenchEnhancer(cfg)) return '';
    const { minRuntime, codeHash } = readCompiledWorkbenchEnhancerAssets(resolvedOpts);
    if (!minRuntime || !codeHash) return '';

    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}
const W=window,G=globalThis,D=document,apiOf=()=>W.__agPrism||W.__agClaudeStyle;
const syncApi=()=>{try{const a=apiOf();if(typeof a?.syncHostEnhancer==='function')a.syncHostEnhancer();else a?.sync?.();}catch{}};
const cleanupEnhancer=()=>{
try{apiOf()?.detachHostEnhancer?.();}catch{}
try{(W.__agPrismPermIcons||G.__agPrismPermIcons)?.destroy?.(D);}catch{}
try{D.getElementById?.('ag-prism-perm-icons-css')?.remove?.();D.querySelectorAll?.('[data-ag-perm-preset]')?.forEach?.((n)=>n.removeAttribute('data-ag-perm-preset'));}catch{}
try{D.querySelectorAll?.('.ag-cs-code-fold-btn,.ag-cs-nav-outline-popover,.ag-cs-nav-outline-trigger')?.forEach?.((n)=>n.remove());D.querySelectorAll?.('[data-ag-sb-clip]')?.forEach?.((e)=>{if(e.style)e.style.clipPath='';e.removeAttribute('data-ag-sb-clip');});}catch{}
for(const k of ['__agPrismScrollbarClip','__agPrismPermIcons','__agPrismHostEnhancer']){try{delete W[k];}catch{}try{delete G[k];}catch{}}
};
const isLiveDisabled=()=>{
try{const c=apiOf()?.getState?.()?.cfg;if(!c||typeof c!=='object')return false;if(c.workbenchEnhancer==='off'||c.workbenchEnhancer===false)return true;return c.sidebarRestyle===false&&c.scrollBottomMotion==='instant'&&c.motionLevel==='off';}catch{return false;}
};
const targetHash=${hashJson};
const mountOrReuse=()=>{
if(needDomMarkerOnReady&&!hasDomMarker()&&(isPlainHttpLocalhost||!/\\bantigravity\\b/i.test(String(D.title||''))))return{ok:false,status:'skipped-non-host'};
if(isLiveDisabled()){cleanupEnhancer();return{ok:true,status:'off',skippedByLiveCfg:true};}
const ex=W.__agPrismHostEnhancer||G.__agPrismHostEnhancer;
if(ex&&ex.__prismCodeHash===targetHash){syncApi();return{ok:true,reused:true,codeHash:targetHash};}
cleanupEnhancer();
;${minRuntime};
const mod=G.__agPrismHostEnhancer||W.__agPrismHostEnhancer;
if(mod&&typeof mod==='object'){mod.__prismCodeHash=targetHash;try{W.__agPrismHostEnhancer=mod;}catch{}try{G.__agPrismHostEnhancer=mod;}catch{}}
syncApi();
return{ok:true,status:'mounted',codeHash:targetHash};
};
if((needDomMarkerOnReady||!D.documentElement)&&typeof D.addEventListener==='function'){D.addEventListener('DOMContentLoaded',()=>{try{mountOrReuse();}catch{}},{once:true});return{ok:true,status:'deferred',codeHash:targetHash};}
return mountOrReuse();
} catch (err) {
return { ok: false, status: 'error', channel: 'workbenchEnhancer', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
}
})()`;
  }

  return {
    shouldEnableTelemetry,
    buildTelemetryChannelExpression,
    shouldEnableEffortSlider,
    buildEffortSliderChannelExpression,
    shouldEnableWorkbenchEnhancer,
    buildWorkbenchEnhancerChannelExpression,
  };
}

module.exports = {
  createRuntimeChannelBuilders,
};
