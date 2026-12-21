import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useStore } from "@/lib/store";
import { BUSINESS_SEGMENTS, businessSegmentInfo, isBusinessSegment, type BusinessSegment } from "@/lib/business-segments";

export function SegmentSelect({value,onChange,required=false,id="business-segment",dark=false}:{value:BusinessSegment|"";onChange:(value:BusinessSegment|"")=>void;required?:boolean;id?:string;dark?:boolean}) {
  return <select id={id} aria-label="Tipo de negócio" required={required} value={value} onChange={e=>onChange(isBusinessSegment(e.target.value)?e.target.value:"")}
    className={"w-full min-w-0 rounded-xl border px-3 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary "+(dark?"border-white/15 bg-[#1a1a1a] text-white":"border-input bg-background text-foreground")}>
    <option value="" disabled>Selecione seu tipo de negócio</option>
    {BUSINESS_SEGMENTS.map(s=><option value={s.value} key={s.value}>{s.emoji} {s.label}</option>)}
  </select>;
}

/** Display-only preference per store; permissions are always resolved separately. */
export function BusinessSegmentSetup({onboarding=false}:{onboarding?:boolean}) {
  const {state,access,loading,accessStatus,saveBusinessSegment}=useStore();
  const current=state.settings.businessSegment;
  const [selected,setSelected]=useState<BusinessSegment|"">(isBusinessSegment(current)?current:"");
  const [busy,setBusy]=useState(false);
  useEffect(()=>setSelected(isBusinessSegment(current)?current:""),[current]);
  if(loading||accessStatus!=="ready"||!access?.isOwner||(onboarding&&current!==null))return null;
  const info=selected?businessSegmentInfo(selected):null;
  async function save(){
    if(!selected||busy)return;
    setBusy(true);
    try{await saveBusinessSegment(selected)}finally{setBusy(false)}
  }
  return <section className="rounded-2xl border border-border bg-card p-4 sm:p-6 mb-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold text-lg">{onboarding?"Qual é o seu tipo de negócio?":"Segmento da loja"}</h2><p className="mt-1 text-sm text-muted-foreground">Personalize o menu e a experiência da sua loja. Seus dados e permissões não mudam.</p></div>{current&&<span className="rounded-full bg-primary/10 px-3 py-1.5 text-xs text-primary">{businessSegmentInfo(current).emoji} {businessSegmentInfo(current).label}</span>}</div>
    <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="Tipo de negócio">
      {BUSINESS_SEGMENTS.map(s=><button key={s.value} type="button" role="radio" aria-checked={selected===s.value} onClick={()=>setSelected(s.value)} disabled={busy} className={"min-w-0 rounded-xl border p-3 flex gap-3 items-start text-left transition-colors "+(selected===s.value?"border-primary bg-primary/10 ring-1 ring-primary":"border-border hover:bg-muted")}>
        <span className="text-2xl" aria-hidden>{s.emoji}</span><span className="min-w-0"><span className="block font-semibold text-sm">{s.label}</span><span className="block text-xs text-muted-foreground mt-1">{s.detail}</span></span>
      </button>)}
    </div>
    {info?.value==="delivery"&&<p className="mt-3 text-xs text-muted-foreground">O link público da loja passa a mostrar fotos, categorias, preços e carrinho do cardápio. Configure as opções e taxas de entrega antes de compartilhar.</p>}
    <div className="mt-4 flex justify-end"><Button type="button" disabled={!selected||busy||current===selected} onClick={save}>{busy?"Salvando...":onboarding?"Configurar meu negócio":"Salvar segmento"}</Button></div>
  </section>;
}
