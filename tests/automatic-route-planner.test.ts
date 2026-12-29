import assert from "node:assert/strict";
import test from "node:test";
import { resolveRouteOrigin, municipalReferencePoints, assignCourierSlot, balancedCounts, buildAutomaticRoutes, editAutomaticRoutePreview, chooseOrders, filterStopsByDate, orderDateRange, shiftDateKey } from "../src/lib/automatic-route-planner.ts";
import type { RouteStop } from "../src/lib/delivery-route-planner.ts";

function stop(id:string,city:string|null,district="Centro",date="2026-12-20T15:00:00Z"):RouteStop {
  return {id,customer:id,address:"Rua "+id,city,district,date};
}
function many(count:number,city:string,prefix:string,district="Centro") {return Array.from({length:count},(_,i)=>stop(prefix+i,city,district));}
test("30 pedidos e 2 entregadores geram 15/15; 40 e 3 geram 14/13/13",()=>{
  assert.deepEqual(balancedCounts(30,2),[15,15]);
  assert.deepEqual(balancedCounts(40,3),[14,13,13]);
  assert.deepEqual(balancedCounts(2,3),[]);
  assert.deepEqual(balancedCounts(201,2),[]);
});
test("Cabo e Ipojuca próximos sem GPS; São Lourenço separado",()=>{
  const orders=[...many(8,"Cabo","c"),...many(7,"Ipojuca","i"),...many(15,"São Lourenço","s")];
  const routes=buildAutomaticRoutes(orders,[15,15]);
  assert.deepEqual(routes.map(r=>r.stops.length),[15,15]);
  const south=routes.find(r=>r.stops.some(s=>s.id.startsWith("c")))!;
  assert.equal(south.stops.filter(s=>s.id.startsWith("c")||s.id.startsWith("i")).length,15);
  assert.equal(routes.reduce((n,r)=>n+r.municipalCount,0),30);
  assert.equal(new Set(routes.flatMap(r=>r.stops.map(s=>s.id))).size,30);
});
test("40 pedidos são agrupados em 3 rotas equilibradas e sem duplicidade",()=>{
  const orders=[...many(14,"Recife","r","Boa Viagem"),...many(13,"Ipojuca","i"),...many(13,"Limoeiro","l")];
  const routes=buildAutomaticRoutes(orders,balancedCounts(40,3));
  assert.deepEqual(routes.map(r=>r.stops.length),[14,13,13]);
  assert.equal(routes.reduce((n,r)=>n+r.cities.length,0),3);
  assert.equal(new Set(routes.flatMap(r=>r.stops.map(s=>s.id))).size,40);
});
test("divisão personalizada é respeitada, mesmo com bairros e cidades desconhecidos",()=>{
  const orders=[...many(4,"Cidade inexistente","a","Bairro A"),...many(6,"Perto","b","Bairro B"),stop("unknown",null)];
  const routes=buildAutomaticRoutes(orders,[4,7]);
  assert.deepEqual(routes.map(r=>r.stops.length),[4,7]);
  assert.equal(routes.reduce((n,r)=>n+r.unknownCount,0),11);
  assert.equal(new Set(routes.flatMap(r=>r.stops.map(s=>s.id))).size,11);
  assert.throws(()=>buildAutomaticRoutes(orders,[4,6]),/quantidade/);
  assert.throws(()=>buildAutomaticRoutes([...orders,orders[0]],[5,7]),/quantidade/);
});
test("coordenadas reais têm prioridade ao separar destinos distantes",()=>{
  const points=[...Array.from({length:5},(_,i)=>({...stop("a"+i,"Recife"),latitude:-8.05+i*0.001,longitude:-34.9})),
    ...Array.from({length:5},(_,i)=>({...stop("b"+i,"Recife"),latitude:-8.2+i*0.001,longitude:-34.9}))];
  const routes=buildAutomaticRoutes(points,[5,5]);
  assert.equal(routes.reduce((n,r)=>n+r.gpsCount,0),10);
  assert.ok(routes.every(r=>r.stops.every(s=>s.id[0]===r.stops[0].id[0])));
});
test("datas de hoje, ontem e intervalo respeitam meia-noite de Brasília",()=>{
  const today="2026-12-20";
  assert.equal(shiftDateKey(today,1),"2026-12-21");
  const orders=[stop("y","Cabo","Centro","2026-12-20T02:59:59Z"),stop("t","Cabo","Centro","2026-12-20T03:00:00Z"),stop("old","Cabo","Centro","2026-11-30T12:00:00Z"),stop("date","Cabo","Centro","2026-12-20")];
  const custom={from:"2026-12-19",to:"2026-12-20"};
  assert.deepEqual(filterStopsByDate(orders,orderDateRange("today",today,custom)).map(s=>s.id),["t","date"]);
  assert.deepEqual(filterStopsByDate(orders,orderDateRange("yesterday",today,custom)).map(s=>s.id),["y"]);
  assert.deepEqual(filterStopsByDate(orders,orderDateRange("custom",today,custom)).map(s=>s.id),["y","t","date"]);
  assert.deepEqual(filterStopsByDate(orders,{from:"2026-12-21",to:"2026-12-20"}),[]);
});
test("quantidade personalizada seleciona apenas pedidos do período, do mais antigo",()=>{
  const orders=[stop("b","Cabo","Centro","2026-12-20T15:00:00Z"),stop("a","Cabo","Centro","2026-12-20T10:00:00Z")];
  assert.deepEqual(chooseOrders(orders,1).map(x=>x.id),["a"]);
  assert.deepEqual(chooseOrders(orders,3),[]);
});
test("cidades homônimas sem UF e sem evidência não recebem coordenada falsa",()=>{
  const routes=buildAutomaticRoutes([stop("a","Paulista"),stop("b","Paulista")],[2]);
  assert.equal(routes[0].unknownCount,2);
  const explicit=buildAutomaticRoutes([stop("a","Paulista - PE"),stop("b","Paulista - PB")],[1,1]);
  assert.equal(explicit.reduce((n,r)=>n+r.municipalCount,0),2);
});

