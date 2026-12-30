import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { getEntregasStandaloneRedirectSlug } from "@/lib/entregas-pwa";
import { ActiveStoreProvider } from "@/lib/active-store";
import { PedidosSchedulingEnhancer } from "@/components/PedidosSchedulingEnhancer";
import { PedidosMelhorEnvioEnhancer } from "@/components/PedidosMelhorEnvioEnhancer";
import { firstAllowedPath, permissionForPath } from "@/lib/team-permissions";
import { useStore } from "@/lib/store";
import { selectAccessibleStore } from "@/lib/store-access";
import { createNavigationCheckCache } from "@/lib/navigation-check-cache";
import { useEffect } from "react";

async function verifyNavigation(token: string) {
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) throw redirect({ to: "/auth" });
  const userId = data.user.id;
  const [roles, subscription, stores] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", userId),
    supabase.from("subscriptions").select("status, expires_at, trial_ends_at").eq("user_id", userId).maybeSingle(),
    (supabase as any).rpc("list_my_accessible_stores"),
  ]);
  return { user: data.user, roles: roles.data, sub: subscription.data, accessibleStores: stores.data,
    complete: !roles.error && !subscription.error && !stores.error };
}

// Only reuse a recently server-verified result for the exact current token.
// The route permissions and subscription expiry are still checked on each navigation.
const navigationChecks = createNavigationCheckCache<Awaited<ReturnType<typeof verifyNavigation>>>(10_000);

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    const entregasSlug = location.pathname === "/" ? getEntregasStandaloneRedirectSlug() : null;
    if (entregasSlug) {
      throw redirect({
        to: "/entregas-zappfy/$storeSlug/login",
        params: { storeSlug: entregasSlug },
      });
    }

    const { data: { session }, error } = await supabase.auth.getSession();
    if (error || !session) {
      navigationChecks.clear();
      throw redirect({ to: "/auth" });
    }
    const { user, roles, sub, accessibleStores } = await navigationChecks.read(
      session.access_token, () => verifyNavigation(session.access_token), result => result.complete,
    );
    const isAdmin = (roles ?? []).some((r: any) => r.role === "admin");

    // Resolve loja e permissões quando o login pertence a um funcionário.
    // O bloqueio acontece antes de renderizar a rota, não apenas escondendo o menu.
    if (!isAdmin) {
      if (Array.isArray(accessibleStores) && accessibleStores.length === 0) {
        if (location.pathname !== "/sem-acesso") throw redirect({ to: "/sem-acesso" });
      }
      if (Array.isArray(accessibleStores) && accessibleStores.length) {
        let remembered: string | null = null;
        try {
          if (typeof window !== "undefined") remembered = localStorage.getItem("zappfy.active_store_id");
        } catch {}

        const selected = selectAccessibleStore(accessibleStores as Array<{id:string;is_default?:boolean;is_owner?:boolean;permissions?:string[]}>,remembered);

        if (selected?.id) {
          try {
            if (typeof window !== "undefined") localStorage.setItem("zappfy.active_store_id", selected.id);
          } catch {}

          if (selected.is_owner === false) {
            const permissions = Array.isArray(selected.permissions) ? selected.permissions : [];
            const required = permissionForPath(location.pathname);
            const allowed =
              required === null ||
              (required === "integrations" && permissions.includes("me_settings")) ||
              (required !== "owner" && permissions.includes(required));

            if (!allowed) {
              const to = firstAllowedPath(permissions);
              if (location.pathname !== to) throw redirect({ to: to as any });
            }
          }
        }
      }
    }

    // Admin nunca acessa telas de cliente — sempre redireciona para o painel admin
    // Exceções: páginas de personalização que o admin master também precisa acessar
    const adminWhitelist = ["/personalizar-rastreamento"];
    const isWhitelisted = adminWhitelist.some((p) => location.pathname.startsWith(p));
    if (isAdmin && !location.pathname.startsWith("/admin") && !isWhitelisted) {
      throw redirect({ to: "/admin" });
    }

    // Cliente com assinatura vencida/bloqueada ou trial expirado → tela de bloqueio
    if (!isAdmin && sub) {
      const trialExpired =
        sub.status === "teste" &&
        sub.expires_at != null &&
        new Date(sub.expires_at).getTime() < Date.now();
      const blocked = sub.status === "vencido" || sub.status === "bloqueado" || trialExpired;
      const clientWhitelist = ["/assinatura-bloqueada", "/minha-assinatura", "/planos", "/configuracoes"];
      const onWhitelist = clientWhitelist.some((p) => location.pathname.startsWith(p));
      if (blocked && !onWhitelist) {
        throw redirect({ to: "/assinatura-bloqueada" });
      }
    }

    return { user, isAdmin, subscriptionStatus: sub?.status ?? null };
  },
  head: () => ({ links: [{ rel: "manifest", href: "/manifest.webmanifest" }] }),
  component: AuthenticatedContent,
});


function AuthenticatedContent() {
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" || event === "USER_UPDATED" || event === "TOKEN_REFRESHED") navigationChecks.clear();
    });
    const clear = () => navigationChecks.clear();
    window.addEventListener("zappfy:active-store-change", clear);
    window.addEventListener("storage", clear);
    return () => {
      clear();
      data.subscription.unsubscribe();
      window.removeEventListener("zappfy:active-store-change", clear);
      window.removeEventListener("storage", clear);
    };
  }, []);
  const { access, hasPermission } = useStore();
  const isOwner = access?.isOwner === true;
  const canScheduleCouriers = isOwner || (hasPermission("orders") && hasPermission("couriers"));

  return (
    <ActiveStoreProvider>
      {canScheduleCouriers && <PedidosSchedulingEnhancer />}
      {isOwner && <PedidosMelhorEnvioEnhancer />}
      <Outlet />
    </ActiveStoreProvider>
  );
}
