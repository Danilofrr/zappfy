import assert from "node:assert/strict";
import test from "node:test";
import { suggestRoutes, orderStops, routeDistanceKm, compareRouteStops, compareCourierDeliverySequence, partitionCourierDeliveries, nextPlannedRouteStop, upcomingRouteStops, cityKey, brazilDateKey, mapsDirectionsUrl, isRouteEditable, type RouteStop, type PlannedStop } from "../src/lib/delivery-route-planner.ts";
import { permissionForPath } from "../src/lib/team-permissions.ts";
const stop=(id:string,city:string|null,district:string|null,lat?:number,lng?:number):RouteStop=>({id,city,district,customer:id,address:"Rua "+id,date:"2026-12-20",latitude:lat,longitude:lng});
test("normaliza cidade e não mistura São Lourenço e Cabo",()=>{
  const stops=[stop("a","Cabo","Centro"),stop("b","Cabo de Santo Agostinho - PE","Ponte"),stop("c","São Lourenço da Mata","Centro"),stop("d",null,null),stop("e",null,null)];
  const groups=suggestRoutes(stops,"city",12);
  assert.equal(groups.length,4);
  assert.deepEqual(groups.find(g=>g.stops.length===2)?.stops.map(s=>s.id),["a","b"]);
  assert.equal(cityKey("SÃO LOURENÇO / PE"),"sao lourenco da mata");
});
test("agrupa bairro sem misturar cidades e respeita capacidade",()=>{
  const stops=[stop("a","Cabo","Centro"),stop("b","Cabo","Centro"),stop("c","Cabo","Centro"),stop("d","Cabo","Praia"),stop("e","Ipojuca","Centro")];
  const groups=suggestRoutes(stops,"district",2);
  assert.equal(groups.length,4);
  assert.equal(Math.max(...groups.map(g=>g.stops.length)),2);
  assert.equal(new Set(groups.flatMap(g=>g.stops.map(s=>s.id))).size,5);
});
test("somente coordenadas conhecidas agrupam cidades próximas; sem GPS usa cidade",()=>{
  const a=stop("a","Cabo","Centro",-8.28,-35.02),b=stop("b","Ipojuca","Centro",-8.29,-35.03),c=stop("c","São Lourenço","Centro",-8.0,-35.05);
  const groups=suggestRoutes([a,b,c,stop("d","Cabo","Outro"),stop("e","Ipojuca","Outro")],"nearby",12);
  assert.equal(groups.length,4);
  assert.equal(groups.find(g=>g.stops.length===2)?.stops.length,2);
});
test("ordenação geográfica usa ponto inicial e distância entre paradas",()=>{
  const a=stop("a","Cabo","X",-8.28,-35.02), b=stop("b","Cabo","X",-8.29,-35.03),c=stop("c","Cabo","X",-8.5,-35.0);
  assert.deepEqual(orderStops([a,c,b]).map(s=>s.id),["a","b","c"]);
  assert.ok(routeDistanceKm([a,b,c])! < routeDistanceKm([a,c,b])!);
  assert.equal(routeDistanceKm([a,stop("d","Cabo","A")]),null);
});
test("central preserva sequência e agrupa entregas da mesma rota",()=>{
  const stops=[{route_group_id:"x",route_position:3,scheduled_for:"2026-12-20"},{route_group_id:"x",route_position:1,scheduled_for:"2026-12-20"},{route_group_id:"x",route_position:2,scheduled_for:"2026-12-20"},{route_group_id:null,route_position:null,scheduled_for:"2026-12-20"}];
  assert.deepEqual(stops.sort(compareRouteStops).map(x=>x.route_position),[1,2,3,null]);
});
test("data de entrega usa horário brasileiro, rota externa não omite paradas",()=>{
  assert.equal(brazilDateKey(new Date("2026-12-21T01:00:00Z")),"2026-12-20");
  const stops=[stop("a","Cabo","Centro"),stop("b","Ipojuca","Centro")];
  const url=new URL(mapsDirectionsUrl(stops)!);
  assert.match(url.searchParams.get("waypoints")!,/Rua a/);
  assert.match(url.searchParams.get("destination")!,/Rua b/);
  assert.equal(mapsDirectionsUrl(Array(5).fill(stops[0])),null);
});
test("rota iniciada não pode ser transferida e menu exige Motoboys",()=>{
  const row={...stop("a","Cabo","Centro"),order_id:"a",route_group_id:"r",route_name:"Cabo",route_position:1,courier_id:"c",courier_name:"Motoboy",scheduled_for:"2026-12-20",status:"preparando",accepted_at:null,started_at:null} satisfies PlannedStop;
  assert.equal(isRouteEditable([row]),true);
  assert.equal(isRouteEditable([{...row,accepted_at:"2026-12-20T10:00:00Z"}]),false);
  assert.equal(permissionForPath("/rotas"),"couriers");
});

