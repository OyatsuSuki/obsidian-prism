// Obsidian Prism 通道编排子系统（ChannelOrchestrator：唯一消费 CHANNEL_REGISTRY，封装 12 通道编译态、盘缓存、配置广播、自愈与后端服务）
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { clearCdpRequireCache } from '../platform/repo-sync.cjs';
import { writeFileAtomicSync } from './fs-atomic.mjs';
import { isAutomatedTestRuntime } from './pid-lock.mjs';
import {
  ConfigFingerprintTracker,
  computeConfigFingerprint,
  resetAllChannelCircuits,
  recordChannelSuccess,
  recordChannelSkipped,
} from './session-fsm.mjs';
import {
  CHANNEL_STATIC_SPECS,
  lookupRegistryChannel,
  readCdpTreeSig,
  hasChannelAssetFile,
  resolveChannelTeardown,
  computeChannelHash,
  isSpecEnabledForConfig,
  computeSpecCfgSig,
} from './channel-coordinator.mjs';
import { ChannelServiceManager } from './channel-services.mjs';
import { IsolatedHostI18nCoordinator } from './isolated-host-i18n.mjs';
import {
  ensureChannelBinding,
  removeChannelBinding,
  replaceEntryNewDocScript,
  cleanupChannelOnEntry,
  teardownAllEntryChannelScripts,
  healSingleChannelOnEntry,
  applyAllChannelsToEntry,
  runBroadcastConfigRefresh,
  recordChannelEvalFailure,
} from './channel-sync-engine.mjs';
import { verifyAndHealEntry, verifyAndHealEntryUnlocked } from './session-heal.mjs';

const require = createRequire(import.meta.url);

export class ChannelOrchestrator {
  constructor(deps = {}) {
    this._deps = deps;
    this._rootDir = deps.rootDir || '';
    this._gitRepoDir = deps.gitRepoDir || null;
    this._bundleCachePathOpt = deps.bundleCachePath;

    this.injectExpr = '';
    this.codeHash = '';
    this._channelStore = new Map();
    for (const spec of CHANNEL_STATIC_SPECS) {
      this._channelStore.set(spec.id, { expr: '', hash: '', hashSrc: '', configSig: '' });
    }
    this._cdpFileSig = readCdpTreeSig(this._rootDir);
    this._bundleCacheFlushTimer = null;
    this._clientFileExistsCache = new Map();

    this._configFingerprintTracker = new ConfigFingerprintTracker();
    this._configSeq = 0;
    this._broadcastRunning = false;
    this._broadcastPending = false;
    this._broadcastWaiters = [];
    this._configConvergenceDirty = false;

    this._fileCheckOverrides = new Map();
    this._enabledCheckOverrides = new Map();
    this._readCdpFileSigOverride = null;

    this.services = new ChannelServiceManager({
      rootDir: this._rootDir,
      getCdp: () => this.getCdp(),
      log: (m) => this.log(m),
      omniExecHooks: deps.omniExecHooks || null,
      thoughtService: deps.thoughtService || null,
      wallpaperService: deps.wallpaperService || null,
      suggesterService: deps.suggesterService || null,
      onOmniServerStarted: (srv) => {
        const cdp = this.getCdp();
        if (typeof cdp?.buildOmniClientExpression === 'function') {
          const opts = this.getChannelCacheOpts(true);
          const expr = opts
            ? cdp.buildOmniClientExpression(srv.getServerInfo(), null, opts)
            : cdp.buildOmniClientExpression(srv.getServerInfo());
          this.setChannelExpr('omni', expr);
          if (opts && this.isRunning()) this.scheduleBundleCacheFlush();
        }
      },
    });

    this.isolatedHostI18n = new IsolatedHostI18nCoordinator({
      getCdp: () => this.getCdp(),
    });
  }

  get sessionRegistry() { return this._deps.sessionRegistry; }
  getCdp() { return this._deps.getCdp(); }
  isRunning() { return Boolean(this._deps.isRunning?.()); }
  log(m) { this._deps.log?.(m); }
  redact(t) { return this._deps.redact ? this._deps.redact(t) : String(t || ''); }
  onTelemetryDisabled() { this._deps.onTelemetryDisabled?.(); }
  onConfigRefreshed(cfg) { this._deps.onConfigRefreshed?.(cfg); }
  invokeRebuildBundle(opts) {
    if (typeof this._deps.invokeRebuildBundle === 'function') return this._deps.invokeRebuildBundle(opts);
    return this.rebuildBundle(opts);
  }

