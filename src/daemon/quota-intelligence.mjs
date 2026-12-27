// Per-account quota calibration. Only bounded numeric aggregates and request hashes
// survive a restart. Snapshot reads never open the ledger or contact the host.
import fs from 'node:fs';
import path from 'node:path';
import {
  assertNotSymlinkAsync, assertNotSymlinkSync, writeFileAtomicAsync, writeFileAtomicSync,
} from './fs-atomic.mjs';
import {
  addActivity, classifyQuotaGroupId, computeRowEquivalentTokens, createActivityHistogram,
  dayMs, dayType, decay, localDay, quotaIds, quotaModelFamily,
} from '../../vendor/pulse-dashboard/sidecars/panel/usage-keys.mjs';

export { computeRowEquivalentTokens };
const HOUR = 3600000;
const SPANS = { '5h': 5 * HOUR, weekly: 168 * HOUR };
const HISTORY = { '5h': 12, weekly: 8 };
const MAX_ACCOUNTS = 12, MAX_POOLS = 16, MAX_IDS = 4096, MAX_PENDING = 2048, MAX_BYTES = 4 * 1024 * 1024;
const clamp = x => Math.min(1, Math.max(0, x));
const round = x => +x.toFixed(8);
const hash = id => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id);
const reliable = c => c === 'medium' || c === 'high';
const sum = (rows, fn) => rows.reduce((s, row) => s + fn(row), 0);

function median(rows, field) {
  if (!rows.length) return null;
  const values = rows.map(r => r[field]).sort((a, b) => a - b);
  const i = Math.floor(values.length / 2);
  return values.length % 2 ? values[i] : (values[i - 1] + values[i]) / 2;
}

function weightedMedian(rows, field, weight) {
  let remaining = weight / 2;
  for (const row of [...rows].sort((a, b) => a[field] - b[field])) {
    remaining -= row.deltaUsed;
    if (remaining <= 1e-9) return row[field];
  }
}

function estimate(w) {
  const { segments, history, observedEqTokens, observedRawTokens } = w;
  const good = history.filter(r => reliable(r.confidence));
  const samples = good.length ? good : history;
  const baselineCapacityEq = median(samples, 'capacityEq');
  const baselineCapacityRaw = median(samples, 'capacityRaw');
  const clean = round(sum(segments, s => s.deltaUsed));
  const used = round(1 - w.officialRemaining);
  let localCoverageRatio = w.totalDrop ? clamp(w.cleanDrop / w.totalDrop) : 0;
  let currentEstimatedCapacityEq = null, currentEstimatedCapacityRaw = null, confidence = 'none';
  if (clean >= .05) {
    currentEstimatedCapacityEq = weightedMedian(segments, 'capacityEq', clean);
    currentEstimatedCapacityRaw = weightedMedian(segments, 'capacityRaw', clean);
    const avg = sum(segments, s => s.capacityEq) / segments.length;
    const cv = Math.sqrt(sum(segments, s => (s.capacityEq - avg) ** 2) / segments.length) / avg;
    if ((clean >= .15 || segments.length >= 2) && localCoverageRatio >= .75 && cv <= .35) confidence = 'high';
    else confidence = localCoverageRatio >= .45 ? 'medium' : 'low';
  } else if (!segments.length && used >= .05 && observedEqTokens > 0 && !w.anomalyFiltered) {
    currentEstimatedCapacityEq = observedEqTokens / used;
    currentEstimatedCapacityRaw = observedRawTokens / used;
    if (baselineCapacityEq) localCoverageRatio = clamp(currentEstimatedCapacityEq / baselineCapacityEq);
    confidence = 'low';
  }
  const capacityDeltaRatio = currentEstimatedCapacityEq && baselineCapacityEq
    ? (currentEstimatedCapacityEq - baselineCapacityEq) / baselineCapacityEq : null;
  return { currentEstimatedCapacityEq, currentEstimatedCapacityRaw, baselineCapacityEq, baselineCapacityRaw,
    capacityDeltaRatio, confidence, localCoverageRatio };
}

