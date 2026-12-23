// Obsidian Prism 窗口健康探针（由 CHANNEL_REGISTRY 自动派生）与全表驱动次级通道自愈引擎（无原型 Mixin）
import { createRequire } from 'node:module';
import { isChannelInCooldown } from './session-fsm.mjs';
import { CHANNEL_STATIC_SPECS } from './channel-coordinator.mjs';

const require = createRequire(import.meta.url);
const { buildPageHealthProbeExpression } = require('../channels/registry.cjs');

// 整页健康探针完全从唯一真相源 CHANNEL_REGISTRY 自动拼装生成（零手工平行字段）
export const PAGE_HEALTH_PROBE_EXPRESSION = buildPageHealthProbeExpression();

function isProbeChannelHealthy(spec, probe) {
  if (!probe || !spec?.probeKey) return true;
  if (spec.id === 'suggester') {
    return probe.hasSuggester !== false && probe.hasSuggesterUi !== false;
  }
  if (!probe[spec.probeKey]) return false;
  for (const extraKey of spec.probeExtraKeys || []) {
    if (extraKey === 'needsSettingsChannel' || extraKey === 'needsHomeStudioChannel') continue;
    if (!probe[extraKey]) return false;
  }
  return true;
}

function hasProbeChannelResidue(spec, probe) {
  if (!probe || !spec?.probeKey) return false;
  if (probe[spec.probeKey]) return true;
  for (const extraKey of spec.probeExtraKeys || []) {
    if (extraKey === 'hasOmniBridge' || extraKey === 'hasOmniServerMeta') continue;
    if (extraKey === 'needsSettingsChannel' || extraKey === 'needsHomeStudioChannel') continue;
    if (probe[extraKey]) return true;
  }
  return false;
}

export function planChannelsForHeal(orch, entry, cfg, probe, now) {
  const items = [];

  for (const spec of CHANNEL_STATIC_SPECS) {
    const f = spec.fields;
    const id = spec.id;

    // On-demand RPC 通道（Ch9 settings）
    if (spec.injectMode === 'on-demand-rpc') {
      const shouldCheck = Boolean(probe.needsSettingsChannel || probe.hasSettingsPanel || probe.settingsCodeHash);
      const expectedHash = shouldCheck ? orch.getChannelExprHash(spec, orch.ensureSettingsExpr()) : '';
      const hashMismatch = Boolean(expectedHash && (probe.hasSettingsPanel || probe.settingsCodeHash) && probe.settingsCodeHash !== expectedHash);
      items.push({
        spec,
        enabled: true,
        hasOnDisk: true,
        needsHeal: Boolean(probe.needsSettingsChannel || hashMismatch),
        needsCleanup: false,
        hashMismatch,
      });
      continue;
    }

    // Ch2 Omni（结合实时页面 omniMode）
    if (id === 'omni') {
      const enabled = orch.isChannelEnabled(spec, cfg) && probe.omniMode !== 'off';
      const hasClientOnDisk = enabled && orch.hasChannelFile(spec);
      const needsHeal =
        enabled &&
        !isChannelInCooldown(entry, 'omni', now) &&
        (!probe.hasOmniBridge || !probe.hasOmniServerMeta || (hasClientOnDisk && !probe.hasOmni));
      const needsCleanup = !enabled && Boolean(probe.hasOmni || entry.omniScriptId || entry.lastOmniExpr);
      items.push({ spec, enabled, hasOnDisk: hasClientOnDisk, needsHeal, needsCleanup, hashMismatch: false });
      continue;
    }

    // 通用表驱动通道：Ch5 thought / Ch6 inlineDiff / Ch7 wallpaper /
    // Ch10 mascot / Ch11 suggester / Ch12 homeStudio / Ch13~Ch15 runtime
    const cfgEnabled = orch.isChannelEnabled(spec, cfg);
    const hasFile = orch.hasChannelFile(spec);
    const exprNow = orch.getChannelExpr(id);
    const isAlwaysOnTrackable = Boolean(spec.tracksSkippedNonHost && !f.cdpShouldFn);
    const available = isAlwaysOnTrackable
      ? Boolean(exprNow || hasFile)
      : cfgEnabled && (id === 'thought' ? true : hasFile);
    const skipped = Boolean(spec.tracksSkippedNonHost && f.skippedField && entry[f.skippedField]);

    if (available && !skipped && !exprNow && spec.probeHashKey) {
      orch.buildChannelExpr(spec, cfg);
    }
    const latestExpr = orch.getChannelExpr(id);
    const expectedHash = available && latestExpr ? orch.getChannelExprHash(spec, latestExpr) : '';
    const expectedSig = available && latestExpr ? orch.getChannelCfgSig(spec, cfg, latestExpr) : '';

    let hashMismatch = false;
    if (spec.probeHashKey && expectedHash) {
      hashMismatch =
        id === 'wallpaper'
          ? Boolean(probe[spec.probeHashKey] && probe[spec.probeHashKey] !== expectedHash)
          : probe[spec.probeHashKey] !== expectedHash;
    }

    const scriptStale = Boolean(
      !entry[f.scriptField] ||
        (expectedSig && !isAlwaysOnTrackable && id !== 'thought' && f.scriptSigField && entry[f.scriptSigField] !== expectedSig)
    );
    const missingMount = !isProbeChannelHealthy(spec, probe) || (spec.tracksSkippedNonHost || id === 'thought' ? !entry[f.mountedField] : false);
    const extraNeed = id === 'homeStudio' && Boolean(probe.needsHomeStudioChannel);
    const needsHeal =
      available &&
      !skipped &&
      !isChannelInCooldown(entry, id, now) &&
      (missingMount || hashMismatch || scriptStale || extraNeed);
    const needsCleanup =
      !available &&
      Boolean(hasProbeChannelResidue(spec, probe) || entry[f.scriptField] || entry[f.mountedField]);

    items.push({
      spec,
      enabled: available,
      hasOnDisk: available,
      needsHeal,
      needsCleanup,
      hashMismatch,
      forceEval: extraNeed,
    });
  }

  return { items };
}

