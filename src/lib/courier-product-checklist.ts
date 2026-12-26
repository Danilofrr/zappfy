export type CourierProductItem = {
  name: string;
  qty: number;
  productId?: string | null;
  product_id?: string | null;
  variant_label?: string | null;
  variantLabel?: string | null;
};
type ReturnInfo = {
  resolution_type?: string | null;
  product_id?: string | null;
  product_name?: string | null;
  new_product_id?: string | null;
  new_product_name?: string | null;
  quantity?: number | null;
};
type ProductDelivery = {
  operation_type?: "delivery" | "exchange" | "return";
  order: { items?: readonly CourierProductItem[] | null };
  return_info?: ReturnInfo | null;
};
export type ProductColor = { label: string; swatch: string; lightInk: string; darkInk: string };
export type CourierProductLine = {
  key: string;
  name: string;
  variant: string;
  productId: string | null;
  quantity: number | null;
  colors: ProductColor[];
  models: string[];
};

const colorDefinitions: Array<ProductColor & { terms: string[] }> = [
  {label:"ROSÉ",swatch:"#d49aa7",lightInk:"#9d174d",darkInk:"#fda4af",terms:["ROSE GOLD","ROSE","ROSA GOLD"]},
  {label:"ROSA",swatch:"#ec4899",lightInk:"#9d174d",darkInk:"#f9a8d4",terms:["ROSA","PINK"]},
  {label:"PRATA",swatch:"#cbd5e1",lightInk:"#334155",darkInk:"#e2e8f0",terms:["PRATA","SILVER","PRATEADO","PRATEADA"]},
  {label:"PRETO",swatch:"#18181b",lightInk:"#18181b",darkInk:"#f4f4f5",terms:["PRETO","PRETA","BLACK"]},
  {label:"BRANCO",swatch:"#ffffff",lightInk:"#334155",darkInk:"#f8fafc",terms:["BRANCO","BRANCA","WHITE"]},
  {label:"DOURADO",swatch:"#d6a642",lightInk:"#854d0e",darkInk:"#fde68a",terms:["DOURADO","DOURADA","GOLD"]},
  {label:"AZUL",swatch:"#2563eb",lightInk:"#1d4ed8",darkInk:"#93c5fd",terms:["AZUL","BLUE"]},
  {label:"VERDE",swatch:"#16a34a",lightInk:"#166534",darkInk:"#86efac",terms:["VERDE","GREEN"]},
  {label:"VERMELHO",swatch:"#dc2626",lightInk:"#991b1b",darkInk:"#fca5a5",terms:["VERMELHO","VERMELHA","RED"]},
  {label:"ROXO",swatch:"#9333ea",lightInk:"#6b21a8",darkInk:"#d8b4fe",terms:["ROXO","ROXA","PURPLE","LILAS"]},
  {label:"CINZA",swatch:"#64748b",lightInk:"#334155",darkInk:"#cbd5e1",terms:["CINZA","GRAY","GREY","GRAFITE"]},
  {label:"BEGE",swatch:"#d6c5ad",lightInk:"#78350f",darkInk:"#f5deb3",terms:["BEGE","BEIGE"]},
  {label:"MARROM",swatch:"#92400e",lightInk:"#78350f",darkInk:"#fdba74",terms:["MARROM","BROWN"]},
  {label:"AMARELO",swatch:"#eab308",lightInk:"#854d0e",darkInk:"#fef08a",terms:["AMARELO","AMARELA","YELLOW"]},
  {label:"LARANJA",swatch:"#f97316",lightInk:"#9a3412",darkInk:"#fdba74",terms:["LARANJA","ORANGE"]},
];
const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
const words = (text: string) => " " + normalize(text) + " ";
const clean = (value: unknown) => typeof value==="string" ? value.trim() : "";
const validId = (value: unknown) => typeof value==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? value : null;

