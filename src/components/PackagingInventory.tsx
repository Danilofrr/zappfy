import { useMemo, useState, type FormEvent } from "react";
import { Package, Plus, Pencil, Link2, ArrowDownToLine, ArrowUpFromLine, AlertTriangle, History, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useStore } from "@/lib/store";
import { useOperationalScope, useOperationalQuery } from "@/lib/operational-queries";
import { supabase } from "@/integrations/supabase/client";
import { brl } from "@/lib/format";
import { packagingRestock, validPackagingQuantity, type PackagingMode } from "@/lib/packaging-inventory";
import { toast } from "sonner";

type Supply = {id:string; name:string; stock:number; min_stock:number; unit_cost:number; supplier:string; created_at:string; consumption_mode:PackagingMode};
type Link = {product_id:string; packaging_id:string; units_per_product:number};
type Movement = {id:string; packaging_id:string; order_id:string|null; quantity_delta:number; balance_after:number; reason:string; notes:string; created_at:string};
type Data = {supplies:Supply[]; links:Link[]; movements:Movement[]; usage:{packaging_id:string;used:number}[]};
type Editing = {kind:"create"|"edit"|"move"|"link"; supply?:Supply};
const reasons: Record<string,string> = {inicial:"Saldo inicial",entrada:"Entrada de embalagens",avaria:"Avaria / perda",ajuste:"Ajuste manual",pedido:"Baixa de pedido",estorno_pedido:"Estorno de pedido"};
const units = (n:number) => Number(n).toLocaleString("pt-BR");
const db = supabase as any;
const empty = {name:"",stock:"0",min:"50",cost:"0",supplier:"",mode:"per_order" as PackagingMode};

