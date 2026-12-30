import {createClient} from "npm:@supabase/supabase-js@2";
import {cep,parcel,rates} from "./freight.ts";

const env=(key:string)=>Deno.env.get(key) || "";
const url=env("SUPABASE_URL");
const db=createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
const host="https://sandbox.melhorenvio.com.br";
const callback=url+"/functions/v1/melhor-envio";
function setting(key:string){
  const value=env(key).replace(/[\u200b-\u200f\ufeff]/g,"").trim();
  return value.replace(/^(['"])(.*)\1$/, "$2").trim();
}
const client_id=setting("ME_SANDBOX_CLIENT_ID");
const client_secret=setting("ME_SANDBOX_CLIENT_SECRET");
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
const table=()=>db.from("me_sandbox");
class Failure extends Error {}

function cartAddress(input:Record<string,unknown>,postal_code:string,role:string){
  const field=(key:string)=>String(input?.[key]??"").trim();
  const document=field("document").replace(/[.\s-]/g,"");
  const phone=field("phone").replace(/[\s()-]/g,"").replace(/^\+55/,"");
  const state_abbr=field("state_abbr").toUpperCase();
  const email=field("email");
  if(!/^\d{11}$/.test(document)) throw new Failure("CPF do "+role+": informe os 11 dígitos, incluindo zeros à esquerda.");
  for(const size of [9,10]){
    let sum=0;
    for(let i=0;i<size;i++) sum+=Number(document[i])*(size+1-i);
    if(/^(\d)\1+$/.test(document) || (sum*10%11)%10!==Number(document[size]))
      throw new Failure("CPF do "+role+" inválido. Confira os dígitos.");
  }
  if(!/^\d{10,11}$/.test(phone)) throw new Failure("Telefone do "+role+": informe DDD e número.");
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Failure("Confira o e-mail do "+role+".");
  if(!/^[A-Z]{2}$/.test(state_abbr)) throw new Failure("Confira a UF do "+role+".");
  if(["name","address","number","district","city"].some(key=>!field(key))) throw new Failure("Complete o nome e endereço do "+role+".");
  return {name:field("name"),phone,email,document,address:field("address"),number:field("number"),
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
      throw new Failure("O Sandbox recusou a autenticação do aplicativo ("+res.status+"). Confira se o Client ID e o Secret são do mesmo aplicativo no Sandbox. Salve no Supabase e inicie uma nova conexão na Zappfy.");
    if(reason==="invalid_grant")
      throw new Failure("Autorização inválida ou expirada. Volte à Zappfy e conecte novamente, sem recarregar esta página.");
  }
  if(res.status===422 && path!=="/oauth/token") throw new Failure(invalidFields(await res.json().catch(()=>null)));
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
  return "Conta de testes conectada. Volte à Zappfy e clique em Atualizar.";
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
  const labels:Record<string,string>={pending:"Pendente",released:"Liberado para postagem",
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
  return {...result,status:result.tracking?result.status:result.status+" · Código ainda indisponível na API. Consulte a etiqueta de teste."};
}

Deno.serve(async req=>{
  if(req.method==="OPTIONS") return new Response(null,{headers});
  const json=(data:unknown,status=200)=>Response.json(data,{headers,status});
  try{
    if(req.method==="GET") return new Response(await authorize(new URL(req.url)),{headers});
    if(req.method!=="POST") return json({},405);
    const jwt=req.headers.get("Authorization")?.replace(/^Bearer /i,"");
    if(!jwt) return json({},401);
    const {data:{user}}=await db.auth.getUser(jwt);
    if(!user) return json({},401);
    const b=await req.json(), store_id=b.storeId, owner_id=user.id;
    await owner(store_id,owner_id);
    const own=()=>table().select("*").eq("store_id",store_id).eq("owner_id",owner_id);
    const row=check(await own().maybeSingle());
    const update=async (patch:object)=>check(await table().update({...patch,updated_at:new Date().toISOString()})
      .eq("store_id",store_id).eq("owner_id",owner_id).eq("updated_at",row.updated_at).select("store_id").single());
    if(b.action==="status") return json({ready,connected:!!row?.refresh_token,origin:row?.origin,packages:row?.packages??{},callback});
    if(b.action==="disconnect"){
      check(await table().delete().eq("store_id",store_id).eq("owner_id",owner_id));
      return json({ok:true});
    }
    if(!ready) return json({error:"Configure as credenciais de teste no Supabase."});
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
    if(!row?.refresh_token) return json({error:"Conecte uma conta de teste."});
    if(b.action==="save"){
      const product=check(await db.from("products").select("id").eq("store_id",store_id).eq("id",b.productId).single());
      await update({origin:cep(b.origin),packages:{...row.packages,[product.id]:parcel(b.box)}});
      return json({ok:true});
    }
    let token=row.access_token;
    if(Date.parse(row.expires_at)<Date.now()+120000){
      const fresh=await tokens({grant_type:"refresh_token",refresh_token:row.refresh_token});
      await update(fresh);
      token=fresh.access_token;
    }
    const api=(path:string,data:object)=>post("/api/v2/me/"+path,data,token);
    if(b.action==="quote" || b.action==="cart"){
      const origin=cep(row.origin),destination=cep(b.destination),box=parcel(row.packages[b.productId]);
      const from=b.action==="cart"?cartAddress(b.from,origin,"remetente"):undefined;
      const to=b.action==="cart"?cartAddress(b.to,destination,"destinatário"):undefined;
      const product=check(await db.from("products").select("price").eq("store_id",store_id).eq("id",b.productId).single());
      const options={insurance_value:Number(product.price),receipt:false,own_hand:false};
      const quotes=rates(await api("shipment/calculate",{from:{postal_code:origin},to:{postal_code:destination},package:box,options}));
      if(b.action==="quote") return json({quotes});
      const rate=quotes.find(q=>q.id===b.service && q.price===b.price);
      if(!rate) return json({error:"O frete mudou. Faça outra cotação."});
      const entry=await api("cart",{service:rate.id,from,to,
        products:[{name:"Produto de teste",quantity:1,unitary_value:options.insurance_value}],
        volumes:[box],options:{...options,non_commercial:true,platform:"Zappfy"}});
      return json({id:entry.id,price:entry.price});
    }
    if(!/^[a-f0-9-]{36}$/i.test(b.id??"")) return json({error:"Etiqueta inválida."});
    const orders=[b.id];
    if(b.action==="tracking"){
      return json(await lookupTracking(b.id,token));
    }
    if(b.action==="print"){
      const link=new URL((await api("shipment/print",{orders,mode:"private"})).url);
      if(link.protocol!=="https:" || !link.hostname.endsWith(".melhorenvio.com.br")) throw Error();
      return json({url:link.href});
    }
    if(b.action==="checkout" || b.action==="generate"){
      const r=await api("shipment/"+b.action,{orders});
      if(r.error || r[b.id]?.error || r[b.id]?.status===false) throw new Failure("Confira a etiqueta no Sandbox.");
      return json({ok:true});
    }
    return json({},400);
  }catch(e){
    const message=e instanceof Failure ? e.message : "Confira os dados e tente novamente.";
    return req.method==="GET"?new Response(message,{headers,status:400}):json({error:message});
  }
});
