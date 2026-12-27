import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { QuotaIntelligenceStore } from '../src/daemon/quota-intelligence.mjs';
import { TelemetrySubsystem } from '../src/daemon/telemetry-subsystem.mjs';
import { quotaContextKey } from '../src/daemon/quota-guard.mjs';
import { computeMetricsSnapshotSig } from '../src/daemon/metrics-delta.mjs';
import { UsageLedger, LOCAL_SCOPE, usageRecords } from '../vendor/pulse-dashboard/sidecars/panel/usage.mjs';
import { MetricsStore } from '../vendor/pulse-dashboard/sidecars/panel/store.mjs';

const a = 'a'.repeat(64), b = 'b'.repeat(64), cid = '12345678-1234-1234-1234-123456789abc';
const now = Date.now(), minute = 60000;
const bucket = (remaining, minutes) => ({ available: true, remaining, resetAt: new Date(now + minutes * minute).toISOString() });
const groups = (r = .8, shift = 0) => [{ id: 'gemini', windows: { '5h': bucket(r, 150 + shift), weekly: bucket(r, 5000 + shift) } }];
const row = (n, uncached = 1) => ({ id: String(n).padStart(64, '0'), at: now - 1, model: 'Gemini', uncached, cacheRead: 0, cacheWrite: 0, output: 0 });
const read = (qi, key = a, name = '5h', time = now) => qi.buildSnapshot(key, [], time).pools.gemini?.windows[name];
function dir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-test-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
function setup(t, store) {
  const tel = new TelemetrySubsystem();
  tel._telemetryDataDir = dir(t);
  tel._externalUsageDirOpt = dir(t);
  tel._lazyStore = store;
  t.after(() => tel.disposeAll());
  return tel;
}
function job(directory, rows) {
  const file = path.join(directory, 'job.sqlite'), db = new DatabaseSync(file);
  db.exec('CREATE TABLE usage(j TEXT);BEGIN');
  const insert = db.prepare('INSERT INTO usage VALUES(?)');
  for (const r of rows) insert.run(JSON.stringify(r));
  db.exec('COMMIT');
  db.close();
  return file;
}
test('B1 shared local store with a different verified renderer never returns its groups or usage', async t => {
  const store = { identity: a, snapshot: async () => ({ groups: groups(), quotaContext: quotaContextKey('local', a) }) };
  const tel = setup(t, store);
  const collector = quotaAccountHash => tel.ensureMetricsCollector({ _usageScopeVerified: true, quotaAccountHash, session: {} });
  await (await collector(a))({});
  tel._quotaIntelligence.observeQuotaGroups(b, groups(.3));
  tel._lazyUsage = { snapshot: async () => ({ activeAccountKey: a }) };
  const second = await (await collector(b))({ includeUsage: true });
  assert.deepEqual(second.groups, []);
  assert.equal(second.usage, null);
  assert.notEqual(second.quotaContext, quotaContextKey('local', a));
  assert.equal(second.quotaIntelligence.pools.gemini.windows['5h'].officialRemaining, .3);
  assert.equal(read(tel._quotaIntelligence).officialRemaining, .8);
});
test('B1 live and background row receiver preserves explicit account scope over shared identity', async t => {
  const tel = setup(t, { identity: a });
  const usage = await tel.ensureLazyDesktopUsage(), qi = tel._quotaIntelligence;
  for (const key of [a,b]) qi.observeQuotaGroups(key, groups());
  usage.onRows(b, [row(1, 12)]);
  assert.equal(read(qi, b).observedEqTokens, 12);
  assert.equal(read(qi).observedRequests, 0);
});
test('B2 real anonymous quota contexts cannot identify a collector or enter persisted state', async t => {
  const tel = setup(t, null), d = tel._telemetryDataDir;
  const make = () => {
    const store = new MetricsStore({ discover: async () => ({ pid: 7 }) }, { dataDir: d, background: null });
    Object.assign(store, { serverPid: 7, quota: groups(.6), quotaAt: Date.now() });
    return store;
  };
  tel._lazyStore = make();
  const collect = await tel.ensureMetricsCollector();
  const first = await collect({ selectLatest: false });
  assert.ok(first.quotaContext);
  assert.ok(first.quotaIntelligence.pools.gemini);
  const usage = await tel.ensureLazyDesktopUsage();
  usage.onRows(LOCAL_SCOPE, [row(1)]);
  const qi = tel._quotaIntelligence;
  qi.ingestUsageRows([...qi.accounts.keys()][0], [row(2)]);
  tel._lazyStore.dispose();
  tel._lazyStore = make();
  const next = await (await tel.ensureMetricsCollector())({ selectLatest: false });
  assert.equal(next.quotaContext, first.quotaContext);
  assert.equal(next.quotaIntelligence.pools.gemini.windows['5h'].observedRequests, 0);
  await qi.flushAsync();
  assert.ok(!fs.existsSync(path.join(d, 'quota-intelligence-v1.json')));
});
test('M1 replay of request 4097 after a ledger scan is already covered', async t => {
  const ledger = new UsageLedger(dir(t)), qi = new QuotaIntelligenceStore();
  const rows = Array.from({ length: 4097 }, (_, i) => row(i + 1));
  await ledger.ingestRows(a, cid, rows);
  const value = await ledger.summary(a, now, { quotaAccount: a, groups: groups() });
  qi.observeQuotaGroups(a, groups(), now);
  qi.hydrateUsage(a, value);
  qi.ingestUsageRows(a, [rows.at(-1)], now, ledger.revision);
  assert.equal(read(qi).observedRequests, 4097);
  qi.hydrateUsage(a, value);
  assert.equal(read(qi).observedEqTokens, 4097);
  assert.equal(value.revision, ledger.revision);
});
test('M2 delayed scans retain newer requests and never make anchors negative', () => {
  const qi = new QuotaIntelligenceStore();
  qi.observeQuotaGroups(a, groups(), now);
  qi.ingestUsageRows(a, [{ ...row(3, 500), at: now }], now, 2);
  const scan = (revision, total, requests) => qi.hydrateUsage(a, { revision, quotaWindows: {
    'gemini:5h': { observedEqTokens: total, observedTokens: total, requests },
  } });
  scan(1, 100, 2);
  assert.equal(read(qi).observedEqTokens, 600);
  assert.equal(read(qi).observedRequests, 3);
  scan(2, 600, 3);
  scan(3, 20, 1);
  scan(1, 100, 2);
  assert.equal(read(qi).observedEqTokens, 20);
  const w = qi.accounts.get(a).windows.gemini['5h'];
  for (const x of [w.anchorObservedEq, w.anchorObservedRaw, w.interpolationObservedEq]) assert.ok(x >= 0 && x <= 20);
});
test('M2 same ID enrichment counts positive changes once, including across summary replacement', async t => {
  const qi = new QuotaIntelligenceStore(), ledger = new UsageLedger(dir(t));
  qi.observeQuotaGroups(a, groups(), now);
  await ledger.ingestRows(a, cid, [row(1, 100)]);
  const summary = await ledger.summary(a, now, { groups: groups(), quotaAccount: a });
  qi.ingestUsageRows(a, [row(1, 100)], now, 1);
  qi.ingestUsageRows(a, [row(1, 800), row(1, 100)], now, 2);
  assert.equal(read(qi).observedEqTokens, 800);
  qi.hydrateUsage(a, summary);
  assert.equal(read(qi).observedRawTokens, 800);
  assert.equal(read(qi).observedRequests, 1);
  qi.ingestUsageRows(a, [row(1, 900)], now, 3);
  assert.equal(read(qi).observedEqTokens, 900);
});
test('M3 SQLite completion hydrates quota from the first cold snapshot without a second poll', async t => {
  const tel = setup(t, { identity: a, epoch: 1, sessions: new Map(), client: {} });
  const usage = await tel.ensureLazyDesktopUsage(), qi = tel._quotaIntelligence;
  qi.observeQuotaGroups(a, groups(), now);
  await usage.ledger.ingestDiskRows(a, cid, { records: [row(1, 700)] });
  const initial = await usage.snapshot({ sync: false, groups: groups() });
  assert.equal(initial.summaryStale, true);
  await usage.ledger.diskSummaryPending;
  assert.equal(read(qi).observedEqTokens, 700);
});
test('M4 failed 257th SQLite record cannot publish a partial batch', async t => {
  const d = dir(t), ledger = new UsageLedger(d), emitted = [];
  const file = job(d, [...Array.from({ length: 256 }, (_, i) => row(i)), {}]);
  await assert.rejects(ledger.ingestDisk(a, cid, file, { onRows: (_, rows) => emitted.push(...rows) }));
  assert.equal(emitted.length, 0);
  assert.equal(ledger.revision, 0);
});
test('M4 publish only after successful rename and while current', async t => {
  const d = dir(t), ledger = new UsageLedger(d), file = job(d, [row(1)]), emitted = [];
  const target = ledger.file(a, cid).replace(/\.json$/, '.sqlite');
  const onRows = (_, rows) => emitted.push(fs.existsSync(target) && rows.length);
  await ledger.ingestDisk(a, cid, file, { onRows });
  assert.deepEqual(emitted, [1]);
  const next = cid.replace(/^1/, '2'), cancelled = ledger.file(a, next).replace(/\.json$/, '.sqlite');
  await ledger.ingestDisk(a, next, file, { onRows, isCurrent: () => !fs.existsSync(cancelled) });
  assert.deepEqual(emitted, [1]);
});
test('M5 explicit and timed expiration mask exhaustion while preserving rollover estimates', () => {
  for (const explicit of [true, false]) {
    const qi = new QuotaIntelligenceStore(), old = groups(0);
    qi.observeQuotaGroups(a, groups(1), now);
    qi.ingestUsageRows(a, [{ ...row(1, 500), at: now }], now);
    qi.observeQuotaGroups(a, old, now);
    if (explicit) old[0].windows['5h'].expired = true;
    qi.observeQuotaGroups(a, old, now);
    const w = read(qi, a, '5h', explicit ? now : now + 151 * minute);
    assert.deepEqual([w.expired, w.officialRemaining, w.effectiveRemaining, w.isInterpolated, w.expectedRemaining,
      w.paceDelta, w.paceStatus, w.severity], [true, 1, 1, false, null, 0, 'idle', 0]);
    qi.observeQuotaGroups(a, groups(1, 300), now + 300 * minute);
    assert.equal(read(qi).history[0].capacityEq, 500);
  }
});
test('M6 corrected reset times accept subsequent drops but reject previous window replays', () => {
  for (const [name, limit] of [['5h', 30], ['weekly', 120]]) {
    const qi = new QuotaIntelligenceStore();
    qi.observeQuotaGroups(a, groups(), now);
    qi.observeQuotaGroups(a, groups(.6, -limit), now);
    assert.equal(read(qi, a, name).officialRemaining, .6);
    qi.observeQuotaGroups(a, groups(.5, -limit), now);
    qi.observeQuotaGroups(a, groups(.1, -limit * 2 - 1), now);
    assert.equal(read(qi, a, name).officialRemaining, .5);
    assert.equal(read(qi, a, name).resetAtMs, Date.parse(groups(.5, -limit)[0].windows[name].resetAt));
  }
});
test('M7 restored arbitrary pool IDs retain Claude/GPT metadata without groups', t => {
  const dataDir = dir(t), qi = new QuotaIntelligenceStore({ dataDir });
  qi.observeQuotaGroups(a, [{ ...groups()[0], id: 'pool-42', name: 'Claude and GPT models' }]);
  qi.dispose();
  const pool = new QuotaIntelligenceStore({ dataDir }).buildSnapshot(a, []).pools['pool-42'];
  assert.equal(pool.groupName, 'Claude and GPT models');
  assert.equal(pool.poolKind, '3p');
});
test('m1 signature follows warning wording and displayed gap at unchanged rounded fractions', () => {
  const sig = (paceDelta, severity = 2) => computeMetricsSnapshotSig({ quotaIntelligence: { pools: {
    gemini: { windows: { '5h': { severity, paceDelta, effectiveRemaining: .121, expectedRemaining: .121 - paceDelta } } },
  } } });
  assert.notEqual(sig(-.2), sig(-.1999));
  assert.notEqual(sig(-.085, 1), sig(-.0849, 1));
  assert.equal(sig(-.19), sig(-.1901));
});
test('m2 corrupt persisted fields cannot poison snapshots or discard a valid sibling window', t => {
  const dataDir = dir(t), file = path.join(dataDir, 'quota-intelligence-v1.json');
  const qi = new QuotaIntelligenceStore({ dataDir });
  qi.observeQuotaGroups(a, groups(), now);
  qi.ingestUsageRows(a, [row(1, 300)], now);
  qi.dispose();
  const data = JSON.parse(fs.readFileSync(file)), saved = data.accounts[0][1];
  const w = saved.windows.gemini['5h'];
  Object.assign(w, { stepGranularity: 'bad', anchorObservedRaw: -40, interpolationObservedEq: 9000,
    history: [{ capacityEq: 2, capacityRaw: 0, windowEndMs: 'bad' }], segments: [{ capacityEq: 3, capacityRaw: -1, deltaUsed: 2 }] });
  saved.windows.gemini.weekly.resetAtMs = -20;
  fs.writeFileSync(file, JSON.stringify(data));
  const restored = new QuotaIntelligenceStore({ dataDir });
  const out = read(restored);
  assert.equal(out?.stepGranularity, null);
  assert.equal(out.history.length, 0);
  assert.equal(out.effectiveRemaining, .8);
  assert.equal(read(restored, a, 'weekly'), undefined);
  for (const v of Object.values(out)) if (typeof v === 'number') assert.ok(Number.isFinite(v));
});