function archive(w) {
  const history = w.history.slice();
  const est = estimate(w);
  if (w.maxUsedFraction >= .05 && w.observedEqTokens > 0 && est.confidence !== 'none') {
    history.push({ windowEndMs: w.resetAtMs, maxUsedFraction: w.maxUsedFraction,
      capacityEq: est.currentEstimatedCapacityEq, capacityRaw: est.currentEstimatedCapacityRaw,
      confidence: est.confidence, localCoverageRatio: est.localCoverageRatio });
  }
  return history.slice(-HISTORY[w.window]);
}

function anchor(w, now) {
  w.interpolationAt = now;
  w.interpolationObservedEq = w.observedEqTokens;
  w.anchorAt = now;
  w.anchorRemaining = w.officialRemaining;
  w.anchorObservedEq = w.observedEqTokens;
  w.anchorObservedRaw = w.observedRawTokens;
}

function observe(w, remaining, now) {
  const deltaUsed = round(w.anchorRemaining - remaining);
  if (deltaUsed >= .01) {
    const deltaEq = w.observedEqTokens - w.anchorObservedEq;
    const deltaRaw = w.observedRawTokens - w.anchorObservedRaw;
    const est = estimate(w);
    const reference = (reliable(est.confidence) ? est.currentEstimatedCapacityEq : null) ?? est.baselineCapacityEq;
    w.stepGranularity = Math.min(w.stepGranularity ?? 1, deltaUsed);
    w.totalDrop = round(w.totalDrop + deltaUsed);
    if ((deltaUsed >= .02 && deltaEq <= 0) || (reference && deltaEq / deltaUsed < .25 * reference)) {
      w.anomalyFiltered = true;
    } else if (deltaEq > 0) {
      w.cleanDrop = round(w.cleanDrop + deltaUsed);
      w.segments.push({ deltaUsed, capacityEq: deltaEq / deltaUsed, capacityRaw: deltaRaw / deltaUsed });
      if (w.segments.length > 16) w.segments.shift();
    }
  }
  const increased = remaining > w.officialRemaining;
  // Even a fractional step settles the interpolated usage, but keep measuring
  // the calibration segment until the cumulative official drop reaches 1%.
  if (remaining < w.officialRemaining && deltaUsed < .01) {
    w.interpolationAt = now;
    w.interpolationObservedEq = w.observedEqTokens;
  }
  w.officialRemaining = remaining;
  w.maxUsedFraction = Math.max(w.maxUsedFraction, round(1 - remaining));
  if (deltaUsed >= .01 || increased) anchor(w, now);
}

function newWindow(window, resetAtMs, remaining, previous, now) {
  const w = {
    window, resetAtMs, resetMinute: Math.round(resetAtMs / 60000), officialRemaining: remaining,
    observedEqTokens: 0, observedRawTokens: 0, observedRequests: 0, maxUsedFraction: round(1 - remaining),
    totalDrop: 0, cleanDrop: 0, stepGranularity: null, anomalyFiltered: false,
    history: previous ? archive(previous) : [], segments: [],
    baseObservedEq: 0, baseObservedRaw: 0, baseObservedRequests: 0,
    hydratedRevision: -1, liveRows: new Map(),
  };
  anchor(w, now);
  return w;
}

function scheduleProfile(hist, now) {
  const today = localDay(new Date(now));
  const activeDays = hist?.activeDays.filter(d => d > today - 60 && d <= today).length || 0;
  const maturity = clamp((activeDays - 2) / 10);
  return { activeDays, maturity, mode: maturity < .15 ? 'linear' : maturity < 1 ? 'blended' : 'schedule' };
}

// Each bucket is a total across days of that type. Spread it over five or
// two occurrences before blending, so a weekday is not counted five times.
function scheduleRemaining(hist, maturity, end, now) {
  const total = sum(hist.weekday, Number) + sum(hist.weekend, Number);
  const start = end - SPANS.weekly;
  if (!total || !maturity || now <= start || now >= end) return clamp((end - now) / SPANS.weekly);
  let area = 0, left = 0;
  for (let t = start; t < end;) {
    const d = new Date(t), type = dayType(d);
    const next = Math.min(end, t + HOUR - (d.getMinutes() * 60000 + d.getSeconds() * 1000 + d.getMilliseconds()));
    const empirical = hist[type][d.getHours()] / (total * (type === 'weekday' ? 5 : 2));
    const weight = (1 - maturity) / 168 + maturity * (.999 * empirical + .001 / 168);
    area += (next - t) * weight;
    left += Math.max(0, next - Math.max(t, now)) * weight;
    t = next;
  }
  return clamp(left / area);
}

