import { WorkspaceHeader, ZappfyBrand } from "@/components/WorkspaceHeader";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Users,
  CreditCard,
  Package,
  Ticket,
  BarChart3,
  Settings as Cog,
  ScrollText,
  ShieldCheck,
  LogOut,
  Menu,
  ArrowLeftRight,
  X,
  MapPin,
  Bike,
  Gift,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { ThemeToggle } from "@/lib/theme";
import { FALLBACK_LOGO, usePlatformLogo } from "@/lib/usePlatformLogo";

const navGroups: { label: string; items: { to: string; label: string; icon: any; exact?: boolean }[] }[] = [
  {
    label: "Visão geral",
    items: [
      { to: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { to: "/admin/clientes", label: "Clientes", icon: Users },
      { to: "/admin/assinaturas", label: "Assinaturas", icon: ShieldCheck },
      { to: "/admin/pagamentos", label: "Pagamentos", icon: CreditCard },
      { to: "/admin/relatorios", label: "Relatórios", icon: BarChart3 },
    ],
  },
  {
    label: "Comercial",
    items: [
      { to: "/admin/planos", label: "Planos", icon: Package },
      { to: "/admin/cupons", label: "Cupons", icon: Ticket },
      { to: "/admin/trials", label: "Testes grátis", icon: Gift },
    ],
  },
  {
    label: "Gestão",
    items: [
      { to: "/admin/configuracoes", label: "Configurações", icon: Cog },
      { to: "/personalizar-rastreamento", label: "Rastreamento", icon: MapPin },
      { to: "/admin/entregas-zappfy", label: "Entregas Zappfy", icon: Bike },
      { to: "/admin/logs", label: "Logs do Sistema", icon: ScrollText },
    ],
  },
];

export function AdminShell({ children, title, subtitle, actions }: { children: ReactNode; title: string; subtitle?: string; actions?: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const { signOut, user } = useStore();
  const { sidebarLogo, brandName } = usePlatformLogo();
  const brand = sidebarLogo === FALLBACK_LOGO ? <ZappfyBrand /> : (
    <img src={sidebarLogo} alt={brandName} className="h-9 max-w-[135px] rounded-lg bg-white object-contain px-1" />
  );
  const currentPath = pathname.replace(/\/$/, "");
  const shortcuts = navGroups[0].items.slice(0, 4);

  return (
    <div className="zappfy-workspace min-h-screen bg-background text-foreground">
      <header className="lg:hidden sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <div className="flex items-center justify-between px-4 py-3">
          <Link to="/admin" className="flex items-center gap-2">
            {brand}
            <span className="rounded-md bg-primary/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-foreground">Admin</span>
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <div className="flex">
        <aside
          className={cn(
            "zappfy-sidebar fixed lg:sticky top-0 left-0 z-50 h-dvh w-[248px] shrink-0 border-r border-sidebar-border bg-sidebar transition-transform duration-300 ease-out",
            open ? "translate-x-0" : "-translate-x-full invisible lg:visible lg:translate-x-0",
          )}
        >
          <div className="flex h-full flex-col overflow-y-auto pt-[env(safe-area-inset-top)] lg:pt-0">
            <div className="shrink-0 border-b border-sidebar-border px-4 pt-5 pb-4">
              <div className="flex items-center justify-between gap-2">
                <Link to="/admin" onClick={() => setOpen(false)}>{brand}</Link>
                <button type="button" onClick={() => setOpen(false)} className="lg:hidden grid h-9 w-9 place-items-center rounded-lg border border-sidebar-border text-sidebar-foreground" aria-label="Fechar menu">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-sidebar-border bg-sidebar-accent px-3 py-2 text-xs font-semibold text-sidebar-foreground">
                <ShieldCheck className="size-4" /> Painel administrativo
              </div>
            </div>

            <nav aria-label="Administração" className="flex-1 min-h-32 overflow-y-auto overflow-x-hidden px-3 py-4 space-y-5">
              {navGroups.map((group) => (
                <div key={group.label} className="space-y-1">
                  <div className="zappfy-sidebar-group px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/45 whitespace-nowrap">
                    {group.label}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = currentPath === item.to || (!item.exact && currentPath.startsWith(item.to + "/"));
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setOpen(false)}
                        title={item.label}
                        activeOptions={{ exact: true }}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "zappfy-sidebar-link relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-[13px] font-medium transition-colors",
                          active
                            ? "zappfy-active-nav bg-primary/12 font-semibold"
                            : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground",
                        )}
                      >
                        <Icon className={cn("h-[18px] w-[18px] shrink-0", active && "text-current")} />
                        <span className="truncate whitespace-nowrap">{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </nav>

            <div className="shrink-0 border-t border-sidebar-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2">
              <div className="zappfy-sidebar-employee rounded-lg bg-card px-2.5 py-2 border border-border/70">
                <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Administrador</div>
                {user?.email && <div className="text-sm font-semibold truncate leading-tight">{user.email}</div>}
              </div>
              <Link to="/" className="zappfy-sidebar-signout flex items-center justify-center gap-2 rounded-lg border border-sidebar-border px-2 py-2 text-xs font-medium text-sidebar-foreground hover:bg-sidebar-accent">
                <ArrowLeftRight className="size-4" /> Área do cliente
              </Link>
              <button
                onClick={() => signOut()}
                className="zappfy-sidebar-signout w-full flex items-center justify-center gap-2 rounded-lg border border-sidebar-border px-2 py-2 text-xs font-medium text-sidebar-foreground hover:bg-sidebar-accent"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sair
              </button>
            </div>
          </div>
        </aside>

        {open && <div className="lg:hidden fixed inset-0 z-40 bg-black/60" onClick={() => setOpen(false)} />}

        <main className="flex-1 min-w-0">
          <WorkspaceHeader title={title} subtitle={subtitle} actions={actions} />
          <div className="mx-auto max-w-[1500px] px-4 sm:px-6 lg:px-8 py-5 lg:py-7 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-8">
            {children}
          </div>
        </main>
      </div>
      <nav aria-label="Atalhos administrativos" className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
        <div className="grid h-16 grid-cols-5">
          {shortcuts.map(({ to, icon: Icon, label }) => (
            <Link key={to} to={to} activeOptions={{ exact: true }}
              className={cn("flex flex-col items-center justify-center gap-1 text-[10px] font-medium",
                currentPath === to ? "text-primary" : "text-muted-foreground")}>
              <Icon className="size-5" />
              {to === "/admin" ? "Início" : label}
            </Link>
          ))}
          <button type="button" onClick={() => setOpen(true)} aria-expanded={open}
            className={cn("flex flex-col items-center justify-center gap-1 text-[10px] font-medium",
              open || !shortcuts.some(item => item.to === currentPath) ? "text-primary" : "text-muted-foreground")}>
            <Menu className="size-5" /> Mais
          </button>
        </div>
      </nav>
    </div>
  );
}
