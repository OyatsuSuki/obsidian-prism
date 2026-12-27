// 视觉与工作台独立通道构建器：通道 7（背景壁纸）、通道 12（Studio 首页仪表盘）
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
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

const HOME_UI_KEYS = [
  'cacheRead', 'cacheShort',
  'kpiCacheHit', 'kpiCalls', 'kpiDays', 'kpiFavModel', 'kpiSessions', 'kpiTokens',
  'noModelUsage',
  'quotaEmptyHint', 'quotaLoading', 'quotaPoolsTitle', 'refreshBtnTitle', 'sessionsUnit',
  'showLess', 'subagentsUnit', 'swarmBadge',
  'tabModels', 'tabOverview', 'tabQuotas', 'thinkingEllipsis', 'tokenUnit', 'tokensInShort', 'tokensOutShort',
  'workspaceAll', 'workspaceFilterAria',
];

function createStudioChannelBuilders({ rootDir, readConfig, bundleCache, loadLocalesModuleFresh }) {
  function readCompiledWallpaperAssets(opts = null) {
    const fsmPath = path.join(rootDir, 'vendor', 'wallpaper', 'wallpaper-fsm.js');
    const clientPath = path.join(rootDir, 'vendor', 'wallpaper', 'wallpaper-client.js');
    const settingsUiPath = path.join(rootDir, 'vendor', 'wallpaper', 'wallpaper-settings-ui.js');
    if (!fs.existsSync(fsmPath) || !fs.existsSync(clientPath) || !fs.existsSync(settingsUiPath)) {
      return { sig: '', minClient: '', minSettingsUi: '', codeHash: '' };
    }
    const sig = `${getFileSig(fsmPath)}|${getFileSig(clientPath)}|${getFileSig(settingsUiPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('wallpaper');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'wallpaper',
      sig,
      fileEntries: [
        { rel: 'vendor/wallpaper/wallpaper-fsm.js', fullPath: fsmPath },
        { rel: 'vendor/wallpaper/wallpaper-client.js', fullPath: clientPath },
        { rel: 'vendor/wallpaper/wallpaper-settings-ui.js', fullPath: settingsUiPath },
      ],
      opts,
      compileFn: () => {
        const minFsm = minifySingleSource(fs.readFileSync(fsmPath, 'utf8'), { allowMemberProps: false });
        const minClient = `${minFsm}\n${minifySingleSource(fs.readFileSync(clientPath, 'utf8'), { allowMemberProps: false })}`;
        const minSettingsUi = minifySingleSource(fs.readFileSync(settingsUiPath, 'utf8'), { allowMemberProps: false });
        const codeHash = computeHash(`${minClient}\n${minSettingsUi}`);
        return { minClient, minSettingsUi, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minClient: assets.minClient,
        minSettingsUi: assets.minSettingsUi,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minClient}\0${assets.minSettingsUi}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minClient: entry.minClient,
        minSettingsUi: entry.minSettingsUi,
        codeHash: entry.codeHash,
      }),
    });
  }

  // 第七通道独立注入（本地静态/动态背景壁纸引擎 + 5 语种设置卡片）：完全独立于 Channel 1，缺文件时安全返回 ''，支持 codeHash 幂等复用与零泄漏热卸载
  function buildWallpaperExpression(config = null, opts = null) {
    let minClient = '';
    let minSettingsUi = '';
    let codeHash = '';
    if (opts && typeof opts.customClientSource === 'string' && typeof opts.customSettingsUiSource === 'string') {
      minClient = opts.customClientSource ? minifySingleSource(opts.customClientSource, { allowMemberProps: false }) : '';
      minSettingsUi = opts.customSettingsUiSource ? minifySingleSource(opts.customSettingsUiSource, { allowMemberProps: false }) : '';
      codeHash = minClient && minSettingsUi ? computeHash(`${minClient}\n${minSettingsUi}`) : '';
    } else {
      const compiled = readCompiledWallpaperAssets(opts);
      minClient = compiled.minClient;
      minSettingsUi = compiled.minSettingsUi;
      codeHash = compiled.codeHash;
    }
    if (!minClient || !minSettingsUi || !codeHash) {
      return '';
    }

    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    const mountSettingsSlot = () => {
      try {
        const sec = document.getElementById?.('ag-cs-settings-sec') || document.getElementById?.('ag-prism-settings-sec');
        if (sec && typeof sec.__prismMountWp === 'function') {
          sec.__prismMountWp();
          return;
        }
        const slot = document.querySelector?.('[data-testid="prism-wallpaper-slot"]');
        const fn = window.__prismMountWallpaperUi || globalThis.__prismMountWallpaperUi;
        if (slot && typeof fn === 'function') fn(slot, {});
      } catch {}
    };

    const cleanupWallpaper = () => {
      try {
        document.querySelectorAll?.('#ag-prism-wallpaper-root video')?.forEach?.((v) => {
          try { v.pause?.(); } catch {}
          try { v.removeAttribute?.('src'); } catch {}
          try { v.src = ''; } catch {}
          try { v.load?.(); } catch {}
        });
      } catch {}
      try { (window.__agPrismWallpaper || globalThis.__agPrismWallpaper)?.destroy?.(); } catch {}
      try { (window.__agPrismWallpaperBridge || globalThis.__agPrismWallpaperBridge)?.dispose?.(); } catch {}
      try { document.getElementById?.('ag-prism-wallpaper-root')?.remove?.(); } catch {}
      try { document.getElementById?.('ag-prism-wallpaper-css')?.remove?.(); } catch {}
      try {
        const slot = document.querySelector?.('[data-testid="prism-wallpaper-slot"]');
        if (slot) {
          try { slot.__agPrismWpUiHandle?.destroy?.(); } catch {}
          slot.__agPrismWpUiHandle = null;
          while (slot.firstChild) slot.removeChild(slot.firstChild);
        }
      } catch {}
      try { delete window.__agPrismWallpaper; } catch {}
      try { delete globalThis.__agPrismWallpaper; } catch {}
      try { delete window.__agPrismWallpaperFactory; } catch {}
      try { delete globalThis.__agPrismWallpaperFactory; } catch {}
      try { delete window.__agPrismWallpaperSettingsUi; } catch {}
      try { delete globalThis.__agPrismWallpaperSettingsUi; } catch {}
      try { delete window.__prismMountWallpaperUi; } catch {}
      try { delete globalThis.__prismMountWallpaperUi; } catch {}
      try { delete window.__agPrismWallpaperBridge; } catch {}
      try { delete globalThis.__agPrismWallpaperBridge; } catch {}
      try { delete window.__agPrismWallpaperResolve; } catch {}
      try { delete globalThis.__agPrismWallpaperResolve; } catch {}
    };

    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const existing = window.__agPrismWallpaper || globalThis.__agPrismWallpaper;
      const existingUi = window.__agPrismWallpaperSettingsUi || globalThis.__agPrismWallpaperSettingsUi;
      if (
        existing &&
        !existing.getDebugState?.()?.destroyed &&
        existing.__prismCodeHash === targetHash &&
        existingUi &&
        existingUi.__prismCodeHash === targetHash
      ) {
        try { existing.sync?.(); } catch {}
        mountSettingsSlot();
        return { ok: true, reused: true, codeHash: targetHash };
      }

      cleanupWallpaper();
      ;${minClient};
      ;${minSettingsUi};

      let mounted = window.__agPrismWallpaper || globalThis.__agPrismWallpaper;
      const factory = window.__agPrismWallpaperFactory || globalThis.__agPrismWallpaperFactory;
      if (!mounted && typeof factory === 'function') {
        try {
          mounted = factory({ window, document });
        } catch {}
      }
      if (mounted && typeof mounted === 'object') {
        mounted.__prismCodeHash = targetHash;
        try { window.__agPrismWallpaper = mounted; } catch {}
        try { globalThis.__agPrismWallpaper = mounted; } catch {}
      }
      const mountedUi = window.__agPrismWallpaperSettingsUi || globalThis.__agPrismWallpaperSettingsUi;
      if (mountedUi && typeof mountedUi === 'object') {
        mountedUi.__prismCodeHash = targetHash;
        try { window.__agPrismWallpaperSettingsUi = mountedUi; } catch {}
        try { globalThis.__agPrismWallpaperSettingsUi = mountedUi; } catch {}
      }
      try { mounted?.sync?.(); } catch {}
      mountSettingsSlot();
      return { ok: true, status: 'mounted', codeHash: targetHash };
    };

    if ((needDomMarkerOnReady || !document.documentElement) && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'wallpaper', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  function shouldEnableHomeStudio(config = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    return (cfg.homeLayout || cfg.homeMode || 'studio') === 'studio';
  }

  function readCompiledHomeStudioAssets(opts = null) {
    const localesPath = path.join(rootDir, 'src', 'frontend', 'i18n-locales.js');
    const quotasPath = path.join(rootDir, 'src', 'frontend', 'home-studio-quotas.js');
    const studioPath = path.join(rootDir, 'src', 'frontend', 'home-studio-panel.js');
    const storagePath = path.join(rootDir, 'src', 'runtime', 'home-studio-storage.js');
    const usagePath = path.join(rootDir, 'src', 'frontend', 'usage-core.js');
    if (!fs.existsSync(studioPath) || !fs.existsSync(quotasPath)) {
      return { sig: '', minRuntime: '', codeHash: '' };
    }
    const hasUsage = fs.existsSync(usagePath);
    const hasStorage = fs.existsSync(storagePath);
    const sigParts = [];
    const fileEntries = [];
    if (hasUsage) {
      sigParts.push(getFileSig(usagePath));
      fileEntries.push({ rel: 'src/frontend/usage-core.js', fullPath: usagePath });
    }
    if (hasStorage) {
      sigParts.push(getFileSig(storagePath));
      fileEntries.push({ rel: 'src/runtime/home-studio-storage.js', fullPath: storagePath });
    }
    if (fs.existsSync(localesPath)) {
      sigParts.push(getFileSig(localesPath));
      fileEntries.push({ rel: 'src/frontend/i18n-locales.js', fullPath: localesPath });
    }
    sigParts.push(getFileSig(quotasPath));
    fileEntries.push({ rel: 'src/frontend/home-studio-quotas.js', fullPath: quotasPath });
    sigParts.push(getFileSig(studioPath));
    fileEntries.push({ rel: 'src/frontend/home-studio-panel.js', fullPath: studioPath });
    const sig = sigParts.join('|');
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('homeStudio');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'homeStudio',
      sig,
      fileEntries,
      opts,
      compileFn: () => {
        const stripNodeCjs = (src) =>
          src
            .replace(/\r?\n[ \t]*if \(typeof module === 'object' && module\.exports\) module\.exports = [^\n]+;\r?\n/g, '\n')
            .replace(/\(function \((G)\) \{\r?\n  'use strict';\r?\n  if \(!G\) return;/, '(function ($1) {')
            .replace(/\}\)\(typeof globalThis < 'u' \? globalThis : window\);\s*$/, '})(G);');
        const parts = [];
        if (hasUsage) {
          parts.push(
            fs
              .readFileSync(usagePath, 'utf8')
              .replace(
                /\(function \(root, factory\) \{\r?\n  if \(typeof module === 'object' && module\.exports\) module\.exports = factory\(\);\r?\n  else root\.__agCsUsageCore = factory\(\);\r?\n\}\)\(typeof globalThis < 'u' \? globalThis : window,/,
                'G.__agCsUsageCore = ('
              )
              .replace(/\);\s*$/, ')();')
          );
        }
        if (hasStorage) parts.push(stripNodeCjs(fs.readFileSync(storagePath, 'utf8')));
        parts.push(stripNodeCjs(minifyEmbeddedCssTemplate(fs.readFileSync(quotasPath, 'utf8'))));
        parts.push(
          stripNodeCjs(minifyEmbeddedCssTemplate(fs.readFileSync(studioPath, 'utf8'))).replace(
            "const getStoreApi = () => G.__agPrismHomeStorage || (typeof require === 'function' ? (() => { try { return require('../runtime/home-studio-storage.js'); } catch { return null; } })() : null);",
            'const getStoreApi = () => G.__agPrismHomeStorage || null;'
          ).replace("const getQuotasApi = () => G.__agPrismHomeQuotas || (typeof require === 'function' ? require('./home-studio-quotas.js') : null);", 'const getQuotasApi = () => G.__agPrismHomeQuotas;')
        );
        const locales = loadLocalesModuleFresh();
        if (locales) {
          const rows = Object.fromEntries(HOME_UI_KEYS.map(key => [key, locales.UI_TABLE[key]]));
          parts.push(`G.__agPrismHomeStudioPanel.uiByLang = Object.fromEntries(${serializeJsonForEval(locales.LANG_IDS)}.map((lang, i) =>
            [lang, Object.fromEntries(Object.entries(${serializeJsonForEval(rows)}).map(([key, values]) => [key, values[i]]))]));`);
        }
        const combinedParts = parts.join('\n;\n').replace(/(?:^|[;\n])\s*(['"])use strict\1\s*;?/g, '\n');
        let packedParts = '';
        try {
          const tokens = mangleSafeLocals(tokenizeJs(combinedParts));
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
              new vm.Script(candidate, { filename: 'home-studio-bundle.js' });
              packedParts = candidate;
            }
          }
        } catch {}
        const wrapRaw = (body) => `'use strict';return(()=>{const R=(ok,status,x)=>({ok,status,...x}),W=window,G=globalThis,D=document,T=f=>{try{f()}catch{}},K='__agPrismHomeStudioPanel',L='__agHomeStudioPanel';let sf=1;try{sf=W.self!==W.top}catch{}if(sf)return R(!1,'skipped-subframe');if(/^(?:devtools:\\/\\/|(?:data|chrome(?:-extension)?|edge|blob|plugin):)/i.test(String(W.location?.href||'')))return R(!1,'skipped-non-host');const a=W.__agPrism||W.__agClaudeStyle,M=()=>G[K]||W[K]||G[L]||W[L],S=()=>T(()=>(a?.syncHomeStudio||a?.sync)?.call(a)),lc=a?.getState?.()?.cfg;if(lc&&typeof lc==='object'&&(lc.homeLayout||lc.homeMode||'studio')!=='studio'){T(()=>{const p='.ag-cs-home-';a?.detachHomeStudio?.();D.getElementById?.('ag-prism-studio-v101-css')?.remove?.();D.querySelectorAll?.(p+'panel-seat,'+p+'panel')?.forEach?.(n=>n.remove());D.documentElement?.removeAttribute?.('data-ag-prism-scope');for(const o of[W,G]){delete o[K];delete o[L];delete o.__agPrismHomeStorage;delete o.__agPrismHomeQuotas}});return R(!0,'off',{skippedByLiveCfg:!0})}if(M()?.__prismCodeHash===targetHash){S();return{ok:!0,reused:!0,codeHash:targetHash}}T(()=>a?.detachHomeStudio?.());${body};T(()=>{const m=M();if(m&&typeof m==='object'){m.__prismCodeHash=targetHash;W[K]=G[K]=W[L]=G[L]=m}});S();return R(!0,'mounted',{codeHash:targetHash})})()`;
        const baseline = minifySingleSource(wrapRaw(combinedParts));
        const pooledMin = packedParts ? minifyJs(wrapRaw(packedParts)) : '';
        const minRuntime = pooledMin && Buffer.byteLength(pooledMin, 'utf8') < Buffer.byteLength(baseline, 'utf8') ? pooledMin : baseline;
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

  // 第十二通道独立注入（Studio 首页用量仪表盘与分层缓存控制器）：完全独立于 Channel 1，接入磁盘缓存，支持幂等复用、热替换旧实例与零泄漏卸载
  function buildHomeStudioChannelExpression(config = null, opts = null) {
    let resolvedCfg = config;
    let resolvedOpts = opts;
    if (
      !resolvedOpts &&
      config &&
      typeof config === 'object' &&
      ('cachePath' in config || 'noDiskCache' in config || 'deferCacheWrite' in config) &&
      !('homeLayout' in config) &&
      !('homeMode' in config)
    ) {
      resolvedOpts = config;
      resolvedCfg = null;
    }
    const cfg = resolvedCfg && typeof resolvedCfg === 'object' ? reconcileConfigAliases(resolvedCfg) : readConfig();
    if (!shouldEnableHomeStudio(cfg)) {
      return '';
    }
    const { minRuntime, codeHash } = readCompiledHomeStudioAssets(resolvedOpts);
    if (!minRuntime || !codeHash) {
      return '';
    }
    const hashJson = serializeJsonForEval(codeHash);
    return `(()=>{try{const targetHash = ${hashJson};${minRuntime}}catch(e){return { ok: false, status: 'error', channel: 'homeStudio', error: String(e&&e.message||e).slice(0,300), stack: String(e&&e.stack||'').slice(0,600) };}})()`;
  }

  return {
    buildWallpaperExpression,
    shouldEnableHomeStudio,
    buildHomeStudioChannelExpression,
  };
}

module.exports = {
  createStudioChannelBuilders,
};
