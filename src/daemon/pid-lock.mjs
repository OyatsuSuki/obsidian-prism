// Obsidian Prism .daemon.pid 锁抢占、存活检测、释放与优雅关闭既有 daemon（Tier 0，无原型 Mixin）
import { isProvenPidReuse } from '../platform/process-probe.cjs';
import { lockPidFile, readPidRecord } from '../utils/pid-file.cjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ROOT_DIR, defaultCdp } from './constants.mjs';
import { writeFileAtomicSync, canonicalRealpathSync } from './fs-atomic.mjs';

export const WINDOWS_DAEMON_IMAGE_RE =
  /^(?:node|nodejs|obsidian-prism(?:-watcher)?|watcher|agy-claude-style|antigravity|electron|agy)(?:\.exe)?$/i;

export const DAEMON_SHUTDOWN_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']);

export function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

export function isAutomatedTestRuntime() {
  if (process.env.NODE_ENV === 'test') return true;
  if (process.env.NODE_TEST_CONTEXT) return true;
  return Array.isArray(process.execArgv) && process.execArgv.some((a) => a === '--test' || a.startsWith('--test-'));
}

export function parseTasklistCsvImageName(csvOutput, expectedPid) {
  const targetPid = Number(expectedPid);
  if (!Number.isInteger(targetPid) || targetPid <= 0) return '';
  const lines = String(csvOutput || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('"')) continue;
    const fields = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        fields.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    fields.push(cur);
    if (fields.length >= 2 && Number(fields[1].trim()) === targetPid) {
      return String(fields[0] || '').trim();
    }
  }
  return '';
}

