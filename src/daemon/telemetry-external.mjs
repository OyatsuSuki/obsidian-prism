import path from 'node:path';
import { homedir } from 'node:os';
import { constants } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { resolveTrustedWindowsGeminiRootJunction } from '../utils/fs-safe.cjs';
import {
  EXTERNAL_USAGE_MAX_FILE_BYTES, EXTERNAL_USAGE_MAX_FILES, EXTERNAL_USAGE_MAX_PER_FILE,
  EXTERNAL_USAGE_MAX_TOTAL_RECORDS, GUID_RE, FORBIDDEN_SCOPE_SEGMENTS,
} from './constants.mjs';
import { sanitizeUsageRecord } from './telemetry-scope.mjs';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const positive = value => Number.isSafeInteger(value) && value > 0 ? value : 0;
const signature = st => `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
const counterKeys = ['calls', 'input', 'output', 'cacheRead', 'cacheWrite', 'total'];

function label(value) {
  const key = typeof value === 'string' ? value.trim().slice(0, 128) : '';
  return Object.hasOwn(Object.prototype, key) ? '' : key;
}

// The renderer needs usage counters only. Never forward arbitrary producer fields.
function counters(raw) {
  if (!isObject(raw) || !positive(raw.total)) return null;
  const out = {};
  for (const key of counterKeys) {
    if (raw[key] === undefined) continue;
    if (!Number.isSafeInteger(raw[key]) || raw[key] < 0) return null;
    out[key] = raw[key];
  }
  return out;
}

function parseEntry(id, entry, source) {
  const raw = entry?.record;
  if (!isObject(raw) || !isObject(raw.days) || !positive(raw.calls)) return null;
  const lastModifiedSec = positive(entry.lastModifiedSec ?? raw.lastModifiedSec);
  if (!lastModifiedSec) return null;
  const days = {};
  let total = 0;
  for (const [key, value] of Object.entries(raw.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
    const date = new Date(key);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== key) return null;
    const day = counters(value);
    if (!day) return null;
    if (isObject(value.models)) {
      day.models = {};
      for (const [name, data] of Object.entries(value.models)) {
        const model = label(name);
        const usage = counters(data);
        if (model && usage) day.models[model] = usage;
      }
    }
    if (Array.isArray(value.hours) || isObject(value.hours)) {
      day.hours = Array.from({ length: 24 }, (_, h) => positive(value.hours[h]));
    }
    days[key] = day;
    total += day.total;
  }
  if (!positive(total)) return null;
  const record = sanitizeUsageRecord(id, {
    parentId: typeof raw.parentId === 'string' ? raw.parentId : '',
    rootId: typeof raw.rootId === 'string' ? raw.rootId : '',
    rootConversationId: typeof raw.rootConversationId === 'string' ? raw.rootConversationId : '',
    subagent: raw.subagent === true,
  });
  const stepCount = positive(entry.stepCount ?? raw.stepCount);
  const dbMtimeSec = positive(entry.dbMtimeSec) || positive(raw.dbMtimeSec);
  const dbSize = positive(entry.dbSize) || positive(raw.dbSize);
  const parentId = GUID_RE.test(record.parentId) ? record.parentId.toLowerCase() : '';
  const workspace = label(raw.workspace);
  const subagent = Boolean(parentId || record.subagent === true);
  const meta = { stepCount, lastModifiedSec, dbMtimeSec, dbSize, parentId, workspace, subagent };
  return {
    id, source, total, ...meta, createdSec: positive(entry.createdSec ?? raw.createdSec),
    record: { cascadeId: id, ...meta, calls: raw.calls, days },
  };
}

async function readProducer(file, sig) {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
  let bytes;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.nlink !== 1 || signature(st) !== sig) return null;
    // Bound even a file that grows after the initial stat.
    bytes = Buffer.allocUnsafe(st.size);
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) return null;
      offset += bytesRead;
    }
    if (signature(await handle.stat()) !== sig) return null;
  } finally {
    await handle.close();
  }
  const raw = JSON.parse(bytes.toString('utf8'), (key, value) => FORBIDDEN_SCOPE_SEGMENTS.has(key) ? undefined : value);
  if (raw?.version !== 1 || !isObject(raw.records)) return null;
  const source = label(raw.source) || path.basename(file, '.json');
  const entries = [];
  for (const key of Object.keys(raw.records)) {
    if (!GUID_RE.test(key)) continue;
    const item = parseEntry(key.toLowerCase(), raw.records[key], source);
    if (item) entries.push(item);
    if (entries.length >= EXTERNAL_USAGE_MAX_PER_FILE) break;
  }
  return { sig, entries };
}

async function producerFiles(dir) {
  if (!dir) return [];
  const root = path.join(homedir(), '.gemini');
  if (path.relative(root, path.dirname(dir)) === 'config') {
    const trusted = resolveTrustedWindowsGeminiRootJunction(root);
    if (trusted) dir = path.join(trusted, 'config', path.basename(dir));
  }
  if (!(await lstat(dir)).isDirectory() || path.relative(dir, await realpath(dir))) return [];
  // Keep only the first 16 names in lexical order even in a crowded directory.
  const names = [];
  for await (const { name } of await opendir(dir)) {
    if (name.startsWith('.') || !name.endsWith('.json')) continue;
    if (names.length === EXTERNAL_USAGE_MAX_FILES && name >= names.at(-1)) continue;
    names.push(name);
    names.sort();
    if (names.length > EXTERNAL_USAGE_MAX_FILES) names.pop();
  }
  return names.map(name => path.join(dir, name));
}

export async function loadExternalUsageRecords(tel) {
  const cache = tel._externalUsageFileCache;
  const byId = new Map();
  let files;
  try {
    files = await producerFiles(tel.resolveExternalUsageDir());
  } catch {
    cache.clear();
    return { byId, files: 0 };
  }
  for (const file of cache.keys()) if (!files.includes(file)) cache.delete(file);
  let count = 0;
  for (const file of files) {
    try {
      const st = await lstat(file);
      if (!st.isFile() || st.nlink !== 1 || !st.size || st.size > EXTERNAL_USAGE_MAX_FILE_BYTES) {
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

export function withExternalSummaries({ list, byId }, external) {
  const summaries = list.slice();
  for (const [id, ext] of external) {
    if (byId.has(id)) continue;
    summaries.push({
      id, stepCount: ext.stepCount, lastModifiedSec: ext.lastModifiedSec, createdSec: ext.createdSec || ext.lastModifiedSec,
      ...(ext.dbMtimeSec > 0 ? { dbMtimeSec: ext.dbMtimeSec } : {}),
      ...(ext.dbSize > 0 ? { dbSize: ext.dbSize } : {}),
      diskUnchanged: true, externalSource: ext.source, subagent: ext.subagent,
      ...(ext.parentId ? { parentId: ext.parentId } : {}),
      ...(ext.workspace ? { workspace: ext.workspace } : {}),
      title: '', status: '',
    });
  }
  return summaries.sort((a, b) => b.lastModifiedSec - a.lastModifiedSec);
}
