import { useMemo,useState } from "react";
import { Minus, Plus, Search, UtensilsCrossed } from "lucide-react";
import { Input } from "@/components/ui/input";
import { brl } from "@/lib/format";
import { catalogCategory,catalogMatches,type CatalogLine } from "@/lib/business-segments";
import type { Product } from "@/lib/store";

export function DeliveryCatalog({products,cart,onQuantity,disabled,accent,textColor}:{products:Product[];cart:CatalogLine[];onQuantity:(product:Product,delta:1|-1)=>void;disabled:boolean;accent:string;textColor:string}) {
  const [query,setQuery]=useState("");
  const [category,setCategory]=useState("");
  const categories=useMemo(()=>[...new Set(products.map(p=>catalogCategory(p.category)))].sort((a,b)=>a.localeCompare(b,"pt-BR")),[products]);
  const visible=products.filter(p=>catalogMatches(p,categories.includes(category)?category:"",query));
  const quantities=new Map(cart.map(l=>[l.productId,l.qty]));
  const count=cart.reduce((n,l)=>n+l.qty,0);
  return <section className="space-y-4">
    <div className="flex justify-between items-start gap-2"><div><h1 className="font-bold text-xl">🍽️ Cardápio</h1><p className="text-xs opacity-70 mt-1">Escolha seus itens e monte seu pedido.</p></div><span className="rounded-full px-3 py-1.5 text-xs font-semibold shrink-0" style={{background:accent+"22",color:textColor}}>{count} {count===1?"item":"itens"}</span></div>
    <div className="relative"><Search className="h-4 w-4 absolute left-3 top-3 opacity-60"/><Input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar no cardápio" aria-label="Buscar no cardápio" className="pl-9" /></div>
    <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Categorias">
      {["",...categories].map(c=><button type="button" key={c} onClick={()=>setCategory(c)} aria-pressed={(categories.includes(category)?category:"")===c} className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border" style={{borderColor:accent+"55",background:(categories.includes(category)?category:"")===c?accent+"30":"transparent"}}>{c||"Todos"}</button>)}
    </div>
    {visible.length===0&&<div className="rounded-xl border border-dashed p-6 text-center text-sm opacity-70">Nenhum item encontrado.</div>}
    <div className="grid gap-3 sm:grid-cols-2">
      {visible.map(p=>{const qty=quantities.get(p.id)??0;return <article key={p.id} className="overflow-hidden rounded-2xl border flex min-w-0 flex-col" style={{borderColor:accent+"33"}}>
        {p.imageUrl?<img loading="lazy" alt={p.name} src={p.imageUrl} className="w-full aspect-[16/10] object-cover"/>:<div className="w-full aspect-[16/10] grid place-items-center" style={{background:accent+"12"}}><UtensilsCrossed className="h-9 w-9 opacity-40"/></div>}
        <div className="p-3 flex-1 flex flex-col gap-2">
          <div className="min-w-0"><p className="text-xs opacity-65">{catalogCategory(p.category)}</p><h2 className="font-semibold leading-tight break-words mt-1">{p.name}</h2>{p.description&&<p className="text-xs opacity-75 whitespace-pre-line break-words mt-1">{p.description}</p>}</div>
          {qty>0&&p.addonIds?.length? <div className="rounded-lg border p-2 space-y-1.5"><div className="text-xs font-semibold">🍟 Adicionais sugeridos</div>{p.addonIds.flatMap(id=>{const extra=products.find(x=>x.id===id);if(!extra)return [];const n=quantities.get(id)??0;return [<div key={id} className="flex gap-2 items-center text-xs"><div className="flex-1 min-w-0"><span>{extra.name}</span><span className="block opacity-70">{brl(extra.price)}</span></div>{n>0&&<button type="button" disabled={disabled} onClick={()=>onQuantity(extra,-1)} className="rounded border size-7" aria-label={"Remover "+extra.name}>−</button>}<span>{n||""}</span><button type="button" disabled={disabled||n>=extra.stock} onClick={()=>onQuantity(extra,1)} className="rounded border size-7" aria-label={"Adicionar "+extra.name}>+</button></div>]})}</div>:null}
          <div className="mt-auto pt-2 flex flex-wrap gap-2 items-center justify-between"><span className="font-bold text-base">{brl(p.price)}</span>
            {qty>0?<div className="inline-flex gap-2 items-center rounded-full border p-1" style={{borderColor:accent+"55"}}><button type="button" disabled={disabled} onClick={()=>onQuantity(p,-1)} aria-label={"Remover um "+p.name} className="h-8 w-8 grid place-items-center rounded-full border"><Minus className="h-4 w-4"/></button><span className="min-w-5 text-center text-sm font-bold tabular-nums">{qty}</span><button type="button" disabled={disabled||qty>=p.stock} onClick={()=>onQuantity(p,1)} aria-label={"Adicionar um "+p.name} className="h-8 w-8 grid place-items-center rounded-full border disabled:opacity-40"><Plus className="h-4 w-4"/></button></div>:<button type="button" onClick={()=>onQuantity(p,1)} disabled={disabled||p.stock<1} className="inline-flex items-center gap-1 rounded-full px-3 py-2 text-sm font-semibold border" style={{borderColor:accent+"99",background:accent+"22"}}><Plus className="h-4 w-4"/>Adicionar</button>}
          </div>
        </div>
      </article>})}
    </div>
  </section>;
}