export function identifyProductColors(text: string): ProductColor[] {
  let remaining = words(text);
  const result: ProductColor[]=[];
  // Prefer compound labels, so ROSE GOLD isn't misread as pink + gold.
  for(const entry of colorDefinitions) {
    const matches=entry.terms.filter(term=>remaining.includes(" "+term+" ")).sort((a,b)=>b.length-a.length);
    if(!matches.length) continue;
    result.push({label:entry.label,swatch:entry.swatch,lightInk:entry.lightInk,darkInk:entry.darkInk});
    for(const match of matches) remaining=remaining.split(" "+match+" ").join(" ");
  }
  return result;
}
export function identifyProductModels(text: string): string[] {
  const normalized=words(text);
  return ["MINI","PRO","ULTRA","MAX","PLUS","LITE"].filter(model=>normalized.includes(" "+model+" "));
}
function buildLines(items: readonly CourierProductItem[], group: string): CourierProductLine[] {
  // Keep each order line separate. Similar names, IDs, add-ons or color variants
  // must never be merged or substituted automatically.
  return items.filter(item=>item && typeof item==="object").map((item,index)=>{
    const name=clean(item.name)||"Produto sem nome";
    const variant=clean(item.variant_label)||clean(item.variantLabel);
    const rawQty=Number(item.qty);
    const quantity=Number.isFinite(rawQty)&&rawQty>0?rawQty:null;
    const productId=validId(item.productId)||validId(item.product_id);
    // Preserve IDs if present even when not UUIDs, for order-change detection.
    const identity=clean(item.productId)||clean(item.product_id);
    const key=JSON.stringify([group,index,identity,name,variant,quantity]);
    return {key,name,variant,productId,quantity,colors:identifyProductColors(variant+" "+name),models:identifyProductModels(name)};
  });
}
export function courierDeliveryProducts(delivery: ProductDelivery | null | undefined): { outgoing: CourierProductLine[]; pickup: CourierProductLine[] } {
  if(!delivery) return {outgoing:[],pickup:[]};
  const operation=delivery.operation_type||"delivery";
  if(operation==="delivery") return {outgoing:buildLines(Array.isArray(delivery.order.items)?delivery.order.items:[],"delivery"),pickup:[]};
  const r=delivery.return_info;
  if(!r) return {outgoing:[],pickup:[]};
  const quantity=Number(r.quantity);
  const oldName=clean(r.product_name);
  const pickup=oldName?buildLines([{name:oldName,qty:quantity,productId:r.product_id}],"pickup"):[];
  if(operation==="return") return {outgoing:[],pickup};
  // Do not invent a replacement for an exchange to a different product.
  const same=r.resolution_type==="exchange_same";
  const newName=clean(r.new_product_name)||(same?oldName:"");
  const newId=r.new_product_id||(same?r.product_id:null);
  const outgoing=newName?buildLines([{name:newName,qty:quantity}],"exchange").map(line=>({...line,productId:validId(newId)})):[];
  return {outgoing,pickup};
}
export function productImagePath(id: string | null): string | null {
  return validId(id)?"/api/public/product-image/"+id:null;
}
export function productChecklistSignature(lines: readonly CourierProductLine[]): string {
  return JSON.stringify(lines.map(line=>line.key));
}
export type ProductChecklistRecord = { signature: string; confirmed: string[]; timestamp: number };
export function confirmedProductKeys(record: unknown, lines: readonly CourierProductLine[], now=Date.now()): string[] {
  if(!record || typeof record!=="object") return [];
  const stored=record as Partial<ProductChecklistRecord>;
  if(stored.signature!==productChecklistSignature(lines)||!Array.isArray(stored.confirmed)
    ||typeof stored.timestamp!=="number"||!Number.isFinite(stored.timestamp)||stored.timestamp>now
    ||now-stored.timestamp>12*60*60*1000) return [];
  const accepted=new Set(stored.confirmed);
  return lines.filter(line=>accepted.has(line.key)).map(line=>line.key);
}
export function allProductsConfirmed(lines: readonly CourierProductLine[], confirmed: readonly string[]): boolean {
  const keys=new Set(confirmed);
  // Legacy orders without an item list remain actionable; the UI warns instead.
  return lines.every(line=>keys.has(line.key));
}
export function courierChecklistRequired(status: string): boolean {
  return ["aguardando_motoboy","preparando"].includes(status);
}

/** Persist the start before trying GPS. A slow or denied location permission
 * must never prevent the courier from accessing payment, proof and signature. */
export async function beginCourierDelivery(
  confirmStart: () => Promise<boolean>,
  startTracking: () => Promise<void>,
  onTrackingError: (error: unknown) => void,
): Promise<boolean> {
  if (!await confirmStart()) return false;
  void Promise.resolve().then(startTracking).catch(onTrackingError);
  return true;
}
export function productChecklistProgress(lines: readonly CourierProductLine[], confirmed: readonly string[]) {
  const keys=new Set(confirmed);
  const total=lines.reduce((sum,line)=>sum+(line.quantity??0),0);
  const checked=lines.reduce((sum,line)=>sum+(keys.has(line.key)?line.quantity??0:0),0);
  const knownQuantities=lines.every(line=>line.quantity!==null);
  return {total,checked,knownQuantities,checkedLines:lines.filter(line=>keys.has(line.key)).length};
}
