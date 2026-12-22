import { readDeliveryConfig, type DeliveryConfig } from "@/lib/segment-operations";
import { isBusinessSegment, readBusinessSegment, type BusinessSegment } from "@/lib/business-segments";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { User } from "@supabase/supabase-js";
import { toast } from "sonner";
import { dateOnlyToLocalDate } from "@/lib/format";
import { lookupStoreAccess, recoverVerifiedAccess, selectAccessibleStore, type StoreAccess, type VerifiedStoreAccess } from "@/lib/store-access";
export type { StoreAccess } from "@/lib/store-access";

export type Product = {
  id: string;
  name: string;
  category: string;
  cost: number;
  price: number;
  stock: number;
  minStock: number;
  description?: string;
  imageUrl?: string;
  addonIds?: string[];
};

export type OrderStatus =
  | "aguardando"
  | "pago"
  | "separando"
  | "entrega"
  | "entregue"
  | "cancelado";

export type PaymentMethod = "pix" | "cartao" | "debito" | "dinheiro";

export type OrderItem = { productId: string; name: string; qty: number; price: number; cost: number; cpf?: string; email?: string };

export type Order = {
  id: string;
  customer: string;
  phone: string;
  address: string;
  district: string;
  city: string;
  items: OrderItem[];
  total: number;
  payment: PaymentMethod;
  status: OrderStatus;
  notes?: string;
  date: string;
};

export type ExpenseCategory =
  | "ads"
  | "mercadorias"
  | "motoboy"
  | "embalagens"
  | "internet"
  | "energia"
  | "aluguel"
  | "funcionarios"
  | "retirada"
  | "outros";

export type ExpenseProfitScope = "day" | "month";

export type Expense = {
  id: string;
  description: string;
  category: ExpenseCategory;
  amount: number;
  date: string;
  profitScope: ExpenseProfitScope;
};

export type AdEntry = {
  id: string;
  date: string;
  invested: number;
  purchases: number;
  revenue: number;
};

export type ShippingOption = { id: string; label: string; price: number; icon?: string };

export type Settings = {
  businessSegment?: BusinessSegment | null;
  deliveryConfig?: DeliveryConfig;
  deliveryOpen?: boolean;
  storeName: string;
  whatsapp: string;
  pixKey: string;
  address: string;
  deliveryFee: number;
  deliveryLabel: string;
  monthlyRevenueGoal: number;
  monthlyProfitGoal: number;
  checkoutLogoUrl: string;
  checkoutBgColor: string;
  checkoutTheme: "dark" | "light";
  checkoutTextColor: string;
  checkoutCardColor: string;
  checkoutNeonColor: string;
  checkoutButtonLabel: string;
  checkoutButtonColor: string;
  checkoutHeaderBgColor: string;
  checkoutSecureLabel: string;
  checkoutStep1ButtonLabel: string;
  checkoutStep2ButtonLabel: string;
  checkoutStep3ButtonLabel: string;
  checkoutStepButtonColor: string;
  checkoutStepButtonTextColor: string;
  shippingOptions: ShippingOption[];
  checkoutFooterEnabled: boolean;
  checkoutFooterBrand: string;
  checkoutFooterCopyright: string;
  checkoutFooterEmail: string;
  checkoutFooterPayments: string;
  checkoutSecureColor: string;
  checkoutLogoSize: number;
  checkoutFooterBgColor: string;
  checkoutLogoAlign: "left" | "center";
  checkoutStep1Title: string;
  checkoutStep2Title: string;
  checkoutStep3Title: string;
  checkoutFooterCardsImageUrl: string;
  checkoutFooterShowCardsImage: boolean;
  checkoutFooterCardsImageHeight: number;
  checkoutFooterWhatsapp: string;
  checkoutFooterCnpj: string;
  checkoutFooterShowCnpj: boolean;
  checkoutFooterShowEmail: boolean;
  checkoutFooterShowWhatsapp: boolean;
  motoboyMessageTemplate: string;
  deliveryMessageTemplate: string;
  customerTrackingMessageTemplate: string;
  motoboyFee: number;
  taxPct: number;
  cardFeePct: number;
  platformFeePct: number;
  adsTaxPct: number;
  otherFeesPct: number;
  cardMachineFees: Record<string, Record<number, number>>;
  cardFeeMode: "absorb" | "passthrough";
  slug: string;
};


export type StockMovement = {
  id: string;
  productId: string | null;
  productName: string;
  purchaseOrderId: string | null;
  /** compra = entrada (saída de caixa) | estorno = cancelamento da compra | ajuste = correção manual */
  type: "compra" | "estorno" | "ajuste";
  /** quantidade movimentada (positiva na compra, negativa no estorno) */
  quantity: number;
  unitCost: number;
  /** impacto no caixa: positivo = saída de caixa; negativo = devolução ao caixa */
  total: number;
  supplierName: string;
  paymentMethod: string;
  notes: string;
  occurredAt: string;
};

export type StockPurchaseInput = {
  productId: string | null;
  productName: string;
  quantity: number;
  unitCost: number;
  supplierId?: string | null;
  supplierName?: string;
  paymentMethod?: string;
  notes?: string;
  occurredAt?: string;
};

type State = {
  products: Product[];
  orders: Order[];
  expenses: Expense[];
  ads: AdEntry[];
  stockMovements: StockMovement[];
  settings: Settings;
};

export const DEFAULT_MOTOBOY_TEMPLATE = `🛵 *NOVA ENTREGA*\n\n👤 *Cliente:* {cliente}\n📦 *Produto:* {produto}\n📍 *Endereço:* {endereco}\n🗺️ *Localização:* {mapa}\n📱 *Telefone:* {telefone}\n\n💰 *Pagamento:* {pagamento}\n💵 *Total:* {total}`;
export const DEFAULT_DELIVERY_TEMPLATE = `Oba! 🎉 Seu pedido{produto} acabou de sair para entrega!\n\nOlá *{cliente}*, tudo bem? Em instantes você o receberá no endereço:\n{endereco}\n\nQualquer dúvida é só chamar por aqui. 🛵\n— {loja}`;

const emptySettings: Settings = {
  storeName: "Minha Loja",
  whatsapp: "",
  pixKey: "",
  address: "",
  deliveryFee: 19.90,
  deliveryLabel: "Entrega",
  monthlyRevenueGoal: 0,
  monthlyProfitGoal: 0,
  checkoutLogoUrl: "",
  checkoutBgColor: "#0a0a0a",
  checkoutTheme: "dark",
  checkoutTextColor: "#f8fafc",
  checkoutCardColor: "#111111",
  checkoutNeonColor: "#a855f7",
  checkoutButtonLabel: "Enviar pedido pelo WhatsApp",
  checkoutButtonColor: "#a855f7",
  checkoutHeaderBgColor: "#0a0a0a",
  checkoutSecureLabel: "Checkout seguro",
  checkoutStep1ButtonLabel: "Continuar",
  checkoutStep2ButtonLabel: "Calcular frete",
  checkoutStep3ButtonLabel: "Ir para pagamento",
  checkoutStepButtonColor: "#a855f7",
  checkoutStepButtonTextColor: "#ffffff",
  shippingOptions: [
    { id: "motoboy", label: "Motoboy", price: 19.9, icon: "motorcycle" },
    { id: "pac", label: "Correios PAC", price: 24.9, icon: "truck" },
    { id: "sedex", label: "Correios SEDEX", price: 34.9, icon: "rocket" },
  ],
  checkoutFooterEnabled: true,
  checkoutFooterBrand: "",
  checkoutFooterCopyright: "",
  checkoutFooterEmail: "",
  checkoutFooterPayments: "pix,visa,mastercard,elo,amex,hipercard",
  checkoutSecureColor: "#a855f7",
  checkoutLogoSize: 40,
  checkoutFooterBgColor: "#0a0a0a",
  checkoutLogoAlign: "left",
  checkoutStep1Title: "Dados pessoais",
  checkoutStep2Title: "Entrega",
  checkoutStep3Title: "Pagamento",
  checkoutFooterCardsImageUrl: "",
  checkoutFooterShowCardsImage: true,
  checkoutFooterCardsImageHeight: 40,
  checkoutFooterWhatsapp: "",
  checkoutFooterCnpj: "",
  checkoutFooterShowCnpj: true,
  checkoutFooterShowEmail: true,
  checkoutFooterShowWhatsapp: true,
  motoboyMessageTemplate: DEFAULT_MOTOBOY_TEMPLATE,
  deliveryMessageTemplate: DEFAULT_DELIVERY_TEMPLATE,
  customerTrackingMessageTemplate: "",
  motoboyFee: 0,
  taxPct: 0,
  cardFeePct: 0,
  platformFeePct: 0,
  adsTaxPct: 0,
  otherFeesPct: 0,
  cardMachineFees: {},
  cardFeeMode: "passthrough",
  slug: "",
};

