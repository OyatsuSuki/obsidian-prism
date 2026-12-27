import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { computeMetricsSnapshotSig } from '../src/daemon/metrics-delta.mjs';
import { TelemetrySubsystem } from '../src/daemon/telemetry-subsystem.mjs';
import { UsageLedger } from '../vendor/pulse-dashboard/sidecars/panel/usage.mjs';
import * as keys from '../vendor/pulse-dashboard/sidecars/panel/usage-keys.mjs';

const hour = 3600000, day = 24 * hour, now = new Date(2026, 4, 11, 12, 30).getTime();
const account = 'a'.repeat(64), other = 'b'.repeat(64), cid = '12345678-1234-1234-1234-123456789abc';
const groupId = 'custom-gemini-pool';
function groups(rem = 1, week = rem, t = now) {
  const bucket = (remaining, ms) => ({ available: true, remaining, resetAt: new Date(t + ms).toISOString() });
  return [{ id: groupId, windows: { '5h': bucket(rem, 2.5 * hour), weekly: bucket(week, 3.5 * day) } }];
}
const row = (id, uncached, at = now, model = 'Gemini Pro') =>
  ({ id: String(id).padStart(64, '0'), at, model, uncached, cacheRead: 0, cacheWrite: 0, output: 0 });
const tmp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-qi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const pool = (qi, t = now) => qi.buildSnapshot(account, [], t).pools[groupId];
const win = (qi, t = now) => pool(qi, t).windows['5h'];

test('token tiers weight the 4 usage fields independently of the raw total', () => {
  for (const [model, eqTokens] of [['opus-4', 550], ['flash-lite', 55], ['haiku', 55], ['Lite', 55],
    ['Gemini Flash', 77], ['Sonnet', 220], ['gpt', 220], ['neon', 220], ['unknown', 220]]) {
    assert.deepEqual(keys.computeRowEquivalentTokens({ model, uncached: 100, cacheRead: 900, cacheWrite: 8, output: 4 }),
      { eqTokens, rawTokens: 1012 });
  }
});

test('estimate-only changes invalidate the metrics signature, transient time does not', () => {
  const w = { effectiveRemaining: .72, expectedRemaining: .5, confidence: 'medium', history: [] };
  const sig = (patch, updatedAt = 1) => computeMetricsSnapshotSig({
    quotaIntelligence: { updatedAt, pools: { id: { windows: { weekly: { ...w, ...patch } } } } },
  });
  assert.equal(sig({}), sig({ effectiveRemaining: .721 }, 2));
  for (const value of [{ effectiveRemaining: .63 }, { expectedRemaining: .6 }, { currentEstimatedCapacityEq: 220 },
    { baselineCapacityEq: 200 }, { confidence: 'high' }, { history: [{}] }]) assert.notEqual(sig({}), sig(value));
});

test('JSON and worker scans produce the same account-specific counts and decayed local activity', async t => {
  const ledger = new UsageLedger(tmp(t));
  const rows = [row(1, 10), row(2, 20, now - 28 * day), row(3, 100, now, 'Claude'), row(4, 40, null)];
  rows[0].output = 2;
  await ledger.ingestRows(account, cid, rows);
  // A larger copy of a request in a different account wins the all-local
  // ledger total but must not change the quota account's histogram.
  await ledger.ingestRows(other, cid, [row(5, 300), row(1, 9000)]);
  const summary = () => ledger.summary('all', now, { groups: groups(.8), quotaAccount: account });
  const memory = await summary();
  const count = memory.quotaWindows[groupId + ':5h'];
  assert.equal(count.observedEqTokens, 20);
  assert.equal(count.observedTokens, 12);
  assert.equal(count.requests, 1);
  assert.equal(memory.activityHistogram.weekday[12], 130);
  assert.equal(memory.activityHistogram.activeDays.length, 2);
  await ledger.ingestDiskRows(account, cid, { records: rows });
  await summary();
  await ledger.diskSummaryPending;
  const disk = await summary();
  assert.ok(!disk.summaryStale);
  assert.deepEqual(disk.activityHistogram, memory.activityHistogram);
  assert.deepEqual(disk.quotaWindows, memory.quotaWindows);
});

async function engine(dataDir) {
  const { QuotaIntelligenceStore } = await import('../src/daemon/quota-intelligence.mjs');
  return new QuotaIntelligenceStore({ dataDir, now: () => now });
}

test('20% steps interpolate with a clamp, snap on refresh and reject external drops', async () => {
  const qi = await engine();
  const observe = rem => qi.observeQuotaGroups(account, groups(rem), now);
  observe(1);
  qi.ingestUsageRows(account, [row(1, 200), row(1, 200)]);
  observe(.8);
  assert.equal(win(qi).confidence, 'high');
  assert.equal(win(qi).stepGranularity, .2);
  assert.equal(win(qi).currentEstimatedCapacityEq, 1000);
  qi.ingestUsageRows(account, [row(2, 170)]);
  observe(.8);
  assert.equal(win(qi).officialRemaining, .8);
  assert.equal(win(qi).interpolatedDelta, -.17);
  assert.equal(win(qi).isInterpolated, true);
  qi.ingestUsageRows(account, [row(3, 110)]);
  assert.equal(win(qi).interpolatedDelta, -.23);
  observe(.6);
  assert.equal(win(qi).interpolatedDelta, 0);
  observe(.5);
  assert.equal(win(qi).anomalyFiltered, true);
  qi.ingestUsageRows(account, [row(4, 10)]);
  observe(.4);
  assert.equal(win(qi).observedRequests, 4);
  assert.equal(win(qi).currentEstimatedCapacityEq, 1000);
  assert.ok(Math.abs(win(qi).localCoverageRatio - 2 / 3) < 1e-10);
  assert.equal(win(qi).confidence, 'medium');
  assert.equal(win(qi).stepGranularity, .1);
});

