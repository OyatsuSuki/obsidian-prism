// Obsidian Prism 全 12 通道表驱动挂载、3 级关键路径流水线、配置广播收敛与拆卸引擎（消费 CHANNEL_REGISTRY）
import { OMNI_BINDING } from '../../vendor/omni-viewer/omni-server.mjs';
import {
  THOUGHT_BINDING,
  INLINE_DIFF_BINDING,
  WALLPAPER_BINDING,
  SUGGESTER_BINDING,
} from './constants.mjs';
import {
  ENTRY_FSM_STATES,
  ensureEntryFsm,
  transitionEntryState,
  recordEntryCh1Outcome,
  resetAllChannelCircuits,
  recordChannelSuccess,
  recordChannelSkipped,
  recordChannelOff,
  recordChannelFailure,
} from './session-fsm.mjs';
import { CHANNEL_STATIC_SPECS } from './channel-coordinator.mjs';

const BINDING_BY_CHANNEL = Object.freeze({
  omni: { name: () => OMNI_BINDING, addedField: 'omniBindingAdded' },
  thought: { name: () => THOUGHT_BINDING, addedField: 'thoughtBindingAdded' },
  inlineDiff: { name: () => INLINE_DIFF_BINDING, addedField: 'inlineDiffBindingAdded' },
  wallpaper: { name: (cdp) => cdp?.WALLPAPER_BINDING || WALLPAPER_BINDING, addedField: 'wallpaperBindingAdded' },
  suggester: { name: (cdp) => cdp?.SUGGESTER_BINDING || SUGGESTER_BINDING, addedField: 'suggesterBindingAdded' },
});

const PERSISTENT_SPECS = Object.freeze(
  CHANNEL_STATIC_SPECS.filter((s) => s.injectMode === 'main-page-persistent').sort((a, b) => a.order - b.order)
);

function isTier2PipelineSpec(spec) {
  return spec.tier === 'core' || spec.tier === 'i18n' || spec.id === 'telemetry' || spec.id === 'homeStudio';
}

function isAlwaysOnTrackable(spec) {
  return Boolean(spec?.tracksSkippedNonHost && !spec?.fields?.cdpShouldFn);
}

function isPersistentChannelEnabled(orch, spec, cfg) {
  if (isAlwaysOnTrackable(spec)) return true;
  const id = spec.id;
  return (
    orch.isChannelEnabled(spec, cfg) &&
    (id === 'omni' || id === 'hostI18n' || id === 'thought' || orch.hasChannelFile(spec))
  );
}

export function evalFireAndForgetSafe(session, expr, timeoutMs = 0, executionContextId = null) {
  if (!session || session.closed || !expr) return Promise.resolve();
  let trimmed = String(expr).trim();
  while (trimmed.endsWith(';')) trimmed = trimmed.slice(0, -1).trimEnd();
  const expression = `${trimmed};void 0`;
  const hasCtx = typeof executionContextId === 'number' && executionContextId > 0;
  const hasOwnEval = Object.prototype.hasOwnProperty.call(session, 'evaluate') && typeof session.evaluate === 'function';
  if (typeof session.send === 'function' && (hasCtx || !hasOwnEval || Boolean(session.parent))) {
    const params = { expression, returnByValue: false, awaitPromise: false };
    if (hasCtx) params.contextId = executionContextId;
    const p = timeoutMs > 0 ? session.send('Runtime.evaluate', params, timeoutMs) : session.send('Runtime.evaluate', params);
    return p.catch(() => {});
  }
  if (typeof session.evaluate === 'function') {
    const p = timeoutMs > 0 ? session.evaluate(expr, false, timeoutMs) : session.evaluate(expr);
    return p.catch(() => {});
  }
  return Promise.resolve();
}

function buildEffectiveCleanupExpr(orch, spec) {
  return orch.getChannelCleanupExpression(spec);
}

function resetEntryChannelState(entry, spec, markSkipped = false) {
  const f = spec.fields;
  if (f.mountedField) entry[f.mountedField] = false;
  if (f.sigField) entry[f.sigField] = '';
  if (f.scriptSigField) entry[f.scriptSigField] = '';
  if (f.skippedField) entry[f.skippedField] = Boolean(markSkipped);
  if (spec.id === 'hostI18n') entry.hostI18nSkippedByLiveCfg = false;
  recordChannelOff(entry, spec.id);
}

