// Safe read-only brain/ directory scanner, EXDEV-safe co-archiver, atomic rollback restore & 3-tier memory pressure classifier

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isTrustedWindowsGeminiRootJunction } from '../../src/utils/fs-safe.cjs';
import { isDarwinSystemRootSymlink } from '../../src/utils/fs-atomic.cjs';
import {
  parseDarwinVmStatAvailableMb,
  parseLinuxMeminfoAvailableMb,
  getAvailableOsMemoryMbAsync,
} from './os-memory-probe.mjs';
export {
  parseDarwinVmStatAvailableMb,
  parseLinuxMeminfoAvailableMb,
  getAvailableOsMemoryMbAsync,
};

function safeBrainDirStat(dir, fsImpl = fs) {
  const st = fsImpl.lstatSync(dir);
  return st.isSymbolicLink() && isTrustedWindowsGeminiRootJunction(dir, { fsImpl }) ? fsImpl.statSync(dir) : st;
}

const GUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function getDefaultBrainDir({ homeDir = os.homedir(), convDir = '', brainDir = '' } = {}) {
  if (typeof brainDir === 'string' && brainDir.trim()) return path.resolve(brainDir.trim());
  if (typeof convDir === 'string' && convDir.trim()) {
    return path.join(path.dirname(path.resolve(convDir.trim())), 'brain');
  }
  return path.join(homeDir || os.homedir(), '.gemini', 'antigravity', 'brain');
}

function measureDirTreeStatsSync(dirPath, maxDepth = 5, fsImpl = fs) {
  let bytes = 0;
  let files = 0;
  const walk = (cur, depth) => {
    if (depth > maxDepth) return;
    let ents;
    try {
      ents = fsImpl.readdirSync(cur, { withFileTypes: true });
    } catch (err) {
      if (maxDepth === Infinity) throw err;
      return;
    }
    for (const ent of ents) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(cur, ent.name);
      let st;
      try {
        st = fsImpl.lstatSync(full);
        if (st.isSymbolicLink()) continue;
      } catch (err) {
        if (maxDepth === Infinity) throw err;
        continue;
      }
      if (st.isFile()) {
        bytes += st.size;
        files += 1;
      } else if (st.isDirectory()) {
        walk(full, depth + 1);
      }
    }
  };
  walk(dirPath, 0);
  return { bytes, files };
}

export function scanBrainStorageSync(brainDir) {
  const safeBrainDir = path.resolve(brainDir || getDefaultBrainDir());
  let brainCount = 0;
  let brainBytes = 0;
  const dirsById = new Map();
  let rootStat = null;
  try {
    rootStat = safeBrainDirStat(safeBrainDir);
  } catch {
    rootStat = null;
  }
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    return { brainDir: safeBrainDir, brainCount: 0, brainBytes: 0, brainMb: 0, dirsById };
  }
  let entries = [];
  try {
    entries = fs.readdirSync(safeBrainDir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const ent of entries) {
    if (ent.isSymbolicLink() || !ent.isDirectory()) continue;
    const id = ent.name.toLowerCase();
    if (!GUID_RE.test(id)) continue;
    const full = path.join(safeBrainDir, ent.name);
    try {
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink() || !st.isDirectory()) continue;
      const stats = measureDirTreeStatsSync(full);
      brainCount += 1;
      brainBytes += stats.bytes;
      dirsById.set(id, { id, dirName: ent.name, bytes: stats.bytes, files: stats.files, mtimeMs: st.mtimeMs });
    } catch {}
  }
  return {
    brainDir: safeBrainDir,
    brainCount,
    brainBytes,
    brainMb: Number((brainBytes / 1048576).toFixed(1)),
    dirsById,
  };
}

const BRAIN_SCAN_CACHE_TTL_MS = 120_000;
const _brainScanCache = new Map();
let scanEpoch = 0;

export function clearBrainScanCache() {
  scanEpoch++;
  _brainScanCache.clear();
}