test('weighted medians favor large steps, retain raw counts and discount 90% cache hits', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(), now);
  qi.ingestUsageRows(account, [{ ...row(1, 100), cacheRead: 900 }]);
  qi.observeQuotaGroups(account, groups(.95), now);
  assert.equal(win(qi).currentEstimatedCapacityEq, 3800);
  assert.equal(win(qi).currentEstimatedCapacityRaw, 20000);
  assert.equal(win(qi).confidence, 'medium');
  qi.ingestUsageRows(account, [row(2, 400)]);
  qi.observeQuotaGroups(account, groups(.85), now);
  assert.equal(win(qi).confidence, 'high');
  assert.equal(win(qi).currentEstimatedCapacityEq, 4000);
  assert.equal(win(qi).currentEstimatedCapacityRaw, 4000);
  assert.equal(win(qi).observedRawTokens, 1400);
});

test('initial mid-window rows calibrate at low confidence without double interpolation on rehydration', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(.75), now);
  const usage = { quotaWindows: { [groupId + ':5h']: { observedEqTokens: 250, observedTokens: 300, requests: 2 } } };
  qi.hydrateUsage(account, usage);
  assert.equal(win(qi).confidence, 'low');
  assert.equal(win(qi).currentEstimatedCapacityEq, 1000);
  assert.equal(win(qi).localCoverageRatio, null);
  assert.equal(win(qi).interpolatedDelta, 0);
  qi.ingestUsageRows(account, [row(10, 50)]);
  qi.hydrateUsage(account, usage);
  assert.equal(win(qi).observedEqTokens, 300);
  assert.equal(win(qi).interpolatedDelta, -.0417);
  qi.observeQuotaGroups(account, groups(.7), now);
  assert.equal(win(qi).currentEstimatedCapacityEq, 1000);
  assert.equal(win(qi).interpolatedDelta, 0);
});

test('jitter does not roll a window, history is bounded and medium/high samples define the baseline', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(), now);
  qi.ingestUsageRows(account, [row(1, 100)]);
  qi.observeQuotaGroups(account, groups(.9, .9, now + 120000), now);
  assert.equal(win(qi).history.length, 0);
  for (let i = 1; i <= 18; i++) {
    const t = now + i * 7 * day;
    qi.observeQuotaGroups(account, groups(1, 1, t), t);
    assert.equal(win(qi, t).history.length, Math.min(i, 16));
    assert.equal(pool(qi, t).windows.weekly.history.length, Math.min(i, 12));
    assert.equal(win(qi, t).observedEqTokens, 0);
    qi.ingestUsageRows(account, [row(i + 1, 400, t)], t);
    qi.observeQuotaGroups(account, groups(.8, .8, t), t);
    if (i === 1) {
      assert.equal(win(qi, t).baselineCapacityEq, 1000);
      assert.equal(win(qi, t).capacityDeltaRatio, 1);
      assert.equal(win(qi, t).history[0].capacityEq, 1000);
    }
  }
  assert.equal(win(qi).baselineCapacityRaw, 2000);
  assert.equal(Object.keys(qi.buildSnapshot(other, [], now).pools).length, 0);
});

test('A request at reset is counted only in the next window by live ingestion and ledger scans', async t => {
  const qi = await engine(), ledger = new UsageLedger(tmp(t));
  const ending = groups(.2), starting = groups(1);
  for (const [name, span] of [['5h', 5 * hour], ['weekly', 7 * day]]) {
    ending[0].windows[name].resetAt = new Date(now).toISOString();
    starting[0].windows[name].resetAt = new Date(now + span).toISOString();
  }
  const rows = [row(1, 10, now - 1), row(2, 20, now)];
  qi.observeQuotaGroups(account, ending, now - 1);
  qi.ingestUsageRows(account, rows, now);
  await ledger.ingestRows(account, cid, rows);
  const check = async (groups, expected) => {
    const summary = await ledger.summary(account, now, { groups, quotaAccount: account });
    for (const name of ['5h', 'weekly']) {
      const live = pool(qi).windows[name], scan = summary.quotaWindows[groupId + ':' + name];
      assert.deepEqual([live.observedRequests, live.observedEqTokens], [1, expected], 'live ' + name);
      assert.deepEqual([scan.requests, scan.observedEqTokens], [1, expected], 'scan ' + name);
    }
  };
  await check(ending, 10);
  qi.observeQuotaGroups(account, starting, now);
  await check(starting, 20);
});

test('idle and pace boundaries honor the more urgent window and rounded deltas', async () => {
  const qi = await engine();
  for (const [remaining, status, severity] of [[1, 'slow', 0], [.6, 'slow', 0], [.55, 'on_pace', 0],
    [.45, 'on_pace', 0], [.4499, 'fast', 1], [.3, 'critical', 2], [0, 'critical', 2]]) {
    qi.observeQuotaGroups(account, groups(remaining, .35), now);
    const w = win(qi);
    assert.equal(w.paceStatus, status);
    assert.equal(w.severity, severity);
    assert.equal(w.expectedRemaining, .5);
    assert.equal(pool(qi).summaryPace.primaryWindow, severity === 2 ? '5h' : 'weekly');
  }
  assert.equal(win(qi, now + 2.5 * hour).expectedRemaining, null);
  assert.equal(win(qi, now - 2.49 * hour).expectedRemaining, null);
});