function snapshotWindow(w, now, hist, profile, schedules, expired) {
  const { window, resetAtMs, officialRemaining, stepGranularity } = w;
  const est = estimate(w);
  const ref = (reliable(est.confidence) ? est.currentEstimatedCapacityEq : null)
    ?? est.baselineCapacityEq ?? est.currentEstimatedCapacityEq;
  const unaccounted = Math.max(0, w.observedEqTokens - w.interpolationObservedEq);
  const drop = ref > 0 ? Math.min(unaccounted / ref, .25, (stepGranularity || 1) * 1.15) : 0;
  const effectiveRemaining = Math.max(0, officialRemaining - drop);
  const interpolatedDelta = +(effectiveRemaining - officialRemaining).toFixed(4);
  const isInterpolated = Math.abs(interpolatedDelta) >= .02;
  const spanMs = SPANS[window], resetInMs = Math.max(0, resetAtMs - now);
  const linearExpectedRemaining = clamp(resetInMs / spanMs);
  const usesScheduleWeighting = window === 'weekly' && profile.maturity >= .15;
  let scheduleExpectedRemaining = linearExpectedRemaining;
  if (window === 'weekly' && profile.maturity) {
    if (!schedules.has(resetAtMs)) schedules.set(resetAtMs, scheduleRemaining(hist, profile.maturity, resetAtMs, now));
    scheduleExpectedRemaining = schedules.get(resetAtMs);
  }
  const idle = !(linearExpectedRemaining > 0 && linearExpectedRemaining < .99);
  const expectedRemaining = idle ? null : usesScheduleWeighting ? scheduleExpectedRemaining : linearExpectedRemaining;
  const paceDelta = idle ? 0 : +(effectiveRemaining - expectedRemaining).toFixed(4);
  const severity = idle ? 0 : effectiveRemaining <= .15 || paceDelta <= -.20 ? 2 : paceDelta < -.05 ? 1 : 0;
  const paceStatus = idle ? 'idle' : severity === 2 ? 'critical' : severity === 1 ? 'fast' : paceDelta > .05 ? 'slow' : 'on_pace';
  return {
    window, resetAtMs, resetInMs, spanMs, officialRemaining, effectiveRemaining, interpolatedDelta,
    isInterpolated, stepGranularity, linearExpectedRemaining, scheduleExpectedRemaining, expectedRemaining,
    usesScheduleWeighting, paceDelta, paceStatus, severity, observedEqTokens: w.observedEqTokens,
    observedRawTokens: w.observedRawTokens, observedRequests: w.observedRequests, ...est,
    anomalyFiltered: w.anomalyFiltered, history: w.history.map(item => ({ ...item })),
    ...((expired || resetAtMs <= now) && { expired: true, officialRemaining: 1, effectiveRemaining: 1,
      isInterpolated: false, interpolatedDelta: 0, expectedRemaining: null, paceDelta: 0, paceStatus: 'idle', severity: 0 }),
  };
}

function compactGroups(groups) {
  const result = [];
  for (const g of groups) {
    if (!g || typeof g.id !== 'string' || !g.id || g.id.length > 256) continue;
    const windows = {};
    for (const key of Object.keys(SPANS)) {
      const b = g.windows?.[key] ?? g[key === '5h' ? 'fiveHour' : 'weekly'];
      if (!b || b.disabled || b.available === false) continue;
      const remaining = b.remaining ?? b.remainingFraction;
      const reset = b.resetAtMs ?? b.resetAt ?? b.resetTime;
      const ms = typeof reset === 'number' ? (reset < 1e11 ? reset * 1000 : reset) : Date.parse(reset);
      if (!Number.isFinite(remaining) || !Number.isFinite(ms) || ms <= 0 || ms > 8.64e15) continue;
      windows[key] = { available: true, ...(b.expired === true && { expired: true }), resetAt: new Date(ms).toISOString(), remaining: clamp(remaining) };
    }
    result.push({ id: g.id, name: String(g.name || '').slice(0, 160), windows });
    if (result.length === MAX_POOLS) break;
  }
  return result;
}

