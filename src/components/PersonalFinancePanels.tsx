import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { CreditCard, Wallet, PiggyBank, Landmark, TrendingUp, Building2, Plus, Edit3, Trash2, Loader2, ArrowUpDown, Receipt, ArrowDownLeft, ArrowUpRight, Check, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatCard } from "@/components/AppShell";
import { supabase } from "@/integrations/supabase/client";
import { brl } from "@/lib/format";
import { toast } from "sonner";
import { accountBalances, personalNetWorth, personalStatement, formatPersonalDate, localDate, outstandingAmount, paidAmount, splitInstallments, cents, personalMonthRange, personalAccountEmoji, PERSONAL_GOAL_EMOJIS, personalCategoryLabel, personalCategoryOptions, type PersonalAccount, type PersonalAccountKind, type PersonalCard, type PersonalMovement, type PersonalPayment, type PersonalSection, type PersonalTransaction } from "@/lib/personal-finance";

const panel = "rounded-xl border border-border bg-card p-4 sm:p-5 min-w-0";
const labels: Record<PersonalAccountKind,string>={bank:"Conta bancária",jar:"Cofrinho",investment:"Investimento",asset:"Bem",liability:"Dívida"};
const icons = {bank:Landmark,jar:PiggyBank,investment:TrendingUp,asset:Building2,liability:Wallet};
const money = (v:string)=>Number(v.replace(",","."));
type Refresh = ()=>Promise<void>;

function Field({label,children}:{label:string;children:ReactNode}) { return <label className="grid gap-1.5 text-sm font-medium">{label}{children}</label>; }
function Empty({children}:{children:ReactNode}) {return <div className="p-8 text-center text-sm text-muted-foreground">{children}</div>;}
function showError(error:unknown,message:string) {const e=error as {code?:string;message?:string}; toast.error(e.code==="23503"?"Este registro tem movimentações vinculadas. Remova os vínculos antes de excluí-lo.":e.code==="P0001"&&e.message?e.message:message);}

export function PaymentDialog({userId,row,payments,accounts,close,refresh}:{userId:string;row:PersonalTransaction;payments:PersonalPayment[];accounts:PersonalAccount[];close:()=>void;refresh:Refresh}) {
  const paid=payments.filter(p=>p.transaction_id===row.id);
  const [remaining,setRemaining]=useState(outstandingAmount(row));
  const [history,setHistory]=useState(paid);
  const [amount,setAmount]=useState(String(outstandingAmount(row)||""));
  const [date,setDate]=useState(localDate());
  const [bank,setBank]=useState("");
  const [busy,setBusy]=useState(false);
  const names=new Map(accounts.map(a=>[a.id,a.name]));
  async function save(e:FormEvent){
    e.preventDefault();const value=money(amount);
    if(!Number.isFinite(value)||cents(value)<=0||cents(value)>cents(remaining)||!date){toast.error("Informe um valor maior que zero e até o saldo pendente.");return;}
    setBusy(true);
    try{
      const {data,error}=await (supabase as any).from("personal_payments").insert({user_id:userId,transaction_id:row.id,amount:value,payment_date:date,bank_id:bank||null}).select("id,transaction_id,amount,payment_date,bank_id,created_at").single();
      if(error)throw error;setHistory(old=>[...old,{...data,amount:Number(data.amount)}]);setRemaining(old=>(cents(old)-cents(value))/100);setAmount("");await refresh();toast.success("Baixa registrada.");
    }catch(e){showError(e,"Não foi possível registrar a baixa.");}finally{setBusy(false);}
  }
  async function undo(p:PersonalPayment){
    if(!window.confirm("Estornar esta baixa e voltar o valor para o saldo pendente?"))return;setBusy(true);
    try{const {error}=await (supabase as any).from("personal_payments").delete().eq("id",p.id).eq("user_id",userId).select("id").single();if(error)throw error;setHistory(old=>old.filter(x=>x.id!==p.id));setRemaining(old=>(cents(old)+cents(p.amount))/100);await refresh();toast.success("Baixa estornada.");}catch(e){showError(e,"Não foi possível estornar a baixa.");}finally{setBusy(false);}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)close();}}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
    <DialogHeader><DialogTitle>{row.kind==="income"?"Registrar recebimento":"Registrar pagamento"}</DialogTitle><DialogDescription>{row.description} · informe o valor total ou parcial.</DialogDescription></DialogHeader>
    <div className="grid grid-cols-2 gap-2 rounded-lg bg-secondary p-3"><div><p className="text-xs text-muted-foreground">Valor lançado</p><p className="font-bold">{brl(row.amount)}</p></div><div><p className="text-xs text-muted-foreground">Saldo pendente</p><p className="font-bold personal-negative">{brl(remaining)}</p></div></div>
    {remaining>0&&<form className="space-y-3" onSubmit={save}>
      <div className="grid grid-cols-2 gap-3"><Field label="Valor da baixa (R$)"><Input required type="number" min="0.01" max={remaining} step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field><Field label="Data"><Input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field></div>
      <Field label="Conta bancária (opcional)"><select className="input" value={bank} onChange={e=>setBank(e.target.value)}><option value="">Sem conta vinculada</option>{accounts.filter(a=>a.kind==="bank").map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <Button type="submit" disabled={busy} className="w-full">{busy&&<Loader2 className="h-4 w-4 animate-spin"/>} Confirmar baixa</Button>
    </form>}
    <div><h3 className="font-semibold text-sm mb-2">Histórico de baixas</h3>{!history.length?<p className="text-xs text-muted-foreground">Nenhuma baixa registrada.</p>:<div className="divide-y divide-border">{history.map(p=><div key={p.id} className="flex gap-2 items-center py-2"><div className="flex-1 min-w-0"><p className="text-sm font-medium">{brl(p.amount)} · {formatPersonalDate(p.payment_date)}</p><p className="text-xs text-muted-foreground">{p.bank_id?names.get(p.bank_id)??"Conta":"Sem conta vinculada"}</p></div><Button disabled={busy} variant="ghost" size="sm" onClick={()=>undo(p)}><Trash2 className="h-4 w-4 text-destructive"/> Estornar</Button></div>)}</div>}</div>
    <DialogFooter><Button variant="outline" onClick={close} disabled={busy}>Fechar</Button></DialogFooter>
  </DialogContent></Dialog>;
}

