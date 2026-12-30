import { BusinessSegmentSetup } from "@/components/BusinessSegmentSetup";
import { businessSegmentInfo, segmentNavLabel } from "@/lib/business-segments";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  LayoutDashboard,
  ShoppingCart,
  Boxes,
  Wallet,
  Megaphone,
  BarChart3,
  Settings as Cog,
  Menu,
  X,
  TrendingUp,
  LogOut,
  FileBarChart,
  Truck,
  RotateCcw,
  Package,
  Activity,
  Target,
  Calculator,
  Palette,
  MapPin,
  Bike,
  CreditCard,
  Plug,
  Percent,
  UsersRound,
  Loader2,
  RefreshCw,
  Building2,
  UserRound,
  Receipt,
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ListChecks,
  Repeat2,
  PiggyBank,
  Landmark,
  ChartNoAxesCombined,
  LibraryBig,
  Split,
} from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useStore } from "@/lib/store";
import { ThemeToggle } from "@/lib/theme";
import { SubscriptionStatusCard } from "@/components/SubscriptionStatusCard";
import { SupportWhatsBubble } from "@/components/SupportWhatsBubble";
import { StoreSwitcher } from "@/components/StoreSwitcher";
import { permissionForPath } from "@/lib/team-permissions";
import { personalSection, type PersonalSection } from "@/lib/personal-finance";

type NavItem = { to: string; label: string; icon: any; section?: PersonalSection };
type NavGroup = { label: string; items: NavItem[] };
const navGroups: NavGroup[] = [
  {
    label: "Operação",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard },
      { to: "/pedidos", label: "Pedidos e vendas", icon: ShoppingCart },
      { to: "/rastreamento", label: "Rastreamento", icon: MapPin },
      { to: "/produtos", label: "Estoque", icon: Boxes },
      
      { to: "/trocas", label: "Trocas e Devoluções", icon: RotateCcw },
      { to: "/motoboys", label: "Motoboys", icon: Bike },
    ],
  },
  {
    label: "Análises",
    items: [
      { to: "/por-produto", label: "Por Produto", icon: Package },
      { to: "/indicadores", label: "Indicadores", icon: Activity },
      { to: "/metas", label: "Metas", icon: Target },
      { to: "/relatorios", label: "Relatórios", icon: BarChart3 },
      { to: "/dre", label: "DRE", icon: FileBarChart },
    ],
  },
  {
    label: "Gestão",
    items: [
      { to: "/financeiro", label: "Financeiro", icon: Wallet },
      { to: "/precificacao", label: "Precificação", icon: Calculator },
      { to: "/taxas", label: "Taxas", icon: Percent },
      { to: "/ads", label: "Meta Ads", icon: Megaphone },
      { to: "/personalizar-checkout", label: "Checkout", icon: Palette },
      { to: "/integracoes", label: "Integrações", icon: Plug },
      { to: "/minha-assinatura", label: "Assinatura", icon: CreditCard },
      { to: "/equipe", label: "Equipe", icon: UsersRound },
      { to: "/configuracoes", label: "Configurações", icon: Cog },
    ],
  },

];

const personalGroups: NavGroup[] = [
  { label: "Finanças pessoais", items: [
    { to: "/pessoal", section: "visao-geral", label: "Dashboard", icon: LayoutDashboard },
    { to: "/pessoal", section: "resumo", label: "Resumo", icon: BarChart3 },
    { to: "/pessoal", section: "contas-a-pagar", label: "Contas a pagar", icon: Wallet },
    { to: "/pessoal", section: "gastos-fixos", label: "Gastos fixos", icon: Repeat2 },
    { to: "/pessoal", section: "gastos-variaveis", label: "Gastos variáveis", icon: ListChecks },
    { to: "/pessoal", section: "parcelamentos", label: "Parcelamentos", icon: CalendarClock },
    { to: "/pessoal", section: "cartoes", label: "Cartões de crédito", icon: CreditCard },
    { to: "/pessoal", section: "receitas", label: "Recebimentos", icon: ArrowDownLeft },
    { to: "/pessoal", section: "lancamentos", label: "Lançamentos", icon: Receipt },
  ] },
  { label: "Organização", items: [
    { to: "/pessoal", section: "cofrinhos", label: "Cofrinhos", icon: PiggyBank },
    { to: "/pessoal", section: "bancos", label: "Bancos", icon: Landmark },
    { to: "/pessoal", section: "baixas-parciais", label: "Baixas parciais", icon: Split },
    { to: "/pessoal", section: "extrato", label: "Extrato", icon: FileBarChart },
  ] },
  { label: "Patrimônio", items: [
    { to: "/pessoal", section: "investimentos", label: "Investimentos", icon: ChartNoAxesCombined },
    { to: "/pessoal", section: "patrimonio", label: "Patrimônio", icon: LibraryBig },
  ] },
];

