import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import { toast } from "sonner";
import type { Order } from "@/lib/store";
import { brl } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

const stages={
  creating:"Verificando carrinho",checkout:"No carrinho",paying:"Confirmando pagamento",
  generate:"Pago",generating:"Gerando etiqueta",print:"Etiqueta solicitada",cancelled:"Cancelado"
};
type Shipment={
  order_id:string;shipment_id:string|null;stage:keyof typeof stages;service:string;price:number;
  tracking:string|null;shipment_status:string|null;updated_at:string
};
type Rate={id:number;label:string;price:number;days:number|null};
const dimensions={weight:"Peso (kg)",height:"Altura (cm)",width:"Largura (cm)",length:"Comprimento (cm)"};
const fields={name:"Nome",document:"CPF",phone:"Telefone",email:"E-mail",address:"Rua",number:"Número",district:"Bairro",city:"Cidade",state_abbr:"UF"};

async function request(storeId:string,action:string,params:object={}){
  const {data,error}=await supabase.functions.invoke("melhor-envio",{body:{storeId,action,...params}});
  if(error||!data||data.error)throw Error(data?.error||"Não foi possível consultar o envio. Reabra o pedido.");
  return data;
}

export function useOrderShipments(storeId:string|null|undefined,enabled:boolean){

  return useQuery({
    queryKey:["order-shipments",storeId],enabled:!!storeId && enabled,
    retry:false,staleTime:30000,refetchInterval:90000,
    queryFn:async()=>{
      const map=new Map<string,Shipment>();
      for(let offset=0;;offset+=500){
        const r=await request(storeId!,"orderList",{offset});
        if(r.disconnected)break;
        for(const row of r.shipments as Shipment[])map.set(row.order_id,row);
        if(r.shipments.length<500)break;
      }
      return map;
    }
  });
}