export function InstallmentEditor({userId,date,cards,rows,close,refresh,inline=false}:{userId:string;date:string;cards:PersonalCard[];rows:PersonalTransaction[];close:()=>void;refresh:Refresh;inline?:boolean}){
  const [name,setName]=useState("");const [category,setCategory]=useState("Outros");const [customCategory,setCustomCategory]=useState(false);const [total,setTotal]=useState("");const [count,setCount]=useState("3");const [first,setFirst]=useState(date);const [card,setCard]=useState("");const [busy,setBusy]=useState(false);
  let preview: ReturnType<typeof splitInstallments>=[];try{preview=splitInstallments(money(total),Number(count),first);}catch{}
  async function save(e:FormEvent){e.preventDefault();if(busy)return;if(!name.trim()||!category.trim()||!preview.length){toast.error("Confira os dados do parcelamento.");return;}setBusy(true);
    try{const group=crypto.randomUUID();const payload=preview.map(p=>({user_id:userId,kind:"expense",description:name.trim(),category:category.trim(),expense_type:"variable",amount:p.amount,due_date:p.due_date,status:"pending",card_id:card||null,installment_group_id:group,installment_number:p.number,installment_count:preview.length}));const {error}=await (supabase as any).from("personal_transactions").insert(payload);if(error)throw error;await refresh();toast.success("Parcelamento cadastrado.");close();}catch(e){showError(e,"Não foi possível criar as parcelas.");}finally{setBusy(false);}
  }
  const fields=<form onSubmit={save} className="personal-form space-y-3"><Field label="Descrição"><Input required maxLength={180} value={name} onChange={e=>setName(e.target.value)} placeholder="Ex.: compra de eletrodoméstico"/></Field><Field label="Categoria"><select className="input" required value={customCategory?"__new__":category} onChange={e=>{setCustomCategory(e.target.value==="__new__");setCategory(e.target.value==="__new__"?"":e.target.value);}}>{personalCategoryOptions(rows,"expense").map(c=><option key={c} value={c}>{personalCategoryLabel(c)}</option>)}<option value="__new__">＋ Nova categoria</option></select></Field>{customCategory&&<Field label="Nova categoria"><Input required maxLength={60} value={category} onChange={e=>setCategory(e.target.value)}/></Field>}<div className="grid grid-cols-2 gap-3"><Field label="Valor total (R$)"><Input required type="number" step="0.01" min="0.02" value={total} onChange={e=>setTotal(e.target.value)}/></Field><Field label="Parcelas"><Input required type="number" min="2" max="120" step="1" value={count} onChange={e=>setCount(e.target.value)}/></Field></div><div className="grid gap-3 sm:grid-cols-2"><Field label="Primeiro vencimento"><Input required type="date" value={first} onChange={e=>setFirst(e.target.value)}/></Field><Field label="Cartão (opcional)"><select className="input" value={card} onChange={e=>setCard(e.target.value)}><option value="">Sem cartão</option>{cards.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field></div>
    {preview.length>0&&<div className="rounded-lg border border-border bg-secondary/40 p-3"><p className="text-sm font-semibold">{preview.length} parcelas · {brl(preview.reduce((a,p)=>a+p.amount,0))}</p><div className="mt-2 max-h-32 overflow-auto space-y-1">{preview.map(p=><div key={p.number} className="flex justify-between text-xs"><span>{p.number}/{preview.length} · {formatPersonalDate(p.due_date)}</span><span>{brl(p.amount)}</span></div>)}</div></div>}
    <div className={inline?"pt-1":"flex justify-end gap-2"}>{!inline&&<Button type="button" variant="outline" disabled={busy} onClick={close}>Cancelar</Button>}<Button className={inline?"w-full":""} type="submit" disabled={busy||!preview.length}>{busy&&<Loader2 className="h-4 w-4 animate-spin"/>} Criar parcelas</Button></div></form>;
  if(inline)return <section className="personal-form-card"><div className="flex gap-3 items-center mb-4"><div className="personal-emoji" aria-hidden="true">🗓️</div><h2 className="font-bold">Novo parcelamento</h2></div>{fields}</section>;
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)close();}}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>Novo parcelamento</DialogTitle><DialogDescription>As parcelas serão lançadas nos meses de vencimento.</DialogDescription></DialogHeader>{fields}</DialogContent></Dialog>;
}

