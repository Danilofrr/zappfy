export type PersonalSection = "visao-geral" | "lancamentos" | "despesas" | "receitas" | "cartoes";
export type PersonalKind = "income" | "expense";
export type PersonalStatus = "pending" | "settled";
export type PersonalExpenseType = "fixed" | "variable";

export interface PersonalCard {
  id: string;
  name: string;
  credit_limit: number | null;
}
export interface PersonalTransaction {
  id: string;
  kind: PersonalKind;
  description: string;
  category: string;
  expense_type: PersonalExpenseType;
  amount: number;
  due_date: string;
  status: PersonalStatus;
  settled_date: string | null;
  card_id: string | null;
  created_at: string;
}

export function personalSection(value: unknown): PersonalSection {
  return value === "lancamentos" || value === "despesas" || value === "receitas" || value === "cartoes"
    ? value : "visao-geral";
}

export function localDate(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function personalMonthRange(month: string) {
  const [year, m] = month.split("-").map(Number);
  const first = new Date(year, m - 1, 1);
  const next = new Date(year, m, 1);
  return { start: localDate(first), end: localDate(next) };
}

export function shiftPersonalMonth(month: string, offset: number) {
  const [year, m] = month.split("-").map(Number);
  return localDate(new Date(year, m - 1 + offset, 1)).slice(0, 7);
}

export function personalMonthLabel(month: string) {
  const [year, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(new Date(year, m - 1, 1));
}

export function formatPersonalDate(date: string) {
  const [y, m, d] = date.split("-");
  return d + "/" + m + "/" + y;
}

export function calculatePersonalMonth(rows: PersonalTransaction[], month: string) {
  const { start, end } = personalMonthRange(month);
  const monthRows = rows.filter((row) => row.due_date >= start && row.due_date < end);
  let received = 0, pendingIncome = 0, paid = 0, pendingExpenses = 0, fixed = 0, variable = 0;
  const categories = new Map<string, number>();
  // Calculate in cents rather than accumulating binary floating-point currency.
  for (const row of monthRows) {
    const cents = Math.round(Number(row.amount) * 100);
    if (row.kind === "income") {
      if (row.status === "settled") received += cents;
      else pendingIncome += cents;
    } else {
      if (row.status === "settled") paid += cents;
      else pendingExpenses += cents;
      if (row.expense_type === "fixed") fixed += cents;
      else variable += cents;
      categories.set(row.category, (categories.get(row.category) ?? 0) + cents);
    }
  }
  return {
    rows: monthRows, received: received / 100, pendingIncome: pendingIncome / 100,
    paid: paid / 100, pendingExpenses: pendingExpenses / 100, expenses: (paid + pendingExpenses) / 100,
    result: (received - paid) / 100, afterCommitments: (received - paid - pendingExpenses) / 100,
    fixed: fixed / 100, variable: variable / 100,
    categories: Array.from(categories, ([category, cents]) => ({ category, value: cents / 100 })).sort((a, b) => b.value - a.value),
  };
}

export function personalCardTotal(rows: PersonalTransaction[], cardId: string) {
  let settled = 0, pending = 0;
  for (const row of rows) {
    if (row.kind !== "expense" || row.card_id !== cardId) continue;
    const cents = Math.round(Number(row.amount) * 100);
    if (row.status === "settled") settled += cents; else pending += cents;
  }
  return { settled: settled / 100, pending: pending / 100, total: (settled + pending) / 100 };
}