test('local schedule shrinks to linear, then matures and decreases during quiet hours too', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(.7), now);
  for (let i = 0; i < 12; i++) {
    qi.ingestUsageRows(account, [row(i, 100, now - i * day - hour)]);
    if (![1, 6, 11].includes(i)) continue;
    const snap = qi.buildSnapshot(account, [], now);
    const weekly = pool(qi).windows.weekly;
    assert.equal(snap.scheduleProfile.activeDays, i + 1);
    assert.equal(snap.scheduleProfile.maturity, i === 1 ? 0 : i === 6 ? .5 : 1);
    assert.equal(snap.scheduleProfile.mode, i === 1 ? 'linear' : i === 6 ? 'blended' : 'schedule');
    assert.equal(weekly.usesScheduleWeighting, i > 1);
    assert.equal(win(qi).usesScheduleWeighting, false);
    assert.equal(win(qi).linearExpectedRemaining, .5);
    if (i === 1) assert.equal(weekly.expectedRemaining, .5);
    else assert.ok(weekly.expectedRemaining < .5);
  }
  let last = 2;
  for (let t = now - 3.5 * day; t <= now + 3.5 * day; t += hour / 2) {
    const expected = pool(qi, t).windows.weekly.scheduleExpectedRemaining;
    assert.ok(expected < last && expected >= 0);
    last = expected;
  }
  assert.equal(last, 0);
  assert.equal(qi.buildSnapshot(account, [], now + 61 * day).scheduleProfile.activeDays, 0);
});

test('atomic sync flush survives restart, keeps accounts apart and refuses linked state', async t => {
  const dir = tmp(t), file = path.join(dir, 'quota-intelligence-v1.json');
  const qi = await engine(dir);
  qi.observeQuotaGroups(account, groups(), now);
  qi.ingestUsageRows(account, [row(1, 100)]);
  qi.observeQuotaGroups(account, groups(.9), now);
  qi.observeQuotaGroups(other, groups(.4), now);
  const pending = qi.flushAsync();
  qi.ingestUsageRows(account, [row(2, 50)]);
  qi.dispose();
  await pending;
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const restored = await engine(dir);
  restored.ingestUsageRows(account, [row(2, 50)]);
  assert.equal(win(restored).interpolatedDelta, -.05);
  assert.equal(restored.buildSnapshot(other, [], now).pools[groupId].windows.weekly.officialRemaining, .4);
  restored.dispose();
  if (process.platform === 'win32') return;
  const target = file + '.target';
  fs.renameSync(file, target);
  fs.symlinkSync(target, file);
  const linked = await engine(dir);
  assert.equal(pool(linked), undefined);
  linked.observeQuotaGroups(account, groups(.2), now);
  await linked.flushAsync();
  linked.dispose();
  assert.ok(fs.lstatSync(file).isSymbolicLink());
});

test('real MetricsStore forced native polling keeps the cached account without quota or usage calls', async t => {
  const { MetricsStore } = await import('../vendor/pulse-dashboard/sidecars/panel/store.mjs');
  const dir = tmp(t), tel = new TelemetrySubsystem();
  tel._telemetryDataDir = dir;
  let upstream = 0, scans = 0;
  const store = new MetricsStore({
    discover: async () => ({ pid: 7 }), call: async () => { upstream++; throw Error('unexpected RPC'); },
  }, { dataDir: dir, background: null });
  tel._lazyStore = store;
  store.serverPid = 7;
  store.identity = account;
  store.quota = groups(.8, .7, Date.now());
  store.quotaAt = Date.now();
  tel._lazyUsage = { snapshot: async () => { scans++; } };
  const collect = await tel.ensureMetricsCollector();
  const full = await collect({ selectLatest: false });
  assert.equal(full.quotaIntelligence.pools[groupId].summaryPace.primaryWindow, 'weekly');
  for (let i = 0; i < 2; i++) {
    const snap = await (await tel.ensureMetricsCollector())({ selectLatest: false, includeQuota: false, force: true });
    assert.deepEqual(snap.groups, []);
    assert.equal(snap.quotaIntelligence.pools[groupId].windows['5h'].officialRemaining, .8);
    assert.equal(snap.usage, null);
  }
  assert.equal(store.identity, null);
  assert.equal(upstream, 0);
  assert.equal(scans, 0);
  store.identity = other;
  const switched = await collect({ selectLatest: false, includeQuota: false });
  assert.deepEqual(Object.keys(switched.quotaIntelligence.pools), []);
  await tel.disposeAll();
  const restored = await engine(dir);
  assert.equal(win(restored).officialRemaining, .8);
  restored.dispose();
});

