// Pure-Node Linux portable .tar.gz safe extractor & detached silent hot-upgrade launcher (0 external deps)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const TAR_BLOCK = 512;
const DEFAULT_MAX_EXTRACT_BYTES = 128 * 1024 * 1024;
const DEFAULT_MAX_FILES = 2000;

function readStr(buf, start, len) {
  let end = start + len;
  for (let i = start; i < end; i++) {
    if (buf[i] === 0) {
      end = i;
      break;
    }
  }
  return buf.subarray(start, end).toString('utf8');
}

function readOctal(buf, start, len) {
  const raw = readStr(buf, start, len).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) return -1;
  const val = Number.parseInt(raw, 8);
  return Number.isSafeInteger(val) && val >= 0 ? val : -1;
}

function isZeroBlock(buf, offset) {
  for (let i = 0; i < TAR_BLOCK; i++) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

function normalizeSafeTarRelPath(rawName) {
  let s = String(rawName || '').replace(/\\/g, '/').trim();
  while (s.startsWith('./')) s = s.slice(2);
  while (s.endsWith('/')) s = s.slice(0, -1);
  if (!s || s.startsWith('/') || /^[a-zA-Z]:/.test(s) || s.includes('\0')) return null;
  const segs = s.split('/');
  for (const seg of segs) {
    if (!seg || seg === '.' || seg === '..') return null;
  }
  return segs.join('/');
}

export function extractLinuxTarGzSafe(gzBuf, destDir, {
  maxExtractBytes = DEFAULT_MAX_EXTRACT_BYTES,
  maxFiles = DEFAULT_MAX_FILES,
} = {}) {
  let tarBuf;
  try {
    tarBuf = zlib.gunzipSync(gzBuf, { maxOutputLength: maxExtractBytes });
  } catch (err) {
    if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err?.code === 'ERR_BUFFER_OUT_OF_RANGE') {
      throw new Error('tar_extract_limit_exceeded');
    }
    throw err;
  }
  const absDest = path.resolve(destDir);
  const destPrefix = absDest.endsWith(path.sep) ? absDest : absDest + path.sep;
  let offset = 0;
  let totalBytes = 0;
  let fileCount = 0;
  let pendingLongName = '';

  while (offset + TAR_BLOCK <= tarBuf.length) {
    if (isZeroBlock(tarBuf, offset)) break;
    const typeFlag = String.fromCharCode(tarBuf[offset + 156] || 48);
    const size = readOctal(tarBuf, offset + 124, 12);
    if (size < 0 || offset + TAR_BLOCK + size > tarBuf.length) {
      throw new Error('invalid_tar_entry_size');
    }
    const dataStart = offset + TAR_BLOCK;
    const dataEnd = dataStart + size;
    const nextOffset = dataStart + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;

    if (typeFlag === 'L') {
      pendingLongName = readStr(tarBuf, dataStart, size);
      offset = nextOffset;
      continue;
    }
    if (typeFlag === 'x' || typeFlag === 'g') {
      offset = nextOffset;
      continue;
    }

    const namePart = readStr(tarBuf, offset, 100);
    const prefixPart = readStr(tarBuf, offset + 345, 155);
    const rawName = pendingLongName || (prefixPart ? `${prefixPart}/${namePart}` : namePart);
    pendingLongName = '';

    if (typeFlag === '1' || typeFlag === '2') {
      throw new Error('refused_tar_symlink');
    }

    const relPath = normalizeSafeTarRelPath(rawName);
    if (!relPath) {
      if (typeFlag === '5' && (rawName === './' || rawName === '.')) {
        offset = nextOffset;
        continue;
      }
      throw new Error('unsafe_tar_path');
    }

    const outPath = path.resolve(absDest, ...relPath.split('/'));
    if (!outPath.startsWith(destPrefix)) {
      throw new Error('tar_path_escape');
    }

    if (typeFlag === '5') {
      fs.mkdirSync(outPath, { recursive: true, mode: 0o755 });
    } else if (typeFlag === '0' || typeFlag === '\0') {
      fileCount += 1;
      totalBytes += size;
      if (fileCount > maxFiles || totalBytes > maxExtractBytes) {
        throw new Error('tar_extract_limit_exceeded');
      }
      fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o755 });
      const mode = readOctal(tarBuf, offset + 100, 8);
      const safeMode = mode > 0 ? (mode & 0o755) | 0o600 : 0o644;
      const fd = fs.openSync(outPath, 'wx', safeMode);
      try {
        fs.writeFileSync(fd, tarBuf.subarray(dataStart, dataEnd));
      } finally {
        fs.closeSync(fd);
      }
    }
    offset = nextOffset;
  }
  return { fileCount, totalBytes };
}

export function stageAndSpawnLinuxUpgrade({
  buf,
  tmpDir,
  lstatSyncFn = fs.lstatSync,
  spawnFn,
  nodeExecPath = process.execPath,
  maxExtractBytes,
  maxFiles,
} = {}) {
  extractLinuxTarGzSafe(buf, tmpDir, { maxExtractBytes, maxFiles });
  const installerJs = path.join(tmpDir, 'obsidian-prism-linux', 'native-plugin', 'tools', 'install-plugin.cjs');
  let st = null;
  try {
    st = lstatSyncFn(installerJs);
  } catch {
    throw new Error('linux_installer_entry_missing');
  }
  if (!st || (typeof st.isSymbolicLink === 'function' && st.isSymbolicLink()) || (typeof st.isFile === 'function' && !st.isFile())) {
    throw new Error('linux_installer_entry_missing');
  }
  const child = spawnFn(nodeExecPath, [installerJs, '--install'], {
    detached: true,
    cwd: path.dirname(installerJs),
    stdio: 'ignore',
  });
  child?.on?.('error', () => {});
  child?.unref?.();
  return { installerJs };
}
