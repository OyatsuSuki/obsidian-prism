// 跨平台端口读取、锁文件 PID 解析与原生进程探针（零 PowerShell / 零 WMI）
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { PORT_FILE } = require('../utils/fs-safe.cjs');

const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..', '..');

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

/**
 * 使用 Node 原生 detached + windowsHide 派生独立后台无窗子进程（0 黑框、零 PowerShell、零 WMI）。
 */
function spawnBreakawayNodeProcess(nodeArgs, opts = {}) {
  const exe = process.execPath;
  const cwd = opts.cwd || DEFAULT_ROOT_DIR;

  try {
    const spawnOpts = {
      cwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    };
    if (opts.env && typeof opts.env === 'object') {
      spawnOpts.env = opts.env;
    }
    const child = spawn(exe, nodeArgs, spawnOpts);
    if (child && typeof child.on === 'function') {
      child.on('error', () => {});
    }
    if (child && Number.isInteger(child.pid) && child.pid > 0) {
      child.unref();
      return { spawned: true, pid: child.pid, method: 'node-detached-windowshide' };
    }
  } catch {
    // Ignore
  }

  return { spawned: false, pid: null, method: null };
}

function readPort(portFile = PORT_FILE) {
  if (process.env.AG_CDP_PORT) return parseInt(process.env.AG_CDP_PORT, 10);
  try {
    const text = fs.readFileSync(portFile, 'utf8');
    const port = parseInt(text.split(/\r?\n/)[0].trim(), 10);
    return Number.isInteger(port) && port > 0 ? port : null;
  } catch {
    return null;
  }
}

// 统一解析纯整数或 JSON {"pid":12345} 锁文件，杜绝 parseInt("{...") -> NaN
function readPidFromLockFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return null;
    if (/^\d+$/.test(raw)) {
      const n = parseInt(raw, 10);
      return Number.isInteger(n) && n > 0 ? n : null;
    }
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      const n = Number(parsed && parsed.pid);
      return Number.isInteger(n) && n > 0 ? n : null;
    }
  } catch {}
  return null;
}

function isProvenPidReuse(lockStartedAt, processStartMs) {
  // Kernel start times can have second-level resolution. Keep the same
  // tolerance for both signal refusal and stale-record retirement.
  return Number.isFinite(lockStartedAt) && lockStartedAt > 0 &&
    Number.isFinite(processStartMs) && processStartMs > lockStartedAt + 5000;
}

