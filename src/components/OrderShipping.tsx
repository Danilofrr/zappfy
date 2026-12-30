import { ShippingContentEditor, ShippingDocumentFields } from "./ShippingContentEditor";
import { summarize, type ShippingContent } from "../../supabase/functions/melhor-envio-oficial/content";
import { TestShippingContacts, readContact } from "@/components/TestShippingContacts";
import { ShippingDefaults } from "@/components/ShippingDefaults";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Printer, Truck, FileText } from "lucide-react";
import { toast } from "sonner";
import { useStore, type Order } from "@/lib/store";
import { brl } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";

const stages={
  creating:"Verificando carrinho",checkout:"No carrinho",paying:"Confirmando pagamento",
  generate:"Pago",generating:"Gerando etiqueta",print:"Etiqueta gerada",cancelled:"Cancelado"
};
type Shipment={
  order_id:string;shipment_id:string|null;stage:keyof typeof stages;service:string;price:number;
  tracking:string|null;shipment_status:string|null;updated_at:string
};
type Rate={id:number;label:string;price:number;days:number|null};


async function request(storeId:string,action:string,params:object={}){
  const {data,error}=await supabase.functions.invoke("melhor-envio-oficial",{body:{storeId,action,...params}});
  if(error||!data||data.error)throw Error(data?.error||"Não foi possível consultar o envio. Reabra o pedido.");
  return data;
}