export function InstallmentsView({rows,renderRows}:{rows:PersonalTransaction[];renderRows:(rows:PersonalTransaction[],empty:string)=>ReactNode}){
  const groups=new Map<string,PersonalTransaction[]>();for(const r of rows)if(r.installment_group_id){const group=groups.get(r.installment_group_id)??[];group.push(r);groups.set(r.installment_group_id,group);}
  if(!groups.size)return <div className={panel}><Empty>Nenhum parcelamento. Cadastre uma compra parcelada para acompanhar os vencimentos.</Empty></div>;
  return <div className="grid gap-3">{Array.from(groups,([id,items])=>{const sorted=[...items].sort((a,b)=>(a.installment_number??0)-(b.installment_number??0));const total=items.reduce((s,r)=>s+cents(r.amount),0)/100;const remaining=items.reduce((s,r)=>s+cents(outstandingAmount(r)),0)/100;const first=sorted[0];return <details key={id} className="rounded-xl border border-border bg-card overflow-hidden"><summary className="cursor-pointer p-4 sm:p-5"><div className="inline-flex flex-wrap items-center justify-between gap-3 w-[95%]"><div><p className="font-bold">{personalCategoryLabel(first.category).split(" ")[0]} {first.description}</p><p className="text-xs text-muted-foreground mt-1">{items.filter(r=>outstandingAmount(r)===0).length} de {items.length} parcelas cadastradas quitadas</p></div><div className="text-right"><p className="font-semibold">{brl(total)}</p><p className="text-xs personal-negative">Em aberto: {brl(remaining)}</p></div></div><div className="mt-3 h-2 rounded-full bg-secondary overflow-hidden"><div className="h-full bg-primary" style={{width:total?100*(total-remaining)/total+"%":"0%"}}/></div></summary>{renderRows(sorted,"Sem parcelas")}</details>;})}</div>;
}