function inWindow(w, at) {
  return at >= w.resetAtMs - SPANS[w.window] && at < w.resetAtMs;
}

// A new revision can enrich a request already included in the scan. Keep the
// absolute reading as well as its contribution above that scan's baseline.
function contribution(w, row, base) {
  const covered = base && inWindow(w, base.at);
  return { ...row, eq: Math.max(0, row.eqTokens - (covered ? base.eq : 0)),
    raw: Math.max(0, row.rawTokens - (covered ? base.raw : 0)), requests: covered ? 0 : 1 };
}

function addToWindow(w, row, base) {
  if (!inWindow(w, row.at) || row.revision <= w.hydratedRevision) return;
  const old = w.liveRows.get(row.id);
  const next = contribution(w, row, base);
  const eq = next.eq - (old?.eq || 0), raw = next.raw - (old?.raw || 0);
  w.liveRows.set(row.id, next);
  w.observedEqTokens += eq;
  w.observedRawTokens += raw;
  w.observedRequests += next.requests - (old?.requests || 0);
  if (row.at < w.interpolationAt) w.interpolationObservedEq += eq;
  if (row.at < w.anchorAt) {
    w.anchorObservedEq += eq;
    w.anchorObservedRaw += raw;
  }
}

function hydrateWindow(w, counts, revision, ids) {
  if (revision < w.hydratedRevision || !counts ||
      (counts.resetMinute != null && Math.abs(counts.resetMinute - w.resetMinute) > 2)) return false;
  if (revision === w.hydratedRevision && w.baseObservedEq === counts.observedEqTokens &&
      w.baseObservedRaw === counts.observedTokens && w.baseObservedRequests === counts.requests) return false;
  w.hydratedRevision = revision;
  w.baseObservedEq = counts.observedEqTokens;
  w.baseObservedRaw = counts.observedTokens;
  w.baseObservedRequests = counts.requests;
  let eq = w.baseObservedEq, raw = w.baseObservedRaw, requests = w.baseObservedRequests;
  for (const [id, row] of w.liveRows) {
    if (row.revision <= revision) {
      w.liveRows.delete(id);
      continue;
    }
    const next = contribution(w, row, ids?.get(id) || row.base);
    w.liveRows.set(id, next);
    eq += next.eq;
    raw += next.raw;
    requests += next.requests;
  }
  // A scan can also correct totals downward. Keep only the uncharged part
  // that still fits inside the revised total.
  const adjust = (at, total, old) => Math.min(total, Math.max(0, at + (total - old)));
  w.interpolationObservedEq = adjust(w.interpolationObservedEq, eq, w.observedEqTokens);
  w.anchorObservedEq = adjust(w.anchorObservedEq, eq, w.observedEqTokens);
  w.anchorObservedRaw = adjust(w.anchorObservedRaw, raw, w.observedRawTokens);
  w.observedEqTokens = eq;
  w.observedRawTokens = raw;
  w.observedRequests = requests;
  return true;
}

function advanceHistogram(hist, now) {
  if (now <= hist.asOf) return;
  const factor = decay(now - hist.asOf);
  for (const bins of [hist.weekday, hist.weekend]) {
    for (let i = 0; i < bins.length; i++) bins[i] *= factor;
  }
  const cutoff = localDay(new Date(now)) - 60;
  hist.activeDays = hist.activeDays.filter(d => d > cutoff);
  hist.asOf = now;
}

function remember(set, id) {
  set.add(id);
  if (set.size > MAX_IDS) set.delete(set.values().next().value);
}

function accountState(now) {
  return { groups: [], windows: Object.create(null), histogram: createActivityHistogram(now),
    seen: new Set(), pending: [], hydratedAt: 0, hydratedRevision: -1, live: new Map(), baseline: new Map() };
}

export class QuotaIntelligenceStore {
  constructor({ dataDir, now = Date.now } = {}) {
    this.now = now;
    this.accounts = new Map();
    if (dataDir) this.open(dataDir);
  }