export function useOrderShipments(storeId:string|null|undefined,enabled:boolean){

  return useQuery({
    queryKey:["live-order-shipments",storeId],enabled:!!storeId && enabled,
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
  const {access,hasPermission}=useStore();
  const [content,setContent]=useState<ShippingContent>(()=>({
    kind:"invoice",insurance:null,
    lines:order.items.map(item=>({name:item.name,qty:String(item.qty),price:Number(item.price).toFixed(2).replace(".",",")}))
  }));
  const canPay=hasPermission("me_pay");
  const cache=useQueryClient();
  const [busy,setBusy]=useState(false);

  const [rates,setRates]=useState<Rate[]>();
  const [selected,setSelected]=useState<Rate>();
  const [error,setError]=useState("");
  const [destination,setDestination]=useState(()=>String((order.items.find(it=>(it as {cep?:string}).cep) as {cep?:string})?.cep ||
    order.notes?.match(/CEP\s*:\s*(\d{5}-?\d{3})/i)?.[1]||""));
  const [box,setBox]=useState<Record<string,number>>();
  const call=(action:string,params:object={})=>request(storeId,action,{orderId:order.id,...params});
  const key=["live-order-shipment",storeId,order.id];
  const detail=useQuery<{shipment:Shipment|null;origin?:string;box?:Record<string,number>;packageKey?:string;multi?:boolean;source?:string}>({
    queryKey:key,queryFn:async()=>{
      const result=await call("orderRead");
      if(result.shipment?.tracking)void cache.invalidateQueries({queryKey:["live-order-shipments",storeId]});
      return result;
    },retry:false,refetchOnWindowFocus:false,refetchOnMount:"always",refetchInterval:q=>{
      const current=q.state.data?.shipment;
      return !busy&&current?.shipment_id&&!current.tracking&&current.stage!=="cancelled"?30000:false;
    }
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

      cache.setQueryData(key,{...detail.data,shipment:r.shipment});
      void cache.invalidateQueries({queryKey:["live-order-shipments",storeId]});
      if(action==="orderTrack")toast.success(r.shipment.tracking?"Rastreio atualizado.":"Consulta concluída. Código ainda indisponível.");
    }catch(e){
      setError(e instanceof Error?e.message:"Tente novamente.");
      if(["orderCart","orderPay","orderGenerate"].includes(action))void detail.refetch();
    }finally{setBusy(false);}
  }

  return <Dialog open onOpenChange={open=>{if(!open&&!busy)close();}}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle className="flex gap-2 items-center"><Truck className="size-5 text-primary"/> Melhor Envio</DialogTitle>
        <DialogDescription>{order.customer} · {order.city} · Pedido {order.id.slice(0,8)}</DialogDescription>
      </DialogHeader>
      {row && <div className="text-sm bg-muted p-3 rounded-xl space-y-1">
        {order.items.map((it,i)=><div key={i} className="flex justify-between gap-2"><span>{it.qty} × {it.name}</span><strong>{brl(it.price*it.qty)}</strong></div>)}
      </div>}
      <p className="text-xs text-muted-foreground">Frete da loja · Adicionar ao carrinho não gera cobrança. A compra da etiqueta usa saldo real.</p>
      {detail.isLoading && <p>Consultando envio…</p>}
      {(error||detail.error) && <p role="alert" className="text-sm text-destructive">{error||detail.error?.message}</p>}
      {detail.data && !row && <fieldset disabled={locked} className="space-y-4 min-w-0">
        <ShippingContentEditor draft={content} change={next=>{reset();setContent(next);}}/>
        <ShippingDefaults canSave={hasPermission("me_settings")} key={JSON.stringify([detail.data.origin,detail.data.box,detail.data.source])}
          storeId={storeId} orderId={order.id} origin={detail.data.origin} box={detail.data.box}
          packageKey={detail.data.packageKey} multi={detail.data.multi} source={detail.data.source}
          destination={destination} onDestination={v=>{reset();setDestination(v);}}
          onChange={reset} onSaved={()=>{reset();setBox(undefined);}}
          onQuote={parcel=>{
            reset();
            try{summarize(content);}catch(e){setError(e instanceof Error?e.message:"Confira os itens.");return;}
            void run("orderQuote",{destination,box:parcel,content});
          }}/>
        {rates?.length===0 && <p>Sem opções para este pacote e CEP.</p>}
        {rates?.map(r=><label key={r.id} className="flex items-center gap-2 text-sm border rounded-xl p-3 cursor-pointer">
          <input type="radio" name="service" checked={selected?.id===r.id} onChange={()=>setSelected(r)}/>
          <span className="flex-1">{r.label} · {r.days==null?"Prazo a consultar":r.days+" dia(s) úteis"}</span>
          <strong>{brl(r.price)}</strong>
        </label>)}
        {selected && <form autoComplete="off" className="space-y-3" onSubmit={e=>{
          e.preventDefault();
          const f=new FormData(e.currentTarget);
          if(!f.has("reviewed"))return;
          void run("orderCart",{content,invoice:f.get("invoice"),registration:f.get("registration"),eligible:f.has("eligible"),dce:f.get("dce"),box,destination,service:selected.id,price:selected.price,from:readContact(f,"from"),to:readContact(f,"to")});
        }}>
          <TestShippingContacts useStoreSender={!access?.isOwner} storeId={storeId} order={order}/>
          <ShippingDocumentFields declaration={content.kind==="declaration"}/>
          <Button className="w-full">Adicionar ao carrinho</Button>
        </form>}
      </fieldset>}
      {row && <fieldset disabled={locked} className="grid gap-3 text-sm min-w-0">
        <div className="border border-primary/30 bg-primary/5 rounded-xl p-4 space-y-2">
          <p className="flex justify-between gap-2"><strong>{row.service}</strong>{brl(Number(row.price))}</p>
          <p>{stages[row.stage]} {row.shipment_status && row.shipment_status!==stages[row.stage] && " · "+row.shipment_status}</p>
          {row.tracking && <div className="flex items-center gap-2 flex-wrap">
            <code className="text-lg select-all">{row.tracking}</code>
            <Button size="sm" variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(row.tracking!);toast.success("Código copiado.");}catch{toast.error("Copie o código manualmente.");}}}>Copiar</Button>
          </div>}
          <p className="text-xs text-muted-foreground break-all">{row.shipment_id}</p>
        </div>
        {row.stage==="checkout" && !canPay && <p>Envio no carrinho. Peça a alguém com permissão para pagar a etiqueta.</p>}
        {row.stage==="checkout" && canPay && <>
          <Button onClick={()=>{
            if(window.confirm("Confirmar pagamento de "+brl(Number(row.price))+" com o saldo real do Melhor Envio?"))
              void run("orderPay",{shipmentId:row.shipment_id,confirmPayment:true,confirmedPrice:Number(row.price)});
          }}>Pagar {brl(Number(row.price))} com saldo</Button>
          {access?.isOwner && <><a href="https://melhorenvio.com.br/" target="_blank" rel="noopener noreferrer" className="rounded-lg border p-3 text-center font-medium text-primary">Pagar no Melhor Envio ↗</a>
          <p className="text-xs text-muted-foreground">Abra o carrinho no Melhor Envio e selecione um ou mais fretes. Se já pagou por lá, clique em Atualizar envio.</p></>}
        </>}
        {row.stage==="generate" && <Button onClick={()=>run("orderGenerate",{shipmentId:row.shipment_id})}>Gerar etiqueta</Button>}
        {row.stage==="print" && row.shipment_id && <OfficialLabel key={row.shipment_id}
          storeId={storeId} orderId={order.id} tracking={row.tracking}/>}
        {row.shipment_id && <Button variant="outline" onClick={()=>run("orderTrack")}>Consultar rastreio</Button>}
        {["creating","paying","generating"].includes(row.stage) && <p>Operação em confirmação. Confira o envio no Melhor Envio antes de repetir.</p>}
        <Button variant="ghost" onClick={()=>detail.refetch()}>Atualizar envio</Button>
      </fieldset>}
    </DialogContent>
  </Dialog>;
}