function WorkspaceSwitch({ personal, onNavigate }: { personal: boolean; onNavigate?: () => void }) {
  const common = "flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-2 text-[11px] sm:text-xs font-semibold transition-colors";
  return (
    <div className="zappfy-workspace-switch flex gap-1 rounded-lg border border-sidebar-border bg-background/60 p-1" aria-label="Ambiente de trabalho">
      <Link to="/" onClick={onNavigate} aria-current={!personal ? "page" : undefined} className={cn(common, !personal ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}>
        <Building2 className="h-3.5 w-3.5 shrink-0" /> <span>Empresa</span>
      </Link>
      <Link to="/pessoal" search={{ secao: "visao-geral" }} onClick={onNavigate} aria-current={personal ? "page" : undefined} className={cn(common, personal ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-secondary hover:text-foreground")}>
        <UserRound className="h-3.5 w-3.5 shrink-0" /> <span>Pessoal</span>
      </Link>
    </div>
  );
}

function ZappfyBrand() {
  return <div className="zappfy-brand flex items-center gap-2.5" aria-label="Zappfy">
    <img src="/logo-bubble.png" alt="" className="h-9 w-9 shrink-0 object-contain" />
    <span className="text-[25px] font-extrabold tracking-[-0.06em] text-foreground">Zapp<span className="text-primary">fy</span></span>
  </div>;
}

export function AppShell({ children, title, subtitle, actions }: { children: ReactNode; title: string; subtitle?: string; actions?: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const section = useRouterState({ select: (state) => personalSection((state.location.search as { secao?: unknown }).secao) });
  const personal = pathname === "/pessoal" || pathname === "/pessoal/";

  const { state, signOut, user, access, accessStatus, retryAccess, hasPermission } = useStore();
  const segment = state.settings.businessSegment;
  const canUsePersonal = access?.isOwner === true;
  const employeeName =
    (user?.user_metadata?.full_name as string | undefined)?.trim() ||
    user?.email?.split("@")[0] ||
    "Funcionário";

  const canSeeNavItem = (to: string) => {
    if (!access) return false;
    if (access.isOwner) return true;
    const permission = permissionForPath(to);
    if (permission === "integrations" && hasPermission("me_settings")) return true;
    if (permission === "owner") return false;
    return permission === null || hasPermission(permission);
  };

  const primaryMobile: NavItem[] = personal ? (canUsePersonal ? personalGroups[0].items.filter((item) => ["visao-geral","contas-a-pagar","cartoes","receitas"].includes(item.section ?? "")).map((item) => item.section === "cartoes" ? {...item, label: "Cartões"} : item.section === "contas-a-pagar" ? {...item,label:"Contas"} : item.section === "receitas" ? {...item,label:"Receber"} : item) : []) : [
    { to: "/", label: "Dashboard", icon: LayoutDashboard },
    { to: "/pedidos", label: "Pedidos", icon: ShoppingCart },
    { to: "/produtos", label: "Estoque", icon: Boxes },
    { to: "/financeiro", label: "Financeiro", icon: Wallet },
  ].filter((item) => canSeeNavItem(item.to)).map(item=>({...item,label:segment==="delivery"&&item.to==="/produtos"?"Cardápio":item.label}));

  const advancedLabel=segment==='delivery'?'Cozinha e operação':segment==='barbershop'?'Agenda e serviços':segment==='supermarket'?'PDV e validade':segment==='clothing'?'PDV e grade':null;
  const businessGroups=advancedLabel&&access?.isOwner?navGroups.map((g,i)=>i===0?{...g,items:[g.items[0],{to:'/operacao',label:advancedLabel,icon:segment==='barbershop'?CalendarClock:segment==='delivery'?ListChecks:ShoppingCart},...g.items.slice(1)]}:g):navGroups;
  const visibleGroups = (personal ? personalGroups : businessGroups)
    .map((group) => ({ ...group, items: group.items.filter((item) => !personal ? canSeeNavItem(item.to) : canUsePersonal).map(item=>personal?item:{...item,label:segmentNavLabel(segment,item.to,item.label)}) }))
    .filter((group) => group.items.length > 0);

  const isActive = (item: NavItem) => item.section ? personal && section === item.section : item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);

  return (
    <div className={cn("zappfy-workspace min-h-screen bg-background text-foreground",personal&&"zappfy-personal")}>
      {/* Mobile top bar (logo only) */}
      <header
        className="lg:hidden sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        <div className="flex items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center min-w-0"><ZappfyBrand /></Link>
          <ThemeToggle />
        </div>
        {canUsePersonal && <div className="px-4 pb-3"><WorkspaceSwitch personal={personal} /></div>}
      </header>

      <div className="flex">
        {/* Sidebar — desktop collapses to icons; on mobile acts as drawer opened by bottom "Menu" button */}
        <aside
          className={cn(
            "zappfy-sidebar fixed lg:sticky top-0 left-0 z-50 h-dvh shrink-0 border-r border-sidebar-border bg-sidebar transition-transform duration-300 ease-out",
            "w-[248px]",
            open ? "translate-x-0" : "-translate-x-full lg:translate-x-0",
          )}
        >
          <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] lg:pt-0">
            <div className="relative shrink-0 px-4 pt-5 pb-4 border-b border-sidebar-border">
              <div className="flex items-center justify-between gap-2">
                <Link to="/" onClick={() => setOpen(false)}><ZappfyBrand /></Link>
                <button type="button" onClick={() => setOpen(false)} className="lg:hidden grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-card" aria-label="Fechar menu">
                  <X className="h-5 w-5" />
                </button>
              </div>
              {canUsePersonal && <div className="mt-5"><WorkspaceSwitch personal={personal} onNavigate={() => setOpen(false)} /></div>}
              {!personal&&segment&&segment!=="general"&&<div className="mt-3 text-xs text-sidebar-foreground/75 font-medium truncate">{businessSegmentInfo(segment).emoji} {businessSegmentInfo(segment).label}</div>}
            </div>

            <nav aria-label="Menu principal" className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-4 space-y-5">
              {accessStatus === "unavailable" && (
                <div role="status" className="rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
                  <p>{access ? "Reconectando às permissões..." : "Não foi possível carregar suas permissões."}</p>
                  <button type="button" onClick={retryAccess} className="mt-2 flex items-center gap-1.5 font-medium text-primary">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Tentar novamente
                  </button>
                </div>
              )}
              {!access && accessStatus === "loading" && (
                <div role="status" className="zappfy-sidebar-loading flex items-center gap-2 px-3 py-3 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  Carregando permissões...
                </div>
              )}
              {visibleGroups.length === 0 && (accessStatus === "denied" || accessStatus === "ready") && (
                <div role="status" className="rounded-lg border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
                  <p>Nenhum módulo liberado nesta loja.</p>
                  <button type="button" onClick={retryAccess} className="mt-2 flex items-center gap-1.5 font-medium text-primary">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Atualizar permissões
                  </button>
                </div>
              )}
              {visibleGroups.map((group) => {
                return (
                  <div key={group.label} className="space-y-1">
                    <div className="zappfy-sidebar-group px-3 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-foreground/45 whitespace-nowrap">
                      {group.label}
                    </div>

                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = isActive(item);
                      return (
                        <Link
                          key={item.section ?? item.to}
                          to={item.to}
                           preload={["/pedidos", "/trocas", "/motoboys"].includes(item.to) ? "intent" : undefined}
                          search={item.section ? { secao: item.section } : undefined}
                          aria-current={active ? "page" : undefined}
                          onClick={() => setOpen(false)}
                          title={item.label}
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
                );
              })}
            </nav>

            <div className="shrink-0 border-t border-sidebar-border p-3 space-y-2">
              {!personal && access?.isOwner === true && <div className="zappfy-sidebar-plan"><SubscriptionStatusCard variant="sidebar" /></div>}
              {!personal && <div className="zappfy-sidebar-store"><StoreSwitcher /></div>}
              {personal && <div className="zappfy-sidebar-personal-account flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground"><UserRound className="h-4 w-4 text-primary" /> Conta pessoal</div>}
              {access?.isOwner === false ? (
                <div className="zappfy-sidebar-employee rounded-xl border border-primary/20 bg-gradient-to-br from-primary/10 to-transparent p-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/25">
                      <UsersRound className="h-[18px] w-[18px]" />
                    </div>
                    <div className="min-w-0">
                      <div className="zappfy-sidebar-employee-name truncate text-xs font-bold text-sidebar-foreground">
                        {employeeName}
                      </div>
                      <div className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.1em] text-primary">
                        Funcionário
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 rounded-lg border border-primary/10 bg-background/30 px-2 py-1.5 text-[9px] leading-relaxed text-muted-foreground">
                    Acesso limitado aos módulos liberados pelo responsável.
                  </div>
                  {user?.email && (
                    <div className="mt-1.5 truncate px-0.5 text-[9px] text-muted-foreground">
                      {user.email}
                    </div>
                  )}
                </div>
              ) : (
                user?.email && (
                  <div className="zappfy-sidebar-email text-[10px] text-muted-foreground truncate px-1">
                    {user.email}
                  </div>
                )
              )}
              <button
                onClick={() => signOut()}
                title="Sair"
                className="zappfy-sidebar-signout w-full flex items-center justify-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">Sair</span>
              </button>
            </div>

          </div>
        </aside>

        {open && (
          <div
            className="lg:hidden fixed inset-0 z-40 bg-black/60"
            onClick={() => setOpen(false)}
          />
        )}

        {/* Main */}
        <main className="flex-1 min-w-0">
          <div className="border-b border-border bg-card/85">
            <div className="mx-auto max-w-[1500px] flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-5">
              <div className="min-w-0">
                <h1 className="text-2xl lg:text-[27px] font-bold tracking-tight leading-tight">{title}</h1>
                {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {actions}
                <ThemeToggle className="hidden lg:grid" />
              </div>
            </div>
          </div>
          <div className="mx-auto max-w-[1500px] px-4 sm:px-6 lg:px-8 py-5 lg:py-7 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-8">
            {!personal && pathname!=="/configuracoes" && segment===null && canUsePersonal && <BusinessSegmentSetup key={access?.storeId} onboarding />}
            {children}
          </div>
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-border bg-background/95 backdrop-blur"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <div
          className="grid h-16"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, primaryMobile.length + 1)}, minmax(0, 1fr))` }}
        >
          {primaryMobile.map((item) => {
            const Icon = item.icon;
            const active = isActive(item);
            return (
              <Link
                key={item.section ?? item.to}
                to={item.to}
                           preload={["/pedidos", "/trocas", "/motoboys"].includes(item.to) ? "intent" : undefined}
                search={item.section ? { secao: item.section } : undefined}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
                  active ? "text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className={cn("h-5 w-5", active && "text-primary")} />
                <span className="truncate max-w-full px-1">{item.label}</span>
              </Link>
            );
          })}
          <button
            onClick={() => setOpen(true)}
            className={cn(
              "flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors",
              open ? "text-primary" : "text-muted-foreground hover:text-foreground",
            )}
            aria-label="Mais opções"
          >
            <Menu className="h-5 w-5" />
            <span>Mais</span>
          </button>
        </div>
      </nav>

      <SupportWhatsBubble mode="dashboard" />
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
  neon,
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: any;
  tone?: "default" | "success" | "danger" | "warning";
  /** RGB triplet to override the default green neon, e.g. "139 92 246" */
  neon?: string;
}) {
  const style = neon ? ({ "--metric-accent": `rgb(${neon.replace(/\s+/g, ", ")})` } as CSSProperties) : undefined;
  return (
    <div data-tone={tone} className="zappfy-metric min-w-0 rounded-xl border border-border bg-card px-4 py-4 sm:p-5" style={style}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{label}</span>
        {Icon && (
          <div className="zappfy-metric-icon grid h-8 w-8 shrink-0 place-items-center rounded-lg">
            <Icon className="h-4 w-4" />
          </div>
        )}
      </div>
      <div className="zappfy-metric-value mt-2 break-words text-xl sm:text-[25px] font-bold tracking-tight tabular-nums">{value}</div>
      {hint && <div className="mt-1.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}
