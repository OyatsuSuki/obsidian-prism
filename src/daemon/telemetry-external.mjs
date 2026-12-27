import path from 'node:path';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  addActivity, buildQuotaWindowSpecs, classifyQuotaGroupId, computeRowEquivalentTokens, createActivityHistogram, dayMs,
} from '../../vendor/pulse-dashboard/sidecars/panel/usage-keys.mjs';
import { resolveTrustedWindowsGeminiRootJunction } from '../utils/fs-safe.cjs';
import {
  EXTERNAL_USAGE_MAX_FILE_BYTES, EXTERNAL_USAGE_MAX_FILES, EXTERNAL_USAGE_MAX_PER_FILE,
  EXTERNAL_USAGE_MAX_TOTAL_RECORDS, RPC_ROUTE_STORAGE, GUID_RE, FORBIDDEN_SCOPE_SEGMENTS, resolveExternalUsageDir,
} from './constants.mjs';
import { sanitizeUsageRecord, hasRealUsageRecord } from './telemetry-scope.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
const signature = st => `${st.size}:${st.mtimeMs}:${st.ctimeMs}`;

function parseEntry(id, entry, source) {
  const raw = entry?.record;
  if (!isObject(raw) || !isObject(raw.days) || !positive(raw.calls)) return null;
  const lastModifiedSec = positive(entry.lastModifiedSec ?? raw.lastModifiedSec);
  if (!lastModifiedSec) return null;
  const record = sanitizeUsageRecord(id, raw);
  if (!hasRealUsageRecord(record)) return null;
  let total = 0;
  for (const day of Object.values(record.days)) total += positive(day?.total);
  if (!total) return null;
  const stepCount = positive(entry.stepCount ?? record.stepCount);
  const dbMtimeSec = positive(entry.dbMtimeSec) || positive(record.dbMtimeSec);
  const dbSize = positive(entry.dbSize) || positive(record.dbSize);
  const parentId = typeof record.parentId === 'string' && GUID_RE.test(record.parentId) ? record.parentId.toLowerCase() : '';
  const workspace = typeof record.workspace === 'string' ? record.workspace : '';
  const subagent = Boolean(parentId || record.subagent === true);
  const meta = { stepCount, lastModifiedSec, dbMtimeSec, dbSize, parentId, workspace, subagent };
  return {
    id, source, total, ...meta, createdSec: positive(entry.createdSec ?? record.createdSec),
    record: { ...record, ...meta, cascadeId: id },
  };
}

async function readProducer(file, sig) {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  let raw;
  try {
    const st = await handle.stat();
    if (!st.isFile() || signature(st) !== sig) return null;
    raw = JSON.parse(await handle.readFile('utf8'), (key, value) => FORBIDDEN_SCOPE_SEGMENTS.has(key) ? undefined : value);
  } finally {
    await handle.close();
  }
  if (raw?.version !== 1 || !isObject(raw.records)) return null;
  const source = typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : path.basename(file, '.json');
  const entries = [];
  for (const [key, value] of Object.entries(raw.records)) {
    if (!GUID_RE.test(key)) continue;
    const item = parseEntry(key.toLowerCase(), value, source);
    if (item) entries.push(item);
    if (entries.length >= EXTERNAL_USAGE_MAX_PER_FILE) break;
  }
  return { sig, source, entries };
}

export async function loadExternalUsageRecords(tel) {
  const cache = tel._externalUsageFileCache ??= new Map();
  const byId = new Map();
  let files;
  try {
    let dir = tel.resolveExternalUsageDir?.() || resolveExternalUsageDir(tel._externalUsageDirOpt);
    const home = tel._localConversationHomeDir;
    const trusted = resolveTrustedWindowsGeminiRootJunction(path.dirname(dir), home ? { homeDir: home } : undefined);
    if (trusted) dir = path.join(trusted, path.basename(dir));
    const stat = await lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      cache.clear();
      return { byId, files: 0 };
    }
    files = (await readdir(dir)).filter(name => !name.startsWith('.') && name.endsWith('.json'))
      .sort().slice(0, EXTERNAL_USAGE_MAX_FILES).map(name => path.join(dir, name));
  } catch {
    cache.clear();
    return { byId, files: 0 };
  }
  for (const file of cache.keys()) if (!files.includes(file)) cache.delete(file);
  let count = 0;
  for (const file of files) {
    try {
      const st = await lstat(file);
      if (st.isSymbolicLink() || !st.isFile() || !st.size || st.size > EXTERNAL_USAGE_MAX_FILE_BYTES) {
        cache.delete(file);
        continue;
      }
      const sig = signature(st);
      let producer = cache.get(file);
      if (producer?.sig !== sig) {
        cache.delete(file);
        producer = await readProducer(file, sig);
        if (!producer) continue;
        cache.set(file, producer);
      }
      count++;
      for (const item of producer.entries) {
        const prev = byId.get(item.id);
        if (!prev || item.total > prev.total || (item.total === prev.total && item.lastModifiedSec > prev.lastModifiedSec)) {
          byId.set(item.id, item);
        }
      }
    } catch {
      cache.delete(file);
    }
  }
  if (byId.size <= EXTERNAL_USAGE_MAX_TOTAL_RECORDS) return { byId, files: count };
  const newest = [...byId].sort((a, b) => b[1].lastModifiedSec - a[1].lastModifiedSec);
  return { byId: new Map(newest.slice(0, EXTERNAL_USAGE_MAX_TOTAL_RECORDS)), files: count };
}

