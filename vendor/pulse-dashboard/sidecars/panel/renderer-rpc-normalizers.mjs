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