export async function evalChannelExpressionSafe(session, expr, timeoutMs) {
  try {
    return timeoutMs > 0 ? await session.evaluate(expr, false, timeoutMs) : await session.evaluate(expr);
  } catch (err) {
    return {
      ok: false,
      status: 'eval-error',
      error: String(err && err.message ? err.message : err || 'evaluate-threw').slice(0, 300),
      stack: String(err && err.stack ? err.stack : '').slice(0, 600),
    };
  }
}

export function extractChannelFailureDetail(evalRes) {
  if (!evalRes || typeof evalRes !== 'object') {
    return { error: 'empty-eval-result', stack: '', hasCrashDetail: false };
  }
  const errStr = typeof evalRes.error === 'string' && evalRes.error.trim() ? evalRes.error.trim() : '';
  const statusStr = typeof evalRes.status === 'string' && evalRes.status.trim() ? evalRes.status.trim() : '';
  const stackStr = typeof evalRes.stack === 'string' && evalRes.stack.trim() ? evalRes.stack.trim() : '';
  return {
    error: errStr || statusStr || 'channel-eval-failed',
    stack: stackStr,
    hasCrashDetail: Boolean(errStr || statusStr === 'error' || statusStr === 'eval-error'),
  };
}

export function recordChannelEvalFailure(orch, entry, channelId, evalRes, { now = Date.now(), stage = '' } = {}) {
  const detail = extractChannelFailureDetail(evalRes);
  const redactedErr = typeof orch?.redact === 'function' ? orch.redact(detail.error) : detail.error;
  const st = recordChannelFailure(entry, channelId, { now, error: redactedErr, stage });
  if (detail.hasCrashDetail && typeof orch?.log === 'function') {
    const stackPreview = detail.stack
      ? ` | ${String(typeof orch.redact === 'function' ? orch.redact(detail.stack) : detail.stack).replace(/[\r\n]+/g, ' ').slice(0, 220)}`
      : '';
    orch.log(`[!] Channel "${channelId}" failed [${stage || 'unknown'}] (fails=${st?.failCount || 1}): ${st?.lastError || redactedErr}${stackPreview}`);
  }
  return st;
}

export async function ensureChannelBinding(orch, entry, channelId, timeoutMs = 2600, force = false) {
  const meta = BINDING_BY_CHANNEL[channelId];
  if (!meta || !entry || entry.session.closed) return false;
  if (meta.addedField && !force && entry[meta.addedField]) return true;
  const bindingName = meta.name(orch.getCdp());
  if (!bindingName) return false;
  const ok = await entry.session.send('Runtime.addBinding', { name: bindingName }, timeoutMs).then(() => true).catch(() => false);
  if (ok && meta.addedField) entry[meta.addedField] = true;
  return ok;
}

export async function removeChannelBinding(orch, entry, channelId, timeoutMs = 2000) {
  const meta = BINDING_BY_CHANNEL[channelId];
  if (!meta || !entry || entry.session.closed) return;
  const bindingName = meta.name(orch.getCdp());
  if (bindingName) {
    await entry.session.send('Runtime.removeBinding', { name: bindingName }, timeoutMs).catch(() => {});
  }
  if (meta.addedField) entry[meta.addedField] = false;
}

export async function replaceEntryNewDocScript(entry, scriptProp, source, sessionOverride = null) {
  const session = sessionOverride || entry?.session;
  if (!entry || !scriptProp) return null;
  if (!entry._newDocLocks) entry._newDocLocks = new Map();
  const prev = entry._newDocLocks.get(scriptProp) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  entry._newDocLocks.set(scriptProp, gate);
  await prev;
  try {
    if (entry[scriptProp] && session && !session.closed) {
      await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: entry[scriptProp] }).catch(() => {});
    }
    entry[scriptProp] = null;
    if (!source || !session || session.closed) return null;
    const addRes = await session.send('Page.addScriptToEvaluateOnNewDocument', { source }).catch(() => null);
    if (addRes && addRes.identifier) {
      entry[scriptProp] = addRes.identifier;
      return addRes.identifier;
    }
    return null;
  } finally {
    if (entry._newDocLocks.get(scriptProp) === gate) entry._newDocLocks.delete(scriptProp);
    release();
  }
}

