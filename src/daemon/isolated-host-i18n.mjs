// Obsidian Prism — Main-Frame Isolated World Host-i18n Coordinator (Ch4 off-mode reverse restore helper)
export class IsolatedHostI18nCoordinator {
  constructor({ getCdp = () => null } = {}) {
    this._getCdp = getCdp;
  }

  getMainFrameIsolatedContextIds(entry, filterIds = null) {
    if (!entry || !(entry.contextFrames instanceof Map) || !entry.mainFrameId) return [];
    const allowSet = Array.isArray(filterIds) ? new Set(filterIds) : null;
    const ids = [];
    for (const [ctxId, meta] of entry.contextFrames.entries()) {
      if (typeof ctxId !== 'number' || !meta) continue;
      if (allowSet && !allowSet.has(ctxId)) continue;
      if (meta.frameId !== entry.mainFrameId) continue;
      if (meta.isDefault === true) continue;
      if (meta.type !== 'isolated') continue;
      ids.push(ctxId);
    }
    return ids;
  }

  async syncIsolatedHostI18n(entry, shouldPause, opts = null) {
    const empty = { attempted: 0, pausedAny: false, newlyPaused: false, resumedAny: false };
    if (!entry || !entry.session || entry.session.closed) return empty;
    const cdp = this._getCdp();
    const pauseExpr = cdp?.ISOLATED_HOST_I18N_PAUSE_EXPRESSION || '';
    const resumeExpr = cdp?.ISOLATED_HOST_I18N_RESUME_EXPRESSION || '';
    const expr = shouldPause ? pauseExpr : resumeExpr;
    if (!expr) return empty;
    if (!shouldPause && !entry.isolatedHostI18nPaused && !(opts && opts.force)) return empty;
    const ctxIds = this.getMainFrameIsolatedContextIds(entry, opts && opts.contextIds);
    if (ctxIds.length === 0) {
      if (!shouldPause) entry.isolatedHostI18nPaused = false;
      return empty;
    }
    if (!(entry.isolatedHostI18nNoExtCtxs instanceof Set)) {
      entry.isolatedHostI18nNoExtCtxs = new Set();
    }
    const skipCheckedNoExt = Boolean(shouldPause && opts && opts.skipNoExt);
    let attempted = 0;
    let pausedAny = false;
    let newlyPaused = false;
    let resumedAny = false;
    for (const ctxId of ctxIds) {
      if (entry.session.closed) break;
      if (skipCheckedNoExt && entry.isolatedHostI18nNoExtCtxs.has(ctxId)) continue;
      attempted += 1;
      const res = await entry.session
        .send('Runtime.evaluate', { contextId: ctxId, expression: expr, returnByValue: true }, 1800)
        .catch(() => null);
      const val = res && res.result ? res.result.value : null;
      if (shouldPause) {
        if (val && val.ok && val.paused) {
          pausedAny = true;
          entry.isolatedHostI18nNoExtCtxs.delete(ctxId);
          if (!val.alreadyPaused) newlyPaused = true;
        } else if (val && val.ok && val.detected === false) {
          entry.isolatedHostI18nNoExtCtxs.add(ctxId);
        }
      } else if (val && val.ok && val.resumed) {
        resumedAny = true;
      }
    }
    if (shouldPause) {
      if (pausedAny) entry.isolatedHostI18nPaused = true;
    } else {
      entry.isolatedHostI18nPaused = false;
    }
    return { attempted, pausedAny, newlyPaused, resumedAny };
  }

  async forceMainWorldHostI18nOffRescan(entry) {
    if (!entry || !entry.session || entry.session.closed) return;
    await entry.session
      .evaluate(
        "(() => { try { window.__agPrismHostI18n?.setMode?.('off', true); (window.__agPrism || window.__agClaudeStyle)?.sync?.(); } catch {} return true; })()",
        false,
        2500
      )
      .catch(() => {});
  }
}
