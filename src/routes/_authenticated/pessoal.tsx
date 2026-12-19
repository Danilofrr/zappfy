import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownLeft, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight,
  CreditCard, Edit3, ListFilter, Loader2, Plus, Receipt, RefreshCw,
  Search, Trash2, Wallet, Check, RotateCcw, CircleAlert,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell, StatCard } from "@/components/AppShell";
import { AccountWorkspace, InstallmentEditor, InstallmentsView, PaymentDialog, PaymentHistory, StatementView } from "@/components/PersonalFinancePanels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useStore } from "@/lib/store";
import { brl } from "@/lib/format";
import {
  calculatePersonalMonth, formatPersonalDate, localDate, personalCardTotal,
  personalMonthLabel, personalMonthRange, personalSection, shiftPersonalMonth,
  type PersonalCard, type PersonalExpenseType, type PersonalKind, type PersonalSection,
  type PersonalStatus, type PersonalTransaction, type PersonalAccount, type PersonalPayment, type PersonalMovement,
  paidAmount, outstandingAmount, withPaidAmounts, monthlyDueDates, personalCategoryOptions, personalCategoryLabel, personalCategoryEmoji,
} from "@/lib/personal-finance";

export const Route = createFileRoute("/_authenticated/pessoal")({
  validateSearch: (search: Record<string, unknown>): { secao?: PersonalSection } => ({
    secao: personalSection(search.secao),
  }),
  head: () => ({ meta: [{ title: "Finanças pessoais — Zappfy" }] }),
  component: PersonalPage,
});

type DialogState =
  | { type: "transaction"; row?: PersonalTransaction; kind?: PersonalKind; cardId?: string; expenseType?: PersonalExpenseType }
  | { type: "card"; card?: PersonalCard }
  | { type: "payment"; row: PersonalTransaction };

const titles: Record<PersonalSection, string> = {
  "visao-geral": "Dashboard pessoal",
  resumo: "Resumo pessoal",
  lancamentos: "Lançamentos pessoais",
  despesas: "Despesas pessoais",
  receitas: "Recebimentos",
  cartoes: "Cartões de crédito",
  "contas-a-pagar": "Contas a pagar",
  "gastos-fixos": "Gastos fixos",
  "gastos-variaveis": "Gastos variáveis",
  parcelamentos: "Parcelamentos",
  cofrinhos: "Cofrinhos",
  bancos: "Bancos",
  "baixas-parciais": "Baixas parciais",
  extrato: "Extrato",
  investimentos: "Investimentos",
  patrimonio: "Patrimônio",
};

const panel = "min-w-0 rounded-xl border border-border bg-card p-4 sm:p-5 shadow-sm";

function PersonalPage() {
  const { user, access, accessStatus, retryAccess } = useStore();
  const { secao } = Route.useSearch();
  // The server-side route guard and database RLS also enforce access.
  // Mount queries only after confirming the current account owns the active store.
  if (!user || access?.isOwner !== true) {
    return <AppShell title="Finanças pessoais">
      <div className={panel}>
        {accessStatus === "loading" ? <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Verificando seu acesso...</div> :
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{accessStatus === "unavailable" ? "Não foi possível verificar seu acesso. Tente novamente." : "Este ambiente está disponível para o responsável da loja."}</p>
            {accessStatus === "unavailable" ? <Button variant="outline" onClick={retryAccess}>Tentar novamente</Button> : <Button asChild><Link to="/">Voltar à empresa</Link></Button>}
          </div>}
      </div>
    </AppShell>;
  }
  return <PersonalWorkspace key={user.id} userId={user.id} section={personalSection(secao)} />;
}

async function fetchPersonalData(userId: string) {
  async function read<T>(table: string, selection: string): Promise<T[]> {
    const result: T[] = [];
    const pageSize = 500;
    for (let from = 0; ; from += pageSize) {
      const {data,error} = await (supabase as any).from(table).select(selection).eq("user_id",userId).order("id").range(from,from+pageSize-1);
      if (error) throw error;
      const page = (data ?? []) as T[];
      result.push(...page);
      if (page.length < pageSize) return result;
    }
  }
  const [transactions,rawCards,rawPayments,rawAccounts,rawMovements] = await Promise.all([
    read<PersonalTransaction>("personal_transactions","id,kind,description,category,expense_type,amount,due_date,status,settled_date,card_id,created_at,installment_group_id,installment_number,installment_count,notes"),
    read<PersonalCard>("personal_cards","id,name,credit_limit"),
    read<PersonalPayment>("personal_payments","id,transaction_id,amount,payment_date,bank_id,created_at"),
    read<PersonalAccount>("personal_accounts","id,kind,name,opening_amount,target_amount,current_value,notes,emoji,target_date"),
    read<PersonalMovement>("personal_account_movements","id,from_account_id,to_account_id,amount,movement_date,description,created_at"),
  ]);
  const payments = rawPayments.map(p=>({...p,amount:Number(p.amount)}));
  const rows = withPaidAmounts(transactions.map(r=>({...r,amount:Number(r.amount)})),payments).sort((a,b)=>b.due_date.localeCompare(a.due_date)||b.created_at.localeCompare(a.created_at));
  const cards=rawCards.map(c=>({...c,credit_limit:c.credit_limit==null?null:Number(c.credit_limit)}));
  const accounts=rawAccounts.map(a=>({...a,opening_amount:Number(a.opening_amount),target_amount:a.target_amount==null?null:Number(a.target_amount),current_value:a.current_value==null?null:Number(a.current_value)}));
  const movements=rawMovements.map(m=>({...m,amount:Number(m.amount)}));
  return {rows,cards,payments,accounts,movements};
}

