import {parcel} from "./freight.ts";

type Line={productId:string;qty:number;price:number};
type Box=ReturnType<typeof parcel>;

// A single parcel. For a mixed cart, estimate a vertical stack until the
// operator confirms the actual external dimensions on the shipping screen.
export function pack(items:Line[],boxes:Record<string,Box>,override?:Box){
  if(!Array.isArray(items)||!items.length||items.length>100) throw Error("Confira os itens.");
  const box={width:0,length:0,weight:0,height:0};
  let cents=0;
  const products=items.map((item,i)=>{
    const qty=Number(item.qty),price=Number(item.price);
    if(!Number.isSafeInteger(qty)||qty<1||qty>999||!Number.isFinite(price)||price<0)
      throw Error("Quantidade ou preço inválido.");
    if(!override){
      if(!boxes?.[item.productId]) throw Error("Salve as medidas de cada produto em Integrações ou informe o pacote completo.");
      const p=parcel(boxes[item.productId]);
      box.width=Math.max(box.width,p.width);
      box.length=Math.max(box.length,p.length);
      box.height+=p.height*qty;
      box.weight+=p.weight*qty;
    }
    cents+=Math.round(price*100)*qty;
    return {name:"Item de teste "+(i+1),quantity:qty,unitary_value:Math.round(price*100)/100};
  });
  if(!cents || !Number.isSafeInteger(cents))throw Error("Confira o valor dos produtos.");
  box.weight=Number(box.weight.toFixed(4));
  return {box:parcel(override??box),products,value:cents/100};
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
