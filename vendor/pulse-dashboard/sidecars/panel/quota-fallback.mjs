// Quota window classification & userStatus fallback helpers (split from store.mjs for Law 2 size ratchet).
import { quotaMetrics } from './metrics.mjs';

function quotaDate(ts) {
  return Number.isFinite(ts) && ts > 0 && ts <= 8.64e15 ? new Date(ts) : null;
}

function toIsoResetTime(raw) {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw)) return raw;
  if (raw && typeof raw === 'object' && raw.seconds !== undefined) {
    const sec = Number(raw.seconds);
    const nanos = Number(raw.nanos ?? 0);
    if (Number.isFinite(sec) && sec > 0) {
      return quotaDate(sec * 1000 + Math.floor((Number.isFinite(nanos) ? nanos : 0) / 1e6))?.toISOString() ?? null;
    }
  }
  if (typeof raw === 'number' || typeof raw === 'bigint') {
    const n = Number(raw);
    return quotaDate(n > 1e11 ? n : n * 1000)?.toISOString() ?? null;
  }
  return null;
}

export const QUOTA_CLAUDE_RE = /claude|anthropic|sonnet|opus|haiku|gpt|openai|\bo[134]\b|(?:^|[-_\s])3p(?:$|[-_\s])|third[-_\s]?party/i;
export const QUOTA_GEMINI_RE = /gemini|google|neon|carbon|hydrogen|argon|helium|orchestrator|wtu|\bpro\b|flash|(?:^|[^a-z0-9])m(?:427|535)(?![a-z0-9])/i;
export const parseResetMs = (w) => { const ms = typeof w?.resetAt === 'string' ? Date.parse(w.resetAt) : NaN; return Number.isFinite(ms) ? ms : NaN; };
export const canonicalQuotaPoolKey = (g) => {
  if (!g || typeof g !== 'object') return '';
  const m = (s) => (QUOTA_CLAUDE_RE.test(s) ? 'claude' : QUOTA_GEMINI_RE.test(s) ? 'gemini' : '');
  return m([g.id, g.groupId, g.name, g.label, g.displayName, g.windows?.['5h']?.id, g.windows?.weekly?.id].filter(Boolean).join(' ')) || (g.description ? m(g.description) : '') || String(g.id || '').trim();
};

const QUOTA_WIN_WEEK_RE = /(?:^|[-_\s])(?:week(?:ly)?|1w|7d|7[_-]?days?)(?:$|[-_\s])/i;
const QUOTA_WIN_5H_RE = /(?:^|[-_\s])(?:5h|5hr|5[_-]?hours?|five[_-]?hours?)(?:$|[-_\s])/i;
const QUOTA_ANCHOR_TOL_MS = 120000;

const spanDurationSec = (v) => {
  if (typeof v === 'number' || (typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v.trim()))) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : NaN; }
  if (typeof v === 'string') { const m = v.trim().match(/^(\d+(?:\.\d+)?)s$/i); return m ? Number(m[1]) : NaN; }
  if (v && typeof v === 'object' && v.seconds !== undefined) { const s = Number(v.seconds); return Number.isFinite(s) && s > 0 ? s : NaN; }
  return NaN;
};

export const collectQuotaAnchors = (...lists) => {
  const anchors = Object.create(null);
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const g of list) {
      const fam = canonicalQuotaPoolKey(g);
      if (!fam) continue;
      let entry = anchors[fam];
      for (const k of ['5h', 'weekly']) {
        const ms = parseResetMs(g?.windows?.[k]);
        if (!Number.isFinite(ms)) continue;
        if (!entry) entry = anchors[fam] = { '5h': [], weekly: [] };
        if (!entry[k].includes(ms)) entry[k].push(ms);
      }
    }
  }
  return anchors;
};

const matchQuotaAnchorWindow = (anchors, family, resetMs) => {
  const entry = anchors && family && anchors[family];
  if (!entry || !Number.isFinite(resetMs)) return null;
  let best5 = Infinity, bestW = Infinity;
  for (const ms of entry['5h'] || []) { const d = Math.abs(resetMs - ms); if (d < best5) best5 = d; }
  for (const ms of entry.weekly || []) { const d = Math.abs(resetMs - ms); if (d < bestW) bestW = d; }
  if (bestW <= QUOTA_ANCHOR_TOL_MS && bestW < best5) return 'weekly';
  if (best5 <= QUOTA_ANCHOR_TOL_MS && best5 < bestW) return '5h';
  return null;
};