async function measureDirTreeStatsAsync(dirPath, { maxDepth = 5, deadline = Infinity, state = null } = {}) {
  let bytes = 0;
  let files = 0;
  const walk = async (cur, depth) => {
    if (depth > maxDepth) return;
    if (Date.now() >= deadline) {
      if (state) state.partial = true;
      return;
    }
    let ents;
    try {
      ents = await fs.promises.readdir(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      if (Date.now() >= deadline) {
        if (state) state.partial = true;
        return;
      }
      if (ent.isSymbolicLink()) continue;
      const full = path.join(cur, ent.name);
      let st;
      try {
        st = await fs.promises.lstat(full);
        if (st.isSymbolicLink()) continue;
      } catch {
        continue;
      }
      if (st.isFile()) {
        bytes += st.size;
        files += 1;
      } else if (st.isDirectory()) {
        await walk(full, depth + 1);
      }
    }
  };
  await walk(dirPath, 0);
  return { bytes, files };
}

export async function scanBrainStorageAsync(brainDir, { concurrency = 8, budgetMs = 1500, force = false, noCache = false } = {}) {
  const safeBrainDir = path.resolve(brainDir || getDefaultBrainDir());
  const now = Date.now();
  const epoch = scanEpoch;
  for (const [key, cached] of _brainScanCache) {
    if (now - cached.at >= BRAIN_SCAN_CACHE_TTL_MS) _brainScanCache.delete(key);
  }
  if (!force && !noCache) {
    const cached = _brainScanCache.get(safeBrainDir);
    if (cached && now - cached.at < BRAIN_SCAN_CACHE_TTL_MS) {
      return cached.data;
    }
  }
  let rootStat = null;
  try {
    rootStat = await fs.promises.lstat(safeBrainDir);
    if (rootStat.isSymbolicLink() && isTrustedWindowsGeminiRootJunction(safeBrainDir)) {
      rootStat = await fs.promises.stat(safeBrainDir);
    }
  } catch {
    rootStat = null;
  }
  if (!rootStat || rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    const empty = { brainDir: safeBrainDir, brainCount: 0, brainBytes: 0, brainMb: 0, dirsById: new Map(), partial: false };
    if (!noCache && epoch === scanEpoch) _brainScanCache.set(safeBrainDir, { at: Date.now(), data: empty });
    return empty;
  }
  let entries = [];
  try {
    entries = await fs.promises.readdir(safeBrainDir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const guidEnts = entries.filter((ent) => !ent.isSymbolicLink() && ent.isDirectory() && GUID_RE.test(ent.name));
  const deadline = Date.now() + Math.max(10, Number(budgetMs) || 1500);
  const state = { partial: false };
  const dirsById = new Map();
  let brainCount = 0;
  let brainBytes = 0;
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(16, Number(concurrency) || 8, guidEnts.length || 1));
  const runWorker = async () => {
    while (cursor < guidEnts.length) {
      if (Date.now() >= deadline) {
        state.partial = true;
        break;
      }
      const ent = guidEnts[cursor++];
      const id = ent.name.toLowerCase();
      const full = path.join(safeBrainDir, ent.name);
      try {
        const st = await fs.promises.lstat(full);
        if (st.isSymbolicLink() || !st.isDirectory()) continue;
        const stats = await measureDirTreeStatsAsync(full, { deadline, state });
        brainCount += 1;
        brainBytes += stats.bytes;
        dirsById.set(id, { id, dirName: ent.name, bytes: stats.bytes, files: stats.files, mtimeMs: st.mtimeMs });
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: workerCount }, runWorker));
  const result = {
    brainDir: safeBrainDir,
    brainCount,
    brainBytes,
    brainMb: Number((brainBytes / 1048576).toFixed(1)),
    dirsById,
    partial: state.partial,
  };
  if (!noCache && epoch === scanEpoch) _brainScanCache.set(safeBrainDir, { at: Date.now(), data: result });
  return result;
}

export function assertChainNoSymlinkSync(targetPath, label = 'path', { fsImpl = fs, platform = process.platform } = {}) {
  const raw = String(targetPath || '');
  const pathImpl = platform !== 'win32' && process.platform === 'win32' && raw.startsWith('/') ? path.posix : path;
  const resolved = pathImpl.resolve(raw);
  const parsed = pathImpl.parse(resolved);
  const parts = resolved.slice(parsed.root.length).split(/[\\/]+/).filter(Boolean);
  let cur = parsed.root;
  for (const part of parts) {
    cur = pathImpl.join(cur, part);
    try {
      const st = fsImpl.lstatSync(cur);
      if (st.isSymbolicLink()) {
        if (isDarwinSystemRootSymlink(cur, { platform, fsImpl }) || isTrustedWindowsGeminiRootJunction(cur, { platform, fsImpl })) continue;
        throw new Error(`Refusing symlink in ${label}: ${cur}`);
      }
    } catch (err) {
      if (err?.code === 'ENOENT') continue;
      throw err;
    }
  }
}

function snapshotBrainTree(root, fsImpl) {
  const entries = new Map();
  const buffer = Buffer.allocUnsafe(64 * 1024);
  function digest(file) {
    const hash = crypto.createHash('sha256');
    const fd = fsImpl.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      for (;;) {
        const count = fsImpl.readSync(fd, buffer, 0, buffer.length, null);
        if (!count) break;
        hash.update(buffer.subarray(0, count));
      }
      return hash.digest('hex');
    } finally { fsImpl.closeSync(fd); }
  }
  function visit(rel) {
    const file = path.join(root, rel);
    const st = fsImpl.lstatSync(file);
    if (st.isSymbolicLink()) throw new Error(`Refusing symlink inside brain directory: ${file}`);
    if (st.isDirectory()) {
      entries.set(rel, null);
      for (const name of fsImpl.readdirSync(file)) visit(path.join(rel, name));
    } else if (st.isFile()) {
      entries.set(rel, { digest: digest(file), stat: st });
    } else throw new Error(`Unsupported brain entry: ${file}`);
  }
  visit('');
  return entries;
}

function deleteVerifiedSource(root, entries, fsImpl) {
  for (const [rel, entry] of entries) {
    if (!entry) continue;
    const st = fsImpl.lstatSync(path.join(root, rel));
    if (['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some(key => st[key] !== entry.stat[key])) {
      throw new Error(`EXDEV source changed: ${rel}`);
    }
  }
  // Never recursively delete a newly created file, even after verification.
  for (const [rel, entry] of [...entries].reverse()) {
    const file = path.join(root, rel);
    if (entry === null) fsImpl.rmdirSync(file);
    else fsImpl.unlinkSync(file);
  }
}

function verifyBrainTree(root, expected, fsImpl) {
  const current = snapshotBrainTree(root, fsImpl);
  if (current.size !== expected.size || [...expected].some(([rel, entry]) => !current.has(rel) || current.get(rel)?.digest !== entry?.digest)) {
    throw new Error(`EXDEV copy verification mismatch: ${root}`);
  }
}

export function safeMoveBrainDirSync(srcDir, dstDir, { fsImpl = fs, platform = process.platform, writerExcluded = false } = {}) {
  const safeSrc = path.resolve(srcDir);
  const safeDst = path.resolve(dstDir);
  assertChainNoSymlinkSync(safeSrc, 'brain source', { fsImpl, platform });
  assertChainNoSymlinkSync(safeDst, 'brain destination', { fsImpl, platform });
  const srcStat = fsImpl.lstatSync(safeSrc);
  if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) throw new Error(`Invalid brain source directory: ${safeSrc}`);
  if (fsImpl.existsSync(safeDst)) throw new Error(`Destination already exists: ${safeDst}`);
  fsImpl.mkdirSync(path.dirname(safeDst), { recursive: true, mode: 0o700 });
  try {
    fsImpl.renameSync(safeSrc, safeDst);
    clearBrainScanCache();
    return { method: 'rename' };
  } catch (err) {
    if (err?.code !== 'EXDEV') throw err;
  }
  return copyBrainAcrossDevices(safeSrc, safeDst, fsImpl, platform, writerExcluded);
}

function copyBrainAcrossDevices(safeSrc, safeDst, fsImpl, platform, writerExcluded) {
  const tag = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  const tmpDst = path.join(path.dirname(safeDst), `.${path.basename(safeDst)}.tmp-${tag}`);
  const quarantine = path.join(path.dirname(safeSrc), `.${path.basename(safeSrc)}.quarantine-${tag}`);
  let published = false;
  fsImpl.renameSync(safeSrc, quarantine);
  try {
    const entries = snapshotBrainTree(quarantine, fsImpl);
    for (const [rel, entry] of entries) {
      const dest = path.join(tmpDst, rel);
      if (entry === null) fsImpl.mkdirSync(dest, { mode: 0o700 });
      else fsImpl.copyFileSync(path.join(quarantine, rel), dest, fs.constants.COPYFILE_EXCL);
    }
    verifyBrainTree(tmpDst, entries, fsImpl);
    verifyBrainTree(quarantine, entries, fsImpl);
    if (fsImpl.existsSync(safeSrc) || fsImpl.existsSync(safeDst)) throw new Error('Brain path recreated during copy');
    fsImpl.renameSync(tmpDst, safeDst);
    published = true;
    verifyBrainTree(safeDst, entries, fsImpl);
    verifyBrainTree(quarantine, entries, fsImpl);
    if (fsImpl.existsSync(safeSrc)) throw new Error('Brain source recreated during publication');
    // An open descriptor survives rename and can write after the final hash.
    if (writerExcluded !== true) return { method: 'copy-verify-retain', quarantineRetained: true, quarantine };
    deleteVerifiedSource(quarantine, entries, fsImpl);
    return { method: 'copy-verify-delete' };
  } catch (err) {
    try { fsImpl.rmSync(tmpDst, { recursive: true, force: true }); } catch {}
    throw recoverBrainSource(err, quarantine, safeSrc, published, fsImpl, platform);
  } finally {
    clearBrainScanCache();
  }
}

function recoverBrainSource(err, quarantine, src, published, fsImpl, platform) {
  let reason = err.message;
  if (!(published || fsImpl.existsSync(src))) {
    try {
      assertChainNoSymlinkSync(quarantine, 'brain quarantine', { fsImpl, platform });
      assertChainNoSymlinkSync(src, 'brain source', { fsImpl, platform });
      fsImpl.renameSync(quarantine, src);
      return err;
    } catch (failure) { reason = failure.message; }
  }
  const error = new Error(`${err.message} (brain quarantine: ${quarantine})`, { cause: err });
  error.brainRecovery = { quarantine, published, reason };
  return error;
}

// Required by the pre-upgrade conversation-archive module during publication and rollback.
export function hasBrainRestoreConflictSync({ id, batchDir, brainDir, fsImpl = fs } = {}) {
  const key = String(id || '').trim().toLowerCase();
  return GUID_RE.test(key) && fsImpl.existsSync(path.resolve(batchDir, 'brain', key)) &&
    fsImpl.existsSync(path.resolve(brainDir || getDefaultBrainDir(), key));
}

export function archiveBrainForItems({
  movedItems = [],
  brainDir,
  batchDir,
  activeAllowlist = [],
  fsImpl = fs,
  moveDirFn = safeMoveBrainDirSync,
} = {}) {
  const resolvedBrain = path.resolve(brainDir || getDefaultBrainDir());
  if (!fsImpl.existsSync(resolvedBrain)) {
    return { movedBrainCount: 0, movedBrainBytes: 0, failedBrain: [] };
  }
  try {
    const st = safeBrainDirStat(resolvedBrain, fsImpl);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      return { movedBrainCount: 0, movedBrainBytes: 0, failedBrain: [] };
    }
  } catch {
    return { movedBrainCount: 0, movedBrainBytes: 0, failedBrain: [] };
  }

  const allowSet = new Set((activeAllowlist || []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));
  const batchBrainDir = path.join(path.resolve(batchDir), 'brain');
  let movedBrainCount = 0;
  let movedBrainBytes = 0;
  const failedBrain = [];

  for (const item of movedItems) {
    const id = String(item?.id || '').trim().toLowerCase();
    if (!GUID_RE.test(id) || allowSet.has(id)) continue;
    const src = path.join(resolvedBrain, id);
    if (!fsImpl.existsSync(src)) continue;
    let srcStat;
    try {
      srcStat = fsImpl.lstatSync(src);
    } catch {
      continue;
    }
    if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) continue;
    const stats = measureDirTreeStatsSync(src, 5, fsImpl);
    const dst = path.join(batchBrainDir, id);
    try {
      const result = moveDirFn(src, dst, { fsImpl });
      if (result?.quarantineRetained) item.brainQuarantine = result.quarantine;
      item.brainArchived = true;
      item.brainBytes = stats.bytes;
      item.brainRelPath = `brain/${id}`;
      movedBrainCount += 1;
      movedBrainBytes += stats.bytes;
    } catch (err) {
      if (err.brainRecovery) item.brainRecovery = err.brainRecovery;
      failedBrain.push({ id, error: err?.message || String(err), brainRecovery: item.brainRecovery });
    }
  }
  return { movedBrainCount, movedBrainBytes, failedBrain };
}

