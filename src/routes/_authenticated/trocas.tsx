import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/AppShell";
import { useStore, type Order, type OrderItem, type Product } from "@/lib/store";
import { useActiveStore } from "@/lib/active-store";
import { supabase } from "@/integrations/supabase/client";
import { brl, fmtDate } from "@/lib/format";
import { filterReturnsByDate, formatReturnDate, returnDateKey, returnDateRange, sortReturnsNewestFirst, type ReturnDatePreset } from "@/lib/returns-date-filter";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Plus, Trash2, AlertTriangle, Pencil, Search, User, Package, Loader2, Bike, MapPin, CalendarDays } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useOperationalScope, useOperationalQuery, useCourierList, readOperationalRpc } from "@/lib/operational-queries";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/trocas")({
  head: () => ({ meta: [{ title: "Trocas e Devoluções — ZappFy" }] }),
  component: TrocasPage,
});

type ReturnStatus = "parado_loja" | "com_fornecedor" | "perdido" | "resolvido" | "devolvido_estoque";

type ReturnRow = {
  id: string; type: "cliente" | "fornecedor"; party_name: string;
  customer_phone: string | null;
  product_id: string | null; product_name: string;
  new_product_id: string | null; new_product_name: string;
  quantity: number; reason: string;
  status: ReturnStatus;
  value_at_risk: number; product_price: number;
  return_date: string; order_date: string | null;
  created_at: string;
  linked_order?: { city: string | null; store_id: string | null } | null;
  order_id: string | null;
  notes: string; restocked: boolean;
  resolution_type: "return" | "exchange_same" | "exchange_other";
  replacement_stock_managed?: boolean;
  replacement_stock_product_id?: string | null;
  replacement_stock_quantity?: number;
  replacement_stock_finalized?: boolean;
  courier_status?: string | null;
  courier_completed_at?: string | null;
};

type CourierOption = {
  id: string;
  name: string;
  active: boolean;
  is_online?: boolean;
};

type ReturnDeliveryAssignment = {
  return_id: string;
  tracking_id: string;
  courier_id: string | null;
  courier_name: string | null;
  status: string;
  scheduled_for: string | null;
  operation_type: "exchange" | "return";
  completed_at: string | null;
};

const statusList = [
  { value: "parado_loja", label: "Parado na loja", color: "bg-warning/15 text-warning" },
  { value: "com_fornecedor", label: "Com fornecedor", color: "bg-blue-500/15 text-blue-400" },
  { value: "devolvido_estoque", label: "Devolvido ao estoque", color: "bg-emerald-500/15 text-emerald-400" },
  { value: "perdido", label: "Perdido", color: "bg-destructive/15 text-destructive" },
  { value: "resolvido", label: "Resolvido", color: "bg-primary/15 text-primary" },
] as const;

const resolutionMeta = {
  return: {
    label: "Devolução",
    description: "Recolher o produto do cliente, sem entregar outro.",
    className: "bg-orange-500/10 text-orange-500 border-orange-500/25",
  },
  exchange_same: {
    label: "Troca · mesmo produto",
    description: "Recolher o produto com problema e entregar outro igual.",
    className: "bg-blue-500/10 text-blue-500 border-blue-500/25",
  },
  exchange_other: {
    label: "Troca · outro produto",
    description: "Recolher o produto anterior e entregar um produto diferente.",
    className: "bg-violet-500/10 text-violet-500 border-violet-500/25",
  },
} as const;

const datePresets: { value: ReturnDatePreset; label: string }[] = [
  { value: "all", label: "Todos" },
  { value: "today", label: "Hoje" },
  { value: "yesterday", label: "Ontem" },
  { value: "last7", label: "7 dias" },
  { value: "last30", label: "30 dias" },
  { value: "month", label: "Este mês" },
  { value: "custom", label: "Personalizado" },
];

const returnSelect = "*,linked_order:orders!returns_order_id_fkey(city,store_id)";

// Keep the linked city when an update returns only the return row itself.
function mergeReturnRow(previous: ReturnRow, next: ReturnRow): ReturnRow {
  return { ...next, linked_order: next.linked_order ?? (previous.order_id === next.order_id ? previous.linked_order : null) };
}

const emptyReturns: ReturnRow[] = [];
const emptyCouriers: CourierOption[] = [];
const emptyAssignments: Record<string, ReturnDeliveryAssignment> = {};

