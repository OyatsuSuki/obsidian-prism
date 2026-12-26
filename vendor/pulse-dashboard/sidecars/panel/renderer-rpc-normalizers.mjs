export function normalizeApiProvider(provider, meta = {}) {
  if (typeof provider === 'string' && /GOOGLE_GEMINI|OPENAI|ANTHROPIC/i.test(provider)) {
    return provider;
  }
  const hint = `${meta.modelDisplayName || ''} ${meta.responseModel || ''} ${meta.responseModelFull || ''}`.toLowerCase();
  const custom = meta.customMetadata && typeof meta.customMetadata === 'object' ? meta.customMetadata : {};
  if (custom.used_claude === 'true' || /\bclaude\b|anthropic|\bsonnet\b|\bopus\b|\bhaiku\b/.test(hint) || Number(provider) === 26) {
    return 'API_PROVIDER_ANTHROPIC';
  }
  if (/\bgpt\b|openai|\bo[134]\b/.test(hint)) {
    return 'API_PROVIDER_OPENAI';
  }
  if (/\bgemini\b|neon|carbon|argon|hydrogen|helium|(?:^|[^a-z0-9])m(?:427|535)(?![a-z0-9])|orchestrator/.test(hint) || Number(provider) === 24) {
    return 'API_PROVIDER_GOOGLE_GEMINI';
  }
  return typeof provider === 'string' ? provider : '';
}

export function extractModelLabelMap(userStatusPayload) {
  const map = new Map();
  const configs = userStatusPayload?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (!Array.isArray(configs)) return map;
  for (const cfg of configs) {
    if (!cfg || typeof cfg !== 'object') continue;
    const label = typeof cfg.label === 'string' ? cfg.label.trim() : '';
    if (!label) continue;
    const modelVal = cfg.modelOrAlias?.choice?.value ?? cfg.modelOrAlias?.model;
    if (modelVal !== undefined && modelVal !== null) {
      map.set(String(modelVal), label);
    }
    if (typeof cfg.modelId === 'string' && cfg.modelId.trim()) {
      map.set(cfg.modelId.trim(), label);
    }
  }
  return map;
}

// Keep the host enum-to-ID mapping scoped to the current account.
export function extractModelRouting(user) {
  const knownModelEnums = new Map();
  const configs = user?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (Array.isArray(configs)) {
    for (const cfg of configs) {
      const key = cfg?.modelOrAlias?.choice?.value ?? cfg?.modelOrAlias?.model;
      if (key != null && typeof cfg.modelId === 'string' && cfg.modelId.trim()) {
        knownModelEnums.set(String(key), cfg.modelId.trim());
      }
    }
  }
  return { knownModelEnums, knownModelLabels: extractModelLabelMap(user) };
}

export function protoTimestampToIso(val) {
  if (val == null || val === '') return undefined;
  if (typeof val === 'bigint' || typeof val === 'number') {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    const d = new Date(n > 1e11 ? n : n * 1000);
    return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
  }
  if (typeof val === 'string') { const ms = Date.parse(val); return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined; }
  if (typeof val === 'object') {
    const sec = Number(val.seconds ?? 0), nanos = Number(val.nanos ?? 0);
    if (!Number.isFinite(sec) || sec <= 0) return undefined;
    const ms = sec * 1000 + (Number.isFinite(nanos) && nanos >= 0 ? Math.floor(nanos / 1e6) : 0);
    const d = Number.isFinite(ms) ? new Date(ms) : null;
    return d && Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
  }
  return undefined;
}

export function protoDurationToObject(val) {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'number') return Number.isFinite(val) && val >= 0 ? val : undefined;
  if (typeof val === 'string') return /^\d+(?:\.\d+)?s$/.test(val) ? val : undefined;
  if (typeof val === 'object') {
    if (val.seconds === undefined && val.nanos === undefined) return undefined;
    const sec = Math.trunc(Number(val.seconds ?? 0));
    const nanos = Math.trunc(Number(val.nanos ?? 0));
    if (!Number.isSafeInteger(sec) || sec < 0 || !Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9) {
      return undefined;
    }
    return { seconds: sec, nanos };
  }
  return undefined;
}