export function restoreBrainForItem({
  id,
  batchDir,
  brainDir,
  fsImpl = fs,
  moveDirFn = safeMoveBrainDirSync,
} = {}) {
  const normId = String(id || '').trim().toLowerCase();
  if (!GUID_RE.test(normId)) return { moved: false };
  const resolvedBrain = path.resolve(brainDir || getDefaultBrainDir());
  const src = path.join(path.resolve(batchDir), 'brain', normId);
  if (!fsImpl.existsSync(src)) return { moved: false };
  const dst = path.join(resolvedBrain, normId);
  if (fsImpl.existsSync(dst)) {
    return { moved: false, conflict: true, src, dst };
  }
  const result = moveDirFn(src, dst, { fsImpl });
  return { moved: true, src, dst, ...result };
}

export function computeMemoryPressureReport({
  totalMb = 0,
  brainMb = 0,
  lsMemoryMb = null,
  agyFamilyMb = null,
  osFreeMb = null,
} = {}) {
  const hasNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  const convMb = Number(totalMb) || 0;
  const bMb = Number(brainMb) || 0;
  const lsMb = hasNum(lsMemoryMb) && Number(lsMemoryMb) > 0 ? Number(lsMemoryMb) : null;
  const famMb = hasNum(agyFamilyMb) && Number(agyFamilyMb) > 0 ? Number(agyFamilyMb) : null;
  const freeMb = hasNum(osFreeMb) && Number(osFreeMb) >= 0 ? Number(osFreeMb) : null;

  let memoryPressureLevel = 0;
  if (freeMb !== null && freeMb < 1536) {
    memoryPressureLevel = 3;
  } else if (convMb >= 4000 || (famMb !== null && famMb >= 5000) || (freeMb !== null && freeMb < 2560)) {
    memoryPressureLevel = 2;
  } else if (convMb >= 2500 || bMb >= 5000 || (freeMb !== null && freeMb < 4096)) {
    memoryPressureLevel = 1;
  }

  const reasons = [];
  if (convMb >= 2500) reasons.push(convMb >= 4000 ? 'conversations-4g' : 'conversations-2.5g');
  if (bMb >= 5000) reasons.push('brain-5g');
  if (famMb !== null && famMb >= 5000) reasons.push('agy-family-5g');
  if (lsMb !== null && lsMb >= 4096) reasons.push('ls-memory');
  if (freeMb !== null && freeMb < 4096) {
    reasons.push(freeMb < 1536 ? 'os-free-critical' : freeMb < 2560 ? 'os-free-warn' : 'os-free-low');
  }
  return { memoryPressureLevel, pressureReasons: reasons };
}