test("trocar Ronald do entregador 3 para o 1 preserva todos os motoboys sem duplicidade",()=>{
  const original=["adeildo","roberto","ronald"];
  const result=assignCourierSlot(original,0,"ronald");
  assert.deepEqual(result,["ronald","roberto","adeildo"]);
  assert.deepEqual(original,["adeildo","roberto","ronald"]);
  assert.deepEqual(assignCourierSlot(result,2,"ronald"),original);
  assert.equal(new Set(result).size,3);
});
test("as setas trocam posições vizinhas e uma nova escolha substitui apenas sua posição",()=>{
  const ids=["a","b","c"];
  assert.deepEqual(assignCourierSlot(ids,1,"c"),["a","c","b"]);
  assert.deepEqual(assignCourierSlot(ids,1,"d"),["a","d","c"]);
  assert.deepEqual(assignCourierSlot(ids,1,"b"),ids);
  assert.deepEqual(assignCourierSlot(ids,-1,"c"),ids);
  assert.deepEqual(assignCourierSlot(ids,3,"c"),ids);
  assert.deepEqual(assignCourierSlot(ids,0,""),ids);
});

test("saindo de Limoeiro, passa em São Lourenço, Camaragibe e Recife sem voltar",()=>{
  const origin=resolveRouteOrigin("Limoeiro - PE")!;
  assert.ok(origin);
  const orders=[...many(3,"Recife","r"),...many(3,"Camaragibe","c"),...many(3,"São Lourenço","s")];
  const route=buildAutomaticRoutes(orders,[9],origin)[0];
  assert.deepEqual(route.cities,["São Lourenço","Camaragibe","Recife"]);
  assert.deepEqual(route.stops.map(s=>s.id[0]),["s","s","s","c","c","c","r","r","r"]);
});
test("mudar cidade de saída muda o sentido da mesma rota",()=>{
  const orders=[...many(2,"Recife","r"),...many(2,"Camaragibe","c"),...many(2,"São Lourenço da Mata","s")];
  const route=buildAutomaticRoutes(orders,[6],resolveRouteOrigin("Recife - PE")!)[0];
  assert.deepEqual(route.cities,["Recife","Camaragibe","São Lourenço da Mata"]);
});
test("cidade de saída reconhece endereço cadastrado com UF e não adivinha homônimos",()=>{
  assert.equal(resolveRouteOrigin("Rua das Flores, 20, Centro, Limoeiro - PE")?.label,"Limoeiro - PE");
  assert.equal(resolveRouteOrigin("Paulista"),null);
  assert.equal(resolveRouteOrigin("Paulista - PE")?.state,"PE");
  assert.equal(resolveRouteOrigin("Cabo - PE")?.city,"cabo de santo agostinho");
});
test("paradas sem localização não são inseridas no meio das cidades conhecidas",()=>{
  const orders=[stop("x","Cidade inexistente"),...many(2,"Cabo","c"),...many(2,"Ipojuca","i")];
  const route=buildAutomaticRoutes(orders,[5],resolveRouteOrigin("Limoeiro - PE")!)[0];
  assert.equal(route.stops.at(-1)?.id,"x");
  assert.equal(route.unknownCount,1);
});
test("pinos municipais antecipados não inventam pontos para cidades desconhecidas",()=>{
 const result=municipalReferencePoints([stop("a","Recife - PE"),stop("b","Camaragibe"),stop("x","Cidade inexistente")]);
 assert.equal(result.size,2);
 assert.ok(result.has("a")&&result.has("b"));
 assert.equal(result.has("x"),false);
});