function PersonalWorkspace({ userId, section }: { userId: string; section: PersonalSection }) {
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | PersonalStatus>("all");
  const [expenseFilter, setExpenseFilter] = useState<"all" | PersonalExpenseType>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [formVersion,setFormVersion] = useState(0);
  useEffect(() => { setSearch(""); setStatusFilter("all"); setExpenseFilter("all"); }, [section]);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["personal-finance", userId],
    queryFn: () => fetchPersonalData(userId),
    staleTime: 15_000,
  });
  const rows = query.data?.rows ?? [];
  const cards = query.data?.cards ?? [];
  const accounts = query.data?.accounts ?? [];
  const payments = query.data?.payments ?? [];
  const movements = query.data?.movements ?? [];
  const summary = useMemo(() => calculatePersonalMonth(rows, month), [rows, month]);
  const cardNames = useMemo(() => new Map(cards.map((card) => [card.id, card.name])), [cards]);
  const refresh = async () => { await queryClient.invalidateQueries({ queryKey: ["personal-finance", userId] }); };
  const initialKind: PersonalKind = section === "receitas" ? "income" : "expense";
  const openTransaction = () => setDialog({ type: "transaction", kind: initialKind, expenseType: section === "gastos-fixos" ? "fixed" : "variable" });
  const resourceSection = ["bancos","cofrinhos","investimentos","patrimonio"].includes(section);
  const pendingSection = ["contas-a-pagar","baixas-parciais"].includes(section);
  const expenseView = ["despesas","contas-a-pagar","gastos-fixos","gastos-variaveis"].includes(section);
  const ledgerSections = expenseView || ["lancamentos","receitas","cartoes","baixas-parciais"].includes(section);
  const inlineEntry = expenseView || section === "receitas" || section === "lancamentos";
  const date = month === localDate().slice(0, 7) ? localDate() : month + "-01";

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    return (pendingSection ? rows : summary.rows).filter((row) => {
      if (pendingSection && (row.due_date >= personalMonthRange(month).end || outstandingAmount(row) === 0)) return false;
      if (section === "contas-a-pagar" && row.kind !== "expense") return false;
      if (expenseView && row.kind !== "expense") return false;
      if (section === "gastos-fixos" && row.expense_type !== "fixed") return false;
      if (section === "gastos-variaveis" && row.expense_type !== "variable") return false;
      if (section === "receitas" && row.kind !== "income") return false;
      if (section === "cartoes" && !row.card_id) return false;
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (section === "despesas" && expenseFilter !== "all" && row.expense_type !== expenseFilter) return false;
      return !term || [row.description, row.category, row.notes ?? "", cardNames.get(row.card_id ?? "") ?? ""].some((value) => value.toLocaleLowerCase("pt-BR").includes(term));
    });
  }, [summary.rows, rows, month, pendingSection, expenseView, section, statusFilter, expenseFilter, search, cardNames]);
  const filteredTotal = filtered.reduce((total,r)=>total+Math.round(r.amount*100),0)/100;
  const filteredPaid = filtered.reduce((total,r)=>total+Math.round(paidAmount(r)*100),0)/100;
  const filteredPending = filtered.reduce((total,r)=>total+Math.round(outstandingAmount(r)*100),0)/100;

  function changeStatus(row: PersonalTransaction) { setDialog({type:"payment",row}); }

  async function removeTransaction(row: PersonalTransaction) {
    if (!window.confirm("Excluir o lançamento “" + row.description + "”? As baixas vinculadas também serão excluídas e os saldos serão recalculados.")) return;
    setBusy(row.id);
    try {
      const { error } = await (supabase as any).from("personal_transactions")
        .delete().eq("user_id", userId).eq("id", row.id).select("id").single();
      if (error) throw error;
      await refresh();
      toast.success("Lançamento excluído.");
    } catch { toast.error("Não foi possível excluir o lançamento."); }
    finally { setBusy(null); }
  }

  async function removeCard(card: PersonalCard) {
    if (!window.confirm("Excluir o cartão “" + card.name + "”?")) return;
    setBusy(card.id);
    try {
      const { error } = await (supabase as any).from("personal_cards")
        .delete().eq("user_id", userId).eq("id", card.id).select("id").single();
      if (error) {
        if (error.code === "23503") { toast.error("Este cartão tem despesas vinculadas. Remova o vínculo antes de excluí-lo."); return; }
        throw error;
      }
      await refresh();
      toast.success("Cartão excluído.");
    } catch { toast.error("Não foi possível excluir o cartão."); }
    finally { setBusy(null); }
  }

  const renderRows = (values: PersonalTransaction[], empty: string) => (
    <TransactionsTable rows={values} cards={cardNames} busy={busy}
      onEdit={(row) => setDialog({ type: "transaction", row })}
      onStatus={changeStatus} onDelete={removeTransaction} empty={empty} />
  );

  return (
    <AppShell title={titles[section]} subtitle="Suas finanças, separadas da empresa"
      actions={!inlineEntry && !resourceSection && section !== "cartoes" && section !== "parcelamentos" && section !== "extrato" && section !== "baixas-parciais" ? <Button size="sm" disabled={query.isPending || query.isError} onClick={openTransaction}><Plus className="h-4 w-4" /> Novo lançamento</Button> : undefined}>
      <div className="personal-layout space-y-4">
        {!resourceSection && <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            <CalendarDays className="h-4 w-4 text-muted-foreground" />
            <span className="font-semibold capitalize">{personalMonthLabel(month)}</span>
            <span className="hidden sm:inline text-xs text-muted-foreground">{section === "extrato" ? "· Por data da movimentação" : section === "parcelamentos" ? "· Mês inicial de novos parcelamentos" : "· Por vencimento"}</span>
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-border bg-card p-1">
            <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Mês anterior" onClick={() => setMonth(shiftPersonalMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
            <input type="month" aria-label="Selecionar mês" className="w-[130px] bg-transparent px-1 text-xs font-medium outline-none text-foreground" value={month} onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }} />
            <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Próximo mês" onClick={() => setMonth(shiftPersonalMonth(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
            <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => setMonth(localDate().slice(0, 7))}>Atual</Button>
          </div>
        </div>}

        {query.isPending ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="status" aria-label="Carregando finanças pessoais">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="h-28 animate-pulse rounded-xl border border-border bg-card" />)}
        </div> : query.isError ? <div className={panel} role="alert">
          <div className="flex items-start gap-3"><CircleAlert className="mt-0.5 h-5 w-5 text-destructive shrink-0" /><div>
            <h2 className="font-semibold">Não foi possível carregar suas finanças.</h2>
            <p className="mt-1 text-sm text-muted-foreground">Seus dados não foram alterados. Verifique a conexão e tente novamente.</p>
            <Button className="mt-3" variant="outline" size="sm" onClick={() => query.refetch()}><RefreshCw className="h-4 w-4" /> Tentar novamente</Button>
          </div></div>
        </div> : <>
          {section === "visao-geral" && <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Receitas recebidas" value={brl(summary.received)} icon={ArrowDownLeft} tone="success" hint="Confirmadas no mês" />
              <StatCard label="Despesas lançadas" value={brl(summary.expenses)} icon={ArrowUpRight} tone="danger" hint="Pagas e pendentes" />
              <StatCard label="Resultado realizado" value={brl(summary.result)} icon={Wallet} tone={summary.result < 0 ? "danger" : "success"} hint="Recebido menos pago" />
              <StatCard label="Despesas a pagar" value={brl(summary.pendingExpenses)} icon={Receipt} tone="warning" hint="Compromissos em aberto" />
            </div>
            <div className="grid gap-4 xl:grid-cols-[1.45fr_1fr]">
              <section className={panel}>
                <div className="flex items-start justify-between gap-2">
                  <div><h2 className="font-bold">Compromissos do mês</h2><p className="mt-1 text-xs text-muted-foreground">Acompanhe quanto das suas despesas já foi pago.</p></div>
                  <span className="text-sm font-semibold tabular-nums">{summary.expenses > 0 ? Math.round(summary.paid / summary.expenses * 100) : 0}% pago</span>
                </div>
                <div className="my-5 flex h-3 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                  {summary.expenses > 0 && <><span className="bg-primary" style={{ width: (summary.paid / summary.expenses * 100) + "%" }} /><span className="bg-destructive/75" style={{ width: (summary.pendingExpenses / summary.expenses * 100) + "%" }} /></>}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg bg-secondary/55 p-3"><span className="text-xs text-muted-foreground">Pago</span><div className="mt-1 personal-positive font-bold text-lg tabular-nums">{brl(summary.paid)}</div></div>
                  <div className="rounded-lg bg-secondary/55 p-3"><span className="text-xs text-muted-foreground">Pendente</span><div className="mt-1 personal-negative font-bold text-lg tabular-nums">{brl(summary.pendingExpenses)}</div></div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 text-sm">
                  <div><span className="text-muted-foreground">Gastos fixos</span><p className="font-semibold mt-1">{brl(summary.fixed)}</p></div>
                  <div><span className="text-muted-foreground">Gastos variáveis</span><p className="font-semibold mt-1">{brl(summary.variable)}</p></div>
                </div>
              </section>
              <section className="relative overflow-hidden rounded-xl border border-primary/20 bg-primary/[0.055] p-5 flex flex-col justify-between gap-6">
                <div><div className="flex items-center gap-2 text-sm font-semibold"><Wallet className="h-4 w-4 text-primary" /> Após compromissos</div>
                  <p className={`mt-3 text-3xl sm:text-[34px] font-extrabold tracking-tight tabular-nums ${summary.afterCommitments < 0 ? "personal-negative" : "personal-positive"}`}>{brl(summary.afterCommitments)}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Resultado do mês descontando todas as despesas pendentes.</p>
                </div>
                <div className="border-t border-primary/15 pt-4 flex items-end justify-between gap-3"><div><p className="text-xs text-muted-foreground">Receitas a receber</p><p className="mt-1 text-xl font-bold tabular-nums">{brl(summary.pendingIncome)}</p></div><Link to="/pessoal" search={{secao:"receitas"}} className="text-xs personal-positive font-semibold hover:underline">Ver receitas</Link></div>
              </section>
            </div>
            <div className="grid gap-4 xl:grid-cols-[1fr_1.3fr]">
              <section className={panel}>
                <h2 className="font-bold">Despesas por categoria</h2>
                {summary.categories.length === 0 ? <p className="py-9 text-center text-sm text-muted-foreground">Nenhuma despesa neste mês.</p> :
                  <div className="mt-5 space-y-4">
                    {summary.categories.map(({category,value}) => <div key={category}><div className="flex justify-between gap-3 text-sm"><span className="truncate">{personalCategoryLabel(category)}</span><span className="font-semibold tabular-nums">{brl(value)}</span></div><div className="mt-2 h-1.5 rounded-full bg-secondary overflow-hidden"><div className="h-full rounded-full bg-primary" style={{width: (value / summary.expenses * 100) + "%"}} /></div></div>)}
                  </div>}
              </section>
              <section className={panel}>
                <div className="flex items-center justify-between gap-2"><h2 className="font-bold">Próximos compromissos</h2><Link to="/pessoal" search={{secao:"despesas"}} className="text-xs font-semibold personal-positive hover:underline">Ver despesas</Link></div>
                {summary.rows.filter((r) => r.kind === "expense" && r.status === "pending").length === 0 ? <p className="py-9 text-center text-sm text-muted-foreground">Nenhuma despesa pendente neste mês.</p> : <div className="mt-3 divide-y divide-border">
                  {summary.rows.filter((r) => r.kind === "expense" && r.status === "pending").sort((a,b) => a.due_date.localeCompare(b.due_date)).slice(0,5).map((row) => <div key={row.id} className="flex items-center gap-3 py-3"><div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground"><span aria-hidden="true">{personalCategoryEmoji(row.category)}</span></div><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{row.description}</p><p className="text-xs text-muted-foreground">{formatPersonalDate(row.due_date)}</p></div><StatusTag row={row} /><span className="shrink-0 text-sm font-semibold personal-negative tabular-nums">{brl(outstandingAmount(row))}</span></div>)}
                </div>}
              </section>
            </div>
            <section className="rounded-xl border border-border bg-card overflow-hidden">
              <div className="flex items-center justify-between gap-2 p-4 sm:p-5"><h2 className="font-bold">Últimos lançamentos</h2><Link to="/pessoal" search={{secao:"lancamentos"}} className="text-xs font-semibold personal-positive hover:underline">Ver todos</Link></div>
              {renderRows([...summary.rows].sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0, 6), "Nenhum lançamento ainda. Comece adicionando uma receita ou despesa.")}
            </section>
          </>}

          {section === "cartoes" && <div className="personal-split">
            <CardEditor key={"card-"+formVersion} inline userId={userId} close={()=>setFormVersion(v=>v+1)} refresh={refresh}/>
            <div className="min-w-0">{cards.length === 0 ? <section className={panel + " text-center py-10"}>
              <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-xl bg-primary/10 personal-positive"><CreditCard className="h-6 w-6" /></div>
              <h2 className="font-semibold">Nenhum cartão cadastrado</h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Cadastre um nome e o limite para acompanhar as compras.</p>
            </section> : <div className="personal-account-grid">
              {cards.map((card) => {
                const total = personalCardTotal(summary.rows, card.id);
                return <section key={card.id} className="rounded-xl border border-border bg-card overflow-hidden">
                  <div className="bg-primary/[0.07] border-b border-border p-4 flex items-center gap-3">
                    <div className="personal-emoji" aria-hidden="true">💳</div>
                    <div className="min-w-0 flex-1"><h2 className="font-bold truncate">{card.name}</h2><p className="text-xs text-muted-foreground">{card.credit_limit != null ? "Limite cadastrado: " + brl(card.credit_limit) : "Cartão pessoal"}</p></div>
                    <Button variant="ghost" size="icon" aria-label={"Editar " + card.name} onClick={() => setDialog({type:"card",card})}><Edit3 className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" disabled={busy === card.id} aria-label={"Excluir " + card.name} onClick={() => removeCard(card)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
                  </div>
                  <div className="p-4">
                    <p className="text-xs text-muted-foreground">Despesas do mês</p><p className="mt-1 text-2xl font-bold tabular-nums">{brl(total.total)}</p>{card.credit_limit!=null&&<><div className="mt-3 h-1.5 rounded-full bg-secondary overflow-hidden"><div className="h-full rounded-full bg-primary" style={{width:Math.min(100,total.pending/card.credit_limit*100)+"%"}} /></div><p className="mt-1 text-[11px] text-muted-foreground">Em aberto no mês: {Math.round(total.pending/card.credit_limit*100)}% do limite cadastrado</p></>}
                    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3"><div><p className="text-xs text-muted-foreground">Pagas</p><p className="mt-1 personal-positive font-bold">{brl(total.settled)}</p></div><div><p className="text-xs text-muted-foreground">A pagar</p><p className="mt-1 personal-negative font-bold">{brl(total.pending)}</p></div></div>
                    <Button variant="outline" size="sm" className="mt-4 w-full" onClick={() => setDialog({type:"transaction",kind:"expense",cardId:card.id})}><Plus className="h-4 w-4" /> Lançar despesa</Button>
                  </div>
                </section>;
              })}
            </div>}</div>
          </div>}

          {ledgerSections && <div className={inlineEntry?"personal-split":"min-w-0"}>
            {inlineEntry && <TransactionEditor key={section+month+formVersion} inline userId={userId} defaultKind={initialKind} defaultType={section==="gastos-fixos"?"fixed":"variable"} lockedKind={section!=="lancamentos"} lockedType={section==="gastos-fixos"||section==="gastos-variaveis"} date={date} cards={cards} accounts={accounts} rows={rows} close={()=>setFormVersion(v=>v+1)} refresh={refresh}/>}
            <section className="personal-list min-w-0 overflow-hidden rounded-xl border border-border bg-card">
            <div className="personal-list-header space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">{section === "cartoes" ? "Compras nos cartões" : section === "despesas" ? "Todas as despesas" : section === "receitas" ? "Todos os recebimentos" : pendingSection ? "Lançamentos em aberto até o fim do mês selecionado" : section === "gastos-fixos" ? "Despesas fixas" : section === "gastos-variaveis" ? "Despesas variáveis" : "Movimentações"}</h2><span className="text-xs text-muted-foreground">{filtered.length} registro{filtered.length===1?"":"s"}</span></div>
              {(expenseView || section==="receitas") && <div className="personal-mini-stats"><MiniMetric label={section==="receitas"?"Total recebido":"Total lançado"} value={brl(section==="receitas"?filteredPaid:filteredTotal)} tone={section==="receitas"?"positive":"normal"}/><MiniMetric label={section==="receitas"?"A receber":"Pago"} value={brl(section==="receitas"?filteredPending:filteredPaid)} tone={section==="receitas"?"normal":"positive"}/><MiniMetric label={section==="receitas"?"Total lançado":"Em aberto"} value={brl(section==="receitas"?filteredTotal:filteredPending)} tone={section==="receitas"?"normal":"negative"}/></div>}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[150px] max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9 h-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar lançamento..." aria-label="Buscar lançamento" /></div>
                {!pendingSection && <div className="flex items-center gap-2"><ListFilter className="h-4 w-4 text-muted-foreground" /><select aria-label="Filtrar por situação" className="input w-auto h-9" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | PersonalStatus)}><option value="all">Todos os status</option><option value="settled">Baixados</option><option value="pending">Pendentes</option></select></div>}
                {section === "despesas" && <select aria-label="Tipo de despesa" className="input w-auto h-9" value={expenseFilter} onChange={(e) => setExpenseFilter(e.target.value as "all" | PersonalExpenseType)}><option value="all">Todos os tipos</option><option value="fixed">Fixas</option><option value="variable">Variáveis</option></select>}
              </div>
            </div>
            {renderRows(filtered, "Nenhum lançamento encontrado no período.")}
          </section></div>}
          {section === "resumo" && <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard label="Receitas previstas" value={brl(summary.received+summary.pendingIncome)} icon={ArrowDownLeft} />
              <StatCard label="Receitas recebidas" value={brl(summary.received)} icon={Check} tone="success" />
              <StatCard label="Despesas pagas" value={brl(summary.paid)} icon={Receipt} tone="danger" />
              <StatCard label="Resultado após compromissos" value={brl(summary.afterCommitments)} icon={Wallet} tone={summary.afterCommitments<0?"danger":"success"} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <section className={panel}><h2 className="font-bold mb-4">Balanço por vencimento</h2><div className="divide-y divide-border">{[["Receitas a receber",summary.pendingIncome],["Despesas a pagar",summary.pendingExpenses],["Gastos fixos",summary.fixed],["Gastos variáveis",summary.variable],["Resultado realizado",summary.result]].map(([label,value])=><div key={String(label)} className="flex justify-between gap-3 py-3 text-sm"><span>{label}</span><strong>{brl(Number(value))}</strong></div>)}</div></section>
              <section className={panel}><h2 className="font-bold mb-4">Despesas por categoria</h2>{summary.categories.length===0?<p className="text-sm text-muted-foreground py-6">Nenhuma despesa no mês.</p>:summary.categories.map(c=><div key={c.category} className="py-2"><div className="flex justify-between gap-3 text-sm"><span>{personalCategoryLabel(c.category)}</span><strong>{brl(c.value)}</strong></div><div className="mt-2 h-1.5 rounded-full bg-secondary overflow-hidden"><div className="h-full rounded-full bg-primary" style={{width:c.value/summary.expenses*100+"%"}} /></div></div>)}</section>
            </div>
          </>}
          {section === "parcelamentos" && <div className="personal-split"><InstallmentEditor key={month+formVersion} inline userId={userId} date={date} cards={cards} rows={rows} close={()=>setFormVersion(v=>v+1)} refresh={refresh}/><InstallmentsView rows={rows} renderRows={renderRows}/></div>}
          {section === "baixas-parciais" && <PaymentHistory rows={rows} payments={payments} accounts={accounts} month={month} onOpen={changeStatus}/>}
          {section === "extrato" && <StatementView rows={rows} payments={payments} accounts={accounts} movements={movements} month={month}/>}
          {resourceSection && <AccountWorkspace key={section} userId={userId} section={section} accounts={accounts} rows={rows} payments={payments} movements={movements} refresh={refresh}/>}
        </>}

        {dialog?.type === "transaction" && <TransactionEditor key={dialog.row?.id ?? dialog.cardId ?? dialog.kind} userId={userId} row={dialog.row} defaultKind={dialog.kind} defaultType={dialog.expenseType} defaultCard={dialog.cardId} date={date} cards={cards} accounts={accounts} rows={rows} close={() => setDialog(null)} refresh={refresh} />}
        {dialog?.type === "payment" && <PaymentDialog key={dialog.row.id} userId={userId} row={rows.find(r=>r.id===dialog.row.id)??dialog.row} payments={payments} accounts={accounts} close={()=>setDialog(null)} refresh={refresh} />}
        {dialog?.type === "card" && <CardEditor userId={userId} card={dialog.card} close={() => setDialog(null)} refresh={refresh} />}
      </div>
    </AppShell>
  );
}

