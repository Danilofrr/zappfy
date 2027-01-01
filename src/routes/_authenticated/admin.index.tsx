import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { AdminShell } from "@/components/AdminShell";
import { StatCard } from "@/components/AppShell";
import { getAdminDashboard } from "@/lib/admin.functions";
import { brl } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Users,
  ShieldCheck,
  AlertTriangle,
  Ban,
  Clock,
  Wallet,
  TrendingUp,
  UserPlus,
  CalendarClock,
  RefreshCw,
  AlertCircle,
} from "lucide-react";
import type { ComponentType } from "react";

export const Route = createFileRoute("/_authenticated/admin/")({
  head: () => ({ meta: [{ title: "Admin — Zappfy" }] }),
  component: AdminDashboard,
});

const CACHE_MS = 5 * 60 * 1000;

function SkeletonStat({ label, icon: Icon }: { label: string; icon: ComponentType<{ className?: string }> }) {
  return (
    <div className="zappfy-metric min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        <Icon className="h-4 w-4 text-muted-foreground/60" />
      </div>
      <Skeleton className="mt-3 h-8 w-24 max-w-full" />
    </div>
  );
}

function AdminDashboard() {
  const fn = useServerFn(getAdminDashboard);
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["admin-dashboard"],
    queryFn: () => {
      const t0 = performance.now();
      return fn().finally(() => {
        // eslint-disable-next-line no-console
        console.log(`[admin-dashboard] carregado em ${Math.round(performance.now() - t0)}ms`);
      });
    },
    staleTime: CACHE_MS,
    gcTime: CACHE_MS,
    refetchOnWindowFocus: false,
  });

  type Metric = { label: string; icon: ComponentType<{ className?: string }>; value?: string; tone?: "success" | "warning" | "danger"; hint?: string };
  const sections: { title: string; wide?: boolean; cards: Metric[] }[] = [
    { title: "Clientes", wide: true, cards: [
      { label: "Total de clientes", icon: Users, value: data && String(data.total) },
      { label: "Clientes ativos", icon: ShieldCheck, tone: "success", value: data && String(data.ativos) },
      { label: "Em teste grátis", icon: Clock, value: data && String(data.teste) },
      { label: "Pendentes", icon: AlertTriangle, tone: "warning", value: data && String(data.pendentes) },
      { label: "Vencidos", icon: AlertTriangle, tone: "danger", value: data && String(data.vencidos) },
      { label: "Bloqueados", icon: Ban, tone: "danger", value: data && String(data.bloqueados) },
    ] },
    { title: "Movimentação", cards: [
      { label: "Novos este mês", icon: UserPlus, value: data && String(data.novosMes) },
      { label: "Vencendo em 7 dias", icon: CalendarClock, tone: "warning", value: data && String(data.proximosVencer) },
    ] },
    { title: "Receita", cards: [
      { label: "MRR", icon: Wallet, tone: "success", hint: "Receita mensal recorrente", value: data && brl(data.mrr) },
      { label: "Receita anual", icon: TrendingUp, tone: "success", value: data && brl(data.arr) },
    ] },
  ];

  return (
    <AdminShell
      title="Visão geral"
      subtitle="Acompanhe os clientes, as assinaturas e a receita da Zappfy."
      actions={
        <button type="button" disabled={isFetching} onClick={() => refetch()}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium hover:bg-secondary disabled:opacity-70">
          <RefreshCw className={isFetching ? "size-4 animate-spin" : "size-4"} />
          {isFetching ? "Atualizando…" : "Atualizar"}
        </button>
      }
    >
      {isError && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <AlertCircle className="h-5 w-5 text-destructive shrink-0" />
          <div className="flex-1">
            <div className="font-medium text-destructive">Não foi possível carregar as estatísticas</div>
            <div className="text-muted-foreground">{(error as Error)?.message ?? "Erro desconhecido"}</div>
          </div>
          <button
            onClick={() => refetch()}
            className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-secondary"
          >
            Tentar novamente
          </button>
        </div>
      )}

      {(data || isLoading) && (
        <div className="grid gap-6 xl:grid-cols-2" aria-busy={isLoading}>
          {sections.map(({ title, wide, cards }) => (
            <section key={title} className={wide ? "min-w-0 xl:col-span-2" : "min-w-0"}>
              <h2 className="mb-3 text-base font-semibold tracking-tight">{title}</h2>
              <div className={wide
                ? "grid min-[360px]:grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 min-[1550px]:grid-cols-6"
                : "grid gap-3 min-[460px]:grid-cols-2 sm:gap-4"}>
                {cards.map((card) =>
                  isLoading || card.value === undefined ? (
                    <SkeletonStat key={card.label} label={card.label} icon={card.icon} />
                  ) : (
                    <StatCard key={card.label} {...card} value={card.value} />
                  ),
                )}
              </div>
            </section>
          ))}
        </div>
      )}
    </AdminShell>
  );
}