export function PaymentHistory({rows,payments,accounts,month,onOpen}:{rows:PersonalTransaction[];payments:PersonalPayment[];accounts:PersonalAccount[];month:string;onOpen:(r:PersonalTransaction)=>void}){
  const {start,end}=personalMonthRange(month);const map=new Map(rows.map(r=>[r.id,r]));const names=new Map(accounts.map(a=>[a.id,a.name]));const filtered=payments.filter(p=>p.payment_date>=start&&p.payment_date<end).sort((a,b)=>b.payment_date.localeCompare(a.payment_date));
  return <section className={panel}><h2 className="font-bold mb-3">Histórico de baixas no mês</h2>{!filtered.length?<Empty>Nenhuma baixa registrada neste mês.</Empty>:<div className="divide-y divide-border">{filtered.map(p=>{const r=map.get(p.transaction_id);return <div key={p.id} className="py-3 flex items-center gap-3"><div className="flex-1 min-w-0"><p className="text-sm font-medium truncate">{r?.description??"Lançamento"}</p>{r&&<p className="text-[11px] text-muted-foreground">{personalCategoryLabel(r.category)}</p>}<p className="mt-1 text-xs text-muted-foreground">{formatPersonalDate(p.payment_date)} · {p.bank_id?names.get(p.bank_id)??"Conta":"Sem conta vinculada"}</p></div><p className="font-semibold tabular-nums">{brl(p.amount)}</p>{r&&<Button variant="outline" size="sm" onClick={()=>onOpen(r)}>Detalhes</Button>}</div>})}</div>}</section>;
}

