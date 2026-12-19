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
    return { pid, token: record?.token, raw };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function stopPidOwner(file, { alive, expected, terminate }) {
  if (!fs.existsSync(file)) return null;
  const release = lockPidFile(file);
  try {
    const owner = readPidRecord(file);
    if (!owner) return null;
    const { pid, raw } = owner;
    let stopped = null;
    if (alive(pid)) {
      if (pid === process.pid || !expected(pid)) return null;
      const result = await terminate(pid);
      if (!result.exited || alive(pid)) throw new Error('Previous owner is still running');
      if (result.signaled) stopped = pid;
    }
    if (readPidRecord(file)?.raw === raw) fs.unlinkSync(file);
    return stopped;
  } finally { release(); }
}

module.exports = { lockPidFile, readPidRecord, stopPidOwner };