test('collector feeds live and background rows once, then hydrates the ledger without exposing hashes', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = tmp(t), tel = new TelemetrySubsystem();
  tel._telemetryDataDir = dir;
  const at = Date.now();
  const store = {
    identity: account, epoch: 1, sessions: new Map(), client: {},
    snapshot: async () => ({ groups: groups(.8, .8, at) }),
  };
  tel._lazyStore = store;
  const collect = await tel.ensureMetricsCollector();
  const usage = await tel.ensureLazyDesktopUsage();
  usage.lastSync = Date.now();
  usage.scope = account;
  usage.scopeEpoch = store.epoch;
  await usage.ledger.ingestRows(account, cid, [row(1, 100, at - hour)]);
  const first = await collect({ includeUsage: true });
  const read = snap => snap.quotaIntelligence.pools[groupId].windows['5h'];
  assert.equal(read(first).currentEstimatedCapacityEq, 500);
  assert.equal(read(first).interpolatedDelta, 0);
  assert.ok(!JSON.stringify(first).includes(row(1, 100).id));
  const raw = { trajectory: { generatorMetadata: [{ chatModel: {
    responseModel: 'Gemini Pro', chatStartMetadata: { createdAt: new Date().toISOString() },
    usage: { responseId: 'live', outputTokens: 5 },
  } }] } };
  await store.onTrajectory(account, cid, raw, { isCurrent: () => false });
  assert.equal(read(await collect({})).observedRequests, 1);
  for (let i = 0; i < 2; i++) await store.onTrajectory(account, cid, raw);
  assert.equal(read(await collect({})).observedEqTokens, 125);
  const file = path.join(dir, 'job.sqlite'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE usage(j TEXT)');
  const add = db.prepare('INSERT INTO usage VALUES(?)');
  add.run(JSON.stringify(row(1, 100, at - hour)));
  add.run(JSON.stringify(row(2, 75, Date.now())));
  db.close();
  await store.onBackgroundResult(account, cid, file);
  const last = read(await collect({ includeQuota: false }));
  assert.equal(last.observedRequests, 3);
  assert.equal(last.observedEqTokens, 200);
  await tel.disposeAll();
});

test('a summary completing after rollover cannot charge the previous window to the new one', async t => {
  const ledger = new UsageLedger(tmp(t)), qi = await engine();
  await ledger.ingestRows(account, cid, [row(1, 100)]);
  const original = groups(.8);
  qi.observeQuotaGroups(account, original, now);
  const summary = await ledger.summary(account, now, { groups: original, quotaAccount: account });
  const next = groups(1);
  next[0].windows['5h'].resetAt = new Date(now + 7.5 * hour).toISOString();
  qi.observeQuotaGroups(account, next, now + 5 * hour);
  qi.hydrateUsage(account, summary);
  assert.equal(win(qi, now + 5 * hour).observedEqTokens, 0);
  assert.equal(pool(qi, now + 5 * hour).windows.weekly.observedEqTokens, 100);
});

test('direct DesktopUsage snapshots feed history, large background jobs feed all new rows in order', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = tmp(t), tel = new TelemetrySubsystem();
  tel._telemetryDataDir = dir;
  const at = Date.now();
  const store = { identity: account, epoch: 0, client: {}, sessions: new Map() };
  tel._lazyStore = store;
  const usage = await tel.ensureLazyDesktopUsage();
  t.after(() => tel.disposeAll());
  const active = groups(.8, .8, at);
  const qi = tel._quotaIntelligence;
  qi.observeQuotaGroups(account, active, at);
  await usage.ledger.ingestRows(account, cid, [row(1, 200, at - hour)]);
  await usage.snapshot({ sync: false, groups: active });
  assert.equal(win(qi, at).observedEqTokens, 200);
  const file = path.join(dir, 'large.sqlite'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE usage(j TEXT); BEGIN');
  const add = db.prepare('INSERT INTO usage VALUES(?)');
  for (let i = 2; i <= 2101; i++) add.run(JSON.stringify(row(i, 1, at)));
  db.exec('COMMIT');
  db.close();
  await store.onBackgroundResult(account, cid, file);
  assert.equal(win(qi, at).observedRequests, 2101);
  assert.equal(win(qi, at).observedEqTokens, 2300);
  await store.onBackgroundResult(account, cid, file);
  assert.equal(win(qi, at).observedRequests, 2101);
});

test('a low-confidence history sample cannot skew a later clean baseline', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(.8), now);
  qi.hydrateUsage(account, { quotaWindows: { [groupId + ':5h']: { observedEqTokens: 200, observedTokens: 300, requests: 2 } } });
  const t = now + 5 * hour;
  qi.observeQuotaGroups(account, groups(1, 1, t), t);
  assert.equal(win(qi, t).baselineCapacityEq, 1000);
  qi.ingestUsageRows(account, [row(4, 50, t)], t);
  assert.equal(win(qi, t).isInterpolated, true);
  qi.observeQuotaGroups(account, groups(.9, 1, t), t);
  qi.observeQuotaGroups(account, groups(1, 1, t + 5 * hour), t + 5 * hour);
  assert.equal(win(qi, t).baselineCapacityEq, 500);
  assert.equal(win(qi, t).baselineCapacityRaw, 500);
});

test('an anonymous group stays bound to its collector across native polls, never another store', async t => {
  const tel = new TelemetrySubsystem();
  tel._telemetryDataDir = tmp(t);
  t.after(() => tel.disposeAll());
  tel._lazyStore = { snapshot: async ({ includeQuota }) => ({ groups: includeQuota ? groups(.9, .9, Date.now()) : [] }) };
  const collect = await tel.ensureMetricsCollector();
  const first = await collect({});
  assert.equal(first.quotaIntelligence.pools[groupId].windows['5h'].officialRemaining, .9);
  assert.equal((await collect({ includeQuota: false })).quotaIntelligence.pools[groupId].groupId, groupId);
  tel._lazyStore = { snapshot: async () => ({ groups: [] }) };
  const fresh = await (await tel.ensureMetricsCollector())({ includeQuota: false });
  assert.equal(fresh.quotaIntelligence.pools[groupId], undefined);
});