  setRootDir(dir) {
    this._rootDir = dir;
    this.services.setRootDir(dir);
    this._clientFileExistsCache?.clear?.();
  }

  getRegisteredChannel(id) {
    return lookupRegistryChannel(this.getCdp(), id);
  }

  _getSlot(id) {
    let slot = this._channelStore.get(id);
    if (!slot) {
      slot = { expr: '', hash: '', hashSrc: '', configSig: '' };
      this._channelStore.set(id, slot);
    }
    return slot;
  }

  getChannelExpr(id) {
    return this._getSlot(id).expr;
  }

  setChannelExpr(id, expr, details = null) {
    const next = typeof expr === 'string' ? expr : expr === null || expr === undefined ? '' : expr;
    const spec = this.getRegisteredChannel(id);
    const slot = this._getSlot(id);
    slot.expr = next;
    slot.hashSrc = '';
    slot.hash = computeChannelHash(spec, details || next);
    slot.configSig = details?.configSig || '';
    return next;
  }

  getChannelHash(id) {
    return this._getSlot(id).hash;
  }

  setChannelHash(id, hash) {
    this._getSlot(id).hash = String(hash || '');
  }

  getChannelHashSource(id) {
    const slot = this._getSlot(id);
    return slot.hashSrc || slot.expr || '';
  }

  setChannelHashSource(id, src) {
    const slot = this._getSlot(id);
    const next = String(src || '');
    slot.hashSrc = next === slot.expr ? '' : next;
  }

  getChannelExprHash(specOrId, exprOverride = undefined) {
    const spec = typeof specOrId === 'string' ? this.getRegisteredChannel(specOrId) : specOrId;
    if (!spec) return '';
    const slot = this._getSlot(spec.id);
    const str = typeof exprOverride === 'string' ? exprOverride : typeof slot.expr === 'string' ? slot.expr : '';
    if (!str) return '';
    if (slot.hash && (str === slot.expr || str === slot.hashSrc)) return slot.hash;
    const hash = computeChannelHash(spec, str);
    if (str === slot.expr) {
      slot.hashSrc = '';
      slot.hash = hash;
    }
    return hash;
  }

  getChannelCfgSig(specOrId, cfgOverride = null, exprOverride = undefined) {
    const spec = typeof specOrId === 'string' ? this.getRegisteredChannel(specOrId) : specOrId;
    if (!spec) return '';
    const cdp = this.getCdp();
    const cfg = cfgOverride || (typeof cdp?.readConfig === 'function' ? cdp.readConfig() : {}) || {};
    if (spec.id === 'thought' && !this.isChannelEnabled(spec, cfg)) return '';
    const hash = spec.hashMode !== 'none' ? this.getChannelExprHash(spec, exprOverride) : '';
    return computeSpecCfgSig(spec, cfg, hash);
  }

  getChannelCleanupExpression(specOrId) {
    return resolveChannelTeardown(this.getCdp(), specOrId);
  }

  readCdpTreeSig() {
    return readCdpTreeSig(this._rootDir);
  }

  readCdpFileSig() {
    if (typeof this._readCdpFileSigOverride === 'function') return this._readCdpFileSigOverride();
    const ov = this._deps.getMethodOverride?.('_readCdpFileSig');
    if (ov) return ov();
    return this.readCdpTreeSig();
  }

  isGitSourceDir(dirPath) {
    if (!dirPath) return false;
    try {
      const resolved = path.resolve(dirPath);
      if (this._gitRepoDir && resolved.toLowerCase() === this._gitRepoDir.toLowerCase()) return true;
      if (fs.existsSync(path.join(resolved, '.git'))) return true;
    } catch {}
    return false;
  }

