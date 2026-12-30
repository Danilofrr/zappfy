// Keep the provider token on the server. Only the shipment ID from the store's
// order record may be passed here. Never forward credentials to a redirect.
const maxBytes = 8 * 1024 * 1024;
const provider = "https://melhorenvio.com.br";
export class LabelError extends Error {}

async function readFile(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new LabelError("Etiqueta sem conteúdo.");
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new LabelError("O arquivo da etiqueta excede o tamanho permitido.");
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part,offset); offset+=part.length; }
  return bytes;
}

const isPdf = (data:Uint8Array) => data.length>8 &&
  new TextDecoder().decode(data.subarray(0,5))==="%PDF-" &&
  new TextDecoder().decode(data.subarray(-1024)).includes("%%EOF");

// The single-label endpoint can return a one-element JSON array or a
// one-entry map containing a signed object URL. Never pick from a batch.
function singleFile(body:unknown,id:string):unknown {
  if(!body || typeof body!=="object")return body;
  const record=body as Record<string,unknown>;
  for(const key of [id,"pdf","url","file","data"]){
    if(Object.hasOwn(record,key) && record[key]!=null)return record[key];
  }
  const values=Object.values(record);
  return values.length===1?values[0]:null;
}

export async function labelPdf(id:string, token:string, contact:string, get:typeof fetch=fetch,document:"label"|"dace"="label") {
  const signal=AbortSignal.timeout(18000);
  const headers={Accept:"application/pdf, application/json, application/octet-stream", "User-Agent":"Zappfy ("+contact+")"};
  let url=new URL(provider+"/api/v2/me/imprimir/"+(document==="dace"?"dace/":"")+"pdf/"+encodeURIComponent(id));
  for(let hop=0;hop<3;hop++){
    const res=await get(url,{redirect:"manual",signal,headers:hop===0?{...headers,Authorization:"Bearer "+token}:headers});
    let next=res.headers.get("location");
    if(res.ok){
      const bytes=await readFile(res);
      if(isPdf(bytes))return bytes;
      const text=new TextDecoder().decode(bytes).trim();
      let payload;
      try{payload=JSON.parse(text);}catch{payload=text;}
      let file:unknown=payload;
      for(let i=0;i<4 && file && typeof file==="object";i++)file=singleFile(file,id);
      if(typeof file==="string" && /^(data:application\/pdf;base64,)?JVBER/.test(file)){
        const decoded=Uint8Array.from(atob(file.replace(/^data:application\/pdf;base64,/,"")),c=>c.charCodeAt(0));
        if(isPdf(decoded))return decoded;
      }
      next=typeof file==="string"&&file.startsWith("https://")?file:null;
    }else{
      await res.body?.cancel();
      if(res.status===401||res.status===403)throw new LabelError("O Melhor Envio não autorizou a impressão. Confira a conexão da loja.");
      if(res.status<300||res.status>=400)break;
    }
    if(!next||typeof next!=="string")break;
    const target=new URL(next,url);
    const providerBucket=target.hostname==="me-0047-prod.s3.amazonaws.com";
    if(target.protocol!=="https:" || target.username || target.password || target.port ||
      !(providerBucket || target.hostname==="melhorenvio.com.br" || target.hostname.endsWith(".melhorenvio.com.br")))
      throw new LabelError("O endereço do arquivo não foi reconhecido. A etiqueta já está gerada. Não compre outra.");
    url=target;
  }
  throw new LabelError("Não foi possível ler o PDF da etiqueta já gerada. Tente abrir novamente, sem repetir a compra.");
}

export async function needsDace(id:string,token:string,contact:string,get:typeof fetch=fetch){
  const response=await get(provider+"/api/v2/me/orders/"+encodeURIComponent(id),{
    redirect:"error",signal:AbortSignal.timeout(8500),
    headers:{Accept:"application/json","User-Agent":"Zappfy ("+contact+")",Authorization:"Bearer "+token}
  });
  if(!response.ok)throw new LabelError("Não foi possível conferir os documentos do envio. Tente abrir novamente.");
  const body=await response.json();
  const order=body?.data??body;
  if(!order || (order.id && order.id!==id))
    throw new LabelError("Não foi possível confirmar o envio do pedido.");
  if(order.dce || order.non_commercial===true)return true;
  if(order.invoice || order.non_commercial===false)return false;
  throw new LabelError("O Melhor Envio ainda não confirmou o tipo de documento.");
}
