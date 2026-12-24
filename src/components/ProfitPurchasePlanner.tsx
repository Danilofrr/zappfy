import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calculator, ClipboardCopy, Loader2, Package, RefreshCw, Save, ShoppingCart, Target, TrendingUp, AlertTriangle, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useStore } from "@/lib/store";
import { useInventoryAdvisor } from "@/hooks/use-inventory-advisor";
import { supabase } from "@/integrations/supabase/client";
import { brl } from "@/lib/format";
import { addProfitDays, buildProfitPurchasePlan, businessDay, money, profitWindow, summarizeProfitRecords, type ProfitLoss, type ProfitPeriod, type ProfitStrategy } from "@/lib/profit-purchase-plan";
import type { PurchaseSuggestion } from "@/components/InventoryAdvisor";
import { toast } from "sonner";

type Scenario = { goal: string; period: ProfitPeriod; budget: string; operating: string; strategy: ProfitStrategy; boxes: Record<string, number> };
const PERIODS: { value: ProfitPeriod; label: string }[] = [
  {value:"cycle",label:"Ciclo 15 a 15"}, {value:"month",label:"Este mês"},
  {value:"30",label:"Próximos 30 dias"}, {value:"60",label:"Próximos 60 dias"}, {value:"90",label:"Próximos 90 dias"},
];
const STRATEGIES: { value: ProfitStrategy; label: string; help: string }[] = [
  {value:"conservative",label:"Conservadora",help:"80% da demanda histórica; prioriza giro comprovado."},
  {value:"balanced",label:"Equilibrada",help:"100% da demanda histórica; combina giro e retorno."},
  {value:"growth",label:"Crescimento",help:"120% da demanda histórica; depende de vender mais que o normal."},
];
const numberFormat = new Intl.NumberFormat("pt-BR", {maximumFractionDigits:1});
const dateLabel = (key: string) => key.split("-").reverse().join("/");
const field = "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2.5 text-sm";
function initialScenario(goal:number): Scenario {
  return {goal:goal>0?String(goal):"", period:"cycle", budget:"", operating:"", strategy:"balanced", boxes:{}};
}
function restoreScenario(raw: string | null, fallback: Scenario): Scenario {
  if(!raw) return fallback;
  try {
    const data = JSON.parse(raw);
    const safeMoney = (value: unknown, fallbackValue: string) => typeof value==="string" && (value==="" || (Number.isFinite(Number(value)) && Number(value)>=0 && Number(value)<=1e10)) ? value : fallbackValue;
    const boxes: Record<string,number> = Object.create(null);
    for(const [key,value] of Object.entries(data.boxes || {})) {
      if(typeof value==="number" && Number.isInteger(value) && value>=1 && value<=10000) boxes[key]=value;
    }
    return {
      goal:safeMoney(data.goal,fallback.goal), budget:safeMoney(data.budget,""), operating:safeMoney(data.operating,""),
      period:PERIODS.some(p=>p.value===data.period)?data.period:fallback.period,
      strategy:STRATEGIES.some(p=>p.value===data.strategy)?data.strategy:fallback.strategy, boxes,
    };
  } catch { return fallback; }
}
function Kpi({label,value,hint,tone=""}:{label:string;value:string;hint?:string;tone?:string}) {
  return <div className="min-w-0 rounded-xl border border-border bg-card p-4"><div className="text-xs font-medium text-muted-foreground">{label}</div><div className={"mt-2 break-words text-xl font-extrabold tabular-nums sm:text-2xl "+tone}>{value}</div>{hint&&<p className="mt-1 text-xs text-muted-foreground">{hint}</p>}</div>;
}
export function ProfitPurchasePlanner({storeId,onCreatePurchase}:{storeId:string;onCreatePurchase:(items:PurchaseSuggestion[])=>void}) {
  const {state,access,loading:storeLoading}=useStore();
  const advisor=useInventoryAdvisor();
  const [scenario,setScenario]=useState<Scenario>(()=>initialScenario(state.settings.monthlyProfitGoal));
  const [loaded,setLoaded]=useState(false);
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState<"all"|"buy">("all");
  const [limit,setLimit]=useState(40);
  const owner=Boolean(access?.isOwner && access.storeId===storeId);
  const today=businessDay();
  const storageKey="zappfy:profit-purchase-plan:v1:"+storeId;
  useEffect(()=>{
    if(storeLoading || !owner) return;
    if(!loaded){
      const initial=initialScenario(state.settings.monthlyProfitGoal);
      try {setScenario(restoreScenario(window.localStorage.getItem(storageKey),initial));}
      catch {setScenario(initial);}
      setLoaded(true);
    }
  },[storeLoading,owner,loaded,storageKey,state.settings.monthlyProfitGoal]);
  const update=<K extends keyof Scenario>(key:K,value:Scenario[K])=>setScenario(old=>({...old,[key]:value}));
  const losses=useQuery<ProfitLoss[]>({
    queryKey:["profit-plan-returns",storeId,today], enabled:owner && loaded, staleTime:60_000,
    queryFn:async()=>{
      if(!owner) throw new Error("Acesso indisponível");
      const result:ProfitLoss[]=[];
      // Fetch in pages so a large store cannot silently lose after-sales costs.
      for(let offset=0;;offset+=500){
        const {data,error}=await (supabase.from("returns" as any) as any).select("return_date,value_at_risk,status")
          .eq("store_id",storeId).gte("return_date",addProfitDays(today,-32))
          .order("return_date",{ascending:true}).order("id",{ascending:true}).range(offset,offset+499);
        if(error) throw error;
        const rows=(data||[]) as ProfitLoss[];
        result.push(...rows);
        if(rows.length<500) break;
      }
      return result;
    }
  });
  const windowRange=useMemo(()=>profitWindow(scenario.period,today),[scenario.period,today]);
  const historical=useMemo(()=>summarizeProfitRecords(state,losses.data??[],addProfitDays(today,-30),today),[state,losses.data,today]);
  const recorded=useMemo(()=>summarizeProfitRecords(state,losses.data??[],windowRange.start,windowRange.start>today?windowRange.start:addProfitDays(today,1)),[state,losses.data,windowRange,today]);
  const estimatedOperating= Math.max(recorded.operating,money(historical.operating/30*windowRange.days));
  const operating=scenario.operating===""?estimatedOperating:Number(scenario.operating);
  const goal=Number(scenario.goal);
  const budget=scenario.budget===""?null:Number(scenario.budget);
  const valid=Number.isFinite(goal)&&goal>0&&goal<=1e10&&Number.isFinite(operating)&&operating>=0&&operating<=1e10&&(budget===null||(Number.isFinite(budget)&&budget>=0&&budget<=1e10));
  const ready=owner&&loaded&&!storeLoading&&!advisor.loading&&!advisor.error&&Boolean(advisor.forecast)&&!losses.isLoading&&!losses.error&&Boolean(losses.data);
  const plan=useMemo(()=>ready&&valid?buildProfitPurchasePlan({
    products:state.products,sales:advisor.sales,pending:advisor.pending,window:windowRange,
    strategy:scenario.strategy,leadDays:advisor.settings.leadDays,boxSizes:scenario.boxes,
    goal,budget,estimatedOperating:operating,recordedGross:recorded.gross,recordedOperating:recorded.operating,
  }):null,[ready,valid,state.products,advisor.sales,advisor.pending,advisor.settings.leadDays,windowRange,scenario.strategy,scenario.boxes,goal,budget,operating,recorded.gross,recorded.operating]);
  const purchases=plan?.rows.filter(r=>r.buyQuantity>0)??[];
  const rows=useMemo(()=>plan?.rows.filter(r=>(filter==="all"||r.buyQuantity>0)&&
    (r.product.name+" "+r.product.category).toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")))??[],[plan,filter,search]);
  const refresh=()=>{void advisor.refresh();void losses.refetch();};
  const save=()=>{
    if(!valid) return;
    try{window.localStorage.setItem(storageKey,JSON.stringify(scenario));toast.success("Cenário salvo neste dispositivo.");}
    catch{toast.error("Não foi possível salvar neste dispositivo.");}
  };
  const copy=async()=>{
    if(!plan||!purchases.length) return;
    const lines=["PLANO DE COMPRAS — ZAPPFY","Período: "+dateLabel(windowRange.start)+" a "+dateLabel(addProfitDays(windowRange.end,-1)),
      "Meta líquida: "+brl(goal),"Investimento em novas compras: "+brl(plan.investment),"",
      ...purchases.map(r=>r.product.name+": "+r.buyQuantity+" un"+(r.boxSize>1?" ("+r.buyQuantity/r.boxSize+" caixas de "+r.boxSize+")":"")+" — "+brl(r.investment)),
      "", "Confirme preços, prazo e disponibilidade com o fornecedor."];
    try{await navigator.clipboard.writeText(lines.join("\n"));toast.success("Lista copiada.");}catch{toast.error("Não foi possível copiar.");}
  };
  if(!owner) return null;
  if(!loaded || storeLoading || advisor.loading || (losses.isLoading&&!losses.data)) return <div className="rounded-2xl border border-border bg-card p-10 text-center"><Loader2 className="mx-auto mb-3 h-7 w-7 animate-spin text-primary"/><p className="font-semibold">Calculando vendas, estoque e despesas…</p></div>;
  if(advisor.error || losses.error || !advisor.forecast || !losses.data) return <div className="rounded-2xl border border-destructive/30 bg-card p-6"><p className="font-semibold">Não foi possível consultar todos os dados do planejamento.</p><p className="mt-1 text-sm text-muted-foreground">Nenhuma compra foi criada. Atualize para evitar sugestões incompletas.</p><Button className="mt-3" variant="outline" onClick={refresh}>Tentar novamente</Button></div>;
  return <div className="space-y-5">
    <section className="rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/10 via-card to-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl"><div className="mb-2 flex items-center gap-2 text-sm font-semibold text-primary"><Target className="h-5 w-5"/> Metas de lucro</div>
          <h2 className="text-2xl font-extrabold tracking-tight">Quanto você quer lucrar?</h2>
          <p className="mt-1 text-sm text-muted-foreground">A Zappfy calcula o que vender e o que comprar com base no histórico da loja, sem comprar automaticamente.</p>
        </div>
        <Button variant="outline" size="sm" onClick={refresh} disabled={advisor.refreshing||losses.isFetching}><RefreshCw className={"mr-2 h-4 w-4 "+(advisor.refreshing||losses.isFetching?"animate-spin":"")}/>Atualizar dados</Button>
      </div>
    </section>
    <div className="grid gap-4 xl:grid-cols-[minmax(320px,1fr)_minmax(0,1.6fr)]">
      <section className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <div className="flex items-center gap-2"><Calculator className="h-5 w-5 text-primary"/><h3 className="font-bold">Configurar planejamento</h3></div>
        <div><Label htmlFor="profit-goal">Meta de lucro líquido (R$)</Label><Input className="mt-1.5 text-lg font-bold" id="profit-goal" type="number" min="0.01" max="10000000000" step="0.01" inputMode="decimal" placeholder="30000" value={scenario.goal} onChange={e=>update("goal",e.target.value)}/></div>
        <div><Label htmlFor="profit-period">Período</Label><select id="profit-period" className={field+" mt-1.5"} value={scenario.period} onChange={e=>update("period",e.target.value as ProfitPeriod)}>{PERIODS.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select>
          <p className="mt-1 text-xs text-muted-foreground">{dateLabel(windowRange.start)} — {dateLabel(addProfitDays(windowRange.end,-1))} · {windowRange.remainingDays} dias de vendas futuras</p></div>
        <div><Label htmlFor="profit-budget">Capital disponível para novas compras (R$)</Label><Input className="mt-1.5" id="profit-budget" type="number" min="0" step="0.01" inputMode="decimal" placeholder="Sem limite (opcional)" value={scenario.budget} onChange={e=>update("budget",e.target.value)}/></div>
        <div><Label htmlFor="profit-operating">Despesas totais estimadas do período (R$)</Label><Input className="mt-1.5" id="profit-operating" type="number" min="0" step="0.01" inputMode="decimal" placeholder={String(estimatedOperating)} value={scenario.operating} onChange={e=>update("operating",e.target.value)}/>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground"><span>Estimativa automática: {brl(estimatedOperating)}</span>{scenario.operating!==""&&<button className="font-semibold text-primary underline" type="button" onClick={()=>update("operating","")}>Usar estimativa</button>}</div>
          <p className="mt-1 text-xs text-muted-foreground">Base: últimos 30 dias, incluindo anúncios, taxas registradas, entregas, perdas e demais gastos. Revise despesas futuras e impostos não registrados.</p>
          {operating<recorded.operating&&<p className="mt-1 text-xs text-destructive">As despesas já registradas ({brl(recorded.operating)}) serão respeitadas.</p>}
        </div>
        <fieldset><legend className="mb-2 text-sm font-medium">Estratégia de venda</legend><div className="space-y-2">{STRATEGIES.map(s=><label key={s.value} className={"flex cursor-pointer gap-3 rounded-xl border p-3 "+(scenario.strategy===s.value?"border-primary bg-primary/5":"border-border")}><input className="mt-0.5 accent-primary" type="radio" name="profit-strategy" checked={scenario.strategy===s.value} onChange={()=>update("strategy",s.value)}/><span><span className="block text-sm font-semibold">{s.label}</span><span className="block text-xs text-muted-foreground">{s.help}</span></span></label>)}</div></fieldset>
        <Button variant="outline" className="w-full" onClick={save} disabled={!valid}><Save className="mr-2 h-4 w-4"/>Salvar cenário neste dispositivo</Button>
      </section>
      <section className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-5">
        <h3 className="flex items-center gap-2 font-bold"><TrendingUp className="h-5 w-5 text-primary"/> Resultado projetado</h3>
        {!plan ? <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Informe uma meta positiva e valores válidos para calcular o plano.</div> : <>
          <div className="grid grid-cols-2 gap-3">
            <Kpi label="Lucro líquido projetado" value={brl(plan.projectedProfit)} tone={plan.projectedProfit>=goal?"text-primary":"text-foreground"}/>
            <Kpi label="Compra sugerida" value={brl(plan.investment)} hint={plan.unitsToBuy+" unidades em "+purchases.length+" produtos"}/>
            <Kpi label="Resultado já registrado" value={brl(plan.recordedProfit)} hint="Pedidos não cancelados e despesas do período"/>
            <Kpi label="Faturamento futuro projetado" value={brl(plan.projectedRevenue)} hint={plan.unitsToSell+" unidades estimadas para vender"}/>
          </div>
          <div className="rounded-xl border border-border bg-secondary/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">Progresso da meta</span><span className="text-sm text-muted-foreground">{brl(goal)}</span></div>
            <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-primary" style={{width:Math.max(0,Math.min(100,plan.recordedProfit/goal*100))+"%"}}/></div>
            <div className="mt-2 flex justify-between gap-2 text-xs text-muted-foreground"><span>{numberFormat.format(Math.max(0,plan.recordedProfit/goal*100))}% registrado</span><span>Faltam {brl(Math.max(0,goal-plan.recordedProfit))}</span></div>
            {windowRange.remainingDays>0&&<p className="mt-3 text-sm">Lucro diário necessário: <b>{brl(Math.max(0,goal-plan.recordedProfit)/windowRange.remainingDays)}</b></p>}
          </div>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Margem futura do estoque e reposições previstas</span><strong>{brl(plan.existingGross)}</strong></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Margem futura das novas compras</span><strong>{brl(plan.futureGross-plan.existingGross)}</strong></div>
            <div className="flex justify-between gap-3"><span className="text-muted-foreground">Despesas restantes estimadas</span><strong className="text-destructive">− {brl(plan.remainingOperating)}</strong></div>
            <div className="flex justify-between gap-3 border-t border-border pt-2 font-bold"><span>Resultado líquido projetado</span><span>{brl(plan.projectedProfit)}</span></div>
          </div>
          <div className={"rounded-xl border p-4 text-sm "+(plan.shortfall>0?"border-amber-500/40 bg-amber-500/10":"border-primary/30 bg-primary/5")}>
            <div className="flex items-start gap-2">{plan.shortfall>0?<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500"/>:<Target className="mt-0.5 h-4 w-4 shrink-0 text-primary"/>}<div>
              <p className="font-semibold">{plan.shortfall>0?"Meta não atingida nesta simulação":"Meta alcançável neste cenário"}</p>
              <p className="mt-1 text-muted-foreground">{plan.shortfall>0?"Faltam "+brl(plan.shortfall)+(plan.demandCeiling<goal?". A demanda estimada, os prazos ou as reposições atrasadas limitam o resultado.":". Revise o capital e as quantidades por caixa."):"A compra respeita a demanda estimada. O resultado depende das vendas e despesas reais."}</p>
            </div></div>
          </div>
          {historical.count===0&&<p className="text-xs text-amber-600 dark:text-amber-400">Há poucos dados recentes para calcular despesas e potencial. Revise a estimativa antes de comprar.</p>}
          <p className="text-xs text-muted-foreground">Prazo do fornecedor: {advisor.settings.leadDays} dias (configurado no Assistente IA de Compras). Projeção usa preços/custos cadastrados, demanda de 30/60/90 dias e só inclui produtos com margem positiva. Mercadoria comprada não é lucro até ser vendida.</p>
        </>}
      </section>
    </div>
    {plan&&<section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-5">
        <div><h3 className="flex items-center gap-2 font-bold"><Package className="h-5 w-5 text-primary"/> Lista de compras sugerida</h3><p className="mt-1 text-sm text-muted-foreground">Informe unidades por caixa para arredondar a reposição ao lote do fornecedor.</p></div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={!purchases.length} onClick={()=>void copy()}><ClipboardCopy className="mr-1.5 h-4 w-4"/>Copiar lista</Button><Button size="sm" disabled={!purchases.length} onClick={()=>onCreatePurchase(purchases.map(r=>({productId:r.product.id,quantity:r.buyQuantity})))}><ShoppingCart className="mr-1.5 h-4 w-4"/>Preparar pedido de reposição</Button></div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
        <div className="relative min-w-36 flex-1"><Search className="absolute left-2.5 top-3 h-4 w-4 text-muted-foreground"/><Input className="pl-9" aria-label="Buscar produto no planejamento" placeholder="Buscar produto" value={search} onChange={e=>{setSearch(e.target.value);setLimit(40);}}/></div>
        <Button size="sm" variant={filter==="all"?"default":"outline"} onClick={()=>{setFilter("all");setLimit(40);}}>Todos ({plan.rows.length})</Button>
        <Button size="sm" variant={filter==="buy"?"default":"outline"} onClick={()=>{setFilter("buy");setLimit(40);}}>Comprar ({purchases.length})</Button>
      </div>
      {plan.lateProducts>0&&<p className="border-b border-border bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-400">⚠️ {plan.lateProducts} produto(s) com reposição atrasada: confira o recebimento na aba Compras antes de uma nova compra.</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[950px] text-sm"><thead className="bg-secondary/40 text-left text-xs text-muted-foreground"><tr>{["Produto / vendas 30·60·90 dias","Estoque / a caminho","Margem / un.","Previsão de venda","Unidades por caixa","Comprar","Investimento","Margem prevista"].map(h=><th className="px-4 py-3 font-medium" key={h}>{h}</th>)}</tr></thead><tbody>
        {!rows.length&&<tr><td className="p-8 text-center text-muted-foreground" colSpan={8}>Nenhum produto neste filtro.</td></tr>}
        {rows.slice(0,limit).map(row=><tr className="border-t border-border" key={row.product.id}>
          <td className="max-w-[260px] px-4 py-3"><div className="font-semibold">{row.product.name}</div><div className="mt-1 text-xs text-muted-foreground">{row.sales30} / {row.sales60} / {row.sales90} un.</div>{row.unavailableReason&&<div className="mt-1 text-xs text-muted-foreground">{row.unavailableReason}</div>}</td>
          <td className="px-4 py-3 tabular-nums"><strong>{Math.max(0,row.product.stock)}</strong> / {row.incoming}{row.overdue>0&&<div className="text-xs text-amber-600 dark:text-amber-400">{row.overdue} atrasadas</div>}</td>
          <td className="whitespace-nowrap px-4 py-3">{brl(row.unitMargin)}</td>
          <td className="px-4 py-3"><strong>{row.projectedSales}</strong><span className="text-xs text-muted-foreground"> / {row.expectedDemand}</span></td>
          <td className="px-4 py-3"><Input className="w-20" type="number" min="1" max="10000" step="1" aria-label={"Unidades por caixa de "+row.product.name} placeholder="1" value={scenario.boxes[row.product.id]??""} onChange={e=>{const v=Number(e.target.value);setScenario(prev=>{const next={...prev.boxes};if(!e.target.value) delete next[row.product.id];else if(Number.isInteger(v)&&v>=1&&v<=10000) next[row.product.id]=v;return {...prev,boxes:next};});}}/></td>
          <td className="px-4 py-3"><strong className={row.buyQuantity?"text-primary":""}>{row.buyQuantity} un.</strong>{row.buyQuantity>0&&row.boxSize>1&&<div className="text-xs text-muted-foreground">{row.buyQuantity/row.boxSize} caixa(s)</div>}{row.extraUnits>0&&<div className="text-xs text-amber-600 dark:text-amber-400">{row.extraUnits} excedentes</div>}</td>
          <td className="whitespace-nowrap px-4 py-3 font-medium">{brl(row.investment)}</td>
          <td className="whitespace-nowrap px-4 py-3 font-medium">{brl(row.gross)}</td>
        </tr>)}
      </tbody></table></div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-xs text-muted-foreground"><span>Caixas excedentes não contam como vendas nem lucro previsto. Produtos sem histórico ou com preços inadequados não geram compra automática.</span>{rows.length>limit&&<Button size="sm" variant="outline" onClick={()=>setLimit(v=>v+40)}>Mostrar mais ({rows.length-limit})</Button>}</div>
    </section>}
  </div>;
}
