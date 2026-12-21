import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useStore } from "@/lib/store";
import { selectAccessibleStore } from "@/lib/store-access";

export type Store = {
  id: string;
  owner_id: string;
  name: string;
  slug: string | null;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  is_owner?: boolean;
  permissions?: string[];
  member_role?: string;
};

const ACTIVE_STORE_KEY = "zappfy.active_store_id";

type Ctx = {
  stores: Store[];
  activeStoreId: string | null;
  activeStore: Store | null;
  loading: boolean;
  switchStore: (id: string) => void;
  refetch: () => Promise<unknown>;
  createStore: (name: string, slug?: string) => Promise<Store>;
  deleteStore: (id: string) => Promise<void>;
};

const ActiveStoreContext = createContext<Ctx | null>(null);

export function ActiveStoreProvider({ children }: { children: ReactNode }) {
  const { user } = useStore();
  const queryClient = useQueryClient();
  const [activeStoreId, setActiveStoreId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return localStorage.getItem(ACTIVE_STORE_KEY);
    } catch {
      return null;
    }
  });

  const q = useQuery({
    queryKey: ["my-stores", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("list_my_accessible_stores");
      if (error) throw error;
      return (data ?? []) as Store[];
    },
    staleTime: 30_000,
  });

  const stores = q.data ?? [];

  // Garante uma loja ativa válida quando a lista carrega.
  useEffect(() => {
    if (!stores.length) return;
    // A resolução principal valida o ID antes de carregar os dados.
    const remembered = typeof window !== "undefined" ? (() => { try { return localStorage.getItem(ACTIVE_STORE_KEY); } catch { return null; } })() : null;
    if (remembered && remembered !== activeStoreId && stores.some(s=>s.id===remembered)) {
      setActiveStoreId(remembered);
      return;
    }
    const valid = stores.find((s) => s.id === activeStoreId);
    if (valid) return;
    const fallback = selectAccessibleStore(stores, activeStoreId)!;
    setActiveStoreId(fallback.id);
    try {
      localStorage.setItem(ACTIVE_STORE_KEY, fallback.id);
    } catch {}
    // Avisa o StoreProvider para recarregar os dados com a loja correta —
    // sem isso, ao logar ele fica preso no fallback user.id e a dashboard
    // aparece vazia (como se fosse um usuário novo).
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("zappfy:active-store-change", { detail: { id: fallback.id } }),
      );
    }
  }, [stores, activeStoreId]);


  const switchStore = useCallback(
    (id: string) => {
      setActiveStoreId(id);
      try {
        localStorage.setItem(ACTIVE_STORE_KEY, id);
      } catch {}
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("zappfy:active-store-change", { detail: { id } }));
      }
      queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const createStore = useCallback(
    async (name: string, slug?: string) => {
      const current = stores.find((store) => store.id === activeStoreId);
      if (current && current.is_owner === false) {
        throw new Error("Funcionários não podem criar lojas.");
      }
      const { data, error } = await supabase.rpc("create_my_store", {
        _name: name,
        _slug: slug,
      });
      if (error) throw error;
      await q.refetch();
      return data as unknown as Store;
    },
    [q, stores, activeStoreId],
  );

  const deleteStore = useCallback(
    async (id: string) => {
      const { error } = await supabase.rpc("delete_my_store", { _store_id: id });
      if (error) throw error;
      if (activeStoreId === id) {
        try { localStorage.removeItem(ACTIVE_STORE_KEY); } catch {}
        setActiveStoreId(null);
      }
      await q.refetch();
      queryClient.invalidateQueries();
    },
    [q, activeStoreId, queryClient],
  );

  const activeStore = useMemo(
    () => stores.find((s) => s.id === activeStoreId) ?? null,
    [stores, activeStoreId],
  );

  const value: Ctx = {
    stores,
    activeStoreId,
    activeStore,
    loading: q.isLoading,
    switchStore,
    refetch: q.refetch,
    createStore,
    deleteStore,
  };

  return <ActiveStoreContext.Provider value={value}>{children}</ActiveStoreContext.Provider>;
}

export function useActiveStore() {
  const ctx = useContext(ActiveStoreContext);
  if (!ctx) {
    // Fora do provider (ex: páginas públicas): retorna estado neutro.
    return {
      stores: [] as Store[],
      activeStoreId: null,
      activeStore: null,
      loading: false,
      switchStore: () => {},
      refetch: async () => {},
      createStore: async () => {
        throw new Error("ActiveStoreProvider ausente");
      },
      deleteStore: async () => {
        throw new Error("ActiveStoreProvider ausente");
      },
    } satisfies Ctx;
  }
  return ctx;
}