test('B2 rebuilding an anonymous collector on the same store starts with a fresh window', async t => {
  const tel = setup(t, { snapshot: async () => ({ groups: groups(), quotaContext: quotaContextKey('local', null) }) });
  const collect = await tel.ensureMetricsCollector();
  await collect({});
  const usage = await tel.ensureLazyDesktopUsage();
  usage.onRows(LOCAL_SCOPE, [row(1)]);
  assert.equal((await collect({})).quotaIntelligence.pools.gemini.windows['5h'].observedRequests, 1);
  const rebuilt = await tel.ensureMetricsCollector();
  assert.equal((await rebuilt({})).quotaIntelligence.pools.gemini.windows['5h'].observedRequests, 0);
});

test('M2 idle release cannot leave the next ledger behind a previous scan revision', async t => {
  const tel = setup(t, { identity: a, client: {} });
  const qi = tel._quotaIntelligence;
  qi.observeQuotaGroups(a, groups(), now);
  const scan = u => u.snapshot({ sync: false, groups: groups() });
  const first = await tel.ensureLazyDesktopUsage();
  await first.ledger.ingestRows(a, cid, [row(1, 100)]);
  await first.ledger.ingestRows(a, cid, [row(1, 200)]);
  await scan(first);
  assert.equal(read(qi).observedEqTokens, 200);
  assert.ok(tel.releaseIdle(true));
  tel._lazyStore = { identity: a, client: {} };
  const next = await tel.ensureLazyDesktopUsage();
  await next.ledger.ingestRows(a, cid, [row(1, 800)]);
  await scan(next);
  assert.equal(read(qi).observedEqTokens, 800);
});

