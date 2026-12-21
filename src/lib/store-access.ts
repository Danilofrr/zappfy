export type StoreAccess = {
  storeId: string;
  ownerId: string;
  isOwner: boolean;
  role: string;
  permissions: string[];
};

export type VerifiedStoreAccess = {
  userId: string;
  access: StoreAccess;
  verifiedAt: number;
};

export type StoreAccessResult =
  | { status: "ready"; access: StoreAccess }
  | { status: "denied" }
  | { status: "unavailable" };

type RpcResult = {
  data?: unknown;
  error?: { code?: string; message?: string } | null;
  status?: number;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function explicitDenial(result: RpcResult) {
  return result.status === 401 || result.status === 403 ||
    ["42501", "PGRST301", "PGRST302", "PGRST303"].includes(result.error?.code ?? "");
}

function normalize(value: unknown, storeId: string, source: "access" | "list"): StoreAccess | null {
  const row = record(value);
  if (!row || row[source === "access" ? "store_id" : "id"] !== storeId ||
      typeof row.owner_id !== "string" || typeof row.is_owner !== "boolean" ||
      !Array.isArray(row.permissions) || !row.permissions.every((permission) => typeof permission === "string")) {
    return null;
  }
  const role = row[source === "access" ? "role" : "member_role"];
  return {
    storeId,
    ownerId: row.owner_id,
    isOwner: row.is_owner,
    role: typeof role === "string" && role ? role : (row.is_owner ? "owner" : "employee"),
    permissions: [...row.permissions],
  };
}

async function safely(read: () => PromiseLike<RpcResult>): Promise<RpcResult> {
  try {
    return await read();
  } catch {
    return { error: { message: "Access lookup unavailable" } };
  }
}

/** Both RPCs validate membership on the server. Never infer permissions from the selected store ID. */
export async function lookupStoreAccess(
  storeId: string,
  readAccess: () => PromiseLike<RpcResult>,
  readStores: () => PromiseLike<RpcResult>,
): Promise<StoreAccessResult> {
  const primary = await safely(readAccess);
  if (explicitDenial(primary)) return { status: "denied" };
  if (!primary.error && primary.data === null) return { status: "denied" };
  if (!primary.error) {
    const access = normalize(primary.data, storeId, "access");
    if (access) return { status: "ready", access };
  }

  // A temporary failure of get_my_store_access need not remove the menu:
  // resolve permissions from a NEW authenticated list, not localStorage.
  const fallback = await safely(readStores);
  if (explicitDenial(fallback)) return { status: "denied" };
  if (!fallback.error && Array.isArray(fallback.data)) {
    const row = fallback.data.find((item) => record(item)?.id === storeId);
    if (!row) return { status: "denied" };
    const access = normalize(row, storeId, "list");
    if (access) return { status: "ready", access };
  }

  return { status: "unavailable" };
}

/** Allow a short, in-memory recovery window only for the same verified login and store. */
export function recoverVerifiedAccess(
  previous: VerifiedStoreAccess | null,
  userId: string,
  storeId: string,
  now = Date.now(),
): StoreAccess | null {
  if (!previous || previous.userId !== userId || previous.access.storeId !== storeId ||
      now - previous.verifiedAt >= 60_000) return null;
  return previous.access;
}

/** A remembered store is only a preference, never proof of access. */
export function selectAccessibleStore<T extends { id: string; is_default?: boolean; is_owner?: boolean }>(
  stores: readonly T[], preferred: string | null,
): T | undefined {
  return stores.find(s => s.id === preferred)
    ?? stores.find(s => s.is_owner === true && s.is_default)
    ?? stores.find(s => s.is_owner === true)
    ?? stores.find(s => s.is_default)
    ?? stores[0];
}
