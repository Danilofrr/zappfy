import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore } from "@/lib/store";
import { useActiveStore } from "@/lib/active-store";
import { supabase } from "@/integrations/supabase/client";
import type { TeamPermission } from "@/lib/team-permissions";
import { operationalScopeKey } from "@/lib/navigation-check-cache";

// Private, in-memory only. Never use previous-data placeholders across stores,
// users, or permission changes. Only a verified access context enables reads.
export function useOperationalScope(permission: TeamPermission) {
  const { user, access, hasPermission } = useStore();
  const { activeStoreId } = useActiveStore();
  if (!user || !access || !activeStoreId || access.storeId !== activeStoreId || !hasPermission(permission)) return null;
  return {
    userId: user.id,
    storeId: activeStoreId,
    key: operationalScopeKey(user.id, activeStoreId, access.isOwner, access.permissions),
  };
}

type Scope = ReturnType<typeof useOperationalScope>;
type VerifiedScope = NonNullable<Scope>;

export function useOperationalQuery<T>(
  scope: Scope,
  resource: string,
  read: (scope: VerifiedScope, signal: AbortSignal) => Promise<T>,
  options: { enabled?: boolean; params?: readonly string[]; refreshOnMount?: boolean; interval?: number } = {},
) {
  const client = useQueryClient();
  const key = [...(scope?.key ?? ["operational-disabled"]), resource, ...(options.params ?? [])];
  const enabled = !!scope && options.enabled !== false;
  const query = useQuery({
    queryKey: key,
    enabled,
    queryFn: ({ signal }) => {
      if (!scope) throw new Error("Loja não autorizada");
      return read(scope, signal);
    },
    staleTime: 20_000,
    gcTime: 2 * 60_000,
    retry: 1,
    refetchOnMount: options.refreshOnMount ? "always" as const : true,
    refetchInterval: options.interval,
    refetchIntervalInBackground: false,
  });
  return {
    ...query,
    data: enabled ? query.data : undefined,
    loading: !scope || (enabled && query.data === undefined && !query.isError),
    refresh: () => enabled ? query.refetch({ cancelRefetch: false }) : Promise.resolve(),
    refreshAfterWrite: async () => {
      if (!enabled) return;
      await client.cancelQueries({ queryKey: key, exact: true });
      return query.refetch({ cancelRefetch: false });
    },
    patch: (update: (previous: T) => T) => {
      if (!enabled) return;
      // A response started before a write must not replace the new data.
      void client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData<T>(key, previous => previous === undefined ? undefined : update(previous));
      void client.invalidateQueries({ queryKey: key, exact: true });
    },
    invalidate: (...resources: string[]) => {
      if (!scope) return;
      for (const name of resources) void client.invalidateQueries({ queryKey: [...scope.key, name], refetchType: "none" });
    },
  };
}

export async function readOperationalRpc<T>(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<T> {
  const { data, error } = await (supabase as any).rpc(name, args).abortSignal(signal);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Resposta inválida ao carregar " + name);
  return data as T;
}

export function useCourierList<T>(scope: Scope, enabled = true) {
  return useOperationalQuery<T[]>(scope, "couriers", (s, signal) =>
    readOperationalRpc<T[]>("list_couriers_for_store", { _store_id: s.storeId }, signal), { enabled });
}