export async function syncPersistentNewDocScript(entry, enabled, source, scriptProp, sigProp, targetSig) {
  if (!scriptProp) return;
  if (!enabled || !source) {
    if (entry[scriptProp]) {
      await replaceEntryNewDocScript(entry, scriptProp, '');
    }
    if (sigProp) entry[sigProp] = '';
    return;
  }
  if (!entry.session.closed && (!entry[scriptProp] || (sigProp && entry[sigProp] !== targetSig))) {
    const id = await replaceEntryNewDocScript(entry, scriptProp, source);
    if (id && sigProp) entry[sigProp] = targetSig;
  }
}

export async function recordTrackableSkipOutcome(orch, entry, spec, evalRes, hash, now = Date.now(), stage = 'apply') {
  const f = spec.fields;
  const isSkipped = Boolean(evalRes && typeof evalRes.status === 'string' && evalRes.status.startsWith('skipped-'));
  if (evalRes && evalRes.ok) {
    if (spec.respectSkippedByLiveCfg && evalRes.skippedByLiveCfg) {
      entry[f.mountedField] = false;
      if (f.skippedField) entry[f.skippedField] = false;
      entry[f.sigField] = hash;
      recordChannelSkipped(entry, spec.id, { codeHash: hash });
    } else {
      entry[f.mountedField] = true;
      if (f.skippedField) entry[f.skippedField] = false;
      entry[f.sigField] = hash;
      recordChannelSuccess(entry, spec.id, { codeHash: hash, scriptId: entry[f.scriptField] });
    }
  } else if (isSkipped) {
    entry[f.mountedField] = false;
    if (f.skippedField) entry[f.skippedField] = true;
    entry[f.sigField] = hash;
    recordChannelSkipped(entry, spec.id, { codeHash: hash });
    if (evalRes.status === 'skipped-non-host') await removeChannelBinding(orch, entry, spec.id);
  } else {
    entry[f.mountedField] = false;
    if (f.skippedField) entry[f.skippedField] = false;
    entry[f.sigField] = '';
    recordChannelEvalFailure(orch, entry, spec.id, evalRes, { now, stage });
  }
}

async function recordPersistentEvalOutcome(orch, entry, spec, evalRes, { chHash, chSig, scriptId, stage, now = Date.now(), resetThoughtOnFail = false }) {
  const id = spec.id;
  const f = spec.fields;
  if (spec.tracksSkippedNonHost) {
    await recordTrackableSkipOutcome(orch, entry, spec, evalRes, chHash, now, stage);
  } else if (id === 'omni') {
    if (evalRes && evalRes.ok !== false) recordChannelSuccess(entry, 'omni', { scriptId });
    else recordChannelEvalFailure(orch, entry, 'omni', evalRes, { now, stage });
  } else if (id === 'hostI18n') {
    if (evalRes?.skippedByLiveCfg) {
      entry.hostI18nMounted = false;
      entry.hostI18nSkippedByLiveCfg = true;
      entry.lastHostI18nSig = chSig;
      recordChannelSkipped(entry, 'hostI18n', { codeHash: chSig });
    } else if (evalRes && evalRes.ok) {
      entry.hostI18nMounted = true;
      entry.hostI18nSkippedByLiveCfg = false;
      entry.lastHostI18nSig = chSig;
      recordChannelSuccess(entry, 'hostI18n', { codeHash: chSig, scriptId });
    } else {
      recordChannelEvalFailure(orch, entry, 'hostI18n', evalRes, { now, stage });
    }
  } else if (evalRes && evalRes.ok) {
    if (spec.respectSkippedByLiveCfg && evalRes.skippedByLiveCfg) {
      entry[f.mountedField] = false;
      if (f.sigField) entry[f.sigField] = chSig;
      recordChannelSkipped(entry, id, { codeHash: chHash || chSig });
    } else {
      if (f.mountedField) entry[f.mountedField] = true;
      if (f.sigField) entry[f.sigField] = chSig;
      recordChannelSuccess(entry, id, { codeHash: chHash || chSig, scriptId });
    }
  } else {
    if (id === 'thought' && resetThoughtOnFail) {
      entry.thoughtMounted = false;
      entry.lastThoughtSig = '';
    }
    recordChannelEvalFailure(orch, entry, id, evalRes, { now, stage });
  }
}