export async function healSecondaryChannels(orch, entry, cfg, probe, plan, { afterCh1Heal, now }) {
  let healed = afterCh1Heal;

  for (const item of plan.items || []) {
    const { spec } = item;
    const id = spec.id;

    // 1) On-demand RPC 通道（Ch9 settings）
    if (spec.injectMode === 'on-demand-rpc') {
      if (item.needsHeal && !isChannelInCooldown(entry, id, now)) {
        if (!afterCh1Heal) healed = true;
        await orch.deliverSettingsChannelToEntry(entry);
      }
      continue;
    }

    // 2) 全部其余标准持久通道（Ch2/5/6/7/10/11/12/13/14/15）统一表驱动自愈与卸载！
    const shouldMount = afterCh1Heal
      ? item.enabled && item.hasOnDisk && (spec.tier === 'runtime' || id === 'omni' || id === 'thought' || spec.tracksSkippedNonHost || item.needsHeal)
      : item.enabled && item.needsHeal;

    if (shouldMount) {
      if (isChannelInCooldown(entry, id, now)) continue;
      if (!afterCh1Heal) healed = true;
      await orch.healSingleChannelOnEntry(entry, spec, cfg, probe, {
        afterCh1Heal,
        hashMismatch: item.hashMismatch,
        forceEval: Boolean(item.forceEval || (afterCh1Heal && spec.tier === 'runtime')),
        now,
      });
    } else if (!item.enabled && item.needsCleanup) {
      healed = true;
      await orch.cleanupChannelOnEntry(entry, spec, { timeoutMs: 3500 });
    }
  }

  if (!afterCh1Heal && probe.needsDashboardSync) {
    healed = true;
    await entry.session
      .evaluate(
        '(() => { const cfg = window.__agPrism?.getState?.()?.cfg || {}; window.__agPrismTelemetry?.sync?.(cfg); window.__agPrism?.sync?.(); return true; })()',
        false,
        2200
      )
      .catch(() => {});
  }

  return healed;
}
