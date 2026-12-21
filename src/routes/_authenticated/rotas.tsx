import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Bike, CalendarDays, CheckCircle2, ChevronRight, MapPin, Navigation, Package, RefreshCw, Route as RouteIcon, Search, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/AppShell";
import { AutomaticRoutePlanner } from "@/components/AutomaticRoutePlanner";
import { orderDateRange, filterStopsByDate, shiftDateKey, type OrderDatePreset } from "@/lib/automatic-route-planner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActiveStore } from "@/lib/active-store";
import { supabase } from "@/integrations/supabase/client";
import {
  type RouteStop, type PlannedStop, type RouteGrouping, brazilDateKey, addressText,
  normalizePlace, cityKey, suggestRoutes, orderStops, routeDistanceKm, hasPoint, mapsStopUrl,
  mapsDirectionsUrl, isRouteEditable,
} from "@/lib/delivery-route-planner";

export const Route = createFileRoute("/_authenticated/rotas")({ component: RoutesPage });

type Courier = { id: string; name: string; active: boolean; is_online: boolean };
type PlannerData = { pending: RouteStop[]; routes: PlannedStop[]; couriers: Courier[] };
const empty: PlannerData = { pending: [], routes: [], couriers: [] };
const selectClass = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground";
const finalStatuses = new Set(["entregue", "devolvido", "cancelado", "nao_entregue"]);

function RoutesPage() {
  const { activeStoreId } = useActiveStore();
  return (
    <AppShell title="Rotas inteligentes" subtitle="Organize as entregas por região e atribua a sequência ao motoboy.">
      {activeStoreId ? <RoutePlanner key={activeStoreId} storeId={activeStoreId} /> : <p className="text-sm text-muted-foreground">Selecione uma loja para começar.</p>}
    </AppShell>
  );
}