export async function cleanupChannelOnEntry(orch, entry, spec, { timeoutMs = 3500 } = {}) {
  if (!entry || !spec) return;
  const f = spec.fields;
  if (f.scriptField) await replaceEntryNewDocScript(entry, f.scriptField, '');
  if (spec.id === 'wallpaper' || spec.id === 'suggester') {
    await removeChannelBinding(orch, entry, spec.id);
  }
  if (!entry.session.closed) {
    const cleanupExpr = buildEffectiveCleanupExpr(orch, spec);
    if (cleanupExpr) await evalFireAndForgetSafe(entry.session, cleanupExpr, timeoutMs);
  }
  resetEntryChannelState(entry, spec, false);
}

export async function teardownAllEntryChannelScripts(
  orch,
  entry,
  session = entry?.session,
  { markSkippedNonHost = false, removeBindings = true, resetMascot = true, resetHomeStudio = true } = {}
) {
  if (!entry) return;
  await replaceEntryNewDocScript(entry, 'scriptId', '', session);

  for (const spec of PERSISTENT_SPECS) {
    if ((spec.id === 'mascot' && !resetMascot) || (spec.id === 'homeStudio' && !resetHomeStudio)) continue;
    const f = spec.fields;
    if (f.scriptField) {
      await replaceEntryNewDocScript(entry, f.scriptField, '', session);
    }
    resetEntryChannelState(entry, spec, markSkippedNonHost);
  }

  if (removeBindings) {
    for (const id of ['inlineDiff', 'wallpaper', 'suggester']) {
      await removeChannelBinding(orch, entry, id);
    }
  }
}

export async function healSingleChannelOnEntry(orch, entry, spec, cfg, probe, { afterCh1Heal = false, hashMismatch = false, forceEval = false, now = Date.now() } = {}) {
  const id = spec.id;
  const f = spec.fields;

  if (id === 'omni' && !afterCh1Heal) {
    await orch.ensureOmniServer().catch(() => null);
    await ensureChannelBinding(orch, entry, 'omni', 2600, true);
  } else if ((id === 'thought' || id === 'inlineDiff') && !afterCh1Heal) {
    await ensureChannelBinding(orch, entry, id, 2600, true);
  } else if (id === 'wallpaper' || id === 'suggester') {
    await ensureChannelBinding(orch, entry, id, 2600, true);
  }

  const activeExpr = orch.ensureChannelExpr(spec, cfg);
  if (!activeExpr || entry.session.closed) return;

  const chHash = orch.getChannelExprHash(spec, activeExpr);
  const chSig = id === 'omni' ? activeExpr : orch.getChannelCfgSig(spec, cfg, activeExpr);

  if (f.scriptField) {
    const needScriptReplace =
      !entry[f.scriptField] ||
      (id === 'wallpaper' && Boolean(chHash && entry[f.scriptSigField] !== chHash)) ||
      (id !== 'omni' && id !== 'thought' && !spec.tracksSkippedNonHost && Boolean(chSig && entry[f.scriptSigField] !== chSig));
    if (needScriptReplace) {
      const addedId = await replaceEntryNewDocScript(entry, f.scriptField, activeExpr);
      if (f.scriptSigField) entry[f.scriptSigField] = addedId ? chSig : '';
    }
  }

  let needsEval = forceEval || afterCh1Heal || !probe;
  if (!needsEval) {
    if (id === 'omni') needsEval = true;
    else if (id === 'thought') needsEval = !probe.hasThought || !probe.hasThoughtSettingsUi || !entry.thoughtMounted;
    else if (id === 'inlineDiff') needsEval = !probe.hasInlineDiff || !entry.inlineDiffMounted;
    else if (id === 'wallpaper') needsEval = !probe.hasWallpaper || !probe.hasWallpaperUi || hashMismatch || !entry.wallpaperMounted;
    else if (id === 'suggester') needsEval = probe.hasSuggester === false || probe.hasSuggesterUi === false || !entry.suggesterMounted;
    else needsEval = !probe[f.probeHasField] || Boolean(chHash && f.probeHashField && probe[f.probeHashField] !== chHash);
  }
  if (!needsEval || entry.session.closed) return;

  const evalTimeoutMs = id === 'omni' ? 3500 : 4500;
  const evalRes = await evalChannelExpressionSafe(entry.session, activeExpr, evalTimeoutMs);
  await recordPersistentEvalOutcome(orch, entry, spec, evalRes, {
    chHash,
    chSig,
    scriptId: entry[f.scriptField],
    stage: 'heal',
    now,
    resetThoughtOnFail: afterCh1Heal,
  });
}