export function StatementView({rows,payments,accounts,movements,month}:{rows:PersonalTransaction[];payments:PersonalPayment[];accounts:PersonalAccount[];movements:PersonalMovement[];month:string}){
  const [bank,setBank]=useState("");const entries=personalStatement(rows,payments,accounts,movements,month,bank||undefined);
  const inflow=entries.reduce((n,e)=>n+Math.max(cents(e.signed),0),0)/100;const outflow=entries.reduce((n,e)=>n+Math.max(-cents(e.signed),0),0)/100;
  return <div className="space-y-4"><div className="grid gap-3 sm:grid-cols-3"><StatCard label="Entradas" value={brl(inflow)} tone="success" icon={ArrowDownLeft}/><StatCard label="Saídas" value={brl(outflow)} tone="danger" icon={ArrowUpRight}/><StatCard label="Movimentação líquida" value={brl(inflow-outflow)} icon={Wallet}/></div><section className="rounded-xl border border-border bg-card overflow-hidden"><div className="p-4 flex flex-wrap gap-3 items-center justify-between"><div><h2 className="font-bold">Extrato de movimentações</h2><p className="text-xs text-muted-foreground">Por data de pagamento ou transferência. Transferências internas não são receitas ou despesas.</p></div><select aria-label="Conta bancária" className="input w-auto" value={bank} onChange={e=>setBank(e.target.value)}><option value="">Todas as contas</option>{accounts.filter(a=>a.kind==="bank").map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></div>{!entries.length?<Empty>Nenhuma movimentação neste mês.</Empty>:<div className="overflow-x-auto"><table className="min-w-[560px] w-full text-sm text-left"><thead className="bg-secondary/50 border-y border-border text-xs text-muted-foreground"><tr><th className="p-3">Data</th><th className="p-3">Movimentação</th><th className="p-3">Conta</th><th className="p-3 text-right">Valor</th></tr></thead><tbody className="divide-y divide-border">{entries.map(e=><tr key={e.id}><td className="p-3 whitespace-nowrap">{formatPersonalDate(e.date)}</td><td className="p-3 font-medium"><span aria-hidden="true" className="mr-1.5">{e.kind==="income"?"💵":e.kind==="expense"?"🧾":e.kind==="transfer"?"↔️":"🏦"}</span>{e.label}</td><td className="p-3 text-muted-foreground">{e.account}</td><td className={'p-3 text-right whitespace-nowrap font-semibold '+(e.signed<0?"personal-negative":e.signed>0?"personal-positive":"")}>{e.kind==="transfer"&&!bank?"Transferência · "+brl(e.amount): (e.signed<0?"− ":"+ ")+brl(Math.abs(e.signed))}</td></tr>)}</tbody></table></div>}</section></div>;
}

export function AccountWorkspace({userId,section,accounts,rows,payments,movements,refresh}:{userId:string;section:PersonalSection;accounts:PersonalAccount[];rows:PersonalTransaction[];payments:PersonalPayment[];movements:PersonalMovement[];refresh:Refresh}){
  const [editing,setEditing]=useState<{kind:PersonalAccountKind;account?:PersonalAccount}|null>(null);const [moving,setMoving]=useState<PersonalAccount|null>(null);const [busy,setBusy]=useState<string|null>(null);const [formVersion,setFormVersion]=useState(0);
  const balances=useMemo(()=>accountBalances(accounts,rows,payments,movements),[accounts,rows,payments,movements]);const wealth=personalNetWorth(accounts,balances);
  const kind:PersonalAccountKind=section==="bancos"?"bank":section==="cofrinhos"?"jar":section==="investimentos"?"investment":"asset";
  const list=section==="patrimonio"?accounts.filter(a=>a.kind==="asset"||a.kind==="liability"):accounts.filter(a=>a.kind===kind);
  const total=section==="bancos"?wealth.bank:section==="cofrinhos"?wealth.jar:section==="investimentos"?wealth.investment:wealth.net;
  async function remove(a:PersonalAccount){if(!window.confirm("Excluir "+a.name+"?"))return;setBusy(a.id);try{const {error}=await (supabase as any).from("personal_accounts").delete().eq("id",a.id).eq("user_id",userId).select("id").single();if(error)throw error;await refresh();toast.success("Registro excluído.");}catch(e){showError(e,"Não foi possível excluir.");}finally{setBusy(null);}}
  async function undoMovement(m:PersonalMovement){if(!window.confirm("Excluir esta movimentação manual? Os saldos serão recalculados."))return;setBusy(m.id);try{const {error}=await (supabase as any).from("personal_account_movements").delete().eq("id",m.id).eq("user_id",userId).select("id").single();if(error)throw error;await refresh();toast.success("Movimentação excluída.");}catch(e){showError(e,"Não foi possível excluir o movimento.");}finally{setBusy(null);}}
  const nameMap=new Map(accounts.map(a=>[a.id,a.name]));
  const ids=new Set(list.map(a=>a.id));
  const accountMoves=movements.filter(m=>ids.has(m.from_account_id??"")||ids.has(m.to_account_id??"")).sort((a,b)=>b.movement_date.localeCompare(a.movement_date)).slice(0,20);
  const inline=section==="bancos"||section==="investimentos";
  const cards=<section className={section==="cofrinhos"?"min-w-0":panel}>
    {section==="cofrinhos"?<div className="flex flex-wrap items-center justify-between gap-3 mb-4"><div><h2 className="font-bold">Meus cofrinhos</h2><p className="text-xs text-muted-foreground">{list.length} meta{list.length===1?"":"s"} · {brl(total)} reservado</p></div><Button onClick={()=>setEditing({kind:"jar"})}><Plus className="h-4 w-4"/> Novo cofrinho</Button></div>:<div className="flex flex-wrap justify-between gap-2 items-center mb-4"><div><h2 className="font-bold">{section==="patrimonio"?"Bens e dívidas":section==="bancos"?"Minhas contas":"Meus investimentos"}</h2><p className="text-xs text-muted-foreground mt-1">{list.length} registro{list.length===1?"":"s"}</p></div>{section==="patrimonio"&&<div className="flex gap-2"><Button variant="outline" size="sm" onClick={()=>setEditing({kind:"liability"})}><Plus className="h-4 w-4"/> Dívida</Button><Button size="sm" onClick={()=>setEditing({kind})}><Plus className="h-4 w-4"/> Bem</Button></div>}</div>}
    {!list.length?<div className="rounded-xl border border-dashed border-border bg-card"><Empty>{section==="cofrinhos"?"Ainda não há metas. Crie seu primeiro cofrinho para começar.":"Nenhum registro cadastrado."}</Empty></div>:<div className={section==="cofrinhos"?"personal-goal-grid":"personal-account-grid"}>
      {list.map(a=>{
        const balance=balances.get(a.id)??Number(a.opening_amount);
        const displayed=a.kind==="investment"||a.kind==="asset"||a.kind==="liability"?a.current_value??balance:balance;
        const ratio=a.target_amount?Math.max(0,balance/a.target_amount*100):0;
        const remaining=a.target_amount?Math.max(0,cents(a.target_amount)-cents(balance))/100:0;
        return <article key={a.id} className={a.kind==="jar"?"personal-goal-card":"personal-account-card"}>
          <div className="flex items-start gap-3">
            <div className="personal-emoji" aria-hidden="true">{personalAccountEmoji(a)}</div>
            <div className="flex-1 min-w-0"><h3 className="font-semibold truncate" title={a.name}>{a.name}</h3><p className="text-xs text-muted-foreground mt-0.5">{a.kind==="jar"?(a.target_date?"Até "+formatPersonalDate(a.target_date):"Sem prazo definido"):labels[a.kind]}</p></div>
            <div className="flex gap-0.5 shrink-0"><Button size="icon" variant="ghost" className="h-8 w-8" aria-label={"Editar "+a.name} onClick={()=>setEditing({kind:a.kind,account:a})}><Edit3 className="h-4 w-4"/></Button><Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy===a.id} aria-label={"Excluir "+a.name} onClick={()=>remove(a)}><Trash2 className="h-4 w-4 text-destructive"/></Button></div>
          </div>
          <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1 justify-between"><p className={'text-2xl font-bold tracking-tight tabular-nums '+(a.kind==="liability"||displayed<0?"personal-negative":"")}>{brl(displayed)}</p>{a.kind==="jar"&&a.target_amount!=null&&<span className="text-xs text-muted-foreground">de {brl(a.target_amount)}</span>}</div>
          {a.kind==="jar"&&a.target_amount!=null&&<><div className="mt-3 h-2 rounded-full bg-secondary overflow-hidden" role="progressbar" aria-label={"Progresso de "+a.name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,Math.round(ratio))}><div className="personal-goal-progress h-full rounded-full" style={{width:Math.min(100,ratio)+"%"}}/></div><div className="mt-2 flex justify-between gap-2 text-xs"><span className="personal-positive font-semibold">{Math.round(ratio)}% atingido</span><span className="text-muted-foreground">{remaining>0?"Faltam "+brl(remaining):"🎉 Meta atingida!"}</span></div></>}
          {a.kind==="investment"&&<p className="mt-2 text-xs text-muted-foreground">Aportes líquidos: {brl(balance)}{a.current_value==null?"":" · Valor atual informado manualmente"}</p>}
          {a.notes&&<p className="text-xs text-muted-foreground mt-3 break-words">{a.notes}</p>}
          {["bank","jar","investment"].includes(a.kind)&&<Button variant="outline" size="sm" className="mt-5 w-full" onClick={()=>setMoving(a)}>{a.kind==="jar"?<PiggyBank className="h-4 w-4"/>:<ArrowUpDown className="h-4 w-4"/>}{a.kind==="jar"?"Depositar ou retirar":"Movimentar"}</Button>}
        </article>;
      })}
    </div>}
  </section>;
  return <div className="space-y-4">
    {section==="patrimonio"?<><div className="grid gap-3 sm:grid-cols-3"><StatCard label="Patrimônio líquido" value={brl(wealth.net)} tone={wealth.net<0?"danger":"success"} icon={Wallet}/><StatCard label="Total de ativos" value={brl(wealth.assets)} icon={Building2}/><StatCard label="Dívidas e obrigações" value={brl(wealth.liability)} tone="danger" icon={Receipt}/></div><section className={panel}><h2 className="font-bold mb-3">Composição do patrimônio</h2><div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[["🏦 Bancos",wealth.bank],["🐷 Cofrinhos",wealth.jar],["📈 Investimentos",wealth.investment],["🏡 Outros bens",wealth.asset]].map(([label,value])=><div key={String(label)} className="rounded-lg bg-secondary/50 p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="font-bold mt-1">{brl(Number(value))}</p></div>)}</div><p className="mt-3 text-xs text-muted-foreground">Contas, reservas e investimentos já estão incluídos.</p></section></>:section!=="cofrinhos"&&<div className="grid gap-3 sm:grid-cols-2"><StatCard label={section==="bancos"?"Saldo das contas":"Valor informado dos investimentos"} value={brl(total)} tone="success" icon={icons[kind]}/><StatCard label="Registros cadastrados" value={String(list.length)} icon={icons[kind]}/></div>}
    {inline?<div className="personal-split"><AccountEditor key={kind+formVersion} inline userId={userId} kind={kind} close={()=>setFormVersion(v=>v+1)} refresh={refresh}/>{cards}</div>:cards}
    {section!=="patrimonio"&&<section className={panel}><h2 className="font-bold mb-3">Movimentações recentes</h2>{!accountMoves.length?<Empty>Nenhuma movimentação manual.</Empty>:<div className="divide-y divide-border">{accountMoves.map(m=><div key={m.id} className="flex items-center gap-3 py-3"><div className="personal-emoji personal-emoji-small" aria-hidden="true">↔️</div><div className="min-w-0 flex-1"><p className="font-medium text-sm truncate">{m.description}</p><p className="text-xs text-muted-foreground">{formatPersonalDate(m.movement_date)} · {m.from_account_id?nameMap.get(m.from_account_id):"Externo"} → {m.to_account_id?nameMap.get(m.to_account_id):"Externo"}</p></div><p className="font-semibold">{brl(m.amount)}</p><Button variant="ghost" size="icon" disabled={busy===m.id} aria-label="Excluir movimentação" onClick={()=>undoMovement(m)}><Trash2 className="h-4 w-4 text-destructive"/></Button></div>)}</div>}</section>}
    {editing&&<AccountEditor userId={userId} kind={editing.kind} account={editing.account} close={()=>setEditing(null)} refresh={refresh}/>}
    {moving&&<MovementDialog userId={userId} account={moving} accounts={accounts} balance={balances.get(moving.id)??0} close={()=>setMoving(null)} refresh={refresh}/>}
  </div>;
}

function AccountEditor({userId,kind,account,close,refresh,inline=false}:{userId:string;kind:PersonalAccountKind;account?:PersonalAccount;close:()=>void;refresh:Refresh;inline?:boolean}){
  const [name,setName]=useState(account?.name??"");
  const [opening,setOpening]=useState(String(account?.opening_amount??0));
  const [target,setTarget]=useState(account?.target_amount==null?"":String(account.target_amount));
  const [current,setCurrent]=useState(account?.current_value==null?"":String(account.current_value));
  const [notes,setNotes]=useState(account?.notes??"");
  const [emoji,setEmoji]=useState(account?.emoji??"");
  const [targetDate,setTargetDate]=useState(account?.target_date??"");
  const [busy,setBusy]=useState(false);
  const asset=kind==="asset"||kind==="liability"; const valueInput=asset||kind==="investment";
  const title=(account?"Editar ":kind==="bank"?"Nova ":kind==="investment"?"Novo ":"Adicionar ")+labels[kind].toLowerCase();
  async function save(e:FormEvent){
    e.preventDefault(); if(busy)return;
    const start=asset?0:money(opening),goal=target?money(target):null,value=current?money(current):null;
    if(!name.trim()||!Number.isFinite(start)||(kind!=="bank"&&start<0)||(goal!==null&&(!Number.isFinite(goal)||goal<=0))||(value!==null&&(!Number.isFinite(value)||value<0))||(asset&&value===null)){toast.error("Confira os valores informados.");return;}
    setBusy(true);
    try{
      const payload={name:name.trim(),opening_amount:start,target_amount:kind==="jar"?goal:null,current_value:valueInput?value:null,notes:notes.trim(),emoji:kind==="jar"?emoji:"",target_date:kind==="jar"&&targetDate?targetDate:null};
      const table=(supabase as any).from("personal_accounts");
      const req=account?table.update(payload).eq("user_id",userId).eq("id",account.id):table.insert({...payload,user_id:userId,kind});
      const {error}=await req.select("id").single();if(error)throw error;
      await refresh();toast.success("Registro salvo.");close();
    }catch(e){showError(e,"Não foi possível salvar o registro.");}finally{setBusy(false);}
  }
  const fields=<form className="personal-form space-y-3" onSubmit={save}>
    <Field label="Nome"><Input required maxLength={100} value={name} onChange={e=>setName(e.target.value)} placeholder={kind==="bank"?"Ex.: Itaú, Nubank":kind==="jar"?"Ex.: Viagem, carro":kind==="investment"?"Ex.: CDB":"Nome do bem ou dívida"} /></Field>
    {kind==="jar"&&<div><p className="text-sm font-medium mb-2">Escolha um emoji</p><div className="personal-emoji-picker" role="group" aria-label="Emoji do cofrinho"><button type="button" aria-pressed={!emoji} onClick={()=>setEmoji("")} className="personal-emoji-option" title="Automático">✨</button>{PERSONAL_GOAL_EMOJIS.map(value=><button type="button" key={value} aria-label={"Emoji "+value} aria-pressed={emoji===value} onClick={()=>setEmoji(value)} className="personal-emoji-option">{value}</button>)}</div></div>}
    {!asset&&<Field label={kind==="investment"?"Valor inicial aportado (R$)":"Saldo inicial (R$)"}><Input required type="number" step="0.01" min={kind==="bank"?undefined:"0"} value={opening} onChange={e=>setOpening(e.target.value)}/></Field>}
    {kind==="jar"&&<div className="personal-form-pair"><Field label="Meta (R$, opcional)"><Input type="number" min="0.01" step="0.01" value={target} onChange={e=>setTarget(e.target.value)}/></Field><Field label="Prazo (opcional)"><Input type="date" value={targetDate} onChange={e=>setTargetDate(e.target.value)}/></Field></div>}
    {valueInput&&<Field label={asset?"Valor atual (R$)":"Valor atual informado (opcional)"}><Input required={asset} type="number" min="0" step="0.01" value={current} onChange={e=>setCurrent(e.target.value)}/></Field>}
    <Field label="Observação (opcional)"><textarea className="input min-h-[65px] py-2 resize-y" maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)}/></Field>
    <div className={inline?"pt-1":"flex justify-end gap-2 pt-1"}>{!inline&&<Button type="button" variant="outline" disabled={busy} onClick={close}>Cancelar</Button>}<Button className={inline?"w-full":""} type="submit" disabled={busy}>{busy&&<Loader2 className="h-4 w-4 animate-spin"/>}{account?"Salvar alterações":kind==="jar"?"Criar cofrinho":"Salvar"}</Button></div>
  </form>;
  if(inline)return <section className="personal-form-card"><div className="flex items-center gap-3 mb-4"><div className="personal-emoji" aria-hidden="true">{kind==="bank"?"🏦":"📈"}</div><div><h2 className="font-bold">{title}</h2><p className="text-xs text-muted-foreground">Cadastro manual</p></div></div>{fields}</section>;
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)close();}}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{kind==="bank"?"Use apenas um apelido e o saldo inicial.":"Controle manual, separado da empresa."}</DialogDescription></DialogHeader>{fields}</DialogContent></Dialog>;
}

