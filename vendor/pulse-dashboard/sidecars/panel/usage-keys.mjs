// Upstream: ATtacK030130/antigrative-dashboard v0.9.1 (MIT License — Copyright (c) 2026 AG Pulse contributors)
// Integrated & adapted for Obsidian Prism under GPL-3.0-only compatibility terms.
// Pure leaf helpers shared by usage.mjs and usage-disk-worker.mjs (0 side effects, breaks static worker cycle).

const DATE_FMT_CACHE = new Map();

export function quotaModelFamily(value) {
  const s = String(value || '');
  if (/(?:^|[^a-z])argon(?:$|[^a-z])/i.test(s)) return 'gemini-argon';
  if (/gemini|neon|hydrogen|carbon|helium|(?:^|[^a-z0-9])m(?:427|535)(?![a-z0-9])|orchestrator/i.test(s)) return 'gemini';
  if (
    /claude|sonnet|opus|haiku|anthropic|gpt|openai/i.test(s) ||
    /(?:^|[^a-z0-9])o[134](?:$|[^a-z0-9])/i.test(s) ||
    /(?:^|[-_\s])3p(?:$|[-_\s])/i.test(s)
  ) {
    return '3p';
  }
  return null;
}

export function classifyQuotaGroupId(groups, model) {
  const list = Array.isArray(groups) ? groups.filter((g) => g && typeof g.id === 'string') : [];
  if (!list.length) return null;
  const kind = quotaModelFamily(model);
  const specific = kind && list.find((g) => quotaModelFamily(`${g.id} ${g.name || ''}`) === kind);
  if (specific) return specific.id;
  if (kind === 'gemini-argon') {
    const shared = list.find((g) => g.id === 'gemini' && quotaModelFamily(`${g.id} ${g.name || ''}`) === 'gemini');
    if (shared) return shared.id;
  }
  return kind ? null : list[0].id;
}