async function applySinglePersistentChannel(orch, entry, spec, getCurrentCfg) {
  if (entry.session.closed) return;
  const cfgNow = getCurrentCfg();
  const id = spec.id;
  const f = spec.fields;
  if (f.skippedField && typeof entry[f.skippedField] !== 'boolean') entry[f.skippedField] = false;
  const hadBefore = Boolean((f.scriptField && entry[f.scriptField]) || (f.mountedField && entry[f.mountedField]) || (id === 'omni' && entry.lastOmniExpr));

  if (id === 'hostI18n' && cfgNow?.hostLocalization === 'off' && !entry.session.closed) {
    await orch.isolatedHostI18n.syncIsolatedHostI18n(entry, true);
  }
  if (f.scriptField) await replaceEntryNewDocScript(entry, f.scriptField, '');

  const enabledNow = isPersistentChannelEnabled(orch, spec, cfgNow);

  if (enabledNow) {
    if (BINDING_BY_CHANNEL[id] && !await ensureChannelBinding(orch, entry, id)) throw new Error('binding unavailable');
    const activeExpr = id === 'omni' ? orch.getChannelExpr('omni') : orch.ensureChannelExpr(spec, cfgNow);
    if (activeExpr) {
      const chHash = orch.getChannelExprHash(spec, activeExpr);
      const chSig = id === 'omni' ? activeExpr : orch.getChannelCfgSig(spec, cfgNow, activeExpr);
      const addedId = f.scriptField ? await replaceEntryNewDocScript(entry, f.scriptField, activeExpr) : null;
      if (f.scriptSigField) entry[f.scriptSigField] = addedId ? chSig : '';
      const evalRes = await evalChannelExpressionSafe(entry.session, activeExpr, 0);
      await recordPersistentEvalOutcome(orch, entry, spec, evalRes, {
        chHash,
        chSig,
        scriptId: addedId,
        stage: 'apply',
        resetThoughtOnFail: true,
      });
      if (f.scriptField && !addedId && !entry.channelStates[id]?.failCount) {
        throw new Error('new document script registration failed');
      }
    } else {
      throw new Error('enabled channel has no expression');
    }
  } else if (hadBefore) {
    await cleanupChannelOnEntry(orch, entry, spec, { timeoutMs: 0 });
  } else {
    resetEntryChannelState(entry, spec, false);
  }

  if (id === 'hostI18n' && cfgNow?.hostLocalization !== 'off' && entry.isolatedHostI18nPaused && !entry.session.closed) {
    await orch.isolatedHostI18n.syncIsolatedHostI18n(entry, false);
  }
}

