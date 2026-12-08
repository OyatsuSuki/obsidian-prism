// Explicit Finite State Machine for Daemon Repo Update & Hot-Reload Coordinator (L3 Node)
export const REPO_UPDATE_STATES = Object.freeze({
  IDLE: 'IDLE',
  CHECKING: 'CHECKING',
  UP_TO_DATE: 'UP_TO_DATE',
  READY: 'READY',
  BLOCKED_UNC: 'BLOCKED_UNC',
  PULLING: 'PULLING',
  HOT_RELOADED: 'HOT_RELOADED',
  RESTART_SCHEDULED: 'RESTART_SCHEDULED',
  ERROR: 'ERROR',
});

export const REPO_UPDATE_TRANSITIONS = Object.freeze({
  IDLE: Object.freeze(['CHECKING', 'PULLING', 'BLOCKED_UNC', 'UP_TO_DATE', 'READY']),
  CHECKING: Object.freeze(['UP_TO_DATE', 'READY', 'BLOCKED_UNC', 'PULLING', 'ERROR', 'CHECKING']),
  UP_TO_DATE: Object.freeze(['CHECKING', 'PULLING', 'BLOCKED_UNC', 'UP_TO_DATE', 'READY']),
  READY: Object.freeze(['CHECKING', 'PULLING', 'BLOCKED_UNC', 'UP_TO_DATE', 'READY']),
  BLOCKED_UNC: Object.freeze(['CHECKING', 'BLOCKED_UNC', 'IDLE']),
  PULLING: Object.freeze(['HOT_RELOADED', 'RESTART_SCHEDULED', 'UP_TO_DATE', 'ERROR']),
  HOT_RELOADED: Object.freeze(['CHECKING', 'PULLING', 'UP_TO_DATE', 'READY']),
  RESTART_SCHEDULED: Object.freeze(['RESTART_SCHEDULED', 'CHECKING']),
  ERROR: Object.freeze(['CHECKING', 'PULLING', 'IDLE', 'UP_TO_DATE', 'READY', 'BLOCKED_UNC']),
});

export function ensureRepoUpdateFsm(upd) {
  if (!upd || typeof upd !== 'object') {
    return {
      state: REPO_UPDATE_STATES.IDLE,
      prevState: REPO_UPDATE_STATES.IDLE,
      reason: 'unattached',
      channel: 'stable',
      checkGen: 0,
      updatedAt: 0,
    };
  }
  if (!upd._repoUpdateFsm || typeof upd._repoUpdateFsm !== 'object') {
    upd._repoUpdateFsm = {
      state: REPO_UPDATE_STATES.IDLE,
      prevState: REPO_UPDATE_STATES.IDLE,
      reason: 'init',
      channel: 'stable',
      checkGen: 0,
      updatedAt: Date.now(),
    };
  }
  return upd._repoUpdateFsm;
}

export function transitionRepoUpdateFsm(upd, nextState, reason = '', extra = null) {
  const fsm = ensureRepoUpdateFsm(upd);
  if (!REPO_UPDATE_STATES[nextState]) return fsm.state;
  const allowed = REPO_UPDATE_TRANSITIONS[fsm.state] || [];
  if (fsm.state !== nextState && !allowed.includes(nextState)) {
    return fsm.state;
  }
  fsm.prevState = fsm.state;
  fsm.state = nextState;
  fsm.reason = String(reason || '');
  if (extra && typeof extra === 'object') {
    if (typeof extra.channel === 'string' && extra.channel) fsm.channel = extra.channel;
    if (Number.isInteger(extra.checkGen)) fsm.checkGen = extra.checkGen;
  }
  fsm.updatedAt = Date.now();
  return fsm.state;
}

export function bumpRepoCheckGen(upd, channel = '') {
  const fsm = ensureRepoUpdateFsm(upd);
  fsm.checkGen = (fsm.checkGen || 0) + 1;
  if (channel) fsm.channel = channel;
  return fsm.checkGen;
}

export function classifyUpdateOutcome({ gitState = null, hasUpdate = false, lastError = null } = {}) {
  if (gitState?.blockedUnc) return REPO_UPDATE_STATES.BLOCKED_UNC;
  if (hasUpdate) return REPO_UPDATE_STATES.READY;
  if (lastError) return REPO_UPDATE_STATES.ERROR;
  return REPO_UPDATE_STATES.UP_TO_DATE;
}

export function getRepoUpdateFsmSnapshot(upd) {
  const fsm = ensureRepoUpdateFsm(upd);
  return {
    state: fsm.state,
    prevState: fsm.prevState,
    reason: fsm.reason,
    channel: fsm.channel,
    checkGen: fsm.checkGen,
    updatedAt: fsm.updatedAt,
  };
}