function OfficialLabel({storeId,orderId,tracking}:{storeId:string;orderId:string;tracking:string|null}){
  const [file,setFile]=useState<Blob>();
  const [url,setUrl]=useState("");
  const [loading,setLoading]=useState(false);
  const [ready,setReady]=useState(false);
  const [error,setError]=useState("");
  const frame=useRef<HTMLIFrameElement>(null);
  useEffect(()=>{
    if(!file)return;
    const objectUrl=URL.createObjectURL(file);
    setUrl(objectUrl);
    return ()=>URL.revokeObjectURL(objectUrl);
  },[file]);

  async function open(){
    if(loading)return;
    setLoading(true);setError("");
    try{
      const data=await request(storeId,"orderPrint",{orderId,format:"pdf"});
      if(!(data instanceof Blob)||await data.slice(0,5).text()!=="%PDF-")
        throw new Error("O arquivo da etiqueta não está disponível. Tente novamente.");
      setFile(data.slice(0,data.size,"application/pdf"));
    }catch(e){
      setError(e instanceof Error?e.message:"Não foi possível abrir a etiqueta.");
    }finally{setLoading(false);}
  }
  function print(){
    try{
      const win=frame.current?.contentWindow;
      if(!win)throw Error();
      win.focus();
      win.print();
    }catch{
      setError("Este navegador não permite imprimir aqui. Baixe o PDF e imprima pelo leitor do aparelho.");
    }
  }
  return <section className="min-w-0 space-y-2" aria-label="Etiqueta oficial">
    {!url?<Button className="w-full" type="button" disabled={loading} onClick={open}>
      <FileText className="size-4"/>{loading?"Carregando etiqueta…":error?"Tentar abrir novamente":"Ver etiqueta"}
    </Button>:<>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" disabled={!ready} onClick={print}><Printer className="size-4"/>Imprimir</Button>
        <Button asChild variant="outline"><a download={"etiqueta-"+(tracking||orderId)+".pdf"} href={url}>
          <Download className="size-4"/>Baixar PDF
        </a></Button>
      </div>
      <iframe ref={frame} title="Etiqueta oficial de envio" src={url+"#view=FitH"} onLoad={()=>setReady(true)}
        className="block w-full rounded-lg border bg-white h-[52dvh]"/>
      <p className="text-xs text-muted-foreground">Se a prévia ou a impressão não abrir, use Baixar PDF.</p>
      <Button type="button" variant="ghost" className="w-full" onClick={()=>{setUrl("");setFile(undefined);setReady(false);setError("");}}>Fechar etiqueta</Button>
    </>}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
