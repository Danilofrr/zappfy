import {parcel} from "./freight.ts";

type Line={name?:string;productId:string;qty:number;price:number};
type Box=ReturnType<typeof parcel>;

// Combined boxes are keyed by exact product quantities, independent of line order.
export function packageKey(items:Line[]){
  const totals=new Map<string,number>();
  if(!Array.isArray(items)||!items.length||items.length>100)return null;
  for(const item of items){
    const id=item?.productId,qty=Number(item?.qty);
    if(typeof id!=="string"||!/^[a-z0-9_-]{1,80}$/i.test(id)||!Number.isSafeInteger(qty)||qty<1||qty>999)return null;
    totals.set(id,(totals.get(id)??0)+qty);
  }
  const sorted=[...totals].sort(([a],[b])=>a<b?-1:a>b?1:0);
  return sorted.length===1 && sorted[0][1]===1 ? sorted[0][0] : "kit:"+sorted.map(([id,n])=>id+"="+n).join(",");
}

// A single parcel. For a mixed cart, estimate a vertical stack until the
// operator confirms the actual external dimensions on the shipping screen.
export function pack(items:Line[],boxes:Record<string,Box>,override?:Box){
  if(!Array.isArray(items)||!items.length||items.length>100) throw Error("Confira os itens.");
  const key=packageKey(items);
  const exact=override??(key && Object.hasOwn(boxes,key)?boxes[key]:undefined);
  const box={width:0,length:0,weight:0,height:0};
  let cents=0;
  const products=items.map((item,i)=>{
    const qty=Number(item.qty),price=Number(item.price);
    if(!Number.isSafeInteger(qty)||qty<1||qty>999||!Number.isFinite(price)||price<0)
      throw Error("Quantidade ou preço inválido.");
    if(!exact){
      const unit=boxes[item.productId]??boxes["$default"];
      if(!unit) throw Error("Salve as medidas de cada produto em Integrações ou informe o pacote completo.");
      const p=parcel(unit);
      box.width=Math.max(box.width,p.width);
      box.length=Math.max(box.length,p.length);
      box.height+=p.height*qty;
      box.weight+=p.weight*qty;
    }
    cents+=Math.round(price*100)*qty;
    return {name:String(item.name||"").trim(),quantity:qty,unitary_value:Math.round(price*100)/100};
  });
  if(!cents || !Number.isSafeInteger(cents))throw Error("Confira o valor dos produtos.");
  box.weight=Number(box.weight.toFixed(4));
  return {box:parcel(exact??box),products,value:cents/100};
}

export async function verifiedEvent(raw:string,signature:string,secret:string){
  if(!secret||!signature||raw.length>200000)return null;
  try{
    const enc=new TextEncoder();
    const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    const bytes=Uint8Array.from(atob(signature),c=>c.charCodeAt(0));
    if(!await crypto.subtle.verify("HMAC",key,bytes,enc.encode(raw)))return null;
    return JSON.parse(raw);
  }catch{return null;}
}
