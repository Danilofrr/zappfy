import {useState} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {Save} from "lucide-react";
import {toast} from "sonner";
import {Input} from "@/components/ui/input";
import {Button} from "@/components/ui/button";
import {supabase} from "@/integrations/supabase/client";

const dimensions={weight:"Peso (kg)",height:"Altura (cm)",width:"Largura (cm)",length:"Comprimento (cm)"};
type Parcel=Record<string,number>;
type Props={
  storeId:string;origin?:string|null;box?:Parcel;productId?:string;orderId?:string;
  packageKey?:string|null;multi?:boolean;source?:string;
  destination?:string;onDestination?:(value:string)=>void;
  onChange:()=>void;onSaved:()=>void;
  onQuote?:(box:Parcel)=>void;
};
export function ShippingDefaults(p:Props){
  const cache=useQueryClient();
  const [saving,setSaving]=useState(false);
  const [origin,setOrigin]=useState(p.origin??"");
  const [changed,setChanged]=useState(false);
  const [boxEdited,setBoxEdited]=useState(false);
  const [error,setError]=useState("");
  const defaultOnly=!p.orderId&&!p.productId;
  const target=defaultOnly?"padrão da loja":p.multi?"esta combinação":"este produto";
  const originChanged=origin.replace("-","")!==(p.origin??"").replace("-","");
  function edit(){setBoxEdited(true);setChanged(true);setError("");p.onChange();}
  async function save(values?:FormData,toggle?:HTMLInputElement|null){
    if(!/^\d{5}-?\d{3}$/.test(origin)){setError("Confira os 8 dígitos do CEP de origem.");return;}
    if(saving)return;
    setSaving(true);setError("");
    try{
      const action=!values?"saveOrigin":p.orderId?"saveOrderPackage":"save";
      const {data,error}=await supabase.functions.invoke("melhor-envio",{body:{
        action,storeId:p.storeId,origin,defaultOnly,productId:p.productId,orderId:p.orderId,
        packageKey:p.packageKey,box:values?readBox(values):undefined,makeDefault:values?.has("makeDefault")
      }});
      if(error||!data?.ok)throw Error(data?.error||"Não foi possível salvar. Tente novamente.");
      await Promise.all([["me-sandbox",p.storeId],["order-shipment",p.storeId]].map(queryKey=>
        cache.invalidateQueries({queryKey})));
      if(toggle)toggle.checked=false;
      setChanged(false);setBoxEdited(false);p.onSaved();
      toast.success(values?"CEP e pacote salvos para "+target+".":"CEP de origem salvo para toda a loja.");
    }catch(e){setError(e instanceof Error?e.message:"Falha ao salvar.");}
    finally{setSaving(false);}
  }
  function readBox(f:FormData){
    return Object.fromEntries(Object.keys(dimensions).map(k=>[k,Number(f.get(k))]));
  }
  return <form className="space-y-3" onSubmit={e=>{
    e.preventDefault();
    const f=new FormData(e.currentTarget);
    if((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value")==="quote" && p.onQuote){
      if(originChanged){setError("Salve o novo CEP de origem antes de calcular.");return;}
      if(!/^\d{5}-?\d{3}$/.test(p.destination??"")){setError("Informe os 8 dígitos do CEP de destino.");return;}
      p.onQuote(readBox(f));
    }else {const toggle=e.currentTarget.querySelector<HTMLInputElement>('input[name="makeDefault"]');void save(f,toggle);}
  }}>
    <fieldset disabled={saving} className="space-y-3 min-w-0">
      <div className="grid grid-cols-2 gap-3 text-sm">
        <label>CEP de origem da loja<Input required inputMode="numeric" pattern="[0-9]{5}-?[0-9]{3}" maxLength={9}
          placeholder="00000-000" value={origin} onChange={e=>{setOrigin(e.target.value);setChanged(true);setError("");p.onChange();}}/></label>
        {p.onDestination && <label>CEP de destino<Input inputMode="numeric" maxLength={9} placeholder="00000-000"
          value={p.destination} onChange={e=>{p.onDestination?.(e.target.value);setError("");}}/></label>}
        {!p.onDestination && <Button className="self-end" type="button" variant="outline" disabled={!originChanged||boxEdited} onClick={()=>save()}>Salvar só o CEP</Button>}
      </div>
      {p.onDestination && originChanged && !boxEdited && <Button type="button" variant="outline" size="sm" onClick={()=>save()}>Salvar só o CEP</Button>}
      <div className="rounded-xl bg-muted/50 border p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <strong className="text-sm">{defaultOnly?"Pacote padrão da loja":p.multi?"Pacote do pedido":"Pacote por unidade"}</strong>
          <span className="text-xs text-muted-foreground">{changed?"Alterações não salvas":!p.box?"Sem medidas":p.source==="estimated"?"Estimativa":p.source==="default"?"Padrão da loja":"Salvo"}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {Object.entries(dimensions).map(([k,title])=><label key={k} className="text-xs">{title}
            <Input name={k} type="number" inputMode="decimal" min="0.001" max="1000" step="any" required defaultValue={p.box?.[k]} onChange={edit}/>
          </label>)}
        </div>
        <p className="text-xs text-muted-foreground">{defaultOnly?"Usado por unidade onde ainda não há medidas próprias.":p.multi?"Confira o volume completo. As medidas salvas valem para os mesmos produtos e quantidades.":"As medidas deste produto têm prioridade sobre o padrão da loja."}</p>
        {!defaultOnly&&!p.multi && <label className="flex gap-2 text-sm items-center">
          <input type="checkbox" name="makeDefault" onChange={edit}/>Usar também como padrão da loja
        </label>}
        <Button variant="outline" className="w-full" type="submit" disabled={!!p.orderId&&!p.packageKey}>
          <Save className="size-4"/>{saving?"Salvando…":defaultOnly?"Salvar CEP e pacote padrão":p.multi?"Salvar CEP e combinação":"Salvar CEP e pacote do produto"}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {p.onQuote && <Button className="w-full" type="submit" value="quote" disabled={!origin||originChanged}>Calcular frete</Button>}
    </fieldset>
  </form>;
}