function MiniMetric({label,value,tone="normal"}:{label:string;value:string;tone?:"normal"|"positive"|"negative"}) {return <div className="personal-mini-metric"><span>{label}</span><strong className={tone==="positive"?"personal-positive":tone==="negative"?"personal-negative":""}>{value}</strong></div>;}

function StatusTag({ row }: { row: PersonalTransaction }) {
  const settled = row.status === "settled";
  const overdue = !settled && row.due_date < localDate();
  const label = settled ? (row.kind === "income" ? "Recebido" : "Pago") : paidAmount(row)>0 ? (overdue ? "Parcial · atrasado" : "Parcial") : overdue ? "Atrasado" : "Pendente";
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-semibold ${settled ? "bg-primary/10 personal-positive" : overdue ? "bg-destructive/10 personal-negative" : "bg-warning/10 personal-warning"}`}>{label}</span>;
}

function TransactionsTable({ rows, cards, busy, onEdit, onStatus, onDelete, empty }: {
  rows: PersonalTransaction[]; cards: Map<string,string>; busy: string | null;
  onEdit: (row: PersonalTransaction) => void; onStatus: (row: PersonalTransaction) => void;
  onDelete: (row: PersonalTransaction) => void; empty: string;
}) {
  if (!rows.length) return <div className="border-t border-border px-4 py-10 text-center text-sm text-muted-foreground">{empty}</div>;
  return <div className="personal-table-wrap overflow-x-auto">
    <table className="personal-table w-full text-left text-sm">
      <thead className="border-y border-border bg-secondary/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"><tr><th className="px-4 py-3">Descrição</th><th className="px-4 py-3">Categoria</th><th className="px-4 py-3">Vencimento</th><th className="px-4 py-3 text-right">Valor</th><th className="px-4 py-3">Situação</th><th className="px-4 py-3 text-right">Ações</th></tr></thead>
      <tbody className="divide-y divide-border">
        {rows.map((row) => <tr key={row.id} className="hover:bg-secondary/25 transition-colors">
          <td className="personal-cell-description"><div className="flex items-center gap-2"><div className="min-w-0"><p className="truncate font-medium" title={row.description}>{row.description}</p><p className="truncate text-xs text-muted-foreground">{row.card_id ? cards.get(row.card_id) ?? "Cartão" : row.kind === "income" ? "Receita" : row.expense_type === "fixed" ? "Despesa fixa" : "Despesa variável"}{row.installment_count ? " · "+row.installment_number+"/"+row.installment_count : ""}</p>{row.notes&&<p className="truncate text-[11px] text-muted-foreground" title={row.notes}>{row.notes}</p>}</div></div></td>
          <td className="personal-cell-category"><span className="personal-category-chip">{personalCategoryLabel(row.category)}</span></td>
          <td className="personal-cell-date whitespace-nowrap text-muted-foreground">{formatPersonalDate(row.due_date)}</td>
          <td className={`personal-cell-value whitespace-nowrap text-right font-semibold tabular-nums ${row.kind === "income" ? "personal-positive" : "personal-negative"}`}>{row.kind === "income" ? "+" : "−"} {brl(row.amount)}{paidAmount(row)>0 && outstandingAmount(row)>0 && <p className="mt-1 text-xs font-normal text-muted-foreground">Em aberto: {brl(outstandingAmount(row))}</p>}</td>
          <td className="personal-cell-status"><StatusTag row={row} /></td>
          <td className="personal-cell-actions"><div className="flex justify-end items-center gap-0.5">
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy === row.id} title={row.status === "settled" ? "Gerenciar baixas" : "Registrar baixa"} aria-label={row.status === "settled" ? "Gerenciar baixas" : "Registrar baixa"} onClick={() => onStatus(row)}>{busy === row.id ? <Loader2 className="h-4 w-4 animate-spin" /> : row.status === "settled" ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4 personal-positive" />}</Button>
            <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={"Editar " + row.description} onClick={() => onEdit(row)}><Edit3 className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy === row.id} aria-label={"Excluir " + row.description} onClick={() => onDelete(row)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
          </div></td>
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm font-medium">{label}{children}</label>;
}

function TransactionEditor({ userId, row, defaultKind, defaultType, defaultCard, date, cards, accounts, rows, close, refresh, inline=false, lockedKind=false, lockedType=false }: {
  userId: string; row?: PersonalTransaction; defaultKind?: PersonalKind; defaultType?: PersonalExpenseType; defaultCard?: string; date: string;
  cards: PersonalCard[]; accounts: PersonalAccount[]; rows: PersonalTransaction[]; close: () => void; refresh: () => Promise<void>;
  inline?:boolean; lockedKind?:boolean; lockedType?:boolean;
}) {
  const [kind, setKind] = useState<PersonalKind>(row?.kind ?? defaultKind ?? "expense");
  const [description, setDescription] = useState(row?.description ?? "");
  const [category, setCategory] = useState(row?.category ?? "");
  const [customCategory,setCustomCategory] = useState(false);
  const [amount, setAmount] = useState(row ? String(row.amount) : "");
  const [due, setDue] = useState(row?.due_date ?? date);
  const [type, setType] = useState<PersonalExpenseType>(row?.expense_type ?? defaultType ?? "variable");
  const [status, setStatus] = useState<PersonalStatus>(row?.status ?? (inline && defaultKind==="income"?"settled":"pending"));
  const [settledDate, setSettledDate] = useState(row?.settled_date ?? (defaultKind==="income"?date:localDate()));
  const [card, setCard] = useState(row?.card_id ?? defaultCard ?? "");
  const [notes,setNotes]=useState(row?.notes??"");
  const [bank,setBank]=useState("");
  const [saving, setSaving] = useState(false);
  const locked = !!row && paidAmount(row)>0;
  const [repeatMonths,setRepeatMonths] = useState("1");
  const options=personalCategoryOptions(rows,kind);
  if(category&&!options.includes(category)&&!customCategory)options.push(category);
  const title=row?"Editar lançamento":kind==="income"?"Novo recebimento":lockedType&&type==="fixed"?"Novo gasto fixo":lockedType?"Novo gasto variável":"Nova despesa";
  const submitLabel=row?"Salvar alterações":kind==="income"?"Registrar recebimento":lockedType&&type==="fixed"?"Salvar gasto fixo":lockedType?"Salvar gasto variável":"Salvar lançamento";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if(saving)return;
    const value = Number(amount.replace(",", "."));
    if (!description.trim() || !category.trim() || !Number.isFinite(value) || value <= 0 || !due || (!row && status === "settled" && !settledDate)) { toast.error("Preencha os campos obrigatórios com valores válidos."); return; }
    const payload = { kind, description: description.trim(), category: category.trim(), amount: Math.round(value * 100) / 100, due_date: due, expense_type: kind === "expense" ? type : "variable", status, settled_date: status === "settled" ? settledDate : null, card_id: kind === "expense" && card ? card : null, notes:notes.trim() };
    setSaving(true);
    try {
      const table = (supabase as any).from("personal_transactions");
      const {status:initialStatus,settled_date:initialSettled,...editable}=payload;
      const months=!row&&kind==="expense"&&type==="fixed"?Number(repeatMonths):1;
      const newRows=months>1?monthlyDueDates(due,months).map((dueDate,i)=>({...editable,due_date:dueDate,status:i===0?initialStatus:"pending",settled_date:i===0?initialSettled:null})): [payload];
      const { error } = row ? await table.update(editable).eq("user_id",userId).eq("id",row.id).select("id").single() : await (supabase as any).rpc("personal_register_transactions",{_items:newRows,_bank_id:status==="settled"&&bank?bank:null});
      if (error) throw error;
      await refresh();
      toast.success(row ? "Lançamento atualizado." : months>1 ? `${months} despesas mensais cadastradas.` : kind==="income"?"Recebimento registrado.":"Gasto cadastrado.");
      close();
    } catch { toast.error("Não foi possível salvar o lançamento. Confira os campos e tente novamente."); }
    finally { setSaving(false); }
  }

  const fields=<form onSubmit={submit} className="personal-form space-y-3">
    {!lockedKind&&<div className="grid grid-cols-2 gap-2">
      <Button size="sm" type="button" disabled={locked} variant={kind === "expense" ? "default" : "outline"} onClick={() => { setKind("expense"); if (kind !== "expense") {setCategory("");setCustomCategory(false);setStatus("pending");} }}><ArrowUpRight className="h-4 w-4" /> Despesa</Button>
      <Button size="sm" type="button" disabled={locked || !!row?.installment_group_id} variant={kind === "income" ? "default" : "outline"} onClick={() => { setKind("income"); if (kind !== "income") {setCategory("");setCustomCategory(false);setSettledDate(due);} }}><ArrowDownLeft className="h-4 w-4" /> Receita</Button>
    </div>}
    <Field label="Descrição"><Input required maxLength={180} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={kind === "expense" ? "Ex.: Aluguel, mercado..." : "Ex.: Salário"} /></Field>
    <div className="personal-form-pair">
      <Field label="Valor (R$)"><Input disabled={locked} required type="number" min="0.01" step="0.01" max="999999999999.99" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" /></Field>
      <Field label={kind==="income"?"Data":"Vencimento"}><Input required type="date" value={due} onChange={(e) => {setDue(e.target.value);if(kind==="income"&&!row)setSettledDate(e.target.value);}} /></Field>
    </div>
    <Field label="Categoria"><select required className="input" value={customCategory?"__new__":category} onChange={e=>{setCustomCategory(e.target.value==="__new__");setCategory(e.target.value==="__new__"?"":e.target.value);}}><option value="">Selecione a categoria</option>{options.map(c=><option key={c} value={c}>{personalCategoryLabel(c)}</option>)}<option value="__new__">＋ Nova categoria</option></select></Field>
    {customCategory&&<Field label="Nome da nova categoria"><Input required maxLength={60} value={category} onChange={e=>setCategory(e.target.value)} placeholder="Ex.: 🐕 Cuidados do pet" /></Field>}
    {kind==="expense"&&<div className={lockedType?"":"grid gap-3 sm:grid-cols-2"}>
      {!lockedType&&<Field label="Tipo de despesa"><select className="input" value={type} onChange={(e) => setType(e.target.value as PersonalExpenseType)}><option value="variable">Variável</option><option value="fixed">Fixa</option></select></Field>}
      {cards.length>0&&<Field label="Cartão (opcional)"><select className="input" value={card} onChange={(e) => setCard(e.target.value)}><option value="">Sem cartão</option>{cards.map((c) => <option key={c.id} value={c.id}>💳 {c.name}</option>)}</select></Field>}
    </div>}
    {!row&&<Field label="Situação"><select className="input" value={status} onChange={(e) => {setStatus(e.target.value as PersonalStatus);if(kind==="income")setSettledDate(due);}}><option value="pending">⏳ Pendente</option><option value="settled">{kind === "expense" ? "✅ Pago" : "✅ Recebido"}</option></select></Field>}
    {!row&&status==="settled"&&<>{kind==="expense"&&<Field label="Data do pagamento"><Input type="date" required value={settledDate} onChange={(e) => setSettledDate(e.target.value)} /></Field>}<Field label="Banco (opcional)"><select className="input" value={bank} onChange={e=>setBank(e.target.value)}><option value="">Sem conta vinculada</option>{accounts.filter(a=>a.kind==="bank").map(a=><option key={a.id} value={a.id}>🏦 {a.name}</option>)}</select></Field></>}
    {!row&&kind==="expense"&&type==="fixed"&&<Field label="Repetir mensalmente"><select className="input" value={repeatMonths} onChange={e=>setRepeatMonths(e.target.value)}><option value="1">Apenas este mês</option><option value="3">3 meses</option><option value="6">6 meses</option><option value="12">12 meses</option></select></Field>}
    {locked&&<p className="text-xs text-muted-foreground">Para alterar o valor ou tipo, estorne as baixas primeiro.</p>}
    <Field label="Observação (opcional)"><textarea className="input min-h-[65px] resize-y py-2" maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Detalhes do lançamento" /></Field>
    <div className={inline?"pt-1":"flex justify-end gap-2 pt-1"}>{!inline&&<Button type="button" variant="outline" disabled={saving} onClick={close}>Cancelar</Button>}<Button className={inline?"w-full":""} type="submit" disabled={saving}>{saving&&<Loader2 className="h-4 w-4 animate-spin" />}{submitLabel}</Button></div>
  </form>;
  if(inline)return <section className="personal-form-card"><div className="flex items-center gap-3 mb-4"><div className="personal-emoji" aria-hidden="true">{kind==="income"?"💵":type==="fixed"?"📅":"🧾"}</div><h2 className="font-bold">{title}</h2></div>{fields}</section>;
  return <Dialog open onOpenChange={(open) => { if (!open && !saving) close(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>Este registro não altera os dados da empresa.</DialogDescription></DialogHeader>{fields}</DialogContent></Dialog>;
}

function CardEditor({ userId, card, close, refresh, inline=false }: { userId: string; card?: PersonalCard; close: () => void; refresh: () => Promise<void>; inline?:boolean }) {
  const [name, setName] = useState(card?.name ?? "");
  const [limit, setLimit] = useState(card?.credit_limit != null ? String(card.credit_limit) : "");
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if(saving)return;
    const value = limit.trim() ? Number(limit.replace(",", ".")) : null;
    if (!name.trim() || (value !== null && (!Number.isFinite(value) || value <= 0))) { toast.error("Informe um nome e um limite válido."); return; }
    setSaving(true);
    try {
      const payload = { name: name.trim(), credit_limit: value };
      const table = (supabase as any).from("personal_cards");
      const request = card ? table.update(payload).eq("user_id", userId).eq("id", card.id) : table.insert({...payload,user_id:userId});
      const { error } = await request.select("id").single();
      if (error) throw error;
      await refresh();
      toast.success("Cartão salvo.");
      close();
    } catch { toast.error("Não foi possível salvar o cartão."); }
    finally { setSaving(false); }
  }
  const fields=<form onSubmit={submit} className="personal-form space-y-3">
        <Field label="Nome do cartão"><Input required maxLength={80} value={name} placeholder="Ex.: Cartão principal" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Limite (R$, opcional)"><Input type="number" min="0.01" max="999999999999.99" step="0.01" value={limit} placeholder="0,00" onChange={(e) => setLimit(e.target.value)} /></Field>
        <div className={inline?"pt-1":"flex justify-end gap-2 pt-1"}>{!inline&&<Button type="button" variant="outline" disabled={saving} onClick={close}>Cancelar</Button>}<Button className={inline?"w-full":""} type="submit" disabled={saving}>{saving && <Loader2 className="h-4 w-4 animate-spin" />} Salvar cartão</Button></div>
      </form>;
  if(inline)return <section className="personal-form-card"><div className="flex items-center gap-3 mb-4"><div className="personal-emoji" aria-hidden="true">💳</div><div><h2 className="font-bold">Novo cartão</h2><p className="text-xs text-muted-foreground">Sem número ou senha</p></div></div>{fields}</section>;
  return <Dialog open onOpenChange={open=>{if(!open&&!saving)close();}}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Editar cartão</DialogTitle><DialogDescription>Cadastre somente nome e limite do cartão.</DialogDescription></DialogHeader>{fields}</DialogContent></Dialog>;
}