test('M1/M4 SQLite jobs beyond the bounded change batch reconcile all rows without host quota', async t => {
  const tel = setup(t, { identity: a, client: {} }), qi = tel._quotaIntelligence;
  qi.observeQuotaGroups(a, groups(), now);
  const usage = await tel.ensureLazyDesktopUsage();
  const file = job(tel._telemetryDataDir, Array.from({ length: 4100 }, (_, i) => row(i)));
  await tel._lazyStore.onBackgroundResult(a, cid, file);
  await usage.ledger.diskSummaryPending;
  assert.equal(read(qi).observedRequests, 4100);
  usage.onRows(a, [row(4099)], Infinity);
  assert.equal(read(qi).observedRequests, 4100);
});

test('B1 a shared snapshot cannot charge the requesting renderer trajectory to a stale identity', async t => {
  const store = { identity: a, epoch: 1, client: {}, sessions: new Map(), async snapshot() {
    await this.onTrajectory(a, cid, { trajectory: { generatorMetadata: [{ chatModel: {
      responseModel: 'Gemini', chatStartMetadata: { createdAt: new Date(now).toISOString() },
      usage: { responseId: 'foreign', outputTokens: 8 },
    } }] } });
    return { groups: groups() };
  } };
  const tel = setup(t, store);
  const collect = await tel.ensureMetricsCollector({ _usageScopeVerified: true, quotaAccountHash: b, session: {} });
  const usage = await tel.ensureLazyDesktopUsage();
  tel._quotaIntelligence.observeQuotaGroups(a, groups());
  await collect({});
  assert.equal(read(tel._quotaIntelligence).observedRequests, 0);
  assert.equal(usage.liveRows, 0);
});

