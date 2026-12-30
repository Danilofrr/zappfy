import {PDFDocument,PageSizes} from "npm:pdf-lib@1.17.1";
import {labelPdf,LabelError,needsDace} from "./label.ts";
import {cartDocument, ContentError, summarize} from "./content.ts";
import {employeeCan} from "./permissions.ts";
import {pack,packageKey,verifiedEvent} from "./packing.ts";
import {createClient} from "npm:@supabase/supabase-js@2";
import {cep,parcel,rates} from "./freight.ts";

const env=(key:string)=>Deno.env.get(key) || "";
const url=env("SUPABASE_URL");
const db=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
const host="https://melhorenvio.com.br";
const callback=url+"/functions/v1/melhor-envio-oficial";
function setting(key:string){
  const value=env(key).replace(/[\u200b-\u200f\ufeff]/g,"").trim();
  return value.replace(/^(['"])(.*)\1$/, "$2").trim();
}
const client_id=setting("ME_PROD_CLIENT_ID");
const client_secret=setting("ME_PROD_CLIENT_SECRET");
const contact=setting("ME_CONTACT_EMAIL");
const ready=Boolean(client_id && client_secret && contact);
function configurationError(id:string,secret:string,email:string){
  if([id,secret,email].every(value=>/\s/.test(value)))
    return "Os 3 campos contêm espaços. No Supabase, substitua os textos de exemplo pelo número do aplicativo, pela chave do mesmo aplicativo e pelo seu e-mail.";
  const invalid:string[]=[];
  if(!/^\d+$/.test(id) || Number(id)<1 || Number(id)>2147483647) invalid.push("Client ID (só números)");
  if(!secret || /\s/.test(secret)) invalid.push("Secret (chave sem espaços)");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid.push("e-mail de contato");
  return invalid.length ? "Corrija no Supabase: "+invalid.join(", ")+". Cole apenas os valores, sem os nomes dos campos." : "";
}
const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Cache-Control":"no-store","Referrer-Policy":"no-referrer"};
const table=()=>db.from("me_live");
class Failure extends Error {}
class Rejected extends Failure {}

function cartAddress(input:Record<string,unknown>,postal_code:string,role:string){
  const field=(key:string)=>String(input?.[key]??"").trim();
  const document=field("document").replace(/[.\/\s-]/g,"");
  const phone=field("phone").replace(/[\s()-]/g,"").replace(/^\+55/,"");
  const state_abbr=field("state_abbr").toUpperCase();
  const email=field("email");
  if(!/^\d{14}$/.test(document)&&!/^\d{11}$/.test(document)) throw new Failure("Documento do "+role+": informe CPF ou CNPJ, incluindo zeros à esquerda.");
  if(document.length===11)for(const size of [9,10]){
    let sum=0;
    for(let i=0;i<size;i++) sum+=Number(document[i])*(size+1-i);
    if(/^(\d)\1+$/.test(document) || (sum*10%11)%10!==Number(document[size]))
      throw new Failure("CPF do "+role+" inválido. Confira os dígitos.");
  }
  if(!/^\d{10,11}$/.test(phone)) throw new Failure("Telefone do "+role+": informe DDD e número.");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Failure("Confira o e-mail do "+role+".");
  if(!/^[A-Z]{2}$/.test(state_abbr)) throw new Failure("Confira a UF do "+role+".");
  if(["name","address","number","district","city"].some(key=>!field(key))) throw new Failure("Complete o nome e endereço do "+role+".");
  return {name:field("name"),phone,email,...(document.length===14?{company_document:document}:{document}),address:field("address"),number:field("number"),
    district:field("district"),city:field("city"),state_abbr,postal_code,country_id:"BR"};
}

// Only return recognized field labels, never the raw provider response or customer data.
function invalidFields(body:any){
  const labels:Record<string,string>={document:"CPF",postal_code:"CEP",state_abbr:"UF",city:"cidade",name:"nome",phone:"telefone",email:"e-mail",district:"bairro",address:"rua",number:"número",service:"serviço",products:"produtos",volumes:"pacote",insurance_value:"seguro",agency:"agência",invoice:"nota fiscal",height:"altura",weight:"peso",length:"comprimento",width:"largura",unitary_value:"valor unitário",options:"opções de envio",state_register:"inscrição estadual"};
  const fields=new Set<string>();
  function scan(node:unknown,path:string[]=[]) {
    if(node && typeof node==="object" && !Array.isArray(node) && path.length<5){
      for(const [key,value] of Object.entries(node)) scan(value,[...path,...key.split(/[.\[\]]+/).filter(Boolean)]);
      return;
    }
    const label=path.slice().reverse().find(k=>Object.hasOwn(labels,k));
    const side=path[0]==="from"?"remetente":path[0]==="to"?"destinatário":"";
    if(label || side) fields.add((side?side+" · ":"")+(label?labels[label]:"dados"));
  }
  scan(body?.errors??body);
  return fields.size?"Melhor Envio (422). Confira: "+[...fields].slice(0,5).join(", ")+".":"Melhor Envio (422). Confira os dados do envio e se cada CEP corresponde à cidade e à UF.";
}

function check(result:any){
  if(result.error) throw new Failure("Falha ao acessar a configuração.");
  return result.data;
}
async function post(path:string,body:object,token?:string){
  const res=await fetch(host+path,{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
    headers:{"Content-Type":"application/json",Accept:"application/json","User-Agent":"Zappfy ("+contact+")",
    ...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)});
  if(!res.ok && path==="/oauth/token"){
    const reason=(await res.json().catch(()=>null))?.error;
    if(reason==="invalid_client" || res.status===401)
      throw new Failure("O Melhor Envio recusou a autenticação do aplicativo ("+res.status+"). Confira se o Client ID e o Secret são do mesmo aplicativo em produção. Salve no Supabase e inicie uma nova conexão na Zappfy.");
    if(reason==="invalid_grant")
      throw new Failure("Autorização inválida ou expirada. Volte à Zappfy e conecte novamente, sem recarregar esta página.");
  }
  if(res.status===422 && path!=="/oauth/token") throw new Rejected(invalidFields(await res.json().catch(()=>null)));
  if(res.status>=400 && res.status<500 && res.status!==408) throw new Rejected("O Melhor Envio recusou a operação ("+res.status+"). Confira os dados do envio.");
  if(!res.ok) throw new Failure("Melhor Envio retornou "+res.status+". Confira os dados e a autorização.");
  return res.json();
}
async function owner(store:string,user:string){
  if(!check(await db.from("stores").select("id").eq("id",store).eq("owner_id",user).maybeSingle()))
    throw new Failure("Somente o proprietário da loja pode configurar o frete.");
}
async function tokens(grant:object){
  const t=await post("/oauth/token",{client_id:Number(client_id),client_secret,redirect_uri:callback,...grant});
  if(!t.access_token || !t.refresh_token || !(Number(t.expires_in)>0)) throw new Failure("Autorize a conta novamente.");
  return {access_token:t.access_token,refresh_token:t.refresh_token,expires_at:new Date(Date.now()+1000*t.expires_in).toISOString()};
}
async function authorize(u:URL){
  const state=u.searchParams.get("state"),code=u.searchParams.get("code");
  if(!state || !code || !ready) return "Autorização incompleta. Volte à Zappfy e tente novamente.";
  const now=new Date().toISOString();
  const row=check(await table().update({nonce:null,valid_until:null,updated_at:now}).eq("nonce",state)
    .gt("valid_until",now).select("store_id,owner_id").maybeSingle());
  if(!row) return "Link expirado. Inicie uma nova conexão na Zappfy.";
  await owner(row.store_id,row.owner_id);
  check(await table().update(await tokens({grant_type:"authorization_code",code})).eq("store_id",row.store_id)
    .eq("owner_id",row.owner_id).eq("updated_at",now).select("store_id").single());
  return "Conta oficial conectada. Volte à Zappfy e clique em Atualizar.";
}

function shipmentRecord(payload:any,id:string,strict=false){
  const data=payload?.data??payload;
  const keyed=data?.[id];
  if(keyed && (!keyed.id || keyed.id===id)) return keyed;
  const rows=Array.isArray(data)?data:[data];
  return rows.find(r=>r?.id===id || (!r?.id && r?.order_id===id)) ??
    (!strict && rows.length===1 && !rows[0]?.id && !rows[0]?.order_id ? rows[0] : null);
}
function carrierCode(row:any){
  const code=[row?.tracking,row?.tracking_code,row?.tracking?.code,row?.volumes?.[0]?.tracking]
    .find(c=>typeof c==="string" && /^[a-z0-9._-]{3,80}$/i.test(c.trim()));
  return code?.trim() || null;
}
function trackingView(order:any,summary:any){
  const labels:Record<string,string>={pending:"Pendente",released:"Pago",
    posted:"Postado",delivered:"Entregue",undelivered:"Não entregue",suspended:"Suspenso",
    canceled:"Cancelado",cancelled:"Cancelado",generated:"Etiqueta gerada",printed:"Etiqueta impressa",
    paid:"Pago",expired:"Expirado",in_transit:"Em trânsito",returned:"Devolvido"};
  const tracking=carrierCode(order)??carrierCode(summary);
  const state=[order?.status,summary?.status].find(x=>typeof x==="string" && Object.hasOwn(labels,x));
  if(!state && !tracking) throw new Failure("Rastreio indisponível. Confira o ID do envio e consulte novamente em alguns minutos.");
  return {status:state?labels[state]:"Status indisponível",tracking};
}
async function lookupTracking(id:string,token:string){
  // The tracking endpoint may cache the pre-generation response for an hour.
  let order;
  try {
    const response=await fetch(host+"/api/v2/me/orders/search?q="+encodeURIComponent(id),{
      redirect:"error",signal:AbortSignal.timeout(8000),
      headers:{Accept:"application/json","User-Agent":"Zappfy ("+contact+")",Authorization:"Bearer "+token}
    });
    if(response.ok) order=shipmentRecord(await response.json(),id,true);
  } catch { /* Fall back to the tracking endpoint below. */ }
  let summary;
  if(!carrierCode(order) || !order?.status){
    try {
      summary=shipmentRecord(await post("/api/v2/me/shipment/tracking",{orders:[id]},token),id);
    } catch(e) { if(!order) throw e; }
  }
  const result=trackingView(order,summary);
  return {...result,status:result.tracking?result.status:result.status+" · Código ainda indisponível na API. Consulte a etiqueta oficial."};
}

const shipments=()=>db.from("me_order_live");
const orderFields="order_id,shipment_id,stage,service,price,tracking,shipment_status,updated_at";
const eventNames:Record<string,string>={
  created:"No carrinho", pending:"Pendente", released:"Pago", generated:"Etiqueta gerada",
  received:"Recebido no ponto",posted:"Postado",delivered:"Entregue",cancelled:"Cancelado",
  undelivered:"Não entregue",paused:"Pausado",suspended:"Suspenso"
};
async function notify(req:Request){
  const payload=await verifiedEvent(await req.text(),req.headers.get("x-me-signature")??"",client_secret);
  if(!payload)return new Response(null,{status:401});
  const {data,event}=payload;
  const type=String(event).split(".")[1];
  if(event!=="order."+type || !Object.hasOwn(eventNames,type) || !data?.id)return new Response(null,{status:204});
  const time=Date.parse(data.updated_at??payload.created_at);
  const stamp=new Date(Number.isFinite(time)?time:Date.now()).toISOString();
  const tracking=carrierCode(data);
  const next=type==="cancelled"?"cancelled":type==="released"?"generate":
    ["generated","received","posted","delivered","undelivered"].includes(type)?"print":undefined;
  const patch={shipment_status:eventNames[type],updated_at:new Date().toISOString(),event_at:stamp,
    ...(tracking?{tracking}:{}),...(next?{stage:next}:{})};
  let change=shipments().update(patch).eq("shipment_id",data.id)
    .neq("stage","cancelled").or("event_at.is.null,event_at.lte."+stamp);
  if(type==="released") change=change.in("stage",["checkout","paying","generate"]);
  const {data:updated,error}=await change.select("store_id,owner_id,shipment_id,tracking").maybeSingle();
  if(updated&&!updated.tracking&&next==="print"){
    const sync=async()=>{
      const account=check(await table().select("access_token,expires_at").eq("store_id",updated.store_id)
        .eq("owner_id",updated.owner_id).maybeSingle());
      if(!account?.access_token||Date.parse(account.expires_at)<Date.now())return;
      for(const ms of [0,10000,30000]){
        if(ms)await new Promise(resolve=>setTimeout(resolve,ms));
        const result=await lookupTracking(updated.shipment_id,account.access_token).catch(()=>null);
        if(result?.tracking){
          await shipments().update({tracking:result.tracking}).eq("shipment_id",updated.shipment_id)
            .eq("store_id",updated.store_id).eq("owner_id",updated.owner_id).is("tracking",null);
          break;
        }
      }
    };
    (globalThis as any).EdgeRuntime?.waitUntil(sync().catch(()=>{}));
  }
  return new Response(null,{status:error?500:204});
}

async function orderAction(b:any,row:any,token:string,api:(path:string,data:object)=>Promise<any>):Promise<any>{
  const {store_id,owner_id}=row;
  const order_id=b.orderId;
  const scope=(query:any)=>query.eq("store_id",store_id).eq("owner_id",owner_id).eq("order_id",order_id);
  const get=async()=>check(await scope(shipments().select(orderFields)).maybeSingle());
  const order=check(await db.from("orders").select("items,status").eq("store_id",store_id).eq("id",order_id).single());
  const current=await get();
  const action=b.action;
  if(action==="orderRead"){
    let box;
    try{box=pack(order.items,row.packages).box;}catch{ /* Allow manual measurements */ }
    const key=packageKey(order.items);
    const multi=order.items.length!==1||Number(order.items[0]?.qty)!==1;
    const source=key && row.packages[key]?"saved":multi?"estimated":"default";
    if(current?.shipment_id&&!current.tracking&&["print","checkout","paying","generating","generate"].includes(current.stage)){
      try{
        const synced=await orderAction({...b,action:"orderTrack"},row,token,api);
        return {...synced,origin:row.origin,box,source,multi,packageKey:key};
      }catch{ /* Keep the persisted shipment visible during API outages. */ }
    }
    return {shipment:current,origin:row.origin,box,source,multi,packageKey:key};
  }
  if(action==="orderTrack"||action==="orderPrint"){
    if(!current?.shipment_id)throw new Failure("Ainda não há uma etiqueta para este pedido.");
    if(action==="orderPrint"){
      if(current.stage!=="print")throw new Failure("Aguarde a geração da etiqueta.");
      if(b.format==="pdf"){
        try{
          const bytes=await printDocuments(current.shipment_id,token);
          // Supabase Functions clients decode octet-stream responses as a Blob.
          return new Response(bytes,{headers:{...headers,"Content-Type":"application/octet-stream",
            "Content-Disposition":"attachment; filename=etiqueta.pdf","X-Content-Type-Options":"nosniff"}});
        }catch(error){
          throw new Failure(error instanceof LabelError?error.message:"Não foi possível carregar o PDF. Tente novamente.");
        }
      }
      return printLink(api,current.shipment_id);
    }
    const result=await lookupTracking(current.shipment_id,token);
    const code=result.tracking??current.tracking;
    const status=result.status.split(" · ")[0];
    const advanced=["Postado","Entregue","Não entregue","Cancelado","Suspenso","Pausado"].includes(current.shipment_status);
    const next=status==="Cancelado"?"cancelled":
      ["Etiqueta gerada","Etiqueta impressa","Postado","Entregue","Em trânsito","Não entregue"].includes(status)?"print":
      status==="Pago"&&["checkout","paying"].includes(current.stage)?"generate":undefined;
    const patch={updated_at:new Date().toISOString(),...(next&&current.stage!=="cancelled"?{stage:next}:{}),...(code?{tracking:code}:{}),
      ...(!advanced || status==="Entregue" && current.stage!=="cancelled"?{shipment_status:status}:{})};
    check(await scope(shipments().update(patch)).eq("updated_at",current.updated_at));
    return {shipment:await get()};
  }
  if(["cancelado","entregue"].includes(order.status)) throw new Failure("O pedido já foi encerrado.");
  if(action==="orderQuote"||action==="orderCart"){
    if(current)throw new Failure("Esse pedido já tem um envio. Reabra para consultar.");
    const custom=b.content===undefined?null:summarize(b.content);
    const packed=custom?{...custom,box:parcel(b.box)}:pack(order.items,row.packages,b.box);
    const {box}=packed;
    const {products,value}=packed;
    const declaration=custom?.declaration??false;
    const doc=action==="orderCart"?cartDocument(declaration,b,!custom):null;
    const origin=cep(row.origin),destination=cep(b.destination);
    const options={insurance_value:custom?.insurance??value,non_commercial:declaration,receipt:false,own_hand:false};
    const quotes=rates(await api("shipment/calculate",{from:{postal_code:origin},to:{postal_code:destination},package:box,options}));
    if(action==="orderQuote")return {quotes,box,value};
    const rate=quotes.find(x=>x.id===b.service && x.price===b.price);
    if(!rate)throw new Failure("O valor mudou. Calcule o frete novamente.");
    const from=cartAddress(b.from,origin,"remetente");
    const to=cartAddress(b.to,destination,"destinatário");
    if(products.some(p=>!p.name))throw new Failure("Confira o nome dos produtos no pedido.");
    if(!doc)throw new Failure("Confira o documento do envio.");
    const lock=await shipments().insert({store_id,owner_id,order_id,stage:"creating",service:rate.label,price:rate.price});
    if(lock.error)throw new Failure("Não foi possível reservar o pedido. Confira se já existe um envio.");
    let entry;
    try{
      entry=await api("cart",{service:rate.id,from:{...from,...doc.sender},to,products,volumes:[box],options:{...options,...doc.options,platform:"Zappfy"}});
    }catch(e){
      if(e instanceof Rejected)await scope(shipments().delete()).eq("stage","creating");
      throw e;
    }
    if(!entry?.id)throw new Failure("Confira o carrinho do Melhor Envio antes de repetir.");
    return {shipment:check(await scope(shipments().update({stage:"checkout",shipment_id:entry.id,price:entry.price??rate.price,
      updated_at:new Date().toISOString()})).eq("stage","creating").select(orderFields).single())};
  }
  if(!current?.shipment_id || !["checkout","generate"].includes(current.stage) ||
    action!==(current.stage==="checkout"?"orderPay":"orderGenerate") || b.shipmentId!==current.shipment_id)
    throw new Failure("Etapa já processada ou indisponível. Reabra o envio.");
  const paying=current.stage==="checkout",lock=paying?"paying":"generating";
  if(paying && (b.confirmPayment!==true || Number(current.price)!==b.confirmedPrice || !(b.confirmedPrice>0)))
    throw new Failure("Confirme o valor atualizado antes do pagamento.");
  const move=async(stage:string,next:string)=>check(await scope(shipments().update({stage:next,updated_at:new Date().toISOString()}))
    .eq("shipment_id",current.shipment_id).eq("stage",stage).select(orderFields).single());
  await move(current.stage,lock);
  try{
    const result=await api("shipment/"+current.stage,{orders:[current.shipment_id]});
    if(result.error || result[current.shipment_id]?.error || result[current.shipment_id]?.status===false)
      throw new Rejected("O Melhor Envio recusou a operação. Confira a etiqueta.");
  }catch(e){
    if(e instanceof Rejected)await move(lock,current.stage);
    throw e;
  }
  check(await scope(shipments().update({stage:paying?"generate":"print",updated_at:new Date().toISOString()}))
    .eq("shipment_id",current.shipment_id).eq("stage",lock));
  return {shipment:await get()};
}

// Keep each official page intact, including the original barcodes and QR code.
async function printDocuments(id:string,token:string){
  const [label,includeDace]=await Promise.all([labelPdf(id,token,contact),needsDace(id,token,contact)]);
  if(!includeDace)return label;
  let dace:Uint8Array;
  try{
    dace=await labelPdf(id,token,contact,fetch,"dace");
  }catch{
    throw new LabelError("A etiqueta já existe, mas a DACE não pôde ser baixada. Tente abrir novamente sem repetir a compra.");
  }
  const [left,right]=await Promise.all([PDFDocument.load(label),PDFDocument.load(dace)]);
  const out=await PDFDocument.create();
  out.setTitle("Etiqueta e declaração de conteúdo (DACE)");
  const [width,height]=PageSizes.A4;
  const margin=14.2, gap=8.5;
  const column=(width-2*margin-gap)/2;
  const pages=[...left.getPages(),...right.getPages()];
  if(!left.getPageCount()||!right.getPageCount())throw new LabelError("Confira os documentos do envio.");
  if(pages.some(p=>p.getRotation().angle!==0)){
    for(const doc of [left,right]){
      for(const p of await out.copyPages(doc,doc.getPageIndices()))out.addPage(p);
    }
  }else{
    for(let i=0;i<pages.length;i++){
      const p=pages[i];
      const {x,y,width:w,height:h}=p.getCropBox();
      const embedded=await out.embedPage(p,{left:x,bottom:y,right:x+w,top:y+h});
      const scale=Math.min(column/w,(height-2*margin)/h);
      const sheet=i%2===0?out.addPage(PageSizes.A4):out.getPage(Math.floor(i/2));
      sheet.drawPage(embedded,{x:margin+(i%2)*(column+gap),y:height-margin-h*scale,width:w*scale,height:h*scale});
    }
  }
  return new Uint8Array(await out.save());
}

async function printLink(api:(path:string,data:object)=>Promise<any>,id:string){
  const link=new URL((await api("shipment/print",{orders:[id],mode:"private"})).url);
  if(link.protocol!=="https:" || (link.hostname!=="melhorenvio.com.br"&&!link.hostname.endsWith(".melhorenvio.com.br")))throw new Failure("Link de impressão indisponível.");
  return {url:link.href};
}

Deno.serve(async req=>{
  if(req.method==="OPTIONS") return new Response(null,{headers});
  const json=(data:unknown,status=200)=>Response.json(data,{headers,status});
  try{
    if(new URL(req.url).pathname.endsWith("/webhook"))return req.method==="POST"?await notify(req):new Response(null,{status:405});
    if(req.method==="GET") return new Response(await authorize(new URL(req.url)),{headers});
    if(req.method!=="POST") return json({},405);
    const jwt=req.headers.get("Authorization")?.replace(/^Bearer /i,"");
    if(!jwt) return json({},401);
    const {data:{user}}=await db.auth.getUser(jwt);
    if(!user) return json({},401);
    const b=await req.json(), store_id=b.storeId;
    if(typeof store_id!=="string" || typeof b.action!=="string")return json({},400);
    const store=check(await db.from("stores").select("owner_id").eq("id",store_id).maybeSingle());
    const owner_id=store?.owner_id;
    if(!owner_id)return json({error:"Loja indisponível."},403);
    const isOwner=owner_id===user.id;
    if(!isOwner){
      const member=check(await db.from("team_members").select("permissions")
        .eq("store_id",store_id).eq("member_user_id",user.id).eq("active",true).maybeSingle());
      if(!employeeCan(member?.permissions,b.action))
        return json({error:"Acesso não autorizado para esta operação."},403);
    }
    const own=()=>table().select("*").eq("store_id",store_id).eq("owner_id",owner_id);
    const row=check(await own().maybeSingle());
    const update=async (patch:object)=>check(await table().update({...patch,updated_at:new Date().toISOString()})
      .eq("store_id",store_id).eq("owner_id",owner_id).eq("updated_at",row.updated_at).select("store_id").single());
    if(b.action==="status"){
      const products=isOwner?undefined:check(await db.from("products").select("id,name").eq("store_id",store_id).order("name"));
      return json({ready,connected:!!row?.refresh_token,origin:row?.origin,packages:row?.packages??{},
        callback:isOwner?callback:undefined,products});
    }
    const senderRow=async()=>check(await db.from("me_live_senders").select("sender")
      .eq("store_id",store_id).eq("owner_id",owner_id).maybeSingle())?.sender??null;
    if(b.action==="senderRead")return json({sender:await senderRow()});
    if(b.action==="senderSave"){
      const sender=Object.fromEntries(["name","document","phone","email","address","number","district","city","state_abbr"]
        .map(key=>[key,String(b.sender?.[key]??"").trim()]));
      cartAddress(sender,cep(row?.origin),"remetente");
      check(await db.from("me_live_senders").upsert({store_id,owner_id,sender},{onConflict:"store_id,owner_id"}));
      return json({ok:true});
    }
    if(!isOwner && b.action==="orderCart"){
      b.from=await senderRow();
      if(!b.from)throw new Failure("Peça ao responsável para salvar o remetente da loja em Integrações.");
    }
    if(b.action==="disconnect"){
      if(row)await update({nonce:null,valid_until:null,access_token:null,refresh_token:null,expires_at:null});
      return json({ok:true});
    }
    if(!ready && b.action==="orderList")return json({disconnected:true,shipments:[]});
    if(!ready) return json({error:"A conexão oficial ainda não está configurada. Acesse Integrações → Melhor Envio."});
    if(b.action==="connect"){
      const error=configurationError(client_id,client_secret,contact);
      if(error) return json({error});
      const nonce=crypto.randomUUID();
      const patch={nonce,valid_until:new Date(Date.now()+600000).toISOString()};
      if(row) await update(patch);
      else {
        check(await table().delete().eq("store_id",store_id).neq("owner_id",owner_id));
        check(await table().insert({store_id,owner_id,...patch}));
      }
      const scope="shipping-calculate cart-write cart-read shipping-checkout shipping-generate shipping-print shipping-tracking orders-read";
      return json({url:host+"/oauth/authorize?"+new URLSearchParams({client_id,redirect_uri:callback,response_type:"code",state:nonce,scope})});
    }
    if(b.action==="orderList"){
      if(!row?.refresh_token)return json({disconnected:true,shipments:[]});
      const offset=Number.isSafeInteger(b.offset)&&b.offset>=0?b.offset:0;
      return json({shipments:check(await shipments().select(orderFields).eq("store_id",store_id).eq("owner_id",owner_id)
        .order("order_id").range(offset,offset+499))});
    }
    if(!row?.refresh_token) return json({error:"Conecte sua conta em Integrações → Melhor Envio."});
    if(b.action==="saveOrigin"){
      const origin=cep(b.origin);
      await update({origin});
      return json({ok:true,origin});
    }
    if(b.action==="save"||b.action==="saveOrderPackage"){
      const origin=cep(b.origin),box=parcel(b.box);
      let key:string;
      if(b.action==="saveOrderPackage"){
        const order=check(await db.from("orders").select("items").eq("store_id",store_id).eq("id",b.orderId).single());
        const current=packageKey(order.items);
        if(!current || b.packageKey!==current)throw new Failure("Os itens mudaram ou estão sem produto. Reabra o pedido.");
        key=current;
      }else if(b.defaultOnly===true){
        key="$default";
      }else{
        const product=check(await db.from("products").select("id").eq("store_id",store_id).eq("id",b.productId).single());
        key=product.id;
      }
      const packages={...row.packages,[key]:box};
      if(b.makeDefault===true && !key.startsWith("kit:"))packages["$default"]=box;
      await update({origin,packages});
      return json({ok:true,origin,box});
    }
    let token=row.access_token;
    if(Date.parse(row.expires_at)<Date.now()+120000){
      const fresh=await tokens({grant_type:"refresh_token",refresh_token:row.refresh_token});
      await update(fresh);
      token=fresh.access_token;
    }
    const api=(path:string,data:object)=>post("/api/v2/me/"+path,data,token);
    if(typeof b.action==="string" && b.action.startsWith("order")){
      if(!b.orderId)return json({error:"Escolha um pedido."});
      const result=await orderAction(b,row,token,api);
      return result instanceof Response?result:json(result);
    }
    if(b.action==="quote"){
      const origin=cep(row.origin),destination=cep(b.destination),box=parcel(row.packages[b.productId]??row.packages["$default"]);
      const product=check(await db.from("products").select("price").eq("store_id",store_id).eq("id",b.productId).single());
      const options={insurance_value:Number(product.price),receipt:false,own_hand:false};
      const quotes=rates(await api("shipment/calculate",{from:{postal_code:origin},to:{postal_code:destination},package:box,options}));
      return json({quotes});
    }
    return json({},400);
  }catch(e){
    const message=e instanceof Error && /^(Confira os itens|Quantidade ou preço|Salve as medidas|Confira o valor|Informe medidas|Informe um CEP)/.test(e.message) ? e.message : e instanceof Failure || e instanceof ContentError ? e.message : "Confira os dados e tente novamente.";
    return req.method==="GET"?new Response(message,{headers,status:400}):json({error:message});
  }
});
