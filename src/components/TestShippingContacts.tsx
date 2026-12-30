import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useStore, type Order } from "@/lib/store";

const fields={name:"Nome",document:"CPF ou CNPJ",phone:"Telefone",email:"E-mail",address:"Rua",number:"Número",district:"Bairro",city:"Cidade",state_abbr:"UF"};
type Contact=Record<string,string>;
const keys=Object.keys(fields);
export function readContact(form:FormData,prefix:string):Contact {
  return Object.fromEntries(keys.map(k=>[k,String(form.get(prefix+k)??"").trim()]));
}

export function orderContact(order:Order){
  const notes=(order.notes||"").replace(/\*/g,"");
  const place=order.city.trim().match(/^(.+?)\s*[/,-]\s*([a-z]{2})$/i);
  const parts=order.address.trim().match(/^(.+?)[,\s]+(?:n[º°o.]?\s*)?(\d+[a-z]?|s\/n)(?:\s*[,–-]\s*(.+))?$/i);
  const phone=order.phone.replace(/\D/g,"").replace(/^55(?=\d{10,11}$)/,"");
  return {
    name:order.customer,phone,city:place?.[1]||order.city,state_abbr:place?.[2]?.toUpperCase()||"",district:order.district,
    address:parts?.[1]||order.address,number:[parts?.[2],parts?.[3]].filter(Boolean).join(", "),
    document:notes.match(/^\s*CPF(?:\/CNPJ)?(?:\s+do\s+(?:cliente|comprador))?\s*:\s*([\d.-]+)/im)?.[1]||order.items.find(i=>i.cpf)?.cpf||"",
    email:notes.match(/^\s*E-?mail(?:\s+do\s+(?:cliente|comprador))?\s*:\s*([^\s]+)/im)?.[1]||order.items.find(i=>i.email)?.email||""
  };
}

function validCPF(raw:string){
  const cpf=raw.replace(/[.\s-]/g,"");
  if(!/^\d{11}$/.test(cpf)||/^(\d)\1+$/.test(cpf))return false;
  return [9,10].every(n=>{
    let sum=0;
    for(let i=0;i<n;i++)sum+=Number(cpf[i])*(n+1-i);
    return (sum*10%11)%10===Number(cpf[n]);
  });
}

function ContactFields({prefix,initial}:{prefix:string;initial:Contact}){
  const [values,setValues]=useState(initial);
  const missing=Object.entries(fields).filter(([k])=>!values[k]?.trim()).map(([,title])=>title);
  return <div className="grid grid-cols-2 gap-2">
    {missing.length>0&&missing.length<keys.length&&<p className="col-span-2 text-xs text-muted-foreground">Falta preencher {missing.join(", ")}.</p>}
    {Object.entries(fields).map(([k,title])=><label key={k} className="text-xs min-w-0">{title}
      <Input required name={prefix+k} type={k==="email"?"email":"text"} value={values[k]??""}
        pattern={k==="state_abbr"?"[a-zA-Z]{2}":".*\\S.*"}
        onChange={e=>setValues({...values,[k]:e.target.value})}/>
    </label>)}
  </div>;
}

// The sender profile is separate from connections, customer records and labels.
const table=()=> (supabase as SupabaseClient).from("me_live_senders");
const senderKey=(storeId:string,userId?:string)=>["me-live-sender",storeId,userId];
async function senderAction(storeId:string,action:string,sender?:Contact){
  const {data,error}=await supabase.functions.invoke("melhor-envio-oficial",{body:{storeId,action,sender}});
  if(error||!data||data.error)throw new Error(data?.error||"Remetente indisponível.");
  return data;
}
function useSender(storeId:string){
  const {user,access}=useStore();
  return useQuery({
    queryKey:senderKey(storeId,user?.id),retry:false,gcTime:0,staleTime:Infinity,
    queryFn:async()=>{
      if(!access?.isOwner)return (await senderAction(storeId,"senderRead")).sender as Contact|null;
      const {data,error}=await table().select("sender").eq("store_id",storeId).maybeSingle();
      if(error)throw error;
      return (data?.sender??null) as Contact|null;
    }
  });
}

