import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertTriangle,
  Bike,
  Boxes,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Copy,
  ExternalLink,
  Eye,
  History,
  KeyRound,
  Loader2,
  Minus,
  Package,
  PackageCheck,
  Pencil,
  Phone,
  Plus,
  Power,
  QrCode,
  RefreshCw,
  RotateCcw,
  Route as RouteIcon,
  Save,
  ShieldCheck,
  Trash2,
  Undo2,
  UserRound,
  Users,
  WalletCards,
  Wifi,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";
import { useActiveStore } from "@/lib/active-store";
import { useStore } from "@/lib/store";
import { useOperationalScope, useOperationalQuery, useCourierList, readOperationalRpc } from "@/lib/operational-queries";
import type { CourierLoad } from "@/lib/delivery-load";
import { brl } from "@/lib/format";
import { formatPaymentBreakdown, sumPaymentBreakdowns } from "@/lib/order-payments";

type MotoboysTab = "load" | "rotas" | "access" | "central";
function parseMotoboysTab(value: unknown): MotoboysTab | undefined {
  return value === "load" || value === "rotas" || value === "access" || value === "central" ? value : undefined;
}
const DeliveryRoutePlanner = lazy(() => import("@/components/DeliveryRoutePlanner"));

export const Route = createFileRoute("/_authenticated/motoboys")({
  validateSearch: (search: Record<string, unknown>): { tab?: MotoboysTab } => ({ tab: parseMotoboysTab(search.tab) }),
  component: MotoboysPage,
});

type Courier = {
  id: string;
  name: string;
  phone: string;
  vehicle_type: string | null;
  plate: string | null;
  active: boolean;
  is_online: boolean;
  online_updated_at: string | null;
  last_login_at: string | null;
  created_at: string;
};

type PeriodKey = "today" | "yesterday" | "7d" | "30d" | "custom";

type CourierHistory = {
  raw: any;
  deliveredOrders: any[];
  deliveryOrders: any[];
  exchangeOrders: any[];
  returnOrders: any[];
  deliveredProducts: number;
  failed: number;
  failedOrders: any[];
  returned: number;
  transportedValue: number;
  eventsInPeriod: any[];
};

type CourierInventoryItem = {
  id: string;
  store_id: string;
  courier_id: string;
  product_id: string;
  product_name: string;
  category: string;
  variant_label: string;
  quantity: number;
  unit_price: number;
  unit_cost: number;
  sale_value: number;
  cost_value: number;
  notes: string | null;
  updated_at: string;
};

type InventoryReason = "load" | "return" | "delivered" | "sold" | "adjustment" | "loss";

type InventoryMovement = {
  id: string;
  product_id: string | null;
  product_name: string;
  category: string;
  variant_label: string;
  movement_type: InventoryReason | "assigned" | "unassigned";
  old_quantity: number;
  new_quantity: number;
  quantity_delta: number;
  notes: string | null;
  created_at: string;
};

const VEHICLES = [
  { v: "moto", l: "Moto" },
  { v: "carro", l: "Carro" },
  { v: "bike", l: "Bike" },
  { v: "a-pe", l: "A pé" },
];

const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: "today", label: "Hoje" },
  { key: "yesterday", label: "Ontem" },
  { key: "7d", label: "7 dias" },
  { key: "30d", label: "30 dias" },
  { key: "custom", label: "Personalizado" },
];

const EVENT_LABELS: Record<string, string> = {
  assigned: "Pedido atribuído",
  transferred: "Pedido transferido",
  accepted: "Entrega aceita",
  started: "Entrega iniciada",
  delivered: "Pedido entregue",
  delivery_failed: "Não entregue",
  return_started: "Retornando para a loja",
  returned: "Devolvido à loja",
};

const INVENTORY_REASON_LABELS: Record<InventoryReason, string> = {
  load: "Entrada na carga",
  return: "Devolução à loja",
  delivered: "Baixa por entrega",
  sold: "Venda avulsa",
  adjustment: "Ajuste manual",
  loss: "Perda / avaria",
};

const INVENTORY_MOVEMENT_LABELS: Record<InventoryMovement["movement_type"], string> = {
  ...INVENTORY_REASON_LABELS,
  assigned: "Usado em pedido atribuído",
  unassigned: "Retornado após retirada do pedido",
};

const normalizePhone = (value: string) => value.replace(/\D/g, "");
const normalizeCourierPhone = (value: string) => {
  const digits = normalizePhone(value);
  return digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
};

const toDateInput = (date: Date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const startOfDay = (date: Date) => {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
};

const endOfDay = (date: Date) => {
  const next = new Date(date);
  next.setHours(23, 59, 59, 999);
  return next;
};

const getPeriodRange = (period: PeriodKey, customFrom: string, customTo: string) => {
  const now = new Date();
  let start = startOfDay(now);
  let end = endOfDay(now);

  if (period === "yesterday") {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    start = startOfDay(yesterday);
    end = endOfDay(yesterday);
  } else if (period === "7d") {
    start = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
  } else if (period === "30d") {
    start = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29));
  } else if (period === "custom") {
    const from = customFrom ? startOfDay(new Date(`${customFrom}T00:00:00`)) : start;
    const to = customTo ? endOfDay(new Date(`${customTo}T00:00:00`)) : end;
    start = from <= to ? from : startOfDay(to);
    end = from <= to ? to : endOfDay(from);
  }

  return { start, end };
};

const isWithin = (value: string | null | undefined, start: Date, end: Date) => {
  if (!value) return false;
  const time = new Date(value).getTime();
  return time >= start.getTime() && time <= end.getTime();
};

const totalItems = (items: any[] | null | undefined) =>
  (items || []).reduce((total, item) => total + Number(item?.qty ?? item?.quantity ?? 0), 0);

const statusLabel = (status: string) => {
  const labels: Record<string, string> = {
    aguardando_motoboy: "Aguardando motoboy",
    saiu_para_entrega: "Em rota",
    entregue: "Entregue",
    nao_entregue: "Não entregue",
    retornando: "Retornando",
    devolvido: "Devolvido à loja",
    cancelado: "Cancelado",
  };
  return labels[status] || status.replaceAll("_", " ");
};

const paymentRecordForDelivery = (delivery: any) => {
  const received = Array.isArray(delivery?.received_payments) ? delivery.received_payments : [];
  if (received.length > 0) {
    return {
      items: [{ _paymentBreakdown: received }],
      total: Number(delivery?.received_payment_total ?? delivery?.order?.total ?? 0),
    };
  }
  return delivery?.order || {};
};

const emptyCouriers: Courier[] = [];
const emptyLoads: CourierLoad[] = [];
const emptyInventory: CourierInventoryItem[] = [];
const emptyHistory: Record<string, CourierHistory> = {};