test('half-percent drops settle interpolation while calibration waits for a 2% drop', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(1), now);
  qi.ingestUsageRows(account, [row(1, 50)]);
  qi.observeQuotaGroups(account, groups(.95), now);
  for (let i = 1; i <= 10; i++) {
    qi.ingestUsageRows(account, [row(i + 1, 5)]);
    qi.observeQuotaGroups(account, groups(.95 - .005 * i), now);
    assert.equal(win(qi).interpolatedDelta, 0);
  }
  assert.equal(win(qi).stepGranularity, .02);
  assert.equal(win(qi).confidence, 'high');
  assert.equal(win(qi).currentEstimatedCapacityEq, 1000);
  assert.equal(win(qi).currentEstimatedCapacityRaw, 1000);
});

test('pending requests survive restart before initial quota and after a reset', async t => {
  const dir = tmp(t);
  let qi = await engine(dir);
  const early = row(1, 100);
  qi.ingestUsageRows(account, [early]);
  qi.dispose();
  qi = await engine(dir);
  qi.ingestUsageRows(account, [early]);
  qi.observeQuotaGroups(account, groups(.9), now);
  assert.equal(win(qi).observedEqTokens, 100);
  const next = now + 5 * hour;
  const pending = row(2, 40, next);
  qi.ingestUsageRows(account, [pending], next);
  qi.dispose();
  qi = await engine(dir);
  qi.ingestUsageRows(account, [pending], next);
  const active = groups(.9);
  active[0].windows['5h'] = groups(.9, .9, next)[0].windows['5h'];
  qi.observeQuotaGroups(account, active, next);
  assert.equal(win(qi, next).observedEqTokens, 40);
  assert.equal(win(qi, next).observedRequests, 1);
  assert.equal(pool(qi, next).windows.weekly.observedEqTokens, 140);
  qi.dispose();
});

test('quota signature reflects counts, anomaly flags and schedule profile without clock noise', () => {
  const sig = (w, profile) => computeMetricsSnapshotSig({ quotaIntelligence: {
    scheduleProfile: profile, pools: { pool: { windows: { '5h': w } } },
  } });
  for (const patch of [{ observedEqTokens: 30 }, { observedRawTokens: 5 }, { observedRequests: 2 },
    { anomalyFiltered: true }, { localCoverageRatio: .75 }, { usesScheduleWeighting: true }]) {
    assert.notEqual(sig({}), sig(patch));
  }
  assert.notEqual(sig({}, { activeDays: 2 }), sig({}, { activeDays: 3 }));
  assert.notEqual(sig({}, { maturity: .3 }), sig({}, { maturity: .4 }));
  assert.notEqual(sig({}, { mode: 'blended' }), sig({}, { mode: 'schedule' }));
  assert.equal(sig({ expectedRemaining: .431 }), sig({ expectedRemaining: .432 }));
});

test('external hours weight each model by elapsed local time and exclude desktop conversations', async () => {
  const { summarizeExternalQuotaUsage } = await import('../src/daemon/telemetry-external.mjs');
  const active = groups(.99);
  // Starts at 10:30. Half the 10:00 calls and all calls so far at 12:30 are in range.
  active[0].windows['5h'].resetAt = new Date(now + 3 * hour).toISOString();
  active.push({ id: '3p', windows: structuredClone(active[0].windows) });
  active[1].windows['5h'].resetAt = new Date(now + 4.75 * hour).toISOString(); // 12:15
  const hours = Array(24).fill(0);
  hours[10] = 2;
  hours[12] = 2;
  const counts = { input: 100, cacheRead: 900, cacheWrite: 8, output: 4, calls: 8, total: 1012 };
  const models = { 'gemini-4-neon': counts, 'claude-opus-5-5-high': counts };
  const entry = { total: 2024, lastModifiedSec: 12, record: { days: { '2026-05-11': { hours, models } } } };
  const byId = new Map([[cid, entry], ['other', entry]]);
  const project = () => summarizeExternalQuotaUsage(byId, active, now, new Set([cid]));
  const { quotaWindows: windows, activityHistogram: hist, sig } = project();
  const values = w => [w.observedEqTokens, w.observedTokens, w.requests];
  assert.deepEqual(values(windows[groupId + ':5h']), [165, 759, 6]);
  assert.deepEqual(values(windows['3p:5h']), [137.5, 253, 2]);
  assert.deepEqual(values(windows['3p:weekly']), [550, 1012, 8]);
  assert.equal(hist.weekday.length + hist.weekend.length, 48);
  assert.deepEqual(hist.weekday.flatMap((n, i) => n ? [i] : []), [10, 12]);
  assert.ok(hist.weekday[12] > 384 && hist.weekday[12] <= 385);
  assert.equal(sig, project().sig);
  assert.notEqual(sig, summarizeExternalQuotaUsage(byId, active, now).sig);
  active[0].windows['5h'].resetAt = new Date(now + 2 * hour).toISOString();
  assert.notEqual(sig, project().sig);
  const fallback = { record: { days: { '2026-05-11': { model: 'Gemini', input: 1250, calls: 25 } } } };
  const dayOnly = summarizeExternalQuotaUsage(new Map([[cid, fallback]]), groups(), now);
  assert.deepEqual(values(dayOnly.quotaWindows[groupId + ':5h']), [250, 250, 5]);
  assert.equal(dayOnly.activityHistogram.weekday[12], 1250);
});

