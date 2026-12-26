import { useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Package, ListChecks } from "lucide-react";
import { allProductsConfirmed, productChecklistProgress, productImagePath, type CourierProductLine } from "@/lib/courier-product-checklist";

type ProductTheme = {
  card_color: string;
  card_border_color: string;
  background_color: string;
  title_color: string;
  text_color: string;
  button_color: string;
};
function isLightBackground(color: string): boolean {
  const hex=color.replace("#","");
  if(!/^[0-9a-f]{6}$/i.test(hex)) return false;
  const [r,g,b]=[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16));
  return (r*299+g*587+b*114)/1000>150;
}
const numberFormat=new Intl.NumberFormat("pt-BR",{maximumFractionDigits:3});
const quantityText=(qty:number|null)=>qty===null?"?":numberFormat.format(qty);

function ProductThumbnail({line}:{line:CourierProductLine}) {
  const src=productImagePath(line.productId);
  const [failed,setFailed]=useState(false);
  if(!src||failed) return null;
  return <img src={src} alt="" loading="lazy" decoding="async" onError={()=>setFailed(true)}
    className="h-14 w-14 shrink-0 rounded-xl border border-black/10 bg-white object-contain sm:h-16 sm:w-16"/>;
}

export function CourierProductChecklist({
  lines, theme, confirmed=[], onToggle, heading="Produtos para entregar", emptyMessage="Nenhum produto informado neste pedido. Confira com a loja antes de sair.", className="",
}:{
  lines:readonly CourierProductLine[];
  theme:ProductTheme;
  confirmed?:readonly string[];
  onToggle?:(key:string)=>void;
  heading?:string;
  emptyMessage?:string;
  className?:string;
}) {
  const light=isLightBackground(theme.card_color);
  const green=light?"#166534":"#86efac";
  const warning=light?"#92400e":"#fcd34d";
  const progress=productChecklistProgress(lines,confirmed);
  const complete=lines.length>0&&allProductsConfirmed(lines,confirmed);
  const count=progress.knownQuantities?progress.total:lines.length;
  const checkCount=progress.knownQuantities?progress.checked:progress.checkedLines;
  const unitLabel=progress.knownQuantities?(count===1?"unidade":"unidades"):(count===1?"item":"itens");
  const checkedKeys=new Set(confirmed);
  const border=onToggle?(complete?(light?"#86efac":"#166534"):(light?"#f3c77b":"#a16207")):theme.card_border_color;
  return (
    <section className={"rounded-2xl border-2 p-3 sm:p-4 "+className}
      style={{background:light?"#f8faf9":theme.background_color,borderColor:border,color:theme.text_color}}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-extrabold tracking-tight" style={{color:theme.title_color}}>
          <Package className="h-5 w-5 shrink-0" style={{color:green}}/>{heading}
        </h3>
        {lines.length>0&&<span className="rounded-lg px-2.5 py-1 text-sm font-black tabular-nums" style={{background:light?"#e5f5e9":"#183327",color:green}}>{quantityText(count)} {unitLabel}</span>}
      </div>
      {lines.length===0 ? <div className="flex items-start gap-2 rounded-xl border p-3 text-sm font-semibold" style={{borderColor:border,color:warning}}><AlertTriangle className="mt-0.5 h-5 w-5 shrink-0"/>{emptyMessage}</div> :
        <>
          {onToggle&&<p className="mb-3 text-sm font-semibold" style={{color:theme.title_color}}>Confira a quantidade, modelo e cor de cada item.</p>}
          <div className="space-y-2.5">
            {lines.map(line=>{
              const checked=checkedKeys.has(line.key);
              const singleColor=line.colors.length===1?line.colors[0]:null;
              return <div key={line.key} className="overflow-hidden rounded-xl border" style={{background:theme.card_color,borderColor:checked?(light?"#86efac":"#166534"):theme.card_border_color}}>
                <div className="flex items-start gap-3 p-3">
                  <div className="flex w-14 shrink-0 flex-col gap-2 sm:w-16">
                  <span className="flex min-h-14 w-full flex-col items-center justify-center rounded-xl px-1 py-1 leading-none tabular-nums"
                    style={{background:light?"#eaf4ed":"#173324",color:green}}>
                    <span className="text-2xl font-black sm:text-3xl">{quantityText(line.quantity)}<span className="text-base">×</span></span>
                    <span className="mt-1 text-[10px] font-bold uppercase">Qtd.</span>
                  </span>
                  <ProductThumbnail key={line.productId||"no-image"} line={line}/>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-lg font-extrabold leading-snug tracking-tight [overflow-wrap:anywhere]" style={{color:theme.title_color}}>{line.name}</div>
                    {line.variant&&<div className="mt-1 break-words text-sm font-semibold" style={{color:theme.title_color}}>{line.variant}</div>}
                    {(line.models.length>0||line.colors.length>0)&&<div className="mt-2 flex flex-wrap gap-1.5">
                      {line.models.map(model=><span key={model} className="rounded-md border px-2 py-1 text-sm font-black" style={{borderColor:theme.card_border_color,color:theme.title_color,background:light?"#f1f5f9":"#1f2b25"}}>{model}</span>)}
                      {line.colors.map(color=><span key={color.label} className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm font-black" style={{borderColor:theme.card_border_color,background:light?"#f1f5f9":"#1f2b25",color:light?color.lightInk:color.darkInk}}>
                        <span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-full border" style={{background:color.swatch,borderColor:light?"#94a3b8":"#64748b"}}/>{color.label}
                      </span>)}
                    </div>}
                    {line.quantity===null&&<p className="mt-1 text-xs font-semibold" style={{color:warning}}>Quantidade não informada. Confirme com a loja.</p>}
                  </div>
                </div>
                {onToggle&&<button type="button" role="checkbox" aria-checked={checked}
                  onClick={()=>onToggle(line.key)}
                  className="flex min-h-14 w-full touch-manipulation cursor-pointer items-center gap-3 border-t px-3 py-3 text-left text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-green-600 sm:text-base"
                  style={{borderColor:checked?(light?"#86efac":"#166534"):theme.card_border_color,background:checked?(light?"#ecfdf3":"#163426"):theme.card_color,color:checked?green:theme.title_color}}
                  aria-label={`Conferir ${quantityText(line.quantity)}× ${line.name}${line.variant?" "+line.variant:""}`}>
                  <span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border-2"
                    style={{borderColor:checked?green:(light?"#64748b":"#94a3b8"),background:checked?(light?"#15803d":"#22c55e"):theme.card_color,color:light?"#ffffff":"#052e16"}}>
                    {checked&&<Check className="h-5 w-5" strokeWidth={3}/>}
                  </span>
                  <span className="min-w-0 break-words">
                    {checked?"Conferido":line.quantity===null?"Conferi com a loja":`Conferi ${quantityText(line.quantity)} ${line.quantity===1?"unidade":"unidades"}`}
                    {!checked&&singleColor? ` · ${singleColor.label}`:""}
                    {!checked&&<span className="block text-xs font-medium opacity-70">Toque para confirmar</span>}
                  </span>
                </button>}
              </div>;
            })}
          </div>
          {onToggle&&<div className="mt-3 rounded-xl border p-3" style={{borderColor:border,background:theme.card_color}}>
            <div className="flex items-center justify-between gap-2 text-sm font-bold" style={{color:complete?green:theme.title_color}}>
              <span className="flex items-center gap-1.5">{complete?<CheckCircle2 className="h-4 w-4"/>:<ListChecks className="h-4 w-4"/>}{complete?"Tudo conferido":"Conferência obrigatória"}</span>
              <span className="tabular-nums">{quantityText(checkCount)}/{quantityText(count)}</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full" style={{background:light?"#e2e8f0":"#334155"}} role="progressbar" aria-label="Produtos conferidos" aria-valuenow={checkCount} aria-valuemin={0} aria-valuemax={count}>
              <div className="h-full rounded-full transition-all" style={{width:(count>0?Math.min(100,100*checkCount/count):0)+"%",background:light?"#16a34a":"#4ade80"}}/>
            </div>
            {!complete ? <p className="mt-2 text-xs font-semibold" style={{color:warning}}>Toque em cada item para liberar o início da entrega.</p> : <p className="mt-2 text-xs font-semibold" style={{color:green}}>Tudo certo! Você já pode iniciar a entrega.</p>}
          </div>}
        </>
      }
    </section>
  );
}