const emptyState: State = { products: [], orders: [], expenses: [], ads: [], stockMovements: [], settings: emptySettings };

// ---------- Seed data (for new accounts / reset) ----------
const today = new Date();
const isoDaysAgo = (n: number) => {
  const d = new Date(today);
  d.setDate(d.getDate() - n);
  return d.toISOString();
};
const isoMonthsAgo = (n: number) => new Date(today.getFullYear(), today.getMonth() - n, 1).toISOString();

const seedProductsData: Omit<Product, "id">[] = [
  { name: "Smartwatch Ultra Série 11", category: "Wearables", cost: 85, price: 199, stock: 24, minStock: 5, description: "Tela AMOLED, GPS, várias pulseiras." },
  { name: "Game Stick X3 Pro", category: "Games", cost: 60, price: 159, stock: 18, minStock: 4, description: "Mais de 10mil jogos retrô, 2 controles." },
  { name: "Projetor HY300", category: "Áudio & Vídeo", cost: 290, price: 599, stock: 9, minStock: 3, description: 'Wi-Fi, Android, projeção até 200".' },
  { name: "Fone Bluetooth Pro", category: "Áudio", cost: 35, price: 99, stock: 42, minStock: 10, description: "ANC, bateria 30h, case carregador." },
  { name: "Carregador Turbo 30W", category: "Acessórios", cost: 18, price: 59, stock: 60, minStock: 15, description: "USB-C PD + USB-A QC3.0." },
  { name: "Capinha Premium iPhone", category: "Acessórios", cost: 9, price: 39, stock: 120, minStock: 30, description: "Silicone líquido, várias cores." },
];

const customers = [
  ["João Silva", "(81) 99999-1111", "Rua das Flores, 123", "Boa Viagem", "Recife"],
  ["Maria Souza", "(81) 99988-2222", "Av. Caxangá, 4500", "Várzea", "Recife"],
  ["Pedro Lima", "(81) 99977-3333", "Rua do Sol, 78", "Casa Forte", "Recife"],
  ["Ana Costa", "(81) 99966-4444", "Rua Real, 220", "Madalena", "Recife"],
  ["Carlos Dias", "(81) 99955-5555", "Av. Boa Viagem, 1010", "Boa Viagem", "Recife"],
  ["Juliana Reis", "(81) 99944-6666", "Rua da Aurora, 305", "Santo Amaro", "Recife"],
  ["Rafael Mota", "(81) 99933-7777", "Rua Padre Carapuceiro, 88", "Boa Viagem", "Recife"],
  ["Patrícia Alves", "(81) 99922-8888", "Av. Conde da Boa Vista, 12", "Boa Vista", "Recife"],
];
const seedStatuses: OrderStatus[] = ["aguardando", "pago", "separando", "entrega", "entregue", "entregue", "entregue", "cancelado"];
const seedPayments: PaymentMethod[] = ["pix", "pix", "cartao", "dinheiro"];

const seedExpensesData: Omit<Expense, "id">[] = [
  { description: "Facebook Ads — Campanha Smartwatch", category: "ads", amount: 850, date: isoDaysAgo(3), profitScope: "day" },
  { description: "Motoboy semana 1", category: "motoboy", amount: 420, date: isoDaysAgo(7), profitScope: "day" },
  { description: "Embalagens e sacolas", category: "embalagens", amount: 180, date: isoDaysAgo(10), profitScope: "day" },
  { description: "Internet fibra", category: "internet", amount: 120, date: isoDaysAgo(12), profitScope: "month" },
  { description: "Energia elétrica", category: "energia", amount: 230, date: isoDaysAgo(15), profitScope: "month" },
  { description: "Aluguel galpão", category: "aluguel", amount: 1800, date: isoDaysAgo(20), profitScope: "month" },
  { description: "Salário ajudante", category: "funcionarios", amount: 1500, date: isoDaysAgo(22), profitScope: "month" },
  { description: "Retirada pessoal", category: "retirada", amount: 1200, date: isoDaysAgo(25), profitScope: "month" },
  { description: "Reposição estoque fones", category: "mercadorias", amount: 980, date: isoDaysAgo(28), profitScope: "day" },
];

// ---------- Mappers ----------
const toProduct = (r: any): Product => ({
  id: r.id, name: r.name, category: r.category ?? "", cost: Number(r.cost), price: Number(r.price),
  stock: r.stock, minStock: r.min_stock, description: r.description ?? undefined,
  imageUrl: r.image_url ?? undefined,
});
const fromProduct = (p: Omit<Product, "id">) => ({
  name: p.name, category: p.category, cost: p.cost, price: p.price,
  stock: p.stock, min_stock: p.minStock, description: p.description ?? null,
  image_url: p.imageUrl ?? null,
});
const toOrder = (r: any): Order => ({
  id: r.id, customer: r.customer, phone: r.phone ?? "", address: r.address ?? "",
  district: r.district ?? "", city: r.city ?? "", items: (r.items ?? []) as OrderItem[],
  total: Number(r.total), payment: r.payment as PaymentMethod, status: r.status as OrderStatus,
  notes: r.notes ?? undefined, date: r.date,
});
const fromOrder = (o: Omit<Order, "id">) => ({
  customer: o.customer, phone: o.phone, address: o.address, district: o.district, city: o.city,
  items: o.items as any, total: Math.round((Number(o.total) || 0) * 100) / 100, payment: o.payment, status: o.status,
  notes: o.notes ?? null, date: o.date,
});
const toExpense = (r: any): Expense => ({
  id: r.id,
  description: r.description,
  category: r.category as ExpenseCategory,
  amount: Number(r.amount),
  date: r.date,
  profitScope: (r.profit_scope === "month" ? "month" : "day") as ExpenseProfitScope,
});
const fromExpense = (e: Omit<Expense, "id">) => ({
  description: e.description,
  category: e.category,
  amount: e.amount,
  date: e.date,
  profit_scope: e.profitScope,
});
const toAd = (r: any): AdEntry => ({
  id: r.id, date: r.date, invested: Number(r.invested), purchases: r.purchases, revenue: Number(r.revenue),
});
const toMovement = (r: any): StockMovement => ({
  id: r.id,
  productId: r.product_id ?? null,
  productName: r.product_name ?? "",
  purchaseOrderId: r.purchase_order_id ?? null,
  type: (r.type ?? "compra") as StockMovement["type"],
  quantity: Number(r.quantity) || 0,
  unitCost: Number(r.unit_cost) || 0,
  total: Number(r.total) || 0,
  supplierName: r.supplier_name ?? "",
  paymentMethod: r.payment_method ?? "",
  notes: r.notes ?? "",
  occurredAt: r.occurred_at ?? r.created_at,
});