function RoutePlanner({ storeId }: { storeId: string }) {
  const today = brazilDateKey();
  const [day, setDay] = useState(today);
  const [orderPreset, setOrderPreset] = useState<OrderDatePreset>("today");
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const period = orderDateRange(orderPreset,today,{from:customFrom,to:customTo});
  const validPeriod = !!period.from && !!period.to && period.from <= period.to;
  const [mode, setMode] = useState<RouteGrouping>("city");
  const [limit, setLimit] = useState(12);
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("");
  const [tab, setTab] = useState<"auto"|"plan"|"saved">("auto");
  const [draftIds, setDraftIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<PlannedStop[] | null>(null);
  const [courier, setCourier] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const query = useQuery({
    queryKey: ["delivery-route-planner",storeId,day,period.from,period.to],
    queryFn: async (): Promise<PlannerData> => {
      const [planner, drivers] = await Promise.all([
        (supabase as any).rpc("delivery_route_planner_for_period", {_store_id:storeId,_route_date:day,_order_from:period.from,_order_to:period.to}),
        (supabase as any).rpc("list_couriers_for_store", {_store_id:storeId}),
      ]);
      if (planner.error) throw new Error(planner.error.message);
      if (drivers.error) throw new Error(drivers.error.message);
      return {
        pending: filterStopsByDate(planner.data?.pending ?? [],period),
        routes: planner.data?.routes ?? [],
        couriers: (drivers.data ?? []).filter((c:Courier)=>c.active),
      };
    },
    enabled: !!day && validPeriod,
    refetchInterval: 30_000,
  });
  const data = query.data ?? empty;
  const cities = useMemo(()=>Array.from(new Map(data.pending.filter(s=>cityKey(s.city)).map(s=>[cityKey(s.city),s.city!])).entries()).sort((a,b)=>a[1].localeCompare(b[1],"pt-BR")),[data.pending]);
  const filtered = data.pending.filter(s=>(!city || cityKey(s.city)===city) && (!search || normalizePlace(s.customer+" "+addressText(s)).includes(normalizePlace(search))));
  const groups = useMemo(()=>suggestRoutes(filtered,mode,limit),[filtered,mode,limit]);
  const saved = useMemo(()=>{
    const byId = new Map<string,PlannedStop[]>();
    for (const stop of data.routes) { const group=byId.get(stop.route_group_id) ?? []; group.push(stop); byId.set(stop.route_group_id,group); }
    return Array.from(byId.values()).map(stops=>stops.sort((a,b)=>a.route_position-b.route_position)).sort((a,b)=>a[0].route_name.localeCompare(b[0].route_name,"pt-BR"));
  },[data.routes]);
  const pendingById = useMemo(()=>new Map(data.pending.map(s=>[s.id,s])),[data.pending]);
  const draftSource = editing ? new Map(editing.map(s=>[s.order_id,{...s,id:s.order_id} as RouteStop])) : pendingById;
  const draft = draftIds.map(id=>draftSource.get(id)).filter((s):s is RouteStop=>!!s);
  const distance = routeDistanceKm(draft);
  const selected = new Set(draftIds);
  const incomplete = draft.filter(s=>!s.city || !s.address);
  const draftCities = [...new Set(draft.map(s=>cityKey(s.city)).filter(Boolean))];
  const draftMissing = draftIds.length - draft.length;
  const activeCount = data.routes.filter(s=>!finalStatuses.has(s.status)).length;
  const deliveredCount = data.routes.filter(s=>s.status==="entregue").length;

  function resetDraft() { setDraftIds([]); setEditing(null); setCourier(""); setName(""); }
  function changeDay(value:string) { if (!value || saving) return; resetDraft(); setDay(value); }
  function changePeriod(preset:OrderDatePreset) { if (saving) return; if (!editing) resetDraft(); setCity(""); setSearch(""); setOrderPreset(preset); }
  function changeCustomDate(field:"from"|"to",value:string) { if (!editing) resetDraft(); setCity(""); setSearch(""); if(field==="from") setCustomFrom(value); else setCustomTo(value); }
  function toggleStop(id:string) {
    if (editing || saving) return;
    setDraftIds(old=>old.includes(id)?old.filter(x=>x!==id):old.length<100?[...old,id]:old);
  }
  function addGroup(stops:RouteStop[],label:string) {
    if (editing || saving) return;
    const ids = stops.map(s=>s.id);
    if (new Set([...draftIds,...ids]).size>100) return toast.error("Uma rota comporta até 100 pedidos.");
    setDraftIds(old=>Array.from(new Set([...old,...ids])));
    if (!name.trim()) setName(label.slice(0,100));
  }
  function move(index:number,delta:number) {
    setDraftIds(old=>{const next=[...old];const other=index+delta;if (other<0||other>=next.length) return old;[next[index],next[other]]=[next[other],next[index]];return next;});
  }
  function editRoute(group:PlannedStop[]) {
    if (!isRouteEditable(group)) return;
    setEditing(group);setDraftIds(group.map(s=>s.order_id));setName(group[0].route_name);setCourier(group[0].courier_id);setTab("plan");
  }
  async function confirmRoute() {
    if (saving || query.isError || query.isPending || !courier || !name.trim() || !draft.length || draftMissing || day<today) return;
    if (draftCities.length>1 && !window.confirm("Esta rota contém pedidos de cidades diferentes. Confirma que os destinos são próximos e que deseja enviar juntos?")) return;
    if (incomplete.length && !window.confirm("Existem pedidos com endereço ou cidade incompletos. Deseja atribuir mesmo assim?")) return;
    setSaving(true);
    try {
      const {error} = await (supabase as any).rpc("save_delivery_route", {
        _store_id:storeId,_order_ids:draftIds,_courier_id:courier,_scheduled_for:day,
        _route_name:name.trim(),_existing_group_id:editing?.[0].route_group_id ?? null,
      });
      if (error) throw new Error(error.message);
      toast.success(editing?"Rota atualizada com sucesso!":"Rota atribuída ao motoboy!");
      resetDraft();setTab("saved");await query.refetch();
    } catch (error) { toast.error(error instanceof Error?error.message:"Não foi possível salvar a rota.");await query.refetch(); }
    finally { setSaving(false); }
  }

  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          {label:"Pedidos sem motoboy no período",value:data.pending.length,icon:Package},
          {label:"Rotas na data",value:saved.length,icon:RouteIcon},
          {label:"Paradas em aberto",value:activeCount,icon:Bike},
          {label:"Entregues na data",value:deliveredCount,icon:CheckCircle2},
        ].map(({label,value,icon:Icon})=><div key={label} className="rounded-2xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">{label}<span className="rounded-xl bg-primary/10 p-2 text-primary"><Icon className="h-4 w-4"/></span></div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{query.isPending?"—":value}</div>
        </div>)}
      </section>
      <section className="rounded-2xl border bg-card p-4 sm:p-5">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><CalendarDays className="h-4 w-4 text-primary"/>Data dos pedidos</h2>
            <div className="flex flex-wrap gap-2">
              {([["today","Hoje"],["yesterday","Ontem"],["custom","Personalizado"]] as const).map(([value,label])=><Button key={value} size="sm" variant={orderPreset===value?"default":"outline"} disabled={saving} onClick={()=>changePeriod(value)}>{label}</Button>)}
            </div>
            {orderPreset==="custom"&&<div className="flex flex-wrap gap-2"><label className="space-y-1 text-xs text-muted-foreground">De<Input type="date" value={customFrom} onChange={e=>changeCustomDate("from",e.target.value)} disabled={saving} className="w-[156px]"/></label><label className="space-y-1 text-xs text-muted-foreground">Até<Input type="date" value={customTo} onChange={e=>changeCustomDate("to",e.target.value)} disabled={saving} className="w-[156px]"/></label></div>}
            {!validPeriod&&<p className="text-xs text-destructive">Informe um período válido.</p>}
            <p className="text-xs text-muted-foreground">Apenas pedidos pendentes e sem motoboy do período selecionado entram no planejamento.</p>
          </div>
          <div className="min-w-0 space-y-2 lg:border-l lg:pl-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Bike className="h-4 w-4 text-primary"/>Data das entregas</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant={day===today?"default":"outline"} disabled={saving} onClick={()=>changeDay(today)}>Hoje</Button>
              <Button size="sm" variant={day===shiftDateKey(today,1)?"default":"outline"} disabled={saving} onClick={()=>changeDay(shiftDateKey(today,1))}>Amanhã</Button>
              <Input aria-label="Data das entregas" type="date" value={day} onChange={e=>changeDay(e.target.value)} disabled={saving} className="w-[156px]"/>
              <Button variant="outline" size="icon" onClick={()=>query.refetch()} disabled={query.isFetching||!validPeriod||saving} aria-label="Atualizar rotas"><RefreshCw className={"h-4 w-4 "+(query.isFetching?"animate-spin":"")}/></Button>
            </div>
            <p className="text-xs text-muted-foreground">Escolha quando os motoboys sairão para entregar os pedidos.</p>
          </div>
        </div>
      </section>
      <div className="flex flex-wrap gap-2 rounded-2xl border bg-card p-3">
        <Button variant={tab==="auto"?"default":"outline"} disabled={saving} onClick={()=>setTab("auto")}><Sparkles className="mr-2 h-4 w-4"/>Planejamento automático</Button>
        <Button variant={tab==="plan"?"default":"outline"} disabled={saving} onClick={()=>setTab("plan")}><RouteIcon className="mr-2 h-4 w-4"/>Planejar manualmente</Button>
        <Button variant={tab==="saved"?"default":"outline"} disabled={saving} onClick={()=>setTab("saved")}>Rotas atribuídas ({saved.length})</Button>
      </div>
      {query.isError && <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">Não foi possível carregar as rotas. {(query.error as Error)?.message} <Button size="sm" variant="outline" onClick={()=>query.refetch()}>Tentar novamente</Button></div>}
      {tab==="auto" && <AutomaticRoutePlanner storeId={storeId} day={day} today={today} range={period} pending={data.pending} couriers={data.couriers} loading={query.isPending||query.isError||!validPeriod} saving={saving} setSaving={setSaving} onAssigned={()=>{resetDraft();setTab("saved");void query.refetch();}}/>}
      {tab==="plan" && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-semibold">📍 Sugestões por região</h2><p className="mt-1 text-sm text-muted-foreground">Escolha um grupo ou selecione pedidos individualmente.</p></div>
              <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{filtered.length} disponíveis</span>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-medium text-muted-foreground">Agrupar por<select className={selectClass} value={mode} onChange={e=>setMode(e.target.value as RouteGrouping)}><option value="city">Cidade</option><option value="district">Cidade e bairro</option><option value="nearby">Proximidade (até 8 km)</option></select></label>
              <label className="space-y-1 text-xs font-medium text-muted-foreground">Máximo de paradas por sugestão<select className={selectClass} value={limit} onChange={e=>setLimit(Number(e.target.value))}>{[5,8,12,15,20,30,50,100].map(n=><option key={n} value={n}>{n} pedidos</option>)}</select></label>
              <label className="space-y-1 text-xs font-medium text-muted-foreground">Cidade<select className={selectClass} value={city} onChange={e=>setCity(e.target.value)}><option value="">Todas as cidades</option>{cities.map(([key,label])=><option value={key} key={key}>{label}</option>)}</select></label>
              <label className="space-y-1 text-xs font-medium text-muted-foreground">Buscar<div className="relative"><Search className="absolute left-3 top-3 h-4 w-4"/><Input className="pl-9" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Cliente, rua ou bairro"/></div></label>
            </div>
            {mode==="nearby" && <p className="mt-3 rounded-lg bg-muted/60 p-2 text-xs text-muted-foreground">Usa coordenadas já cadastradas (distância em linha reta); pedidos sem coordenadas são agrupados por cidade.</p>}
            {!query.isError && !query.isPending && !groups.length && <div className="mt-5 rounded-xl border border-dashed p-7 text-center text-sm text-muted-foreground">Nenhum pedido disponível com esses filtros.</div>}
            {query.isPending&&<p className="mt-5 text-sm text-muted-foreground">Carregando pedidos...</p>}
            <div className="mt-4 max-h-[580px] space-y-3 overflow-y-auto pr-1">
              {groups.map(group=><div className="rounded-xl border bg-background/40" key={group.key}>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
                  <div className="min-w-0"><div className="flex items-center gap-2 font-semibold text-sm"><MapPin className="h-4 w-4 shrink-0 text-primary"/>{group.name}</div><p className="mt-1 text-xs text-muted-foreground">{group.stops.length} pedido(s) · {new Set(group.stops.map(s=>normalizePlace(s.district)).filter(Boolean)).size} bairro(s)</p></div>
                  <Button size="sm" variant="outline" disabled={!!editing||saving||group.stops.every(s=>selected.has(s.id))} onClick={()=>addGroup(group.stops,group.name)}>{group.stops.every(s=>selected.has(s.id))?"Selecionado":"Adicionar grupo"}<ChevronRight className="ml-1 h-4 w-4"/></Button>
                </div>
                <div className="divide-y">
                  {group.stops.map(stop=><label key={stop.id} className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-muted/40">
                    <input type="checkbox" checked={selected.has(stop.id)} className="mt-1 h-4 w-4 accent-primary" disabled={!!editing||saving} onChange={()=>toggleStop(stop.id)}/>
                    <span className="min-w-0 flex-1"><span className="block font-medium">{stop.customer}</span><span className="block break-words text-xs text-muted-foreground">{addressText(stop)||"Endereço não informado"}</span>{!stop.city||!stop.address?<span className="text-xs text-amber-600 dark:text-amber-400">Endereço incompleto</span>:null}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{stop.item_count??0} itens</span>
                  </label>)}
                </div>
              </div>)}
            </div>
          </section>
          <section className="min-w-0 rounded-2xl border bg-card p-4 sm:p-5">
            <div className="flex items-start justify-between gap-2"><div><h2 className="font-semibold">{editing?"✏️ Editar rota":"🛵 Montar rota"}</h2><p className="mt-1 text-sm text-muted-foreground">Revise a ordem de cada parada antes de atribuir.</p></div><Button variant="ghost" size="sm" disabled={saving||(!draft.length&&!editing)} onClick={resetDraft}>{editing?"Cancelar edição":"Limpar"}</Button></div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">Paradas</p><p className="text-xl font-bold">{draft.length}</p></div>
              <div className="rounded-xl bg-muted/60 p-3"><p className="text-xs text-muted-foreground">Distância entre paradas</p><p className="text-xl font-bold">{distance===null?"—":distance.toLocaleString("pt-BR",{maximumFractionDigits:1})+" km"}</p><p className="text-[11px] text-muted-foreground">Estimativa em linha reta</p></div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{draft.filter(hasPoint).length}/{draft.length} com coordenadas. Sem GPS, a sugestão usa cidade e bairro.</p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Sequência de entrega</h3><Button size="sm" variant="outline" disabled={draft.length<2||saving||draftMissing>0} onClick={()=>setDraftIds(orderStops(draft).map(s=>s.id))}><Navigation className="mr-1 h-4 w-4"/>Sugerir ordem</Button></div>
            {draftMissing>0&&<p className="mt-2 text-xs text-destructive">Um ou mais pedidos não estão mais disponíveis. Limpe e selecione novamente.</p>}
            {draftCities.length>1&&<p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">Rota com {draftCities.length} cidades. Confira a proximidade antes de atribuir.</p>}
            {!draft.length?<div className="my-4 rounded-xl border border-dashed p-7 text-center text-sm text-muted-foreground">Selecione pedidos ao lado para montar a rota.</div>:<ol className="mt-3 max-h-80 space-y-2 overflow-y-auto">
              {draft.map((stop,i)=><li key={stop.id} className="flex items-start gap-2 rounded-xl border p-2.5"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{i+1}</span><div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{stop.customer}</p><p className="break-words text-xs text-muted-foreground">{addressText(stop)||"Endereço não informado"}</p>{stop.address&&stop.city&&<a href={mapsStopUrl(stop)} rel="noreferrer" target="_blank" className="text-xs font-medium text-primary hover:underline">Google Maps</a>}</div><div className="flex shrink-0 gap-0.5"><Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Subir parada" disabled={i===0||saving} onClick={()=>move(draftIds.indexOf(stop.id),-1)}><ArrowUp className="h-4 w-4"/></Button><Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Descer parada" disabled={i===draft.length-1||saving} onClick={()=>move(draftIds.indexOf(stop.id),1)}><ArrowDown className="h-4 w-4"/></Button>{!editing&&<Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Remover parada" disabled={saving} onClick={()=>toggleStop(stop.id)}><X className="h-4 w-4"/></Button>}</div></li>)}
            </ol>}
            {draft.length>0&&mapsDirectionsUrl(draft)&&<a target="_blank" rel="noreferrer" href={mapsDirectionsUrl(draft)!} className="mt-3 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium hover:bg-muted"><MapPin className="h-4 w-4"/>Conferir sequência no Google Maps</a>}
            <div className="mt-4 space-y-3 border-t pt-4">
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">Nome da rota<Input value={name} maxLength={100} onChange={e=>setName(e.target.value)} placeholder="Ex.: Cabo · entregas da manhã" disabled={saving}/></label>
              <label className="block space-y-1 text-xs font-medium text-muted-foreground">Motoboy<select value={courier} className={selectClass} onChange={e=>setCourier(e.target.value)} disabled={saving}><option value="">Selecione o motoboy</option>{data.couriers.map(c=><option value={c.id} key={c.id}>{c.name}{c.is_online?" · online":""}</option>)}</select></label>
              {day<today&&<p className="text-xs text-destructive">Escolha hoje ou uma data futura para atribuir.</p>}
              <Button className="w-full" size="lg" disabled={saving||query.isError||query.isPending||!courier||!name.trim()||!draft.length||draftMissing>0||day<today} onClick={confirmRoute}><Bike className="mr-2 h-4 w-4"/>{saving?"Salvando...":editing?"Salvar rota / transferir":"Atribuir rota ("+draft.length+" pedidos)"}</Button>
            </div>
          </section>
        </div>
      )}
      {tab==="saved" && <section className="space-y-3">
        {query.isPending&&<p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">Carregando rotas...</p>}
        {!query.isPending&&!query.isError&&!saved.length&&<div className="rounded-xl border border-dashed bg-card p-8 text-center text-sm text-muted-foreground">Nenhuma rota atribuída nesta data.<br/><Button className="mt-3" variant="outline" onClick={()=>setTab("auto")}>Planejar rota</Button></div>}
        {saved.map(stops=>{const first=stops[0],done=stops.filter(s=>s.status==="entregue").length,finished=stops.filter(s=>finalStatuses.has(s.status)).length;return <article key={first.route_group_id} className="rounded-2xl border bg-card p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2"><RouteIcon className="h-5 w-5 text-primary"/><h2 className="font-semibold">{first.route_name}</h2></div><p className="mt-1 text-sm text-muted-foreground">{first.courier_name||"Motoboy"} · {stops.length} paradas · {done} entregues</p></div><div className="flex items-center gap-2"><span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">{finished===stops.length?"Finalizada":finished||stops.some(s=>s.accepted_at||s.started_at)?"Em andamento":"Aguardando"}</span><Button size="sm" variant="outline" disabled={saving||day<today||!isRouteEditable(stops)} onClick={()=>editRoute(stops)}>Editar / transferir</Button></div></div>
          <div className="my-3 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:(finished/stops.length*100)+"%"}}/></div>
          <div className="divide-y rounded-xl border">{stops.map(stop=><div key={stop.id} className="flex flex-wrap items-center gap-3 p-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">{stop.route_position}</span><div className="min-w-0 flex-1"><p className="text-sm font-medium">{stop.customer}</p><p className="break-words text-xs text-muted-foreground">{addressText(stop)||"Endereço não informado"}</p></div><span className={"text-xs font-medium "+(stop.status==="entregue"?"text-emerald-600 dark:text-emerald-400":"text-muted-foreground")}>{stop.status==="entregue"?"Entregue":stop.status==="aguardando_motoboy"?"Aguardando":stop.status.replaceAll("_"," ")}</span></div>)}</div>
          {!isRouteEditable(stops)&&<p className="mt-2 text-xs text-muted-foreground">Rotas com paradas aceitas ou iniciadas não podem ser transferidas em lote.</p>}
        </article>})}
      </section>}
    </div>
  );
}