  account(key, now) {
    const state = this.accounts.get(key) || accountState(now);
    this.accounts.delete(key);
    this.accounts.set(key, state);
    if (this.accounts.size > MAX_ACCOUNTS) this.accounts.delete(this.accounts.keys().next().value);
    return state;
  }

  groupsFor(key) {
    return this.accounts.get(key)?.groups || [];
  }

  observeQuotaGroups(key, groups, now = this.now()) {
    if (!key || !Array.isArray(groups) || !groups.length) return;
    const active = compactGroups(groups);
    if (!active.length) return;
    const state = this.account(key, now);
    if (JSON.stringify(active) === JSON.stringify(state.groups)) return;
    state.groups = active;
    for (const g of active) {
      state.windows[g.id] ??= {};
      const windows = state.windows[g.id];
      for (const [name, b] of Object.entries(g.windows)) {
        const w = windows[name], reset = Date.parse(b.resetAt);
        const advance = w ? Math.round(reset / 60000) - w.resetMinute : 0;
        if (!w || advance > (name === '5h' ? 10 : 120)) {
          const next = newWindow(name, reset, b.remaining, w, now);
          windows[name] = next;
          for (const row of state.pending) {
            if (classifyQuotaGroupId(active, row.model) === g.id) addToWindow(next, row);
          }
          anchor(next, now);
        } else {
          if (advance < (name === '5h' ? -30 : -120)) {
            if (w.resetAtMs > now) delete b.expired;
            b.resetAt = new Date(w.resetAtMs).toISOString();
            b.remaining = w.officialRemaining;
            continue;
          }
          w.resetAtMs = reset;
          w.resetMinute = Math.round(reset / 60000);
          if (!b.expired && reset > now) observe(w, b.remaining, now);
        }
      }
    }
    const ids = new Set(active.map(g => g.id));
    const all = Object.keys(state.windows);
    for (const id of all.filter(id => !ids.has(id)).slice(0, Math.max(0, all.length - MAX_POOLS))) delete state.windows[id];
    state.pending = state.pending.filter(r => r.at > now - 7 * dayMs);
    this.changed();
  }

  ingestUsageRows(key, rows, now = this.now(), revision = Infinity) {
    if (!key || !rows?.length) return;
    const state = this.account(key, now);
    if (revision <= state.hydratedRevision) return;
    if (!state.prunedAt || now - state.prunedAt >= dayMs) {
      for (const [id, row] of state.live) if (row.at < now - 7 * dayMs) state.live.delete(id);
      state.prunedAt = now;
    }
    let changed = false;
    for (const r of rows) {
      if (!r?.id || !Number.isFinite(r.at) || r.at > now) continue;
      const old = state.live.get(r.id);
      const base = state.baseline.get(r.id) || old?.base || (!old && (state.requestOverflow || state.seen.has(r.id)) && r.previous);
      // Unknown pre-commit rows in a truncated index may be replays. The
      // ordered writer reports actual changes with their commit revision.
      if (!old && !base && (state.seen.has(r.id) ||
          (revision === Infinity && state.requestOverflow && r.at <= state.hydratedAt))) continue;
      const tokens = computeRowEquivalentTokens(r);
      if (!(tokens.eqTokens > 0) || !Number.isFinite(tokens.eqTokens) || !Number.isFinite(tokens.rawTokens)) continue;
      const prevEq = old?.eqTokens ?? base?.eq ?? 0, prevRaw = old?.rawTokens ?? base?.raw ?? 0;
      const eqTokens = Math.max(tokens.eqTokens, prevEq), rawTokens = Math.max(tokens.rawTokens, prevRaw);
      if (eqTokens === prevEq && rawTokens === prevRaw) {
        if (!old || old.revision !== Infinity || revision === Infinity ||
            tokens.eqTokens < prevEq || tokens.rawTokens < prevRaw) continue;
      }
      if (!changed) advanceHistogram(state.histogram, now);
      const row = { id: r.id, at: r.at, model: quotaModelFamily(r.model), eqTokens, rawTokens, revision, base };
      state.live.set(r.id, row);
      remember(state.seen, r.id);
      addActivity(state.histogram, r.at, eqTokens - prevEq);
      changed = true;
      if (r.at < now - 7 * dayMs) continue;
      const gid = classifyQuotaGroupId(state.groups, r.model);
      const windows = gid && state.windows[gid];
      if (windows) for (const w of Object.values(windows)) addToWindow(w, row, base);
      // A group may arrive before either of its windows. Retain the latest
      // reading for each missing window, even if its sibling is already active.
      const available = state.groups.find(g => g.id === gid)?.windows;
      if (Object.keys(SPANS).some(name => !available?.[name] || r.at >= windows[name].resetAtMs)) {
        const index = old ? state.pending.findIndex(p => p.id === r.id) : -1;
        if (index >= 0) state.pending[index] = row;
        else state.pending.push(row);
        if (state.pending.length > MAX_PENDING) state.pending.shift();
      }
    }
    if (changed) this.changed();
  }

