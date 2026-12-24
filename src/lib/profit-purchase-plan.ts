import type { Product } from "@/lib/store";
import type { SalesDay, PendingPurchase } from "@/lib/inventory-forecast";

export type ProfitPeriod = "cycle" | "month" | "30" | "60" | "90";
export type ProfitStrategy = "conservative" | "balanced" | "growth";
export type ProfitWindow = { start: string; end: string; today: string; futureStart: string; days: number; remainingDays: number };
export type ProfitRecordState = {
  orders: readonly { date: string; status: string; total: number; payment: string; notes?: string; items: readonly { qty: number; cost: number }[] }[];
  expenses: readonly { date: string; category: string; amount: number }[];
  ads: readonly { date: string; invested: number }[];
  settings: { motoboyFee?: number; adsTaxPct?: number };
};
export type ProfitLoss = { return_date: string; value_at_risk: number; status: string };
export const money = (value: number) => Math.round(value * 100) / 100;
const positive = (value: unknown) => Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0);
const whole = (value: unknown) => Math.floor(positive(value));
const dayMs = 86_400_000;
const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Recife", year: "numeric", month: "2-digit", day: "2-digit" });
export function businessDay(value: Date | string = new Date()): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = formatter.formatToParts(date);
  return ["year", "month", "day"].map(type => parts.find(p => p.type === type)?.value || "").join("-");
}
function dayNumber(key: string): number { return Date.parse(key + "T00:00:00Z") / dayMs; }
export function addProfitDays(key: string, days: number): string {
  return new Date((dayNumber(key) + days) * dayMs).toISOString().slice(0, 10);
}
function monthDay(key: string, delta: number, day: number): string {
  const [year, month] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + delta, day)).toISOString().slice(0, 10);
}
export function profitWindow(period: ProfitPeriod, today = businessDay()): ProfitWindow {
  const tomorrow = addProfitDays(today, 1);
  let start: string, end: string;
  if (period === "cycle") {
    const delta = Number(today.slice(-2)) < 15 ? -1 : 0;
    start = monthDay(today, delta, 15);
    end = monthDay(today, delta + 1, 15);
  } else if (period === "month") {
    start = monthDay(today, 0, 1);
    end = monthDay(today, 1, 1);
  } else {
    start = tomorrow;
    end = addProfitDays(start, Number(period));
  }
  const futureStart = start > tomorrow ? start : tomorrow;
  return { start, end, today, futureStart, days: dayNumber(end) - dayNumber(start), remainingDays: Math.max(0, dayNumber(end) - dayNumber(futureStart)) };
}
export function summarizeProfitRecords(state: ProfitRecordState, losses: readonly ProfitLoss[], start: string, end: string) {
  const inRange = (value: string) => { const key = businessDay(value); return key >= start && key < end; };
  const orders = state.orders.filter(o => o.status !== "cancelado" && inRange(o.date));
  const revenue = orders.reduce((sum, o) => sum + positive(o.total), 0);
  const cogs = orders.reduce((sum, o) => sum + o.items.reduce((s, item) => s + positive(item.qty) * positive(item.cost), 0), 0);
  const expenses = state.expenses.filter(e => inRange(e.date));
  const ads = state.ads.filter(a => inRange(a.date));
  const adsSpend = ads.length ? ads.reduce((s,a) => s + positive(a.invested), 0) : expenses.filter(e => e.category === "ads").reduce((s,e) => s + positive(e.amount), 0);
  const opEx = expenses.filter(e => e.category !== "mercadorias" && e.category !== "ads").reduce((s,e) => s + positive(e.amount), 0);
  const delivery = positive(state.settings.motoboyFee) * orders.length;
  const cardFees = orders.reduce((s,o) => {
    if (o.payment !== "cartao") return s;
    const match = /Taxa\s+[\d.,]+%\s*\(R\$\s*([\d.,]+)\)\s*[—-]\s*absorvida/i.exec(o.notes || "");
    return s + (match ? positive(match[1].replace(/\./g, "").replace(",", ".")) : 0);
  }, 0);
  const afterSales = losses.filter(r => ["perdido", "devolvido_estoque"].includes(r.status) && inRange(r.return_date)).reduce((s,r) => s + positive(r.value_at_risk), 0);
  const operating = money(opEx + adsSpend * (1 + positive(state.settings.adsTaxPct) / 100) + delivery + cardFees + afterSales);
  return { revenue: money(revenue), cogs: money(cogs), gross: money(revenue-cogs), operating, profit: money(revenue-cogs-operating), count: orders.length };
}