test('desktop and external history merge distinct days and bins without overwriting either scan', async () => {
  const qi = await engine(), combined = await engine();
  const desktop = keys.createActivityHistogram(now - day), external = keys.createActivityHistogram(now);
  const expected = keys.createActivityHistogram(now);
  for (let i = 1; i <= 10; i++) {
    const at = now - i * day - hour;
    keys.addActivity(i <= 5 ? desktop : external, at, i * 100);
    keys.addActivity(expected, at, i * 100);
  }
  for (const h of [external, expected]) keys.addActivity(h, now - day, 800);
  for (const store of [qi, combined]) store.observeQuotaGroups(account, groups(.8), now);
  combined.hydrateUsage(account, { activityHistogram: expected });
  qi.hydrateExternalUsage(account, { activityHistogram: external, sig: 'v1' });
  qi.hydrateUsage(account, { activityHistogram: desktop });
  qi.hydrateExternalUsage(account, { activityHistogram: external, sig: 'v2' });
  assert.equal(qi.buildSnapshot(account, [], now).scheduleProfile.activeDays, 10);
  const remaining = store => pool(store).windows.weekly.scheduleExpectedRemaining;
  assert.ok(Math.abs(remaining(qi) - remaining(combined)) < 1e-12);
  assert.equal(qi.accounts.get(account).histogram.activeDays.length, 5);
});

test('external hydration anchors history once and preserves live deltas across desktop scans and restarts', async t => {
  const dir = tmp(t);
  let qi = await engine(dir);
  qi.observeQuotaGroups(account, groups(.9));
  const resetMinute = Math.round((now + 2.5 * hour) / 60000);
  const counts = (n, shift = 0) => ({ [groupId + ':5h']: {
    observedEqTokens: n, observedTokens: 2 * n, requests: n / 10, resetMinute: resetMinute + shift,
  } });
  const sync = (n, shift) => qi.hydrateExternalUsage(account, { quotaWindows: counts(n, shift) });
  const totals = () => [win(qi).observedEqTokens, win(qi).observedRawTokens, win(qi).observedRequests];
  sync(100, 2);
  assert.equal(win(qi).interpolatedDelta, 0);
  sync(400, 3);
  assert.deepEqual(totals(), [100, 200, 10]);
  sync(150);
  qi.hydrateUsage(account, { revision: 1, quotaWindows: counts(30) });
  assert.deepEqual(totals(), [180, 360, 18]);
  assert.equal(win(qi).interpolatedDelta, -.0278);
  qi.dispose();
  qi = await engine(dir);
  sync(150);
  assert.deepEqual(totals(), [180, 360, 18]);
  qi.observeQuotaGroups(account, groups(.85));
  assert.equal(win(qi).currentEstimatedCapacityEq, 1000);
  assert.equal(win(qi).currentEstimatedCapacityRaw, 2000);
  sync(50);
  assert.deepEqual(totals(), [80, 160, 8]);
  qi.hydrateExternalUsage(account, { quotaWindows: {} });
  assert.deepEqual(totals(), [30, 60, 3]);
  assert.equal(win(qi).interpolatedDelta, 0);
  sync(100);
  assert.equal(win(qi).interpolatedDelta, -.0575);
  qi.dispose();
});

test('continuous estimates start at 0.5% and use the whole window across tiny drops and restarts', async t => {
  const dir = tmp(t);
  let qi = await engine(dir);
  qi.observeQuotaGroups(account, groups(.9880303, .9932081));
  qi.ingestUsageRows(account, [row(1, 100, now - 1)]);
  for (const [w, used] of [[win(qi), .0119697], [pool(qi).windows.weekly, .0067919]]) {
    assert.equal(w.confidence, 'low');
    assert.equal(w.localCoverageRatio, null);
    assert.equal(w.currentEstimatedCapacityEq, 100 / used);
    assert.equal(w.currentEstimatedCapacityRaw, 100 / used);
  }
  for (let i = 1; i <= 3; i++) {
    qi.ingestUsageRows(account, [row(i + 1, 4)]);
    qi.observeQuotaGroups(account, groups(.9880303 - .002 * i, .9932081));
    assert.equal(win(qi).stepGranularity, null);
    assert.equal(win(qi).interpolatedDelta, 0);
    assert.equal(win(qi).confidence, 'low');
    if (i === 1) assert.equal(win(qi).currentEstimatedCapacityEq, 104 / .0139697);
  }
  qi.dispose();
  qi = await engine(dir);
  assert.equal(win(qi).currentEstimatedCapacityEq, 112 / .0179697);
  const next = now + 5 * hour;
  qi.observeQuotaGroups(account, groups(1, 1, next), next);
  assert.deepEqual(win(qi, next).history, []);
  qi.ingestUsageRows(account, [row(9, 10, next)], next);
  qi.observeQuotaGroups(account, groups(.996, 1, next), next);
  assert.equal(win(qi, next).confidence, 'none');
  qi.observeQuotaGroups(account, groups(.995, 1, next), next);
  assert.equal(win(qi, next).confidence, 'low');
  qi.dispose();
});