export function PackagingInventory() {
  const { state, access } = useStore();
  const rawScope = useOperationalScope("inventory");
  const scope = access?.isOwner ? rawScope : null;
  const query = useOperationalQuery<Data>(scope,"packaging-inventory",async (s,signal)=>{
    const result = await Promise.all([
      db.from("packaging_supplies").select("id,name,stock,min_stock,unit_cost,supplier,created_at,consumption_mode").eq("store_id",s.storeId).order("name").abortSignal(signal),
      db.from("packaging_product_links").select("product_id,packaging_id,units_per_product").eq("store_id",s.storeId).abortSignal(signal),
      db.from("packaging_movements").select("id,packaging_id,order_id,quantity_delta,balance_after,reason,notes,created_at").eq("store_id",s.storeId).order("created_at",{ascending:false}).limit(100).abortSignal(signal),
      db.rpc("packaging_usage_30d",{_store_id:s.storeId}).abortSignal(signal)
    ]);
    for (const r of result) if(r.error) throw r.error;
    return {supplies:result[0].data??[],links:result[1].data??[],movements:result[2].data??[],usage:result[3].data??[]};
  },{refreshOnMount:true,interval:20000});
  const [editing,setEditing] = useState<Editing|null>(null);
  const [form,setForm] = useState(empty);
  const [saving,setSaving] = useState(false);
  const [quantity,setQuantity] = useState("1");
  const [movementType,setMovementType] = useState<"entrada"|"avaria"|"ajuste_add"|"ajuste_remove">("entrada");
  const [notes,setNotes] = useState("");
  const [selected,setSelected] = useState<Set<string>>(new Set());
  const [productSearch,setProductSearch] = useState("");
  const [search,setSearch] = useState("");
  const [historyFilter,setHistoryFilter] = useState("");
  const data = query.data;
  const supplies = data?.supplies ?? [];
  const links = data?.links ?? [];
  const usage = new Map(data?.usage.map(x=>[x.packaging_id,Number(x.used)])??[]);
  const productNames = useMemo(()=>new Map(state.products.map(p=>[p.id,p.name])),[state.products]);
  const visibleProducts = state.products.filter(p=>p.name.toLowerCase().includes(productSearch.toLowerCase())).slice(0,300);
  const filtered = supplies.filter(p=>p.name.toLowerCase().includes(search.toLowerCase()));
  const history = (data?.movements??[]).filter(m=>!historyFilter||m.packaging_id===historyFilter);
  const setField = <K extends keyof typeof empty>(key:K,value:(typeof empty)[K])=>setForm(old=>({...old,[key]:value}));
  function open(kind:Editing["kind"],supply?:Supply) {
    setEditing({kind,supply});
    setForm(supply?{name:supply.name,stock:String(supply.stock),min:String(supply.min_stock),cost:String(supply.unit_cost),supplier:supply.supplier,mode:supply.consumption_mode}:empty);
    setQuantity("1");setMovementType("entrada");setNotes("");setSelected(new Set());setProductSearch("");
  }
  async function write(action:()=>PromiseLike<{error:any}>,success:string,close=true) {
    if(!scope||saving)return;
    setSaving(true);
    try {
      const {error}=await action();if(error)throw error;
      toast.success(success);
      if(close)setEditing(null);
      await query.refreshAfterWrite();
    } catch(error:any){toast.error(error?.message||"Não foi possível salvar. Tente novamente.");}
    finally{setSaving(false);}
  }
  function submit(e:FormEvent) {
    e.preventDefault();if(!scope||!editing||saving)return;
    const sid=scope.storeId,supply=editing.supply;
    if(editing.kind==="create"||editing.kind==="edit"){
      const price=Number(form.cost.replace(",","."));
      if(!form.name.trim()||!validPackagingQuantity(form.min)||(!supply&&!validPackagingQuantity(form.stock))||!Number.isFinite(price)||price<0||price>9999999999){toast.error("Confira nome, quantidades e custo.");return;}
      const fields={name:form.name.trim(),min_stock:Number(form.min),unit_cost:price,supplier:form.supplier.trim(),consumption_mode:form.mode};
      void write(()=>supply?db.from("packaging_supplies").update(fields).eq("store_id",sid).eq("id",supply.id):db.from("packaging_supplies").insert({store_id:sid,stock:Number(form.stock),...fields}),supply?"Embalagem atualizada":"Embalagem cadastrada");
    } else if(editing.kind==="move"&&supply){
      if(!validPackagingQuantity(quantity,1)){toast.error("Informe uma quantidade inteira positiva");return;}
      const delta=Number(quantity)*(movementType==="avaria"||movementType==="ajuste_remove"?-1:1);
      void write(()=>db.rpc("packaging_adjust_stock",{_store_id:sid,_packaging_id:supply.id,_delta:delta,_reason:movementType.startsWith("ajuste")?"ajuste":movementType,_notes:notes}),"Estoque de embalagens atualizado");
    } else if(editing.kind==="link"&&supply){
      if(!selected.size||selected.size>300||!validPackagingQuantity(quantity,1,1000)){toast.error("Selecione até 300 produtos e uma quantidade válida");return;}
      void write(()=>db.rpc("packaging_link_products",{_store_id:sid,_packaging_id:supply.id,_product_ids:[...selected],_units:Number(quantity)}),"Produtos vinculados");
    }
  }
  const fieldStyle="w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
  if(!scope)return <div className="rounded-2xl border border-border bg-card p-6 text-muted-foreground">Aguardando acesso à loja.</div>;
  if(!data&&query.loading)return <div className="rounded-2xl border border-border bg-card p-8 text-center text-muted-foreground">Carregando embalagens...</div>;
  if(!data&&query.isError)return <div className="rounded-2xl border border-border bg-card p-6"><p>Não foi possível carregar as embalagens.</p><Button variant="outline" className="mt-3" onClick={()=>void query.refresh()}>Tentar novamente</Button></div>;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-bold">📦 Embalagens e insumos</h2><p className="text-sm text-muted-foreground">Controle de estoque separado · Baixa automática ao criar pedidos.</p></div>
        <div className="flex gap-2"><Button variant="outline" size="icon" aria-label="Atualizar embalagens" onClick={()=>void query.refresh()}><RefreshCw className={`h-4 w-4 ${query.isFetching?"animate-spin":""}`}/></Button><Button onClick={()=>open("create")}><Plus className="mr-2 h-4 w-4"/>Nova embalagem</Button></div>
      </div>
      {query.isError&&<div role="status" className="rounded-xl border border-amber-500/40 p-3 text-sm text-amber-600">Não foi possível atualizar. Os saldos abaixo são da última consulta.</div>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          {label:"Unidades disponíveis",value:units(supplies.reduce((sum,s)=>sum+Math.max(0,Number(s.stock)),0)),icon:Package,style:"text-primary"},
          {label:"Utilizadas nos últimos 30 dias",value:units([...usage.values()].reduce((a,b)=>a+b,0)),icon:ArrowUpFromLine,style:"text-foreground"},
          {label:"Precisam de reposição",value:units(supplies.filter(s=>s.stock<=s.min_stock).length),icon:AlertTriangle,style:"text-amber-500"}
        ].map(k=><div key={k.label} className="rounded-2xl border border-border bg-card p-5"><div className="flex items-center justify-between text-sm text-muted-foreground">{k.label}<k.icon className={`h-5 w-5 ${k.style}`}/></div><div className={`mt-3 text-3xl font-bold tabular-nums ${k.style}`}>{k.value}</div></div>)}
      </div>
      <div className="relative max-w-sm"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><Input className="pl-9" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar embalagem..." /></div>
      {!supplies.length?<div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center"><Package className="mx-auto mb-3 h-10 w-10 text-primary"/><h3 className="font-semibold">Cadastre sua primeira embalagem</h3><p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Ex.: embalagem de relógio, caixa de game, sacola ou etiqueta. Informe o saldo atual e vincule os produtos.</p><Button className="mt-4" onClick={()=>open("create")}><Plus className="mr-2 h-4 w-4"/>Cadastrar embalagem</Button></div>:!filtered.length?<p className="rounded-xl border p-5 text-center text-muted-foreground">Nenhuma embalagem encontrada.</p>:null}
      <div className="grid gap-4 xl:grid-cols-2">
        {filtered.map(s=>{
          const attached=links.filter(l=>l.packaging_id===s.id);
          const used=usage.get(s.id)??0;
          const plan=packagingRestock(Number(s.stock),s.min_stock,used,s.created_at);
          return <article key={s.id} className="rounded-2xl border border-border bg-card p-5 space-y-4">
            <div className="flex items-start gap-3"><span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Package className="h-5 w-5"/></span><div className="min-w-0 flex-1"><h3 className="font-semibold break-words">{s.name}</h3><p className="text-xs text-muted-foreground">{s.consumption_mode==="per_order"?"Por pedido":"Por unidade vendida"}{s.supplier?` · ${s.supplier}`:""}</p></div><Button variant="ghost" size="icon" aria-label={`Editar ${s.name}`} onClick={()=>open("edit",s)}><Pencil className="h-4 w-4"/></Button></div>
            <div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-xs text-muted-foreground">Saldo atual</p><p className={`text-3xl font-bold tabular-nums ${plan.low?"text-amber-500":"text-primary"}`}>{units(s.stock)} <span className="text-sm font-medium">un.</span></p></div><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${plan.low?"bg-amber-500/10 text-amber-500":"bg-primary/10 text-primary"}`}>{s.stock<0?"Saldo negativo":plan.low?"Repor estoque":"Estoque saudável"}</span></div>
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-border bg-background/50 p-3 text-xs"><div><p className="text-muted-foreground">Mínimo</p><p className="font-semibold">{units(s.min_stock)} un.</p></div><div><p className="text-muted-foreground">Consumo 30d</p><p className="font-semibold">{units(used)} un.</p></div><div><p className="text-muted-foreground">Custo unit.</p><p className="font-semibold">{brl(Number(s.unit_cost))}</p></div></div>
            {plan.hasHistory?<p className="text-sm text-muted-foreground">{plan.daysRemaining} dias estimados de estoque{plan.suggested>0?` · Reposição sugerida: ${units(plan.suggested)} un. para 30 dias`:""}</p>:plan.low?<p className="text-sm text-amber-500">Reponha até o mínimo. A previsão aparece após alguns dias de consumo.</p>:null}
            <div className="border-t border-border pt-3"><div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">Produtos vinculados ({attached.length})</p><Button size="sm" variant="ghost" onClick={()=>open("link",s)}><Link2 className="mr-1 h-4 w-4"/>Vincular</Button></div>
              {attached.length?<div className="mt-2 flex flex-wrap gap-2">{attached.map(l=><span key={l.product_id} className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-1 text-xs">{productNames.get(l.product_id)??"Produto"} · {l.units_per_product} un.<button disabled={saving} type="button" aria-label="Remover vínculo" title="Remover vínculo para pedidos futuros" className="rounded-full p-0.5 hover:bg-background" onClick={()=>void write(()=>db.from("packaging_product_links").delete().eq("store_id",scope.storeId).eq("product_id",l.product_id).eq("packaging_id",s.id),"Vínculo removido",false)}><X className="h-3 w-3"/></button></span>)}</div>:<p className="mt-1 text-xs text-muted-foreground">Nenhum vínculo. Adicione os produtos para ativar as baixas.</p>}
            </div>
            <Button className="w-full" variant="outline" onClick={()=>open("move",s)}><ArrowDownToLine className="mr-2 h-4 w-4"/>Registrar entrada / ajuste</Button>
          </article>
        })}
      </div>
      {supplies.length>0&&<section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4"><div className="flex items-center gap-2"><History className="h-5 w-5 text-primary"/><h3 className="font-semibold">Últimas movimentações</h3></div><select aria-label="Filtrar movimentações" className={fieldStyle+" max-w-xs"} value={historyFilter} onChange={e=>setHistoryFilter(e.target.value)}><option value="">Todas as embalagens</option>{supplies.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></div>
        {!history.length?<p className="p-6 text-center text-sm text-muted-foreground">Nenhuma movimentação neste filtro.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-secondary/50 text-xs text-muted-foreground"><tr>{["Data","Embalagem","Movimentação","Quantidade","Saldo"].map(x=><th className="px-4 py-3 font-medium" key={x}>{x}</th>)}</tr></thead><tbody>{history.map(m=><tr className="border-t border-border" key={m.id}><td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{new Date(m.created_at).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"})}</td><td className="px-4 py-3">{supplies.find(s=>s.id===m.packaging_id)?.name??"Embalagem"}</td><td className="px-4 py-3">{reasons[m.reason]??m.reason}{m.order_id&&<span className="ml-1 text-xs text-muted-foreground">#{m.order_id.slice(0,6).toUpperCase()}</span>}{m.notes&&<p className="text-xs text-muted-foreground">{m.notes}</p>}</td><td className={`whitespace-nowrap px-4 py-3 font-semibold ${m.quantity_delta>0?"text-primary":"text-red-500"}`}>{m.quantity_delta>0?"+":""}{units(m.quantity_delta)}</td><td className="px-4 py-3 tabular-nums">{units(m.balance_after)}</td></tr>)}</tbody></table></div>}
      </section>}
      <Dialog open={!!editing} onOpenChange={v=>{if(!v&&!saving)setEditing(null);}}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader><DialogTitle>{editing?.kind==="create"?"Nova embalagem":editing?.kind==="edit"?"Editar embalagem":editing?.kind==="move"?"Movimentar estoque":"Vincular produtos"}</DialogTitle><DialogDescription>{editing?.kind==="link"?"Selecione os produtos que usam esta embalagem. Os vínculos valem para novos pedidos.":editing?.supply?.name??"Informe os dados e o saldo que você possui hoje."}</DialogDescription></DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            {(editing?.kind==="create"||editing?.kind==="edit")&&<>
              <div className="space-y-1"><Label htmlFor="pack-name">Nome</Label><Input id="pack-name" required maxLength={120} value={form.name} onChange={e=>setField("name",e.target.value)} placeholder="Embalagem de relógios"/></div>
              <div className="grid grid-cols-2 gap-3">{editing.kind==="create"&&<div className="space-y-1"><Label htmlFor="pack-stock">Saldo inicial (un.)</Label><Input id="pack-stock" required type="number" min={0} max={10000000} step={1} value={form.stock} onChange={e=>setField("stock",e.target.value)}/></div>}<div className="space-y-1"><Label htmlFor="pack-minimum">Estoque mínimo</Label><Input id="pack-minimum" type="number" required min={0} max={10000000} step={1} value={form.min} onChange={e=>setField("min",e.target.value)}/></div><div className="space-y-1"><Label htmlFor="pack-cost">Custo unitário (R$)</Label><Input id="pack-cost" type="number" min={0} step=".01" value={form.cost} onChange={e=>setField("cost",e.target.value)}/></div></div>
              <div className="space-y-1"><Label htmlFor="pack-supplier">Fornecedor (opcional)</Label><Input id="pack-supplier" maxLength={120} value={form.supplier} onChange={e=>setField("supplier",e.target.value)}/></div>
              <div className="space-y-1"><Label htmlFor="pack-mode">Como descontar</Label><select id="pack-mode" className={fieldStyle} value={form.mode} onChange={e=>setField("mode",e.target.value as PackagingMode)}><option value="per_order">Por pedido (uma vez por tipo de embalagem)</option><option value="per_unit">Por unidade vendida</option></select><p className="text-xs text-muted-foreground">Por pedido: vários produtos que usam a mesma embalagem geram uma única baixa. Por unidade: a baixa acompanha a quantidade vendida.</p></div>
            </>}
            {editing?.kind==="move"&&<>
              <div className="space-y-1"><Label htmlFor="pack-move">Tipo</Label><select id="pack-move" className={fieldStyle} value={movementType} onChange={e=>setMovementType(e.target.value as typeof movementType)}><option value="entrada">Entrada de embalagens</option><option value="avaria">Perda / avaria</option><option value="ajuste_add">Ajuste positivo</option><option value="ajuste_remove">Ajuste negativo</option></select></div>
              <div className="space-y-1"><Label htmlFor="pack-delta">Quantidade</Label><Input id="pack-delta" type="number" required min={1} max={10000000} step={1} value={quantity} onChange={e=>setQuantity(e.target.value)}/></div>
              <div className="space-y-1"><Label htmlFor="pack-notes">Observação</Label><Input id="pack-notes" maxLength={300} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Ex.: chegaram 500 embalagens"/></div>
              <p className="rounded-lg bg-secondary p-3 text-sm">Saldo previsto: <strong>{units(Number(editing.supply?.stock??0)+Number(quantity||0)*(movementType==="avaria"||movementType==="ajuste_remove"?-1:1))} un.</strong></p>
            </>}
            {editing?.kind==="link"&&<>
              <Input value={productSearch} onChange={e=>setProductSearch(e.target.value)} placeholder="Buscar produto..."/>
              <div className="flex justify-between text-xs text-muted-foreground"><span>{selected.size} selecionados</span><button type="button" className="text-primary" onClick={()=>setSelected(new Set(visibleProducts.map(p=>p.id)))}>Selecionar resultados</button></div>
              <div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-border p-3">{visibleProducts.length===0&&<p className="text-sm text-muted-foreground">Nenhum produto encontrado.</p>}{visibleProducts.map(p=><label key={p.id} className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={selected.has(p.id)} onCheckedChange={checked=>setSelected(old=>{const next=new Set(old);if(checked)next.add(p.id);else next.delete(p.id);return next;})}/><span className="flex-1">{p.name}</span>{links.some(l=>l.packaging_id===editing.supply?.id&&l.product_id===p.id)&&<span className="text-xs text-primary">Vinculado</span>}</label>)}</div>
              <div className="space-y-1"><Label htmlFor="pack-units">Embalagens por {editing.supply?.consumption_mode==="per_unit"?"unidade":"pedido"}</Label><Input id="pack-units" type="number" min={1} max={1000} step={1} required value={quantity} onChange={e=>setQuantity(e.target.value)}/></div>
            </>}
            <DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={()=>setEditing(null)}>Cancelar</Button><Button type="submit" disabled={saving}>{saving?"Salvando...":"Salvar"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
