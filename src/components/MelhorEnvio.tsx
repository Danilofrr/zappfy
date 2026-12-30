import { SenderSettings } from "@/components/TestShippingContacts";
import { ShippingDefaults } from "@/components/ShippingDefaults";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import { toast } from "sonner";
import { useActiveStore } from "@/lib/active-store";
import { useStore } from "@/lib/store";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const dimensions = { weight:"Peso (kg)", height:"Altura (cm)", width:"Largura (cm)", length:"Comprimento (cm)" };
type Rate = {id:number;label:string;days:number|null;price:number};
type Box = Record<keyof typeof dimensions,number>;
type Info = {ready:boolean; connected:boolean; callback?:string; products?:{id:string;name:string}[]; origin?:string; packages:Record<string,Box>};
const money=(n:number)=>n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});

export function MelhorEnvio(){
  const {activeStoreId}=useActiveStore();
  if(!activeStoreId) return <p>Selecione uma loja para configurar o Melhor Envio.</p>;
  return <Panel key={activeStoreId} storeId={activeStoreId}/>;
}

function Panel({storeId}:{storeId:string}){
  const {state,access,user}=useStore();
  const owner=access?.isOwner===true;
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [productId,selectProduct]=useState("");
  const [destination,setDestination]=useState("");
  const [rates,setRates]=useState<Rate[]>();
  async function call(action:string,values:object={}){
    const {data,error}=await supabase.functions.invoke("melhor-envio-oficial",{body:{action,storeId,...values}});
    if(error || !data || data.error) throw Error(data?.error || "Não foi possível acessar o Melhor Envio.");
    return data;
  }
  const status=useQuery<Info>({queryKey:["me-live",storeId,user?.id],queryFn:()=>call("status"),retry:false,refetchOnWindowFocus:false});
  const info=status.data;
  async function run(task:()=>Promise<void>){
    if(busy)return;
    setBusy(true);
    try{await task();}catch(e){toast.error(e instanceof Error?e.message:"Tente novamente.");}
    finally{setBusy(false);}
  }
  function clear(){
    setRates(undefined);
  }
  const ownBox=info?.packages[productId];
  const box=ownBox??info?.packages["$default"];
  if(!info) return <div className="p-5 border rounded-xl">{status.error?.message || "Consultando a loja…"}
    {status.error && <Button variant="outline" onClick={()=>status.refetch()}>Tentar novamente</Button>}</div>;
  return <div className="grid gap-5 lg:grid-cols-3 items-start">
    <section className="lg:col-span-2 min-w-0 rounded-2xl bg-card border p-4 sm:p-6 space-y-5">
      <div className="flex gap-3 items-center">
        <Truck className="text-blue-500 size-10 bg-blue-500/10 rounded-xl p-2"/>
        <div><h2 className="font-bold text-lg">Melhor Envio</h2>
          <p className="text-sm text-muted-foreground">{info.connected?"Conta conectada":"Conecte a conta da sua loja"}</p>
        </div>
      </div>
      <p className="text-sm rounded-lg bg-amber-500/10 p-3">Consultar o frete é grátis. Ao pagar uma etiqueta, o valor será descontado do saldo da sua conta no Melhor Envio.</p>
      <fieldset disabled={busy || status.isFetching} className="space-y-5 min-w-0">
        <div className="flex gap-2 flex-wrap">
          {owner && <Button disabled={!info.ready} onClick={()=>run(async()=>{
            const r=await call("connect");
            if(new URL(r.url).origin!=="https://melhorenvio.com.br")throw Error("Endereço inválido.");
            window.location.assign(r.url);
          })}>{info.connected?"Autorizar novamente":"Conectar Melhor Envio"}</Button>}
          <Button variant="outline" onClick={()=>{clear();setDirty(false);status.refetch();}}>Atualizar</Button>
          {owner && info.connected && <Button variant="ghost" onClick={()=>run(async()=>{
            if(!confirm("Desconectar esta conta? O CEP e os pacotes serão mantidos."))return;
            await call("disconnect");clear();await status.refetch();
          })}>Desconectar</Button>}
        </div>
        {!info.ready && <p className="text-sm">Aguardando configuração do aplicativo pelo administrador da Zappfy.</p>}
        {info.connected && <>
          <SenderSettings storeId={storeId} origin={info.origin}/>
          <h3 className="border-t pt-4 font-semibold">Origem e medidas de envio</h3>
          <select className="w-full bg-background border p-2 rounded-lg text-sm" aria-label="Produto" value={productId} onChange={e=>{selectProduct(e.target.value);setDirty(false);clear();}}>
            <option value="">Pacote padrão da loja</option>
            {(info.products??state.products).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <ShippingDefaults key={JSON.stringify([productId,info.origin,box,!!ownBox])}
            storeId={storeId} productId={productId} origin={info.origin} box={box}
            source={productId&&!ownBox?"default":"saved"}
            onChange={()=>{clear();setDirty(true);}} onSaved={()=>{clear();setDirty(false);}}/>
          {!productId && <p className="text-xs text-muted-foreground">Selecione um produto acima para simular o frete ou salvar medidas específicas.</p>}
          {productId && box && !dirty && <form className="flex gap-2 items-end flex-wrap" onSubmit={e=>{
            e.preventDefault();clear();run(async()=>setRates((await call("quote",{productId,destination})).quotes));
          }}>
            <label className="text-sm">CEP de destino<Input required value={destination} pattern="[0-9]{5}-?[0-9]{3}" onChange={e=>{clear();setDestination(e.target.value);}}/></label>
            <Button type="submit">Calcular frete</Button>
          </form>}
          {rates?.length===0 && <p>Nenhum serviço disponível para um volume.</p>}
          {rates?.map(r=><div key={r.id} className="flex justify-between rounded-xl border p-3 text-sm"><span>{r.label} {r.days!=null&&"· "+r.days+" dias úteis"}</span><strong>{money(r.price)}</strong></div>)}
          {!!rates?.length&&<p className="text-sm">Para contratar um frete, abra a venda em Pedidos.</p>}
        </>}
      </fieldset>
    </section>
    {!owner ? <aside className="rounded-2xl border p-5 space-y-3 text-sm">
      <h3 className="font-semibold">Configurações da loja</h3>
      <p>O remetente, o CEP e as medidas salvas serão usados nos próximos envios desta loja.</p>
      <p>Somente o proprietário pode conectar ou desconectar a conta. O pagamento de etiquetas exige uma permissão separada.</p>
    </aside> : <aside className="border rounded-2xl p-5 bg-card text-sm space-y-3">
      {info.connected && <div className="space-y-3 border-b pb-4">
        <h3 className="font-semibold">Envios por pedido</h3>
        <p>Em Pedidos e vendas, abra o caminhão verde para cotar e comprar o frete. Para pagar em lote, adicione os envios ao carrinho e finalize no Melhor Envio.</p>
        <details><summary className="cursor-pointer">Atualização automática de rastreio</summary>
          <p className="my-2">Na Área Dev do Melhor Envio, cadastre um webhook para os eventos de etiquetas da Zappfy usando esta URL.</p>
          <code className="break-all select-all">{info.callback}/webhook</code>
        </details>
      </div>}
      <h3 className="font-semibold">Como conectar</h3>
      <p>1. Clique em “Conectar Melhor Envio”, entre na conta da loja e autorize a Zappfy.</p>
      <p>2. Volte a Integrações → Melhor Envio e clique em “Atualizar”.</p>
      <p>3. Salve os dados do remetente, confira o CEP e as medidas do pacote e consulte o frete.</p>
      <a target="_blank" rel="noreferrer" className="block text-primary" href="https://melhorenvio.com.br/">Abrir Melhor Envio ↗</a>
      <details><summary className="cursor-pointer">URL de retorno do aplicativo</summary><code className="break-all">{info.callback}</code></details>
    </aside>}
  </div>;
}
