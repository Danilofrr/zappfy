import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { brl } from "@/lib/format";
import { summarize, type ShippingContent } from "../../supabase/functions/melhor-envio-oficial/content";

export function ShippingContentEditor({draft,change}:{draft:ShippingContent;change:(next:ShippingContent)=>void}) {
  const declaration=draft.kind==="declaration";
  const items=(lines:ShippingContent["lines"])=>change({...draft,lines});
  let total:number|undefined;
  let warning="";
  try {
    total=summarize({...draft,insurance:null}).value;
    summarize(draft);
  } catch(e) { warning=e instanceof Error?e.message:"Confira o conteúdo."; }
  return <section className="space-y-3 rounded-xl border p-3 text-sm">
    <h3 className="font-semibold">Documento do envio</h3>
    <div className="grid grid-cols-[2fr_3fr] gap-2">
      {(["invoice","declaration"] as const).map(kind=>
        <label key={kind} className={"flex cursor-pointer items-center gap-2 rounded-lg border p-2 text-xs font-medium "+(draft.kind===kind?"border-primary bg-primary/5":"")}>
          <input type="radio" name="documentKind" checked={kind===draft.kind}
            onChange={()=>change({...draft,kind,insurance:null})}/>
          {kind==="invoice"?"Nota fiscal (NF-e)":"Declaração de conteúdo"}
        </label>)}
    </div>
    {declaration && <p className="rounded-lg bg-amber-500/10 p-2 text-xs">Somente para remessas não comerciais dispensadas de nota fiscal. Para vendas da loja, use NF-e.</p>}
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold">Itens do envio</h3>
      <Button type="button" size="sm" variant="outline" disabled={draft.lines.length>=100}
        onClick={()=>items([...draft.lines,{name:"",qty:"1",price:""}])}>+ Adicionar item</Button>
    </div>
    {draft.lines.map((line,i)=>{
      const edit=(key:keyof typeof line,value:string)=>items(draft.lines.map((l,j)=>i===j?{...l,[key]:value}:l));
      return <div key={i} className="grid min-w-0 grid-cols-[1fr_2fr] gap-2 text-xs sm:grid-cols-[minmax(0,1fr)_4rem_7rem]">
        <label className="col-span-2 min-w-0 sm:col-span-1">Item {i+1}
          <Input value={line.name} onChange={e=>edit("name",e.target.value)} placeholder="Descrição do produto"/>
        </label>
        <label className="min-w-0">Qtd.
          <Input value={line.qty} inputMode="numeric" onChange={e=>edit("qty",e.target.value)}/>
        </label>
        <label className="min-w-0">Valor unitário (R$)
          <Input value={line.price} inputMode="decimal" placeholder="0,00" onChange={e=>edit("price",e.target.value)}/>
        </label>
        {draft.lines.length>1 && <button type="button" className="col-span-full justify-self-end text-destructive" onClick={()=>items(draft.lines.filter((_,j)=>i!==j))}>Remover item {i+1}</button>}
      </div>;
    })}
    <div className="flex items-center justify-between gap-3 border-t pt-3">
      <div>Total dos itens<strong className="block">{total===undefined?"—":brl(total)}</strong></div>
      <label className="w-36 text-xs">Valor segurado (R$)
        <Input inputMode="decimal" readOnly={declaration} value={draft.insurance??total?.toFixed(2).replace(".",",")??""}
          onChange={e=>change({...draft,insurance:e.target.value})}/>
      </label>
    </div>
    {warning && <p role="alert" className="text-xs text-destructive">{warning}</p>}
    {draft.insurance!==null && <button type="button" className="text-xs text-primary underline" onClick={()=>change({...draft,insurance:null})}>Usar o total dos itens como seguro</button>}
    <p className="text-xs text-muted-foreground">{declaration?"O seguro acompanha o total declarado.":"Use o valor real da mercadoria na nota, sem o frete."} Alterações valem só para este envio. Confira o peso e as medidas do pacote.</p>
  </section>;
}

export function ShippingDocumentFields({declaration}:{declaration:boolean}){
  return declaration ? <div className="space-y-3 rounded-xl border p-3 text-sm">
    <strong>Declaração de conteúdo (DC-e)</strong>
    <label className="block">Chave da DC-e já emitida (opcional)
      <Input name="dce" inputMode="numeric" pattern="[0-9]{44}" maxLength={44} placeholder="44 dígitos, se já emitiu"/>
    </label>
    <p className="text-xs text-muted-foreground">Se ainda não emitiu a DC-e, deixe em branco para o Melhor Envio usar os itens informados.</p>
    <label className="flex items-start gap-2 text-xs"><input type="checkbox" name="eligible" required/>Confirmo que esta remessa não é comercial e está dispensada de nota fiscal.</label>
  </div> : <div className="space-y-2 text-sm">
    <label className="block">Chave de acesso da NF-e
      <Input name="invoice" required inputMode="numeric" pattern="[0-9]{44}" maxLength={44} placeholder="44 dígitos da nota fiscal"/>
    </label>
    <label className="block">Inscrição estadual do remetente
      <Input name="registration" required maxLength={25} placeholder="Número da inscrição ou ISENTO, se aplicável"/>
    </label>
  </div>;
}