test('M2 refreshing a previously enriched ID never contributes the same increase twice', async t => {
  const qi = new QuotaIntelligenceStore(), ledger = new UsageLedger(dir(t));
  qi.observeQuotaGroups(a, groups(), now);
  const scan = async () => qi.hydrateUsage(a, await ledger.summary(a, now, { groups: groups(), quotaAccount: a }));
  await ledger.ingestRows(a, cid, [row(1, 100)]);
  await scan();
  qi.ingestUsageRows(a, [row(1, 800)], now);
  await ledger.ingestRows(a, cid, [row(1, 800)], {
    onRows: (key, rows, revision) => qi.ingestUsageRows(key, rows, now, revision),
  });
  await scan();
  assert.equal(read(qi).observedEqTokens, 800);
  assert.equal(read(qi).observedRequests, 1);
  const window = qi.accounts.get(a).windows.gemini['5h'];
  assert.equal(window.liveRows.size, 0);
});

test('M1 a cached ledger request remains deduplicated before the next scan after restart', async t => {
  const dataDir = dir(t), ledger = new UsageLedger(dir(t)), qi = new QuotaIntelligenceStore({ dataDir });
  qi.observeQuotaGroups(a, groups(), now);
  await ledger.ingestRows(a, cid, [row(1, 500)]);
  qi.hydrateUsage(a, await ledger.summary(a, now, { groups: groups(), quotaAccount: a }));
  qi.dispose();
  const restored = new QuotaIntelligenceStore({ dataDir });
  restored.ingestUsageRows(a, [row(1, 500)], now);
  assert.equal(read(restored).observedEqTokens, 500);
  restored.dispose();
});

test('M2 missing quota windows receive pending requests once when they first become available', () => {
  for (const available of [[], ['5h'], ['weekly']]) {
    const qi = new QuotaIntelligenceStore();
    const partial = groups();
    for (const name of ['5h', 'weekly']) if (!available.includes(name)) delete partial[0].windows[name];
    qi.observeQuotaGroups(a, partial, now);
    qi.ingestUsageRows(a, [row(1, 100)], now, 1);
    qi.ingestUsageRows(a, [row(1, 800)], now, 2);
    qi.observeQuotaGroups(a, groups(), now);
    for (const name of ['5h', 'weekly']) {
      const w = read(qi, a, name);
      assert.equal(w.observedRequests, 1, name);
      assert.equal(w.observedEqTokens, 800, name);
    }
  }
});