export async function applyAllChannelsToEntry(orch, entry) {
  return orch.sessionRegistry.runExclusive(entry, async () => {
    if (!entry || entry.session.closed) return null;
    ensureEntryFsm(entry);
    transitionEntryState(entry, ENTRY_FSM_STATES.INJECTING_CH1, 'applyToEntry');
    const cdp = orch.getCdp();
    const readCfg = () => (typeof cdp?.readConfig === 'function' ? cdp.readConfig() : null);
    let cfgSeq = orch._configSeq;
    let cfg = readCfg();
    const getCurrentCfg = () => {
      if (orch._configSeq !== cfgSeq) {
        cfgSeq = orch._configSeq;
        cfg = readCfg();
      }
      return cfg;
    };

    const omniEnabledInit = orch.isChannelEnabled(orch.getRegisteredChannel('omni'), cfg);
    if (omniEnabledInit) {
      await orch.ensureOmniServer().catch(() => null);
    }

    if (!orch.injectExpr) {
      orch.rebuildBundle();
    } else {
      const curCfg = getCurrentCfg();
      const chOpts = orch.getChannelCacheOpts(true);
      let usedChCache = false;
      for (const spec of PERSISTENT_SPECS) {
        if (spec.id === 'omni' && !omniEnabledInit) { orch.setChannelExpr('omni', ''); continue; }
        if (orch.getChannelExpr(spec.id)) continue;
        if (spec.id === 'omni' && !orch.services.omniServer) continue;
        const canBuild = isPersistentChannelEnabled(orch, spec, curCfg);
        if (!canBuild) continue;
        const built = orch.buildChannelExpr(spec, curCfg, chOpts);
        if (chOpts && built) usedChCache = true;
      }
      if (usedChCache && orch.isRunning()) orch.scheduleBundleCacheFlush();
    }

    // Tier 1：Ch1 样式与运行期主框架优先注入
    const mainScriptId = await replaceEntryNewDocScript(entry, 'scriptId', orch.injectExpr);
    const sidebarDocument = entry.sidebarDocument;
    const mainRes = await entry.session.evaluate(orch.injectExpr);
    orch.sessionRegistry.markSidebarHostVerified(entry, sidebarDocument, mainRes?.status === 'ok');
    // Only enter healthy backoff once the other required channels also succeeded.
    const ch1Outcome = mainRes?.status === 'ok' ? null : recordEntryCh1Outcome(entry, mainRes, sidebarDocument);

    if (mainRes && mainRes.status === 'skipped-non-host') {
      await teardownAllEntryChannelScripts(orch, entry, entry.session, {
        markSkippedNonHost: true,
        resetMascot: false,
        resetHomeStudio: true,
      });
      return mainRes;
    }

    const failures = [];
    if (!mainScriptId) failures.push('Ch1: new document script registration failed');
    if (mainRes?.ok === false || !['ok', 'deferred'].includes(mainRes?.status)) {
      failures.push(`Ch1: ${extractChannelFailureDetail(mainRes).error}`);
    }
    const failed = () => {
      entry.healthyStreak = 0;
      entry.verifyDirty = true;
      transitionEntryState(entry, ENTRY_FSM_STATES.HEALING, 'apply-failed');
      return { ok: false, status: 'error', error: failures.join(', ') };
    };
    if (ch1Outcome?.deferred) {
      if (entry.session.closed || sidebarDocument !== entry.sidebarDocument) failures.push('document replaced');
      if (failures.length) return failed();
      entry.lastVerifyAt = Date.now();
      entry.verifyDirty = false;
      entry.lastVerifiedCodeHash = orch.codeHash || '';
      return mainRes;
    }

    const applyBatch = async specs => {
      const results = await Promise.allSettled(specs.map(spec => applySinglePersistentChannel(orch, entry, spec, getCurrentCfg)));
      results.forEach((result, i) => {
        const id = specs[i].id;
        if (result.status === 'rejected') {
          recordChannelEvalFailure(orch, entry, id, { error: String(result.reason?.message || result.reason) }, { stage: 'apply' });
        }
        const state = entry.channelStates[id];
        if (state?.failCount) failures.push(id + ': ' + state.lastError);
      });
    };

    // Tier 2：核心可见交互通道（core / i18n / telemetry / homeStudio）并发注入
    const tier2Specs = PERSISTENT_SPECS.filter(isTier2PipelineSpec);
    const tier3Specs = PERSISTENT_SPECS.filter((s) => !isTier2PipelineSpec(s));
    if (!entry.session.closed && tier2Specs.length > 0) {
      await applyBatch(tier2Specs);
    }
    // Tier 3：次级与轻桩通道分批并发（每批 4 个）
    for (let i = 0; i < tier3Specs.length && !entry.session.closed; i += 4) {
      await applyBatch(tier3Specs.slice(i, i + 4));
    }

    if (entry.session.closed || sidebarDocument !== entry.sidebarDocument) failures.push('document replaced');
    if (failures.length) return failed();
    if (!ch1Outcome) recordEntryCh1Outcome(entry, mainRes, sidebarDocument);
    entry.lastVerifyAt = Date.now();
    entry.healthyStreak = 1;
    entry.verifyDirty = false;
    entry.lastVerifiedCodeHash = orch.codeHash || '';
    entry.appliedConfigSeq = orch._configSeq;
    if (entry.fsmState === ENTRY_FSM_STATES.INJECTING_CH1) {
      transitionEntryState(entry, ENTRY_FSM_STATES.HEALTHY_BACKOFF, 'apply-complete');
    }
    return mainRes;
  });
}