  hydrateUsage(key, usage) {
    if (!key || !usage || usage.summaryStale || usage.unreadableFiles || usage.persistenceError ||
        (usage.activeAccountKey && usage.activeAccountKey !== key)) return;
    const state = this.accounts.get(key) || this.account(key, this.now());
    const revision = usage.revision ?? 0, ids = usage[quotaIds], hist = usage.activityHistogram;
    if (revision < state.hydratedRevision) return;
    if (hist && (revision > state.hydratedRevision || hist.asOf > state.hydratedAt)) {
      state.histogram = structuredClone(hist);
      state.hydratedAt = hist.asOf;
      state.hydratedRevision = revision;
      state.baseline = ids || new Map();
      state.requestOverflow = usage.requestOverflow;
      for (const id of state.baseline.keys()) remember(state.seen, id);
      for (const [id, row] of state.live) {
        if (row.revision <= revision) state.live.delete(id);
        else addActivity(state.histogram, row.at, row.eqTokens - (ids?.get(id)?.eq ?? row.base?.eq ?? 0));
      }
      this.changed();
    }
    for (const group of state.groups) {
      for (const name of Object.keys(group.windows)) {
        const counts = usage.quotaWindows?.[`${group.id}:${name}`];
        if (hydrateWindow(state.windows[group.id][name], counts, revision, ids)) this.changed();
      }
    }
  }

  buildSnapshot(key, groups, now = this.now()) {
    const state = this.accounts.get(key);
    const profile = scheduleProfile(state?.histogram, now);
    const pools = Object.create(null), schedules = new Map();
    const selected = groups?.length ? new Set(groups.map(g => g?.id)) : null;
    for (const group of state?.groups || []) {
      if (selected && !selected.has(group.id)) continue;
      const windows = {};
      let lead = null;
      for (const name of Object.keys(group.windows)) {
        const w = state.windows[group.id][name];
        const out = snapshotWindow(w, now, state.histogram, profile, schedules, group.windows[name].expired);
        windows[name] = out;
        if (!lead || out.severity * 9 - out.paceDelta > lead.severity * 9 - lead.paceDelta) lead = out;
      }
      pools[group.id] = { groupId: group.id, groupName: group.name,
        poolKind: quotaModelFamily(`${group.id} ${group.name}`), windows, summaryPace: {
        status: lead?.paceStatus ?? 'idle', severity: lead?.severity ?? 0, primaryWindow: lead?.window ?? null,
      } };
    }
    return { version: 1, updatedAt: now, scheduleProfile: profile, pools };
  }