export function SenderSettings({storeId,origin}:{storeId:string;origin?:string}){
  const {user,access}=useStore();
  const cache=useQueryClient();
  const {data,isPending,isError,refetch}=useSender(storeId);
  const [busy,setBusy]=useState(false);
  async function persist(sender:Contact|null){
    if(busy)return;
    if(sender&&!validCPF(sender.document)&&sender.document.replace(/\D/g,"").length!==14)return toast.error("Confira o CPF ou CNPJ do remetente.");
    if(sender&&!/^\d{10,11}$/.test(sender.phone.replace(/[\s()-]/g,"").replace(/^\+55/,"")))
      return toast.error("Informe o telefone com DDD.");
    setBusy(true);
    try{
      if(!access?.isOwner){
        if(!sender)return;
        await senderAction(storeId,"senderSave",sender);
      }else{
      const query=sender?table().upsert({store_id:storeId,sender},{onConflict:"store_id,owner_id"}):table().delete().eq("store_id",storeId);
      const {error}=await query.select("store_id").single();
      if(error)throw error;
      }
      cache.setQueryData(senderKey(storeId,user?.id),sender);
      toast.success(sender?"Remetente salvo nesta loja.":"Remetente removido.");
    }catch{toast.error("Não foi possível atualizar o remetente. Tente novamente.");}
    finally{setBusy(false);}
  }
  return <details className="rounded-xl border p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Remetente · {data?"Salvo — editar":"Configurar"}</summary>
    <p className="my-3 text-xs text-muted-foreground">Os envios desta loja usarão o CEP de origem salvo {origin||"na seção de medidas"}.</p>
    {isPending?<p>Carregando…</p>:isError?<Button type="button" onClick={()=>refetch()}>Tentar carregar novamente</Button>:
      <form autoComplete="off" onSubmit={e=>{e.preventDefault();void persist(readContact(new FormData(e.currentTarget),"from"));}}>
        <fieldset disabled={busy} className="space-y-3">
          <ContactFields key={String(!!data)} prefix="from" initial={data||{}}/>
          <Button type="submit">{busy?"Salvando…":"Salvar remetente"}</Button>
          {access?.isOwner&&data&&<Button type="button" variant="ghost" onClick={()=>{if(window.confirm("Remover o remetente desta loja?"))void persist(null);}}>Remover</Button>}
        </fieldset>
      </form>}
  </details>;
}

function sameDocument(a:string,b:string){
  const digits=a.replace(/\D/g,"");
  return digits.length===11&&digits===b.replace(/\D/g,"");
}

export function TestShippingContacts({storeId,order,useStoreSender}:{storeId:string;order?:Order;useStoreSender?:boolean}){
  if(useStoreSender)return <ContactReview order={order} isError={false} useStoreSender/>;
  return <OwnerContacts storeId={storeId} order={order}/>;
}

function OwnerContacts({storeId,order}:{storeId:string;order?:Order}){
  const {data,isPending,isError,dataUpdatedAt}=useSender(storeId);
  if(isPending)return <p role="status">Carregando remetente…</p>;
  return <ContactReview key={storeId+":"+dataUpdatedAt+":"+order?.id} data={data} order={order} isError={isError}/>;
}

function ContactReview({data,order,isError,useStoreSender}:{useStoreSender?:boolean;data?:Contact|null;order?:Order;isError:boolean}){
  const recipient=order?orderContact(order):{document:""};
  const [duplicate,setDuplicate]=useState(()=>sameDocument(data?.document||"",recipient.document));
  return <div className="space-y-3" onChange={e=>{
    const input=e.target;
    if(!(input instanceof HTMLInputElement)||!input.form)return;
    if(input.name==="fromdocument"||input.name==="todocument"){
      const form=new FormData(input.form);
      setDuplicate(sameDocument(String(form.get("fromdocument")??""),String(form.get("todocument")??"")));
    }
  }}>
    {useStoreSender ? <p className="text-sm">O envio usará o remetente cadastrado pela loja.</p> : <fieldset className="space-y-2">
      <legend className="font-semibold text-sm">Remetente</legend>
      <p className="text-xs text-muted-foreground">{isError?"Falha ao carregar. Preencha manualmente.":data?"Dados salvos da loja. Alterações aqui valem só para este envio.":"Para reutilizar, salve em Integrações → Melhor Envio → Remetente."}</p>
      <ContactFields prefix="from" initial={data||{}}/>
    </fieldset>}
    <fieldset className="space-y-2">
      <legend className="font-semibold text-sm">Destinatário</legend>
      {order&&<p className="text-xs text-muted-foreground">Preenchido pelo pedido. Confira os dados de entrega. O pedido original não será alterado.</p>}
      <ContactFields prefix="to" initial={recipient}/>
      {duplicate&&<p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-sm">
        Os CPFs são iguais. Confira os documentos antes de prosseguir.
      </p>}
    </fieldset>
    <label className="block text-sm">Chave de acesso da NF-e
      <Input name="invoice" required inputMode="numeric" pattern="[0-9]{44}" maxLength={44} placeholder="44 dígitos da nota fiscal da venda"/>
    </label>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" required name="reviewed"/>Conferi os dados da venda e o endereço de entrega.</label>
  </div>;
}
