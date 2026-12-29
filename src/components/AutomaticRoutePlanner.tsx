import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Bike, CalendarDays, CheckCircle2, ChevronDown, MapPin, Package, Route as RouteIcon, RotateCcw, Sparkles, Users, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useStore } from "@/lib/store";
import { addressText, mapsStopUrl, type RouteStop } from "@/lib/delivery-route-planner";
import { assignCourierSlot, balancedCounts, buildAutomaticRoutes, chooseOrders, editAutomaticRoutePreview, resolveRouteOrigin, suggestRouteOrigins, MAX_AUTO_COURIERS, MAX_AUTO_ORDERS, type AutomaticRoute, type DateRange } from "@/lib/automatic-route-planner";

type Courier = {id:string;name:string;active:boolean;is_online:boolean};
type Props = {
  storeId:string; day:string; today:string; range:DateRange; pending:RouteStop[]; couriers:Courier[];
  loading:boolean; saving:boolean; setSaving:(saving:boolean)=>void; onAssigned:()=>void;
};
type Generated = {signature:string; routes:AutomaticRoute[]; courierIds:string[]; excludedIds:string[]};
const selectClass="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground";
const dateLabel=(key:string)=>key.split("-").reverse().join("/");

export function AutomaticRoutePlanner({storeId,day,today,range,pending,couriers,loading,saving,setSaving,onAssigned}:Props) {
  const { state, access }=useStore();
  const originKey="zappfy:route-origin:"+storeId;
  const [originOverride,setOriginOverride]=useState<string|null>(()=>{try{return window.localStorage.getItem(originKey);}catch{return null;}});
  const savedStoreOrigin=useMemo(()=>access?.storeId===storeId?resolveRouteOrigin(state.settings.address):null,[access?.storeId,storeId,state.settings.address]);
  const originInput=originOverride??savedStoreOrigin?.label??"";
  const origin=useMemo(()=>resolveRouteOrigin(originInput),[originInput]);
  const originSuggestions=useMemo(()=>suggestRouteOrigins(originInput),[originInput]);
  useEffect(()=>{
    if(originOverride!==null&&origin) {
      try { window.localStorage.setItem(originKey,origin.label); } catch { /* Optional per-store browser preference. */ }
    }
  },[originKey,originOverride,origin]);
  const [quantityMode,setQuantityMode]=useState<"all"|"specific">("all");
  const [quantity,setQuantity]=useState("");
  const [driverCount,setDriverCount]=useState("2");
  const [chosen,setChosen]=useState<string[]>([]);
  const [division,setDivision]=useState<"balanced"|"custom">("balanced");
  const [custom,setCustom]=useState<string[]>([]);
  const [generated,setGenerated]=useState<Generated|null>(null);

  const availableDrivers=useMemo(()=>[...couriers].filter(c=>c.active).sort((a,b)=>a.name.localeCompare(b.name,"pt-BR")),[couriers]);
  const total=quantityMode==="all"?pending.length:Number(quantity||0);
  const maxDrivers=Math.min(MAX_AUTO_COURIERS,availableDrivers.length,Math.max(1,total));
  const requested=Number(driverCount);
  const n=maxDrivers>0&&Number.isInteger(requested)&&requested>0?Math.min(requested,maxDrivers):0;
  const chosenIds=useMemo(()=>{
    const valid=chosen.filter(id=>availableDrivers.some(c=>c.id===id));
    return [...new Set([...valid,...availableDrivers.map(c=>c.id)])].slice(0,n);
  },[chosen,availableDrivers,n]);
  const base=balancedCounts(total,n);
  const capacities=division==="balanced"?base:chosenIds.map((_,i)=>Number(custom[i]??base[i]??0));
  const sum=capacities.reduce((a,b)=>a+b,0);
  const selectedOrders=useMemo(()=>chooseOrders(pending,total),[pending,total]);
  const canGenerate=!!origin&&!loading&&!saving&&day>=today&&!!day&&range.from<=range.to&&total>=1&&total<=pending.length&&total<=MAX_AUTO_ORDERS
    &&Number.isInteger(total)&&n>=1&&chosenIds.length===n&&capacities.length===n&&sum===total
    &&capacities.every(k=>Number.isInteger(k)&&k>=1&&k<=100);
  const signatureFor=(ids:readonly string[])=>JSON.stringify([storeId,day,range.from,range.to,origin?.city,origin?.state,ids,capacities,selectedOrders.map(s=>[s.id,s.date,s.address,s.city,s.district,s.latitude,s.longitude])]);
  const signature=signatureFor(chosenIds);
  const stale=!!generated&&generated.signature!==signature;
  const preview=useMemo(()=>generated?editAutomaticRoutePreview(generated.routes,generated.courierIds,generated.excludedIds,origin??undefined):null,[generated,origin]);
  const generatedOrders=preview?.routes.reduce((count,r)=>count+r.stops.length,0)??0;
  const generatedUnknown=preview?.routes.reduce((count,r)=>count+r.unknownCount,0)??0;
  const generatedIncomplete=preview?.routes.flatMap(r=>r.stops).filter(s=>!s.city||!s.address).length??0;
  const activeRouteCount=preview?.assignments.length??0;
  const canAssign=canGenerate&&!stale&&generatedOrders>0&&activeRouteCount>0;

  function setStopExcluded(id:string,excluded:boolean) {
    if (!canGenerate || stale) return;
    setGenerated(previous=>{
      if(!previous || previous.signature!==signature || !previous.routes.some(route=>route.stops.some(stop=>stop.id===id))) return previous;
      const excludedIds=excluded
        ? [...new Set([...previous.excludedIds,id])]
        : previous.excludedIds.filter(value=>value!==id);
      return {...previous,excludedIds};
    });
  }

  function updateDriver(index:number,id:string) {
    if (saving || !availableDrivers.some(c=>c.id===id)) return;
    const ids=assignCourierSlot(chosenIds,index,id);
    setChosen(ids);
    // A driver-only change does not require recalculating the route geography.
    // Retain the route slots/capacities and update the preview's recipients.
    setGenerated(previous=>previous?.signature===signature
      ? {...previous,signature:signatureFor(ids),courierIds:[...ids]}
      : previous);
  }
  function moveDriver(index:number,delta:number) {
    const target=index+delta;
    if(target>=0&&target<chosenIds.length) updateDriver(target,chosenIds[index]);
  }
  function generate() {
    if(!canGenerate||!origin) return;
    if(generated?.excludedIds.length&&!window.confirm("Ao organizar novamente, os pedidos retirados poderão voltar para as rotas. Deseja gerar uma nova distribuição?")) return;
    try {
      const routes=buildAutomaticRoutes(selectedOrders,capacities,origin);
      setGenerated({signature,routes,courierIds:[...chosenIds],excludedIds:[]});
      toast.success(routes.length+" rotas planejadas automaticamente");
    } catch(error) {toast.error(error instanceof Error?error.message:"Não foi possível gerar as rotas.");}
  }
  async function assign() {
    if(!canAssign||!preview) return;
    if(generatedIncomplete>0&&!window.confirm("Há "+generatedIncomplete+" pedido(s) com endereço ou cidade incompletos. Confirma a atribuição de todas as rotas?")) return;
    setSaving(true);
    try {
      const {error}=await (supabase as any).rpc("save_delivery_routes_batch",{
        _store_id:storeId,_scheduled_for:day,_order_from:range.from,_order_to:range.to,
        _routes:preview.assignments,
      });
      if(error) throw new Error(error.message);
      toast.success(generatedOrders+" entregas distribuídas entre "+activeRouteCount+" motoboy(s)!");
      setGenerated(null);onAssigned();
    } catch(error) {toast.error(error instanceof Error?error.message:"Não foi possível atribuir as rotas. Nenhuma rota do lote foi salva.");}
    finally {setSaving(false);}
  }

  return <div className="space-y-4">
    <section className="overflow-hidden rounded-2xl border bg-card">
      <div className="border-b bg-primary/5 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3"><span className="rounded-xl bg-primary/15 p-2.5 text-primary"><Sparkles className="h-5 w-5"/></span><div><h2 className="font-semibold">Distribuição automática de entregas</h2><p className="mt-1 text-sm text-muted-foreground">Escolha quantos pedidos e entregadores vão sair. A Zappfy organiza os grupos e a sequência de paradas.</p></div></div>
          <span className="rounded-full bg-primary/10 px-3 py-1.5 text-xs font-semibold text-primary">{pending.length} pedidos no período</span>
        </div>
      </div>
      <div className="grid gap-5 p-4 sm:p-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <h3 className="flex items-center gap-2 font-semibold text-sm"><Package className="h-4 w-4 text-primary"/>Pedidos para distribuir</h3>
          <div className="flex flex-wrap gap-2">
            <Button variant={quantityMode==="all"?"default":"outline"} size="sm" disabled={saving} onClick={()=>setQuantityMode("all")}>Todos ({pending.length})</Button>
            <Button variant={quantityMode==="specific"?"default":"outline"} size="sm" disabled={saving} onClick={()=>{if(!quantity)setQuantity(String(Math.min(pending.length,MAX_AUTO_ORDERS)));setQuantityMode("specific");}}>Quantidade personalizada</Button>
          </div>
          {quantityMode==="specific"&&<label className="block max-w-xs space-y-1 text-xs font-medium text-muted-foreground">Número de pedidos<Input type="number" min={1} max={Math.min(pending.length,MAX_AUTO_ORDERS)} step={1} value={quantity} onChange={e=>setQuantity(e.target.value)} disabled={saving}/></label>}
          {quantityMode==="specific"&&total>0&&total<pending.length&&<p className="text-xs text-muted-foreground">Serão escolhidos os {total} pedidos mais antigos dentro do período. Os demais permanecerão sem motoboy.</p>}
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border bg-background/40 p-3"><p className="text-xs text-muted-foreground">Pedidos a planejar</p><p className="mt-1 text-2xl font-bold tabular-nums">{selectedOrders.length}</p></div>
            <div className="rounded-xl border bg-background/40 p-3"><p className="text-xs text-muted-foreground">Data de saída</p><p className="mt-2 flex items-center gap-2 text-base font-semibold"><CalendarDays className="h-4 w-4 text-primary"/>{dateLabel(day)}</p></div>
          </div>
          <div className="rounded-xl border bg-background/40 p-3 space-y-1.5">
            <label htmlFor="departure-city" className="flex items-center gap-2 text-sm font-semibold"><MapPin className="h-4 w-4 text-primary"/>Cidade de saída dos motoboys</label>
            <Input id="departure-city" list="departure-municipalities" value={originInput} onChange={e=>setOriginOverride(e.target.value)} onBlur={()=>{if(origin&&originOverride!==null)setOriginOverride(origin.label);}} placeholder="Ex.: Limoeiro - PE" disabled={saving} autoComplete="off"/>
            <datalist id="departure-municipalities">{originSuggestions.map(label=><option value={label} key={label}/>)}</datalist>
            {origin?<p className="text-xs text-primary flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5"/>Saída: {origin.label} · ordem da rota a partir daqui</p>:<p className="text-xs text-muted-foreground">Informe uma cidade e UF válidas para calcular a direção das entregas.</p>}
            <p className="text-xs text-muted-foreground">{originOverride===null&&savedStoreOrigin?"Usando a cidade encontrada no endereço da loja.":"A cidade informada fica salva neste navegador para esta loja."}</p>
          </div>
          <h3 className="flex items-center gap-2 pt-1 text-sm font-semibold"><Users className="h-4 w-4 text-primary"/>Quantos entregadores?</h3>
          <label className="block max-w-xs space-y-1 text-xs font-medium text-muted-foreground">Número de motoboys
            <select className={selectClass} value={n||""} disabled={saving||!maxDrivers} onChange={e=>{setDriverCount(e.target.value);setCustom([]);}}>
              {!maxDrivers&&<option value="">Nenhum disponível</option>}
              {Array.from({length:maxDrivers},(_,i)=><option key={i+1} value={i+1}>{i+1} {i===0?"entregador":"entregadores"}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={division==="balanced"?"default":"outline"} disabled={saving} onClick={()=>setDivision("balanced")}>Dividir igualmente</Button>
            <Button size="sm" variant={division==="custom"?"default":"outline"} disabled={saving} onClick={()=>{setCustom(base.map(String));setDivision("custom");}}>Personalizar por motoboy</Button>
          </div>
          <p className="text-xs text-muted-foreground">A divisão automática prioriza quantidades equilibradas e a proximidade. A divisão personalizada mantém as quantidades informadas.</p>
        </div>
        <div className="min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Motoboys selecionados</h3><span className="text-xs font-medium text-muted-foreground">{sum||0} / {Math.max(0,total||0)} pedidos iniciais</span></div>
          {!availableDrivers.length&&<p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Cadastre um motoboy ativo na aba Motoboys.</p>}
          {chosenIds.length>1&&<p className="text-xs text-muted-foreground">Use as setas ou escolha outro motoboy no campo para trocar as posições. A quantidade de pedidos permanece na posição da rota.</p>}
          {chosenIds.map((id,index)=><div className="flex items-end gap-2 rounded-xl border bg-background/40 p-3 sm:gap-3" key={index}>
            <span className="hidden rounded-lg bg-primary/10 p-2.5 text-primary sm:inline-flex"><Bike className="h-4 w-4"/></span>
            {chosenIds.length>1&&<div className="flex shrink-0 flex-col gap-1 self-center" aria-label={"Mover entregador "+(index+1)}>
              <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={saving||index===0} onClick={()=>moveDriver(index,-1)} aria-label={"Subir "+(availableDrivers.find(c=>c.id===id)?.name||"entregador")} title="Subir posição"><ArrowUp className="h-4 w-4"/></Button>
              <Button type="button" variant="outline" size="icon" className="h-8 w-8" disabled={saving||index===chosenIds.length-1} onClick={()=>moveDriver(index,1)} aria-label={"Descer "+(availableDrivers.find(c=>c.id===id)?.name||"entregador")} title="Descer posição"><ArrowDown className="h-4 w-4"/></Button>
            </div>}
            <label className="min-w-0 flex-1 space-y-1 text-xs font-medium text-muted-foreground">Entregador {index+1}<select className={selectClass} value={id} onChange={e=>updateDriver(index,e.target.value)} disabled={saving}>
              {availableDrivers.map(c=><option key={c.id} value={c.id}>{c.name}{c.id!==id&&chosenIds.includes(c.id)?" · trocar com "+(chosenIds.indexOf(c.id)+1):""}</option>)}
            </select></label>
            {division==="custom"?<label className="w-24 shrink-0 space-y-1 text-xs font-medium text-muted-foreground">Pedidos<Input type="number" min={1} max={100} step={1} value={custom[index]??String(base[index]??0)} disabled={saving} onChange={e=>setCustom(old=>{const next=chosenIds.map((_,i)=>old[i]??String(base[i]??0));next[index]=e.target.value;return next;})}/></label>:<div className="w-20 shrink-0 rounded-lg bg-primary/10 px-2 py-1.5 text-center text-primary"><p className="text-lg font-bold tabular-nums">{base[index]??"—"}</p><p className="text-[10px] font-medium">pedidos</p></div>}
          </div>)}
          {total>MAX_AUTO_ORDERS&&<p className="text-xs text-destructive">Planeje até {MAX_AUTO_ORDERS} pedidos por vez. Escolha uma quantidade personalizada.</p>}
          {total>pending.length&&<p className="text-xs text-destructive">A quantidade excede os pedidos disponíveis no período.</p>}
          {total>0&&chosenIds.length>0&&(sum!==total||capacities.some(k=>!Number.isInteger(k)||k<1||k>100))&&<p className="text-xs text-destructive">A soma deve ser {total}, com 1 a 100 pedidos por motoboy.</p>}
          {day<today&&<p className="text-xs text-destructive">Selecione hoje ou uma data futura para as entregas.</p>}
          {!loading&&!pending.length&&<p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Nenhum pedido sem motoboy neste período. Ajuste o filtro dos pedidos.</p>}
          <Button className="w-full" size="lg" disabled={!canGenerate} onClick={generate}><Sparkles className="mr-2 h-4 w-4"/>Organizar {n||0} {n===1?"rota":"rotas"} automaticamente</Button>
        </div>
      </div>
    </section>

    {generated&&preview&&<section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="flex items-center gap-2 font-semibold"><RouteIcon className="h-5 w-5 text-primary"/>Rotas planejadas</h2><p className="mt-1 text-sm text-muted-foreground">{generatedOrders} pedidos · {activeRouteCount} motoboy(s) · {dateLabel(day)}. Abra a lista de cada rota para retirar pedidos antes de atribuir.</p></div>
        <span className="flex items-center gap-1 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary"><CheckCircle2 className="h-3.5 w-3.5"/>Prévia gerada</span>
      </div>
      {stale&&<div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">A origem, o período, os pedidos ou os entregadores mudaram. Gere as rotas novamente antes de atribuir.</div>}
      {generatedUnknown>0&&<div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">{generatedUnknown} pedidos sem referência GPS ou municipal. A organização considerou a cidade e o bairro informados, quando disponíveis.</div>}
      {generatedIncomplete>0&&<div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-300">{generatedIncomplete} pedidos com endereço ou cidade incompletos. Confira antes de enviar.</div>}
      <div className="grid items-start gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {preview.routes.map((route,index)=><article key={index} className="min-w-0 overflow-hidden rounded-2xl border bg-card">
          <div className="border-b p-4">
            <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="text-xs font-semibold text-primary">ROTA {index+1}</p><h3 className="mt-1 break-words text-base font-bold">{availableDrivers.find(c=>c.id===generated.courierIds[index])?.name||"Entregador"}</h3></div><div className="rounded-xl bg-primary/10 p-3 text-center text-primary"><p className="text-xl font-bold tabular-nums">{route.stops.length}</p><p className="text-[11px]">entregas</p></div></div>
            <p className="mt-3 flex items-start gap-1.5 break-words text-sm font-medium"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary"/>{route.stops.length?(route.cities.join(" → ")||"Cidade não informada"):"Nenhum pedido nesta rota"}</p>
            <p className="mt-2 text-xs text-muted-foreground">{route.gpsCount} GPS · {route.municipalCount} referência municipal{route.unknownCount?" · "+route.unknownCount+" sem referência":""}</p>
          </div>
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium hover:bg-muted/40">Ver e editar pedidos ({route.stops.length}) <ChevronDown className="h-4 w-4 text-muted-foreground group-open:rotate-180"/></summary>
            <ol className="max-h-80 space-y-2 overflow-y-auto border-t p-3">
              {route.stops.length===0&&<li className="p-2 text-sm text-muted-foreground">Esta rota não será atribuída. Recoloque um pedido para incluí-la novamente.</li>}
              {route.stops.map((s,i)=><li key={s.id} className="flex items-start gap-2 rounded-lg border p-2.5"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{i+1}</span><div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{s.customer}</p><p className="break-words text-xs text-muted-foreground">{addressText(s)||"Endereço não informado"}</p>{s.address&&s.city&&<a href={mapsStopUrl(s)} target="_blank" rel="noreferrer" className="text-xs font-semibold text-primary hover:underline">Mapa</a>}</div><Button type="button" size="sm" variant="ghost" className="h-9 shrink-0 gap-1 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!canGenerate||stale} onClick={()=>setStopExcluded(s.id,true)} aria-label={"Retirar pedido de "+s.customer+" da rota"} title="Retirar da rota"><X className="h-4 w-4"/><span>Retirar</span></Button></li>)}
            </ol>
          </details>
        </article>)}
      </div>
      {preview.excluded.length>0&&<section className="rounded-2xl border bg-card p-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Package className="h-4 w-4 text-muted-foreground"/>Pedidos retirados ({preview.excluded.length})</h3>
        <p className="mt-1 text-xs text-muted-foreground">Estes pedidos permanecerão sem motoboy. Você pode recolocá-los na rota antes de confirmar.</p>
        <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto">
          {preview.excluded.map(({stop,routeIndex,courierId})=><li key={stop.id} className="flex items-center gap-2 rounded-lg border p-2.5">
            <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{stop.customer}</p><p className="break-words text-xs text-muted-foreground">{addressText(stop)||"Endereço não informado"}</p><p className="text-xs text-muted-foreground">Rota {routeIndex+1} · {availableDrivers.find(c=>c.id===courierId)?.name||"Entregador"}</p></div>
            <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={!canGenerate||stale} onClick={()=>setStopExcluded(stop.id,false)} aria-label={"Recolocar pedido de "+stop.customer+" na rota"}><RotateCcw className="mr-1 h-3.5 w-3.5"/>Recolocar</Button>
          </li>)}
        </ul>
      </section>}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
        <div className="min-w-0 flex-1"><h3 className="font-semibold text-sm">Pronto para atribuir</h3><p className="mt-1 text-xs text-muted-foreground">{generatedOrders>0?generatedOrders+" pedido(s) em "+activeRouteCount+" rota(s) serão enviados à Central de Entregas.":"Recoloque pelo menos um pedido para atribuir uma rota."}{preview.excluded.length>0?" "+preview.excluded.length+" pedido(s) ficarão sem motoboy.":""}</p></div>
        <Button size="lg" disabled={!canAssign} onClick={assign}><Bike className="mr-2 h-4 w-4"/>{saving?"Atribuindo...":"Atribuir "+generatedOrders+" pedidos"}</Button>
      </div>
      <p className="text-xs text-muted-foreground">A sequência parte da cidade de saída, mantém as paradas por região e usa GPS disponível, referência municipal e bairros cadastrados. É uma estimativa geográfica, sem cálculo de trânsito ou trajeto rodoviário em tempo real.</p>
    </section>}
  </div>;
}
