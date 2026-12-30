import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { CheckoutView } from "@/components/CheckoutView";
import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import { toast } from "sonner";
import { useActiveStore } from "@/lib/active-store";
import { useStore } from "@/lib/store";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const dimensions = { weight:"Peso (kg)", height:"Altura (cm)", width:"Largura (cm)", length:"Comprimento (cm)" };
const address = { name:"Nome", document:"CPF", phone:"Telefone", email:"E-mail", address:"Rua", number:"Número", district:"Bairro", city:"Cidade", state_abbr:"UF" };
type Rate = {id:number;label:string;days:number|null;price:number};
type Box = Record<keyof typeof dimensions,number>;
type Info = {ready:boolean; connected:boolean; callback:string; origin?:string; packages:Record<string,Box>};
type Label = {id:string;price?:string;stage:"checkout"|"generate"|"print"};
const money=(n:number)=>n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});

export function MelhorEnvio(){
  const {activeStoreId}=useActiveStore();
  if(!activeStoreId) return <p>Selecione uma loja para configurar o Melhor Envio.</p>;
  return <Panel key={activeStoreId} storeId={activeStoreId}/>;
}

function Panel({storeId}:{storeId:string}){
  const {state}=useStore();
  const [preview,setPreview]=useState(false);
  const previewQuote=useCallback(async(items:{productId:string;qty:number}[],destination:string)=>{
    const {data,error}=await supabase.functions.invoke("melhor-envio",{body:{action:"checkoutPreview",storeId,items,destination}});
    if(error||!data?.quotes)throw Error(data?.error||"Não foi possível cotar o frete.");
    return (data.quotes as Rate[]).map(r=>({id:"me-test-"+r.id,price:r.price,label:r.label+(r.days==null?"":" · "+r.days+" dia(s) úteis")+" · Teste"}));
  },[storeId]);
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [productId,selectProduct]=useState("");
  const [destination,setDestination]=useState("");
  const [rates,setRates]=useState<Rate[]>();
  const [selected,selectRate]=useState<Rate>();
  const [label,setLabel]=useState<Label>();
  const [tracking,setTracking]=useState<{status:string;code:string;time:string}>();
  const [checking,setChecking]=useState(false);
  const [lookupId,setLookupId]=useState("");
  function consult(id:string){
    run(async()=>{
      setChecking(true);
      try{
        const r=await call("tracking",{id:id.trim()});
        setTracking({status:r.status,code:r.tracking || "",time:new Date().toLocaleTimeString("pt-BR")});
      }catch(e){setTracking(undefined);throw e;}
      finally{setChecking(false);}
    });
  }
  const [link,setLink]=useState("");
  async function call(action:string,values:object={}){
    const {data,error}=await supabase.functions.invoke("melhor-envio",{body:{action,storeId,...values}});
    if(error || !data || data.error) throw Error(data?.error || "Não foi possível acessar o Melhor Envio.");
    return data;
  }
  const status=useQuery<Info>({queryKey:["me-sandbox",storeId],queryFn:()=>call("status"),retry:false,refetchOnWindowFocus:false});
  const info=status.data;
  async function run(task:()=>Promise<void>){
    if(busy)return;
    setBusy(true);
    try{await task();}catch(e){toast.error(e instanceof Error?e.message:"Tente novamente.");}
    finally{setBusy(false);}
  }
  function clear(){
    selectRate(undefined);setRates(undefined);setLabel(undefined);setTracking(undefined);setLookupId("");setLink("");
  }
  const box=info?.packages[productId];
  if(!info) return <div className="p-5 border rounded-xl">{status.error?.message || "Consultando a loja…"}
    {status.error && <Button variant="outline" onClick={()=>status.refetch()}>Tentar novamente</Button>}</div>;
  return <div className="grid gap-5 lg:grid-cols-3 items-start">
    <section className="lg:col-span-2 min-w-0 rounded-2xl bg-card border p-4 sm:p-6 space-y-5">
      <div className="flex gap-3 items-center">
        <Truck className="text-blue-500 size-10 bg-blue-500/10 rounded-xl p-2"/>
        <div><h2 className="font-bold text-lg">Melhor Envio</h2>
          <p className="text-sm text-muted-foreground">{info.connected?"Conectado ao Sandbox":"Conta de teste desconectada"}</p>
        </div>
      </div>
      <p className="text-sm rounded-lg bg-amber-500/10 p-3">Ambiente de testes · Sem cobrança ou postagem real. Use dados fictícios. O checkout dos clientes continua como está.</p>
      <fieldset disabled={busy || status.isFetching} className="space-y-5 min-w-0">
        <div className="flex gap-2 flex-wrap">
          <Button disabled={!info.ready} onClick={()=>run(async()=>{
            const r=await call("connect");
            if(new URL(r.url).origin!=="https://sandbox.melhorenvio.com.br")throw Error("Endereço inválido.");
            window.location.assign(r.url);
          })}>{info.connected?"Autorizar novamente":"Conectar Melhor Envio"}</Button>
          <Button variant="outline" onClick={()=>{clear();setDirty(false);status.refetch();}}>Atualizar</Button>
          {info.connected && <Button variant="ghost" onClick={()=>run(async()=>{
            if(!confirm("Desconectar a conta e apagar as medidas de teste desta loja?"))return;
            await call("disconnect");clear();await status.refetch();
          })}>Desconectar</Button>}
        </div>
        {!info.ready && <p className="text-sm">Aguardando configuração do aplicativo de testes pelo administrador da Zappfy.</p>}
        {info.connected && <>
          <h3 className="border-t pt-4 font-semibold">Simular envio de uma unidade</h3>
          <select className="w-full bg-background border p-2 rounded-lg text-sm" aria-label="Produto" value={productId} onChange={e=>{selectProduct(e.target.value);setDirty(false);clear();}}>
            <option value="">Escolha o produto</option>
            {state.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {productId && <form key={productId+status.dataUpdatedAt} className="grid gap-3 sm:grid-cols-2" onChange={()=>{clear();setDirty(true);}} onSubmit={e=>{
            e.preventDefault();const f=new FormData(e.currentTarget);
            run(async()=>{
              await call("save",{productId,origin:f.get("origin"),box:Object.fromEntries(Object.keys(dimensions).map(k=>[k,Number(f.get(k))]))});
              clear();await status.refetch();setDirty(false);toast.success("Pacote salvo para esta loja.");
            });
          }}>
            <label className="text-sm sm:col-span-2">CEP de origem da loja<Input required name="origin" defaultValue={info.origin} pattern="[0-9]{5}-?[0-9]{3}"/></label>
            {Object.entries(dimensions).map(([k,title])=><label key={k} className="text-sm">{title}
              <Input type="number" step="any" min="0.001" max="1000" name={k} required defaultValue={box?.[k as keyof Box]}/>
            </label>)}
            <Button type="submit" variant="outline">Salvar pacote</Button>
          </form>}
          {box && !dirty && <form className="flex gap-2 items-end flex-wrap" onSubmit={e=>{
            e.preventDefault();clear();run(async()=>setRates((await call("quote",{productId,destination})).quotes));
          }}>
            <label className="text-sm">CEP de destino<Input required value={destination} pattern="[0-9]{5}-?[0-9]{3}" onChange={e=>{clear();setDestination(e.target.value);}}/></label>
            <Button type="submit">Calcular frete</Button>
          </form>}
          {rates?.length===0 && <p>Nenhum serviço disponível para um volume.</p>}
          {!label && rates?.map(r=><label key={r.id} className="flex items-center gap-3 p-3 rounded-lg border cursor-pointer text-sm">
            <input type="radio" name="rate" checked={selected?.id===r.id} onChange={()=>selectRate(r)}/>
            <span className="flex-1">{r.label} · {r.days==null?"Prazo a consultar":r.days+" dia(s) úteis"}</span>
            <strong>{money(r.price)}</strong>
          </label>)}
          {selected && !label && <form className="space-y-4" onSubmit={e=>{
            e.preventDefault();const f=new FormData(e.currentTarget);
            const read=(prefix:string)=>Object.fromEntries(Object.keys(address).map(k=>[k,f.get(prefix+k)]));
            run(async()=>{
              const r=await call("cart",{productId,destination,service:selected.id,price:selected.price,from:read("from"),to:read("to")});
              if(!r.id)throw Error("Confira o carrinho no Sandbox.");
              setTracking(undefined);setLabel({id:r.id,price:r.price,stage:"checkout"});
            });
          }}>
            {["from","to"].map(prefix=><fieldset key={prefix} className="grid sm:grid-cols-2 gap-2">
              <legend className="font-semibold mb-2">{prefix==="from"?"Remetente":"Destinatário"} de teste</legend>
              {Object.entries(address).map(([k,title])=><label className="text-xs" key={k}>{title}<Input required name={prefix+k}/></label>)}
            </fieldset>)}
            <Button type="submit">Adicionar ao carrinho de teste</Button>
          </form>}
          {label && <div className="border rounded-xl p-4 space-y-3 text-sm">
            <p className="break-all">Envio de teste {label.id} {label.price && money(Number(label.price))}</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={()=>run(async()=>{
                const r=await call(label.stage,{id:label.id});
                if(label.stage==="print")setLink(r.url);
                else setLabel({...label,stage:label.stage==="checkout"?"generate":"print"});
              })}>{{checkout:"Pagar com saldo de teste",generate:"Gerar etiqueta de teste",print:"Consultar impressão"}[label.stage]}</Button>
              <Button variant="outline" onClick={()=>consult(label.id)}>{checking?"Consultando…":"Consultar rastreio"}</Button>
            </div>
            {label.stage==="print" && !link && <p>A geração pode levar alguns instantes. Aguarde antes de consultar.</p>}
            {link && <a className="text-primary underline" href={link} target="_blank" rel="noreferrer">Abrir etiqueta de teste</a>}
          </div>}
          {!label && <details>
            <summary className="text-sm cursor-pointer">Consultar envio de teste anterior</summary>
            <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();consult(lookupId);}}>
              <label className="text-sm flex-1">ID do envio no Melhor Envio
                <Input required minLength={36} maxLength={36} value={lookupId} onChange={e=>{setLookupId(e.target.value);setTracking(undefined);}}/>
              </label>
              <Button variant="outline" type="submit">Consultar rastreio</Button>
            </form>
          </details>}
          <div role="status" aria-live="polite">
            {checking ? "Consultando rastreio…" : tracking && <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-2">
              <p className="text-xs text-muted-foreground">Rastreio de teste · Consulta às {tracking.time}</p>
              <p className="font-semibold">{tracking.status}</p>
              {tracking.code && <div className="flex flex-wrap items-center gap-3">
                <code className="select-all break-all text-lg">{tracking.code}</code>
                <Button variant="outline" size="sm" type="button" onClick={async()=>{
                  try{await navigator.clipboard.writeText(tracking.code);toast.success("Código copiado.");}
                  catch{toast.error("Selecione o código e copie manualmente.");}
                }}>Copiar código</Button>
              </div>}
            </div>}
          </div>
        </>}
      </fieldset>
    </section>
    <aside className="border rounded-2xl p-5 bg-card text-sm space-y-3">
      {info.connected && <div className="space-y-3 border-b pb-4">
        <h3 className="font-semibold">Envios por pedido</h3>
        <p>Em Pedidos e vendas, abra o caminhão verde para testar o frete de um pedido. O filtro Melhor Envio reúne as simulações salvas.</p>
        {state.settings.businessSegment!=="delivery" && <Button variant="outline" className="w-full" onClick={()=>setPreview(true)}>Testar frete no checkout</Button>}
        <details><summary className="cursor-pointer">Atualização automática de rastreio</summary>
          <p className="my-2">Na Área Dev do Sandbox, cadastre um webhook para os eventos de etiquetas da Zappfy usando esta URL.</p>
          <code className="break-all select-all">{info.callback}/webhook</code>
        </details>
      </div>}
      {preview && state.settings.businessSegment!=="delivery" && <Dialog open onOpenChange={setPreview}>
        <DialogContent className="sm:max-w-4xl max-h-[92dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Prévia do checkout · Sandbox</DialogTitle>
            <DialogDescription>Use um CEP de teste. O frete é estimado em um único pacote. A simulação não cria pedidos nem envia mensagens.</DialogDescription>
          </DialogHeader>
          <CheckoutView products={state.products} settings={state.settings} sandboxQuote={previewQuote}/>
        </DialogContent>
      </Dialog>}
      <h3 className="font-semibold">Como conectar</h3>
      <p>1. Entre na conta de teste da loja e autorize a Zappfy.</p>
      <p>2. Volte a Integrações → Melhor Envio e atualize a conexão.</p>
      <p>3. Salve as medidas do produto embalado e simule um frete.</p>
      <a target="_blank" rel="noreferrer" className="block text-primary" href="https://sandbox.melhorenvio.com.br/">Abrir Sandbox do Melhor Envio ↗</a>
      <details><summary className="cursor-pointer">URL de retorno do aplicativo</summary><code className="break-all">{info.callback}</code></details>
    </aside>
  </div>;
}