test('expired external counts remain available for rollover until the next active window', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(.9));
  const end = now + 2.5 * hour;
  qi.hydrateExternalUsage(account, { quotaWindows: { [groupId + ':5h']: {
    observedEqTokens: 100, observedTokens: 200, requests: 1, resetMinute: Math.round(end / 60000),
  } } });
  qi.hydrateExternalUsage(account, { quotaWindows: {} }, end);
  qi.observeQuotaGroups(account, groups(1, 1, now + 5 * hour), end);
  assert.equal(win(qi, end).baselineCapacityEq, 1000);
  assert.equal(win(qi, end).observedEqTokens, 0);
});

test('v1 windows accept absent external fields and reject invalid external totals and flags', async t => {
  const dir = tmp(t), file = path.join(dir, 'quota-intelligence-v1.json');
  const qi = await engine(dir);
  qi.observeQuotaGroups(account, groups(.9));
  qi.ingestUsageRows(account, [row(1, 100)]);
  qi.dispose();
  const data = JSON.parse(fs.readFileSync(file));
  const windows = data.accounts[0][1].windows[groupId];
  for (const key of ['extObservedEq', 'extObservedRaw', 'extObservedRequests', 'extHydrated']) delete windows.weekly[key];
  for (const patch of [{ extObservedEq: -1 }, { extObservedRaw: '1' }, { extObservedRequests: 1.2 },
    { extHydrated: 1 }, { extObservedEq: 101, extHydrated: true }]) {
    const copy = structuredClone(data);
    Object.assign(copy.accounts[0][1].windows[groupId]['5h'], patch);
    fs.writeFileSync(file, JSON.stringify(copy));
    const restored = await engine(dir);
    assert.equal(win(restored), undefined);
    assert.equal(pool(restored).windows.weekly.observedEqTokens, 100);
    restored.dispose();
  }
});

test('sustained 0.2% drops calibrate in 2% segments and retain calibration across restarts', async t => {
  const dir = tmp(t);
  let qi = await engine(dir);
  qi.observeQuotaGroups(account, groups());
  for (let i = 1; i <= 30; i++) {
    qi.ingestUsageRows(account, [row(i, 2)]);
    qi.observeQuotaGroups(account, groups(1 - i * .002));
    if (i >= 3 && i < 30) assert.equal(win(qi).confidence, 'low');
    assert.equal(win(qi).stepGranularity, i < 10 ? null : .02);
    if (i === 24) {
      qi.dispose();
      qi = await engine(dir);
    }
  }
  assert.equal(win(qi).confidence, 'high');
  assert.equal(win(qi).currentEstimatedCapacityEq, 1000);
  qi.dispose();
  qi = await engine(dir);
  assert.equal(win(qi).confidence, 'high');
  qi.dispose();
});

test('delayed quota updates cannot replace the cumulative estimate before 5% clean coverage', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(.99));
  qi.ingestUsageRows(account, [{ ...row(1, 100, now - 1), cacheRead: 900 }]);
  for (let i = 1; i <= 5; i++) {
    qi.ingestUsageRows(account, [row(i + 1, 4)]);
    qi.observeQuotaGroups(account, groups(.99 - i * .008));
    assert.equal(win(qi).interpolatedDelta, 0);
    assert.equal(win(qi).stepGranularity, i < 3 ? null : .024);
  }
  const w = win(qi);
  assert.equal(w.confidence, 'low');
  assert.equal(w.currentEstimatedCapacityRaw, 1020 / .05);
  assert.equal(w.currentEstimatedCapacityEq, 210 / .05);
  qi.ingestUsageRows(account, [row(7, 44)]);
  qi.observeQuotaGroups(account, groups(.94));
  assert.equal(win(qi).confidence, 'medium');
  assert.equal(win(qi).currentEstimatedCapacityRaw, 52 / .026);
});

test('coverage and capacity change follow raw tokens even when weighted capacity grows', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups());
  qi.ingestUsageRows(account, [{ ...row(1, 100), cacheRead: 900 }]);
  qi.observeQuotaGroups(account, groups(.9));
  const next = now + 5 * hour;
  qi.observeQuotaGroups(account, groups(.99, 1, next), next);
  qi.ingestUsageRows(account, [row(2, 50, next)], next);
  const w = win(qi, next);
  assert.equal(w.baselineCapacityRaw, 10000);
  assert.equal(w.baselineCapacityEq, 1900);
  // At 1% usage the new reading carries 1/9 of the estimate. Coverage still measures actual usage.
  assert.ok(Math.abs(w.currentEstimatedCapacityRaw - 85000 / 9) < 1e-9);
  assert.ok(Math.abs(w.currentEstimatedCapacityEq - 20200 / 9) < 1e-9);
  assert.equal(w.localCoverageRatio, .5);
  assert.ok(Math.abs(w.capacityDeltaRatio + 1 / 18) < 1e-10);
});

test('a window with only raw usage can still estimate capacity', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(.99));
  qi.hydrateUsage(account, { quotaWindows: { [groupId + ':5h']: {
    observedEqTokens: 0, observedTokens: 120, requests: 1,
  } } });
  assert.equal(win(qi).currentEstimatedCapacityRaw, 12000);
  assert.equal(win(qi).confidence, 'low');
});

