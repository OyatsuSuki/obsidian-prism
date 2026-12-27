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
  for (let i = 1; i <= 15; i++) {
    const t = now + i * 7 * day;
    qi.observeQuotaGroups(account, groups(1, 1, t), t);
    assert.equal(win(qi, t).history.length, Math.min(i, 12));
    assert.equal(pool(qi, t).windows.weekly.history.length, Math.min(i, 8));
    assert.equal(win(qi, t).observedEqTokens, 0);
    qi.ingestUsageRows(account, [row(i + 1, 200, t)], t);
    qi.observeQuotaGroups(account, groups(.9, .9, t), t);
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

test('sub-percent drops snap interpolation but accumulate toward a calibration segment', async () => {
  const qi = await engine();
  qi.observeQuotaGroups(account, groups(1), now);
  qi.ingestUsageRows(account, [row(1, 50)]);
  qi.observeQuotaGroups(account, groups(.95), now);
  for (let i = 1; i <= 10; i++) {
    qi.ingestUsageRows(account, [row(i + 1, 5)]);
    qi.observeQuotaGroups(account, groups(.95 - .005 * i), now);
    assert.equal(win(qi).interpolatedDelta, 0);
  }
  assert.equal(win(qi).stepGranularity, .01);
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