export async function runBroadcastConfigRefresh(orch) {
  orch._broadcastPending = true;
  if (orch._broadcastRunning) {
    return new Promise((resolve) => { orch._broadcastWaiters.push(resolve); });
  }

  orch._broadcastRunning = true;
  try {
    while (orch._broadcastPending) {
      orch._broadcastPending = false;
      const snapSeq = orch._configSeq;
      const activeItems = [...orch.sessionRegistry.sessions.values()].filter((item) => item && !item.session.closed);
      const perEntryAck = new Map();
      for (const item of activeItems) {
        resetAllChannelCircuits(item);
        const entryAck = Number.isSafeInteger(item.pendingAckEpoch) && item.pendingAckEpoch > 0 ? item.pendingAckEpoch : 0;
        item.pendingAckEpoch = 0;
        perEntryAck.set(item, entryAck);
      }

      const restoreAllAcks = () => {
        for (const [item, ack] of perEntryAck.entries()) {
          if (ack > 0) item.pendingAckEpoch = Math.max(Number(item.pendingAckEpoch || 0), ack);
        }
      };

      const cdpPre = orch.getCdp();
      const preCfg = typeof cdpPre?.readConfig === 'function' ? cdpPre.readConfig() : {};
      if (orch.isChannelEnabled(orch.getRegisteredChannel('omni'), preCfg)) {
        await orch.ensureOmniServer().catch(() => null);
        if (orch._configSeq !== snapSeq) { restoreAllAcks(); orch._broadcastPending = true; continue; }
      } else if (orch.services.omniServer) {
        orch.setChannelExpr('omni', '');
        await orch.services.stopOmniServer();
        if (orch._configSeq !== snapSeq) { restoreAllAcks(); orch._broadcastPending = true; continue; }
      }

      orch.invokeRebuildBundle({ deferDiskCacheWrite: true });
      const cdp = orch.getCdp();
      const injectSnap = orch.injectExpr;
      const currentCfg = typeof cdp?.readConfig === 'function' ? cdp.readConfig() : {};
      orch._configFingerprintTracker?.recordApplied(currentCfg);
      if (currentCfg?.telemetryModule === 'off') orch.onTelemetryDisabled?.();
      orch.onConfigRefreshed?.(currentCfg);

      const channelSnaps = PERSISTENT_SPECS.map((spec) => {
        const id = spec.id;
        const enabled = isPersistentChannelEnabled(orch, spec, currentCfg);
        let snap = orch.getChannelExpr(id);
        if (enabled && id !== 'omni' && id !== 'hostI18n') {
          snap = orch.ensureChannelExpr(spec, currentCfg);
        }
        const hash = snap ? orch.getChannelExprHash(spec, snap) : '';
        const sig = enabled ? (id === 'omni' ? snap : orch.getChannelCfgSig(spec, currentCfg, snap)) : '';
        return { spec, enabled: spec.tracksSkippedNonHost ? Boolean(enabled && snap) : enabled, snap, hash, sig };
      });

      const canFastRefresh = typeof cdp?.buildConfigRefreshExpression === 'function';
      const baseRefreshExpr = canFastRefresh ? cdp.buildConfigRefreshExpression() : null;
      if (activeItems.length === 0) continue;

      await Promise.allSettled(
        activeItems.map((entry) =>
          orch.sessionRegistry.runExclusive(entry, async () => {
            if (!entry || entry.session.closed) return;
            const entryAck = perEntryAck.get(entry) || 0;
            const forceFullConvergence = Boolean(entry._configConvergenceDirty);
            const abortIfStale = () => {
              if (orch._configSeq !== snapSeq) {
                if (entryAck > 0) entry.pendingAckEpoch = Math.max(Number(entry.pendingAckEpoch || 0), entryAck);
                entry._configConvergenceDirty = true;
                orch._broadcastPending = true;
                return true;
              }
              return entry.session.closed;
            };
            if (abortIfStale()) return;

            const hostI18nOffNow = currentCfg?.hostLocalization === 'off';
            let isoPauseRes = null;
            if (hostI18nOffNow && !entry.session.closed) isoPauseRes = await orch.isolatedHostI18n.syncIsolatedHostI18n(entry, true);
            if (abortIfStale()) return;

            const refreshExpr =
              canFastRefresh && entryAck > 0
                ? cdp.buildConfigRefreshExpression(null, { __ackEpoch: entryAck })
                : baseRefreshExpr;
            let refreshedFast = false;
            let skippedStale = false;
            if (refreshExpr) {
              if (abortIfStale()) return;
              const fastRes = await entry.session.evaluate(refreshExpr).catch(() => null);
              if (fastRes && fastRes.refreshed) {
                refreshedFast = true;
                skippedStale = Boolean(fastRes.skippedStale);
              }
            }
            if (abortIfStale()) return;
            if (!refreshedFast && !entry.session.closed) {
              await entry.session.evaluate(injectSnap).catch(() => {});
            }

            for (const cs of channelSnaps) {
              if (abortIfStale()) return;
              const { spec, enabled, snap, hash, sig } = cs;
              const id = spec.id;
              const f = spec.fields;
              const hadBefore = Boolean(
                (f.scriptField && entry[f.scriptField]) ||
                  (f.mountedField && entry[f.mountedField]) ||
                  (id === 'omni' && entry.lastOmniExpr)
              );

              if (id === 'hostI18n') {
                const skippedSameSig = Boolean(entry.hostI18nSkippedByLiveCfg && entry.lastHostI18nSig === sig);
                const changed = Boolean(
                  enabled && snap && !skippedSameSig &&
                    (forceFullConvergence || entry.lastHostI18nSig !== sig || !entry.hostI18nScriptId || !entry.hostI18nMounted)
                );
                if (enabled && snap) {
                  let evaluatedFresh = false;
                  if (!skippedStale && !entry.session.closed && (!refreshedFast || changed)) {
                    const evalRes = await evalChannelExpressionSafe(entry.session, snap, 0);
                    evaluatedFresh = Boolean(evalRes && evalRes.ok && !evalRes.skippedByLiveCfg && !evalRes.reused);
                    await recordPersistentEvalOutcome(orch, entry, spec, evalRes, { chHash: hash, chSig: sig, scriptId: entry.hostI18nScriptId, stage: 'broadcast' });
                  }
                  if (hostI18nOffNow && isoPauseRes && isoPauseRes.newlyPaused && !evaluatedFresh && !skippedStale && !entry.session.closed) {
                    await orch.isolatedHostI18n.forceMainWorldHostI18nOffRescan(entry);
                  }
                } else if (hadBefore && !skippedStale && !entry.session.closed) {
                  await evalFireAndForgetSafe(entry.session, buildEffectiveCleanupExpr(orch, spec), 0);
                  resetEntryChannelState(entry, spec, false);
                }
                if (!hostI18nOffNow && entry.isolatedHostI18nPaused && !skippedStale && !entry.session.closed) {
                  await orch.isolatedHostI18n.syncIsolatedHostI18n(entry, false);
                }
                continue;
              }

              const isSkipped = Boolean(spec.tracksSkippedNonHost && f.skippedField && entry[f.skippedField]);
              const changed = Boolean(
                enabled && snap && !isSkipped &&
                  (forceFullConvergence || (f.sigField && entry[f.sigField] !== sig) || (f.scriptField && !entry[f.scriptField]) || (f.mountedField && !entry[f.mountedField]))
              );
              if (enabled && snap) {
                if (!skippedStale && !entry.session.closed && !isSkipped && (!refreshedFast || changed)) {
                  if (BINDING_BY_CHANNEL[id]) await ensureChannelBinding(orch, entry, id);
                  const evalRes = await evalChannelExpressionSafe(entry.session, snap, 0);
                  await recordPersistentEvalOutcome(orch, entry, spec, evalRes, { chHash: hash, chSig: sig, scriptId: entry[f.scriptField], stage: 'broadcast' });
                }
              } else if ((hadBefore || (!isAlwaysOnTrackable(spec) && id !== 'omni' && id !== 'thought' && !orch.isChannelEnabled(spec, currentCfg))) && !skippedStale && !entry.session.closed) {
                if (id === 'wallpaper' || id === 'suggester') await removeChannelBinding(orch, entry, id);
                if (hadBefore) await evalFireAndForgetSafe(entry.session, buildEffectiveCleanupExpr(orch, spec), 0);
                resetEntryChannelState(entry, spec, false);
              }
            }

            if (orch._broadcastPending || orch._configSeq !== snapSeq || entry.session.closed) {
              entry._configConvergenceDirty = true;
              orch._broadcastPending = true;
              return;
            }

            await replaceEntryNewDocScript(entry, 'scriptId', injectSnap);
            for (const cs of channelSnaps) {
              const f = cs.spec.fields;
              if (!f.scriptField) continue;
              await syncPersistentNewDocScript(entry, Boolean(cs.enabled && cs.snap), cs.snap, f.scriptField, f.scriptSigField, cs.sig);
            }

            entry.appliedConfigSeq = snapSeq;
            entry._configConvergenceDirty = false;
          })
        )
      );
    }
  } finally {
    orch._broadcastRunning = false;
    const waiters = orch._broadcastWaiters.splice(0);
    for (const resolve of waiters) {
      try { resolve(); } catch {}
    }
  }
}