export async function appendExternalSummaries(tel, list, byId) {
  const pack = await tel.loadExternalUsageRecords?.();
  for (const [id, ext] of pack?.byId || []) {
    if (byId.has(id)) continue;
    const item = {
      id, stepCount: ext.stepCount, lastModifiedSec: ext.lastModifiedSec, createdSec: ext.createdSec || ext.lastModifiedSec,
      ...(ext.dbMtimeSec > 0 ? { dbMtimeSec: ext.dbMtimeSec } : {}),
      ...(ext.dbSize > 0 ? { dbSize: ext.dbSize } : {}),
      diskUnchanged: true, externalSource: ext.source, subagent: Boolean(ext.subagent),
      ...(ext.parentId ? { parentId: ext.parentId } : {}),
      ...(ext.workspace ? { workspace: ext.workspace } : {}),
      title: '', status: '',
    };
    list.push(item);
    byId.set(id, item);
  }
}

// Before the ledger is requested, only extract the rows needed for quota.
// A shared store can emit these before snapshot() verifies the renderer.
export function attachUsageHooks(tel, store) {
  const accepts = scope => {
    const ctx = RPC_ROUTE_STORAGE.getStore();
    const renderer = ctx?.owner === tel && ctx.preferredEntry?.quotaAccountHash;
    return store === tel._lazyStore && (!renderer || scope === renderer);
  };
  store.onTrajectory = async (scope, id, raw, options) => {
    if (!accepts(scope)) return;
    if (tel._lazyUsage) return tel._lazyUsage.ingestLive(scope, id, raw, options);
    if (typeof scope !== 'string') return;
    const { usageRecords, LOCAL_SCOPE } = await import('../../vendor/pulse-dashboard/sidecars/panel/usage.mjs');
    if (!accepts(scope) || scope === LOCAL_SCOPE || (options?.isCurrent && !options.isCurrent())) return;
    if (tel._lazyUsage) return tel._lazyUsage.ingestLive(scope, id, raw, options);
    const rows = usageRecords(raw, id);
    // Match the next ledger's starting revision so its first scan can take over.
    if (rows.length) tel._quotaIntelligence.ingestUsageRows(scope, rows, Date.now(), tel._nextUsageRevision ?? 0, { provisional: true });
  };
  if (tel._lazyUsage) {
    store.onBackgroundResult = (scope, id, jobDb, options) =>
      accepts(scope) && tel._lazyUsage.ingestDisk(scope, id, jobDb, options);
  }
}