export function fallbackQuotaFromUserStatus(user, now = Date.now(), knownAnchors = null) {
  const configs = user?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (!Array.isArray(configs) || !configs.length) return [];
  const groups = new Map();
  for (const cfg of configs) {
    const qi = cfg?.quotaInfo;
    if (!qi || typeof qi !== 'object') continue;
    const resetTime = toIsoResetTime(qi.resetTime ?? qi.resetAt);
    const resetMs = resetTime ? Date.parse(resetTime) : NaN;
    const rawFrac = qi.remainingFraction ?? qi.remaining?.remainingFraction ?? qi.remaining;
    const fracNum = typeof rawFrac === 'number' || (typeof rawFrac === 'string' && rawFrac.trim() !== '') ? Number(rawFrac) : NaN;
    if (!Number.isFinite(fracNum) || fracNum < 0 || fracNum > 1) continue;
    const label = String(cfg.label || cfg.displayName || cfg.modelId || cfg.modelOrAlias?.model || cfg.modelOrAlias?.choice?.value || cfg.model || cfg.id || '').trim();
    const modelId = String(cfg.modelId || cfg.modelOrAlias?.model || cfg.modelOrAlias?.choice?.value || cfg.model || cfg.id || '').trim();
    const hay = `${label} ${modelId}`.toLowerCase();
    let family = 'model';
    let displayName = label || modelId || 'Quota Pool';
    if (QUOTA_CLAUDE_RE.test(hay)) { family = 'claude'; displayName = 'Claude / GPT'; }
    else if (QUOTA_GEMINI_RE.test(hay)) { family = 'gemini'; displayName = 'Gemini'; }
    else if (modelId || label) { family = (modelId || label).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'model'; }
    let winKey = '';
    for (const rawId of [qi.window, qi.windowType, qi.windowName, qi.period, qi.cadence, qi.bucketId]) {
      if (typeof rawId !== 'string' || !rawId.trim()) continue;
      if (QUOTA_WIN_WEEK_RE.test(rawId)) { winKey = 'weekly'; break; }
      if (QUOTA_WIN_5H_RE.test(rawId)) { winKey = '5h'; break; }
    }
    if (!winKey) {
      for (const rawSpan of [qi.windowDuration, qi.duration, qi.durationSeconds, qi.periodSeconds]) {
        const sec = spanDurationSec(rawSpan);
        if (Number.isFinite(sec)) { winKey = sec >= 24 * 3600 ? 'weekly' : sec <= 12 * 3600 ? '5h' : ''; if (winKey) break; }
      }
    }
    if (!winKey && Number.isFinite(resetMs)) {
      winKey = matchQuotaAnchorWindow(knownAnchors, family, resetMs) || (resetMs - now > 6 * 3600 * 1000 ? 'weekly' : '5h');
    }
    if (!winKey) winKey = '5h';
    const bucket = {
      bucketId: `${family}-${winKey}`,
      window: winKey,
      remainingFraction: fracNum,
      ...(qi.remainingAmount !== undefined ? { remainingAmount: qi.remainingAmount } : {}),
      ...(resetTime ? { resetTime } : {}),
      disabled: qi.disabled === true,
      description: displayName,
    };
    let g = groups.get(family);
    if (!g) groups.set(family, g = { displayName, description: '', buckets: new Map() });
    const prev = g.buckets.get(winKey), exp = Number.isFinite(resetMs) && resetMs <= now, pExp = prev && Number.isFinite(prev._rm) && prev._rm <= now;
    if (!prev || (pExp && !exp) || (pExp === exp && fracNum < prev.remainingFraction)) { bucket._rm = resetMs; g.buckets.set(winKey, bucket); }
  }
  if (!groups.size) return [];
  return quotaMetrics({ groups: [...groups.values()].map((g) => ({ displayName: g.displayName, description: g.description, buckets: [...g.buckets.values()] })) }, now);
}
