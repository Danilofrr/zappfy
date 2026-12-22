// A short-lived, single-entry cache for verified navigation checks.
// Token is used only as an in-memory identity key; never persist it.
// Failed requests and checks invalidated mid-flight are never cached.
export function createNavigationCheckCache<T>(ttlMs: number, now = Date.now) {
  let generation = 0;
  let cached: { key: string; value: T; expires: number } | undefined;
  let pending: { key: string; promise: Promise<T> } | undefined;
  return {
    clear() { generation++; cached = undefined; pending = undefined; },
    async read(key: string, load: () => Promise<T>, canCache: (value: T) => boolean = () => true): Promise<T> {
      if (cached?.key === key && now() < cached.expires) return cached.value;
      if (pending?.key === key) return pending.promise;
      const current = ++generation;
      cached = undefined;
      const promise = Promise.resolve().then(load).then(value => {
        if (generation === current && canCache(value)) cached = { key, value, expires: now() + ttlMs };
        return value;
      }).finally(() => {
        if (generation === current) pending = undefined;
      });
      pending = { key, promise };
      return promise;
    },
  };
}

export function operationalScopeKey(userId: string, storeId: string, isOwner: boolean, permissions: readonly string[]) {
  return ["operational", userId, storeId, isOwner ? "owner" : "team:" + [...permissions].sort().join("|")] as const;
}