function MovementDialog({userId,account,accounts,balance,close,refresh}:{userId:string;account:PersonalAccount;accounts:PersonalAccount[];balance:number;close:()=>void;refresh:Refresh}){
  const [dir,setDir]=useState<"in"|"out">("in");const [other,setOther]=useState("");const [amount,setAmount]=useState("");const [date,setDate]=useState(localDate());const [name,setName]=useState("");const [busy,setBusy]=useState(false);
  const others=accounts.filter(a=>a.kind==="bank"&&a.id!==account.id);
  async function save(e:FormEvent){e.preventDefault();const val=money(amount);if(!Number.isFinite(val)||cents(val)<=0||!date||(dir==="out"&&account.kind!=="bank"&&cents(val)>cents(balance))){toast.error("Informe um valor válido e confira o saldo disponível.");return;}setBusy(true);try{const {error}=await (supabase as any).from("personal_account_movements").insert({user_id:userId,from_account_id:dir==="out"?account.id:other||null,to_account_id:dir==="in"?account.id:other||null,amount:val,movement_date:date,description:name.trim()||(dir==="in"?(account.kind==="investment"?"Aporte":"Depósito"):(account.kind==="investment"?"Resgate":"Retirada"))});if(error)throw error;await refresh();toast.success("Movimentação registrada.");close();}catch(e){showError(e,"Não foi possível registrar a movimentação.");}finally{setBusy(false);}}
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)close();}}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Movimentar {account.name}</DialogTitle><DialogDescription>Registre um depósito, retirada ou transferência manual. Nenhuma transferência real será realizada.</DialogDescription></DialogHeader><form onSubmit={save} className="space-y-3"><div className="grid grid-cols-2 gap-2"><Button type="button" variant={dir==="in"?"default":"outline"} onClick={()=>setDir("in")}>{account.kind==="investment"?"Aporte":"Entrada"}</Button><Button type="button" variant={dir==="out"?"default":"outline"} onClick={()=>setDir("out")}>{account.kind==="investment"?"Resgate":"Saída"}</Button></div><Field label={dir==="in"?"Origem do valor":"Destino do valor"}><select className="input" value={other} onChange={e=>setOther(e.target.value)}><option value="">Fora das contas cadastradas</option>{others.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></Field><div className="grid grid-cols-2 gap-3"><Field label="Valor (R$)"><Input required type="number" min=".01" step=".01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field><Field label="Data"><Input required type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field></div><Field label="Descrição (opcional)"><Input maxLength={180} value={name} onChange={e=>setName(e.target.value)}/></Field><DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={close}>Cancelar</Button><Button type="submit" disabled={busy}>{busy&&<Loader2 className="h-4 w-4 animate-spin"/>} Registrar</Button></DialogFooter></form></DialogContent></Dialog>;
}
