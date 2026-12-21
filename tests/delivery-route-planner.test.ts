import assert from "node:assert/strict";
import test from "node:test";
import { suggestRoutes, orderStops, routeDistanceKm, compareRouteStops, cityKey, brazilDateKey, mapsDirectionsUrl, isRouteEditable, type RouteStop, type PlannedStop } from "../src/lib/delivery-route-planner.ts";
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
