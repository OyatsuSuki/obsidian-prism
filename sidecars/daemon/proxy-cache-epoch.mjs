export let globalProxyCacheEpoch = 0;
export function invalidateAllProxyFetchCaches() { globalProxyCacheEpoch += 1; }