function TrocasPage() {
  const { state, user, access, updateProduct, updateOrderStatus, retryAccess } = useStore();
  const { activeStoreId } = useActiveStore();
  const scope = useOperationalScope("returns");
  const returnsQuery = useOperationalQuery<ReturnRow[]>(scope, "returns", async (s, signal) => {
    const readReturns = (selection: string) => (supabase.from("returns" as any) as any)
      .select(selection)
      .or(`store_id.eq.${s.storeId},and(store_id.is.null,user_id.eq.${s.userId})`)
      .order("return_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .abortSignal(signal);
    let result = await readReturns(returnSelect);
    if (result.error && !signal.aborted) result = await readReturns("*");
    if (result.error) throw result.error;
    if (!Array.isArray(result.data)) throw new Error("Resposta inválida ao carregar trocas");
    return result.data as ReturnRow[];
  }, { refreshOnMount: true, interval: 30_000 });
  const couriersQuery = useCourierList<CourierOption>(scope);
  const assignmentsQuery = useOperationalQuery<Record<string, ReturnDeliveryAssignment>>(scope, "return-assignments", async (s, signal) => {
    const assignments = await readOperationalRpc<ReturnDeliveryAssignment[]>("list_return_delivery_assignments", { _store_id: s.storeId }, signal);
    const result: Record<string, ReturnDeliveryAssignment> = {};
    assignments.forEach(a => { if (a.return_id) result[a.return_id] = a; });
    return result;
  }, { refreshOnMount: true, interval: 30_000 });
  const rows = returnsQuery.data ?? emptyReturns;
  const couriers = useMemo(() => (couriersQuery.data ?? emptyCouriers).filter(x => x.active !== false), [couriersQuery.data]);
  const assignments = assignmentsQuery.data ?? emptyAssignments;
  const setRows = returnsQuery.patch;
  const setAssignments = assignmentsQuery.patch;
  const rowsReady = returnsQuery.data !== undefined;
  const rowsMessage = returnsQuery.isError ? "Não foi possível carregar as trocas. Tente novamente." : "Carregando trocas e devoluções…";
  const assignmentsReady = assignmentsQuery.data !== undefined;

  const [tab, setTab] = useState<"cliente" | "fornecedor">("cliente");
  const [datePreset, setDatePreset] = useState<ReturnDatePreset>("all");
  const [dateStart, setDateStart] = useState("");
  const [dateEnd, setDateEnd] = useState("");
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ReturnRow | null>(null);
  const [dispatching, setDispatching] = useState<ReturnRow | null>(null);
  const [dispatchCourierId, setDispatchCourierId] = useState("");
  const [dispatchDate, setDispatchDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [dispatchSaving, setDispatchSaving] = useState(false);
  async function load() {
    await Promise.all([returnsQuery.refreshAfterWrite(), assignmentsQuery.refreshAfterWrite(), couriersQuery.refresh()]);
    returnsQuery.invalidate("courier-loads", "courier-history", "order-assignments");
  }

  // Atualiza a aba de Trocas e Devoluções assim que o motoboy finalizar.
  // A gravação do status "resolvido" é feita no banco de dados, em uma
  // transação com a conclusão da entrega. O realtime só atualiza a tela.
  useEffect(() => {
    if (!scope) return;
    const storeId = scope.storeId;
    const channel = supabase
      .channel(`after-sales-completion-${storeId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "delivery_tracking", filter: `store_id=eq.${storeId}` },
        (payload) => {
          const tracking = payload.new as {
            return_id?: string | null;
            operation_type?: string | null;
            status?: string;
            completed_at?: string | null;
          };
          const returnId = tracking.return_id;
          if (!returnId || !["return", "exchange"].includes(tracking.operation_type || "")) return;

          setAssignments((current) =>
            current[returnId]
              ? {
                  ...current,
                  [returnId]: {
                    ...current[returnId],
                    status: tracking.status || current[returnId].status,
                    completed_at: tracking.completed_at ?? current[returnId].completed_at,
                  },
                }
              : current,
          );

          if (tracking.status === "entregue") {
            setRows((current) => current.map((row) =>
              row.id === returnId && row.type === "cliente"
                ? {
                    ...row,
                    status: "resolvido",
                    courier_status: "completed",
                    courier_completed_at: tracking.completed_at ?? new Date().toISOString(),
                  }
                : row,
            ));
          }
        },
      )
      .subscribe();

    // React Query cuida da atualização periódica e da volta ao app, sem consultas duplicadas.
    return () => { void supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.userId, scope?.storeId, scope?.key[3]]);

  const byStatus = useMemo(() => ({
    parado: rows.filter((r) => r.status === "parado_loja"),
    fornec: rows.filter((r) => r.status === "com_fornecedor"),
    perdido: rows.filter((r) => r.status === "perdido"),
  }), [rows]);

  const margemRisco = useMemo(
    () => rows.filter((r) => r.status !== "resolvido").reduce((s, r) => s + Number(r.value_at_risk), 0),
    [rows],
  );

  const periodRows = useMemo(() => {
    const range = returnDateRange(datePreset, { start: dateStart, end: dateEnd });
    return filterReturnsByDate(rows, range);
  }, [rows, datePreset, dateStart, dateEnd]);
  const filtered = useMemo(() => sortReturnsNewestFirst(periodRows.filter((r) => r.type === tab)), [periodRows, tab]);
  const invalidRange = datePreset === "custom" && !!dateStart && !!dateEnd && dateStart > dateEnd;
  const currentStoreId = activeStoreId ?? user?.id;
  const orderCities = useMemo(() => new Map(
    access?.storeId === currentStoreId ? state.orders.map((order) => [order.id, order.city] as const) : [],
  ), [state.orders, access?.storeId, currentStoreId]);
  function getCity(row: ReturnRow) {
    if (!row.order_id) return "";
    const linkedCity = row.linked_order?.store_id === currentStoreId ? row.linked_order?.city : null;
    return (linkedCity || orderCities.get(row.order_id) || "").trim();
  }
  const PAGE_SIZE = 30;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [tab, datePreset, dateStart, dateEnd]);
  const visibleRows = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
  const hasMoreRows = filtered.length > visibleRows.length;

  async function restockIfNeeded(row: ReturnRow) {
    if (row.status !== "devolvido_estoque") return row;
    if (row.restocked) return row;
    // New exchanges are handled transactionally by the database, including an explicit return to stock.
    if (row.replacement_stock_managed && row.type === "cliente" && row.resolution_type !== "return") return row;
    if (!row.product_id) {
      toast.warning("Não foi possível devolver ao estoque porque o produto não está vinculado a esta troca.");
      return row;
    }
    const prod = state.products.find((p) => p.id === row.product_id);
    if (prod) {
      const qty = Number(row.quantity) || 0;
      await updateProduct(prod.id, { stock: Number(prod.stock || 0) + qty });
    }
    const { data } = await (supabase.from("returns" as any) as any)
      .update({ restocked: true }).eq("id", row.id).select().single();
    toast.success("Produto devolvido ao estoque");
    return (data as ReturnRow) ?? { ...row, restocked: true };
  }

  async function cancelLinkedOrderIfNeeded(row: ReturnRow) {
    if (row.status !== "devolvido_estoque" || row.resolution_type !== "return") return;
    if (!row.order_id) return;
    const order = state.orders.find((o) => o.id === row.order_id);
    if (!order || order.status === "cancelado" || order.status === "entregue") return;
    try {
      await updateOrderStatus(row.order_id, "cancelado" as any);
      toast.success("Pedido marcado como cancelado");
    } catch (e: any) {
      toast.error(e?.message || "Não foi possível cancelar o pedido vinculado");
    }
  }

  async function updateStatus(id: string, status: ReturnRow["status"]) {
    const { data, error } = await (supabase.from("returns" as any) as any).update({ status }).eq("id", id).select().single();
    if (error) return toast.error(error.message);
    let updated = data as ReturnRow;
    updated = await restockIfNeeded(updated);
    await cancelLinkedOrderIfNeeded(updated);
    setRows((p) => p.map((x) => x.id === id ? mergeReturnRow(x, updated) : x));
    if (updated.replacement_stock_managed) retryAccess();
  }
  async function del(id: string) {
    const row = rows.find((r) => r.id === id);
    const recorded = Number(row?.replacement_stock_quantity ?? 0) > 0;
    const completed = row?.replacement_stock_finalized || row?.status === "resolvido" || row?.courier_status === "completed";
    if (!confirm(recorded ? (completed ? "Excluir o registro? O produto já entregue não será devolvido ao estoque." : "Excluir a troca? O produto reservado voltará ao estoque se a troca ainda não foi enviada.") : "Excluir este registro?")) return;
    const { error } = await (supabase.from("returns" as any) as any).delete().eq("id", id);
    if (error) return toast.error(error.message);
    setRows((p) => p.filter((x) => x.id !== id));
    if (recorded && !completed) retryAccess();
    toast.success("Registro excluído");
  }

  function openDispatch(row: ReturnRow) {
    if (!row.order_id) {
      toast.error("Esta troca/devolução precisa estar vinculada a um pedido para usar o endereço do cliente.");
      return;
    }
    if (!assignmentsReady || couriersQuery.data === undefined) return toast.info("Aguarde o carregamento dos motoboys e das atribuições.");
    const current = assignments[row.id];
    setDispatching(row);
    setDispatchCourierId(current?.courier_id || "");
    setDispatchDate(current?.scheduled_for || new Date().toISOString().slice(0, 10));
  }

  async function assignToCourier() {
    if (!dispatching || !user) return;
    if (!dispatchCourierId) return toast.error("Escolha o motoboy.");

    setDispatchSaving(true);
    try {
      const storeId = activeStoreId ?? user.id;
      const { data, error } = await (supabase as any).rpc("assign_return_to_courier", {
        _store_id: storeId,
        _return_id: dispatching.id,
        _courier_id: dispatchCourierId,
        _scheduled_for: dispatchDate,
      });
      if (error) throw error;

      toast.success(
        dispatching.resolution_type === "return"
          ? "Devolução enviada para o motoboy."
          : "Troca enviada para o motoboy.",
      );
      setDispatching(null);
      await load();
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível enviar para o motoboy.");
    } finally {
      setDispatchSaving(false);
    }
  }

  const dispatchOrder =
    dispatching?.order_id ? state.orders.find((order) => order.id === dispatching.order_id) : null;

  return (
    <AppShell
      title="Trocas e Devoluções"
      subtitle="Gestão de produtos devolvidos e trocas"
      actions={
        <Button disabled={!rowsReady} onClick={() => { setEditing(null); setOpen(true); }}><Plus className="h-4 w-4 mr-1" />Nova troca/devolução</Button>
      }
    >
      {!rowsReady && <div className="mb-4 flex items-center gap-2 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground" role="status">
        {!returnsQuery.isError && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
        {rowsMessage}
        {returnsQuery.isError && <Button size="sm" variant="outline" onClick={() => void returnsQuery.refresh()}>Tentar novamente</Button>}
      </div>}
      {rowsReady && returnsQuery.isFetching && <p role="status" className="mb-3 text-xs text-muted-foreground">Atualizando registros…</p>}
      {rowsReady && returnsQuery.isError && <p role="status" className="mb-3 text-xs text-destructive">Não foi possível atualizar. Exibindo os últimos registros carregados. <button className="underline" onClick={() => void returnsQuery.refresh()}>Tentar novamente</button></p>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <KPI label="Parado na Loja" value={!rowsReady ? "—" : brl(byStatus.parado.reduce((s, r) => s + Number(r.value_at_risk), 0))} hint={!rowsReady ? "Aguardando dados" : `${byStatus.parado.length} item(s) aguardando envio`} tone="warning" neon="251 191 36" />
        <KPI label="Com Fornecedor" value={!rowsReady ? "—" : brl(byStatus.fornec.reduce((s, r) => s + Number(r.value_at_risk), 0))} hint={!rowsReady ? "Aguardando dados" : `${byStatus.fornec.length} item(s) em trânsito/análise`} tone="info" neon="56 189 248" />
        <KPI label="Prejuízo (Perdido)" value={!rowsReady ? "—" : brl(byStatus.perdido.reduce((s, r) => s + Number(r.value_at_risk), 0))} hint={!rowsReady ? "Aguardando dados" : `${byStatus.perdido.length} produto(s) fora da prateleira`} tone="bad" neon="244 63 94" />
        <KPI
          label={<span className="flex items-center gap-1"><AlertTriangle className="h-3 w-3 text-warning" />Margem em Risco</span>}
          value={!rowsReady ? "—" : brl(margemRisco)}
          hint="Lucro que pode deixar de ser realizado"
          tone="warning"
          neon="167 139 250"
        />
      </div>

      <div className="mb-4 rounded-2xl border border-border bg-card p-3 sm:p-4">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium">
          <CalendarDays className="h-4 w-4 text-primary" /> Período da troca/devolução
        </div>
        <div className="flex flex-wrap gap-2">
          {datePresets.map((preset) => (
            <Button key={preset.value} type="button" size="sm"
              variant={datePreset === preset.value ? "default" : "outline"}
              aria-pressed={datePreset === preset.value}
              onClick={() => setDatePreset(preset.value)}>
              {preset.label}
            </Button>
          ))}
        </div>
        {datePreset === "custom" && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 sm:flex-none">
              <Label htmlFor="return-date-start" className="mb-1 block text-xs text-muted-foreground">Data inicial</Label>
              <Input id="return-date-start" type="date" value={dateStart} max={dateEnd || undefined} onChange={(event) => setDateStart(event.target.value)} />
            </div>
            <div className="min-w-0 flex-1 sm:flex-none">
              <Label htmlFor="return-date-end" className="mb-1 block text-xs text-muted-foreground">Data final</Label>
              <Input id="return-date-end" type="date" value={dateEnd} min={dateStart || undefined} onChange={(event) => setDateEnd(event.target.value)} />
            </div>
            <Button size="sm" type="button" variant="ghost" onClick={() => { setDateStart(""); setDateEnd(""); setDatePreset("all"); }}>Limpar filtro</Button>
            {invalidRange && <p className="w-full text-xs text-destructive" role="alert">A data inicial não pode ser posterior à data final.</p>}
          </div>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant={tab === "cliente" ? "default" : "outline"} size="sm" onClick={() => setTab("cliente")}>
          Trocas de Clientes ({rowsReady ? periodRows.filter((r) => r.type === "cliente").length : "—"})
        </Button>
        <Button variant={tab === "fornecedor" ? "default" : "outline"} size="sm" onClick={() => setTab("fornecedor")}>
          Devoluções ao Fornecedor ({rowsReady ? periodRows.filter((r) => r.type === "fornecedor").length : "—"})
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">Mais recentes primeiro</span>
      </div>

      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-elegant">
        {/* Reserve a fixed action column and use cards when the desktop table is too narrow. */}
        <div className="hidden overflow-x-auto 2xl:block">
          <table className="w-full min-w-[1040px] table-fixed text-sm">
            <colgroup>
              {tab === "cliente" ? (
                <>
                  <col className="w-[15%]" />
                  <col className="w-[19%]" />
                  <col className="w-[14%]" />
                  <col className="w-[11%]" />
                  <col className="w-[14%]" />
                  <col />
                  <col className="w-[156px]" />
                </>
              ) : (
                <>
                  <col className="w-[20%]" />
                  <col className="w-[28%]" />
                  <col className="w-[24%]" />
                  <col />
                  <col className="w-[116px]" />
                </>
              )}
            </colgroup>
            <thead className="bg-secondary/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-4 py-3 text-left">{tab === "cliente" ? "Cliente" : "Fornecedor"}</th>
                <th className="px-4 py-3 text-left">Produto</th>
                {tab === "cliente" && <th className="px-3 py-3 text-left">Atendimento</th>}
                {tab === "cliente" && <th className="px-3 py-3 text-left">Motoboy</th>}
                <th className="px-3 py-3 text-left">Motivo</th>
                <th className="px-3 py-3 text-left">Status</th>
                <th className="px-4 py-3 text-center">Ações</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={tab === "cliente" ? 7 : 5} className="px-4 py-10 text-center text-muted-foreground">
                    {!rowsReady ? rowsMessage : datePreset === "all" ? "Nenhum registro ainda." : "Nenhum registro encontrado neste período."}
                  </td>
                </tr>
              )}

              {visibleRows.map((r) => {
                const st = statusList.find((s) => s.value === r.status)!;
                const resolution = resolutionMeta[r.resolution_type || "return"];
                const assignment = assignments[r.id];
                const city = getCity(r);

                return (
                  <tr key={r.id} className="border-t border-border align-middle transition hover:bg-secondary/30">
                    <td className="px-4 py-3">
                      <div className="font-semibold leading-5 break-words">{r.party_name || "—"}</div>
                      {tab === "cliente" && (
                        <div className="mt-1 flex items-start gap-1 text-xs leading-4 text-muted-foreground">
                          <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                          <span className="break-words min-w-0">{city || "Cidade não informada"}</span>
                        </div>
                      )}
                      <div className="mt-1 text-[11px] text-muted-foreground">{formatReturnDate(r.return_date)}</div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-medium leading-5">
                        {r.quantity}x {r.product_name}
                      </div>
                      {tab === "cliente" && r.resolution_type !== "return" && (
                        <div className="mt-1 text-[11px] leading-4 text-muted-foreground">
                          <span className="font-medium text-foreground/70">Novo:</span>{" "}
                          {r.new_product_name || r.product_name}
                          <ReplacementStockBadge row={r} />
                        </div>
                      )}
                      <div className="mt-1 text-xs font-bold text-foreground">
                        {brl(Number(r.value_at_risk))}
                      </div>
                    </td>

                    {tab === "cliente" && (
                      <td className="px-3 py-3">
                        <span className={`inline-flex max-w-full rounded-full border px-2 py-1 text-[10px] font-bold leading-4 ${resolution.className}`}>
                          {resolution.label}
                        </span>
                      </td>
                    )}

                    {tab === "cliente" && (
                      <td className="px-3 py-3">
                        {assignment ? (
                          <div>
                            <div className="truncate text-xs font-semibold" title={assignment.courier_name || ""}>
                              {assignment.courier_name || "Sem motoboy"}
                            </div>
                            <div className="mt-0.5 text-[10px] capitalize text-muted-foreground">
                              {assignment.status === "entregue"
                                ? "Concluído"
                                : assignment.status === "saiu_para_entrega" || assignment.status === "chegando"
                                  ? "Em rota"
                                  : assignment.status === "aguardando_motoboy"
                                    ? "Aguardando"
                                    : assignment.status.replaceAll("_", " ")}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">{assignmentsReady ? "Não enviado" : assignmentsQuery.isError ? "Indisponível" : "Carregando…"}</span>
                        )}
                      </td>
                    )}

                    <td className="px-3 py-3">
                      <div className="line-clamp-2 break-words text-sm leading-5" title={r.reason || ""}>
                        {r.reason || "—"}
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <Select value={r.status} onValueChange={(v) => updateStatus(r.id, v as any)}>
                        <SelectTrigger className={`h-9 w-full min-w-0 border-0 px-3 text-xs ${st.color}`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {statusList.map((s) => (
                            <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>

                    <td className="px-4 py-3">
                      <div className="flex items-center justify-center gap-2">
                        {tab === "cliente" && (
                          <button
                            onClick={() => openDispatch(r)}
                            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-primary/20 bg-primary/5 text-primary transition hover:border-primary/50 hover:bg-primary/10"
                            title={assignments[r.id] ? "Alterar motoboy/data" : "Enviar para motoboy"}
                            aria-label={assignments[r.id] ? "Alterar motoboy e data" : "Enviar para motoboy"}
                          >
                            <Bike className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          onClick={() => { setEditing(r); setOpen(true); }}
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-border bg-secondary/30 text-muted-foreground transition hover:border-primary/40 hover:text-primary"
                          title="Editar"
                          aria-label="Editar"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => del(r.id)}
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-border bg-secondary/30 text-muted-foreground transition hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                          title="Excluir"
                          aria-label="Excluir"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Tablet/mobile: cards para nunca exigir barra horizontal */}
        <div className="divide-y divide-border 2xl:hidden">
          {filtered.length === 0 && (
            <div className="px-4 py-10 text-center text-sm text-muted-foreground">
              {!rowsReady ? rowsMessage : datePreset === "all" ? "Nenhum registro ainda." : "Nenhum registro encontrado neste período."}
            </div>
          )}

          {visibleRows.map((r) => {
            const st = statusList.find((s) => s.value === r.status)!;
            const resolution = resolutionMeta[r.resolution_type || "return"];
            const assignment = assignments[r.id];
            const city = getCity(r);

            return (
              <div key={r.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-bold leading-5">{r.party_name || "—"}</div>
                    {tab === "cliente" && (
                      <div className="mt-1 flex items-start gap-1 text-xs leading-4 text-muted-foreground">
                        <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                        <span className="break-words min-w-0">{city || "Cidade não informada"}</span>
                      </div>
                    )}
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{formatReturnDate(r.return_date)}</div>
                  </div>
                  <div className="shrink-0 text-sm font-black">{brl(Number(r.value_at_risk))}</div>
                </div>

                <div className="mt-3 rounded-xl border border-border bg-secondary/20 p-3">
                  <div className="text-sm font-semibold">{r.quantity}x {r.product_name}</div>
                  {tab === "cliente" && r.resolution_type !== "return" && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      <b className="text-foreground/70">Novo:</b> {r.new_product_name || r.product_name}
                      <ReplacementStockBadge row={r} />
                    </div>
                  )}
                </div>

                {tab === "cliente" && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className={`inline-flex rounded-full border px-2 py-1 text-[10px] font-bold ${resolution.className}`}>
                      {resolution.label}
                    </span>
                    <span className="rounded-full border border-border bg-secondary/30 px-2 py-1 text-[10px] text-muted-foreground">
                      Motoboy: {assignment?.courier_name || (assignmentsReady ? "Não enviado" : assignmentsQuery.isError ? "Indisponível" : "Carregando…")}
                    </span>
                  </div>
                )}

                <div className="mt-3 text-xs leading-5 text-muted-foreground">
                  <span className="font-semibold text-foreground">Motivo:</span> {r.reason || "—"}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <Select value={r.status} onValueChange={(v) => updateStatus(r.id, v as any)}>
                    <SelectTrigger className={`h-9 min-w-[130px] flex-1 border-0 px-3 text-xs ${st.color}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {statusList.map((s) => (
                        <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <div className="ml-auto flex shrink-0 items-center gap-2">
                    {tab === "cliente" && (
                    <button
                      onClick={() => openDispatch(r)}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-primary/30 bg-primary/10 text-primary"
                      title={assignments[r.id] ? "Alterar motoboy/data" : "Enviar para motoboy"}
                      aria-label={assignments[r.id] ? "Alterar motoboy e data" : "Enviar para motoboy"}
                    >
                      <Bike className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    onClick={() => { setEditing(r); setOpen(true); }}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-secondary/40 text-muted-foreground"
                    title="Editar"
                    aria-label="Editar"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => del(r.id)}
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-secondary/40 text-muted-foreground hover:text-destructive"
                    title="Excluir"
                    aria-label="Excluir"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {hasMoreRows && (
          <div className="border-t border-border p-3 text-center">
            <button
              type="button"
              onClick={() => setVisibleCount((v) => v + PAGE_SIZE)}
              className="rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium hover:bg-secondary"
            >
              Carregar mais ({filtered.length - visibleRows.length} restantes)
            </button>
          </div>
        )}
      </div>

      <Dialog open={Boolean(dispatching)} onOpenChange={(value) => { if (!value) setDispatching(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Enviar pós-venda para o motoboy</DialogTitle>
            <DialogDescription>
              O endereço e os dados do cliente serão puxados automaticamente do pedido original.
            </DialogDescription>
          </DialogHeader>

          {dispatching && (
            <div className="grid gap-4">
              <div className="rounded-xl border border-border bg-secondary/25 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold">{dispatching.party_name}</div>
                    <div className="text-xs text-muted-foreground">{dispatching.customer_phone || "Sem telefone"}</div>
                  </div>
                  <span className={`rounded-full border px-2 py-1 text-[10px] font-bold ${resolutionMeta[dispatching.resolution_type || "return"].className}`}>
                    {resolutionMeta[dispatching.resolution_type || "return"].label}
                  </span>
                </div>
                <div className="mt-3 text-xs">
                  <div><b>Recolher:</b> {dispatching.quantity}x {dispatching.product_name}</div>
                  {dispatching.resolution_type !== "return" && (
                    <div className="mt-1"><b>Entregar:</b> {dispatching.quantity}x {dispatching.new_product_name || dispatching.product_name}</div>
                  )}
                  {dispatchOrder && (
                    <div className="mt-3 rounded-lg border border-border bg-background/50 p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                        Endereço puxado do pedido
                      </div>
                      <div className="mt-1 font-semibold">
                        {[dispatchOrder.address, dispatchOrder.district, dispatchOrder.city]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        Pedido #{dispatchOrder.id.slice(0, 8)}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <Field label="Motoboy">
                <Select value={dispatchCourierId} onValueChange={setDispatchCourierId}>
                  <SelectTrigger><SelectValue placeholder="Selecione o motoboy" /></SelectTrigger>
                  <SelectContent>
                    {couriers.map((courier) => (
                      <SelectItem key={courier.id} value={courier.id}>
                        {courier.name}{courier.is_online ? " · online" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>

              <Field label="Data">
                <Input type="date" value={dispatchDate} onChange={(event) => setDispatchDate(event.target.value)} />
              </Field>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDispatching(null)} disabled={dispatchSaving}>Cancelar</Button>
            <Button onClick={() => void assignToCourier()} disabled={dispatchSaving}>
              {dispatchSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Bike className="mr-2 h-4 w-4" />}
              Enviar para motoboy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ReturnDialog
        open={open}
        setOpen={(v) => { setOpen(v); if (!v) setEditing(null); }}
        products={state.products}
        orders={state.orders}
        editing={editing}
        onSaved={async (r, mode) => {
          const updated = await restockIfNeeded(r);
          await cancelLinkedOrderIfNeeded(updated);
          if (mode === "edit") setRows((p) => p.map((x) => x.id === updated.id ? mergeReturnRow(x, updated) : x));
          else setRows((p) => [updated, ...p]);
          if (updated.replacement_stock_managed) retryAccess();
        }}
        initialType={tab}
      />
    </AppShell>
  );
}

function ReplacementStockBadge({ row }: { row: ReturnRow }) {
  const qty = Number(row.replacement_stock_quantity ?? 0);
  return qty > 0 ? <span className="mt-1 flex items-center gap-1 text-xs font-medium text-primary"><Package className="h-3 w-3" /> {qty} un. baixada{qty === 1 ? "" : "s"} do estoque</span> : !row.replacement_stock_managed ? <span className="mt-1 block text-xs text-muted-foreground">Troca antiga · sem baixa automática</span> : null;
}

function KPI({ label, value, hint, tone, neon }: { label: React.ReactNode; value: string; hint?: string; tone?: "warning" | "info" | "bad"; neon?: string }) {
  const fallback = tone === "warning" ? "text-warning" : tone === "info" ? "text-blue-400" : tone === "bad" ? "text-destructive" : "";
  const style = neon ? ({ ["--neon-rgb" as any]: neon.replace(/\s+/g, ", ") } as React.CSSProperties) : undefined;
  const valueStyle = neon
    ? { color: `rgb(${neon.replace(/\s+/g, ", ")})`, textShadow: `0 0 12px rgba(${neon.replace(/\s+/g, ", ")}, 0.6)` }
    : undefined;
  return (
    <div className="rounded-2xl border border-border bg-card p-4 card-neon card-neon-hover" style={style}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-bold mt-1 ${neon ? "" : fallback}`} style={valueStyle}>{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground mt-1">{hint}</div>}
    </div>
  );
}

type FormState = {
  type: "cliente" | "fornecedor";
  party_name: string;
  customer_phone: string;
  product_id: string;
  product_name: string;
  new_product_id: string;
  new_product_name: string;
  resolution_type: "return" | "exchange_same" | "exchange_other";
  quantity: number;
  reason: string;
  status: ReturnStatus;
  value_at_risk: number;
  product_price: number;
  order_id: string | null;
  order_date: string | null;
  return_date: string;
  notes: string;
};

const toDateInput = (iso?: string | null) => returnDateKey(iso || new Date().toISOString()) || returnDateKey(new Date().toISOString());

const emptyForm = (type: "cliente" | "fornecedor"): FormState => ({
  type, party_name: "", customer_phone: "", product_id: "", product_name: "",
  new_product_id: "", new_product_name: "", resolution_type: "return",
  quantity: 1, reason: "", status: "parado_loja", value_at_risk: 0, product_price: 0,
  order_id: null, order_date: null, return_date: toDateInput(), notes: "",
});

function ReturnDialog({
  open, setOpen, products, orders, onSaved, initialType, editing,
}: {
  open: boolean; setOpen: (v: boolean) => void;
  products: Product[]; orders: Order[];
  onSaved: (r: ReturnRow, mode: "create" | "edit") => void | Promise<void>;
  initialType: "cliente" | "fornecedor";
  editing: ReturnRow | null;
}) {
  const { user } = useStore();
  const { activeStoreId } = useActiveStore();
  const [mode, setMode] = useState<"search" | "manual">("manual");
  const [form, setForm] = useState<FormState>(emptyForm(initialType));
  const [saving, setSaving] = useState(false);
  const [enableLegacyStock, setEnableLegacyStock] = useState(false);
  const managed = !editing || editing.replacement_stock_managed === true || enableLegacyStock;
  const exchange = form.type === "cliente" && form.resolution_type !== "return";
  const legacyPending = !!editing && !editing.replacement_stock_managed && editing.status !== "resolvido" && editing.courier_status !== "completed";
  const replacementId = form.resolution_type === "exchange_same" ? form.product_id : form.new_product_id;
  const replacement = products.find(p => p.id === replacementId);

  useEffect(() => {
    if (!open) return;
    setEnableLegacyStock(false);
    if (editing) {
      setMode(editing.order_id ? "search" : "manual");
      setForm({
        type: editing.type,
        party_name: editing.party_name ?? "",
        customer_phone: editing.customer_phone ?? "",
        product_id: editing.product_id ?? "",
        product_name: editing.product_name ?? "",
        new_product_id: editing.resolution_type === "exchange_other" && !editing.replacement_stock_managed && editing.new_product_id === editing.product_id ? "" : editing.new_product_id ?? "",
        new_product_name: editing.new_product_name ?? "",
        resolution_type: editing.resolution_type ?? (editing.new_product_name ? "exchange_other" : "return"),
        quantity: Number(editing.quantity) || 1,
        reason: editing.reason ?? "",
        status: editing.status,
        value_at_risk: Number(editing.value_at_risk) || 0,
        product_price: Number(editing.product_price) || 0,
        order_id: editing.order_id ?? null,
        order_date: editing.order_date ?? null,
        return_date: toDateInput(editing.return_date),
        notes: editing.notes ?? "",
      });
    } else {
      setMode(initialType === "cliente" ? "search" : "manual");
      setForm(emptyForm(initialType));
    }
  }, [editing, initialType, open]);

  async function save() {
    if (!user) return;
    if (form.type === "cliente" && mode === "search" && !form.order_id) {
      return toast.error("Selecione um pedido antes de salvar a troca/devolução.");
    }
    if (!form.party_name.trim()) return toast.error("Informe o cliente/fornecedor");
    if (!form.product_name.trim()) return toast.error("Informe o produto devolvido");
    if (form.type === "cliente" && form.resolution_type === "exchange_other" && !form.new_product_name.trim()) {
      return toast.error("Escolha qual produto será entregue na troca.");
    }
    if (!Number.isInteger(form.quantity) || form.quantity < 1) return toast.error("Informe uma quantidade inteira maior que zero.");
    if (exchange && managed && !replacementId) return toast.error("Selecione o produto que será entregue no cadastro de estoque.");
    if (exchange && managed && form.resolution_type === "exchange_other" && replacementId === form.product_id) return toast.error("Selecione outro produto ou escolha a troca pelo mesmo produto.");
    if (!form.reason.trim()) return toast.error("Informe o motivo");
    if (!form.status) return toast.error("Selecione o status");

    setSaving(true);
    try {
      const payload: any = {
        type: form.type,
        party_name: form.party_name.trim(),
        customer_phone: form.customer_phone.trim() || null,
        product_id: form.product_id || null,
        product_name: form.product_name.trim(),
        new_product_id: !exchange ? null : (replacementId || null),
        new_product_name:
          !exchange
            ? null
            : form.resolution_type === "exchange_same"
              ? form.product_name.trim()
              : (form.new_product_name.trim() || null),
        resolution_type: form.type === "cliente" ? form.resolution_type : "return",
        replacement_stock_managed: managed,
        quantity: form.quantity,
        reason: form.reason.trim(),
        status: form.status,
        value_at_risk: form.value_at_risk,
        product_price: form.product_price,
        order_id: form.order_id,
        order_date: form.order_date,
        return_date: form.return_date ? new Date(`${form.return_date}T12:00:00`).toISOString() : new Date().toISOString(),
        notes: form.notes.trim() || null,
        store_id: activeStoreId ?? user.id,
      };
      if (editing) {
        const { data, error } = await (supabase.from("returns" as any) as any).update(payload).eq("id", editing.id).select().single();
        if (error) throw error;
        await onSaved(data as ReturnRow, "edit");
        toast.success("Registro atualizado");
      } else {
        const { data, error } = await (supabase.from("returns" as any) as any)
          .insert({ ...payload, user_id: user.id }).select().single();
        if (error) throw error;
        await onSaved(data as ReturnRow, "create");
        toast.success(Number(data.replacement_stock_quantity) > 0 ? "Troca registrada e produto descontado do estoque" : "Registro salvo");
      }
      setOpen(false);
    } catch (e: any) {
      toast.error(e?.message || "Erro ao salvar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "Editar troca/devolução" : "Nova troca/devolução"}</DialogTitle>
          <DialogDescription>Registre um produto devolvido pelo cliente ou ao fornecedor.</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 mb-1">
          <Field label="Tipo">
            <Select value={form.type} onValueChange={(v: any) => setForm({ ...form, type: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cliente">Cliente devolveu</SelectItem>
                <SelectItem value="fornecedor">Devolução ao fornecedor</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {form.type === "cliente" && (
            <Field label="Método">
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-secondary/30 p-1">
                <button type="button" onClick={() => setMode("search")}
                  className={`text-xs py-1.5 rounded-md transition ${mode === "search" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"}`}>
                  <Search className="h-3 w-3 inline mr-1" />Buscar Pedido
                </button>
                <button type="button" onClick={() => setMode("manual")}
                  className={`text-xs py-1.5 rounded-md transition ${mode === "manual" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"}`}>
                  <User className="h-3 w-3 inline mr-1" />Manual
                </button>
              </div>
            </Field>
          )}
        </div>

        {form.type === "cliente" && (
          <div className="mb-3 rounded-xl border border-border bg-secondary/20 p-3">
            <Field label="O que será feito com o cliente?">
              <Select
                value={form.resolution_type}
                onValueChange={(value: "return" | "exchange_same" | "exchange_other") => {
                  if (value === "return") {
                    setForm({ ...form, resolution_type: value, new_product_id: "", new_product_name: "" });
                    return;
                  }
                  if (value === "exchange_same") {
                    setForm({
                      ...form,
                      resolution_type: value,
                      new_product_id: form.product_id,
                      new_product_name: form.product_name,
                    });
                    return;
                  }
                  setForm({ ...form, resolution_type: value, new_product_id: "", new_product_name: "" });
                }}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="exchange_same">Troca pelo mesmo produto</SelectItem>
                  <SelectItem value="exchange_other">Troca por outro produto</SelectItem>
                  <SelectItem value="return">Somente devolução</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <div className="mt-2 text-[11px] text-muted-foreground">
              {resolutionMeta[form.resolution_type].description}
            </div>
          </div>
        )}

        {form.type === "cliente" && mode === "search" ? (
          <OrderSearchSection
            orders={orders}
            products={products}
            form={form}
            setForm={setForm}
          />
        ) : (
          <ManualSection form={form} setForm={setForm} products={products} />
        )}

        {exchange && <div className="grid gap-2 mt-3 rounded-xl border border-primary/25 bg-primary/5 p-3">
          {form.resolution_type === "exchange_other" && <Field label="Produto que será entregue ao cliente">
            <Select value={form.new_product_id || "__none__"} onValueChange={(id) => {
              const p=products.find(x=>x.id===id);
              setForm({...form,new_product_id:p?.id ?? "",new_product_name:p?.name ?? ""});
            }}>
              <SelectTrigger><SelectValue placeholder="Selecionar no estoque" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">Selecione o produto</SelectItem>
                {products.map(p=><SelectItem key={p.id} value={p.id}>{p.name} · {p.stock} em estoque</SelectItem>)}
              </SelectContent>
            </Select>
            {!form.new_product_id && form.new_product_name && <span className="text-xs text-muted-foreground">Produto anteriormente informado: {form.new_product_name}</span>}
          </Field>}
          {replacement && <p className="text-xs text-muted-foreground">Disponível no estoque: <b>{replacement.stock} un.</b></p>}
          {legacyPending && <label className="flex items-start gap-2 text-xs text-foreground"><input type="checkbox" className="mt-0.5 accent-primary" checked={enableLegacyStock} onChange={e=>setEnableLegacyStock(e.target.checked)} /> <span>Descontar esta troca antiga do estoque (marque somente se ainda não fez a baixa manualmente).</span></label>}
          {managed ? <p className="flex items-start gap-2 text-xs text-primary"><Package className="h-4 w-4 shrink-0" /><span>{Number(editing?.replacement_stock_quantity ?? 0) > 0 ? "O produto já possui baixa de estoque. Alterações permitidas ajustam somente a diferença." : `${form.quantity} unidade(s) do produto substituto serão descontadas ao salvar.`} O produto devolvido não volta ao estoque automaticamente.</span></p> : <p className="text-xs text-muted-foreground">Esta troca é anterior à baixa automática; o estoque será preservado.</p>}
        </div>}
        <div className="grid gap-3 pt-2 border-t border-border mt-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Data da troca">
              <Input
                type="date"
                value={form.return_date}
                onChange={(e) => setForm({ ...form, return_date: e.target.value })}
              />
            </Field>
            <Field label="Status">
              <Select value={form.status} onValueChange={(v: any) => setForm({ ...form, status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{statusList.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
          </div>
          <Field label="Motivo">
            <Textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Ex: defeito, arrependimento, tamanho errado..." />
          </Field>
          <Field label="Observações (opcional)">
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />
          </Field>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
            {editing ? "Salvar alterações" : "Salvar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OrderSearchSection({
  orders, products, form, setForm,
}: {
  orders: Order[]; products: Product[];
  form: FormState; setForm: (f: FormState) => void;
}) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!query) return;
    setLoading(true);
    const t = setTimeout(() => setLoading(false), 200);
    return () => clearTimeout(t);
  }, [query]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [] as Order[];
    return orders.filter((o) => {
      if (o.customer?.toLowerCase().includes(q)) return true;
      if (o.phone?.toLowerCase().includes(q)) return true;
      if (o.id.toLowerCase().includes(q)) return true;
      if ((o.items || []).some((it) => it.name?.toLowerCase().includes(q))) return true;
      return false;
    }).slice(0, 8);
  }, [query, orders]);

  const selectedOrder = form.order_id ? orders.find((o) => o.id === form.order_id) : null;
  const purchasedQuantity = (selectedOrder?.items ?? []).filter(item => form.product_id ? item.productId === form.product_id : item.name === form.product_name).reduce((sum,item)=>sum+Number(item.qty || 0),0) || form.quantity;
  const [expandedId, setExpandedId] = useState<string | null>(null);

  function pickOrder(o: Order, item: OrderItem) {
    const prod = products.find((p) => p.id === item.productId);
    setForm({
      ...form,
      order_id: o.id,
      order_date: o.date,
      party_name: o.customer,
      customer_phone: o.phone,
      product_id: item.productId || "",
      product_name: item.name || prod?.name || "",
      quantity: item.qty,
      product_price: item.price,
      value_at_risk: item.price * item.qty,
      new_product_id: form.resolution_type === "exchange_same" ? (item.productId || "") : form.new_product_id,
      new_product_name: form.resolution_type === "exchange_same" ? (item.name || prod?.name || "") : form.new_product_name,
      notes: form.notes || (o.address ? `Endereço: ${o.address}${o.district ? `, ${o.district}` : ""}${o.city ? ` - ${o.city}` : ""}\nPagamento: ${o.payment}` : ""),
    });
  }

  function handleCardClick(o: Order) {
    const items = o.items || [];
    if (items.length === 1) {
      pickOrder(o, items[0]);
    } else {
      setExpandedId((cur) => (cur === o.id ? null : o.id));
    }
  }

  function clearOrder() {
    setForm({
      ...form,
      order_id: null,
      order_date: null,
      product_id: "",
      product_name: "",
      product_price: 0,
      value_at_risk: 0,
    });
    setExpandedId(null);
  }

  return (
    <div className="grid gap-3">
      {!selectedOrder && (
        <>
          <Field label="Buscar pedido">
            <div className="relative">
              <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Nome, telefone, ID do pedido ou produto..."
              />
              {loading && <Loader2 className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-muted-foreground" />}
            </div>
          </Field>

          {query && results.length === 0 && !loading && (
            <div className="text-center py-6 text-sm text-muted-foreground rounded-lg border border-dashed border-border">
              Nenhum pedido encontrado para esse cliente ou produto.
            </div>
          )}

          {results.length > 0 && (
            <div className="max-h-64 overflow-y-auto rounded-lg border border-border divide-y divide-border">
              {results.map((o) => {
                const items = o.items || [];
                const isExpanded = expandedId === o.id;
                return (
                  <div
                    key={o.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleCardClick(o)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handleCardClick(o); } }}
                    className="p-3 cursor-pointer hover:bg-secondary/40 transition"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-medium text-sm">{o.customer}</div>
                        <div className="text-xs text-muted-foreground">{o.phone} · {fmtDate(o.date)} · {brl(o.total)}</div>
                      </div>
                      <div className="text-[10px] uppercase text-muted-foreground">#{o.id.slice(0, 6)}</div>
                    </div>
                    {items.length > 1 && !isExpanded && (
                      <div className="mt-1 text-[11px] text-muted-foreground">{items.length} itens · clique para escolher</div>
                    )}
                    {(items.length === 1 || isExpanded) && (
                      <div className="mt-2 grid gap-1" onClick={(e) => e.stopPropagation()}>
                        {items.map((it, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => pickOrder(o, it)}
                            className="text-left text-xs bg-secondary/50 hover:bg-primary/20 rounded-md px-2 py-1.5 flex items-center justify-between"
                          >
                            <span className="flex items-center gap-1.5"><Package className="h-3 w-3 text-primary" /> {it.qty}x {it.name}</span>
                            <span className="text-muted-foreground">{brl(it.price)}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {selectedOrder && (
        <div className="rounded-lg border-2 border-emerald-500/60 bg-emerald-500/10 p-3">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-[10px] uppercase text-emerald-400 font-semibold">Pedido selecionado</div>
              <div className="font-semibold text-sm mt-0.5">{selectedOrder.customer}</div>
              <div className="text-xs text-muted-foreground">{selectedOrder.phone} · {fmtDate(selectedOrder.date)} · {brl(selectedOrder.total)}</div>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={clearOrder}>Trocar</Button>
          </div>
          <div className="mt-2 text-xs bg-background/60 rounded px-2 py-1.5 flex items-center justify-between">
            <span className="flex items-center gap-1.5"><Package className="h-3 w-3 text-emerald-400" /> {form.quantity}x {form.product_name}</span>
            <span className="font-medium">{brl(form.product_price)}</span>
          </div>
          <div className="mt-3">
            <Field label="Quantidade a trocar/devolver">
              <Input type="number" min={1} max={purchasedQuantity} step={1} value={form.quantity} onChange={e=>{
                const quantity = Math.max(1,Math.min(purchasedQuantity,Math.trunc(Number(e.target.value)||1)));
                setForm({...form,quantity,value_at_risk:form.product_price*quantity});
              }} />
              <span className="text-xs text-muted-foreground">Até {purchasedQuantity} un. deste produto no pedido.</span>
            </Field>
          </div>
        </div>
      )}

      {selectedOrder && form.type === "cliente" && form.resolution_type === "exchange_same" && (
        <div className="rounded-lg border border-blue-500/25 bg-blue-500/10 px-3 py-2 text-xs text-blue-500">
          <b>Entregar na troca:</b> {form.quantity}x {form.product_name}
        </div>
      )}
    </div>
  );
}


function ManualSection({
  form, setForm, products,
}: {
  form: FormState; setForm: (f: FormState) => void; products: Product[];
}) {
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label={form.type === "cliente" ? "Cliente" : "Fornecedor"}>
          <Input value={form.party_name} onChange={(e) => setForm({ ...form, party_name: e.target.value })} />
        </Field>
        <Field label="Telefone (opcional)">
          <Input value={form.customer_phone} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} />
        </Field>
      </div>
      <Field label="Produto devolvido">
        <Select
          value={form.product_id || "__none__"}
          onValueChange={(v) => {
            if (v === "__none__") { setForm({ ...form, product_id: "" }); return; }
            const p = products.find((x) => x.id === v);
            setForm({
              ...form,
              product_id: v,
              product_name: p?.name ?? form.product_name,
              product_price: p?.price ?? form.product_price,
              value_at_risk: p ? p.price * form.quantity : form.value_at_risk,
            });
          }}
        >
          <SelectTrigger><SelectValue placeholder="Selecione um produto" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">— Digitar manualmente —</SelectItem>
            {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <Field label="Nome do produto">
        <Input value={form.product_name} onChange={(e) => setForm({ ...form, product_name: e.target.value })} />
      </Field>
      {form.type === "cliente" && form.resolution_type === "exchange_same" && (
        <div className="rounded-lg border border-blue-500/25 bg-blue-500/10 px-3 py-2 text-xs text-blue-500">
          O motoboy irá recolher e entregar o mesmo produto: <b>{form.product_name || "selecione o produto"}</b>.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Quantidade">
          <Input type="number" min={1} value={form.quantity}
            onChange={(e) => {
              const q = Math.max(1, Number(e.target.value));
              setForm({ ...form, quantity: q, value_at_risk: form.product_price ? form.product_price * q : form.value_at_risk });
            }} />
        </Field>
        <Field label="Valor em risco (R$)">
          <Input type="number" min={0} step="0.01" value={form.value_at_risk}
            onChange={(e) => setForm({ ...form, value_at_risk: Number(e.target.value) })} />
        </Field>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}