export function dateKey(time, zone = 'Asia/Shanghai') {
  let fmt = DATE_FMT_CACHE.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    if (DATE_FMT_CACHE.size >= 32) DATE_FMT_CACHE.delete(DATE_FMT_CACHE.keys().next().value);
    DATE_FMT_CACHE.set(zone, fmt);
  }
  const parts = fmt.formatToParts(time);
  const get = (key) => parts.find((p) => p.type === key).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function weekStart(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export const parseResetMs = (w) => {
  const ms = typeof w?.resetAt === 'string' ? Date.parse(w.resetAt) : NaN;
  return Number.isFinite(ms) ? ms : NaN;
};

export const applyLiveExpiry = (groups, now) => {
  if (!Array.isArray(groups)) return groups;
  let changed = false;
  const next = groups.map((g) => {
    if (!g?.windows) return g;
    let gChanged = false;
    const nextWin = { ...g.windows };
    for (const k of ['5h', 'weekly']) {
      const w = nextWin[k];
      if (!w || w.available === false || w.disabled === true || w.expired) continue;
      const ms = parseResetMs(w);
      if (Number.isFinite(ms) && ms <= now) {
        nextWin[k] = { ...w, expired: true };
        gChanged = true;
      }
    }
    if (!gChanged) return g;
    changed = true;
    return { ...g, windows: nextWin };
  });
  return changed ? next : groups;
};

export function buildQuotaWindowSpecs(groups){
  const specs=[],groupInfos=[];
  for(const g of (Array.isArray(groups)?groups:[])){
    if(!g||typeof g.id!=='string')continue;
    groupInfos.push({id:g.id,name:String(g.name||'')});
    for(const win of ['5h','weekly']){
      const b=g.windows?.[win];
      if(!b?.available||b.disabled===true)continue;
      const endAt=typeof b.resetAt==='string'?Date.parse(b.resetAt):NaN;
      if(!Number.isFinite(endAt))continue;
      const dur=win==='5h'?18000000:604800000;
      const remaining=typeof b.remaining==='number'&&Number.isFinite(b.remaining)&&b.remaining>=0&&b.remaining<=1?b.remaining:null;
      specs.push({id:`${g.id}:${win}`,groupId:g.id,window:win,startAt:endAt-dur,endAt,resetMinute:Math.round(endAt/60000),remaining});
    }
  }
  return {specs,groupInfos};
}
export function finalizeQuotaWindows(specs,counts={}){
  const out={};
  for(const spec of specs){
    const c=counts[spec.id];
    if(!c||!c.requests){
      out[spec.id]={resetMinute:spec.resetMinute,observedTokens:0,observedEqTokens:0,requests:0,estimatedFullTokens:null,usedFraction:null};
      continue;
    }
    const usedFraction=typeof spec.remaining==='number'?Math.max(0,Math.min(1,1-spec.remaining)):null;
    const estimatedFullTokens=c.observedTokens>0&&usedFraction!==null&&usedFraction>=0.05?Math.round(c.observedTokens/usedFraction):null;
    out[spec.id]={resetMinute:spec.resetMinute,observedTokens:c.observedTokens,observedEqTokens:c.observedEqTokens,estimatedFullTokens,requests:c.requests,usedFraction};
  }
  return out;
}

export function modelTierMultiplier(model) {
  if (/opus/i.test(model)) return 2.5;
  if (/haiku|lite/i.test(model)) return 0.25;
  return /flash/i.test(model) ? 0.35 : 1;
}

export function computeRowEquivalentTokens(row) {
  const input = row.uncached ?? 0, read = row.cacheRead ?? 0, write = row.cacheWrite ?? 0, output = row.output ?? 0;
  return {
    eqTokens: (input + .1 * read + 1.25 * write + 5 * output) * modelTierMultiplier(row.model),
    rawTokens: input + read + write + output,
  };
}

// Symbols survive DesktopUsage's object spreads but never enter the renderer JSON.
export const quotaIds = Symbol('quota ledger request hashes');
export const dayMs = 86400000;
export const decay = elapsed => 2 ** (-elapsed / (28 * dayMs));
export const localDay = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / dayMs;
export const dayType = d => d.getDay() === 0 || d.getDay() === 6 ? 'weekend' : 'weekday';

export function createActivityHistogram(now) {
  return { weekday: Array(24).fill(0), weekend: Array(24).fill(0), activeDays: [], asOf: now };
}

export function addActivity(hist, at, eqTokens) {
  const date = new Date(at), day = localDay(date);
  if (!Number.isFinite(day) || !(eqTokens > 0)) return;
  hist[dayType(date)][date.getHours()] += eqTokens * decay(Math.max(0, hist.asOf - at));
  if (day > localDay(new Date(hist.asOf)) - 60 && !hist.activeDays.includes(day)) hist.activeDays.push(day);
}

export function quotaTotals(now) {
  return { activityHistogram: createActivityHistogram(now), quotaWindowCounts: {}, requestIds: new Map() };
}

export function addQuotaRow(totals, row, groups, specs) {
  if (row.at === null || row.at > totals.activityHistogram.asOf) return;
  const { eqTokens, rawTokens } = computeRowEquivalentTokens(row);
  addActivity(totals.activityHistogram, row.at, eqTokens);
  if (row.at < totals.activityHistogram.asOf - 7 * dayMs) return;
  if (totals.requestIds.size < 4096) totals.requestIds.set(row.id, { eq: eqTokens, raw: rawTokens, at: row.at });
  else totals.requestOverflow = true;
  if (!specs.length) return;
  const gid = classifyQuotaGroupId(groups, row.model);
  for (const spec of specs) {
    if (gid !== spec.groupId || row.at < spec.startAt || row.at >= spec.endAt) continue;
    totals.quotaWindowCounts[spec.id] ??= { observedTokens: 0, observedEqTokens: 0, requests: 0 };
    const item = totals.quotaWindowCounts[spec.id];
    item.observedTokens += rawTokens;
    item.observedEqTokens += eqTokens;
    item.requests++;
  }
}

// Preserve just the preceding totals for enrichment of rows beyond the scan's ID cache.
export function quotaChange(row, old) {
  if (row.at == null) return;
  const { id, at, model, uncached, cacheRead, cacheWrite, output } = row;
  const result = { id, at, model, uncached, cacheRead, cacheWrite, output };
  if (old?.at != null) {
    const { eqTokens: eq, rawTokens: raw } = computeRowEquivalentTokens(old);
    const next = computeRowEquivalentTokens(row);
    if (next.eqTokens <= eq && next.rawTokens <= raw) return;
    result.previous = { eq, raw, at: old.at };
  }
  return result;
}