test('M2 delayed histogram adds only the enrichment beyond the truncated request index', async t => {
  const qi = new QuotaIntelligenceStore(), ledger = new UsageLedger(dir(t));
  qi.observeQuotaGroups(a, groups(), now);
  const records = Array.from({ length: 4097 }, (_, i) => ({ ...row(i, i === 4096 ? 100 : 1), at: now }));
  await ledger.ingestRows(a, cid, records);
  const scan = () => ledger.summary(a, now, { groups: groups(), quotaAccount: a });
  qi.hydrateUsage(a, await scan());
  await ledger.ingestRows(b, cid, [row(1)]);
  const delayed = await scan();
  await ledger.ingestRows(a, cid, [{ ...records.at(-1), uncached: 800 }], {
    onRows: (key, rows, revision) => qi.ingestUsageRows(key, rows, now, revision),
  });
  qi.hydrateUsage(a, delayed);
  const h = qi.accounts.get(a).histogram;
  assert.equal([...h.weekday, ...h.weekend].reduce((sum, n) => sum + n, 0), 4896);
  assert.equal(read(qi).observedEqTokens, 4896);
  assert.equal(read(qi).observedRequests, 4097);
});

test('live trajectories reach quota before desktop usage opens and still respect renderer ownership', async t => {
  const store = { identity: a, client: {}, sessions: new Map(), epoch: 1, async snapshot() {
    await this.onTrajectory(a, cid, { trajectory: { generatorMetadata: [{ chatModel: {
      responseModel: 'Gemini', chatStartMetadata: { createdAt: new Date(now - 1).toISOString() },
      usage: { responseId: 'early', outputTokens: 8 },
    } }] } });
    return { groups: groups() };
  } };
  const tel = setup(t, store), qi = tel._quotaIntelligence;
  tel.loadExternalUsageRecords = async () => ({ byId: new Map() });
  const collect = async key => (await tel.ensureMetricsCollector({ _usageScopeVerified: true, quotaAccountHash: key, session: {} }))({});
  qi.observeQuotaGroups(a, groups());
  await collect(b);
  assert.equal(read(qi).observedRequests, 0);
  await collect(a);
  assert.equal(tel._lazyUsage, null);
  assert.equal(read(qi).observedEqTokens, 40);
  await tel.ensureLazyDesktopUsage();
  await collect(a);
  assert.equal(read(qi).observedRequests, 1);
});

test('verified local snapshots sync external records, throttle checks and isolate even the same remote account', async t => {
  const summaries = { [cid.toUpperCase()]: {} };
  const store = { identity: a, client: { reader: { summaries } }, snapshot: async () => ({ groups: groups(.9880303) }) };
  const tel = setup(t, store);
  let loads = 0;
  const at = new Date(now - minute);
  const day = [at.getFullYear(), ...[at.getMonth() + 1, at.getDate()].map(n => String(n).padStart(2, '0'))].join('-');
  const hours = Array(24).fill(0);
  hours[at.getHours()] = 1;
  const item = { total: 123, record: { days: { [day]: { hours, models: { 'gemini-4-neon': { input: 123, calls: 1 } } } } } };
  tel.loadExternalUsageRecords = async () => {
    loads++;
    return { files: 1, byId: new Map([[cid, item], ['other', item]]) };
  };
  const local = await tel.ensureMetricsCollector({ _usageScopeVerified: true, session: {}, quotaAccountHash: a });
  const readWindow = snap => snap.quotaIntelligence.pools.gemini.windows['5h'];
  assert.equal(readWindow(await local({})).observedEqTokens, 123);
  assert.equal(readWindow(await local({})).confidence, 'low');
  assert.equal(loads, 1);
  delete summaries[cid.toUpperCase()];
  assert.equal(readWindow(await local({ force: true })).observedEqTokens, 246);
  assert.equal(loads, 2);
  for (const detectedScopeKey of ['local', 'ssh:home']) {
    const entry = { detectedScopeKey, _usageScopeVerified: detectedScopeKey !== 'local', session: {}, quotaAccountHash: a };
    const collect = await tel.ensureMetricsCollector(entry);
    const remote = await tel._entryStores.get(entry).storePromise;
    Object.assign(remote, { identity: a, snapshot: store.snapshot });
    assert.equal(readWindow(await collect({ force: true })).observedEqTokens, 0);
  }
  assert.equal(loads, 2);
  tel.loadExternalUsageRecords = async () => { throw Error('unavailable'); };
  assert.equal(readWindow(await local({ force: true })).observedEqTokens, 246);
});