  open(dataDir) {
    if (this.file || !dataDir) return;
    this.file = path.join(dataDir, 'quota-intelligence-v1.json');
    try {
      assertNotSymlinkSync(dataDir);
      const stat = assertNotSymlinkSync(this.file);
      if (!stat?.isFile() || stat.size > MAX_BYTES) return;
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data?.version !== 1 || !Array.isArray(data.accounts)) return;
      for (const [key, saved] of data.accounts.slice(-MAX_ACCOUNTS)) {
        const state = restore(saved);
        if (hash(key) && state) this.accounts.set(key, state);
      }
    } catch { /* Missing, invalid or unsafe cache: start with live measurements. */ }
  }

  serialize() {
    const accounts = [];
    for (const [key, state] of this.accounts) {
      if (!hash(key)) continue;
      if (!state.histogram.activeDays.length && !Object.values(state.windows).some(w => w['5h'] || w.weekly)) continue;
      accounts.push([key, {
        groups: state.groups, windows: state.windows, histogram: state.histogram, hydratedAt: state.hydratedAt,
        pending: state.pending.map(({ id, at, model, eqTokens, rawTokens }) =>
          ({ id: hash(id) ? id : undefined, at, model, eqTokens, rawTokens })),
        requestOverflow: state.requestOverflow, seen: [...state.seen].filter(hash),
      }]);
    }
    if (!accounts.length) return null;
    while (accounts.length) {
      const json = JSON.stringify({ version: 1, accounts }, (_k, v) => v instanceof Map ? undefined : v);
      if (Buffer.byteLength(json) <= MAX_BYTES) return json;
      accounts.shift();
    }
    throw new Error('Quota state exceeds storage budget');
  }

  changed() {
    if (!this.file || this.closed) return;
    this.dirty = true;
    if (this.timer || this.writing) return;
    this.timer = setTimeout(() => void this.flushAsync(), 1500);
    this.timer.unref?.();
  }

  flushAsync() {
    if (this.writing) return this.writing;
    if (!this.dirty || this.closed) return Promise.resolve();
    clearTimeout(this.timer);
    this.timer = null;
    this.dirty = false;
    this.writing = (async () => {
      try {
        const dir = path.dirname(this.file);
        await assertNotSymlinkAsync(dir);
        await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
        await assertNotSymlinkAsync(this.file);
        if (this.closed) return;
        const json = this.serialize();
        if (!json) return;
        const wrote = await writeFileAtomicAsync(this.file, json, { mode: 0o600, shouldAbort: () => this.closed });
        // A rename already submitted to the OS can finish after the shutdown write.
        if (wrote && this.closed && this.finalJson && this.finalJson !== json) {
          writeFileAtomicSync(this.file, this.finalJson, { mode: 0o600 });
        }
        this.failures = 0;
      } catch {
        this.dirty = true;
        this.failures = (this.failures || 0) + 1;
      } finally {
        this.writing = null;
        if (this.dirty && !(this.failures >= 3)) this.changed();
      }
    })();
    return this.writing;
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    if (this.file && (this.dirty || this.writing)) {
      try {
        assertNotSymlinkSync(path.dirname(this.file));
        assertNotSymlinkSync(this.file);
        const json = this.serialize();
        if (json) writeFileAtomicSync(this.file, json, { mode: 0o600 });
        if (this.writing) this.finalJson = json;
      } catch { /* This cache is optional. Never prevent shutdown. */ }
    }
    this.accounts.clear();
  }
}

const validTime = t => Number.isSafeInteger(t) && t > 0 && t <= 8.64e15;
const amount = x => Number.isFinite(x) && x >= 0 && x <= Number.MAX_SAFE_INTEGER;
const fraction = x => amount(x) && x <= 1;
const capacity = r => amount(r?.capacityEq) && r.capacityEq >= .001 && amount(r.capacityRaw);
const bounded = (value, max) => Math.max(0, Math.min(value, max));

