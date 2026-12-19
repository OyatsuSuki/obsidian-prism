'use strict';

const fs = require('node:fs');
const { acquireProcessFileLock } = require('./process-file-lock.cjs');

function lockPidFile(file) {
  const release = acquireProcessFileLock(file + '.lock');
  if (!release) throw new Error('PID handoff already in progress');
  return release;
}

function readPidRecord(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile()) throw new Error('Invalid PID file');
    const raw = fs.readFileSync(file, 'utf8');
    const record = JSON.parse(raw);
    const pid = typeof record === 'number' ? record : record?.pid;
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid PID');
    return { pid, token: record?.token, startedAt: record?.startedAt, raw };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function removeStoppedRecord(file, raw, requireStopped) {
  const current = readPidRecord(file);
  if (current?.raw === raw) fs.unlinkSync(file);
  else if (current && requireStopped) throw new Error('PID owner changed during shutdown');
}

async function stopPidOwner(file, { alive, expected, terminate, requireStopped = false }) {
  if (!fs.existsSync(file)) return null;
  const release = lockPidFile(file);
  try {
    const owner = readPidRecord(file);
    if (!owner) return null;
    const { pid, raw } = owner;
    const running = alive(pid);
    if (running && (pid === process.pid || !expected(pid, owner))) {
      if (requireStopped) throw new Error(`Cannot verify live PID owner ${pid} for ${file}`);
      return null;
    }
    let stopped = null;
    if (running) {
      const result = await terminate(pid);
      if (!result.exited || alive(pid)) throw new Error('Previous owner is still running');
      if (result.signaled) stopped = pid;
    }
    removeStoppedRecord(file, raw, requireStopped);
    return stopped;
  } finally { release(); }
}

module.exports = { lockPidFile, readPidRecord, stopPidOwner };