function matchesExpectedDaemonSignature(imageName, commandLine = '', opts = {}) {
  const windows = process.platform === 'win32' || /\.exe$/i.test(imageName);
  const normalize = value => {
    const text = String(value || '').trim().replace(/\\/g, '/');
    return windows ? text.toLowerCase() : text;
  };
  const img = path.posix.basename(normalize(imageName)).toLowerCase();
  const cmd = normalize(commandLine);
  const startedAt = Number(opts?.lockStartedAt);
  const start = Number(opts?.processStartMs);
  if (!img || /--type=/.test(cmd) || isProvenPidReuse(startedAt, start) ||
      (start > 0 && startedAt - start > 120000)) return false;
  if (/^(?:obsidian-prism(?:-watcher)?|agy-claude-style)(?:\.exe)?$/.test(img)) return true;
  if (!/^(?:node(?:-mainthread)?|nodejs|antigravity(?:-app)?|electron|agy)(?:\.exe)?$/.test(img)) return false;

  // Only the script argument counts. A path mentioned by an unrelated build
  // script (or by node -e) cannot identify that process as a Prism owner.
  const args = opts?.argv?.map(normalize) || (cmd.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(a => a.replace(/^['"]|['"]$/g, ''));
  let i = 1;
  while (args[i]?.startsWith('-')) {
    const flag = args[i++];
    if (flag === '--') break;
    if (/^(?:-r|--(?:import|require|loader|experimental-loader|conditions|env-file))$/.test(flag)) {
      if (!args[i] || args[i].startsWith('-')) return false;
      i++;
      continue;
    }
    if (/^--max-old-space-size=\d+$/.test(flag)) continue;
    // Unknown options may consume the next argument or select a non-script mode.
    if (/^--(?:import|require|loader|experimental-loader|conditions|env-file)=.+$/.test(flag)) continue;
    if (!/^--(?:no-warnings|trace-warnings|enable-source-maps|preserve-symlinks(?:-main)?)$/.test(flag)) return false;
  }
  const script = args[i];
  if (!script || script.startsWith('-')) return false;
  const cwd = normalize(opts?.cwd);
  const absolute = /^(?:\/|[a-z]:\/)/.test(script);
  const file = path.posix.normalize(absolute || !cwd ? script : cwd + '/' + script);
  const root = opts?.lockFile && path.posix.dirname(normalize(opts.lockFile));
  if (root) {
    if (!(opts.matchedLockPid && (absolute || cwd))) return false;
    const rel = path.posix.relative(root, file);
    if (rel === 'sidecars/daemon/main.mjs' || rel === 'watch.js' || rel === 'inject.js') return true;
    if (rel === 'agy-dock-entry.mjs' && args.includes('--daemon')) return true;
    if (rel === 'main.mjs' && /\/(?:sidecars\/daemon|obsidian-prism)$/.test(root)) return true;
    return false;
  }
  if (/(?:^|\/)(?:obsidian-prism|antigravity-prism|agy-claude-style)\/(?:sidecars\/daemon\/main\.mjs|watch\.js|inject\.js)$/.test(file)) return true;
  if (!opts?.matchedLockPid) return script === 'watch.js' && !root;
  if (file.endsWith('/obsidian-prism/main.mjs')) return true;
  if (!root && file.endsWith('/sidecars/daemon/main.mjs')) return true;
  // On hosts without a cwd probe, a bare SDK entrypoint additionally needs
  // a matching, timestamped owner. A legacy numeric PID alone is insufficient.
  return !cwd && startedAt > 0 && start > 0 && /sidecar_sdk\/register_loader\.js\b/.test(cmd) &&
    /^(?:\.\/)?main\.mjs$/.test(script);
}

// 解析 Windows `tasklist /FO CSV /NH`（含可选 `/V`）标准 RFC-4180 CSV 输出
function parseWindowsTasklistCsv(csvText) {
  const rows = [];
  const lines = String(csvText || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('"')) continue;
    const cols = [];
    let i = 0;
    while (i < line.length) {
      if (line[i] === '"') {
        i += 1;
        let val = '';
        while (i < line.length) {
          if (line[i] === '"') {
            if (i + 1 < line.length && line[i + 1] === '"') {
              val += '"';
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          val += line[i];
          i += 1;
        }
        cols.push(val);
        while (i < line.length && line[i] !== ',') i += 1;
        if (i < line.length && line[i] === ',') i += 1;
      } else {
        const comma = line.indexOf(',', i);
        if (comma < 0) {
          cols.push(line.slice(i).trim());
          break;
        }
        cols.push(line.slice(i, comma).trim());
        i = comma + 1;
      }
    }
    if (cols.length < 2) continue;
    const pid = parseInt(String(cols[1] || '').trim(), 10);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    rows.push({
      imageName: String(cols[0] || '').trim(),
      pid,
      sessionName: cols[2] || '',
      memUsage: cols[4] || '',
      status: cols[5] || '',
      windowTitle: cols.length >= 9 ? String(cols[8] || '').trim() : '',
    });
  }
  return rows;
}

// 单次原生系统探针获取进程映像名、启动时间与命令行（Windows 使用原生 tasklist CSV，零 PowerShell / 零 WMI）
function inspectProcessSync(pid, opts = null) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return null;
  try {
    process.kill(n, 0);
  } catch (err) {
    if (!err || err.code !== 'EPERM') return null;
  }
  const hasCustomExec = Boolean(opts && typeof opts.execFileSyncFn === 'function');
  const execFn = hasCustomExec ? opts.execFileSyncFn : execFileSync;
  const platform = (opts && opts.platform) || process.platform;
  try {
    if (platform === 'win32') {
      if (n === process.pid && !hasCustomExec) {
        const startMs = Math.max(1, Math.round(Date.now() - process.uptime() * 1000));
        return {
          pid: n,
          imageName: path.basename(process.execPath) || 'node.exe',
          startTime: startMs,
          processStartMs: startMs,
          commandLine: Array.isArray(process.argv) ? process.argv.join(' ') : '',
        };
      }
      const out = execFn(
        'tasklist',
        ['/FI', `PID eq ${n}`, '/FO', 'CSV', '/NH'],
        {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 5000,
          stdio: ['ignore', 'pipe', 'ignore'],
        }
      );
      const rows = parseWindowsTasklistCsv(out);
      const matched = rows.find((r) => r.pid === n);
      if (!matched || !matched.imageName) return null;
      return {
        pid: n,
        imageName: matched.imageName,
        startTime: 0,
        processStartMs: 0,
        commandLine: '',
      };
    }
    if (platform === 'linux') {
      let imageName = '';
      let commandLine = '';
      let argv, cwd;
      try { cwd = fs.readlinkSync('/proc/' + n + '/cwd'); } catch {}
      let processStartMs = 0;
      try {
        imageName = fs.readFileSync(`/proc/${n}/comm`, 'utf8').trim();
      } catch {}
      try {
        const rawCmd = fs.readFileSync(`/proc/${n}/cmdline`);
        if (rawCmd && rawCmd.length > 0) {
          argv = rawCmd.toString('utf8').split('\0');
          commandLine = argv.join(' ').trim();
        }
      } catch {}
      try {
        const statText = fs.readFileSync(`/proc/${n}/stat`, 'utf8');
        const rparen = statText.lastIndexOf(')');
        if (rparen > 0) {
          const fields = statText.slice(rparen + 2).trim().split(/\s+/);
          const startTicks = Number(fields[19]);
          if (Number.isFinite(startTicks) && startTicks > 0) {
            const procStat = fs.readFileSync('/proc/stat', 'utf8');
            const btimeMatch = /^btime\s+(\d+)$/m.exec(procStat);
            if (btimeMatch) {
              const bootSec = Number(btimeMatch[1]);
              if (Number.isFinite(bootSec) && bootSec > 0) {
                processStartMs = Math.round(bootSec * 1000 + (startTicks / 100) * 1000);
              }
            }
          }
        }
      } catch {}
      if (!processStartMs && n === process.pid && !hasCustomExec) {
        processStartMs = Math.max(1, Math.round(Date.now() - process.uptime() * 1000));
      }
      if (!imageName && !commandLine) return null;
      return {
        pid: n,
        imageName: imageName || commandLine.split(/\s+/)[0] || '',
        startTime: processStartMs,
        processStartMs,
        commandLine, argv, cwd,
      };
    }
    // macOS / 其他 POSIX：使用 ps 单次读取 args、comm 与 lstart（UTC）
    const posixEnv = { ...process.env, LC_ALL: 'C', TZ: 'UTC' };
    const commOut = execFn('ps', ['-p', String(n), '-o', 'comm='], {
      encoding: 'utf8',
      timeout: 2500,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: posixEnv,
    });
    const imageName = String(commOut || '').trim();
    if (!imageName) return null;
    let commandLine = '';
    try {
      const argsOut = execFn('ps', ['-p', String(n), '-o', 'args='], {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: posixEnv,
      });
      commandLine = String(argsOut || '').trim();
    } catch {}
    let processStartMs = 0;
    try {
      const lstartOut = execFn('ps', ['-p', String(n), '-o', 'lstart='], {
        encoding: 'utf8',
        timeout: 2500,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: posixEnv,
      });
      const rawStart = String(lstartOut || '').trim().replace(/\s+/g, ' ');
      if (rawStart) {
        const hasTz = /(?:[+-]\d{2}:?\d{2}|UTC|GMT|Z)$/i.test(rawStart);
        const parsedMs = Date.parse(hasTz ? rawStart : `${rawStart} UTC`);
        if (Number.isFinite(parsedMs) && parsedMs > 0) {
          processStartMs = Math.round(parsedMs);
        }
      }
    } catch {}
    if (processStartMs <= 0 && n === process.pid && !hasCustomExec) {
      processStartMs = Math.max(1, Math.round(Date.now() - process.uptime() * 1000));
    }
    return {
      pid: n,
      imageName,
      startTime: processStartMs,
      processStartMs,
      commandLine,
    };
  } catch {
    return null;
  }
}

function createProcessProbe({ rootDir = path.resolve(__dirname, '..', '..'), portFile = PORT_FILE } = {}) {
  function findDaemonLockMetaForPid(pid, customLockFile = null) {
    const envPluginDir = process.env.AG_PRISM_PLUGIN_DIR;
    const candidates = customLockFile ? [customLockFile] : [
      path.join(rootDir, '.daemon.pid'),
      envPluginDir && path.join(envPluginDir, '.daemon.pid'),
      path.join(os.homedir(), '.gemini', 'config', 'plugins', 'obsidian-prism', '.daemon.pid'),
    ];
    const seen = new Set();
    for (const filePath of candidates) {
      if (!filePath || seen.has(filePath)) continue;
      seen.add(filePath);
      try {
        if (!fs.existsSync(filePath)) continue;
        const raw = fs.readFileSync(filePath, 'utf8').trim();
        if (!raw) continue;
        if (/^\d+$/.test(raw) && parseInt(raw, 10) === pid) {
          return { matchedPid: true, lockFile: filePath, startedAt: 0 };
        }
        if (raw.startsWith('{')) {
          const parsed = JSON.parse(raw);
          if (Number(parsed?.pid) === pid) {
            return { matchedPid: true, lockFile: filePath, startedAt: Number(parsed?.startedAt || 0) };
          }
        }
      } catch {}
    }
    return { matchedPid: false, startedAt: 0 };
  }

  // 终止旧守护前核验进程映像名与启动时间/命令行，防止系统重启后 PID 复用误杀无关进程或宿主主窗口
  function isExpectedDaemonProcess(pid, probeOverride = null) {
    const n = Number(pid);
    if (!Number.isInteger(n) || n <= 0 || n === process.pid) return false;
    const isObjOverride = Boolean(probeOverride && typeof probeOverride === 'object');
    const customLock =
      typeof probeOverride === 'string'
        ? probeOverride
        : isObjOverride && typeof probeOverride.lockFile === 'string'
        ? probeOverride.lockFile
        : null;
    const lockMeta = findDaemonLockMetaForPid(n, customLock);
    if (customLock && !lockMeta.matchedPid) return false;
    const info = typeof probeOverride === 'function' ? probeOverride(n)
      : isObjOverride && Object.prototype.hasOwnProperty.call(probeOverride, 'procInfo')
        ? probeOverride.procInfo : inspectProcessSync(n);
    if (!info) return false;
    return matchesExpectedDaemonSignature(info.imageName, info.commandLine, {
      matchedLockPid: Boolean(info.matchedLockPid ?? lockMeta.matchedPid),
      lockStartedAt: Number(info.lockStartedAt ?? lockMeta.startedAt ?? 0),
      processStartMs: Number(info.processStartMs ?? info.startTime ?? 0),
      cwd: info.cwd, argv: info.argv, lockFile: customLock || lockMeta.lockFile,
    });
  }

  return {
    readPort: () => readPort(portFile),
    readPidFromLockFile,
    findDaemonLockMetaForPid,
    matchesExpectedDaemonSignature,
    parseWindowsTasklistCsv,
    inspectProcessSync,
    isExpectedDaemonProcess,
  };
}

module.exports = {
  isProvenPidReuse,
  isPidAlive,
  spawnBreakawayNodeProcess,
  readPort,
  readPidFromLockFile,
  matchesExpectedDaemonSignature,
  parseWindowsTasklistCsv,
  inspectProcessSync,
  createProcessProbe,
};