const toSettings = (r: any): Settings => ({
  businessSegment: readBusinessSegment(r.business_segment),
  deliveryConfig:readDeliveryConfig(r.delivery_config),
  storeName: r.store_name, whatsapp: r.whatsapp ?? "", pixKey: r.pix_key ?? "",
  address: r.address ?? "", deliveryFee: Number(r.delivery_fee),
  deliveryLabel: r.delivery_label ?? "Entrega",
  monthlyRevenueGoal: Number(r.monthly_revenue_goal), monthlyProfitGoal: Number(r.monthly_profit_goal),
  checkoutLogoUrl: r.checkout_logo_url ?? "",
  checkoutBgColor: r.checkout_bg_color ?? "#0a0a0a",
  checkoutTheme: (r.checkout_theme as "dark" | "light") ?? "dark",
  checkoutTextColor: r.checkout_text_color ?? "#f8fafc",
  checkoutCardColor: r.checkout_card_color ?? "#111111",
  checkoutNeonColor: r.checkout_neon_color ?? "#a855f7",
  checkoutButtonLabel: r.checkout_button_label ?? "Enviar pedido pelo WhatsApp",
  checkoutButtonColor: r.checkout_button_color ?? "#a855f7",
  checkoutHeaderBgColor: r.checkout_header_bg_color ?? "#0a0a0a",
  checkoutSecureLabel: r.checkout_secure_label ?? "Checkout seguro",
  checkoutStep1ButtonLabel: r.checkout_step1_button_label ?? "Continuar",
  checkoutStep2ButtonLabel: r.checkout_step2_button_label ?? "Calcular frete",
  checkoutStep3ButtonLabel: r.checkout_step3_button_label ?? "Ir para pagamento",
  checkoutStepButtonColor: r.checkout_step_button_color ?? "#a855f7",
  checkoutStepButtonTextColor: r.checkout_step_button_text_color ?? "#ffffff",
  shippingOptions: Array.isArray(r.shipping_options) ? r.shipping_options as ShippingOption[] : [],
  checkoutFooterEnabled: r.checkout_footer_enabled ?? true,
  checkoutFooterBrand: r.checkout_footer_brand ?? "",
  checkoutFooterCopyright: r.checkout_footer_copyright ?? "",
  checkoutFooterEmail: r.checkout_footer_email ?? "",
  checkoutFooterPayments: r.checkout_footer_payments ?? "",
  checkoutSecureColor: r.checkout_secure_color ?? r.checkout_neon_color ?? "#a855f7",
  checkoutLogoSize: Number(r.checkout_logo_size ?? 40),
  checkoutFooterBgColor: r.checkout_footer_bg_color ?? r.checkout_header_bg_color ?? "#0a0a0a",
  checkoutLogoAlign: (r.checkout_logo_align as "left" | "center") ?? "left",
  checkoutStep1Title: r.checkout_step1_title ?? "Dados pessoais",
  checkoutStep2Title: r.checkout_step2_title ?? "Entrega",
  checkoutStep3Title: r.checkout_step3_title ?? "Pagamento",
  checkoutFooterCardsImageUrl: r.checkout_footer_cards_image_url ?? "",
  checkoutFooterShowCardsImage: r.checkout_footer_show_cards_image ?? true,
  checkoutFooterCardsImageHeight: Number(r.checkout_footer_cards_image_height ?? 40),
  checkoutFooterWhatsapp: r.checkout_footer_whatsapp ?? "",
  checkoutFooterCnpj: r.checkout_footer_cnpj ?? "",
  checkoutFooterShowCnpj: r.checkout_footer_show_cnpj ?? true,
  checkoutFooterShowEmail: r.checkout_footer_show_email ?? true,
  checkoutFooterShowWhatsapp: r.checkout_footer_show_whatsapp ?? true,
  motoboyMessageTemplate: r.motoboy_message_template ?? emptySettings.motoboyMessageTemplate,
  deliveryMessageTemplate: r.delivery_message_template ?? emptySettings.deliveryMessageTemplate,
  customerTrackingMessageTemplate: r.customer_tracking_message_template ?? "",
  motoboyFee: Number(r.motoboy_fee ?? 0),
  taxPct: Number(r.tax_pct ?? 0),
  cardFeePct: Number(r.card_fee_pct ?? 0),
  platformFeePct: Number(r.platform_fee_pct ?? 0),
  adsTaxPct: Number(r.ads_tax_pct ?? 0),
  otherFeesPct: Number(r.other_fees_pct ?? 0),
  cardMachineFees: (r.card_machine_fees && typeof r.card_machine_fees === "object") ? r.card_machine_fees as Record<string, Record<number, number>> : {},
  cardFeeMode: (r.card_fee_mode === "absorb" ? "absorb" : "passthrough"),
  slug: r.slug ?? "",
});


type AccessStatus = "loading" | "ready" | "unavailable" | "denied";

type Ctx = {
  state: State;
  loading: boolean;
  user: User | null;
  access: StoreAccess | null;
  accessStatus: AccessStatus;
  retryAccess: () => void;
  hasPermission: (permission: string) => boolean;
  addProduct: (p: Omit<Product, "id">) => Promise<void>;
  updateProduct: (id: string, p: Partial<Product>) => Promise<void>;
  bulkUpdateProducts: (
    ids: string[],
    action: "stock_add" | "stock_remove" | "price" | "cost",
    value: number,
  ) => Promise<boolean>;
  deleteProduct: (id: string) => Promise<void>;
  addOrder: (o: Omit<Order, "id">) => Promise<void>;
  updateOrder: (id: string, patch: Partial<Omit<Order, "id">>) => Promise<void>;
  updateOrderStatus: (id: string, status: OrderStatus) => Promise<void>;
  deleteOrder: (id: string) => Promise<void>;
  addExpense: (e: Omit<Expense, "id">) => Promise<void>;
  updateExpense: (id: string, e: Omit<Expense, "id">) => Promise<void>;
  deleteExpense: (id: string) => Promise<void>;
  addAd: (a: Omit<AdEntry, "id">) => Promise<void>;
  deleteAd: (id: string) => Promise<void>;
  /** Entrada de mercadoria: soma ao estoque, cria o pedido de compra e a movimentação (saída de caixa). */
  addStockPurchase: (input: StockPurchaseInput) => Promise<StockMovement | null>;
  /** Marca um pedido de compra existente como recebido: soma estoque e desconta do caixa (uma única vez). */
  receivePurchaseOrder: (po: StockPurchaseInput & { purchaseOrderId: string }) => Promise<void>;
  /** Estorna a compra vinculada a um pedido de reposição, se existir. */
  reversePurchaseOrder: (purchaseOrderId: string) => Promise<void>;
  /** Estorna uma compra: devolve o dinheiro ao caixa e remove as unidades do estoque. */
  reverseStockPurchase: (movementId: string) => Promise<void>;
  updateSettings: (s: Partial<Settings>) => Promise<void>;
  saveBusinessSegment: (segment: BusinessSegment) => Promise<boolean>;
  resetSeed: () => Promise<void>;
  signOut: () => Promise<void>;
};

const StoreContext = createContext<Ctx | null>(null);

async function seedForUser(userId: string) {
  const productsPayload = seedProductsData.map((p) => ({ user_id: userId, store_id: userId, ...fromProduct(p) }));
  const { data: insertedProducts, error: pErr } = await supabase.from("products").insert(productsPayload).select();
  if (pErr) throw pErr;

  const ordersPayload = Array.from({ length: 22 }).map((_, i) => {
    const p = insertedProducts![i % insertedProducts!.length];
    const qty = 1 + (i % 3);
    const c = customers[i % customers.length];
    return {
      user_id: userId,
      store_id: userId,
      customer: c[0], phone: c[1], address: c[2], district: c[3], city: c[4],
      items: [{ productId: p.id, name: p.name, qty, price: Number(p.price), cost: Number(p.cost) }] as any,
      total: qty * Number(p.price),
      payment: seedPayments[i % seedPayments.length],
      status: seedStatuses[i % seedStatuses.length],
      date: isoDaysAgo(Math.round(i * 1.3)),
    };
  });
  await supabase.from("orders").insert(ordersPayload);

  await supabase.from("expenses").insert(seedExpensesData.map((e) => ({ user_id: userId, store_id: userId, ...fromExpense(e) })));

  const adsPayload = Array.from({ length: 6 }).map((_, i) => {
    const invested = 700 + Math.round(Math.random() * 600);
    const purchases = 18 + Math.round(Math.random() * 22);
    return {
      user_id: userId, date: isoMonthsAgo(5 - i),
      invested, purchases, revenue: purchases * (150 + Math.round(Math.random() * 80)),
    };
  });
  await supabase.from("ads").insert(adsPayload);

  await supabase.from("settings").update({
    whatsapp: "5581999990000", pix_key: "techshop@recife.com",
    address: "Av. Conselheiro Aguiar, 1000 — Boa Viagem, Recife/PE",
    delivery_fee: 12, monthly_revenue_goal: 25000, monthly_profit_goal: 8000,
  }).eq("store_id", userId);
}

