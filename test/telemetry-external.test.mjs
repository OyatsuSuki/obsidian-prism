import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { TelemetrySubsystem } from '../src/daemon/telemetry-subsystem.mjs';
import { isSensitiveInlineDiffPath } from '../src/daemon/inline-diff-filter.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const uuid = n => 'aaaaaaaa-aaaa-aaaa-aaaa-' + String(n).padStart(12, '0');
const id = uuid(1), other = uuid(2);
const day = '2026-12-26';
const entry = (total = 42, lastModifiedSec = 100, extra = {}) => ({
  stepCount: 3, lastModifiedSec, dbMtimeSec: 90, dbSize: 500,
  record: { calls: 1, days: { [day]: { total, calls: 1 } }, dbSize: 1, ...extra },
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const externalUsageDir = path.join(dir, 'obsidian-prism-external-usage');
  const usageCachePath = path.join(dir, 'obsidian-prism-usage-rollup-cache.json');
  fs.mkdirSync(externalUsageDir, { mode: 0o700 });
  const calls = [], summaries = {}, conversations = [];
  const client = {
    server: { mode: 'renderer-proxy' },
    async call(method) {
      calls.push(method);
      assert.equal(method, 'GetAllCascadeTrajectories');
      return { trajectorySummaries: summaries };
    },
    async trajectory(cid) {
      calls.push(cid);
      return { trajectory: { cascadeId: cid, steps: [], generatorMetadata: [] } };
    },
  };
  const tel = new TelemetrySubsystem({ rootDir, usageCachePath, externalUsageDir });
  tel.ensureLsClient = async () => client;
  tel.discoverLocalAppConversations = async () => ({ conversations });
  const file = name => path.join(externalUsageDir, name);
  const write = (records, name = 'bakacode.json', version = 1) =>
    fs.writeFileSync(file(name), JSON.stringify({ version, source: name.split('.')[0], records }));
  const list = opts => tel.fetchUsageRollupBatch([], { action: 'list-summaries', ...opts });
  return { tel, file, write, calls, list, summaries, conversations, usageCachePath, externalUsageDir };
}

test('filters invalid files and records, sanitizes parents and aligns fingerprints', async t => {
  const { tel, file, write } = fixture(t);
  write({ [id.toUpperCase()]: entry(42, 100, { parentId: id, subagent: true }),
    [other]: entry(0), invalid: entry(), [uuid(3)]: entry(10, 0), [uuid(4)]: entry(9, 12, { calls: 0 }),
    ['__proto__']: entry(), constructor: entry() });
  write({ [other]: entry() }, 'old.json', 2);
  write([], 'array.json');
  for (const name of ['.hidden.json', 'writing.json.tmp']) write({ [other]: entry() }, name);
  fs.writeFileSync(file('broken.json'), '{');
  fs.writeFileSync(file('big.json'), JSON.stringify({ version: 1, records: { [other]: entry() } }));
  fs.appendFileSync(file('big.json'), ' '.repeat(8 * 1024 * 1024));
  const { byId, files } = await tel.loadExternalUsageRecords();
  assert.equal(files, 1);
  assert.deepEqual([...byId.keys()], [id]);
  const { record } = byId.get(id);
  assert.equal(record.cascadeId, id);
  assert.equal(record.subagent, false);
  assert.equal(record.parentId, '');
  assert.equal(record.dbMtimeSec, 90);
  assert.equal(record.dbSize, 500);
});

test('rejects symlink files and directories and tolerates missing directories', async t => {
  const { tel, file, write, externalUsageDir } = fixture(t);
  write({ [id]: entry() }, 'hidden.tmp');
  try { fs.symlinkSync(file('hidden.tmp'), file('link.json')); }
  catch (err) { if (err.code === 'EPERM') return t.skip('symlinks unavailable'); throw err; }
  const empty = { byId: new Map(), files: 0 };
  assert.deepEqual(await tel.loadExternalUsageRecords(), empty);
  write({ [id]: entry() });
  fs.renameSync(externalUsageDir, externalUsageDir + '-real');
  assert.deepEqual(await tel.loadExternalUsageRecords(), empty);
  fs.symlinkSync(externalUsageDir + '-real', externalUsageDir, 'dir');
  assert.deepEqual(await tel.loadExternalUsageRecords(), empty);
});

test('merges by tokens then recency, reuses signatures and evicts stale entries', async t => {
  const { tel, file, write } = fixture(t);
  write({ [id]: entry(60, 10), [other]: entry(20, 10) });
  write({ [id]: entry(50, 20), [other]: entry(20, 20) }, 'antigravity-cli.json');
  const first = await tel.loadExternalUsageRecords();
  assert.equal(first.byId.get(id).source, 'bakacode');
  assert.equal(first.byId.get(other).source, 'antigravity-cli');
  const cached = tel._externalUsageFileCache.get(file('bakacode.json'));
  await tel.loadExternalUsageRecords();
  assert.ok(cached);
  assert.equal(tel._externalUsageFileCache.get(file('bakacode.json')), cached);
  write({ [id]: entry(40, 10), [other]: entry(20, 10) });
  fs.utimesSync(file('bakacode.json'), 1, 1);
  assert.equal((await tel.loadExternalUsageRecords()).byId.get(id).source, 'antigravity-cli');
  fs.unlinkSync(file('antigravity-cli.json'));
  assert.equal((await tel.loadExternalUsageRecords()).files, 1);
  assert.equal(tel._externalUsageFileCache.size, 1);
  assert.equal(tel.releaseIdle(), true);
  assert.equal(tel._externalUsageFileCache.size, 0);
  await tel.loadExternalUsageRecords();
  await tel.disposeAll();
  assert.equal(tel._externalUsageFileCache.size, 0);
});

test('bounds file selection and per-file records, keeps newest across producers', async t => {
  const { tel, write } = fixture(t);
  for (let i = 16; i >= 0; i--) write({ [uuid(i)]: entry() }, String(i).padStart(2, '0') + '.json');
  const small = await tel.loadExternalUsageRecords();
  assert.equal(small.files, 16);
  assert.equal(small.byId.has(uuid(16)), false);
  for (let i = 0; i < 3; i++) {
    const records = {};
    for (let j = 1; j <= 4001; j++) {
      const n = 10000 * (i + 1) + j;
      records[uuid(n)] = entry(42, n);
    }
    write(records, '0' + i + '.json');
  }
  const { byId } = await tel.loadExternalUsageRecords();
  assert.equal(byId.size, 8000);
  assert.equal(byId.has(uuid(14000)), false);
  assert.equal([...byId.keys()].filter(k => Number(k.slice(-5)) > 30000).length, 4000);
});

test('active summaries and refreshed full batches bypass native trajectory and cache writes', async t => {
  const { tel, write, list, calls, usageCachePath } = fixture(t);
  const meta = { workspace: 'Prism', subagent: true, parentId: other };
  write({ [id]: entry(42, 100, meta) });
  const pack = await list();
  assert.equal(pack.ok, true);
  assert.deepEqual(pack.summaries, [{ id, ...meta, externalSource: 'bakacode', title: '', status: '',
    stepCount: 3, lastModifiedSec: 100, createdSec: 100, diskUnchanged: true, dbMtimeSec: 90, dbSize: 500 }]);
  assert.equal(pack.records[0].archived, undefined);
  assert.equal(pack.records[0].record.days[day].total, 42);
  write({ [id]: entry(1234, 101, meta), [other]: entry() });
  const batch = await tel.fetchUsageRollupBatch([{ id, gmOffset: 1 }, { id: other }], { force: true });
  assert.equal(batch.records[0].mode, 'full');
  assert.equal(batch.records[0].parentId, other);
  assert.equal(batch.records[0].record.days[day].total, 1234);
  assert.equal(batch.records[1].mode, 'full');
  assert.deepEqual(calls, ['GetAllCascadeTrajectories']);
  assert.equal(tel._usageCacheDirty, false);
  assert.equal(tel.getUsageDiskCacheScope().size, 0);
  await tel.disposeAll();
  assert.equal(fs.existsSync(usageCachePath), false);
});

test('native Desktop summaries and local discoveries win UUID collisions', async t => {
  const { tel, write, summaries, conversations, calls, list } = fixture(t);
  write({ [id]: entry(), [other]: entry() });
  summaries[id.toUpperCase()] = { stepCount: 8 };
  conversations.push({ id: other, dbSize: 123 });
  const pack = await list();
  assert.equal(pack.summaries.length, 2);
  assert.ok(pack.summaries.every(s => !s.externalSource));
  assert.deepEqual(pack.records, []);
  await tel.fetchUsageRollupBatch([{ id }]);
  assert.ok(calls.includes(id));
  await tel.disposeAll();
});

test('remote and unverified scopes do not read drop-ins', async t => {
  const { tel, list } = fixture(t);
  let reads = 0;
  tel.loadExternalUsageRecords = async () => { reads++; return { byId: new Map() }; };
  await list({ scopeKey: 'ssh:server' });
  await list({ entry: { session: { closed: false } } });
  assert.equal(reads, 0);
});

test('external paths are sensitive outside the default Gemini root', () => {
  assert.ok(isSensitiveInlineDiffPath('/tmp/obsidian-prism-external-usage/bakacode.json'));
});