export async function collectStorageHealthExtrasAsync({
  convDir = '',
  scanTotalMb = 0,
  lsMemoryMb = null,
  _testOverrides = null,
  cachedBrain = null,
  getAgyFamilyMemoryStats = null,
  getGoMemLimitStatusFn = null,
} = {}) {
  let brainCount = Number(_testOverrides?.brainCount);
  let brainMb = Number(_testOverrides?.brainMb);
  if (!Number.isFinite(brainMb) || brainMb < 0) {
    if (cachedBrain && Number.isFinite(Number(cachedBrain.brainMb))) {
      brainMb = Number(cachedBrain.brainMb);
      brainCount = Number(cachedBrain.brainCount || 0) || 0;
    } else {
      const bDir = getDefaultBrainDir({
        convDir: _testOverrides?.convDir ? convDir : '',
        brainDir: _testOverrides?.brainDir || '',
      });
      const brainScan = await scanBrainStorageAsync(bDir, { force: Boolean(_testOverrides?.force) });
      brainCount = brainScan.brainCount;
      brainMb = brainScan.brainMb;
    }
  } else if (!Number.isFinite(brainCount) || brainCount < 0) {
    brainCount = 0;
  }

  let osFreeMb = null;
  let osTotalMb = null;
  if (_testOverrides?.osMemProbe && typeof _testOverrides.osMemProbe === 'object') {
    const probe = _testOverrides.osMemProbe;
    osFreeMb = await getAvailableOsMemoryMbAsync(probe);
    const rawTotal = typeof probe.totalmemFn === 'function' ? probe.totalmemFn() : os.totalmem();
    osTotalMb =
      _testOverrides?.osTotalMb != null && Number.isFinite(Number(_testOverrides.osTotalMb))
        ? Number(Number(_testOverrides.osTotalMb).toFixed(1))
        : Number((rawTotal / 1048576).toFixed(1));
  } else if (_testOverrides?.osFreeMb != null && Number.isFinite(Number(_testOverrides.osFreeMb))) {
    osFreeMb = Number(Number(_testOverrides.osFreeMb).toFixed(1));
    osTotalMb =
      _testOverrides?.osTotalMb != null && Number.isFinite(Number(_testOverrides.osTotalMb))
        ? Number(Number(_testOverrides.osTotalMb).toFixed(1))
        : Number((os.totalmem() / 1048576).toFixed(1));
  } else if (!_testOverrides?.convDir) {
    osFreeMb = await getAvailableOsMemoryMbAsync();
    osTotalMb = Number((os.totalmem() / 1048576).toFixed(1));
  }

  let agyFamilyMb = null;
  if (Number.isFinite(Number(_testOverrides?.agyFamilyMb))) {
    agyFamilyMb = Number(Number(_testOverrides.agyFamilyMb).toFixed(1));
  } else if (typeof _testOverrides?.getAgyFamilyMemoryStats === 'function') {
    const fam = await _testOverrides.getAgyFamilyMemoryStats().catch(() => null);
    if (fam?.ok && Number.isFinite(fam.totalMb)) agyFamilyMb = Number(fam.totalMb.toFixed(1));
  } else if (!_testOverrides?.convDir && typeof getAgyFamilyMemoryStats === 'function') {
    const fam = await getAgyFamilyMemoryStats().catch(() => null);
    if (fam?.ok && Number.isFinite(fam.totalMb) && fam.totalMb > 0) agyFamilyMb = Number(fam.totalMb.toFixed(1));
  }

  let gomemlimitCurrent = '';
  if (typeof _testOverrides?.gomemlimitCurrent === 'string') {
    gomemlimitCurrent = _testOverrides.gomemlimitCurrent.trim();
  } else if (!_testOverrides?.convDir && typeof getGoMemLimitStatusFn === 'function') {
    const gm = await getGoMemLimitStatusFn().catch(() => null);
    if (gm?.ok && gm.configured && typeof gm.currentValue === 'string') gomemlimitCurrent = gm.currentValue.trim();
  }

  const pressure = computeMemoryPressureReport({
    totalMb: scanTotalMb,
    brainMb,
    lsMemoryMb,
    agyFamilyMb,
    osFreeMb,
  });
  return {
    brainMb: Number((brainMb || 0).toFixed(1)),
    brainCount: brainCount || 0,
    osFreeMb,
    osTotalMb,
    agyFamilyMb,
    gomemlimitCurrent,
    memoryPressureLevel: pressure.memoryPressureLevel,
    pressureReasons: pressure.pressureReasons,
  };
}