const ACTIVE_STORE_KEY = "zappfy.active_store_id";
function readActiveStoreId(): string | null {
  if (typeof window === "undefined") return null;
  try { return localStorage.getItem(ACTIVE_STORE_KEY); } catch { return null; }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>(emptyState);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [access, setAccess] = useState<StoreAccess | null>(null);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>("loading");
  const [activeStoreId, setActiveStoreId] = useState<string | null>(() => readActiveStoreId());
  const activeStoreIdRef = useRef<string | null>(activeStoreId);
  const verifiedAccess = useRef<VerifiedStoreAccess | null>(null);
  const authUserId = useRef<string | null>(null);
  const loadedFor = useRef<string | null>(null);
  const loadingFor = useRef<{ key: string } | null>(null);
  const loadSeq = useRef(0);
  const resolveSeq = useRef(0);

  const clearAccess = useCallback(() => {
    queryClient.removeQueries({ queryKey: ["operational"] });
    verifiedAccess.current = null;
    setAccess(null);
    setState(emptyState);
  }, [queryClient]);

  const resolveStoreId = useCallback(async (preferredStoreId: string | null) => {
    // A preferência pode pertencer a um login anterior. Valide-a na lista autenticada.
    const { data, error } = await (supabase as any).rpc("list_my_accessible_stores");
    if (error || !Array.isArray(data)) throw error ?? new Error("Lista de lojas indisponível");
    const selected = selectAccessibleStore(data as Array<{id:string;is_default?:boolean;is_owner?:boolean}>, preferredStoreId);
    return (selected?.id ?? null) as string | null;
  }, []);

  const loadAll = useCallback(async (userId: string, storeId: string | null) => {
    if (authUserId.current !== userId) return;
    const sid = storeId ?? userId;
    const seq = ++loadSeq.current;
    const previous = verifiedAccess.current;
    const isInitialLoad = !previous || previous.userId !== userId || previous.access.storeId !== sid;
    if (isInitialLoad) {
      clearAccess();
      setAccessStatus("loading");
      setLoading(true);
    }
    try {
      const result = await lookupStoreAccess(
        sid,
        () => (supabase as any).rpc("get_my_store_access", { _store_id: sid }),
        () => (supabase as any).rpc("list_my_accessible_stores"),
      );
      if (seq !== loadSeq.current || authUserId.current !== userId) return;

      if (result.status === "denied") {
        // Revogação real: não usar as permissões antigas.
        clearAccess();
        setAccessStatus("denied");
        return;
      }
      if (result.status === "unavailable") {
        // Falha temporária não equivale a perder acesso à loja.
        // Manter apenas o acesso recente e verificado DESSE login/loja
        // durante uma janela curta de recuperação; nunca conceder novos módulos.
        if (!recoverVerifiedAccess(verifiedAccess.current, userId, sid)) clearAccess();
        setAccessStatus("unavailable");
        return;
      }

      const nextAccess = result.access;
      const last = verifiedAccess.current?.access;
      if (last && ((last.isOwner && !nextAccess.isOwner) ||
          (!nextAccess.isOwner && last.permissions.some((permission) => !nextAccess.permissions.includes(permission))))) {
        queryClient.removeQueries({ queryKey: ["operational"] });
        setState(emptyState);
      }
      verifiedAccess.current = { userId, access: nextAccess, verifiedAt: Date.now() };
      setAccess(nextAccess);
      setAccessStatus("ready");

      if (!nextAccess.isOwner) {
        const { data: snapshot, error: snapshotError } = await (supabase as any).rpc("team_store_snapshot", {
          _store_id: sid,
        });
        if (snapshotError) throw snapshotError;
        if (seq !== loadSeq.current) return;

        setState({
          products: (snapshot?.products ?? []).map(toProduct),
          orders: (snapshot?.orders ?? []).map(toOrder),
          expenses: (snapshot?.expenses ?? []).map(toExpense),
          ads: (snapshot?.ads ?? []).map(toAd),
          stockMovements: (snapshot?.stock_movements ?? []).map(toMovement),
          settings: snapshot?.settings ? toSettings(snapshot.settings) : emptySettings,
        });
        return;
      }

      // Na aba Pedidos, mostrar os primeiros registros assim que chegam,
      // enquanto o snapshot completo ainda carrega. Isso evita a tela vazia
      // esperando produtos, financeiro e o histórico inteiro da loja.
      // A prévia é limitada, por loja e somente para proprietários;
      // o snapshot completo continua sendo a fonte final de todos os pedidos.
      let ownerLoadCompleted = false;
      if (isInitialLoad && typeof window !== "undefined" && (window.location.pathname === "/pedidos" || window.location.pathname === "/pedidos/")) {
        void (async () => {
          try {
            const { data, error } = await supabase
              .from("orders")
              .select("id,customer,phone,address,district,city,items,total,payment,status,notes,date")
              .eq("store_id", sid)
              .order("date", { ascending: false })
              .limit(60);
            if (error || !data || ownerLoadCompleted || seq !== loadSeq.current) return;
            setState((current) => ({ ...current, orders: data.map(toOrder) }));
          } catch (error) {
            console.warn("Prévia de pedidos indisponível; aguardando histórico completo.", error);
          }
        })();
      }

      // Snapshot autenticado da loja: uma requisição para todos os dados e,
      // ao contrário dos SELECTs REST, sem corte do histórico em 1.000 pedidos.
      const { data: ownerSnapshot, error: ownerSnapshotError } = await (supabase as any).rpc(
        "owner_store_snapshot",
        { _store_id: sid },
      );
      if (seq !== loadSeq.current) return;

      if (!ownerSnapshotError && ownerSnapshot && Array.isArray(ownerSnapshot.orders)) {
        ownerLoadCompleted = true;
        setState({
          products: (ownerSnapshot.products ?? []).map(toProduct),
          orders: (ownerSnapshot.orders ?? []).map(toOrder),
          expenses: (ownerSnapshot.expenses ?? []).map(toExpense),
          ads: (ownerSnapshot.ads ?? []).map(toAd),
          stockMovements: (ownerSnapshot.stock_movements ?? []).map(toMovement),
          settings: ownerSnapshot.settings ? toSettings(ownerSnapshot.settings) : emptySettings,
        });
        return;
      }
      if (ownerSnapshotError) {
        console.warn("Snapshot otimizado indisponível; usando leitura convencional.", ownerSnapshotError);
      }

      const [products, orders, expenses, ads, movements, settings] = await Promise.all([
        supabase
          .from("products")
          .select("id,name,category,cost,price,stock,min_stock,description,image_url")
          .eq("store_id", sid)
          .order("created_at", { ascending: false }),
        supabase
          .from("orders")
          .select("id,customer,phone,address,district,city,items,total,payment,status,notes,date")
          .eq("store_id", sid)
          .order("date", { ascending: false }),
        supabase
          .from("expenses")
          .select("id,description,category,amount,date,profit_scope")
          .eq("store_id", sid)
          .order("date", { ascending: false }),
        supabase
          .from("ads")
          .select("id,date,invested,purchases,revenue")
          .eq("user_id", nextAccess.ownerId || userId)
          .order("date", { ascending: true }),
        supabase
          .from("stock_movements")
          .select("id,product_id,product_name,purchase_order_id,type,quantity,unit_cost,total,supplier_name,payment_method,notes,occurred_at,created_at")
          .eq("store_id", sid)
          .order("occurred_at", { ascending: false }),
        supabase.from("settings").select("*").eq("store_id", sid).maybeSingle(),
      ]);

      if (seq !== loadSeq.current) return;

      ownerLoadCompleted = true;
      setState({
        products: (products.data ?? []).map(toProduct),
        orders: (orders.data ?? []).map(toOrder),
        expenses: (expenses.data ?? []).map(toExpense),
        ads: (ads.data ?? []).map(toAd),
        stockMovements: (movements.data ?? []).map(toMovement),
        settings: settings.data ? toSettings(settings.data) : emptySettings,
      });

    } catch (e: any) {
      if (seq === loadSeq.current) {
        console.error(e);
        toast.error("Erro ao carregar dados");
      }
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [clearAccess, queryClient]);

  const loadForUser = useCallback(async (userId: string, preferredStoreId: string | null, force = false) => {
    if (authUserId.current !== userId) return;
    const currentAccess = verifiedAccess.current;
    if (!force && preferredStoreId && currentAccess?.userId === userId && currentAccess.access.storeId === preferredStoreId && loadedFor.current === `${userId}:${preferredStoreId}`) return;
    const request = ++resolveSeq.current;
    let resolvedStoreId: string | null;
    try {
      resolvedStoreId = await resolveStoreId(preferredStoreId);
    } catch {
      if (request !== resolveSeq.current || authUserId.current !== userId) return;
      setAccessStatus("unavailable");
      setLoading(false);
      return;
    }
    if (request !== resolveSeq.current || authUserId.current !== userId) return;
    if (activeStoreIdRef.current !== resolvedStoreId) {
      activeStoreIdRef.current = resolvedStoreId;
      setActiveStoreId(resolvedStoreId);
    }
    try {
      if (resolvedStoreId) localStorage.setItem(ACTIVE_STORE_KEY, resolvedStoreId);
      else localStorage.removeItem(ACTIVE_STORE_KEY);
    } catch {}
    if (!resolvedStoreId) {
      loadSeq.current += 1;
      clearAccess();
      setAccessStatus("denied");
      setLoading(false);
      return;
    }

    const key = `${userId}:${resolvedStoreId ?? userId}`;
    if (loadingFor.current?.key === key || (!force && loadedFor.current === key)) return;
    const inFlight = { key };
    loadedFor.current = key;
    loadingFor.current = inFlight;
    try {
      await loadAll(userId, resolvedStoreId);
    } finally {
      if (loadingFor.current === inFlight) loadingFor.current = null;
    }
  }, [loadAll, resolveStoreId, clearAccess]);

  useEffect(() => {
    let mounted = true;
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const u = session?.user ?? null;
      const nextUserId = u?.id ?? null;
      if (authUserId.current !== nextUserId || event === "SIGNED_OUT") {
        // Invalida qualquer resposta pendente antes de trocar a identidade.
        authUserId.current = nextUserId;
        loadSeq.current += 1;
        resolveSeq.current += 1;
        loadedFor.current = null;
        loadingFor.current = null;
        clearAccess();
        setAccessStatus(nextUserId ? "loading" : "denied");
        setLoading(Boolean(nextUserId));
      }
      setUser(u);
      if (u && (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "USER_UPDATED")) {
        // Não iniciar outras requisições Supabase dentro do callback de auth:
        // ele pode executar enquanto a sessão está bloqueada para atualização.
        setTimeout(() => {
          if (mounted && authUserId.current === u.id) {
            void loadForUser(u.id, readActiveStoreId() ?? activeStoreIdRef.current, event === "USER_UPDATED");
          }
        }, 0);
      } else if (!u) {
        setLoading(false);
      }
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED" || event === "PASSWORD_RECOVERY") {
        const evMap = {
          SIGNED_IN: "signed_in",
          SIGNED_OUT: "signed_out",
          USER_UPDATED: "user_updated",
          PASSWORD_RECOVERY: "password_recovery",
        } as const;
        import("@/lib/access-log.functions").then(({ logAuthEvent }) => {
          logAuthEvent({
            data: {
              event: evMap[event as keyof typeof evMap],
              email: u?.email ?? undefined,
              user_id: u?.id ?? undefined,
            },
          }).catch(() => {});
        }).catch(() => {});
      }
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
      loadSeq.current += 1;
      resolveSeq.current += 1;
      loadedFor.current = null;
      loadingFor.current = null;
    };
  }, [clearAccess, loadForUser]);

  // Reage a troca de loja ativa (StoreSwitcher dispara CustomEvent)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onChange = (e: Event) => {
      const id = (e as CustomEvent).detail?.id ?? readActiveStoreId();
      if (activeStoreIdRef.current !== id) {
        loadSeq.current += 1;
        resolveSeq.current += 1;
        loadedFor.current = null;
        loadingFor.current = null;
        clearAccess();
        setAccessStatus("loading");
        setLoading(true);
        activeStoreIdRef.current = id;
        setActiveStoreId(id);
      }
      if (user && authUserId.current === user.id) void loadForUser(user.id, id, true);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ACTIVE_STORE_KEY) onChange(new CustomEvent("zappfy:active-store-change", { detail: { id: e.newValue } }));
    };
    window.addEventListener("zappfy:active-store-change", onChange as EventListener);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("zappfy:active-store-change", onChange as EventListener);
      window.removeEventListener("storage", onStorage);
    };
  }, [user, clearAccess, loadForUser]);

  // Realtime: novos pedidos do checkout público entram direto na dashboard
  useEffect(() => {
    if (!user || !access?.isOwner || access.storeId !== (activeStoreId ?? user.id)) return;
    const sid = activeStoreId ?? user.id;
    const channel = supabase
      .channel(`orders-${sid}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "orders", filter: `store_id=eq.${sid}` },
        (payload) => {
          const next = toOrder(payload.new);
          setState((s) =>
            s.orders.some((o) => o.id === next.id) ? s : { ...s, orders: [next, ...s.orders] },
          );
          // Pedido veio do checkout público: o RPC já abateu o estoque no banco.
          // Refaz a leitura dos produtos afetados para refletir o novo estoque na UI.
          (async () => {
            const ids = Array.from(new Set(next.items.map((i) => i.productId).filter(Boolean)));
            if (!ids.length) return;
            const { data } = await supabase.from("products").select("*").in("id", ids);
            if (!data) return;
            const updated = data.map(toProduct);
            setState((s) => ({
              ...s,
              products: s.products.map((p) => updated.find((u) => u.id === p.id) ?? p),
            }));
          })();
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "orders", filter: `store_id=eq.${sid}` },
        (payload) => {
          const next = toOrder(payload.new);
          setState((s) => ({ ...s, orders: s.orders.map((o) => (o.id === next.id ? next : o)) }));
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "orders", filter: `store_id=eq.${sid}` },
        (payload) => {
          const id = (payload.old as any)?.id;
          if (!id) return;
          setState((s) => ({ ...s, orders: s.orders.filter((o) => o.id !== id) }));
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "products", filter: `store_id=eq.${sid}` },
        (payload) => {
          const next = toProduct(payload.new);
          setState((s) => ({
            ...s,
            products: s.products.map((p) => (p.id === next.id ? next : p)),
          }));
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user, activeStoreId, access?.isOwner]);

  const retryAccess = useCallback(() => {
    const id = authUserId.current;
    if (id) void loadForUser(id, readActiveStoreId() ?? activeStoreIdRef.current, true);
  }, [loadForUser]);

  useEffect(() => {
    // Funcionários revalidam as permissões periodicamente, inclusive quando
    // a primeira leitura falhou. Falhas transitórias tentam novamente mais cedo.
    if (!user || (access?.isOwner && accessStatus === "ready")) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") retryAccess();
    }, accessStatus === "unavailable" ? 5000 : 30000);
    window.addEventListener("online", retryAccess);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", retryAccess);
    };
  }, [user?.id, access?.isOwner, accessStatus, retryAccess]);

  const value: Ctx = useMemo(() => ({
    state, loading, user, access, accessStatus, retryAccess,
    hasPermission(permission: string) {
      return Boolean(access?.isOwner || access?.permissions.includes(permission));
    },
    async addProduct(p) {
      if (!user) return;
      const sid = activeStoreId ?? user.id;
      const { data, error } = await supabase.from("products").insert({ user_id: user.id, store_id: sid, ...fromProduct(p) }).select().single();
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, products: [toProduct(data), ...s.products] }));
    },
    async updateProduct(id, p) {
      const patch: any = {};
      if (p.name !== undefined) patch.name = p.name;
      if (p.category !== undefined) patch.category = p.category;
      if (p.cost !== undefined) patch.cost = p.cost;
      if (p.price !== undefined) patch.price = p.price;
      if (p.stock !== undefined) patch.stock = p.stock;
      if (p.minStock !== undefined) patch.min_stock = p.minStock;
      if (p.description !== undefined) patch.description = p.description;
      if (p.imageUrl !== undefined) patch.image_url = p.imageUrl;
      const { data, error } = await supabase.from("products").update(patch).eq("id", id).select().single();
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, products: s.products.map((x) => x.id === id ? toProduct(data) : x) }));
    },
    async bulkUpdateProducts(ids, action, amount) {
      if (!user) return false;
      const sid = activeStoreId ?? user.id;

      const { data, error } = await (supabase as any).rpc("bulk_update_products", {
        _store_id: sid,
        _product_ids: ids,
        _action: action,
        _value: amount,
      });

      if (error) {
        toast.error(error.message || "Não foi possível atualizar os produtos");
        return false;
      }

      if (!data?.ok) {
        toast.error("Não foi possível atualizar os produtos");
        return false;
      }

      await loadAll(user.id, sid);
      return true;
    },
    async deleteProduct(id) {
      const { error } = await supabase.from("products").delete().eq("id", id);
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, products: s.products.filter((x) => x.id !== id) }));
    },
    async addOrder(o) {
      if (!user) return;
      const sid = activeStoreId ?? user.id;
      if (access && !access.isOwner) {
        if (!access.permissions.includes("orders")) {
          toast.error("Você não tem permissão para criar pedidos");
          return;
        }
        const { data, error } = await (supabase as any).rpc("team_create_order", {
          _store_id: sid,
          _order: fromOrder(o),
        });
        if (error) {
          toast.error(error.message || "Erro ao criar pedido");
          throw error;
        }
        setState((s) => ({ ...s, orders: [toOrder(data), ...s.orders] }));
        await loadAll(user.id, sid);
        return;
      }
      const { data, error } = await supabase.from("orders").insert({ user_id: user.id, store_id: sid, ...fromOrder(o) }).select().single();
      if (error) {
        toast.error(error.message || "Erro ao criar pedido");
        throw error;
      }
      // Baixa de estoque para cada item do pedido (ignora cancelado)
      if (o.status !== "cancelado") {
        const updatedProducts: Product[] = [];
        for (const it of o.items) {
          const prod = state.products.find((p) => p.id === it.productId);
          if (!prod) continue;
          const newStock = Math.max(0, prod.stock - it.qty);
          const { data: pd } = await supabase.from("products").update({ stock: newStock }).eq("id", it.productId).select().single();
          if (pd) updatedProducts.push(toProduct(pd));
        }
        setState((s) => ({
          ...s,
          orders: s.orders.some((o) => o.id === data.id)
            ? s.orders.map((o) => (o.id === data.id ? toOrder(data) : o))
            : [toOrder(data), ...s.orders],
          products: s.products.map((p) => updatedProducts.find((u) => u.id === p.id) ?? p),
        }));
      } else {
        setState((s) => ({
          ...s,
          orders: s.orders.some((o) => o.id === data.id)
            ? s.orders.map((o) => (o.id === data.id ? toOrder(data) : o))
            : [toOrder(data), ...s.orders],
        }));
      }
    },
    async updateOrder(id, patch) {
      const sid = activeStoreId ?? user?.id;
      if (access && !access.isOwner) {
        if (!sid || !access.permissions.includes("orders")) {
          toast.error("Você não tem permissão para editar pedidos");
          return;
        }
        const body: any = {};
        if (patch.customer !== undefined) body.customer = patch.customer;
        if (patch.phone !== undefined) body.phone = patch.phone;
        if (patch.address !== undefined) body.address = patch.address;
        if (patch.district !== undefined) body.district = patch.district;
        if (patch.city !== undefined) body.city = patch.city;
        if (patch.notes !== undefined) body.notes = patch.notes;
        if (patch.payment !== undefined) body.payment = patch.payment;
        if (patch.items !== undefined) body.items = patch.items;
        if (patch.total !== undefined) body.total = patch.total;
        if ((patch as any).date !== undefined) body.date = (patch as any).date;
        const { data, error } = await (supabase as any).rpc("team_update_order", {
          _store_id: sid,
          _order_id: id,
          _patch: body,
        });
        if (error) { toast.error(error.message); return; }
        setState((s) => ({ ...s, orders: s.orders.map((x) => x.id === id ? toOrder(data) : x) }));
        return;
      }
      const body: any = {};
      if (patch.customer !== undefined) body.customer = patch.customer;
      if (patch.phone !== undefined) body.phone = patch.phone;
      if (patch.address !== undefined) body.address = patch.address;
      if (patch.district !== undefined) body.district = patch.district;
      if (patch.city !== undefined) body.city = patch.city;
      if (patch.notes !== undefined) body.notes = patch.notes;
      if (patch.payment !== undefined) body.payment = patch.payment;
      if (patch.status !== undefined) body.status = patch.status;
      if (patch.items !== undefined) body.items = patch.items;
      if (patch.total !== undefined) body.total = patch.total;
      if ((patch as any).date !== undefined) body.date = (patch as any).date;
      const { data, error } = await supabase.from("orders").update(body).eq("id", id).select().single();
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, orders: s.orders.map((x) => x.id === id ? toOrder(data) : x) }));
    },
    async updateOrderStatus(id, status) {
      const sid = activeStoreId ?? user?.id;
      if (access && !access.isOwner) {
        if (!sid || !access.permissions.includes("orders")) {
          toast.error("Você não tem permissão para atualizar pedidos");
          return;
        }
        const { data, error } = await (supabase as any).rpc("team_update_order_status", {
          _store_id: sid,
          _order_id: id,
          _status: status,
        });
        if (error) { toast.error(error.message); return; }
        setState((s) => ({ ...s, orders: s.orders.map((x) => x.id === id ? toOrder(data) : x) }));
        await loadAll(user!.id, sid);
        return;
      }
      const prev = state.orders.find((o) => o.id === id);
      const { data, error } = await supabase.from("orders").update({ status }).eq("id", id).select().single();
      if (error) { toast.error(error.message); return; }
      // Ajusta o estoque quando o pedido é cancelado ou reativado
      const updatedProducts: Product[] = [];
      if (prev && prev.status !== "cancelado" && status === "cancelado") {
        // devolve o estoque
        for (const it of prev.items) {
          const prod = state.products.find((p) => p.id === it.productId);
          if (!prod) continue;
          const newStock = prod.stock + it.qty;
          const { data: pd } = await supabase.from("products").update({ stock: newStock }).eq("id", it.productId).select().single();
          if (pd) updatedProducts.push(toProduct(pd));
        }
      } else if (prev && prev.status === "cancelado" && status !== "cancelado") {
        // reabate do estoque
        for (const it of prev.items) {
          const prod = state.products.find((p) => p.id === it.productId);
          if (!prod) continue;
          const newStock = Math.max(0, prod.stock - it.qty);
          const { data: pd } = await supabase.from("products").update({ stock: newStock }).eq("id", it.productId).select().single();
          if (pd) updatedProducts.push(toProduct(pd));
        }
      }
      setState((s) => ({
        ...s,
        orders: s.orders.map((x) => x.id === id ? toOrder(data) : x),
        products: updatedProducts.length
          ? s.products.map((p) => updatedProducts.find((u) => u.id === p.id) ?? p)
          : s.products,
      }));
    },

    async deleteOrder(id) {
      const sid = activeStoreId ?? user?.id;
      if (access && !access.isOwner) {
        if (!sid || !access.permissions.includes("orders")) {
          toast.error("Você não tem permissão para excluir pedidos");
          return;
        }
        const { error } = await (supabase as any).rpc("team_delete_order", {
          _store_id: sid,
          _order_id: id,
        });
        if (error) { toast.error(error.message); return; }
        setState((s) => ({ ...s, orders: s.orders.filter((x) => x.id !== id) }));
        await loadAll(user!.id, sid);
        return;
      }
      const order = state.orders.find((o) => o.id === id);
      const { error } = await supabase.from("orders").delete().eq("id", id);
      if (error) { toast.error(error.message); return; }
      // Devolve o estoque se o pedido não estava cancelado
      const updatedProducts: Product[] = [];
      if (order && order.status !== "cancelado") {
        for (const it of order.items) {
          const prod = state.products.find((p) => p.id === it.productId);
          if (!prod) continue;
          const newStock = prod.stock + it.qty;
          const { data: pd } = await supabase.from("products").update({ stock: newStock }).eq("id", it.productId).select().single();
          if (pd) updatedProducts.push(toProduct(pd));
        }
      }
      setState((s) => ({
        ...s,
        orders: s.orders.filter((x) => x.id !== id),
        products: s.products.map((p) => updatedProducts.find((u) => u.id === p.id) ?? p),
      }));
    },
    async addExpense(e) {
      if (!user) return;
      const sid = activeStoreId ?? user.id;
      const { data, error } = await supabase
        .from("expenses")
        .insert({ user_id: user.id, store_id: sid, ...fromExpense(e) })
        .select("id,description,category,amount,date,profit_scope")
        .single();
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, expenses: [toExpense(data), ...s.expenses] }));
    },
    async updateExpense(id, e) {
      const sid = activeStoreId ?? user?.id;
      if (!sid) return;

      const { data, error } = await supabase
        .from("expenses")
        .update(fromExpense(e))
        .eq("id", id)
        .eq("store_id", sid)
        .select("id,description,category,amount,date,profit_scope")
        .single();

      if (error) {
        toast.error(error.message);
        return;
      }

      const savedExpense = toExpense(data);

      if (savedExpense.profitScope !== e.profitScope) {
        toast.error("A despesa foi salva, mas o tipo de impacto não foi confirmado. Atualize a página e tente novamente.");
        return;
      }

      setState((s) => ({
        ...s,
        expenses: s.expenses.map((item) => item.id === id ? savedExpense : item),
      }));
    },
    async deleteExpense(id) {
      const { error } = await supabase.from("expenses").delete().eq("id", id);
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, expenses: s.expenses.filter((x) => x.id !== id) }));
    },
    async addAd(a) {
      if (!user) return;
      const { data, error } = await supabase.from("ads").insert({
        user_id: user.id, date: a.date, invested: a.invested, purchases: a.purchases, revenue: a.revenue,
      }).select().single();
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, ads: [...s.ads, toAd(data)].sort((x, y) => x.date.localeCompare(y.date)) }));
    },
    async deleteAd(id) {
      const { error } = await supabase.from("ads").delete().eq("id", id);
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, ads: s.ads.filter((x) => x.id !== id) }));
    },
    async addStockPurchase(input) {
      if (!user) return null;
      const sid = activeStoreId ?? user.id;
      const qty = Math.max(0, Math.trunc(Number(input.quantity) || 0));
      const unitCost = Math.max(0, Number(input.unitCost) || 0);
      if (!qty) { toast.error("Informe a quantidade"); return null; }
      const total = Math.round(qty * unitCost * 100) / 100;
      const occurredAt = input.occurredAt || new Date().toISOString();
      const productName = input.productName
        || state.products.find((p) => p.id === input.productId)?.name
        || "";

      // 1) Pedido de compra (registro do histórico de compras)
      const { data: po, error: poErr } = await supabase.from("purchase_orders").insert({
        user_id: user.id,
        store_id: sid,
        supplier_id: input.supplierId || null,
        supplier_name: input.supplierName || "",
        product_id: input.productId || null,
        product_name: productName,
        quantity: qty,
        unit_cost: unitCost,
        total,
        status: "recebido",
        order_date: occurredAt,
        received_date: occurredAt,
        payment_method: input.paymentMethod || null,
        notes: input.notes || null,
      } as any).select().single();
      if (poErr) { toast.error(poErr.message); return null; }

      // 2) Movimentação financeira/estoque (única por compra — nunca desconta duas vezes)
      const { data: mv, error: mvErr } = await supabase.from("stock_movements").insert({
        user_id: user.id,
        store_id: sid,
        product_id: input.productId || null,
        product_name: productName,
        purchase_order_id: po.id,
        type: "compra",
        quantity: qty,
        unit_cost: unitCost,
        total,
        supplier_name: input.supplierName || null,
        payment_method: input.paymentMethod || null,
        notes: input.notes || null,
        occurred_at: occurredAt,
      }).select().single();
      if (mvErr) { toast.error(mvErr.message); return null; }

      // 3) Soma ao estoque existente (nunca substitui)
      let updatedProduct: Product | null = null;
      if (input.productId) {
        const { data: current } = await supabase.from("products").select("stock").eq("id", input.productId).maybeSingle();
        const base = Number(current?.stock ?? state.products.find((p) => p.id === input.productId)?.stock ?? 0);
        const { data: pd } = await supabase.from("products").update({ stock: base + qty }).eq("id", input.productId).select().single();
        if (pd) updatedProduct = toProduct(pd);
      }

      const movement = toMovement(mv);
      setState((s) => ({
        ...s,
        stockMovements: [movement, ...s.stockMovements],
        products: updatedProduct ? s.products.map((p) => (p.id === updatedProduct!.id ? updatedProduct! : p)) : s.products,
      }));
      return movement;
    },
    async receivePurchaseOrder(po) {
      if (!user) return;
      const sid = activeStoreId ?? user.id;
      const qty = Math.max(0, Math.trunc(Number(po.quantity) || 0));
      const unitCost = Math.max(0, Number(po.unitCost) || 0);
      if (!qty) return;
      // Idempotente: se já existe movimentação para este pedido, não desconta de novo.
      if (state.stockMovements.some((m) => m.purchaseOrderId === po.purchaseOrderId && m.type === "compra")) return;
      const total = Math.round(qty * unitCost * 100) / 100;
      const occurredAt = po.occurredAt || new Date().toISOString();
      const { data: mv, error } = await supabase.from("stock_movements").insert({
        user_id: user.id,
        store_id: sid,
        product_id: po.productId || null,
        product_name: po.productName || "",
        purchase_order_id: po.purchaseOrderId,
        type: "compra",
        quantity: qty,
        unit_cost: unitCost,
        total,
        supplier_name: po.supplierName || null,
        payment_method: po.paymentMethod || null,
        notes: po.notes || null,
        occurred_at: occurredAt,
      }).select().single();
      if (error) { toast.error(error.message); return; }

      let updatedProduct: Product | null = null;
      if (po.productId) {
        const { data: current } = await supabase.from("products").select("stock").eq("id", po.productId).maybeSingle();
        const base = Number(current?.stock ?? 0);
        const { data: pd } = await supabase.from("products").update({ stock: base + qty }).eq("id", po.productId).select().single();
        if (pd) updatedProduct = toProduct(pd);
      }
      const movement = toMovement(mv);
      setState((s) => ({
        ...s,
        stockMovements: [movement, ...s.stockMovements],
        products: updatedProduct ? s.products.map((p) => (p.id === updatedProduct!.id ? updatedProduct! : p)) : s.products,
      }));
    },
    async reversePurchaseOrder(purchaseOrderId) {
      const mv = state.stockMovements.find((m) => m.purchaseOrderId === purchaseOrderId && m.type === "compra");
      if (!mv) return;
      await value.reverseStockPurchase(mv.id);
    },
    async reverseStockPurchase(movementId) {

      if (!user) return;
      const sid = activeStoreId ?? user.id;
      const mv = state.stockMovements.find((m) => m.id === movementId);
      if (!mv || mv.type !== "compra") return;
      const already = state.stockMovements.some(
        (m) => m.type === "estorno" && (m.purchaseOrderId
          ? m.purchaseOrderId === mv.purchaseOrderId
          : m.notes?.includes(mv.id)),
      );
      if (already) { toast.error("Esta compra já foi estornada"); return; }

      const { data: rev, error } = await supabase.from("stock_movements").insert({
        user_id: user.id,
        store_id: sid,
        product_id: mv.productId,
        product_name: mv.productName,
        purchase_order_id: mv.purchaseOrderId,
        type: "estorno",
        quantity: -mv.quantity,
        unit_cost: mv.unitCost,
        total: -mv.total,
        supplier_name: mv.supplierName || null,
        payment_method: mv.paymentMethod || null,
        notes: `Estorno da compra ${mv.id}`,
        occurred_at: new Date().toISOString(),
      }).select().single();
      if (error) { toast.error(error.message); return; }

      if (mv.purchaseOrderId) {
        await supabase.from("purchase_orders").update({ status: "cancelado" }).eq("id", mv.purchaseOrderId);
      }

      let updatedProduct: Product | null = null;
      if (mv.productId) {
        const { data: current } = await supabase.from("products").select("stock").eq("id", mv.productId).maybeSingle();
        const base = Number(current?.stock ?? 0);
        const { data: pd } = await supabase.from("products")
          .update({ stock: Math.max(0, base - mv.quantity) })
          .eq("id", mv.productId).select().single();
        if (pd) updatedProduct = toProduct(pd);
      }

      const reversal = toMovement(rev);
      setState((s) => ({
        ...s,
        stockMovements: [reversal, ...s.stockMovements],
        products: updatedProduct ? s.products.map((p) => (p.id === updatedProduct!.id ? updatedProduct! : p)) : s.products,
      }));
      toast.success("Compra estornada");
    },

    async saveBusinessSegment(segment) {
      // Segment is a presentation preference, never an authorization claim.
      if (!user || accessStatus !== "ready" || !access?.isOwner || !isBusinessSegment(segment)) return false;
      const sid = access.storeId;
      if (activeStoreIdRef.current !== sid) return false;
      const {data,error} = await supabase.from("settings").update({business_segment:segment})
        .eq("store_id",sid).select().single();
      if(error||!data){toast.error(error?.message||"Não foi possível salvar o segmento.");return false;}
      if(activeStoreIdRef.current===sid)setState(s=>({...s,settings:toSettings(data)}));
      toast.success("Segmento da loja atualizado");
      return true;
    },
    async updateSettings(p) {
      if (!user) return;
      const patch: any = {};
      if (p.storeName !== undefined) patch.store_name = p.storeName;
      if (p.whatsapp !== undefined) patch.whatsapp = p.whatsapp;
      if (p.pixKey !== undefined) patch.pix_key = p.pixKey;
      if (p.address !== undefined) patch.address = p.address;
      if (p.deliveryFee !== undefined) patch.delivery_fee = p.deliveryFee;
      if (p.monthlyRevenueGoal !== undefined) patch.monthly_revenue_goal = p.monthlyRevenueGoal;
      if (p.monthlyProfitGoal !== undefined) patch.monthly_profit_goal = p.monthlyProfitGoal;
      if (p.checkoutLogoUrl !== undefined) patch.checkout_logo_url = p.checkoutLogoUrl;
      if (p.checkoutBgColor !== undefined) patch.checkout_bg_color = p.checkoutBgColor;
      if (p.checkoutTheme !== undefined) patch.checkout_theme = p.checkoutTheme;
      if (p.checkoutTextColor !== undefined) patch.checkout_text_color = p.checkoutTextColor;
      if (p.checkoutCardColor !== undefined) patch.checkout_card_color = p.checkoutCardColor;
      if (p.checkoutNeonColor !== undefined) patch.checkout_neon_color = p.checkoutNeonColor;
      if (p.deliveryLabel !== undefined) patch.delivery_label = p.deliveryLabel;
      if (p.checkoutButtonLabel !== undefined) patch.checkout_button_label = p.checkoutButtonLabel;
      if (p.checkoutButtonColor !== undefined) patch.checkout_button_color = p.checkoutButtonColor;
      if (p.checkoutHeaderBgColor !== undefined) patch.checkout_header_bg_color = p.checkoutHeaderBgColor;
      if (p.checkoutSecureLabel !== undefined) patch.checkout_secure_label = p.checkoutSecureLabel;
      if (p.checkoutStep1ButtonLabel !== undefined) patch.checkout_step1_button_label = p.checkoutStep1ButtonLabel;
      if (p.checkoutStep2ButtonLabel !== undefined) patch.checkout_step2_button_label = p.checkoutStep2ButtonLabel;
      if (p.checkoutStep3ButtonLabel !== undefined) patch.checkout_step3_button_label = p.checkoutStep3ButtonLabel;
      if (p.checkoutStepButtonColor !== undefined) patch.checkout_step_button_color = p.checkoutStepButtonColor;
      if (p.checkoutStepButtonTextColor !== undefined) patch.checkout_step_button_text_color = p.checkoutStepButtonTextColor;
      if (p.shippingOptions !== undefined) patch.shipping_options = p.shippingOptions as any;
      if (p.checkoutFooterEnabled !== undefined) patch.checkout_footer_enabled = p.checkoutFooterEnabled;
      if (p.checkoutFooterBrand !== undefined) patch.checkout_footer_brand = p.checkoutFooterBrand;
      if (p.checkoutFooterCopyright !== undefined) patch.checkout_footer_copyright = p.checkoutFooterCopyright;
      if (p.checkoutFooterEmail !== undefined) patch.checkout_footer_email = p.checkoutFooterEmail;
      if (p.checkoutFooterPayments !== undefined) patch.checkout_footer_payments = p.checkoutFooterPayments;
      if (p.checkoutSecureColor !== undefined) patch.checkout_secure_color = p.checkoutSecureColor;
      if (p.checkoutLogoSize !== undefined) patch.checkout_logo_size = p.checkoutLogoSize;
      if (p.checkoutFooterBgColor !== undefined) patch.checkout_footer_bg_color = p.checkoutFooterBgColor;
      if (p.checkoutLogoAlign !== undefined) patch.checkout_logo_align = p.checkoutLogoAlign;
      if (p.checkoutStep1Title !== undefined) patch.checkout_step1_title = p.checkoutStep1Title;
      if (p.checkoutStep2Title !== undefined) patch.checkout_step2_title = p.checkoutStep2Title;
      if (p.checkoutStep3Title !== undefined) patch.checkout_step3_title = p.checkoutStep3Title;
      if (p.checkoutFooterCardsImageUrl !== undefined) patch.checkout_footer_cards_image_url = p.checkoutFooterCardsImageUrl;
      if (p.checkoutFooterShowCardsImage !== undefined) patch.checkout_footer_show_cards_image = p.checkoutFooterShowCardsImage;
      if (p.checkoutFooterCardsImageHeight !== undefined) patch.checkout_footer_cards_image_height = p.checkoutFooterCardsImageHeight;
      if (p.checkoutFooterWhatsapp !== undefined) patch.checkout_footer_whatsapp = p.checkoutFooterWhatsapp;
      if (p.checkoutFooterCnpj !== undefined) patch.checkout_footer_cnpj = p.checkoutFooterCnpj;
      if (p.checkoutFooterShowCnpj !== undefined) patch.checkout_footer_show_cnpj = p.checkoutFooterShowCnpj;
      if (p.checkoutFooterShowEmail !== undefined) patch.checkout_footer_show_email = p.checkoutFooterShowEmail;
      if (p.checkoutFooterShowWhatsapp !== undefined) patch.checkout_footer_show_whatsapp = p.checkoutFooterShowWhatsapp;
      if (p.motoboyMessageTemplate !== undefined) patch.motoboy_message_template = p.motoboyMessageTemplate;
      if (p.deliveryMessageTemplate !== undefined) patch.delivery_message_template = p.deliveryMessageTemplate;
      if (p.customerTrackingMessageTemplate !== undefined) patch.customer_tracking_message_template = p.customerTrackingMessageTemplate;
      if (p.motoboyFee !== undefined) patch.motoboy_fee = p.motoboyFee;
      if (p.taxPct !== undefined) patch.tax_pct = p.taxPct;
      if (p.cardFeePct !== undefined) patch.card_fee_pct = p.cardFeePct;
      if (p.platformFeePct !== undefined) patch.platform_fee_pct = p.platformFeePct;
      if (p.adsTaxPct !== undefined) patch.ads_tax_pct = p.adsTaxPct;
      if (p.otherFeesPct !== undefined) patch.other_fees_pct = p.otherFeesPct;
      if (p.cardMachineFees !== undefined) patch.card_machine_fees = p.cardMachineFees as any;
      if (p.cardFeeMode !== undefined) patch.card_fee_mode = p.cardFeeMode;
      if (p.slug !== undefined) patch.slug = p.slug ? p.slug.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || null : null;

      const sid = activeStoreId ?? user.id;
      if (access && !access.isOwner) {
        if (!access.permissions.includes("checkout") && !access.permissions.includes("settings")) {
          toast.error("Você não tem permissão para alterar o checkout");
          return;
        }
        const { data, error } = await (supabase as any).rpc("team_update_checkout_settings", {
          _store_id: sid,
          _patch: patch,
        });
        if (error) { toast.error(error.message); return; }
        setState((s) => ({ ...s, settings: data ? toSettings(data) : s.settings }));
        return;
      }

      const { data, error } = await supabase.from("settings").update(patch).eq("store_id", sid).select().single();
      if (error) { toast.error(error.message); return; }
      setState((s) => ({ ...s, settings: toSettings(data) }));
    },
    async resetSeed() {
      if (!user) return;
      const sid = activeStoreId ?? user.id;
      setLoading(true);
      await Promise.all([
        supabase.from("orders").delete().eq("store_id", sid),
        supabase.from("products").delete().eq("store_id", sid),
        supabase.from("expenses").delete().eq("store_id", sid),
        supabase.from("ads").delete().eq("user_id", user.id),
      ]);
      await seedForUser(user.id);
      await loadAll(user.id, activeStoreId);
    },
    async signOut() {
      await supabase.auth.signOut();
      setState(emptyState);
      loadedFor.current = null;
      if (typeof window !== "undefined") window.location.href = "/auth";
    },
  }), [state, loading, user, access, accessStatus, retryAccess, activeStoreId, loadAll]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used within StoreProvider");
  return ctx;
}

export function monthRange(date = new Date()) {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 1);
  return { start, end };
}

export type FinanceExpenseMode = "range" | "day";

export function useFinance(
  range?: { start: Date; end: Date },
  expenseMode: FinanceExpenseMode = "range",
) {
  const { state } = useStore();
  const { start, end } = range ?? monthRange();
  // "day" exclui despesas marcadas como mensais da visão diária.
  // "range" inclui todas as despesas do intervalo (7/30 dias, mês e personalizado).
  return useMemo(
    () => computeFinance(state, start, end, expenseMode),
    [state, start.getTime(), end.getTime(), expenseMode],
  );
}

function computeFinance(
  state: State,
  start: Date,
  end: Date,
  expenseMode: FinanceExpenseMode = "range",
) {
  const motoboyFee = Number(state.settings.motoboyFee ?? 0);

  const monthOrders = state.orders.filter(
    (o) => new Date(o.date) >= start && new Date(o.date) < end && o.status !== "cancelado",
  );
  const revenue = monthOrders.reduce((a, o) => a + o.total, 0);
  const cogs = monthOrders.reduce((a, o) => a + o.items.reduce((b, i) => b + i.cost * i.qty, 0), 0);
  const motoboyCost = motoboyFee * monthOrders.length;

  const monthExpenses = state.expenses.filter((e) => {
    const expenseDate = dateOnlyToLocalDate(e.date);
    const insideRange = expenseDate >= start && expenseDate < end;
    if (!insideRange) return false;
    if (expenseMode === "day" && e.profitScope === "month") return false;
    return true;
  });
  const adsExpenseSpend = monthExpenses.filter((e) => e.category === "ads").reduce((a, e) => a + e.amount, 0);
  const monthAdsEntries = state.ads.filter((a) => {
    const d = dateOnlyToLocalDate(a.date);
    return d >= start && d < end;
  });
  const adsEntrySpend = monthAdsEntries.reduce((a, x) => a + (Number(x.invested) || 0), 0);
  // Quando há dados na aba Facebook Ads para o período, ela vira a fonte oficial
  // do investimento. Isso evita somar despesas antigas de categoria "ads" e
  // mantém Dashboard/Lucro iguais ao Gerenciador de Anúncios por dia.
  const adsSpend = monthAdsEntries.length > 0 ? adsEntrySpend : adsExpenseSpend;
  // "mercadorias" é compra de estoque; o custo já é abatido via COGS quando o produto é vendido.
  // "ads" é somado à parte no card de Meta Ads. Ambos ficam fora do OpEx pra não duplicar.
  const opEx = monthExpenses.filter((e) => e.category !== "ads" && e.category !== "mercadorias").reduce((a, e) => a + e.amount, 0);

  const profit = revenue - cogs - adsSpend - opEx - motoboyCost;

  const paidOrders = state.orders.filter((o) => o.status !== "cancelado" && o.status !== "aguardando");
  const allRevenue = paidOrders.reduce((a, o) => a + o.total, 0);
  // Todas as despesas contam no caixa (inclusive "mercadorias" lançadas manualmente),
  // pois representam dinheiro que realmente saiu.
  const allExpenses = state.expenses.reduce((a, e) => a + e.amount, 0);
  const allAdsManual = state.ads.reduce((a, x) => a + (Number(x.invested) || 0), 0);
  const allMotoboy = motoboyFee * paidOrders.length;
  // Compras de estoque saem do caixa no momento da compra (estornos voltam, pois têm total negativo).
  // O CMV NÃO entra no caixa aqui para não contabilizar o custo duas vezes: ele já impacta o Lucro na venda.
  const stockPurchases = state.stockMovements.reduce((a, m) => a + (Number(m.total) || 0), 0);
  const cash = allRevenue - allExpenses - allAdsManual - allMotoboy - stockPurchases;

  return { revenue, cogs, adsSpend, opEx, motoboyCost, profit, cash, stockPurchases, ordersCount: monthOrders.length };
}