export function probeWindowsProcessImageNameSync(pid, execFn = execFileSync) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return { status: 'exited', imageName: '' };
  try {
    const out = execFn('tasklist', ['/FI', `PID eq ${n}`, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const imageName = parseTasklistCsvImageName(out, n);
    return imageName ? { status: 'alive', imageName } : { status: 'exited', imageName: '' };
  } catch {
    return { status: 'unknown', imageName: '' };
  }
}

export function queryWindowsProcessImageNameSync(pid, execFn = execFileSync) {
  return probeWindowsProcessImageNameSync(pid, execFn).imageName;
}

export function verifyDaemonPidLockToken(pidFile, expectedPid, currentOwnerToken = '') {
  const targetPid = Number(expectedPid);
  if (!pidFile || !Number.isInteger(targetPid) || targetPid <= 0) return false;
  try {
    const st = fs.lstatSync(pidFile);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    const raw = fs.readFileSync(pidFile, 'utf8').trim();
    if (!raw || !raw.startsWith('{')) return false;
    const parsed = JSON.parse(raw);
    if (Number(parsed?.pid) !== targetPid) return false;
    const token = typeof parsed?.token === 'string' ? parsed.token.trim() : '';
    if (!token) return false;
    if (currentOwnerToken && token === currentOwnerToken) return false;
    return true;
  } catch {
    return false;
  }
}

export function queryProcessCommandLineSync(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return null;
  try {
    if (process.platform === 'linux') {
      const raw = fs.readFileSync(`/proc/${n}/cmdline`);
      if (!raw || raw.length === 0) return '';
      return raw.toString('utf8').replace(/\0+/g, ' ').trim();
    }
    if (process.platform === 'win32') {
      return null;
    }
    const out = execFileSync('ps', ['-p', String(n), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return String(out || '').trim();
  } catch {
    return null;
  }
}

export function isObsidianPrismDaemonCommandLine(commandLine) {
  const cmd = String(commandLine || '').replace(/\\/g, '/').trim().toLowerCase();
  if (!cmd) return false;
  if (/--type=/.test(cmd)) return false;
  const hasPrismBrand = /(?:obsidian-prism|antigravity-prism|agy-claude-style)/.test(cmd);
  const hasDaemonScript = /(?:sidecars\/daemon\/main\.mjs|\/daemon\/main\.mjs|\/watch\.js)\b/.test(cmd);
  if (hasPrismBrand && hasDaemonScript) return true;
  const hasRelativeMain = /(?:^|[\s"'=])main\.mjs(?:$|[\s"'])/.test(cmd);
  if (
    hasRelativeMain &&
    /(?:^|\s|\/)(?:node|nodejs)(?:\.exe)?(?:\s|"|'|$)|sidecar_sdk\/register_loader\.js\b/.test(cmd)
  ) {
    return true;
  }
  return false;
}

export function parseArgs(argv) {
  const args = argv.slice(2);
  let once = false;
  let port = null;
  let rootDir = DEFAULT_ROOT_DIR;
  let gitRepoDir = null;
  let outFile = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--once') once = true;
    else if (a === '--port' && args[i + 1]) port = parseInt(args[++i], 10);
    else if (a === '--root' && args[i + 1]) rootDir = path.resolve(args[++i]);
    else if (a === '--repo' && args[i + 1]) gitRepoDir = path.resolve(args[++i]);
    else if (a === '--out' && args[i + 1]) outFile = path.resolve(args[++i]);
  }
  return { once, port, rootDir, gitRepoDir, outFile };
}

export function isMainEntry(argv1, moduleFilename) {
  if (!argv1 || !moduleFilename) return false;
  let selfPath = String(moduleFilename);
  if (selfPath.startsWith('file://')) {
    try {
      selfPath = fileURLToPath(selfPath);
    } catch {
      return false;
    }
  }
  let resolvedArgv;
  let resolvedSelf;
  try {
    resolvedArgv = canonicalRealpathSync(argv1);
  } catch {
    resolvedArgv = path.resolve(argv1);
  }
  try {
    resolvedSelf = canonicalRealpathSync(selfPath);
  } catch {
    resolvedSelf = path.resolve(selfPath);
  }
  if (process.platform === 'win32') {
    return (
      resolvedArgv.replace(/^\\\\\?\\/, '').toLowerCase() ===
      resolvedSelf.replace(/^\\\\\?\\/, '').toLowerCase()
    );
  }
  return resolvedArgv === resolvedSelf;
}

export function registerDaemonShutdownSignals(daemon, opts = {}) {
  const proc = opts.proc || process;
  const exitFn = typeof opts.exit === 'function' ? opts.exit : (code) => proc.exit(code);
  let shuttingDown = false;
  let shutdownPromise = null;
  const shutdown = () => {
    if (shuttingDown) return shutdownPromise;
    shuttingDown = true;
    shutdownPromise = Promise.resolve()
      .then(() => daemon.stop(false))
      .catch(() => {})
      .finally(() => {
        exitFn(0);
      });
    return shutdownPromise;
  };
  const listeners = [];
  for (const sig of DAEMON_SHUTDOWN_SIGNALS) {
    const handler = () => {
      void shutdown();
    };
    proc.on(sig, handler);
    listeners.push({ sig, handler });
  }
  return {
    shutdown,
    dispose() {
      if (typeof proc.off === 'function') {
        for (const { sig, handler } of listeners) {
          proc.off(sig, handler);
        }
      }
    },
  };
}

export class PidLockManager {
  constructor({
    pidFile = '',
    ownerToken = '',
    getCdp = () => null,
    loadedCdpVerifier = null,
    daemonPidVerifier = null,
  } = {}) {
    this.pidFile = pidFile;
    this.ownerToken = ownerToken;
    this._getCdp = getCdp;
    this._loadedCdpVerifier = typeof loadedCdpVerifier === 'function' ? loadedCdpVerifier : null;
    this._daemonPidVerifier = typeof daemonPidVerifier === 'function' ? daemonPidVerifier : null;
    this.claimed = false;
  }

  setLoadedCdpVerifier(fn) {
    this._loadedCdpVerifier = typeof fn === 'function' ? fn : null;
  }

  stopExistingDaemon({
    verifyPid = null,
    inspectCommandLine = null,
    inspectProcess = null,
    queryTasklist = null,
    killProcess = null,
  } = {}) {
    try {
      if (!this.pidFile) return false;
      let pidStat;
      try {
        pidStat = fs.lstatSync(this.pidFile);
      } catch {
        return false;
      }
      if (pidStat.isSymbolicLink() || !pidStat.isFile()) return false;

      const cdp = this._getCdp?.();
      const prevPid =
        typeof cdp?.readPidFromLockFile === 'function'
          ? cdp.readPidFromLockFile(this.pidFile)
          : (() => {
              const raw = fs.readFileSync(this.pidFile, 'utf8').trim();
              if (/^\d+$/.test(raw)) return parseInt(raw, 10);
              return Number(JSON.parse(raw)?.pid);
            })();
      if (!Number.isInteger(prevPid) || prevPid <= 0 || prevPid === process.pid || !isPidAlive(prevPid)) {
        return false;
      }

      const customVerifier =
        typeof verifyPid === 'function'
          ? verifyPid
          : typeof this._daemonPidVerifier === 'function'
          ? this._daemonPidVerifier
          : null;

      let safeToKill = false;
      if (customVerifier) {
        safeToKill = Boolean(customVerifier(prevPid, this.pidFile));
      } else if (typeof cdp?.isExpectedDaemonProcess === 'function') {
        const isDefaultVerifier =
          cdp.isExpectedDaemonProcess === this._loadedCdpVerifier ||
          cdp.isExpectedDaemonProcess === defaultCdp.isExpectedDaemonProcess;
        if (!isDefaultVerifier) {
          safeToKill = Boolean(cdp.isExpectedDaemonProcess(prevPid, this.pidFile));
        } else {
          const hasUnifiedProbe =
            typeof inspectProcess === 'function' || typeof cdp.inspectProcessSync === 'function';
          let procInfo =
            typeof inspectProcess === 'function'
              ? inspectProcess(prevPid)
              : typeof cdp.inspectProcessSync === 'function'
              ? cdp.inspectProcessSync(prevPid)
              : null;
          if (procInfo && typeof inspectCommandLine === 'function') {
            procInfo = { ...procInfo, commandLine: inspectCommandLine(prevPid), argv: undefined };
          }
          const cdpVerified = hasUnifiedProbe
            ? Boolean(cdp.isExpectedDaemonProcess(prevPid, { procInfo, lockFile: this.pidFile }))
            : Boolean(cdp.isExpectedDaemonProcess(prevPid, this.pidFile));
          if (!cdpVerified) {
            safeToKill = false;
          } else if (hasUnifiedProbe && procInfo?.commandLine?.trim()) {
            // A hot-loaded older CDP may accept any Node image.
            safeToKill = cdp.isExpectedDaemonProcess === defaultCdp.isExpectedDaemonProcess ||
              defaultCdp.isExpectedDaemonProcess(prevPid, { procInfo, lockFile: this.pidFile });
          } else if (typeof inspectCommandLine === 'function') {
            safeToKill = isObsidianPrismDaemonCommandLine(inspectCommandLine(prevPid));
          } else if (process.platform === 'win32') {
            const imgName =
              (procInfo && typeof procInfo.imageName === 'string' && procInfo.imageName.trim()) ||
              (typeof queryTasklist === 'function'
                ? queryTasklist(prevPid)
                : queryWindowsProcessImageNameSync(prevPid));
            safeToKill =
              Boolean(imgName) &&
              WINDOWS_DAEMON_IMAGE_RE.test(imgName.trim()) &&
              verifyDaemonPidLockToken(this.pidFile, prevPid, this.ownerToken);
          } else {
            const cmd = hasUnifiedProbe ? procInfo?.commandLine || '' : queryProcessCommandLineSync(prevPid);
            safeToKill = isObsidianPrismDaemonCommandLine(cmd);
          }
        }
      } else {
        safeToKill = false;
      }

      if (!safeToKill) return false;
      const killer = typeof killProcess === 'function' ? killProcess : (pid) => process.kill(pid);
      try {
        killer(prevPid);
        return true;
      } catch {
        return false;
      }
    } catch {
      return false;
    }
  }

  claimOwnership() {
    if (!this.ownerToken || !this.pidFile) return false;
    const release = lockPidFile(this.pidFile);
    try {
      const old = readPidRecord(this.pidFile);
      const alive = old && isPidAlive(old.pid);
      const startedAt = alive && JSON.parse(old.raw)?.startedAt;
      const inspect = this._getCdp?.()?.inspectProcessSync || defaultCdp.inspectProcessSync;
      const info = startedAt && inspect?.(old.pid);
      const reused = isProvenPidReuse(startedAt, info?.processStartMs ?? info?.startTime);
      if (alive && !reused) {
        if (old.pid === process.pid) return this.claimed && this.isCurrentOwner();
        if (!this.stopExistingDaemon()) return false;
        // Previous owner may exit without unlinking while we hold the handoff lock.
        const deadline = Date.now() + 3000;
        const wait = new Int32Array(new SharedArrayBuffer(4));
        while (isPidAlive(old.pid)) {
          if (Date.now() >= deadline) return false;
          Atomics.wait(wait, 0, 0, 25);
        }
      }
      const current = readPidRecord(this.pidFile);
      if (current && current.raw !== old?.raw) return false;
      writeFileAtomicSync(this.pidFile, JSON.stringify({
        pid: process.pid, token: this.ownerToken, startedAt: Date.now(),
      }), { mode: 0o600 });
      this.claimed = this.isCurrentOwner();
      return this.claimed;
    } finally { release(); }
  }

  isCurrentOwner() {
    try {
      const owner = readPidRecord(this.pidFile);
      return Boolean(this.ownerToken && owner?.pid === process.pid && owner.token === this.ownerToken);
    } catch { return false; }
  }

  releaseOwnership() {
    if (!this.claimed) return;
    this.claimed = false;
    try {
      const release = lockPidFile(this.pidFile);
      try {
        if (this.isCurrentOwner()) fs.unlinkSync(this.pidFile);
      } finally { release(); }
    } catch {} // A pending takeover holds the lock and owns retirement of this record.
  }
}