export function buildStorageHealthBase({
  action,
  scan,
  extras,
  batches,
  recentBatches,
  lastArchiveResult,
  guardState,
  autoArchiveOnExit,
}) {
  return {
    ok: true,
    action,
    totalMb: scan.totalMb,
    walMb: scan.walMb,
    conversationCount: scan.conversationCount,
    mainCount: scan.mainCount,
    mainMb: scan.mainMb,
    subagentCount: scan.subagentCount,
    subagentMb: scan.subagentMb,
    unknownCount: scan.unknownCount,
    unknownMb: scan.unknownMb,
    archivableSubagentCount: scan.archivableSubagentCount,
    archivableSubagentMb: scan.archivableSubagentMb,
    archivableOldMainCount: scan.archivableOldMainCount,
    archivableOldMainMb: scan.archivableOldMainMb,
    lsMemoryMb: scan.lsMemoryMb,
    brainMb: extras.brainMb,
    brainCount: extras.brainCount,
    osFreeMb: extras.osFreeMb,
    osTotalMb: extras.osTotalMb,
    agyFamilyMb: extras.agyFamilyMb,
    gomemlimitCurrent: extras.gomemlimitCurrent,
    memoryPressureLevel: extras.memoryPressureLevel,
    warn: Boolean(scan.warn || extras.memoryPressureLevel >= 1),
    warnReasons: Array.from(new Set([...(scan.warnReasons || []), ...(extras.pressureReasons || [])])),
    warnThresholds: scan.warnThresholds,
    archiveDir: scan.archiveDir,
    autoArchiveOnExit,
    batchesCount: batches.length,
    batches: recentBatches,
    latestBatch: batches[0] || null,
    lastArchiveResult,
    snoozeUntilMs: guardState.snoozeUntilMs,
  };
}