// Construct boundaries in local time so DST changes don't shift later hours.
function dayIntervals(key, hours, now) {
  const start = Date.parse(key + 'T00:00:00');
  if (!(start < now) || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return [];
  const boundary = h => new Date(start).setHours(h);
  const calls = Array.isArray(hours) ? hours.slice(0, 24).map(positive) : [];
  const total = calls.reduce((sum, n) => sum + n, 0);
  if (!total) {
    const end = boundary(24);
    return [{ start, end: Math.min(end, now), at: Math.min(now, end - 1), weight: 1 }];
  }
  const intervals = [];
  for (let h = 0; h < calls.length; h++) {
    if (!calls[h]) continue;
    const from = boundary(h), to = Math.min(boundary(h + 1), now);
    if (to > from) intervals.push({ start: from, end: to, at: (from + to) / 2, weight: calls[h] / total });
  }
  return intervals;
}

function windowFraction(intervals, spec) {
  let fraction = 0;
  for (const { start, end, weight } of intervals) {
    const overlap = Math.max(0, Math.min(end, spec.endAt) - Math.max(start, spec.startAt));
    fraction += weight * overlap / (end - start);
  }
  return fraction;
}

// Keep one copy of producer observations across local accounts. Each projection
// still applies its own desktop exclusions, model groups and reset boundaries.
const MAX_TRACKED_MODELS = 2 * EXTERNAL_USAGE_MAX_TOTAL_RECORDS;
const MAX_INCREMENTS = 32768;

function* modelRows(byId) {
  for (const [id, item] of byId) {
    const record = item?.record;
    for (const [key, day] of Object.entries(record?.days || {})) {
      if (!isObject(day) || !/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
      const models = day.models ?? { [day.model || record.model || '']: day };
      for (const [model, m] of Object.entries(models)) {
        if (!isObject(m)) continue;
        yield { id, key, day, model, m, index: JSON.stringify([id, key, model]) };
      }
    }
  }
}

function reading(model, m) {
  const counts = { input: positive(m.input), output: positive(m.output), cacheRead: positive(m.cacheRead),
    cacheWrite: positive(m.cacheWrite), calls: positive(m.calls) };
  const { eqTokens, rawTokens } = computeRowEquivalentTokens({ model, uncached: counts.input, ...counts });
  return { ...counts, eqTokens, rawTokens, total: positive(m.total) || rawTokens };
}

function removeReading(tracker, index, row) {
  for (const d of row.deltas) tracker.increments.delete(d);
  tracker.rows.delete(index);
}

function trackReadings(tracker, byId, specs, now) {
  const { rows, increments } = tracker;
  const seen = new Set();
  for (const { index, day, model, m } of modelRows(byId)) {
    const row = rows.get(index);
    if (!row && rows.size >= MAX_TRACKED_MODELS) continue;
    seen.add(index);
    const next = reading(model, m), last = row?.last;
    if (!row || next.total < last.total) {
      if (row) removeReading(tracker, index, row);
      // Later writes also change day.hours. Preserve the original distribution
      // so those calls cannot move historical tokens between windows.
      rows.set(index, { initial: { ...next }, last: next, deltas: [],
        hours: Array.isArray(day.hours) ? day.hours.slice(0, 24) : null });
      continue;
    }
    if (next.total === last.total) continue;
    let d = row.deltas.at(-1);
    if (!d || now < d.at || now - d.at >= 60000 || new Date(d.at).getHours() !== new Date(now).getHours() ||
        specs.some(s => d.at < s.startAt && s.startAt <= now || d.at < s.endAt && s.endAt <= now)) {
      d = { at: now, eqDelta: 0, rawDelta: 0, callsDelta: 0 };
      row.deltas.push(d);
      increments.set(d, row);
    }
    d.eqDelta += Math.max(0, next.eqTokens - last.eqTokens);
    d.rawDelta += Math.max(0, next.rawTokens - last.rawTokens);
    d.callsDelta += Math.max(0, next.calls - last.calls);
    row.last = next;
  }
  for (const [index, row] of rows) if (!seen.has(index)) removeReading(tracker, index, row);
}

function updateTracker(tracker, byId, specs, now, source) {
  tracker.rows ??= new Map();
  tracker.increments ??= new Map();
  if (tracker.source !== source) {
    trackReadings(tracker, byId, specs, now);
    tracker.source = source;
    tracker.revision = (tracker.revision || 0) + 1;
  }
  // Retired observations still belong in the long-term schedule.
  for (const [d, row] of tracker.increments) {
    if (tracker.increments.size <= MAX_INCREMENTS && d.at >= now - 7 * dayMs) break;
    tracker.increments.delete(d);
    row.deltas.shift();
    row.initial.eqTokens += d.eqDelta;
    row.initial.rawTokens += d.rawDelta;
    row.initial.calls += d.callsDelta;
    tracker.revision++;
  }
}

export function summarizeExternalQuotaUsage(byId, groups, now = Date.now(), excludeIds = null, cache = {}) {
  const { specs, groupInfos } = buildQuotaWindowSpecs(groups);
  const active = specs.filter(s => s.endAt > now && !groups.find(g => g.id === s.groupId).windows[s.window].expired);
  const tracker = cache.tracker ??= {};
  const digest = createHash('sha256');
  for (const [id, item] of byId) {
    digest.update(JSON.stringify([id, item?.total, item?.lastModifiedSec, item?.source]));
    // In-memory providers may change individual models without changing the
    // record total. File producers already supply their full stat signatures.
    if (!cache.producers?.length && item?.record) digest.update(JSON.stringify(item.record.days ?? {}));
  }
  const source = digest.update(JSON.stringify([cache.files, cache.producers])).digest('hex');
  updateTracker(tracker, byId, specs, now, source);
  const sig = createHash('sha256').update(JSON.stringify([source, tracker.revision, groupInfos,
    active.map(s => [s.id, s.resetMinute, s.endAt]), [...byId.keys()].filter(id => excludeIds?.has(id.toLowerCase()))])).digest('hex');
  if (cache.unchanged?.(sig)) return null;

  const activityHistogram = createActivityHistogram(now), quotaWindows = {};
  for (const { id, resetMinute } of active) {
    quotaWindows[id] = { resetMinute, observedEqTokens: 0, observedTokens: 0, requests: 0 };
  }
  const windowsByModel = new Map();
  let timeSensitive = false;
  for (const { id, key, day, model, m, index } of modelRows(byId)) {
    if (excludeIds?.has(id.toLowerCase())) continue;
    const row = tracker.rows.get(index);
    const initial = row?.initial ?? reading(model, m);
    const intervals = dayIntervals(key, row ? row.hours : day.hours, now);
    if (!windowsByModel.has(model)) {
      const gid = classifyQuotaGroupId(groupInfos, model);
      windowsByModel.set(model, active.filter(s => s.groupId === gid));
    }
    const windows = windowsByModel.get(model);
    for (const i of intervals) addActivity(activityHistogram, i.at, initial.eqTokens * i.weight);
    for (const spec of windows) {
      const fraction = windowFraction(intervals, spec);
      const w = quotaWindows[spec.id];
      w.observedEqTokens += initial.eqTokens * fraction;
      w.observedTokens += initial.rawTokens * fraction;
      w.requests += initial.calls * fraction;
      // A partial live hour can change overlap even without a producer write.
      if (intervals.some(i => i.end === now && i.start < spec.startAt && spec.startAt <= now)) timeSensitive = true;
    }
    for (const d of row?.deltas || []) {
      addActivity(activityHistogram, d.at, d.eqDelta);
      for (const spec of windows) {
        if (d.at < spec.startAt || d.at >= spec.endAt) continue;
        const w = quotaWindows[spec.id];
        w.observedEqTokens += d.eqDelta;
        w.observedTokens += d.rawDelta;
        w.requests += d.callsDelta;
      }
    }
  }
  for (const w of Object.values(quotaWindows)) w.requests = Math.round(w.requests);
  return { sig: timeSensitive ? sig + ':' + now : sig, activityHistogram, quotaWindows };
}

export async function syncExternalQuotaUsage(tel, qi, accountKey, store, now = Date.now(), force = false) {
  if (typeof accountKey !== 'string' || !qi.groupsFor(accountKey).length ||
      typeof tel.loadExternalUsageRecords !== 'function') return;
  const checks = tel._externalQuotaChecks ??= new Map();
  const previous = checks.get(accountKey);
  if (!force && previous && now >= previous.at && now - previous.at < 15000 && qi.hasExternalHydration(accountKey)) return;
  // The readings are shared, so a late response from another account must
  // not look like a producer reset. Only supersede reads that actually completed.
  const tracker = tel._externalQuotaTracker ??= { sequence: 0, applied: 0 };
  const check = { at: now, sequence: ++tracker.sequence };
  checks.delete(accountKey);
  checks.set(accountKey, check);
  if (checks.size > 16) checks.delete(checks.keys().next().value);
  const pack = await tel.loadExternalUsageRecords();
  if (!pack?.byId || checks.get(accountKey) !== check) return;
  if (check.sequence < tracker.applied) {
    checks.delete(accountKey);
    return;
  }
  tracker.applied = check.sequence;
  const summaries = store?.client?.reader?.summaries;
  const ids = summaries instanceof Map ? [...summaries.keys()] : Object.keys(summaries || {});
  const excluded = new Set(ids.map(id => id.toLowerCase()));
  const summary = summarizeExternalQuotaUsage(pack.byId, qi.groupsFor(accountKey), now, excluded, {
    tracker,
    files: pack.files, producers: Array.from(tel._externalUsageFileCache?.values() || [], p => p.sig).sort(),
    unchanged: sig => qi.hasExternalHydration(accountKey, sig),
  });
  if (summary) qi.hydrateExternalUsage(accountKey, summary, now);
}
