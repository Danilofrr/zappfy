/**
 * Store permissions come only from authenticated backend responses.
 * A temporary transport failure is not a confirmed revocation.
 */
export type StoreAccess = {
  storeId: string;
  ownerId: string;
  isOwner: boolean;
  role: string;
  permissions: string[];
};
export type StoreAccessStatus = "loading" | "ready" | "retrying" | "denied";
export type ConfirmedStoreAccess = { userId: string; access: StoreAccess };
type RpcResponse = { data?: unknown; error?: unknown; status?: number };
type ReadRpc = () => PromiseLike<RpcResponse>;
export type AccessResult = { kind: "ready"; access: StoreAccess } | { kind: "denied" } | { kind: "retrying" };

export function previousAccessForScope(
  previous: ConfirmedStoreAccess | null,
  userId: string,
  storeId: string,
): StoreAccess | null {
  return previous?.userId === userId && previous.access.storeId === storeId ? previous.access : null;
}

export function hasAccessReduction(previous: StoreAccess | null, next: StoreAccess): boolean {
  if (!previous || next.isOwner) return false;
  return previous.isOwner || previous.permissions.some((permission) => !next.permissions.includes(permission));
}

export function isAccessDenied(error: unknown, status?: number): boolean {
  const value = error && typeof error === "object" ? error as { code?: string; message?: string; status?: number } : null;
  const httpStatus = status ?? value?.status;
  return httpStatus === 401 || httpStatus === 403 ||
    ["42501", "PGRST301", "PGRST302", "PGRST303", "28000"].includes(value?.code ?? "") ||
    /^(acesso negado|acesso não autorizado|permission denied|not authorized)\b/i.test(value?.message ?? "");
}

function parseAccess(value: unknown, storeId: string): StoreAccess | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.store_id !== storeId || typeof row.owner_id !== "string" || typeof row.is_owner !== "boolean" || !Array.isArray(row.permissions)) return null;
  return {
    storeId,
    ownerId: row.owner_id,
    isOwner: row.is_owner,
    role: typeof row.role === "string" ? row.role : row.is_owner ? "owner" : "employee",
    permissions: row.permissions.filter((permission): permission is string => typeof permission === "string"),
  };
}

async function safely(read: ReadRpc): Promise<RpcResponse> {
  try { return await read(); }
  catch (error) { return { error }; }
}

/** Retry with the independent authenticated store-list RPC only on a temporary/malformed response. */
export async function verifyStoreAccess(
  storeId: string,
  readAccess: ReadRpc,
  readStores: ReadRpc,
): Promise<AccessResult> {
  const primary = await safely(readAccess);
  if (primary.error && isAccessDenied(primary.error, primary.status)) return { kind: "denied" };
  if (!primary.error && primary.data === null) return { kind: "denied" };
  if (!primary.error) {
    const access = parseAccess(primary.data, storeId);
    if (access) return { kind: "ready", access };
  }

  const fallback = await safely(readStores);
  if (fallback.error) return isAccessDenied(fallback.error, fallback.status) ? { kind: "denied" } : { kind: "retrying" };
  if (!Array.isArray(fallback.data)) return { kind: "retrying" };
  const row = fallback.data.find((store) => store && typeof store === "object" && store.id === storeId);
  if (!row) return { kind: "denied" };
  const access = parseAccess({ ...row, store_id: row.id, role: row.member_role }, storeId);
  return access ? { kind: "ready", access } : { kind: "retrying" };
}