function restoreWindow(name, saved) {
  if (saved?.window !== name || !validTime(saved.resetAtMs) || !validTime(saved.anchorAt) ||
      !Array.isArray(saved.history) || !Array.isArray(saved.segments) ||
      !Number.isSafeInteger(saved.observedRequests) || saved.observedRequests < 0 ||
      ![saved.observedEqTokens, saved.observedRawTokens].every(amount) ||
      ![saved.officialRemaining, saved.anchorRemaining, saved.anchorObservedEq, saved.anchorObservedRaw,
        saved.maxUsedFraction, saved.totalDrop, saved.cleanDrop].every(Number.isFinite)) return;
  const w = newWindow(name, saved.resetAtMs, clamp(saved.officialRemaining), null, saved.anchorAt);
  // Ledger revisions are process-local. Until the next complete scan the
  // restored aggregate stands in for the baseline, with no uncommitted rows.
  w.observedEqTokens = saved.observedEqTokens;
  w.observedRawTokens = saved.observedRawTokens;
  w.observedRequests = saved.observedRequests;
  w.baseObservedEq = w.observedEqTokens;
  w.baseObservedRaw = w.observedRawTokens;
  w.baseObservedRequests = w.observedRequests;
  w.anchorRemaining = clamp(saved.anchorRemaining);
  w.anchorObservedEq = bounded(saved.anchorObservedEq, w.observedEqTokens);
  w.anchorObservedRaw = bounded(saved.anchorObservedRaw, w.observedRawTokens);
  if (validTime(saved.interpolationAt)) w.interpolationAt = saved.interpolationAt;
  w.interpolationObservedEq = Number.isFinite(saved.interpolationObservedEq)
    ? bounded(saved.interpolationObservedEq, w.observedEqTokens) : w.anchorObservedEq;
  w.maxUsedFraction = Math.max(w.maxUsedFraction, clamp(saved.maxUsedFraction));
  w.totalDrop = clamp(saved.totalDrop);
  w.cleanDrop = bounded(saved.cleanDrop, w.totalDrop);
  w.anomalyFiltered = saved.anomalyFiltered === true;
  if (fraction(saved.stepGranularity) && saved.stepGranularity > 0) w.stepGranularity = saved.stepGranularity;
  for (const r of saved.history.slice(-HISTORY[name])) {
    if (!capacity(r) || !validTime(r.windowEndMs) || !fraction(r.maxUsedFraction) ||
        !fraction(r.localCoverageRatio) || !['low', 'medium', 'high'].includes(r.confidence)) continue;
    const { windowEndMs, maxUsedFraction, capacityEq, capacityRaw, confidence, localCoverageRatio } = r;
    w.history.push({ windowEndMs, maxUsedFraction, capacityEq, capacityRaw, confidence, localCoverageRatio });
  }
  for (const r of saved.segments.slice(-16)) {
    if (!capacity(r) || !fraction(r.deltaUsed) || r.deltaUsed < .01) continue;
    w.segments.push({ deltaUsed: r.deltaUsed, capacityEq: r.capacityEq, capacityRaw: r.capacityRaw });
  }
  return w;
}

function restore(saved) {
  const h = saved?.histogram;
  if (!validTime(h?.asOf) || !Array.isArray(h.activeDays) ||
      ![h.weekday, h.weekend].every(a => Array.isArray(a) && a.length === 24 && a.every(amount)) ||
      !Array.isArray(saved.groups) || !Array.isArray(saved.seen) || !saved.windows) return;
  const state = accountState(h.asOf);
  state.groups = compactGroups(saved.groups);
  const today = localDay(new Date(h.asOf));
  state.histogram.weekday = h.weekday;
  state.histogram.weekend = h.weekend;
  state.histogram.activeDays = [...new Set(h.activeDays.filter(d => Number.isInteger(d) && d <= today && d > today - 60))];
  state.hydratedAt = validTime(saved.hydratedAt) ? Math.min(h.asOf, saved.hydratedAt) : 0;
  state.requestOverflow = saved.requestOverflow === true;
  state.seen = new Set(saved.seen.slice(-MAX_IDS).filter(hash));
  if (Array.isArray(saved.pending)) {
    for (const row of saved.pending.slice(-MAX_PENDING)) {
      if (!validTime(row?.at) || !amount(row.eqTokens) || !row.eqTokens || !amount(row.rawTokens)) continue;
      const id = hash(row.id) ? row.id : Symbol('legacy pending request');
      state.pending.push({ id, at: row.at, model: quotaModelFamily(row.model),
        eqTokens: row.eqTokens, rawTokens: row.rawTokens, revision: 0 });
    }
  }
  for (const [id, windows] of Object.entries(saved.windows).slice(-MAX_POOLS)) {
    if (!id || id.length > 256) continue;
    const valid = {};
    state.windows[id] = valid;
    for (const name of Object.keys(SPANS)) {
      const w = restoreWindow(name, windows?.[name]);
      if (w) valid[name] = w;
    }
  }
  for (const group of state.groups) {
    for (const k of Object.keys(group.windows)) {
      if (!state.windows[group.id]?.[k]) delete group.windows[k];
    }
  }
  return state;
}