export type ProfitPlanRow = {
  product: Product;
  sales30: number; sales60: number; sales90: number;
  dailyRate: number; expectedDemand: number; existingSales: number;
  projectedSales: number; buyQuantity: number; boxSize: number; incoming: number; overdue: number;
  maxAdditional: number; unitMargin: number; investment: number; revenue: number; gross: number;
  historicalCapacity: number; extraUnits: number; unavailableReason: string | null;
};
export type ProfitPlanInput = {
  products: readonly Product[]; sales: readonly SalesDay[]; pending: readonly PendingPurchase[];
  window: ProfitWindow; strategy: ProfitStrategy; leadDays: number; boxSizes: Readonly<Record<string, number>>;
  goal: number; budget: number | null; estimatedOperating: number; recordedGross: number; recordedOperating: number;
};

export function buildProfitPurchasePlan(input: ProfitPlanInput) {
  const { window: w } = input;
  const marginTarget = money(positive(input.goal) + Math.max(positive(input.estimatedOperating), positive(input.recordedOperating)));
  const remainingOperating = money(Math.max(0, positive(input.estimatedOperating) - positive(input.recordedOperating)));
  const recordedProfit = money(input.recordedGross - positive(input.recordedOperating));
  const forecastFactor = input.strategy === "conservative" ? 0.8 : input.strategy === "growth" ? 1.2 : 1;
  const leadDays = Math.min(30, Math.max(1, whole(input.leadDays)));
  const today = dayNumber(w.today), from = dayNumber(w.futureStart), end = dayNumber(w.end);
  const start30 = addProfitDays(w.today, -29), start60 = addProfitDays(w.today, -59), start90 = addProfitDays(w.today, -89);
  const byProduct = new Map<string, [number, number, number]>();
  for (const item of input.sales) {
    if (item.sale_day > w.today || item.sale_day < start90) continue;
    const counts: [number, number, number] = byProduct.get(item.product_id) ?? [0,0,0];
    const qty = whole(item.quantity);
    if (item.sale_day >= start30) counts[0] += qty;
    if (item.sale_day >= start60) counts[1] += qty;
    counts[2] += qty;
    byProduct.set(item.product_id, counts);
  }
  const names = new Map<string, string | null>();
  const ids = new Set(input.products.map(p=>p.id));
  for (const p of input.products) {
    const name = p.name.trim().toLocaleLowerCase("pt-BR");
    names.set(name, names.has(name) ? null : p.id);
  }
  const shipments = new Map<string, Map<number, number>>();
  const overdue = new Map<string, number>();
  for (const purchase of input.pending) {
    const id = purchase.product_id && ids.has(purchase.product_id) ? purchase.product_id
      : names.get((purchase.product_name || "").trim().toLocaleLowerCase("pt-BR"));
    if (!id) continue;
    const date = businessDay(purchase.order_date);
    const arrival = date ? dayNumber(date) + leadDays : NaN;
    const qty = whole(purchase.quantity);
    // Do not count late or undated stock as available; ask the owner to verify it.
    if (!Number.isFinite(arrival) || arrival < today) {
      overdue.set(id, (overdue.get(id) || 0) + qty);
    } else if (arrival < end) {
      const map = shipments.get(id) ?? new Map<number, number>();
      map.set(arrival, (map.get(arrival) || 0) + qty);
      shipments.set(id, map);
    }
  }
  const rows: ProfitPlanRow[] = input.products.map(product => {
    const [sales30,sales60,sales90] = byProduct.get(product.id) ?? [0,0,0];
    const dailyRate = (sales30/30*0.55 + sales60/60*0.30 + sales90/90*0.15) * forecastFactor;
    const expectedDemand = Math.floor(dailyRate * w.remainingDays + 1e-9);
    const arrivals = shipments.get(product.id) ?? new Map<number,number>();
    const incoming = [...arrivals.values()].reduce((s,n)=>s+n,0);
    const late = overdue.get(product.id) || 0;
    const boxSize = Math.max(1, Math.min(10000, whole(input.boxSizes[product.id]) || 1));
    const unitMargin = money(positive(product.price)-positive(product.cost));
    // Cumulative daily demand prevents rounding one fractional sale up every day.
    // New quantities arrive after the configured lead time, not on the purchase date.
    function sellWith(extra: number): number {
      let stock = whole(product.stock), sold = 0, wanted = 0;
      for (let day = today; day < end; day++) {
        stock += (arrivals.get(day) || 0) + (day === today + leadDays ? extra : 0);
        if (day < from) continue;
        const nextWanted = Math.floor(dailyRate * (day - from + 1) + 1e-9);
        const daily = Math.max(0,nextWanted-wanted);
        wanted = nextWanted;
        const sell = Math.min(stock,daily);
        stock -= sell;
        sold += sell;
      }
      return sold;
    }
    const invalidPricing = !(positive(product.price)>0 && positive(product.cost)>0 && unitMargin>0);
    const existingSales = invalidPricing ? 0 : sellWith(0);
    const historicalCapacity = invalidPricing ? 0 : sellWith(expectedDemand);
    const maxAdditional = Math.max(0,historicalCapacity-existingSales);
    const oversizedPack = maxAdditional > 0 && boxSize > maxAdditional * 2;
    const unavailableReason = invalidPricing ? "Revise preço e custo (margem positiva necessária)"
      : sales90===0 ? "Sem vendas nos últimos 90 dias"
      : late>0 ? "Confirme reposição atrasada antes de comprar"
      : today+leadDays>=end ? "Prazo do fornecedor ultrapassa o período"
      : expectedDemand===0 ? "Demanda prevista insuficiente neste prazo"
      : oversizedPack ? "Caixa muito maior que a demanda adicional estimada" : null;
    return {
      product,sales30,sales60,sales90,dailyRate,expectedDemand,existingSales,
      projectedSales:existingSales,buyQuantity:0,boxSize,incoming,overdue:late,
      maxAdditional:unavailableReason ? 0 : maxAdditional,
      unitMargin,investment:0,revenue:money(existingSales*positive(product.price)),gross:money(existingSales*unitMargin),
      historicalCapacity,extraUnits:0,unavailableReason,
    };
  });
  const existingGross = money(rows.reduce((s,r)=>s+r.gross,0));
  let gap = money(Math.max(0, marginTarget - input.recordedGross - existingGross));
  let remainingBudget = input.budget===null ? Infinity : Math.floor(positive(input.budget)*100);
  const candidates = [...rows].filter(r=>r.maxAdditional>0).sort((a,b) => {
    const score = (r: ProfitPlanRow) => {
      const efficiency = r.unitMargin / Math.max(0.01,r.product.cost);
      if(input.strategy==="conservative") return r.sales30 * Math.min(1,r.sales90/30) * efficiency;
      if(input.strategy==="growth") return r.unitMargin * r.maxAdditional / Math.max(1,r.boxSize*r.product.cost);
      return efficiency * Math.sqrt(Math.max(1,r.sales30));
    };
    return score(b)-score(a) || b.sales30-a.sales30 || a.product.id.localeCompare(b.product.id);
  });
  for (const row of candidates) {
    if(gap<=0) break;
    const packCost = Math.max(1, Math.ceil(positive(row.product.cost)*100*row.boxSize-1e-7));
    const packs = Math.min(
      Math.ceil(row.maxAdditional/row.boxSize),
      Math.ceil(gap / row.unitMargin / row.boxSize),
      Math.floor(remainingBudget/packCost),
    );
    if(packs<=0) continue;
    row.buyQuantity = packs*row.boxSize;
    const newSales = Math.min(row.buyQuantity,row.maxAdditional);
    row.projectedSales += newSales;
    row.extraUnits = row.buyQuantity-newSales;
    row.investment = money(row.buyQuantity*positive(row.product.cost));
    row.revenue = money(row.projectedSales*positive(row.product.price));
    row.gross = money(row.projectedSales*row.unitMargin);
    remainingBudget -= packs*packCost;
    gap = money(Math.max(0,gap-newSales*row.unitMargin));
  }
  rows.sort((a,b)=>Number(b.buyQuantity>0)-Number(a.buyQuantity>0) || b.buyQuantity-a.buyQuantity || b.sales30-a.sales30 || a.product.name.localeCompare(b.product.name,"pt-BR"));
  const futureGross = money(rows.reduce((s,r)=>s+r.gross,0));
  const projectedProfit = money(recordedProfit+futureGross-remainingOperating);
  const demandCeiling = money(recordedProfit+rows.reduce((s,r)=>s+(r.existingSales+r.maxAdditional)*r.unitMargin,0)-remainingOperating);
  return {
    rows, recordedProfit, remainingOperating, projectedProfit, futureGross, existingGross,
    projectedRevenue:money(rows.reduce((s,r)=>s+r.revenue,0)),
    investment:money(rows.reduce((s,r)=>s+r.investment,0)),
    shortfall:money(Math.max(0,positive(input.goal)-projectedProfit)),
    demandCeiling, unitsToBuy:rows.reduce((s,r)=>s+r.buyQuantity,0),
    unitsToSell:rows.reduce((s,r)=>s+r.projectedSales,0),
    daysRemaining:w.remainingDays,
    lateProducts:rows.filter(r=>r.overdue>0).length,
    excludedProducts:rows.filter(r=>r.unavailableReason!==null).length,
  };
}