test("retirar um de 20 pedidos mantém 9/10, a sequência, os motoboys e o pedido fora do envio",()=>{
  const origin=resolveRouteOrigin("Limoeiro - PE")!;
  const routes=buildAutomaticRoutes([...many(10,"Recife","r"),...many(10,"Limoeiro","l")],[10,10],origin);
  const removed=routes[0].stops[4];
  const preview=editAutomaticRoutePreview(routes,["motoboy-a","motoboy-b"],[removed.id],origin);
  assert.deepEqual(routes.map(r=>r.stops.length),[10,10]);
  assert.deepEqual(preview.routes.map(r=>r.stops.length),[9,10]);
  assert.deepEqual(preview.assignments.map(r=>r.courier_id),["motoboy-a","motoboy-b"]);
  assert.deepEqual(preview.assignments[0].order_ids,routes[0].stops.filter(s=>s.id!==removed.id).map(s=>s.id));
  assert.deepEqual(preview.assignments[1].order_ids,routes[1].stops.map(s=>s.id));
  const assigned=preview.assignments.flatMap(r=>r.order_ids);
  assert.equal(assigned.length,19);
  assert.equal(new Set(assigned).size,19);
  assert.ok(!assigned.includes(removed.id));
  assert.deepEqual(preview.excluded,[{stop:removed,routeIndex:0,courierId:"motoboy-a"}]);
  assert.equal(preview.routes[0].municipalCount,9);
  const restored=editAutomaticRoutePreview(routes,["motoboy-a","motoboy-b"],[],origin);
  assert.deepEqual(restored.routes,routes);
  assert.equal(restored.excluded.length,0);
  assert.equal(restored.assignments.flatMap(r=>r.order_ids).length,20);
});
test("retirar último pedido de uma rota nunca envia uma rota vazia nem troca o motoboy da outra",()=>{
  const origin=resolveRouteOrigin("Limoeiro - PE")!;
  const routes=buildAutomaticRoutes([stop("a","Limoeiro"),stop("b","Recife")],[1,1],origin);
  const preview=editAutomaticRoutePreview(routes,["a-driver","b-driver"],[routes[0].stops[0].id],origin);
  assert.deepEqual(preview.routes.map(r=>r.stops.length),[0,1]);
  assert.deepEqual(preview.routes[0].cities,[]);
  assert.equal(preview.routes[0].municipalCount,0);
  assert.deepEqual(preview.assignments,[{name:routes[1].name,courier_id:"b-driver",order_ids:[routes[1].stops[0].id]}]);
  const none=editAutomaticRoutePreview(routes,["a-driver","b-driver"],routes.flatMap(r=>r.stops.map(s=>s.id)),origin);
  assert.deepEqual(none.assignments,[]);
  assert.equal(none.excluded.length,2);
});
test("retirar um pedido atualiza cidades, GPS e referências sem mudar os outros pedidos",()=>{
  const origin=resolveRouteOrigin("Limoeiro - PE")!;
  const orders=[{...stop("gps","Recife"),latitude:-8.05,longitude:-34.9},stop("local","Limoeiro"),stop("unknown",null)];
  const routes=buildAutomaticRoutes(orders,[3],origin);
  const preview=editAutomaticRoutePreview(routes,["driver"],["gps","unknown"],origin);
  assert.deepEqual(preview.routes[0].cities,["Limoeiro"]);
  assert.equal(preview.routes[0].gpsCount,0);
  assert.equal(preview.routes[0].unknownCount,0);
  assert.equal(preview.routes[0].municipalCount,1);
  assert.equal(preview.assignments[0].name,"Rota 1 · Limoeiro");
  assert.deepEqual(preview.assignments[0].order_ids,["local"]);
});
