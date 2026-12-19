export const PERSONAL_SECTIONS = ["visao-geral","resumo","lancamentos","despesas","contas-a-pagar","gastos-fixos","gastos-variaveis","parcelamentos","cartoes","receitas","cofrinhos","bancos","baixas-parciais","extrato","investimentos","patrimonio"] as const;
export type PersonalSection = typeof PERSONAL_SECTIONS[number];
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
  notes?: string;
  paid_amount?: number;
  installment_group_id?: string | null;
  installment_number?: number | null;
  installment_count?: number | null;
}

export function personalSection(value: unknown): PersonalSection {
  return typeof value === "string" && (PERSONAL_SECTIONS as readonly string[]).includes(value) ? value as PersonalSection : "visao-geral";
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

export const cents = (value: number) => Math.round(Number(value) * 100);

export function paidAmount(row: PersonalTransaction) {
  return Math.max(0, Math.min(cents(row.amount), cents(row.paid_amount ?? (row.status === "settled" ? row.amount : 0)))) / 100;
}
export function outstandingAmount(row: PersonalTransaction) {
  return Math.max(0, cents(row.amount) - cents(paidAmount(row))) / 100;
}

export function calculatePersonalMonth(rows: PersonalTransaction[], month: string) {
  const { start, end } = personalMonthRange(month);
  const monthRows = rows.filter((row) => row.due_date >= start && row.due_date < end);
  let received = 0, pendingIncome = 0, paid = 0, pendingExpenses = 0, fixed = 0, variable = 0;
  const categories = new Map<string, number>();
  // Calculate in cents rather than accumulating binary floating-point currency.
  for (const row of monthRows) {
    const cents = Math.round(Number(row.amount) * 100);
    const settledCents = Math.round(paidAmount(row) * 100);
    const pendingCents = cents - settledCents;
    if (row.kind === "income") {
      received += settledCents;
      pendingIncome += pendingCents;
    } else {
      paid += settledCents;
      pendingExpenses += pendingCents;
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
    const paidCents = Math.round(paidAmount(row) * 100);
    settled += paidCents; pending += cents - paidCents;
  }
  return { settled: settled / 100, pending: pending / 100, total: (settled + pending) / 100 };
}

export interface PersonalPayment {
  id: string; transaction_id: string; amount: number; payment_date: string; bank_id: string | null; created_at: string;
}
export type PersonalAccountKind = "bank" | "jar" | "investment" | "asset" | "liability";
export interface PersonalAccount {
  id: string; kind: PersonalAccountKind; name: string; opening_amount: number;
  target_amount: number | null; current_value: number | null; notes: string;
  emoji?: string; target_date?: string | null;
}
export interface PersonalMovement {
  id: string; from_account_id: string | null; to_account_id: string | null; amount: number;
  movement_date: string; description: string; created_at: string;
}
export function withPaidAmounts(rows: PersonalTransaction[], payments: PersonalPayment[]) {
  const totals = new Map<string,number>();
  for (const p of payments) totals.set(p.transaction_id, (totals.get(p.transaction_id) ?? 0) + cents(p.amount));
  return rows.map(row => ({...row, paid_amount: (totals.get(row.id) ?? 0) / 100}));
}

export function monthlyDueDates(firstDate: string, count: number) {
  if (!Number.isInteger(count)||count<1||count>120||!/^\d{4}-\d{2}-\d{2}$/.test(firstDate)) throw new Error("Data ou número de meses inválido.");
  const [year,month,day] = firstDate.split("-").map(Number);
  const initial = new Date(year,month-1,day);
  if (localDate(initial)!==firstDate) throw new Error("Data inválida.");
  return Array.from({length:count},(_,i)=>{
    const first=new Date(year,month-1+i,1);
    const lastDay=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
    first.setDate(Math.min(day,lastDay));
    return localDate(first);
  });
}

export function splitInstallments(total: number, count: number, firstDate: string) {
  const totalCents = cents(total);
  if (!Number.isInteger(count) || count < 2 || count > 120 || !Number.isFinite(total) || totalCents < count) throw new Error("Informe um total e número de parcelas válidos.");
  const base=Math.floor(totalCents/count), remainder=totalCents%count;
  return monthlyDueDates(firstDate,count).map((date,i)=>({number:i+1,amount:(base+(i<remainder?1:0))/100,due_date:date}));
}

export function accountBalances(accounts: PersonalAccount[], rows: PersonalTransaction[], payments: PersonalPayment[], movements: PersonalMovement[]) {
  const results = new Map(accounts.map(a => [a.id,cents(a.opening_amount)]));
  const directions = new Map(rows.map(r => [r.id,r.kind]));
  for (const p of payments) {
    const direction = directions.get(p.transaction_id);
    if (p.bank_id && results.has(p.bank_id) && direction) results.set(p.bank_id, results.get(p.bank_id)! + cents(p.amount)*(direction==="income"?1:-1));
  }
  for (const m of movements) {
    if (m.from_account_id && results.has(m.from_account_id)) results.set(m.from_account_id,results.get(m.from_account_id)!-cents(m.amount));
    if (m.to_account_id && results.has(m.to_account_id)) results.set(m.to_account_id,results.get(m.to_account_id)!+cents(m.amount));
  }
  return new Map(Array.from(results,([id,value])=>[id,value/100]));
}

export function personalNetWorth(accounts: PersonalAccount[], balances: Map<string,number>) {
  const totals = {bank:0,jar:0,investment:0,asset:0,liability:0};
  for (const a of accounts) {
    const balance=balances.get(a.id)??Number(a.opening_amount);
    totals[a.kind]+=cents(a.kind==="investment"||a.kind==="asset"||a.kind==="liability" ? a.current_value??balance : balance);
  }
  const assets=totals.bank+totals.jar+totals.investment+totals.asset;
  return { bank:totals.bank/100,jar:totals.jar/100,investment:totals.investment/100,asset:totals.asset/100,liability:totals.liability/100,assets:assets/100,net:(assets-totals.liability)/100 };
}

export type PersonalStatementRow = { id:string; date:string; label:string; account:string; signed:number; amount:number; kind:"income"|"expense"|"transfer"|"adjustment" };
export function personalStatement(rows: PersonalTransaction[], payments: PersonalPayment[], accounts: PersonalAccount[], moves: PersonalMovement[], month: string, bankId?: string) {
  const {start,end}=personalMonthRange(month);
  const byId=new Map(rows.map(r=>[r.id,r]));
  const names=new Map(accounts.map(a=>[a.id,a.name]));
  const result:PersonalStatementRow[]=[];
  const inMonth=(d:string)=>d>=start&&d<end;
  for (const p of payments) {
    if (!inMonth(p.payment_date)||(bankId&&p.bank_id!==bankId)) continue;
    const r=byId.get(p.transaction_id);
    if (!r) continue;
    result.push({id:p.id,date:p.payment_date,label:r.description,account:p.bank_id?names.get(p.bank_id)??"Conta":"Sem conta vinculada",signed:Number(p.amount)*(r.kind==="income"?1:-1),amount:Number(p.amount),kind:r.kind});
  }
  for (const m of moves) {
    if (!inMonth(m.movement_date)||(bankId&&m.from_account_id!==bankId&&m.to_account_id!==bankId)) continue;
    const internal=!!m.from_account_id&&!!m.to_account_id;
    const signed=bankId?(m.to_account_id===bankId?Number(m.amount):-Number(m.amount)):internal?0:m.to_account_id?Number(m.amount):-Number(m.amount);
    const from=m.from_account_id?names.get(m.from_account_id)??"Conta":"Externo";
    const to=m.to_account_id?names.get(m.to_account_id)??"Conta":"Externo";
    result.push({id:m.id,date:m.movement_date,label:m.description,account:from+" → "+to,signed,amount:Number(m.amount),kind:internal?"transfer":"adjustment"});
  }
  return result.sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
}

export const PERSONAL_CATEGORIES: Record<PersonalKind, readonly string[]> = {
  expense: ["Moradia","Alimentação","Transporte","Saúde","Educação","Contas da casa","Internet e telefone","Assinaturas","Lazer","Compras","Família","Pets","Cartão de crédito","Impostos","Outros"],
  income: ["Salário","Pró-labore","Comissão","Freelance","Vendas","Renda extra","Reembolso","Presentes","Outros"],
};
const normalizeLabel = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim();
const categoryIcons: [RegExp,string][] = [
  [/moradia|aluguel|casa|imovel|reforma|apartamento/, "🏠"],
  [/alimentacao|mercado|comida|restaurante|lanche|feira/, "🍔"],
  [/transporte|gasolina|combustivel|carro|moto|uber|veiculo/, "🚗"],
  [/saude|academia|farmacia|medico|dentista/, "💊"],
  [/educacao|curso|escola|faculdade|livro/, "📚"],
  [/internet|telefone|celular/, "📱"],
  [/assinatura|streaming|netflix/, "🎬"],
  [/contas da casa|energia|agua|luz|gas$/, "💡"],
  [/lazer|entretenimento|cinema|passeio/, "🎉"],
  [/compras|roupa|vestuario/, "🛍️"],
  [/familia|filhos|crianca/, "👨‍👩‍👧"],
  [/pets|animal|cachorro|gato/, "🐾"],
  [/cartao|credito/, "💳"],
  [/imposto|taxa|tributo/, "🧾"],
  [/salario|pro-labore|trabalho/, "💼"],
  [/comissao|vendas|venda/, "🤝"],
  [/freelance|servico/, "💻"],
  [/renda extra|bonus/, "💰"],
  [/reembolso|devolucao/, "↩️"],
  [/presente|doacao/, "🎁"],
  [/viagem|ferias|aviao/, "✈️"],
  [/reserva|emergencia/, "🛟"],
];
export function personalCategoryEmoji(name: string): string {
  const existing = name.trim().match(/^\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*/u)?.[0];
  if(existing) return existing;
  const normalized=normalizeLabel(name);
  return categoryIcons.find(([pattern])=>pattern.test(normalized))?.[1] ?? "🏷️";
}
export function personalCategoryLabel(name: string): string {
  const emoji=personalCategoryEmoji(name);
  return name.trim().startsWith(emoji)?name.trim():emoji+" "+name;
}
export function personalCategoryOptions(rows: PersonalTransaction[], kind: PersonalKind): string[] {
  // Reuse custom categories already saved by this account, including previous months.
  const categories=new Map<string,string>();
  for(const name of [...PERSONAL_CATEGORIES[kind],...rows.filter(r=>r.kind===kind).map(r=>r.category)]) {
    const value=name.trim(); if(value&&!categories.has(normalizeLabel(value)))categories.set(normalizeLabel(value),value);
  }
  return [...categories.values()];
}
export const PERSONAL_GOAL_EMOJIS = ["🐷","🚗","🏠","✈️","🛟","🏖️","💍","🎓","📱","💻","🎁","💰","🎯","🛵","🛍️","🏋️","👶","🐾","❤️","⭐"];
export function personalAccountEmoji(account: Pick<PersonalAccount,"kind"|"name"|"emoji">): string {
  if(account.emoji) return account.emoji;
  if(account.kind==="bank") return "🏦";
  if(account.kind==="investment") return "📈";
  if(account.kind==="asset") return "🏡";
  if(account.kind==="liability") return "🧾";
  const emoji=personalCategoryEmoji(account.name);
  return emoji==="🏷️"?"🐷":emoji;
}
