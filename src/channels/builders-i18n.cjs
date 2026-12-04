// 宿主本地化独立通道构建器：通道 4（Host UI 静态外壳 zh-CN 本地化 / 反向英文还原）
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
const { packTextJsExpr } = require('../compiler/js-serializer.cjs');
const { minifySingleSource } = require('../compiler/js-string-pool.cjs');
const { CHANNEL_MAIN_FRAME_HOST_GUARD } = require('./host-guard.cjs');

const DICT_COMPRESS_THRESHOLD_BYTES = 470000;

function createI18nChannelBuilders({ rootDir, readConfig, detectSystemUiLocale, bundleCache }) {
  function resolveHostI18nLocale() {
    return 'zh-CN';
  }

  function getHostI18nDictionaryPath() {
    return path.join(rootDir, 'vendor', 'host-i18n', 'zh-CN.json');
  }

  function shouldEnableHostI18n(config, hostLocaleHint = null) {
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    const mode = cfg.hostLocalization || 'auto';
    const lang = cfg.language || cfg.lang || 'auto';
    // off 模式挂载第四通道进入反向英文还原（温和压制外部运行时 DOM 汉化，零 app.asar 修改）
    if (mode === 'off') return true;
    if (mode === 'on') return true;
    if (lang === 'zh-CN') return true;
    if (lang === 'auto') {
      const sysLocale = hostLocaleHint || detectSystemUiLocale();
      const stripped = String(sysLocale || '').trim().split(/[.@]/)[0];
      const norm = stripped.toLowerCase().replace(/_/g, '-');
      return norm === 'zh' || /^zh-(?:cn|hans|sg)(?:-|$)/.test(norm);
    }
    return false;
  }

  function readCompiledHostI18nAssets(opts = null) {
    const rtPath = path.join(rootDir, 'vendor', 'host-i18n', 'host-i18n-runtime.js');
    const revPath = path.join(rootDir, 'vendor', 'host-i18n', 'reverse-patterns.js');
    const effectiveLang = 'zh-CN';
    const dictPath = getHostI18nDictionaryPath();
    const dictRel = path.basename(dictPath);
    if (!fs.existsSync(rtPath) || !fs.existsSync(dictPath)) {
      return { minRuntime: '', dictRaw: '', codeHash: '' };
    }
    const hasRev = fs.existsSync(revPath);
    const sig = `${effectiveLang}|${getFileSig(rtPath)}|${hasRev ? getFileSig(revPath) : 'norev'}|${getFileSig(dictPath)}`;
    const cachePath = resolveBundleCachePathOption(opts);
    const curMem = bundleCache.getChannelMemCache('hostI18n');
    if (!cachePath && curMem && curMem.sig === sig && curMem.codeHash) {
      return curMem;
    }
    const fileEntries = [];
    if (hasRev) fileEntries.push({ rel: 'vendor/host-i18n/reverse-patterns.js', fullPath: revPath });
    fileEntries.push({ rel: 'vendor/host-i18n/host-i18n-runtime.js', fullPath: rtPath });
    fileEntries.push({ rel: `vendor/host-i18n/${dictRel}`, fullPath: dictPath });
    return bundleCache.resolveChannelAssetsWithDiskCache({
      channelName: 'hostI18n',
      sig,
      fileEntries,
      extraTag: effectiveLang,
      opts,
      compileFn: () => {
        const minRev = hasRev ? minifySingleSource(fs.readFileSync(revPath, 'utf8'), { allowMemberProps: false }) : '';
        const minRt = minifySingleSource(fs.readFileSync(rtPath, 'utf8'), { allowMemberProps: false });
        const minRuntime = minRev ? `${minRev};\n${minRt}` : minRt;
        const parsedDict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));
        const plainJson = JSON.stringify(parsedDict).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
        const dictRaw =
          Buffer.byteLength(plainJson, 'utf8') > DICT_COMPRESS_THRESHOLD_BYTES
            ? `JSON.parse(${packTextJsExpr(plainJson, 5600)})`
            : plainJson;
        const codeHash = computeHash(`${minRuntime}:${dictRaw}`);
        return { minRuntime, dictRaw, codeHash };
      },
      toCacheEntry: (assets, sourceHash) => ({
        sourceHash,
        codeHash: assets.codeHash,
        minRuntime: assets.minRuntime,
        dictRaw: assets.dictRaw,
        payloadSha256: sha256Text(`${assets.codeHash}\0${assets.minRuntime}\0${assets.dictRaw}`),
        updatedAt: Date.now(),
      }),
      fromCacheEntry: (entry) => ({
        minRuntime: entry.minRuntime,
        dictRaw: entry.dictRaw,
        codeHash: entry.codeHash,
      }),
    });
  }

  // 第四通道独立注入（Host UI 静态外壳 zh-CN 本地化 + off 态反向英文还原）
  function buildHostI18nExpression(config = null, hostLocaleHint = null, opts = null) {
    let resolvedLocaleHint = hostLocaleHint;
    let resolvedOpts = opts;
    if (hostLocaleHint && typeof hostLocaleHint === 'object' && !resolvedOpts) {
      resolvedOpts = hostLocaleHint;
      resolvedLocaleHint = null;
    }
    const cfg = config && typeof config === 'object' ? reconcileConfigAliases(config) : readConfig();
    if (!shouldEnableHostI18n(cfg, resolvedLocaleHint)) {
      return '';
    }
    const { minRuntime, dictRaw, codeHash } = readCompiledHostI18nAssets({
      ...(resolvedOpts || {}),
      config: { ...cfg, language: 'zh-CN' },
      hostLocaleHint: resolvedLocaleHint,
    });
    if (!minRuntime || !dictRaw) {
      return '';
    }
    const mode = cfg.hostLocalization === 'on' ? 'on' : cfg.hostLocalization === 'off' ? 'off' : 'auto';
    const modeJson = serializeJsonForEval(mode);
    const hashJson = serializeJsonForEval(codeHash);

    return `(() => {
  try {
${CHANNEL_MAIN_FRAME_HOST_GUARD}

    let targetMode = ${modeJson};
    try {
      const liveCfg = window.__agPrism?.getState?.()?.cfg;
      if (liveCfg && typeof liveCfg === 'object') {
        if (liveCfg.hostLocalization === 'off') {
          targetMode = 'off';
        } else if (liveCfg.hostLocalization === 'on') {
          targetMode = 'on';
        } else {
          targetMode = 'auto';
          const liveLang = liveCfg.language || liveCfg.lang || '';
          if (liveLang && liveLang !== 'zh-CN' && liveLang !== 'auto') {
            try { window.__agPrismHostI18n?.destroy?.(); document.documentElement?.removeAttribute?.('data-ag-prism-host-i18n'); } catch {}
            return { ok: true, status: 'off', skippedByLiveCfg: true };
          }
          if (!liveLang || liveLang === 'auto') {
            const navLang = String(
              (typeof navigator !== 'undefined' && ((navigator.languages && navigator.languages[0]) || navigator.language)) || ''
            )
              .trim()
              .split(/[.@]/)[0]
              .toLowerCase()
              .replace(/_/g, '-');
            if (navLang && navLang !== 'zh' && !/^zh-(?:cn|hans|sg)(?:-|$)/.test(navLang)) {
              try { window.__agPrismHostI18n?.destroy?.(); document.documentElement?.removeAttribute?.('data-ag-prism-host-i18n'); } catch {}
              return { ok: true, status: 'off', skippedByLiveCfg: true };
            }
          }
        }
      }
    } catch {}

    const targetHash = ${hashJson};
    const mountOrReuse = () => {
      if (needDomMarkerOnReady && !hasDomMarker() && (isPlainHttpLocalhost || !/\\bantigravity\\b/i.test(String(document.title || '')))) {
        return { ok: false, status: 'skipped-non-host' };
      }
      const existing = window.__agPrismHostI18n;
      if (existing && existing.__prismCodeHash === targetHash && typeof existing.getStatus === 'function') {
        const st = existing.getStatus();
        const isHealthyForTarget =
          st &&
          st.mode === targetMode &&
          (targetMode === 'off'
            ? st.status === 'off-enforced' || st.status === 'off-blocked'
            : st.status === 'active' || st.status === 'yielded');
        if (isHealthyForTarget) {
          return { ok: true, reused: true, codeHash: targetHash, ...st };
        }
        if (typeof existing.setMode === 'function') {
          const switched = existing.setMode(targetMode);
          try { (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {}
          return { ok: true, modeSwitched: true, codeHash: targetHash, ...switched };
        }
      }
      try { existing?.destroy?.(); } catch {}

      ${minRuntime};
      const factory = window.__agPrismHostI18nFactory || globalThis.__agPrismHostI18nFactory;
      if (!factory || typeof factory.mountHostI18n !== 'function') {
        return { ok: false, status: 'factory-missing' };
      }
      const inst = factory.mountHostI18n({
        root: window,
        doc: document,
        mode: targetMode,
        dict: ${dictRaw},
      });
      if (inst && typeof inst === 'object') {
        inst.__prismCodeHash = targetHash;
      }
      const cur = inst && typeof inst.getStatus === 'function' ? inst.getStatus() : { status: 'active' };
      try { (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {}
      return { ok: true, codeHash: targetHash, ...cur };
    };

    if (needDomMarkerOnReady && typeof document.addEventListener === 'function') {
      document.addEventListener('DOMContentLoaded', () => { try { mountOrReuse(); } catch {} }, { once: true });
      return { ok: true, status: 'deferred', codeHash: targetHash };
    }
    return mountOrReuse();
  } catch (err) {
    return { ok: false, status: 'error', channel: 'hostI18n', error: String(err && err.message || err).slice(0, 300), stack: String(err && err.stack || '').slice(0, 600) };
  }
  })()`;
  }

  return {
    resolveHostI18nLocale,
    getHostI18nDictionaryPath,
    shouldEnableHostI18n,
    buildHostI18nExpression,
  };
}

module.exports = {
  createI18nChannelBuilders,
};
