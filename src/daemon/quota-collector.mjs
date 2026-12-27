// Join live trajectories and committed desktop totals without opening a ledger on a metrics poll.
import { RPC_ROUTE_STORAGE } from './constants.mjs';
import { quotaContextKey } from './quota-guard.mjs';
import { QuotaIntelligenceStore } from './quota-intelligence.mjs';

function localStore(tel) {
  const qi = tel._quotaIntelligence ??= new QuotaIntelligenceStore();
  qi.open(tel.resolveDataDir?.());
  return qi;
}

function currentRoute(tel) {
  const ctx = RPC_ROUTE_STORAGE.getStore();
  return ctx?.owner === tel ? ctx : null;
}

function routedAnonymousKey(tel, store) {
  const ctx = currentRoute(tel);
  if (ctx?.anonymousKey) return ctx.anonymousKey(store);
  const owner = ctx?.preferredEntry || store;
  const last = tel._quotaAccounts?.get(owner);
  if (store.identity || owner.quotaAccountHash || last?.store !== store || last.epoch !== store.epoch ||
      last.document !== owner.sidebarDocument || last.pid !== store.serverPid) return null;
  return last.key;
}

export function attachUsageHooks(tel, store) {
  const qi = localStore(tel);
  const accepts = scope => {
    const renderer = currentRoute(tel)?.preferredEntry?.quotaAccountHash;
    return store === tel._lazyStore && (!renderer || scope === renderer);
  };
  store.onTrajectory = async (scope, id, raw, options) => {
    if (!accepts(scope)) return;
    if (tel._lazyUsage) return tel._lazyUsage.ingestLive(scope, id, raw, options);
    const { usageRecords, LOCAL_SCOPE } = await import('../../vendor/pulse-dashboard/sidecars/panel/usage.mjs');
    if (!accepts(scope) || (options?.isCurrent && !options.isCurrent())) return;
    if (tel._lazyUsage) return tel._lazyUsage.ingestLive(scope, id, raw, options);
    const key = scope === LOCAL_SCOPE ? routedAnonymousKey(tel, store) : scope;
    if (!key) return;
    const rows = usageRecords(raw, id, { maxRows: 2048, maxBytes: 1024 * 1024 });
    // The first complete ledger summary supersedes these provisional readings.
    qi.ingestUsageRows(key, rows, Date.now(), tel._nextUsageRevision ?? 0, { provisional: true });
  };
  if (tel._lazyUsage) {
    store.onBackgroundResult = (scope, id, db, options) =>
      accepts(scope) && tel._lazyUsage.ingestDisk(scope, id, db, options);
  }
}

export async function openDesktopUsage(tel, dataDir) {
  const { DesktopUsage, LOCAL_SCOPE } = await import('../../vendor/pulse-dashboard/sidecars/panel/usage.mjs');
  if (tel._lazyUsage || !tel._lazyStore) return tel._lazyUsage;
  const store = tel._lazyStore, qi = localStore(tel);
  const owns = () => store === tel._lazyStore;
  tel._lazyUsage = new DesktopUsage(store, {
    dataDir, owns, quotaGroups: scope => qi.groupsFor(scope),
    onSummary(scope, value) {
      if (owns() && scope === store.identity && !store.usagePersistenceError) qi.hydrateUsage(scope, value);
    },
    onRows(scope, rows, revision) {
      if (!owns()) return;
      const key = scope === LOCAL_SCOPE ? routedAnonymousKey(tel, store) : scope;
      qi.ingestUsageRows(key, rows, Date.now(), revision);
    },
  });
  tel._lazyUsage.ledger.revision = tel._nextUsageRevision ?? 0;
  attachUsageHooks(tel, store);
  return tel._lazyUsage;
}

// Anonymous collectors have no stable account identifier. Keep their state in
// memory only and rotate the symbol when the renderer or server is replaced.
export function quotaCollector(tel, entry) {
  let anonymous;
  function anonymousKey(store) {
    const owner = entry || store;
    if (store.identity || owner.quotaAccountHash) return null;
    if (anonymous?.store !== store || anonymous.epoch !== store.epoch ||
        anonymous.pid !== store.serverPid || anonymous.document !== owner.sidebarDocument) {
      anonymous = { key: Symbol('anonymous quota'), store, epoch: store.epoch,
        pid: store.serverPid, document: owner.sidebarDocument };
    }
    tel._quotaAccounts ??= new WeakMap();
    tel._quotaAccounts.set(owner, anonymous);
    return anonymous.key;
  }
  function snapshot(store, params) {
    return RPC_ROUTE_STORAGE.run({ owner: tel, preferredEntry: entry, scopeKey: 'local', anonymousKey },
      () => store.snapshot(params));
  }
  async function enrich(store, slot, base, input, now) {
    const qi = slot ? (slot.qi ??= new QuotaIntelligenceStore()) : localStore(tel);
    const owner = entry || store, renderer = entry?.quotaAccountHash;
    if (renderer && renderer !== store.identity) {
      tel._quotaAccounts?.delete(owner);
      return { connection: base.connection, serverTime: base.serverTime, stale: true, groups: [], usage: null,
        quotaContext: quotaContextKey(store.quotaScopeKey || store.client?.server?.scopeKey || 'local', renderer),
        quotaIntelligence: qi.buildSnapshot(renderer, [], now) };
    }
    const identity = store.identity, epoch = store.epoch, document = owner.sidebarDocument;
    const key = identity || anonymousKey(store);
    if (identity) {
      anonymous = null;
      tel._quotaAccounts?.delete(owner);
    }
    qi.observeQuotaGroups(key, base?.groups, now);
    let usage = null;
    if (!slot && input?.includeUsage === true && tel._lazyUsage) {
      if (input.force) void tel._lazyUsage.sync(true);
      usage = await tel._lazyUsage.snapshot({ groups: qi.groupsFor(key) }).catch(() => null);
      if (store !== tel._lazyStore || store.identity !== identity || store.epoch !== epoch ||
          owner.sidebarDocument !== document || entry?.quotaAccountHash !== renderer) throw new Error('renderer_account_changed');
    }
    return { ...base, usage, quotaIntelligence: qi.buildSnapshot(key, base?.groups, now) };
  }
  return { snapshot, enrich };
}