test('external checks are per account and skip unchanged file projections until the next write', async t => {
  const { syncExternalQuotaUsage } = await import('../src/daemon/telemetry-external.mjs');
  const tel = setup(t, {}), qi = tel._quotaIntelligence;
  const at = new Date(2026, 4, 11, 12, 30).getTime();
  const active = groups(.98, (at - now) / minute);
  const write = input => fs.writeFileSync(path.join(tel._externalUsageDirOpt, 'bakacode.json'), JSON.stringify({
    version: 1, records: { [cid]: { lastModifiedSec: 123, record: { calls: 1, days: { '2026-05-11': {
      total: input, calls: 1, model: 'gemini-4-neon', input, hours: Array.from({ length: 24 }, (_, i) => Number(i === 11)),
    } } } } },
  }));
  let loads = 0, hydrations = 0;
  const load = tel.loadExternalUsageRecords.bind(tel), hydrate = qi.hydrateExternalUsage.bind(qi);
  tel.loadExternalUsageRecords = () => { loads++; return load(); };
  qi.hydrateExternalUsage = (...args) => { hydrations++; return hydrate(...args); };
  const sync = (key, elapsed) => syncExternalQuotaUsage(tel, qi, key, tel._lazyStore, at + elapsed);
  write(50);
  await sync(a, 0);
  assert.equal(loads, 0);
  for (const key of [a, b]) {
    qi.observeQuotaGroups(key, active, at);
    await sync(key, 0);
    await sync(key, 14999);
    assert.equal(read(qi, key, '5h', at).observedEqTokens, 50);
  }
  assert.deepEqual([loads, hydrations], [2, 2]);
  await sync(a, 15000);
  assert.deepEqual([loads, hydrations], [3, 2]);
  write(150);
  await sync(a, 30000);
  assert.deepEqual([loads, hydrations], [4, 3]);
  assert.equal(read(qi, a, '5h', at).observedEqTokens, 150);
});

test('first complete desktop scan retires pre-ledger trajectory rows on startup and after idle release', async t => {
  const tel = setup(t, null), qi = tel._quotaIntelligence;
  const ledger = new UsageLedger(path.join(tel._telemetryDataDir, 'usage-v1'));
  qi.observeQuotaGroups(a, groups());
  for (let i = 1; i <= 2; i++) {
    const raw = { trajectory: { generatorMetadata: [{ chatModel: {
      responseModel: 'Gemini', chatStartMetadata: { createdAt: new Date(now - 1).toISOString() },
      usage: { responseId: 'early-' + i, outputTokens: 8 },
    } }] } };
    await ledger.ingest(a, cid, raw);
    const store = tel._lazyStore = { identity: a, client: {}, epoch: i, sessions: new Map() };
    await tel.ensureMetricsCollector();
    await store.onTrajectory(a, cid, raw);
    const state = qi.accounts.get(a), w = state.windows.gemini['5h'];
    assert.equal(w.liveRows.size, 1);
    assert.equal(read(qi).observedEqTokens, 40 * i);
    const usage = await tel.ensureLazyDesktopUsage();
    await usage.snapshot({ sync: false, groups: groups() });
    assert.equal(state.live.size, 0);
    assert.equal(w.liveRows.size, 0);
    assert.equal(read(qi).observedEqTokens, 40 * i);
    assert.equal(read(qi).observedRequests, i);
    assert.ok(tel.releaseIdle(true));
  }
});

test('pre-ledger replays after idle release still respect a truncated request index', async t => {
  const tel = setup(t, { identity: a, client: {} }), qi = tel._quotaIntelligence;
  qi.observeQuotaGroups(a, groups());
  const usage = await tel.ensureLazyDesktopUsage();
  const raw = { trajectory: { generatorMetadata: [{ chatModel: {
    responseModel: 'Gemini', chatStartMetadata: { createdAt: new Date(now - 1).toISOString() },
    usage: { responseId: 'outside-the-index', outputTokens: 8 },
  } }] } };
  await usage.ledger.ingestRows(a, cid, [...Array.from({ length: 4096 }, (_, i) => row(i)), ...usageRecords(raw, cid)]);
  await usage.snapshot({ sync: false, groups: groups() });
  assert.ok(tel.releaseIdle(true));
  tel._lazyStore = { identity: a, client: {} };
  await tel.ensureMetricsCollector();
  await tel._lazyStore.onTrajectory(a, cid, raw);
  assert.equal(read(qi).observedRequests, 4097);
});

test('restoring legacy sub-2% segments cannot push new calibration over 5%', t => {
  const dataDir = dir(t), file = path.join(dataDir, 'quota-intelligence-v1.json');
  const qi = new QuotaIntelligenceStore({ dataDir });
  qi.observeQuotaGroups(a, groups(.96), now);
  qi.ingestUsageRows(a, [row(1, 400)], now);
  qi.dispose();
  const data = JSON.parse(fs.readFileSync(file));
  const w = data.accounts[0][1].windows.gemini['5h'];
  Object.assign(w, { stepGranularity: .008, totalDrop: .04, cleanDrop: .04,
    segments: Array(5).fill({ deltaUsed: .008, capacityEq: 1000, capacityRaw: 1000 }) });
  fs.writeFileSync(file, JSON.stringify(data));
  const restored = new QuotaIntelligenceStore({ dataDir });
  restored.ingestUsageRows(a, [{ ...row(2, 20), at: now }], now);
  restored.observeQuotaGroups(a, groups(.94), now);
  assert.equal(read(restored).confidence, 'low');
  assert.equal(read(restored).currentEstimatedCapacityRaw, 7000);
  restored.dispose();
});

