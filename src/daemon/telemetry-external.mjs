import path from 'node:path';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { resolveTrustedWindowsGeminiRootJunction } from '../utils/fs-safe.cjs';
import {
  EXTERNAL_USAGE_MAX_FILE_BYTES, EXTERNAL_USAGE_MAX_FILES, EXTERNAL_USAGE_MAX_PER_FILE,
  EXTERNAL_USAGE_MAX_TOTAL_RECORDS, GUID_RE, FORBIDDEN_SCOPE_SEGMENTS, resolveExternalUsageDir,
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