function MotoboysPage() {
  const { activeStoreId, activeStore } = useActiveStore();
  const { state } = useStore();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Courier | null>(null);
  const [resetting, setResetting] = useState<Courier | null>(null);
  const [resetPwd, setResetPwd] = useState("");
  const [form, setForm] = useState({
    name: "",
    phone: "",
    password: "",
    vehicle_type: "moto",
    plate: "",
    active: true,
  });
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  const [detailCourier, setDetailCourier] = useState<Courier | null>(null);
  const { tab } = Route.useSearch();
  const activeTab = tab ?? "load";
  const navigate = Route.useNavigate();
  const setActiveTab = (value: string) => {
    const next = parseMotoboysTab(value);
    if (next && next !== activeTab) void navigate({ search: { tab: next === "load" ? undefined : next }, replace: true });
  };
  const [period, setPeriod] = useState<PeriodKey>("today");
  const [customFrom, setCustomFrom] = useState(() => toDateInput(new Date()));
  const [customTo, setCustomTo] = useState(() => toDateInput(new Date()));
  const [loadView, setLoadView] = useState<"operation" | "available" | "offline">("operation");

  const [inventoryCourier, setInventoryCourier] = useState<Courier | null>(null);
  const [inventoryMovements, setInventoryMovements] = useState<InventoryMovement[]>([]);
  const [inventorySaving, setInventorySaving] = useState(false);
  const [editingInventory, setEditingInventory] = useState<CourierInventoryItem | null>(null);
  const [inventoryForm, setInventoryForm] = useState({
    productId: "",
    variantLabel: "",
    quantity: "1",
    reason: "load" as InventoryReason,
    notes: "",
  });

  const centralUrl =
    typeof window !== "undefined" && activeStore?.slug
      ? `${window.location.origin}/entregas-zappfy/${encodeURIComponent(activeStore.slug)}`
      : "";

  const range = useMemo(
    () => getPeriodRange(period, customFrom, customTo),
    [period, customFrom, customTo],
  );

  const periodLabel = useMemo(() => {
    if (period === "today") return "Hoje";
    if (period === "yesterday") return "Ontem";
    if (period === "7d") return "Últimos 7 dias";
    if (period === "30d") return "Últimos 30 dias";
    return `${range.start.toLocaleDateString("pt-BR")} até ${range.end.toLocaleDateString("pt-BR")}`;
  }, [period, range]);

  const scope = useOperationalScope("couriers");
  const showLoad = activeTab === "load";
  const couriersQuery = useCourierList<Courier>(scope, showLoad || activeTab === "access");
  const loadQuery = useOperationalQuery<CourierLoad[]>(scope, "courier-loads", (s, signal) =>
    readOperationalRpc<CourierLoad[]>("get_courier_loads", { _store_id: s.storeId }, signal),
    { enabled: showLoad, refreshOnMount: true, interval: 60_000 });
  const inventoryQuery = useOperationalQuery<CourierInventoryItem[]>(scope, "courier-inventory", (s, signal) =>
    readOperationalRpc<CourierInventoryItem[]>("list_courier_inventory", { _store_id: s.storeId }, signal),
    { enabled: showLoad, refreshOnMount: true, interval: 60_000 });
  const feeQuery = useOperationalQuery<number>(scope, "courier-fee", async (s, signal) => {
    const { data, error } = await (supabase as any).from("settings").select("motoboy_fee")
      .eq("store_id", s.storeId).maybeSingle().abortSignal(signal);
    if (error) throw error;
    return Number(data?.motoboy_fee || 0);
  }, { enabled: showLoad });
  const start = range.start.toISOString(), end = range.end.toISOString();
  const historyQuery = useOperationalQuery<Record<string, CourierHistory>>(scope, "courier-history", async (s, signal) => {
    const rows = await readOperationalRpc<any[]>("get_courier_history_period", {
      _store_id: s.storeId, _start: start, _end: end,
    }, signal);
      const result: Record<string, CourierHistory> = {};

      rows.forEach((row: any) => {
        const orders = Array.isArray(row?.orders) ? row.orders : [];
        const eventsInPeriod = Array.isArray(row?.events) ? row.events : [];

        const deliveryByOrderId = new Map<string, any>(
          orders.map((delivery: any) => [
            String(delivery?.order?.id || delivery?.order_id || ""),
            delivery,
          ]),
        );

        const failedOrders = eventsInPeriod
          .filter((event: any) => event.event_type === "delivery_failed")
          .map((event: any) => {
            const orderId = String(event?.order_id || "");
            const delivery = deliveryByOrderId.get(orderId);
            const metadata =
              event?.metadata && typeof event.metadata === "object" ? event.metadata : {};
            const order = delivery?.order || {
              id: orderId,
              customer: metadata.customer || "Cliente não informado",
              phone: metadata.phone || "",
              address: metadata.address || "",
              district: metadata.district || "",
              city: metadata.city || "",
              total: Number(metadata.order_total || 0),
              payment: metadata.payment || "",
              items: Array.isArray(metadata.items) ? metadata.items : [],
            };

            return {
              ...event,
              order,
              reason: metadata.reason || delivery?.failure_reason || "Não entregue",
              canReassign: metadata.can_reassign === true,
              failureKind: metadata.kind || "delivery_failed",
            };
          });

        const deliveryOrders = orders.filter(
          (delivery: any) => (delivery?.operation_type || "delivery") === "delivery",
        );
        const exchangeOrders = orders.filter(
          (delivery: any) => delivery?.operation_type === "exchange",
        );
        const returnOrders = orders.filter(
          (delivery: any) => delivery?.operation_type === "return",
        );

        result[String(row.courier_id)] = {
          raw: row,
          deliveredOrders: orders,
          deliveryOrders,
          exchangeOrders,
          returnOrders,
          deliveredProducts: deliveryOrders.reduce(
            (sum: number, delivery: any) => sum + totalItems(delivery.order?.items),
            0,
          ),
          failed: failedOrders.length,
          failedOrders,
          returned: eventsInPeriod.filter((event: any) => event.event_type === "returned").length,
          transportedValue: deliveryOrders.reduce(
            (sum: number, delivery: any) => sum + Number(delivery.order?.total || 0),
            0,
          ),
          eventsInPeriod,
        };
      });


    return result;
  }, { enabled: showLoad, params: [start, end], refreshOnMount: true, interval: 60_000 });

  const list = couriersQuery.data ?? emptyCouriers;
  const loads = loadQuery.data ?? emptyLoads;
  const inventoryRows = inventoryQuery.data ?? emptyInventory;
  const historyByCourier = historyQuery.data ?? emptyHistory;
  const motoboyFee = feeQuery.data ?? 0;
  const historyReady = historyQuery.data !== undefined;
  const inventoryReady = inventoryQuery.data !== undefined;
  const loading = showLoad ? loadQuery.loading || couriersQuery.loading : couriersQuery.loading;
  const loadingError = showLoad ? (loadQuery.data === undefined && loadQuery.isError) || (couriersQuery.data === undefined && couriersQuery.isError) : couriersQuery.data === undefined && couriersQuery.isError;
  const historyLoading = historyQuery.isFetching;

  const inventoryByCourier = useMemo(() => {
    const map: Record<string, CourierInventoryItem[]> = {};
    inventoryRows.forEach((item) => {
      (map[item.courier_id] ||= []).push(item);
    });
    return map;
  }, [inventoryRows]);

  const categorizedLoads = useMemo(() => {
    const operation: CourierLoad[] = [];
    const available: CourierLoad[] = [];
    const offline: CourierLoad[] = [];

    loads.forEach((loadItem) => {
      const courier = list.find((item) => item.id === loadItem.courier_id);
      const hasCurrentWork =
        Boolean(loadItem.in_route) ||
        Number(loadItem.orders_in_possession || 0) > 0;

      if (hasCurrentWork) {
        // Nunca esconde uma entrega ativa só porque o celular do motoboy ficou offline.
        operation.push(loadItem);
        return;
      }

      if (courier?.active !== false && loadItem.is_online) {
        available.push(loadItem);
        return;
      }

      offline.push(loadItem);
    });

    operation.sort((a, b) => {
      if (a.in_route !== b.in_route) return a.in_route ? -1 : 1;
      const byOrders = Number(b.orders_in_possession || 0) - Number(a.orders_in_possession || 0);
      if (byOrders !== 0) return byOrders;
      if (a.is_online !== b.is_online) return a.is_online ? -1 : 1;
      return a.name.localeCompare(b.name, "pt-BR");
    });

    available.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

    offline.sort((a, b) => {
      const courierA = list.find((item) => item.id === a.courier_id);
      const courierB = list.find((item) => item.id === b.courier_id);

      // Offline ativo aparece antes de cadastro inativo.
      if ((courierA?.active !== false) !== (courierB?.active !== false)) {
        return courierA?.active !== false ? -1 : 1;
      }

      const aTime = a.online_updated_at ? new Date(a.online_updated_at).getTime() : 0;
      const bTime = b.online_updated_at ? new Date(b.online_updated_at).getTime() : 0;
      if (aTime !== bTime) return bTime - aTime;
      return a.name.localeCompare(b.name, "pt-BR");
    });

    return { operation, available, offline };
  }, [loads, list]);

  const visibleLoads = categorizedLoads[loadView];

  const inventoryDialogRows = inventoryCourier ? inventoryByCourier[inventoryCourier.id] || [] : [];
  const inventoryDialogTotal = inventoryDialogRows.reduce(
    (sum, item) => sum + Number(item.quantity),
    0,
  );
  const inventoryDialogValue = inventoryDialogRows.reduce(
    (sum, item) => sum + Number(item.sale_value || 0),
    0,
  );

  async function loadInventory() {
    await inventoryQuery.refreshAfterWrite();
  }

  async function load(afterWrite = false) {
    if (afterWrite) {
      // Inactive views are marked stale; mounted views update without hiding cards.
      couriersQuery.invalidate("courier-loads", "courier-history", "courier-inventory", "order-assignments", "return-assignments");
      await Promise.all([couriersQuery.refreshAfterWrite(), loadQuery.refreshAfterWrite(), inventoryQuery.refreshAfterWrite(), historyQuery.refreshAfterWrite()]);
    } else {
      await Promise.all([couriersQuery.refresh(), loadQuery.refresh(), inventoryQuery.refresh(), feeQuery.refresh()]);
    }
  }

  async function loadHistory() {
    await historyQuery.refresh();
  }

  async function loadInventoryMovements(courierId: string) {
    if (!activeStoreId) return;
    const { data, error } = await (supabase as any).rpc("list_courier_inventory_movements", {
      _store_id: activeStoreId,
      _courier_id: courierId,
      _limit: 50,
    });
    if (error) {
      console.error(error);
      return;
    }
    setInventoryMovements(Array.isArray(data) ? data : []);
  }

  useEffect(() => {
    if (!scope || (!showLoad && activeTab !== "access")) return;

    let operationalTimer: ReturnType<typeof setTimeout> | null = null;
    let historyTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleOperationalRefresh = () => {
      if (operationalTimer) clearTimeout(operationalTimer);
      operationalTimer = setTimeout(() => { void couriersQuery.refresh(); if (showLoad) void loadQuery.refresh(); }, 350);
    };

    const scheduleHistoryRefresh = () => {
      if (historyTimer) clearTimeout(historyTimer);
      historyTimer = setTimeout(() => {
        if (showLoad) void historyQuery.refresh();
      }, 500);
    };

    const channel = supabase
      .channel(`motoboy_loads_${activeStoreId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "delivery_events",
          filter: `store_id=eq.${activeStoreId}`,
        },
        () => {
          scheduleOperationalRefresh();
          scheduleHistoryRefresh();
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "courier_inventory",
          filter: `store_id=eq.${activeStoreId}`,
        },
        () => void inventoryQuery.refresh(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "couriers",
          filter: `store_id=eq.${activeStoreId}`,
        },
        scheduleOperationalRefresh,
      )
      .subscribe();

    return () => {
      if (operationalTimer) clearTimeout(operationalTimer);
      if (historyTimer) clearTimeout(historyTimer);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.userId, scope?.storeId, scope?.key[3], activeTab, start, end]);

  async function openLoad(c: Courier) {
    if (!activeStoreId) return;
    const { data, error } = await (supabase as any).rpc("get_courier_load_detail", {
      _store_id: activeStoreId,
      _courier_id: c.id,
    });
    if (error) return toast.error(error.message);
    setDetail(data);
    setDetailCourier(c);
  }

  function openCreate() {
    setEditing(null);
    setForm({ name: "", phone: "", password: "", vehicle_type: "moto", plate: "", active: true });
    setOpen(true);
  }

  function openEdit(c: Courier) {
    setEditing(c);
    setForm({
      name: c.name,
      phone: c.phone,
      password: "",
      vehicle_type: c.vehicle_type || "moto",
      plate: c.plate || "",
      active: c.active,
    });
    setOpen(true);
  }

  async function submit() {
    if (!form.name.trim() || !form.phone.trim()) return toast.error("Nome e WhatsApp obrigatórios");
    const phone = normalizeCourierPhone(form.phone);
    if (phone.length < 10) return toast.error("Informe um WhatsApp válido com DDD");
    if (!activeStoreId) return toast.error("Selecione uma loja ativa");

    setSaving(true);
    try {
      if (editing) {
        const { error } = await (supabase as any).rpc("update_courier_for_store", {
          _id: editing.id,
          _store_id: activeStoreId,
          _name: form.name.trim(),
          _phone: phone,
          _vehicle: form.vehicle_type,
          _plate: form.plate.trim() || null,
          _active: form.active,
        });
        if (error) throw error;
        toast.success("Motoboy atualizado");
      } else {
        if (!form.password || form.password.length < 6) {
          toast.error("Senha do motoboy deve ter ao menos 6 caracteres");
          return;
        }
        const { data: created, error } = await (supabase as any).rpc("create_courier_for_store", {
          _store_id: activeStoreId,
          _name: form.name.trim(),
          _phone: phone,
          _password: form.password,
          _vehicle: form.vehicle_type,
          _plate: form.plate.trim() || null,
          _active: form.active,
        });
        if (error) throw error;
        if (!created?.id || created.store_id !== activeStoreId)
          throw new Error("Cadastro inconsistente");
        toast.success("Motoboy cadastrado com sucesso");
      }
      setOpen(false);
      await load(true);
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível salvar o motoboy");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(c: Courier) {
    if (!activeStoreId) return;
    const { error } = await (supabase as any).rpc("update_courier_for_store", {
      _id: c.id,
      _store_id: activeStoreId,
      _name: c.name,
      _phone: c.phone,
      _vehicle: c.vehicle_type || "moto",
      _plate: c.plate || null,
      _active: !c.active,
    });
    if (error) return toast.error(error.message);
    toast.success(c.active ? "Motoboy desativado" : "Motoboy ativado");
    void load(true);
  }

  async function remove(c: Courier) {
    if (!confirm(`Excluir motoboy "${c.name}"?`)) return;
    if (!activeStoreId) return;
    const { error } = await (supabase as any).rpc("delete_courier_for_store", {
      _id: c.id,
      _store_id: activeStoreId,
    });
    if (error) return toast.error(error.message);
    toast.success("Motoboy excluído");
    load();
  }

  async function confirmReset() {
    if (!resetting || !activeStoreId) return;
    if (resetPwd.length < 6) return toast.error("Senha do motoboy deve ter ao menos 6 caracteres");
    const { error } = await (supabase as any).rpc("reset_courier_password_for_store", {
      _id: resetting.id,
      _store_id: activeStoreId,
      _password: resetPwd,
    });
    if (error) return toast.error(error.message);
    toast.success("Senha redefinida");
    setResetting(null);
    setResetPwd("");
  }

  function resetInventoryForm() {
    setEditingInventory(null);
    setInventoryForm({ productId: "", variantLabel: "", quantity: "1", reason: "load", notes: "" });
  }

  async function openInventory(courier: Courier) {
    setInventoryCourier(courier);
    resetInventoryForm();
    setInventoryMovements([]);
    await loadInventoryMovements(courier.id);
  }

  function editInventoryItem(item: CourierInventoryItem) {
    setEditingInventory(item);
    setInventoryForm({
      productId: item.product_id,
      variantLabel: item.variant_label || "",
      quantity: String(item.quantity),
      reason: "adjustment",
      notes: item.notes || "",
    });
  }

  async function setInventoryQuantity(
    item: Pick<CourierInventoryItem, "product_id" | "variant_label">,
    quantity: number,
    reason: InventoryReason,
    notes?: string,
  ) {
    if (!activeStoreId || !inventoryCourier) return false;
    setInventorySaving(true);
    try {
      const { error } = await (supabase as any).rpc("set_courier_inventory_quantity", {
        _store_id: activeStoreId,
        _courier_id: inventoryCourier.id,
        _product_id: item.product_id,
        _variant_label: item.variant_label || "",
        _quantity: quantity,
        _movement_type: reason,
        _notes: notes || null,
      });
      if (error) throw error;
      await Promise.all([loadInventory(), loadInventoryMovements(inventoryCourier.id)]);
      return true;
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível atualizar a carga");
      return false;
    } finally {
      setInventorySaving(false);
    }
  }

  async function saveInventory() {
    if (!inventoryCourier) return;
    if (!inventoryForm.productId) return toast.error("Selecione o produto");
    const quantity = Math.max(0, Math.trunc(Number(inventoryForm.quantity) || 0));
    const ok = await setInventoryQuantity(
      { product_id: inventoryForm.productId, variant_label: inventoryForm.variantLabel.trim() },
      quantity,
      inventoryForm.reason,
      inventoryForm.notes.trim(),
    );
    if (ok) {
      toast.success(quantity > 0 ? "Carga do motoboy atualizada" : "Produto retirado da carga");
      resetInventoryForm();
    }
  }

  async function decreaseOne(item: CourierInventoryItem) {
    const next = Math.max(0, Number(item.quantity) - 1);
    const ok = await setInventoryQuantity(
      item,
      next,
      "delivered",
      "Baixa de 1 unidade na carga móvel",
    );
    if (ok) toast.success("1 unidade baixada da carga");
  }

  async function returnAll(item: CourierInventoryItem) {
    if (!confirm(`Confirmar que ${item.quantity}x ${item.product_name} voltou para a loja?`))
      return;
    const ok = await setInventoryQuantity(
      item,
      0,
      "return",
      "Carga devolvida integralmente à loja",
    );
    if (ok) toast.success("Produto devolvido à loja e retirado da carga móvel");
  }

  const detailHistory = detailCourier ? historyByCourier[detailCourier.id] : undefined;
  const activeDetailOrders = Array.isArray(detail?.orders) ? detail.orders : [];
  const modalDeliveredOrders = detailHistory?.deliveredOrders || [];
  const modalEvents = detailHistory?.eventsInPeriod || [];
  const detailInventory = detailCourier ? inventoryByCourier[detailCourier.id] || [] : [];

  return (
    <AppShell
      title="Motoboys"
      subtitle="Organize rotas, acompanhe entregas, carga, estoque móvel e acessos dos motoboys"
      actions={
        <Button onClick={openCreate}>
          <Plus className="mr-1 h-4 w-4" /> Novo motoboy
        </Button>
      }
    >
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
        <TabsList className="grid h-auto w-full grid-cols-2 gap-2 rounded-2xl border bg-card p-2 xl:grid-cols-4">
          <TabsTrigger
            value="load"
            className="h-11 min-w-0 gap-2 whitespace-normal px-2 leading-tight data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
            <PackageCheck className="h-4 w-4" /> Carga e entregas
          </TabsTrigger>
          <TabsTrigger
            value="rotas"
            className="h-11 min-w-0 gap-2 whitespace-normal px-2 leading-tight data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
            <RouteIcon className="h-4 w-4 shrink-0" /> Rotas inteligentes
          </TabsTrigger>
          <TabsTrigger
            value="access"
            className="h-11 min-w-0 gap-2 whitespace-normal px-2 leading-tight data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
            <Users className="h-4 w-4" /> Motoboys e acessos
          </TabsTrigger>
          <TabsTrigger
            value="central"
            className="h-11 min-w-0 gap-2 whitespace-normal px-2 leading-tight data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
            <RouteIcon className="h-4 w-4" /> Central de Entregas
          </TabsTrigger>
        </TabsList>

        <TabsContent value="load" className="space-y-5">
          <section className="rounded-2xl border bg-card p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex items-center gap-2 text-lg font-semibold">
                  <History className="h-5 w-5 text-primary" /> Controle de carga e histórico
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  Acompanhe pedidos, entregas e também a carga avulsa que cada motoboy leva mesmo
                  sem pedido aberto.
                </p>
              </div>
              <Button
                variant="outline"
                onClick={async () => {
                  await Promise.all([load(), loadHistory()]);
                }}
                disabled={loading || historyLoading}
              >
                <RefreshCw
                  className={`mr-1 h-4 w-4 ${loading || historyLoading ? "animate-spin" : ""}`}
                />{" "}
                Atualizar
              </Button>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              {PERIODS.map((item) => (
                <Button
                  key={item.key}
                  size="sm"
                  variant={period === item.key ? "default" : "outline"}
                  onClick={() => setPeriod(item.key)}
                >
                  <CalendarDays className="mr-1 h-3.5 w-3.5" /> {item.label}
                </Button>
              ))}
            </div>

            {period === "custom" && (
              <div className="mt-4 grid gap-3 rounded-xl border bg-background/40 p-4 sm:grid-cols-2 lg:max-w-xl">
                <div>
                  <Label htmlFor="courier-history-from">Data inicial</Label>
                  <Input
                    id="courier-history-from"
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="courier-history-to">Data final</Label>
                  <Input
                    id="courier-history-to"
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Clock3 className="h-4 w-4 text-primary" /> Período selecionado:{" "}
              <b className="text-foreground">{periodLabel}</b>
              {historyLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              {historyQuery.isError && <span role="status" className="text-destructive">Não foi possível atualizar o histórico. <button className="underline" onClick={() => void loadHistory()}>Tentar novamente</button></span>}
            </div>
          </section>

          {loadingError ? (
            <div role="alert" className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Não foi possível carregar os motoboys. <Button size="sm" variant="outline" onClick={() => void load()}>Tentar novamente</Button></div>
          ) : loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando motoboys…
            </div>
          ) : loads.length === 0 ? (
            <div className="rounded-2xl border border-dashed p-8 text-center">
              <Package className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Nenhuma carga de motoboy disponível.</p>
            </div>
          ) : (
            <>
              <section className="rounded-2xl border bg-card p-2">
                <div className="grid gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => setLoadView("operation")}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-all ${
                      loadView === "operation"
                        ? "border-primary/50 bg-primary/10 text-foreground shadow-sm"
                        : "border-transparent bg-background/30 text-muted-foreground hover:border-border hover:text-foreground"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className={`grid h-9 w-9 place-items-center rounded-lg ${
                        loadView === "operation" ? "bg-primary/15 text-primary" : "bg-secondary text-muted-foreground"
                      }`}>
                        <RouteIcon className="h-4 w-4" />
                      </span>
                      <span>
                        <span className="block text-sm font-bold">Em operação</span>
                        <span className="block text-[10px] opacity-65">Com pedidos ou em rota</span>
                      </span>
                    </span>
                    <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold text-primary">
                      {categorizedLoads.operation.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLoadView("available")}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-all ${
                      loadView === "available"
                        ? "border-emerald-500/40 bg-emerald-500/10 text-foreground shadow-sm"
                        : "border-transparent bg-background/30 text-muted-foreground hover:border-border hover:text-foreground"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className={`grid h-9 w-9 place-items-center rounded-lg ${
                        loadView === "available" ? "bg-emerald-500/15 text-emerald-500" : "bg-secondary text-muted-foreground"
                      }`}>
                        <Wifi className="h-4 w-4" />
                      </span>
                      <span>
                        <span className="block text-sm font-bold">Disponíveis</span>
                        <span className="block text-[10px] opacity-65">Online e sem entrega atual</span>
                      </span>
                    </span>
                    <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-bold text-emerald-500">
                      {categorizedLoads.available.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLoadView("offline")}
                    className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-all ${
                      loadView === "offline"
                        ? "border-border bg-secondary/70 text-foreground shadow-sm"
                        : "border-transparent bg-background/30 text-muted-foreground hover:border-border hover:text-foreground"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span className={`grid h-9 w-9 place-items-center rounded-lg ${
                        loadView === "offline" ? "bg-background text-muted-foreground" : "bg-secondary text-muted-foreground"
                      }`}>
                        <WifiOff className="h-4 w-4" />
                      </span>
                      <span>
                        <span className="block text-sm font-bold">Offline</span>
                        <span className="block text-[10px] opacity-65">Fora da operação agora</span>
                      </span>
                    </span>
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold text-muted-foreground">
                      {categorizedLoads.offline.length}
                    </span>
                  </button>
                </div>
              </section>

              {visibleLoads.length === 0 ? (
                <div className="rounded-2xl border border-dashed bg-card/40 p-10 text-center">
                  {loadView === "operation" ? (
                    <RouteIcon className="mx-auto mb-3 h-9 w-9 text-muted-foreground/50" />
                  ) : loadView === "available" ? (
                    <Wifi className="mx-auto mb-3 h-9 w-9 text-muted-foreground/50" />
                  ) : (
                    <WifiOff className="mx-auto mb-3 h-9 w-9 text-muted-foreground/50" />
                  )}
                  <div className="font-semibold">
                    {loadView === "operation"
                      ? "Nenhum motoboy em operação"
                      : loadView === "available"
                        ? "Nenhum motoboy disponível"
                        : "Nenhum motoboy offline"}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {loadView === "operation"
                      ? "Quando um motoboy receber pedidos ou iniciar uma rota, ele aparecerá aqui."
                      : loadView === "available"
                        ? "Motoboys online e sem pedidos atuais aparecerão nesta aba."
                        : "Motoboys desconectados ou com acesso inativo ficam separados aqui."}
                  </p>
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {visibleLoads.map((loadItem) => {
                const history = historyByCourier[loadItem.courier_id];
                const courier = list.find((item) => item.id === loadItem.courier_id);
                const mobileStock = inventoryByCourier[loadItem.courier_id] || [];
                const mobileQty = mobileStock.reduce((sum, item) => sum + Number(item.quantity), 0);
                const mobileValue = mobileStock.reduce(
                  (sum, item) => sum + Number(item.sale_value || 0),
                  0,
                );
                const paymentTotals = sumPaymentBreakdowns(
                  (history?.deliveryOrders || []).map((delivery: any) =>
                    paymentRecordForDelivery(delivery),
                  ),
                );
                const deliveredCount = history?.deliveryOrders.length ?? 0;
                const exchangeCount = history?.exchangeOrders.length ?? 0;
                const returnCount = history?.returnOrders.length ?? 0;
                const completedServicesCount = deliveredCount + exchangeCount + returnCount;
                const courierFeeDue = completedServicesCount * motoboyFee;
                return (
                  <div
                    key={loadItem.courier_id}
                    className="overflow-hidden rounded-2xl border bg-card transition-colors hover:border-primary/40"
                  >
                    <div className="flex items-center justify-between gap-3 border-b p-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                          <Bike className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="truncate font-bold">{loadItem.name}</div>
                          <div className="mt-1 flex items-center gap-2 text-xs">
                            {courier?.active === false ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-destructive">
                                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                                {Number(loadItem.orders_in_possession || 0) > 0
                                  ? "Acesso inativo · com pedidos"
                                  : "Acesso inativo"}
                              </span>
                            ) : loadItem.in_route ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-amber-500">
                                <RouteIcon className="h-3 w-3" /> Em rota agora
                              </span>
                            ) : Number(loadItem.orders_in_possession || 0) > 0 && !loadItem.is_online ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 text-orange-500">
                                <WifiOff className="h-3 w-3" /> Offline · com pedidos
                              </span>
                            ) : Number(loadItem.orders_in_possession || 0) > 0 ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-primary">
                                <PackageCheck className="h-3 w-3" /> Com pedidos
                              </span>
                            ) : loadItem.is_online ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-500">
                                <Wifi className="h-3 w-3" /> Disponível agora
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/50 px-2 py-0.5 text-muted-foreground">
                                <WifiOff className="h-3 w-3" /> Offline
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
                        {periodLabel}
                      </span>
                    </div>

                    <div className="p-4">
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Carga atual
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="rounded-xl border bg-background/40 p-3">
                          <Package className="mb-1 h-4 w-4 text-primary" />
                          <div className="text-xl font-bold">{loadItem.orders_in_possession}</div>
                          <div className="text-[11px] text-muted-foreground">atendimentos</div>
                        </div>
                        <div className="rounded-xl border bg-background/40 p-3">
                          <PackageCheck className="mb-1 h-4 w-4 text-primary" />
                          <div className="text-xl font-bold">{loadItem.products_in_possession}</div>
                          <div className="text-[11px] text-muted-foreground">itens em rota</div>
                        </div>
                        <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
                          <Boxes className="mb-1 h-4 w-4 text-primary" />
                          <div className="text-xl font-bold text-primary">{inventoryReady ? mobileQty : "—"}</div>
                          <div className="text-[11px] text-muted-foreground">estoque móvel</div>
                        </div>
                      </div>

                      <div className="mt-4 rounded-xl border border-primary/25 bg-primary/5 p-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-semibold">
                            <Boxes className="h-4 w-4 text-primary" /> Produtos que está levando
                          </div>
                          <span className="text-xs font-semibold text-primary">
                            {inventoryReady ? brl(mobileValue) : "—"}
                          </span>
                        </div>
                        {mobileStock.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            {inventoryReady ? "Nenhum produto extra registrado com este motoboy." : inventoryQuery.isError ? "Estoque móvel indisponível." : "Carregando estoque móvel…"}
                          </p>
                        ) : (
                          <div className="space-y-1.5">
                            {mobileStock.slice(0, 4).map((item) => (
                              <div
                                key={item.id}
                                className="flex items-center justify-between gap-2 rounded-lg bg-background/60 px-2.5 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-medium">
                                    <b>{item.quantity}x</b> {item.product_name}
                                    {item.variant_label ? ` · ${item.variant_label}` : ""}
                                  </div>
                                  <div className="text-[10px] text-muted-foreground">
                                    {item.category || "Sem categoria"}
                                  </div>
                                </div>
                              </div>
                            ))}
                            {mobileStock.length > 4 && (
                              <div className="text-[11px] text-muted-foreground">
                                + {mobileStock.length - 4} outros tipos
                              </div>
                            )}
                          </div>
                        )}
                        {courier && (
                          <Button
                            className="mt-3 w-full"
                            size="sm"
                            disabled={!inventoryReady}
                            onClick={() => openInventory(courier)}
                          >
                            <Boxes className="mr-1 h-4 w-4" /> Gerenciar estoque móvel
                          </Button>
                        )}
                      </div>

                      <div className="mt-4 mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Resultado no período
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                        <div className="rounded-lg border bg-background/40 p-2.5">
                          <CheckCircle2 className="mb-1 h-4 w-4 text-primary" />
                          <div className="text-lg font-black">{historyReady ? (deliveredCount) : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">entregas</div>
                        </div>
                        <div className="rounded-lg border border-violet-500/25 bg-violet-500/5 p-2.5">
                          <RefreshCw className="mb-1 h-4 w-4 text-violet-400" />
                          <div className="text-lg font-black text-violet-400">{historyReady ? (exchangeCount) : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">trocas</div>
                        </div>
                        <div className="rounded-lg border border-orange-500/25 bg-orange-500/5 p-2.5">
                          <Undo2 className="mb-1 h-4 w-4 text-orange-500" />
                          <div className="text-lg font-black text-orange-500">{historyReady ? (returnCount) : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">devoluções</div>
                        </div>
                        <div className="rounded-lg border bg-background/40 p-2.5">
                          <PackageCheck className="mb-1 h-4 w-4 text-primary" />
                          <div className="text-lg font-black">{historyReady ? (history?.deliveredProducts ?? 0) : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">produtos entregues</div>
                        </div>
                        <div className="rounded-lg border bg-background/40 p-2.5">
                          <AlertTriangle className="mb-1 h-4 w-4 text-destructive" />
                          <div className="text-lg font-black">{historyReady ? (history?.failed ?? 0) : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">não realizados</div>
                        </div>
                        <div className="rounded-lg border bg-background/40 p-2.5">
                          <Bike className="mb-1 h-4 w-4 text-primary" />
                          <div className="text-lg font-black">{historyReady ? (completedServicesCount) : "—"}</div>
                          <div className="text-[10px] text-muted-foreground">atendimentos</div>
                        </div>
                      </div>

                      {(history?.deliveryOrders.length ?? 0) > 0 && (
                        <div className="mt-4 rounded-xl border bg-background/30 p-3">
                          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Valores recebidos nas entregas
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <div className="rounded-lg border p-2">
                              <div className="text-[10px] text-muted-foreground">Dinheiro</div>
                              <div className="text-xs font-bold text-foreground">
                                {brl(paymentTotals.dinheiro)}
                              </div>
                            </div>
                            <div className="rounded-lg border p-2">
                              <div className="text-[10px] text-muted-foreground">PIX</div>
                              <div className="text-xs font-bold text-foreground">
                                {brl(paymentTotals.pix)}
                              </div>
                            </div>
                            <div className="rounded-lg border p-2">
                              <div className="text-[10px] text-muted-foreground">Cartão</div>
                              <div className="text-xs font-bold text-foreground">
                                {brl(paymentTotals.cartao)}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {(history?.deliveryOrders.length ?? 0) > 0 && (
                        <div className="mt-4 rounded-xl border border-primary/25 bg-primary/5 p-3">
                          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            <CheckCircle2 className="h-3.5 w-3.5 text-primary" /> Clientes entregues
                          </div>
                          <div className="space-y-2">
                            {history?.deliveryOrders.slice(0, 3).map((delivery: any) => (
                              <div
                                key={delivery.id}
                                className="flex items-center justify-between gap-3 rounded-lg bg-background/60 px-2.5 py-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-semibold text-foreground">
                                    {delivery.order?.customer || "Cliente não informado"}
                                  </div>
                                  <div className="text-[10px] text-muted-foreground">
                                    Pedido #
                                    {String(delivery.order?.id || delivery.order_id || "").slice(
                                      0,
                                      8,
                                    )}
                                  </div>
                                  <div className="mt-0.5 text-[10px] font-medium text-primary">
                                    {formatPaymentBreakdown(paymentRecordForDelivery(delivery))}
                                  </div>
                                </div>
                                <div className="shrink-0 text-[10px] text-muted-foreground">
                                  {delivery.completed_at
                                    ? new Date(delivery.completed_at).toLocaleTimeString("pt-BR", {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      })
                                    : ""}
                                </div>
                              </div>
                            ))}
                            {(history?.deliveryOrders.length ?? 0) > 3 && (
                              <div className="text-[11px] text-muted-foreground">
                                + {(history?.deliveryOrders.length ?? 0) - 3} outra(s) entrega(s).
                                Veja todas em “Ver carga e histórico”.
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {(history?.failedOrders?.length ?? 0) > 0 && (
                        <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-3">
                          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            <AlertTriangle className="h-3.5 w-3.5 text-destructive" /> Pedidos não
                            entregues
                          </div>
                          <div className="space-y-2">
                            {history?.failedOrders?.slice(0, 3).map((failure: any) => (
                              <div
                                key={failure.id}
                                className="rounded-lg border border-destructive/15 bg-background/60 px-2.5 py-2 text-xs"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <div className="truncate font-semibold text-foreground">
                                      {failure.order?.customer || "Cliente não informado"}
                                    </div>
                                    <div className="text-[10px] text-muted-foreground">
                                      Pedido #
                                      {String(failure.order?.id || failure.order_id || "").slice(
                                        0,
                                        8,
                                      )}
                                    </div>
                                    <div className="mt-1 text-[10px] font-medium text-destructive">
                                      {failure.reason || "Não entregue"}
                                    </div>
                                  </div>
                                  <div className="shrink-0 text-right text-[10px] text-muted-foreground">
                                    {failure.created_at
                                      ? new Date(failure.created_at).toLocaleTimeString("pt-BR", {
                                          hour: "2-digit",
                                          minute: "2-digit",
                                        })
                                      : ""}
                                  </div>
                                </div>
                                {failure.canReassign && (
                                  <div className="mt-2 inline-flex rounded-full border border-orange-500/30 bg-orange-500/10 px-2 py-1 text-[10px] font-semibold text-orange-600 dark:text-orange-400">
                                    Aguardando nova atribuição
                                  </div>
                                )}
                              </div>
                            ))}
                            {(history?.failedOrders?.length ?? 0) > 3 && (
                              <div className="text-[11px] text-muted-foreground">
                                + {(history?.failedOrders?.length ?? 0) - 3} outro(s) pedido(s) não
                                entregue(s). Veja todos em “Ver carga e histórico”.
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="mt-4 grid grid-cols-3 gap-2 text-sm">
                        <div className="rounded-xl border p-3">
                          <div className="text-[11px] text-muted-foreground">Valor dos pedidos</div>
                          <div className="mt-1 font-semibold text-primary">
                            {brl(Number(loadItem.value_in_possession))}
                          </div>
                        </div>
                        <div className="rounded-xl border p-3">
                          <div className="text-[11px] text-muted-foreground">
                            Entregue no período
                          </div>
                          <div className="mt-1 font-semibold">
                            {brl(history?.transportedValue ?? 0)}
                          </div>
                        </div>
                        <div className="rounded-xl border border-primary/30 bg-primary/5 p-3">
                          <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                            <WalletCards className="h-3.5 w-3.5 text-primary" />
                            Taxas do motoboy
                          </div>
                          <div className="mt-1 font-semibold text-primary">
                            {historyReady && feeQuery.data !== undefined ? brl(courierFeeDue) : "—"}
                          </div>
                        </div>
                      </div>

                      <Button
                        className="mt-4 w-full"
                        variant="outline"
                        onClick={() => courier && openLoad(courier)}
                      >
                        <Eye className="mr-1 h-4 w-4" /> Ver carga e histórico
                      </Button>
                    </div>
                  </div>
                );
              })}

                </div>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="rotas" className="space-y-5">
          {activeStoreId ? (
            <Suspense fallback={<div className="flex min-h-32 items-center justify-center gap-2 rounded-2xl border bg-card text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando rotas inteligentes...</div>}>
              <DeliveryRoutePlanner key={activeStoreId} storeId={activeStoreId} />
            </Suspense>
          ) : <p className="text-sm text-muted-foreground">Selecione uma loja para começar.</p>}
        </TabsContent>

        <TabsContent value="access" className="space-y-5">
          <section className="rounded-2xl border bg-card p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-semibold">Motoboys e acessos</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Gerencie cadastro, usuário, senha, veículo e situação de cada motoboy.
                  </p>
                </div>
              </div>
              <Button onClick={openCreate}>
                <Plus className="mr-1 h-4 w-4" /> Cadastrar motoboy
              </Button>
            </div>
          </section>

          {loadingError ? (
            <div role="alert" className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Não foi possível carregar os motoboys. <Button size="sm" variant="outline" onClick={() => void load()}>Tentar novamente</Button></div>
          ) : loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando…
            </div>
          ) : list.length === 0 ? (
            <div className="rounded-2xl border border-dashed p-8 text-center">
              <Bike className="mx-auto mb-2 h-8 w-8 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">Nenhum motoboy cadastrado ainda.</p>
            </div>
          ) : (
            <div className="grid gap-4 xl:grid-cols-2">
              {list.map((courier) => (
                <div key={courier.id} className="rounded-2xl border bg-card p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <UserRound className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{courier.name}</h3>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${courier.active ? "bg-primary/10 text-primary" : "bg-destructive/15 text-destructive"}`}
                        >
                          {courier.active ? "Ativo" : "Inativo"}
                        </span>
                      </div>
                      <div className="mt-2 space-y-1.5 text-sm text-muted-foreground">
                        <div className="flex items-center gap-2">
                          <Phone className="h-3.5 w-3.5" />
                          <span>{courier.phone}</span>
                          <span className="text-xs">· usuário de acesso</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Bike className="h-3.5 w-3.5" />
                          <span>
                            {VEHICLES.find((v) => v.v === courier.vehicle_type)?.l || "Moto"}
                            {courier.plate ? ` · ${courier.plate}` : ""}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Clock3 className="h-3.5 w-3.5" />
                          <span>
                            Último acesso:{" "}
                            {courier.last_login_at
                              ? new Date(courier.last_login_at).toLocaleString("pt-BR")
                              : "Ainda não acessou"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    <Button size="sm" variant="outline" onClick={() => openEdit(courier)}>
                      <Pencil className="mr-1 h-3.5 w-3.5" /> Editar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setResetting(courier);
                        setResetPwd("");
                      }}
                    >
                      <KeyRound className="mr-1 h-3.5 w-3.5" /> Senha
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => toggleActive(courier)}>
                      <Power className="mr-1 h-3.5 w-3.5" />{" "}
                      {courier.active ? "Desativar" : "Ativar"}
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => remove(courier)}>
                      <Trash2 className="mr-1 h-3.5 w-3.5" /> Excluir
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="central" className="space-y-5">
          <section className="rounded-2xl border border-primary/30 bg-card p-5">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex items-start gap-3">
                <div className="rounded-xl bg-primary/10 p-3 text-primary">
                  <RouteIcon className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold">Central de Entregas</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Compartilhe este endereço com os motoboys. O link usa o domínio atual da Zappfy.
                  </p>
                  <p className="mt-3 break-all rounded-lg border bg-background/50 px-3 py-2 text-sm">
                    {centralUrl || "Cadastre um slug para a loja."}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={!centralUrl}
                  onClick={() => {
                    navigator.clipboard.writeText(centralUrl);
                    toast.success("Link da Central de Entregas copiado!");
                  }}
                >
                  <Copy className="mr-1 h-4 w-4" /> Copiar link
                </Button>
                <Button
                  disabled={!centralUrl}
                  onClick={() => window.open(centralUrl, "_blank", "noopener,noreferrer")}
                >
                  <ExternalLink className="mr-1 h-4 w-4" /> Abrir Central
                </Button>
              </div>
            </div>
            {centralUrl && (
              <div className="mt-6 grid gap-5 border-t pt-5 md:grid-cols-[auto_1fr] md:items-center">
                <img
                  className="h-52 w-52 rounded-2xl bg-white p-3"
                  alt="QR Code da Central de Entregas"
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=320x320&data=${encodeURIComponent(centralUrl)}`}
                />
                <div>
                  <div className="flex items-center gap-2 font-semibold">
                    <QrCode className="h-5 w-5 text-primary" /> QR Code de acesso
                  </div>
                  <p className="mt-2 max-w-xl text-sm text-muted-foreground">
                    O motoboy pode escanear o QR Code pelo celular para abrir a Central. A
                    autenticação individual continua obrigatória.
                  </p>
                </div>
              </div>
            )}
          </section>
        </TabsContent>
      </Tabs>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Editar motoboy" : "Novo motoboy"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Atualize os dados do motoboy."
                : "Cadastre um novo motoboy com login próprio."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Nome *</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div>
              <Label>WhatsApp (login) *</Label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="5581999990000"
              />
            </div>
            {!editing && (
              <div>
                <Label>Senha *</Label>
                <Input
                  type="password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  placeholder="mínimo 6 caracteres"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Veículo</Label>
                <Select
                  value={form.vehicle_type}
                  onValueChange={(value) => setForm({ ...form, vehicle_type: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VEHICLES.map((vehicle) => (
                      <SelectItem key={vehicle.v} value={vehicle.v}>
                        {vehicle.l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Placa</Label>
                <Input
                  value={form.plate}
                  onChange={(e) => setForm({ ...form, plate: e.target.value })}
                  placeholder="opcional"
                />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-lg border p-3">
              <div>
                <div className="text-sm font-medium">Ativo</div>
                <div className="text-xs text-muted-foreground">
                  Quando desativado, o motoboy não consegue entrar.
                </div>
              </div>
              <Switch
                checked={form.active}
                onCheckedChange={(value) => setForm({ ...form, active: value })}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={submit} disabled={saving}>
              {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
              {editing ? "Salvar" : "Cadastrar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetting} onOpenChange={(value) => !value && setResetting(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Redefinir senha</DialogTitle>
            <DialogDescription>{resetting?.name}</DialogDescription>
          </DialogHeader>
          <div>
            <Label>Nova senha</Label>
            <Input
              type="password"
              value={resetPwd}
              onChange={(e) => setResetPwd(e.target.value)}
              placeholder="mínimo 6 caracteres"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetting(null)}>
              Cancelar
            </Button>
            <Button onClick={confirmReset}>Redefinir</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!inventoryCourier}
        onOpenChange={(value) => {
          if (!value) {
            setInventoryCourier(null);
            resetInventoryForm();
          }
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Boxes className="h-5 w-5 text-primary" /> Estoque móvel — {inventoryCourier?.name}
            </DialogTitle>
            <DialogDescription>
              Registre o que o motoboy está levando mesmo sem existir pedido. A carga fica salva
              entre os dias até você baixar, ajustar ou devolver.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border p-3">
              <Boxes className="mb-1 h-4 w-4 text-primary" />
              <div className="text-2xl font-bold">{inventoryDialogTotal}</div>
              <div className="text-xs text-muted-foreground">unidades com o motoboy</div>
            </div>
            <div className="rounded-xl border p-3">
              <Package className="mb-1 h-4 w-4 text-primary" />
              <div className="text-2xl font-bold">{inventoryDialogRows.length}</div>
              <div className="text-xs text-muted-foreground">tipos / variações</div>
            </div>
            <div className="rounded-xl border p-3">
              <WalletCards className="mb-1 h-4 w-4 text-primary" />
              <div className="text-lg font-bold text-primary">{brl(inventoryDialogValue)}</div>
              <div className="text-xs text-muted-foreground">valor de venda em posse</div>
            </div>
          </div>

          <section className="rounded-2xl border bg-muted/10 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold">Produtos com o motoboy</h3>
                <p className="text-xs text-muted-foreground">
                  Ex.: 3x Game Stick, 1x N11 Pro · Prata, 1x N11 Pro · Preto.
                </p>
              </div>
              {editingInventory && (
                <Button size="sm" variant="ghost" onClick={resetInventoryForm}>
                  Novo lançamento
                </Button>
              )}
            </div>
            {inventoryDialogRows.length === 0 ? (
              <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                Nenhuma carga avulsa registrada.
              </div>
            ) : (
              <div className="grid gap-2 md:grid-cols-2">
                {inventoryDialogRows.map((item) => (
                  <div key={item.id} className="rounded-xl border bg-background/50 p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold">
                          <span className="text-primary">{item.quantity}x</span> {item.product_name}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {item.variant_label && (
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                              {item.variant_label}
                            </span>
                          )}
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                            {item.category || "Sem categoria"}
                          </span>
                        </div>
                        <div className="mt-2 text-xs text-muted-foreground">
                          {brl(item.sale_value)} em mercadoria · atualizado{" "}
                          {new Date(item.updated_at).toLocaleString("pt-BR")}
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" onClick={() => editInventoryItem(item)}>
                        <Pencil className="mr-1 h-3.5 w-3.5" /> Editar
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={inventorySaving}
                        onClick={() => decreaseOne(item)}
                      >
                        <Minus className="mr-1 h-3.5 w-3.5" /> Baixar 1
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={inventorySaving}
                        onClick={() => returnAll(item)}
                      >
                        <Undo2 className="mr-1 h-3.5 w-3.5" /> Devolver tudo
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border p-4">
            <div className="mb-4">
              <h3 className="font-semibold">
                {editingInventory ? "Editar quantidade" : "Adicionar produto à carga"}
              </h3>
              <p className="text-xs text-muted-foreground">
                Use a variação para diferenciar cor/modelo, por exemplo: Prata, Preto, 46mm.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <Label>Produto *</Label>
                <Select
                  value={inventoryForm.productId}
                  disabled={!!editingInventory}
                  onValueChange={(value) => setInventoryForm((f) => ({ ...f, productId: value }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione do estoque" />
                  </SelectTrigger>
                  <SelectContent>
                    {state.products.map((product) => (
                      <SelectItem key={product.id} value={product.id}>
                        {product.name} · {product.category || "Sem categoria"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Cor / variação</Label>
                <Input
                  disabled={!!editingInventory}
                  value={inventoryForm.variantLabel}
                  onChange={(e) =>
                    setInventoryForm((f) => ({ ...f, variantLabel: e.target.value }))
                  }
                  placeholder="Ex.: Prata, Preto, 46mm"
                />
              </div>
              <div>
                <Label>Quantidade total com o motoboy *</Label>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={inventoryForm.quantity}
                  onChange={(e) => setInventoryForm((f) => ({ ...f, quantity: e.target.value }))}
                />
              </div>
              <div>
                <Label>Motivo da movimentação</Label>
                <Select
                  value={inventoryForm.reason}
                  onValueChange={(value) =>
                    setInventoryForm((f) => ({ ...f, reason: value as InventoryReason }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(INVENTORY_REASON_LABELS) as InventoryReason[]).map((reason) => (
                      <SelectItem key={reason} value={reason}>
                        {INVENTORY_REASON_LABELS[reason]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="md:col-span-2">
                <Label>Observação</Label>
                <Input
                  value={inventoryForm.notes}
                  onChange={(e) => setInventoryForm((f) => ({ ...f, notes: e.target.value }))}
                  placeholder="Ex.: deixou 10 unidades com o motoboy para entregas da noite"
                />
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={saveInventory} disabled={inventorySaving}>
                {inventorySaving ? (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-1 h-4 w-4" />
                )}
                {editingInventory ? "Salvar quantidade" : "Adicionar à carga"}
              </Button>
              {editingInventory && (
                <Button variant="outline" onClick={resetInventoryForm}>
                  Cancelar edição
                </Button>
              )}
            </div>
            <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
              Este controle registra{" "}
              <b className="text-foreground">os produtos extras que estão com o motoboy</b>. Quando
              um pedido do mesmo produto for atribuído a ele, a quantidade é abatida
              automaticamente desta carga móvel. Se o pedido for retirado ou transferido antes da
              entrega, a unidade volta para a carga.
            </div>
          </section>

          <section className="rounded-2xl border p-4">
            <h3 className="mb-3 font-semibold">Últimas movimentações da carga</h3>
            {inventoryMovements.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma movimentação registrada ainda.
              </p>
            ) : (
              <div className="space-y-2">
                {inventoryMovements.slice(0, 15).map((movement) => (
                  <div
                    key={movement.id}
                    className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm"
                  >
                    <div>
                      <div className="font-medium">
                        {movement.quantity_delta > 0 ? "+" : ""}
                        {movement.quantity_delta} · {movement.product_name}
                        {movement.variant_label ? ` · ${movement.variant_label}` : ""}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {INVENTORY_MOVEMENT_LABELS[movement.movement_type] || movement.movement_type}
                        {movement.notes ? ` · ${movement.notes}` : ""}
                      </div>
                    </div>
                    <div className="whitespace-nowrap text-xs text-muted-foreground">
                      {new Date(movement.created_at).toLocaleString("pt-BR")}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detailCourier} onOpenChange={(value) => !value && setDetailCourier(null)}>
        <DialogContent className="max-h-[90vh] max-w-5xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Bike className="h-5 w-5 text-primary" /> {detailCourier?.name}
            </DialogTitle>
            <DialogDescription>
              Carga atual e histórico operacional de {periodLabel.toLowerCase()}.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border p-3">
              <Package className="mb-2 h-4 w-4 text-primary" />
              <div className="text-xl font-bold">{activeDetailOrders.length}</div>
              <div className="text-xs text-muted-foreground">pedidos em posse</div>
            </div>
            <div className="rounded-xl border p-3">
              <Boxes className="mb-2 h-4 w-4 text-primary" />
              <div className="text-xl font-bold">
                {detailInventory.reduce((sum, item) => sum + Number(item.quantity), 0)}
              </div>
              <div className="text-xs text-muted-foreground">estoque móvel</div>
            </div>
            <div className="rounded-xl border p-3">
              <CheckCircle2 className="mb-2 h-4 w-4 text-primary" />
              <div className="text-xl font-bold">{modalDeliveredOrders.length}</div>
              <div className="text-xs text-muted-foreground">atendimentos concluídos</div>
            </div>
            <div className="rounded-xl border p-3">
              <WalletCards className="mb-2 h-4 w-4 text-primary" />
              <div className="text-base font-bold">
                {brl(
                  modalDeliveredOrders.reduce(
                    (sum: number, delivery: any) => sum + Number(delivery.order?.total || 0),
                    0,
                  ),
                )}
              </div>
              <div className="text-xs text-muted-foreground">valor das entregas</div>
            </div>
          </div>

          <Tabs defaultValue="current" className="mt-2">
            <TabsList className="grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4">
              <TabsTrigger value="current" className="gap-1.5">
                <Package className="h-4 w-4" /> Carga atual
              </TabsTrigger>
              <TabsTrigger value="deliveries" className="gap-1.5">
                <CheckCircle2 className="h-4 w-4" /> Concluídos
              </TabsTrigger>
              <TabsTrigger value="failed" className="gap-1.5">
                <AlertTriangle className="h-4 w-4" /> Não realizados
              </TabsTrigger>
              <TabsTrigger value="timeline" className="gap-1.5">
                <History className="h-4 w-4" /> Histórico
              </TabsTrigger>
            </TabsList>

            <TabsContent value="current" className="space-y-5 pt-3">
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">Estoque móvel / produtos extras</h3>
                    <p className="text-xs text-muted-foreground">
                      Ao atribuir um pedido do mesmo produto, a quantidade é abatida automaticamente.
                    </p>
                  </div>
                  {detailCourier && (
                    <Button size="sm" onClick={() => openInventory(detailCourier)}>
                      <Boxes className="mr-1 h-4 w-4" /> Gerenciar
                    </Button>
                  )}
                </div>
                {detailInventory.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
                    Nenhum produto avulso com este motoboy.
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {detailInventory.map((item) => (
                      <div key={item.id} className="rounded-lg border p-3 text-sm">
                        <div className="font-semibold">
                          <span className="text-primary">{item.quantity}x</span> {item.product_name}
                        </div>
                        <div className="mt-1 flex gap-1.5">
                          {item.variant_label && (
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary">
                              {item.variant_label}
                            </span>
                          )}
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                            {item.category || "Sem categoria"}
                          </span>
                        </div>
                        <div className="mt-2 text-xs text-muted-foreground">
                          {brl(item.sale_value)} em mercadoria
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 font-semibold">Produtos vinculados a pedidos em posse</h3>
                {(detail?.products || []).length === 0 ? (
                  <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
                    Nenhum produto de pedido em posse deste motoboy.
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(detail?.products || []).map((product: any) => (
                      <div key={product.name} className="rounded-lg border p-3 text-sm">
                        <Package className="mr-2 inline h-4 w-4 text-primary" />
                        {product.name} — <b>{product.quantity} un.</b>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="mb-2 font-semibold">Pedidos em posse</h3>
                {activeDetailOrders.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">
                    Nenhum pedido está atualmente em posse deste motoboy.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {activeDetailOrders.map((delivery: any) => (
                      <div key={delivery.id} className="rounded-xl border p-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <b>Pedido #{String(delivery.order.id).slice(0, 8)}</b>
                          <span className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">
                            {statusLabel(delivery.status)}
                          </span>
                        </div>
                        <div className="mt-1 font-medium">{delivery.order.customer}</div>
                        <div className="text-muted-foreground">
                          {(delivery.order.items || [])
                            .map((item: any) => `${item.qty ?? item.quantity ?? 0}x ${item.name}`)
                            .join(", ")}
                        </div>
                        <div className="mt-1">
                          {delivery.order.district} · {brl(Number(delivery.order.total))}
                        </div>
                        <div className="mt-1 font-medium text-primary">
                          Pagamento: {formatPaymentBreakdown(delivery.order)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>

            <TabsContent value="deliveries" className="pt-3">
              <div className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
                <CalendarDays className="h-4 w-4 text-primary" /> Atendimentos concluídos em{" "}
                <b className="text-foreground">{periodLabel}</b>
              </div>
              {modalDeliveredOrders.length === 0 ? (
                <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  Nenhum atendimento concluído neste período.
                </div>
              ) : (
                <div className="space-y-2">
                  {modalDeliveredOrders.map((delivery: any) => {
                    const operation = delivery.operation_type || "delivery";
                    const isExchange = operation === "exchange";
                    const isReturn = operation === "return";
                    const operationLabel = isExchange ? "Troca" : isReturn ? "Devolução" : "Entrega";

                    return (
                      <div key={delivery.id} className="rounded-xl border p-3 text-sm">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <b>{operation === "delivery" ? "Pedido" : "Pós-venda"} #{String(delivery.order.id).slice(0, 8)}</b>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  isExchange
                                    ? "bg-violet-500/10 text-violet-400"
                                    : isReturn
                                      ? "bg-orange-500/10 text-orange-500"
                                      : "bg-primary/10 text-primary"
                                }`}
                              >
                                {operationLabel}
                              </span>
                            </div>
                            <div className="mt-1 font-medium">{delivery.order.customer}</div>
                            <div className="text-muted-foreground">
                              {(delivery.order.items || [])
                                .map((item: any) => `${item.qty ?? item.quantity ?? 0}x ${item.name}`)
                                .join(", ")}
                            </div>
                            <div className="mt-1">
                              {delivery.order.district}
                              {operation === "delivery" ? ` · ${brl(Number(delivery.order.total))}` : ""}
                            </div>
                            {operation === "delivery" && (
                              <div className="mt-1 font-medium text-primary">
                                Pagamento: {formatPaymentBreakdown(paymentRecordForDelivery(delivery))}
                              </div>
                            )}
                            {isExchange && delivery.return_info?.new_product_name && (
                              <div className="mt-1 text-xs text-violet-400">
                                Entregou: {delivery.return_info.quantity || 1}x {delivery.return_info.new_product_name}
                              </div>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground sm:text-right">
                            <div className={`font-medium ${isExchange ? "text-violet-400" : isReturn ? "text-orange-500" : "text-primary"}`}>
                              {operationLabel} concluída
                            </div>
                            {delivery.completed_at
                              ? new Date(delivery.completed_at).toLocaleString("pt-BR")
                              : "Horário não informado"}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </TabsContent>

            <TabsContent value="failed" className="pt-3">
              <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <AlertTriangle className="h-4 w-4 text-destructive" />
                  Atendimentos não realizados em <b className="text-foreground">{periodLabel}</b>
                </div>
                <span className="text-xs font-medium text-destructive">
                  {detailHistory?.failedOrders?.length ?? 0} atendimento(s)
                </span>
              </div>
              {(detailHistory?.failedOrders?.length ?? 0) === 0 ? (
                <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  Nenhum atendimento não realizado neste período.
                </div>
              ) : (
                <div className="space-y-3">
                  {(detailHistory?.failedOrders || []).map((failure: any) => (
                    <div
                      key={`${failure.id}-${failure.order?.id || failure.order_id}`}
                      className="rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <b>
                              Pedido #
                              {String(failure.order?.id || failure.order_id || "").slice(0, 8)}
                            </b>
                            {failure.canReassign && (
                              <span className="rounded-full border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 text-[10px] font-semibold text-orange-600 dark:text-orange-400">
                                Aguardando nova atribuição
                              </span>
                            )}
                          </div>
                          <div className="mt-2 text-base font-semibold">
                            {failure.order?.customer || "Cliente não informado"}
                          </div>
                          {failure.order?.phone && (
                            <div className="mt-1 text-muted-foreground">
                              Telefone: {failure.order.phone}
                            </div>
                          )}
                          {(failure.order?.address ||
                            failure.order?.district ||
                            failure.order?.city) && (
                            <div className="mt-1 text-muted-foreground">
                              {[
                                failure.order?.address,
                                failure.order?.district,
                                failure.order?.city,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          )}
                          {(failure.order?.items || []).length > 0 && (
                            <div className="mt-2 text-muted-foreground">
                              {(failure.order.items || [])
                                .map(
                                  (item: any) => `${item.qty ?? item.quantity ?? 0}x ${item.name}`,
                                )
                                .join(", ")}
                            </div>
                          )}
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                            {Number(failure.order?.total || 0) > 0 && (
                              <span>
                                <b>Valor:</b> {brl(Number(failure.order.total))}
                              </span>
                            )}
                            {failure.order?.payment && (
                              <span>
                                <b>Pagamento:</b> {failure.order.payment}
                              </span>
                            )}
                          </div>
                          <div className="mt-3 rounded-lg border border-destructive/20 bg-background/50 p-2.5">
                            <span className="font-semibold text-destructive">Motivo:</span>{" "}
                            {failure.reason || "Não entregue"}
                          </div>
                        </div>
                        <div className="shrink-0 text-xs text-muted-foreground sm:text-right">
                          <div className="font-medium text-destructive">Não entregue</div>
                          {failure.created_at
                            ? new Date(failure.created_at).toLocaleString("pt-BR")
                            : "Horário não informado"}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value="timeline" className="pt-3">
              {modalEvents.length === 0 ? (
                <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
                  Nenhum evento operacional neste período.
                </div>
              ) : (
                <div className="space-y-2">
                  {modalEvents.map((event: any) => (
                    <div key={event.id} className="flex gap-3 rounded-xl border p-3 text-sm">
                      <div className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-primary" />
                      <div>
                        <div className="font-medium">
                          {EVENT_LABELS[event.event_type] || event.event_type}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {new Date(event.created_at).toLocaleString("pt-BR")}
                          {event.order_id ? ` · Pedido #${String(event.order_id).slice(0, 8)}` : ""}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>
          </Tabs>

          {detailHistory && (
            <div className="mt-2 rounded-xl border bg-muted/20 p-3 text-xs text-muted-foreground">
              Os indicadores do período são calculados a partir das entregas e eventos reais
              registrados na Zappfy.
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