test("Central e mapa mantêm a mesma ordem de paradas, inclusive com aceites em momentos diferentes",()=>{
 const rows=[
  {id:"recife",route_group_id:"r",route_position:3,scheduled_for:"2026-12-20",status:"preparando",accepted_at:"2026-12-20T12:00Z"},
  {id:"camaragibe",route_group_id:"r",route_position:2,scheduled_for:"2026-12-20",status:"aguardando_motoboy",accepted_at:null},
  {id:"sao-lourenco",route_group_id:"r",route_position:1,scheduled_for:"2026-12-20",status:"aguardando_motoboy",accepted_at:null},
 ];
 assert.deepEqual([...rows].sort(compareCourierDeliverySequence).map(r=>r.id),["sao-lourenco","camaragibe","recife"]);
 assert.equal(nextPlannedRouteStop(rows,"2026-12-20")?.id,"sao-lourenco");
 const withDelivered=rows.map(r=>r.id==="sao-lourenco"?{...r,status:"entregue"}:r);
 assert.equal(nextPlannedRouteStop(withDelivered,"2026-12-20")?.id,"camaragibe");
});
test("navegação não junta rotas diferentes, entregas futuras nem tentativas encerradas",()=>{
 const rows=[
  {id:"a1",route_group_id:"a",route_position:1,scheduled_for:"2026-12-20",status:"entregue"},
  {id:"a2",route_group_id:"a",route_position:2,scheduled_for:"2026-12-20",status:"saiu_para_entrega"},
  {id:"a3",route_group_id:"a",route_position:3,scheduled_for:"2026-12-20",status:"preparando"},
  {id:"a4",route_group_id:"a",route_position:4,scheduled_for:"2026-12-20",status:"nao_entregue"},
  {id:"b1",route_group_id:"b",route_position:1,scheduled_for:"2026-12-20",status:"preparando"},
  {id:"future",route_group_id:"c",route_position:1,scheduled_for:"2026-12-21",status:"preparando"},
 ];
 assert.equal(nextPlannedRouteStop(rows,"2026-12-20")?.id,"a2");
 assert.deepEqual(upcomingRouteStops(rows,"2026-12-20").map(r=>r.id),["a2","a3"]);
 assert.equal(nextPlannedRouteStop([rows[5]],"2026-12-20"),undefined);
});

test("fila automática mostra rotas diferentes e avulsas ao mesmo tempo, sem misturar futuras ou finalizadas",()=>{
 const rows=[
  {id:"segundo",route_group_id:"a",route_position:2,scheduled_for:"2026-12-23",status:"preparando"},
  {id:"outra-rota",route_group_id:"b",route_position:1,scheduled_for:"2026-12-23",status:"aguardando_motoboy"},
  {id:"avulsa",route_group_id:null,scheduled_for:null,status:"aguardando_motoboy"},
  {id:"primeiro",route_group_id:"a",route_position:1,scheduled_for:"2026-12-23",status:"aguardando_motoboy"},
  {id:"amanha",route_group_id:"a",route_position:3,scheduled_for:"2026-12-24",status:"preparando"},
  {id:"finalizado",route_group_id:"a",route_position:4,scheduled_for:"2026-12-23",status:"entregue"},
  {id:"em-andamento",route_group_id:null,scheduled_for:"2026-12-24",status:"saiu_para_entrega"},
  {id:"retorno",route_group_id:null,scheduled_for:"2026-12-24",status:"retornando"},
  {id:"cancelado",route_group_id:null,scheduled_for:"2026-12-23",status:"cancelado"},
 ];
 const queue=partitionCourierDeliveries(rows,"2026-12-23");
 assert.deepEqual(queue.pending.map(r=>r.id),["em-andamento","primeiro","segundo","outra-rota","avulsa","retorno"]);
 assert.deepEqual(queue.scheduled.map(r=>r.id),["amanha"]);
 assert.deepEqual(queue.history.map(r=>r.id),["cancelado","finalizado"]);
 assert.equal(new Set([...queue.pending,...queue.scheduled,...queue.history].map(r=>r.id)).size,rows.length);
 assert.equal(nextPlannedRouteStop(queue.pending,"2026-12-23")?.id,"primeiro");
});
test("fila se atualiza ao concluir a última parada e ao chegar a data de um pedido agendado",()=>{
 const rows=[
 {id:"done",route_group_id:"a",route_position:1,scheduled_for:"2026-12-23",status:"entregue",completed_at:"2026-12-23T19:00:00Z"},
 {id:"next",route_group_id:"b",route_position:1,scheduled_for:"2026-12-23",status:"preparando"},
 {id:"future",route_group_id:"b",route_position:2,scheduled_for:"2026-12-24",status:"preparando"}
 ];
 const queue=partitionCourierDeliveries(rows,"2026-12-23");
 assert.deepEqual(queue.pending.map(r=>r.id),["next"]);
 assert.deepEqual(partitionCourierDeliveries(rows,"2026-12-24").pending.map(r=>r.id),["next","future"]);
});