test('bakacode history uses partial hours while later writes use observation time, including at reset', async t => {
  const { syncExternalQuotaUsage } = await import('../src/daemon/telemetry-external.mjs');
  const tel = setup(t, {}), qi = tel._quotaIntelligence;
  const at = new Date(2026, 4, 11, 12, 30).getTime();
  const active = groups(.98, (at - now) / minute);
  active[0].windows['5h'].resetAt = new Date(at + 180 * minute).toISOString(); // starts at 10:30
  active[0].windows.weekly.resetAt = new Date(at + 7 * 86400000).toISOString(); // starts at 12:30
  qi.observeQuotaGroups(a, active, at - minute);
  const file = path.join(tel._externalUsageDirOpt, 'bakacode.json');
  const write = (input, output, calls) => {
    const total = input + output;
    const hours = Array(24).fill(0);
    hours[10] = Math.min(6, calls);
    hours[12] = calls - hours[10];
    const models = { 'gemini-4-neon': { input, output, total, calls } };
    const record = { calls, days: { '2026-05-11': { hours, models, total, calls } } };
    fs.writeFileSync(file, JSON.stringify({
      version: 1, records: { [cid]: { lastModifiedSec: 123, record } },
    }));
    fs.utimesSync(file, calls, calls);
  };
  const sync = elapsed => syncExternalQuotaUsage(tel, qi, a, {}, at + elapsed, true);
  const totals = name => {
    const w = read(qi, a, name, at);
    return [w.observedEqTokens, w.observedRawTokens, w.observedRequests];
  };
  write(600, 0, 6);
  await sync(-minute);
  assert.deepEqual(totals('5h'), [300, 300, 3]);
  assert.deepEqual(totals('weekly'), [0, 0, 0]);
  write(700, 0, 7);
  await sync(-20000);
  assert.deepEqual(totals('5h'), [400, 400, 4]);
  assert.deepEqual(totals('weekly'), [0, 0, 0]);
  write(700, 20, 8);
  await sync(0);
  assert.deepEqual(totals('5h'), [500, 420, 5]);
  assert.deepEqual(totals('weekly'), [100, 20, 1]);
  assert.ok(qi.accounts.get(a).extHistogram.weekday[12] > 199.99);
  await sync(minute);
  assert.deepEqual(totals('5h'), [500, 420, 5]);
  write(80, 0, 2);
  await sync(2 * minute);
  assert.deepEqual(totals('5h'), [40, 40, 1]);
  assert.deepEqual(totals('weekly'), [0, 0, 0]);
  write(1080, 0, 3);
  await sync(3 * minute);
  assert.deepEqual(totals('5h'), [1040, 1040, 2]);
  assert.deepEqual(totals('weekly'), [1000, 1000, 1]);
});

test('live external model changes invalidate unchanged producer totals and stay in their own hours', async t => {
  const { syncExternalQuotaUsage } = await import('../src/daemon/telemetry-external.mjs');
  const tel = setup(t, {}), qi = tel._quotaIntelligence;
  const at = new Date(2026, 4, 11, 13).getTime();
  const active = groups(.98, (at - now) / minute);
  qi.observeQuotaGroups(a, active, at - minute);
  const hours = Array(24).fill(0);
  hours[8] = 2;
  const models = { Gemini: { input: 100, calls: 1 }, 'Gemini Pro': { input: 900, calls: 1 } };
  const item = { total: 1000, record: { days: { '2026-05-11': { models, hours } } } };
  tel.loadExternalUsageRecords = async () => ({ byId: new Map([[cid, item]]) });
  const sync = elapsed => syncExternalQuotaUsage(tel, qi, a, {}, at + elapsed, true);
  await sync(-minute);
  models.Gemini.input = 200;
  models['Gemini Pro'].input = 800;
  await sync(-10000);
  assert.equal(read(qi, a, '5h', at).observedEqTokens, 100);
  models.Gemini.input = 240;
  models['Gemini Pro'].input = 760;
  await sync(0);
  assert.equal(read(qi, a, '5h', at).observedEqTokens, 140);
  const hist = qi.accounts.get(a).extHistogram;
  assert.ok(hist.weekday[12] > 99.99 && hist.weekday[12] < 100);
  assert.equal(hist.weekday[13], 40);
  assert.equal(read(qi, a, 'weekly', at).observedEqTokens, 1000);
});

test('a jump in cache hits does not hide a stable raw segment, but a tiny raw sample is still filtered', () => {
  const qi = new QuotaIntelligenceStore();
  qi.observeQuotaGroups(a, groups(1), now);
  qi.ingestUsageRows(a, [{ ...row(1, 100), at: now }], now);
  qi.observeQuotaGroups(a, groups(.9), now);
  qi.ingestUsageRows(a, [{ ...row(2, 0), at: now, cacheRead: 100 }], now);
  qi.observeQuotaGroups(a, groups(.8), now);
  assert.equal(read(qi).confidence, 'high');
  assert.equal(read(qi).anomalyFiltered, false);
  qi.ingestUsageRows(a, [{ ...row(3, 1), at: now }], now);
  qi.observeQuotaGroups(a, groups(.7), now);
  assert.equal(read(qi).anomalyFiltered, true);
});