export function OrderShipping({storeId,order,close}:{storeId:string;order:Order;close:()=>void}){
  const cache=useQueryClient();
  const [useTestOrder,setUseTestOrder]=useState(false);
  const first=order.items[0];
  const [city,uf]=order.city.split(/\s*\/\s*/);
  const parts=order.address.match(/^(.+?)[,\s]+(?:n[º°.]?\s*)?(\d+[a-z]?|s\/n)(?:\s*,.*)?$/i);
  const recipient:Record<string,string>={
    name:order.customer,phone:order.phone,city,state_abbr:uf||"",district:order.district,
    address:parts?.[1]||order.address,number:parts?.[2]||"",
    document:first?.cpf||order.notes?.match(/CPF:\s*([\d.-]+)/i)?.[1]||"",
    email:first?.email||order.notes?.match(/E-?mail:\s*([^\s]+)/i)?.[1]||""
  };
  const [busy,setBusy]=useState(false);
  const [link,setLink]=useState("");
  const [rates,setRates]=useState<Rate[]>();
  const [selected,setSelected]=useState<Rate>();
  const [error,setError]=useState("");
  const [destination,setDestination]=useState(()=>String((order.items[0] as {cep?:string})?.cep ||
    order.notes?.match(/CEP\s*:\s*(\d{5}-?\d{3})/i)?.[1]||""));
  const [box,setBox]=useState<Record<string,number>>();
  const call=(action:string,params:object={})=>request(storeId,action,{orderId:order.id,...params});
  const key=["order-shipment",storeId,order.id];
  const detail=useQuery<{shipment:Shipment|null;origin?:string;box?:Record<string,number>}>({
    queryKey:key,queryFn:()=>call("orderRead"),retry:false,refetchOnWindowFocus:false,refetchOnMount:"always"
  });
  const row=detail.data?.shipment;
  const locked=busy||detail.isFetching;
  function reset(){setSelected(undefined);setRates(undefined);setError("");}
  async function run(action:string,params:object={}){
    if(locked)return;
    setBusy(true);setError("");
    try{
      const r=await call(action,params);
      if(r.quotes){setBox(r.box);setRates(r.quotes);return;}
      if(r.url){setLink(r.url);return;}
      cache.setQueryData(key,{...detail.data,shipment:r.shipment});
      void cache.invalidateQueries({queryKey:["order-shipments",storeId]});
      if(action==="orderTrack")toast.success(r.shipment.tracking?"Rastreio atualizado.":"Consulta concluída. Código ainda indisponível.");
    }catch(e){
      setError(e instanceof Error?e.message:"Tente novamente.");
      if(["orderCart","orderPay","orderGenerate"].includes(action))void detail.refetch();
    }finally{setBusy(false);}
  }
  const measured=box??detail.data?.box;
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)close();}}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle className="flex gap-2 items-center"><Truck className="size-5 text-primary"/> Melhor Envio · Teste</DialogTitle>
        <DialogDescription>{order.customer} · {order.city} · Pedido {order.id.slice(0,8)}</DialogDescription>
      </DialogHeader>
      <div className="text-sm bg-muted p-3 rounded-xl space-y-1">
        {order.items.map((it,i)=><div key={i} className="flex justify-between gap-2"><span>{it.qty} × {it.name}</span><strong>{brl(it.price*it.qty)}</strong></div>)}
      </div>
      <p className="text-xs text-muted-foreground">Sandbox · Sem cobrança ou postagem real. Use dados fictícios. A simulação não altera os motoboys nem o status da venda.</p>
      {detail.isLoading && <p>Consultando envio…</p>}
      {(error||detail.error) && <p role="alert" className="text-sm text-destructive">{error||detail.error?.message}</p>}
      {detail.data && !row && !detail.data.origin && <p>Salve o CEP de origem em Integrações → Melhor Envio.</p>}
      {detail.data?.origin && !row && <fieldset disabled={locked} className="space-y-4 min-w-0">
        <form className="space-y-3" onSubmit={e=>{
          e.preventDefault();reset();
          const f=new FormData(e.currentTarget);
          const parcel=Object.fromEntries(Object.keys(dimensions).map(k=>[k,Number(f.get(k))]));
          void run("orderQuote",{destination,box:parcel});
        }}>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <label>CEP da loja<Input readOnly value={detail.data.origin}/></label>
            <label>CEP de destino<Input required pattern="[0-9]{5}-?[0-9]{3}" value={destination} onChange={e=>{reset();setDestination(e.target.value);}}/></label>
          </div>
          <p className="text-xs text-muted-foreground">Confira o pacote completo. A estimativa empilha os itens em um volume. Se faltarem medidas, preencha os quatro campos.</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {Object.entries(dimensions).map(([k,title])=><label key={k} className="text-xs">{title}
              <Input name={k} required type="number" min="0.001" step="any" max="1000" defaultValue={measured?.[k]} onChange={reset}/>
            </label>)}
          </div>
          <Button className="w-full" type="submit">{locked?"Aguarde…":"Calcular frete"}</Button>
        </form>
        {rates?.length===0 && <p>Sem opções para este pacote e CEP.</p>}
        {rates?.map(r=><label key={r.id} className="flex items-center gap-2 text-sm border rounded-xl p-3 cursor-pointer">
          <input type="radio" name="service" checked={selected?.id===r.id} onChange={()=>setSelected(r)}/>
          <span className="flex-1">{r.label} · {r.days==null?"Prazo a consultar":r.days+" dia(s) úteis"}</span>
          <strong>{brl(r.price)}</strong>
        </label>)}
        {selected && <form autoComplete="off" className="space-y-3" onSubmit={e=>{
          e.preventDefault();
          const f=new FormData(e.currentTarget);
          const read=(prefix:string)=>Object.fromEntries(Object.keys(fields).map(k=>[k,f.get(prefix+k)]));
          void run("orderCart",{box,destination,service:selected.id,price:selected.price,from:read("from"),to:read("to")});
        }}>
          <p className="text-sm">Para proteger o cliente, use contatos e documentos de teste no Sandbox.</p>
          {["from","to"].map(prefix=><fieldset key={prefix} className="grid grid-cols-2 gap-2">
            <legend className="font-semibold text-sm mb-2">{prefix==="from"?"Remetente":"Destinatário"} de teste</legend>
            {prefix==="to" && <label className="col-span-2 flex gap-2 items-center text-xs">
              <input type="checkbox" checked={useTestOrder} onChange={e=>setUseTestOrder(e.target.checked)}/>
              Este pedido é fictício. Preencher os dados do destinatário para teste.
            </label>}
            {Object.entries(fields).map(([k,title])=><label key={k+String(prefix==="to"&&useTestOrder)} className="text-xs">{title}
              <Input name={prefix+k} type={k==="email"?"email":"text"} required defaultValue={prefix==="to"&&useTestOrder?recipient[k]:k==="name"?(prefix==="from"?"Loja Teste":"Pessoa Teste"):k==="email"?prefix+"@example.com":""}/>
            </label>)}
          </fieldset>)}
          <Button className="w-full">Adicionar ao carrinho de teste</Button>
        </form>}
      </fieldset>}
      {row && <fieldset disabled={locked} className="grid gap-3 text-sm min-w-0">
        <div className="border border-primary/30 bg-primary/5 rounded-xl p-4 space-y-2">
          <p className="flex justify-between gap-2"><strong>{row.service}</strong>{brl(Number(row.price))}</p>
          <p>{stages[row.stage]} {row.shipment_status && " · "+row.shipment_status}</p>
          {row.tracking && <div className="flex items-center gap-2 flex-wrap">
            <code className="text-lg select-all">{row.tracking}</code>
            <Button size="sm" variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(row.tracking!);toast.success("Código copiado.");}catch{toast.error("Copie o código manualmente.");}}}>Copiar</Button>
          </div>}
          <p className="text-xs text-muted-foreground break-all">{row.shipment_id}</p>
        </div>
        {row.stage==="checkout" && <Button onClick={()=>run("orderPay",{shipmentId:row.shipment_id})}>Pagar {brl(Number(row.price))} com saldo de teste</Button>}
        {row.stage==="generate" && <Button onClick={()=>run("orderGenerate",{shipmentId:row.shipment_id})}>Gerar etiqueta de teste</Button>}
        {row.stage==="print" && <Button onClick={()=>run("orderPrint")}>Consultar impressão</Button>}
        {link && <a href={link} target="_blank" rel="noreferrer" className="underline text-primary">Abrir etiqueta de teste ↗</a>}
        {row.shipment_id && <Button variant="outline" onClick={()=>run("orderTrack")}>Consultar rastreio</Button>}
        {["creating","paying","generating"].includes(row.stage) && <p>Operação em confirmação. Confira o envio no Sandbox antes de repetir.</p>}
        <Button variant="ghost" onClick={()=>detail.refetch()}>Atualizar envio</Button>
      </fieldset>}
    </DialogContent>
  </Dialog>;
}
