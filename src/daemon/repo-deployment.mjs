import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomicSync, assertNotSymlinkSync } from './fs-atomic.mjs';

function stateFile(upd, repo) {
  if (!upd.rootDir || !repo || path.resolve(upd.rootDir) === path.resolve(repo)) return null;
  return path.join(upd.rootDir, '.repo-deployment.json');
}

export function deploymentStatus(upd, repo, head) {
  const file = stateFile(upd, repo);
  let state = upd._deployment;
  if (file && assertNotSymlinkSync(file)) state = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (state?.repo !== repo || !/^[a-f0-9]{40,64}$/i.test(state?.deployed)) return { pending: false };
  return { deployed: state.deployed, pending: !!state.pending || !!(head && !state.deployed.startsWith(head)) };
}

export function markDeployment(upd, repo, deployed, pending) {
  const file = stateFile(upd, repo);
  const state = { repo, deployed, pending };
  if (file) writeFileAtomicSync(file, JSON.stringify(state));
  upd._deployment = state;
}

export async function applyWindows(upd, repo, deployed) {
  const live = [...upd.getSessions().values()].filter(item => item && !item.session.closed);
  const results = await Promise.allSettled(live.map(async item => upd.invokeApplyToEntry(item)));
  const failed = results.filter(r => r.status === 'rejected' || r.value === false || r.value === null ||
    r.value?.ok === false || r.value?.status === 'error');
  if (failed.length) {
    if (!upd._deployment?.pending) markDeployment(upd, repo, deployed, true);
    const errors = failed.map(r => r.reason?.message || r.value?.error || 'injection failed');
    throw new Error('Failed to apply update to ' + failed.length + ' window(s): ' + errors.join(' | '));
  }
  return live.length > 0;
}