test('removing an external record retires live increments before the same ID reappears', async () => {
  const { summarizeExternalQuotaUsage } = await import('../src/daemon/telemetry-external.mjs');
  const cache = {}, byId = new Map();
  const at = new Date(2026, 4, 11, 13).getTime();
  const active = groups(.98, (at - now) / minute);
  const hours = Array(24).fill(0);
  hours[8] = 1;
  const day = { hours, model: 'Gemini', input: 100, calls: 1 };
  const record = { days: { '2026-05-11': day } };
  const project = elapsed => summarizeExternalQuotaUsage(byId, active, at + elapsed, null, cache)
    .quotaWindows['gemini:5h'].observedTokens;
  byId.set(cid, { record });
  assert.equal(project(0), 0);
  day.input = 200;
  assert.equal(project(minute), 100);
  byId.clear();
  assert.equal(project(2 * minute), 0);
  byId.set(cid, { record });
  assert.equal(project(3 * minute), 0);
});

test('a slower account cannot rewind shared external readings after a newer account refresh', async t => {
  const { syncExternalQuotaUsage } = await import('../src/daemon/telemetry-external.mjs');
  const tel = setup(t, {}), qi = tel._quotaIntelligence;
  const at = new Date(2026, 4, 11, 13).getTime();
  const active = groups(.98, (at - now) / minute);
  for (const key of [a, b]) qi.observeQuotaGroups(key, active, at);
  const hours = Array(24).fill(0);
  hours[8] = 1;
  const pack = input => ({ byId: new Map([[cid, { record: {
    days: { '2026-05-11': { hours, model: 'Gemini', input, calls: 1 } },
  } }]]) });
  const sync = (key, minutes) => syncExternalQuotaUsage(tel, qi, key, {}, at + minutes * minute, true);
  tel.loadExternalUsageRecords = async () => pack(100);
  await sync(a, 0);
  let release;
  tel.loadExternalUsageRecords = () => new Promise(resolve => { release = resolve; });
  const slow = sync(a, 1);
  tel.loadExternalUsageRecords = async () => pack(300);
  await sync(b, 2);
  release(pack(200));
  await slow;
  await sync(a, 3);
  assert.equal(read(qi, a, '5h', at).observedEqTokens, 200);
  assert.equal(read(qi, b, '5h', at).observedEqTokens, 200);
});

test('deleting settled external usage leaves new desktop tokens available for interpolation and calibration', () => {
  const qi = new QuotaIntelligenceStore();
  qi.observeQuotaGroups(a, groups(.9), now);
  qi.hydrateExternalUsage(a, { quotaWindows: { 'gemini:5h': {
    resetMinute: Math.round(now / minute) + 150, observedTokens: 100, observedEqTokens: 100, requests: 1,
  } } }, now);
  qi.ingestUsageRows(a, [{ ...row(1, 20), at: now }], now);
  qi.hydrateExternalUsage(a, { quotaWindows: {} }, now);
  assert.equal(read(qi).observedRawTokens, 20);
  assert.equal(read(qi).interpolatedDelta, -.1);
  qi.observeQuotaGroups(a, groups(.85), now);
  assert.equal(read(qi).currentEstimatedCapacityRaw, 400);
  assert.equal(read(qi).currentEstimatedCapacityEq, 400);
  assert.equal(read(qi).anomalyFiltered, false);
});

test('partial external corrections retire only external deltas, even after restart and fractional settlement', t => {
  const dataDir = dir(t);
  let qi = new QuotaIntelligenceStore({ dataDir });
  const counts = n => ({ quotaWindows: { 'gemini:5h': {
    resetMinute: Math.round(now / minute) + 150, observedTokens: 2 * n, observedEqTokens: n, requests: 1,
  } } });
  qi.observeQuotaGroups(a, groups(.9), now);
  qi.hydrateUsage(a, counts(100));
  qi.hydrateExternalUsage(a, counts(100), now);
  qi.hydrateExternalUsage(a, counts(130), now);
  qi.observeQuotaGroups(a, groups(.895), now);
  qi.ingestUsageRows(a, [{ ...row(1, 20), at: now }], now);
  qi.hydrateExternalUsage(a, counts(150), now);
  qi.dispose();
  qi = new QuotaIntelligenceStore({ dataDir });
  qi.hydrateExternalUsage(a, counts(110), now);
  assert.equal(read(qi).interpolatedDelta, -.0091); // 20 desktop tokens out of 230 at 10.5% used
  qi.observeQuotaGroups(a, groups(.85), now);
  assert.equal(read(qi).currentEstimatedCapacityEq, 600); // 20 desktop + 10 external
  assert.equal(read(qi).currentEstimatedCapacityRaw, 800); // 20 desktop + 20 external
  qi.dispose();
});