const WATCHER_UNCLAIMED_MSG = Object.freeze({
  'zh-CN': '本地 Prism Watcher 未能在 6.5 秒内认领离线归档任务，请确认 Watcher 正在运行后重试。',
  'zh-TW': '本機 Prism Watcher 未能在 6.5 秒內認領離線封存任務，請確認 Watcher 正在執行後重試。',
  en: 'Local Prism Watcher did not claim the offline archive task within 6.5s; verify Watcher is running and retry.',
  ja: 'ローカル Prism Watcher が 6.5 秒以内にアーカイブタスクを受理しませんでした。稼働状況を確認して再試行してください。',
  ko: '로컬 Prism Watcher가 6.5초 내에 보관 작업을 인수하지 못했습니다. 실행 상태를 확인한 후 다시 시도하세요.',
  es: 'El Watcher local no reclamó la tarea de archivo en 6,5 s; comprueba que Watcher esté activo e inténtalo de nuevo.',
  fr: 'Le Watcher local n’a pas pris en charge l’archivage sous 6,5 s ; vérifiez que Watcher fonctionne puis réessayez.',
  de: 'Der lokale Prism Watcher hat den Archivierungsauftrag nicht innerhalb von 6,5 s übernommen; bitte Watcher prüfen.',
  tr: 'Yerel Prism Watcher arşiv görevini 6,5 sn içinde devralmadı; Watcher çalıştığından emin olup tekrar deneyin.',
});