export function camelToUpperSnake(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  return s
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

export function normalizeRendererUserStatus(raw) {
  const us = raw?.userStatus && typeof raw.userStatus === 'object' ? raw.userStatus : {};
  const configs = Array.isArray(us?.cascadeModelConfigData?.clientModelConfigs)
    ? us.cascadeModelConfigData.clientModelConfigs.map((cfg) => ({
        label: typeof cfg?.label === 'string' ? cfg.label : '',
        modelId: typeof cfg?.modelId === 'string' ? cfg.modelId : '',
        modelOrAlias: cfg?.modelOrAlias || undefined,
        quotaInfo: cfg?.quotaInfo
          ? {
              remainingFraction: cfg.quotaInfo.remainingFraction,
              resetTime: protoTimestampToIso(cfg.quotaInfo.resetTime),
              ...Object.fromEntries(['window', 'bucketId', 'period', 'durationSeconds', 'windowDuration']
                .filter(k => cfg.quotaInfo[k] != null).map(k => [k, cfg.quotaInfo[k]])),
            }
          : undefined,
      }))
    : [];
  return {
    ...(raw?.quotaSummary ? { quotaSummary: normalizeRendererQuotaSummary(raw.quotaSummary).response } : {}),
    userStatus: {
      ...(us.isUsingLocalGeminiApiKey === true ? { isUsingLocalGeminiApiKey: true } : {}),
      email: typeof us.email === 'string' ? us.email : undefined,
      name: typeof us.name === 'string' ? us.name : undefined,
      cascadeModelConfigData: { clientModelConfigs: configs },
    },
  };
}

export const isObj = (v) => Boolean(v && typeof v === 'object');
export const strOr = (v, fb = '') => (typeof v === 'string' ? v : fb);

export function quotaResponse(groups, buckets) {
  if (!buckets.length) return { groups };
  return groups.length ? { groups, buckets } : { buckets };
}

export function normalizeRendererQuotaSummary(raw) {
  const root = isObj(raw?.response) ? raw.response : isObj(raw) ? raw : {};
  const normB = (b) => {
    const out = { bucketId: strOr(b.bucketId), displayName: strOr(b.displayName), description: strOr(b.description), disabled: b.disabled === true };
    const w = typeof b.window === 'string' ? b.window.trim() : '';
    if (w) out.window = w;
    const rem = b.remaining;
    if (isObj(rem)) {
      if (rem.case === 'remainingFraction' && rem.value !== undefined) out.remainingFraction = rem.value;
      else if (rem.case === 'remainingAmount' && rem.value !== undefined) out.remainingAmount = rem.value;
      else {
        if (rem.remainingFraction !== undefined) out.remainingFraction = rem.remainingFraction;
        if (rem.remainingAmount !== undefined) out.remainingAmount = rem.remainingAmount;
      }
    }
    if (b.remainingFraction != null) out.remainingFraction = b.remainingFraction;
    if (b.remainingAmount != null) out.remainingAmount = b.remainingAmount;
    const iso = protoTimestampToIso(b.resetTime);
    if (iso) out.resetTime = iso;
    return out;
  };
  const groups = Array.isArray(root.groups)
    ? root.groups.filter(isObj).map((g) => ({ displayName: strOr(g.displayName), description: strOr(g.description), buckets: Array.isArray(g.buckets) ? g.buckets.filter(isObj).map(normB) : [] }))
    : [];
  const buckets = Array.isArray(root.buckets) ? root.buckets.filter(isObj).map(normB) : [];
  const out = { response: quotaResponse(groups, buckets) };
  const at = [raw?.fulfilledTimeStamp, raw?.sourceUpdatedAt].find(Number.isFinite);
  if (at != null) out.sourceUpdatedAt = at;
  if (raw?.fulfilled === true) out.fulfilled = true;
  if (raw?.quotaSource) out.quotaSource = strOr(raw.quotaSource);
  if (raw?.scope != null || raw?.quotaScope != null) out.quotaScope = strOr(raw.scope ?? raw.quotaScope);
  if (raw?.readFailed != null || raw?.quotaReadFailed != null) out.quotaReadFailed = raw.readFailed === true || raw.quotaReadFailed === true;
  if (typeof raw?.refreshCapable === 'boolean') out.refreshCapable = raw.refreshCapable;
  return out;
}