test('mixed history after a restart compares equivalent capacities without losing observed raw counts', async t => {
  const dir = tmp(t);
  let qi = await engine(dir);
  for (const [offset, raw] of [[0, 0], [5, 1000]]) {
    const at = now + offset * hour;
    qi.observeQuotaGroups(account, groups(.9, 1, at), at);
    qi.hydrateUsage(account, { quotaWindows: { [groupId + ':5h']: {
      observedEqTokens: 100, observedTokens: raw, requests: 1,
    } } });
  }
  const next = now + 10 * hour;
  qi.observeQuotaGroups(account, groups(.99, 1, next), next);
  qi.dispose();
  qi = await engine(dir);
  qi.ingestUsageRows(account, [row(1, 20, next)], next);
  const w = win(qi, next);
  assert.deepEqual(w.history.map(r => r.capacityRaw), [0, 10000]);
  assert.equal(w.history[0].localCoverageRatio, null);
  assert.equal(w.observedRawTokens, 20);
  assert.equal(w.baselineCapacityEq, 1000);
  assert.equal(w.capacityDeltaRatio, 1);
  assert.equal(w.localCoverageRatio, 1);
  qi.dispose();
});

test('a 90% high-confidence window outweighs shallow low and medium samples in both baselines', async () => {
  const qi = await engine();
  const observe = (at, rem) => qi.observeQuotaGroups(account, groups(rem, 1, at), at);
  observe(now, 1);
  qi.ingestUsageRows(account, [{ ...row(1, 900), cacheRead: 900 }]);
  observe(now, .1);
  for (let i = 1; i <= 3; i++) {
    const at = now + i * 5 * hour;
    observe(at, i === 1 ? .94 : 1);
    qi.ingestUsageRows(account, [row(i + 1, 300, at)], at);
    observe(at, .94);
  }
  const next = now + 20 * hour;
  observe(next, 1);
  const w = win(qi, next);
  assert.deepEqual(w.history.map(h => h.confidence), ['high', 'low', 'medium', 'medium']);
  assert.deepEqual(w.history.map(h => h.maxUsedFraction), [.9, .06, .06, .06]);
  assert.equal(w.baselineCapacityRaw, 2000);
  assert.equal(w.baselineCapacityEq, 1100);
});

test('8% clean evidence splits the estimate equally, 15% adopts the changed capacity outright', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups());
  qi.ingestUsageRows(account, [row(1, 80)]);
  qi.observeQuotaGroups(account, groups(.92));
  assert.equal(win(qi).currentEstimatedCapacityRaw, 1000); // no prior
  const at = now + 5 * hour;
  const observe = r => qi.observeQuotaGroups(account, groups(r, 1, at), at);
  observe(.98);
  qi.ingestUsageRows(account, [row(2, 240, at)], at);
  observe(.90);
  assert.equal(win(qi, at).currentEstimatedCapacityRaw, 2000);
  assert.equal(win(qi, at).currentEstimatedCapacityEq, 2000);
  assert.equal(win(qi, at).capacityDeltaRatio, 1);
  qi.ingestUsageRows(account, [row(3, 210, at)], at);
  observe(.83);
  assert.equal(win(qi, at).currentEstimatedCapacityRaw, 3000);
  assert.equal(win(qi, at).currentEstimatedCapacityEq, 3000);
  assert.equal(win(qi, at).capacityDeltaRatio, 2);
});

test('stable raw segments drive confidence and interpolation through hydration, restart and tiny steps', async t => {
  const dir = tmp(t);
  let qi = await engine(dir);
  qi.observeQuotaGroups(account, groups());
  qi.ingestUsageRows(account, [{ ...row(1, 0), cacheRead: 100 }]);
  qi.observeQuotaGroups(account, groups(.9));
  qi.ingestUsageRows(account, [row(2, 100)]);
  qi.observeQuotaGroups(account, groups(.8));
  assert.equal(win(qi).confidence, 'high');
  qi.ingestUsageRows(account, [row(3, 40), row(4, 50, now - 1)]);
  const counts = n => ({ quotaWindows: { [groupId + ':5h']: {
    resetMinute: Math.round((now + 2.5 * hour) / 60000), observedTokens: n, observedEqTokens: n / 10, requests: 1,
  } } });
  qi.hydrateUsage(account, counts(100));
  qi.hydrateExternalUsage(account, counts(100));
  assert.equal(win(qi).interpolatedDelta, -.04);
  qi.hydrateExternalUsage(account, counts(120));
  assert.equal(win(qi).interpolatedDelta, -.06);
  qi.dispose();
  qi = await engine(dir);
  assert.equal(win(qi).interpolatedDelta, -.06);
  qi.observeQuotaGroups(account, groups(.795));
  assert.equal(win(qi).interpolatedDelta, 0);
  qi.ingestUsageRows(account, [row(5, 30)]);
  assert.equal(win(qi).interpolatedDelta, -.03);
  qi.dispose();
  const file = path.join(dir, 'quota-intelligence-v1.json');
  const saved = JSON.parse(fs.readFileSync(file));
  delete saved.accounts[0][1].windows[groupId]['5h'].interpolationObservedRaw;
  fs.writeFileSync(file, JSON.stringify(saved));
  qi = await engine(dir);
  assert.equal(win(qi).interpolatedDelta, 0);
  qi.dispose();
});

test('stable equivalent segments interpolate discounted cache reads despite noisy raw counts', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups());
  qi.ingestUsageRows(account, [{ ...row(1, 0), cacheRead: 1000 }]);
  qi.observeQuotaGroups(account, groups(.9));
  qi.ingestUsageRows(account, [row(2, 100)]);
  qi.observeQuotaGroups(account, groups(.8));
  qi.ingestUsageRows(account, [{ ...row(3, 0), cacheRead: 400 }]);
  assert.equal(win(qi).confidence, 'high');
  assert.equal(win(qi).interpolatedDelta, -.04);
});