export function getWatcherHandoffUnclaimedMessage(lang = 'en') {
  return WATCHER_UNCLAIMED_MSG[lang] || WATCHER_UNCLAIMED_MSG.en;
}

function isTaskClaimedInArchiveDir(archiveDir, taskId) {
  const safeArchive = path.resolve(archiveDir);
  const activePath = path.join(safeArchive, '.archive-task-active.json');
  try {
    if (fs.existsSync(activePath)) {
      const cur = JSON.parse(fs.readFileSync(activePath, 'utf8'));
      const curId = String(cur?.id || cur?.taskId || '');
      if (cur && curId === String(taskId) && (Number(cur.pid) > 0 || cur.handoff === false || cur.claimed === true)) {
        return true;
      }
    }
  } catch {}
  try {
    for (const ent of fs.readdirSync(safeArchive, { withFileTypes: true })) {
      if (ent.isSymbolicLink() || !ent.isFile() || !ent.name.startsWith('.archive-task-claimed-')) continue;
      const raw = JSON.parse(fs.readFileSync(path.join(safeArchive, ent.name), 'utf8'));
      const cid = String(raw?.id || raw?.taskId || '');
      if (raw && cid === String(taskId)) return true;
    }
  } catch {}
  return false;
}

export async function awaitWatcherHandoffClaim({
  archiveDir,
  taskId,
  pendingFile,
  timeoutMs = 6500,
  pollMs = 100,
  lang = 'en',
  onPendingWritten = null,
} = {}) {
  if (typeof onPendingWritten === 'function') {
    try { await onPendingWritten({ archiveDir, taskId, pendingFile }); } catch {}
  }
  const waitMs = Math.max(50, Math.min(10000, Number(timeoutMs) || 6500));
  const stepMs = Math.max(15, Math.min(200, Number(pollMs) || 100));
  const safeArchive = path.resolve(archiveDir);
  const activePath = path.join(safeArchive, '.archive-task-active.json');
  const deadline = Date.now() + waitMs;
  if (isTaskClaimedInArchiveDir(safeArchive, taskId)) return { claimed: true };
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, stepMs));
    if (isTaskClaimedInArchiveDir(safeArchive, taskId)) return { claimed: true };
  }
  if (isTaskClaimedInArchiveDir(safeArchive, taskId)) return { claimed: true };
  let unlinkedPending = false;
  if (pendingFile) {
    try {
      const curPending = JSON.parse(fs.readFileSync(pendingFile, 'utf8'));
      if (String(curPending?.id || '') === String(taskId)) {
        fs.unlinkSync(pendingFile);
        unlinkedPending = true;
      }
    } catch (err) {
      if (err?.code === 'ENOENT') {
        await new Promise((r) => setTimeout(r, 120));
        if (isTaskClaimedInArchiveDir(safeArchive, taskId)) return { claimed: true };
      }
    }
  }
  if (!unlinkedPending && isTaskClaimedInArchiveDir(safeArchive, taskId)) return { claimed: true };
  try {
    if (fs.existsSync(activePath)) {
      const cur = JSON.parse(fs.readFileSync(activePath, 'utf8'));
      if (cur && cur.handoff === true && Number(cur.pid || 0) === 0 && String(cur.id || '') === String(taskId)) {
        fs.unlinkSync(activePath);
      }
    }
  } catch {}
  return {
    claimed: false,
    code: 'WATCHER_HANDOFF_UNCLAIMED',
    error: getWatcherHandoffUnclaimedMessage(lang),
  };
}