  isWritableCacheDir(dirPath) {
    if (!dirPath) return false;
    try {
      const st = fs.lstatSync(dirPath);
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
      fs.accessSync(dirPath, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }

  resolveBundleCachePath() {
    if (this._bundleCachePathOpt === false || this._bundleCachePathOpt === null) return null;
    if (typeof this._bundleCachePathOpt === 'string') {
      const trimmed = this._bundleCachePathOpt.trim();
      return trimmed ? path.resolve(trimmed) : null;
    }
    const envRaw = process.env.AG_PRISM_BUNDLE_CACHE_PATH;
    if (typeof envRaw === 'string' && envRaw.trim()) {
      const trimmed = envRaw.trim();
      if (/^(?:0|off|false|none)$/i.test(trimmed)) return null;
      return path.resolve(trimmed);
    }
    const cdp = this.getCdp();
    const cacheFileName =
      typeof cdp?.BUNDLE_CACHE_FILENAME === 'string' && cdp.BUNDLE_CACHE_FILENAME
        ? cdp.BUNDLE_CACHE_FILENAME
        : '.bundle-cache.json';

    if (!this.isGitSourceDir(this._rootDir) && this.isWritableCacheDir(this._rootDir)) {
      return path.join(this._rootDir, cacheFileName);
    }
    if (isAutomatedTestRuntime()) return null;
    try {
      const stateDir = this._deps.resolveTelemetryDataDir?.();
      if (stateDir && this.isWritableCacheDir(stateDir)) {
        return path.join(stateDir, cacheFileName);
      }
    } catch {}
    return null;
  }

  scheduleBundleCacheFlush() {
    if (this._bundleCacheFlushTimer) {
      clearTimeout(this._bundleCacheFlushTimer);
      this._bundleCacheFlushTimer = null;
    }
    this._bundleCacheFlushTimer = setTimeout(() => {
      this._bundleCacheFlushTimer = null;
      if (!this.isRunning()) return;
      try {
        this.getCdp()?.flushPendingBundleCache?.();
      } catch {}
    }, 350);
    if (this._bundleCacheFlushTimer && typeof this._bundleCacheFlushTimer.unref === 'function') {
      this._bundleCacheFlushTimer.unref();
    }
  }

  clearFlushTimer() {
    if (this._bundleCacheFlushTimer) {
      clearTimeout(this._bundleCacheFlushTimer);
      this._bundleCacheFlushTimer = null;
    }
  }

  getChannelCacheOpts(deferCacheWrite = true) {
    const cachePath = this.resolveBundleCachePath();
    if (!cachePath) return null;
    return deferCacheWrite ? { cachePath, deferCacheWrite: true } : { cachePath };
  }

  hasChannelFile(specOrId, { bypassCache = false } = {}) {
    const id = typeof specOrId === 'string' ? specOrId : specOrId?.id || '';
    if (this._fileCheckOverrides.has(id)) return Boolean(this._fileCheckOverrides.get(id)());
    const cap = id ? id[0].toUpperCase() + id.slice(1) : '';
    const ov =
      this._deps.getMethodOverride?.(`_has${cap}ClientFile`) ||
      this._deps.getMethodOverride?.(`_has${cap}File`);
    if (ov) return Boolean(ov());
    if (!bypassCache && this._clientFileExistsCache instanceof Map && this._clientFileExistsCache.has(id)) {
      return this._clientFileExistsCache.get(id);
    }
    const exists = hasChannelAssetFile(this._rootDir, this.getCdp(), id);
    if (this._clientFileExistsCache instanceof Map) {
      this._clientFileExistsCache.set(id, exists);
    }
    return exists;
  }

  isChannelEnabled(specOrId, cfgOverride = null) {
    const spec = typeof specOrId === 'string' ? this.getRegisteredChannel(specOrId) : specOrId;
    if (!spec) return false;
    if (this._enabledCheckOverrides.has(spec.id)) return Boolean(this._enabledCheckOverrides.get(spec.id)(cfgOverride));
    const cap = spec.id ? spec.id[0].toUpperCase() + spec.id.slice(1) : '';
    const ov = this._deps.getMethodOverride?.(`_is${cap}Enabled`);
    if (ov) return Boolean(ov(cfgOverride));
    const cdp = this.getCdp();
    const cfg = cfgOverride || (typeof cdp?.readConfig === 'function' ? cdp.readConfig() : null);
    return isSpecEnabledForConfig(cdp, spec, cfg);
  }

  buildChannelExpr(specOrId, cfgOverride = null, cacheOpts = undefined) {
    const spec = typeof specOrId === 'string' ? this.getRegisteredChannel(specOrId) : specOrId;
    if (!spec) return '';
    const id = spec.id;
    const cdp = this.getCdp();
    const hasReadConfig = typeof cdp?.readConfig === 'function';
    const cfg = cfgOverride || (hasReadConfig ? cdp.readConfig() : null);
    const buildFnName = spec.fields?.cdpBuildFn;
    const reg = this.getRegisteredChannel(id);
    const cdpBuildFn = buildFnName && typeof cdp?.[buildFnName] === 'function' ? cdp[buildFnName] : null;
    const buildFn = cdpBuildFn || (typeof reg?.build === 'function' ? reg.build : null);

    if (id === 'omni') {
      if (typeof cdp?.buildOmniClientExpression !== 'function' || !this.isChannelEnabled(spec, cfg)) {
        return this.setChannelExpr('omni', '');
      }
      const meta = this.services.omniServer && this.services.omniServer.running ? this.services.omniServer.getServerInfo() : null;
      const opts = cacheOpts !== undefined ? cacheOpts : this.getChannelCacheOpts(true);
      const expr = opts ? buildFn(meta, null, opts) : buildFn(meta);
      if (cacheOpts === undefined && opts && this.isRunning()) this.scheduleBundleCacheFlush();
      return this.setChannelExpr('omni', expr);
    }

    if (id === 'hostI18n') {
      if (typeof cdp?.buildHostI18nExpression !== 'function' || !this.isChannelEnabled(spec, cfg)) {
        return this.setChannelExpr('hostI18n', '');
      }
      const opts = cacheOpts !== undefined ? cacheOpts : this.getChannelCacheOpts(true);
      const expr = opts ? buildFn(cfg, null, opts) : buildFn(cfg);
      if (cacheOpts === undefined && opts && this.isRunning()) this.scheduleBundleCacheFlush();
      return this.setChannelExpr('hostI18n', expr);
    }

    if (typeof cdpBuildFn !== 'function') {
      return this.setChannelExpr(id, '');
    }
    const isAlwaysOnTrackable = Boolean(spec.tracksSkippedNonHost && !spec.fields?.cdpShouldFn);
    const needFileGuard = !isAlwaysOnTrackable && id !== 'thought';
    if ((!isAlwaysOnTrackable && !this.isChannelEnabled(spec, cfg)) || (needFileGuard && !this.hasChannelFile(spec))) {
      return this.setChannelExpr(id, '');
    }

    let opts = cacheOpts !== undefined ? cacheOpts : this.getChannelCacheOpts(true);
    if (id === 'wallpaper' && opts && typeof opts === 'object' && Object.prototype.hasOwnProperty.call(opts, 'initialWallpaperConfig')) {
      const { initialWallpaperConfig: _stripped, ...rest } = opts;
      opts = Object.keys(rest).length > 0 ? rest : undefined;
    }
    const details = reg?.build === cdpBuildFn ? reg.buildDetailed?.(cfg, opts) : null;
    const expr = details?.expr ?? (opts ? cdpBuildFn(cfg, opts) : cdpBuildFn(cfg));
    if (cacheOpts === undefined && opts && this.isRunning()) this.scheduleBundleCacheFlush();
    return this.setChannelExpr(id, expr, details);
  }

  channelConfigChanged(spec, cfg) {
    const { configSig, hash } = this._getSlot(spec.id);
    return Boolean(configSig && cfg && configSig !== computeSpecCfgSig(spec, cfg, hash));
  }

  ensureChannelExpr(specOrId, cfgOverride = null, cacheOpts = undefined) {
    const spec = typeof specOrId === 'string' ? this.getRegisteredChannel(specOrId) : specOrId;
    if (!spec) return '';
    const existing = this.getChannelExpr(spec.id);
    if (existing && !this.channelConfigChanged(spec, cfgOverride)) return existing;
    return this.buildChannelExpr(spec, cfgOverride, cacheOpts);
  }

  ensureSettingsExpr(cacheOpts = undefined) {
    const existing = this.getChannelExpr('settings');
    if (existing) return existing;
    const cdp = this.getCdp();
    if (typeof cdp?.buildSettingsChannelExpression !== 'function') return '';
    const opts = cacheOpts !== undefined ? cacheOpts : this.getChannelCacheOpts(true);
    const expr = opts ? cdp.buildSettingsChannelExpression(null, opts) : cdp.buildSettingsChannelExpression();
    if (cacheOpts === undefined && opts && this.isRunning()) this.scheduleBundleCacheFlush();
    return this.setChannelExpr('settings', typeof expr === 'string' ? expr : '');
  }

  rebuildBundle({ forceReloadCdp = false, deferDiskCacheWrite = false } = {}) {
    this._clientFileExistsCache?.clear?.();
    const cdpPath = path.join(this._rootDir, 'cdp.js');
    const nextSig = this.readCdpFileSig();
    if (forceReloadCdp || !this.getCdp() || (nextSig && nextSig !== this._cdpFileSig)) {
      this.clearFlushTimer();
      try {
        clearCdpRequireCache(this._rootDir);
      } catch {}
      const freshCdp = require(cdpPath);
      this._deps.setCdp?.(freshCdp);
      this._cdpFileSig = nextSig;
      try {
        this._deps.onCdpReloaded?.(freshCdp);
      } catch {}
    }

    const cdp = this.getCdp();
    const hasReadConfig = typeof cdp?.readConfig === 'function';
    const cfg = hasReadConfig ? cdp.readConfig() : null;
    if (cfg && this._configFingerprintTracker) {
      this._configFingerprintTracker.recordApplied(cfg);
    }

    const bundleCachePath = this.resolveBundleCachePath();
    const canBatchFlush = Boolean(bundleCachePath && typeof cdp?.flushPendingBundleCache === 'function');
    const useDeferWrite = Boolean(deferDiskCacheWrite || canBatchFlush);
    const cacheOpts = bundleCachePath
      ? useDeferWrite
        ? { cachePath: bundleCachePath, deferCacheWrite: true }
        : { cachePath: bundleCachePath }
      : null;

    const batchStats = cacheOpts && typeof cdp.beginStatEpoch === 'function' && typeof cdp.endStatEpoch === 'function';
    if (batchStats) cdp.beginStatEpoch();
    try {
      this.injectExpr = cacheOpts ? cdp.buildInjectExpression(cfg || undefined, cacheOpts) : cdp.buildInjectExpression(cfg || undefined);
      const m = typeof this.injectExpr === 'string' ? this.injectExpr.match(/"codeHash":"([^"]+)"/) : null;
      this.codeHash = m ? m[1] : '';

      // 表驱动统一预编译全部 precompileOnBoot 通道，按需通道（settings）清空延后编译
      for (const spec of CHANNEL_STATIC_SPECS) {
        if (!spec.precompileOnBoot) {
          this.setChannelExpr(spec.id, '');
          continue;
        }
        this.buildChannelExpr(spec, cfg, cacheOpts);
      }
    } finally {
      if (batchStats) cdp.endStatEpoch();
    }

    if (bundleCachePath) {
      if (deferDiskCacheWrite) {
        this.scheduleBundleCacheFlush();
      } else if (canBatchFlush) {
        try {
          cdp.flushPendingBundleCache();
        } catch {}
      }
    }
    return this.injectExpr;
  }

  resolveWatchedConfigPath() {
    const cdp = this.getCdp();
    return typeof cdp?.CONFIG_PATH === 'string' && cdp.CONFIG_PATH
      ? path.resolve(cdp.CONFIG_PATH)
      : path.join(this._rootDir, 'config.json');
  }

  syncConfigFingerprintFromDisk(configPath = null) {
    const targetPath = configPath || this.resolveWatchedConfigPath();
    try {
      if (fs.existsSync(targetPath)) {
        const raw = fs.readFileSync(targetPath, 'utf8');
        if (raw && raw.trim()) return this._configFingerprintTracker.recordApplied(raw) || '';
      }
    } catch {}
    try {
      const cfg = this.getCdp()?.readConfig?.();
      if (cfg && typeof cfg === 'object') return this._configFingerprintTracker.recordApplied(cfg) || '';
    } catch {}
    return '';
  }

  isWatchedConfigUnchangedPeek(configPath = null) {
    const targetPath = configPath || this.resolveWatchedConfigPath();
    try {
      const raw = fs.readFileSync(targetPath, 'utf8');
      if (!raw || !raw.trim()) return false;
      const hash = computeConfigFingerprint(raw);
      const last = this._configFingerprintTracker.getLastHash() || '';
      return Boolean(hash && last && hash === last);
    } catch {
      return false;
    }
  }

  async handleWatchedConfigChange(configPath = null) {
    const targetPath = configPath || this.resolveWatchedConfigPath();
    let raw = '';
    try {
      raw = fs.readFileSync(targetPath, 'utf8');
    } catch {
      return { applied: false, reason: 'read-failed' };
    }
    const res = this._configFingerprintTracker.checkExternalChange(raw);
    if (!res.changed) return { applied: false, reason: 'fingerprint-unchanged', hash: res.hash };
    this.getCdp()?.invalidateConfigCache?.();
    this._configSeq += 1;
    for (const entry of this.sessionRegistry.sessions.values()) {
      resetAllChannelCircuits(entry);
    }
    await (typeof this._deps.invokeBroadcastConfigRefresh === 'function'
      ? this._deps.invokeBroadcastConfigRefresh()
      : this.broadcastConfigRefresh());
    return { applied: true, hash: res.hash, configSeq: this._configSeq };
  }

  updateConfigBatch(entriesObj) {
    if (!entriesObj || typeof entriesObj !== 'object' || Array.isArray(entriesObj)) return false;
    const cdp = this.getCdp();
    const validPatch = {};
    let count = 0;
    for (const [k, v] of Object.entries(entriesObj)) {
      if (cdp.validateConfigEntry(k, v)) {
        validPatch[k] = v;
        count += 1;
      }
    }
    if (count === 0) return false;
    const cfgPath = path.join(this._rootDir, 'config.json');
    const current = cdp.readConfig({ strict: true });
    const expandedPatch = typeof cdp.reconcileConfigAliases === 'function' ? cdp.reconcileConfigAliases(validPatch) : validPatch;
    const next = { ...current, ...expandedPatch };
    writeFileAtomicSync(cfgPath, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    this._configFingerprintTracker.recordSelfWrite(next);
    cdp?.invalidateConfigCache?.();
    if (
      Object.prototype.hasOwnProperty.call(expandedPatch, 'autoArchiveOnExit') ||
      Object.prototype.hasOwnProperty.call(expandedPatch, 'storageGuard')
    ) {
      this._deps.onAutoArchiveSettingChanged?.();
    }
    this._configSeq += 1;
    for (const entry of this.sessionRegistry.sessions.values()) {
      resetAllChannelCircuits(entry);
    }
    return true;
  }

  updateConfigSetting(key, value) {
    return this.updateConfigBatch({ [key]: value });
  }

  async deliverSettingsChannelToEntry(entry, executionContextId = null) {
    if (!entry || entry.session.closed || entry._settingsChannelInFlight) return false;
    const expr = this.ensureSettingsExpr();
    if (!expr) return false;
    entry._settingsChannelInFlight = true;
    try {
      const evalParams = { expression: expr, returnByValue: true };
      if (typeof executionContextId === 'number' && executionContextId > 0) evalParams.contextId = executionContextId;
      let caughtErr = null;
      const res = await entry.session.send('Runtime.evaluate', evalParams, 5000).catch((err) => {
        caughtErr = err;
        return null;
      });
      const val = res?.result?.value;
      if (val?.ok) {
        entry.settingsChannelDelivered = true;
        recordChannelSuccess(entry, 'settings', { codeHash: this.getChannelExprHash('settings', expr) });
        return true;
      }
      const errObj = caughtErr
        ? { ok: false, status: 'eval-error', error: String(caughtErr.message || caughtErr).slice(0, 300), stack: String(caughtErr.stack || '').slice(0, 600) }
        : res?.exceptionDetails
          ? { ok: false, status: 'eval-error', error: String(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'exception').slice(0, 300) }
          : val;
      recordChannelEvalFailure(this, entry, 'settings', errObj, { stage: 'apply' });
      return false;
    } finally {
      entry._settingsChannelInFlight = false;
    }
  }

  async deliverHomeStudioChannelToEntry(entry, executionContextId = null) {
    if (!entry || entry.session.closed || entry._homeStudioChannelInFlight) return false;
    const cdp = this.getCdp();
    const cfgNow = typeof cdp?.readConfig === 'function' ? cdp.readConfig() : null;
    const spec = this.getRegisteredChannel('homeStudio');
    if (!this.hasChannelFile(spec) || !this.isChannelEnabled(spec, cfgNow)) return false;
    const expr = this.ensureChannelExpr(spec, cfgNow);
    if (!expr) return false;
    const hsHash = this.getChannelExprHash(spec, expr);
    const hsSig = this.getChannelCfgSig(spec, cfgNow, expr);
    entry._homeStudioChannelInFlight = true;
    try {
      if (!entry.homeStudioScriptId || entry.lastHomeStudioScriptSig !== hsSig) {
        const id = await replaceEntryNewDocScript(entry, 'homeStudioScriptId', expr);
        if (id) entry.lastHomeStudioScriptSig = hsSig;
      }
      const evalParams = { expression: expr, returnByValue: true };
      if (typeof executionContextId === 'number' && executionContextId > 0) evalParams.contextId = executionContextId;
      let caughtErr = null;
      const res = await entry.session.send('Runtime.evaluate', evalParams, 5000).catch((err) => {
        caughtErr = err;
        return null;
      });
      const val = res?.result?.value;
      if (val?.ok) {
        entry.homeStudioMounted = !val.skippedByLiveCfg;
        entry.lastHomeStudioSig = hsSig;
        if (val.skippedByLiveCfg) recordChannelSkipped(entry, 'homeStudio', { codeHash: hsHash });
        else recordChannelSuccess(entry, 'homeStudio', { codeHash: hsHash, scriptId: entry.homeStudioScriptId });
        return true;
      }
      const errObj = caughtErr
        ? { ok: false, status: 'eval-error', error: String(caughtErr.message || caughtErr).slice(0, 300), stack: String(caughtErr.stack || '').slice(0, 600) }
        : res?.exceptionDetails
          ? { ok: false, status: 'eval-error', error: String(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'exception').slice(0, 300) }
          : val;
      recordChannelEvalFailure(this, entry, 'homeStudio', errObj, { stage: 'apply' });
      return false;
    } finally {
      entry._homeStudioChannelInFlight = false;
    }
  }

  ensureBinding(entry, channelId, timeoutMs = 2600, force = false) { return ensureChannelBinding(this, entry, channelId, timeoutMs, force); }
  removeBinding(entry, channelId, timeoutMs = 2000) { return removeChannelBinding(this, entry, channelId, timeoutMs); }
  replaceEntryNewDocScript(entry, prop, source) { return replaceEntryNewDocScript(entry, prop, source); }
  cleanupChannelOnEntry(entry, spec, opts) { return cleanupChannelOnEntry(this, entry, spec, opts); }
  healSingleChannelOnEntry(entry, spec, cfg, probe, opts) { return healSingleChannelOnEntry(this, entry, spec, cfg, probe, opts); }
  async syncChannelOnEntry(id, entry, cfgOverride = null, { runCleanup = true } = {}) {
    const spec = this.getRegisteredChannel(id);
    if (!spec || !entry || entry.session?.closed) return;
    const cdp = this.getCdp();
    const cfg = cfgOverride || (typeof cdp?.readConfig === 'function' ? cdp.readConfig() : null);
    if (!this.isChannelEnabled(spec, cfg) || !this.hasChannelFile(spec)) {
      if (runCleanup) await cleanupChannelOnEntry(this, entry, spec);
      return;
    }
    await healSingleChannelOnEntry(this, entry, spec, cfg, null, { forceEval: true });
  }
  teardownAllEntryChannelScripts(entry, session, opts) { return teardownAllEntryChannelScripts(this, entry, session, opts); }
  applyToEntry(entry) { return applyAllChannelsToEntry(this, entry); }
  broadcastConfigRefresh() { return runBroadcastConfigRefresh(this); }
  verifyAndHealEntry(entry, force = false) { return verifyAndHealEntry(this, entry, force); }
  verifyAndHealEntryUnlocked(entry, force = false) { return verifyAndHealEntryUnlocked(this, entry, force); }

  ensureOmniServer() { return typeof this._deps.ensureOmniServer === 'function' ? this._deps.ensureOmniServer() : this.services.ensureOmniServer(); }
  ensureThoughtService() { return this.services.ensureThoughtService(); }
  ensureWallpaperService() { return this.services.ensureWallpaperService(); }
  ensureSuggesterService() { return this.services.ensureSuggesterService(); }
}
