import { municipalityRows } from "./brazil-municipalities.ts";
import { brazilDateKey, hasPoint, type RouteStop } from "./delivery-route-planner.ts";

export const MAX_AUTO_ORDERS = 500;
export const MAX_AUTO_COURIERS = 20;
export type OrderDatePreset = "today" | "yesterday" | "custom";
export type DateRange = { from: string; to: string };
export type RouteLocationQuality = "gps" | "municipality" | "unknown";
type Location = { stop: RouteStop; city: string; district: string; lat?: number; lng?: number; quality: RouteLocationQuality };
export type AutomaticRoute = {
  stops: RouteStop[];
  name: string;
  cities: string[];
  gpsCount: number;
  municipalCount: number;
  unknownCount: number;
};
type Municipality = { state: string; lat: number; lng: number };
export type RouteOrigin = { city: string; state: string; lat: number; lng: number; label: string };

const normalize = (value?: string | null) => (value || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const statePattern = /^(ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to)$/i;
const stateNames: Record<string,string> = {"acre":"AC","alagoas":"AL","amapa":"AP","amazonas":"AM","bahia":"BA","ceara":"CE","distrito federal":"DF","espirito santo":"ES","goias":"GO","maranhao":"MA","mato grosso":"MT","mato grosso do sul":"MS","minas gerais":"MG","para":"PA","paraiba":"PB","parana":"PR","pernambuco":"PE","piaui":"PI","rio de janeiro":"RJ","rio grande do norte":"RN","rio grande do sul":"RS","rondonia":"RO","roraima":"RR","santa catarina":"SC","sao paulo":"SP","sergipe":"SE","tocantins":"TO"};
const municipalities = new Map<string,Municipality[]>();
for (const [name,state,lat,lng] of municipalityRows) {
  const rows = municipalities.get(name) || [];
  rows.push({state,lat,lng});
  municipalities.set(name,rows);
}

function parseCity(city?: string | null): {name:string;state?:string} {
  const raw=(city||"").trim();
  const parts=raw.match(/^(.*?)(?:\s*[/,–-]\s*|\s*\()([^,()/]+)\)?$/);
  if (parts) {
    const suffix=normalize(parts[2]);
    const state=statePattern.test(suffix)?suffix.toUpperCase():stateNames[suffix];
    if (state) return {name:normalize(parts[1]),state};
  }
  const suffix=raw.match(/^(.*?)\s+([A-Z]{2})$/);
  if (suffix && statePattern.test(suffix[2])) return {name:normalize(suffix[1]),state:suffix[2]};
  return {name:normalize(raw)};
}
function alias(name:string,state?:string):string {
  if (name==="cabo" && (!state || state==="PE")) return "cabo de santo agostinho";
  if (name==="sao lourenco" && state==="PE") return "sao lourenco da mata";
  return name;
}
function displayMunicipality(name:string): string {
  return name.split(" ").map((part,i)=>i>0&&["de","da","do","das","dos","e"].includes(part)?part:part.charAt(0).toUpperCase()+part.slice(1)).join(" ");
}

/** A municipality is an approximate departure point, not a street location.
 * Resolve an exact city name or the trailing city/UF in a configured store address.
 * An ambiguous municipality without a state is never guessed.
 */
export function resolveRouteOrigin(input?:string|null): RouteOrigin|null {
  const raw=(input||"").trim();
  if(!raw) return null;
  const segments=raw.split(/[,;|]/).map(x=>x.trim()).filter(Boolean);
  const variants=[raw,segments.slice(-2).join(", "),segments[segments.length-1]];
  for(const value of variants) {
    const parsed=parseCity(value),name=alias(parsed.name,parsed.state);
    const candidates=municipalities.get(name)||[];
    const match=parsed.state?candidates.find(c=>c.state===parsed.state):candidates.length===1?candidates[0]:undefined;
    if(match) return {city:name,state:match.state,lat:match.lat,lng:match.lng,label:displayMunicipality(name)+" - "+match.state};
  }
  return null;
}

export function suggestRouteOrigins(input:string,limit=10):string[] {
  const parsed=parseCity(input);
  const prefix=parsed.name;
  if(prefix.length<2) return [];
  if(prefix==="sao lourenco") return ["São Lourenço da Mata - PE","São Lourenço - MG"];
  return municipalityRows.filter(([name,state])=>name.startsWith(prefix)&&(!parsed.state||state===parsed.state))
    .slice(0,Math.max(1,limit)).map(([name,state])=>displayMunicipality(name)+" - "+state);
}

function inferState(stops:RouteStop[]):string|undefined {
  const votes=new Map<string,number>(), seen=new Set<string>();
  for (const stop of stops) {
    const city=parseCity(stop.city), name=alias(city.name,city.state);
    const explicit=city.state;
    // "São Lourenço" can also be a town in Minas Gerais; never infer the state from this shorthand.
    if (!explicit && city.name==="sao lourenco") continue;
    const candidates=municipalities.get(name)||[];
    const vote=explicit || (candidates.length===1?candidates[0].state:undefined);
    if (vote && !seen.has(name+":"+vote)) {
      seen.add(name+":"+vote);
      votes.set(vote,(votes.get(vote)||0)+(explicit?3:1));
    }
  }
  const sorted=[...votes].sort((a,b)=>b[1]-a[1]);
  if (!sorted.length) return undefined;
  const total=sorted.reduce((n,[,v])=>n+v,0);
  return sorted[0][1]>=2 && sorted[0][1]/total>=0.66 ? sorted[0][0] : undefined;
}
function locations(stops:RouteStop[],originState?:string):Location[] {
  const hint=originState||inferState(stops);
  return stops.map(stop=>{
    const parsed=parseCity(stop.city), name=alias(parsed.name,parsed.state||hint);
    const candidates=municipalities.get(name)||[];
    const explicit=parsed.state;
    const match=explicit ? candidates.find(c=>c.state===explicit) : candidates.length===1 ? candidates[0] : candidates.find(c=>c.state===hint);
    const city=name ? name+":"+(explicit||match?.state||"") : "";
    const district=normalize(stop.district);
    if (hasPoint(stop)) return {stop,city,district,lat:stop.latitude,lng:stop.longitude,quality:"gps"};
    if (match) return {stop,city,district,lat:match.lat,lng:match.lng,quality:"municipality"};
    return {stop,city,district,quality:"unknown"};
  });
}
/** Offline map placeholders. The caller must label these as approximate and
 * must never write them back as street-level geocodes. */
export function municipalReferencePoints(stops:RouteStop[]): Map<string,{lat:number;lng:number}> {
  const points=locations(stops);
  return new Map(points.filter(p=>p.quality==="municipality"&&p.lat!=null&&p.lng!=null)
    .map(p=>[p.stop.id,{lat:p.lat!,lng:p.lng!}]));
}
function straightLine(a:Location,b:Location):number|null {
  if (a.lat==null||a.lng==null||b.lat==null||b.lng==null) return null;
  const r=Math.PI/180;
  const h=Math.sin((b.lat-a.lat)*r/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lng-a.lng)*r/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
// A routing cost, NOT distance/ETA. Prioritizes a common neighborhood, then real
// coordinate proximity and municipality proximity. Unknown towns are costly to mix.
function routingCost(a:Location,b:Location):number {
  const sameCity=!!a.city && a.city===b.city;
  const sameDistrict=sameCity && !!a.district && a.district===b.district;
  const km=straightLine(a,b);
  if (a.quality==="gps" && b.quality==="gps" && km!==null) return km+(sameCity?0:1)+(sameDistrict?0:0.15);
  if (sameDistrict) return 0.2;
  if (sameCity) return 2.5 + Math.min(km??0,5)*0.2;
  if (km!==null) return km+3;
  if (!a.city || !b.city) return 400;
  return 250;
}
export function shiftDateKey(key:string,days:number):string {
  const d=new Date(key+"T12:00:00Z");
  d.setUTCDate(d.getUTCDate()+days);
  return d.toISOString().slice(0,10);
}
export function orderDateRange(preset:OrderDatePreset,today:string,custom:DateRange):DateRange {
  if (preset==="custom") return custom;
  const date=preset==="yesterday"?shiftDateKey(today,-1):today;
  return {from:date,to:date};
}
export function filterStopsByDate(stops:RouteStop[],range:DateRange):RouteStop[] {
  if (!range.from||!range.to||range.from>range.to) return [];
  return stops.filter(s=>{
    if (!s.date) return false;
    // Date-only values are already local dates. Timestamps must respect Brazil time.
    const date=/^\d{4}-\d{2}-\d{2}$/.test(s.date)?s.date:(Number.isFinite(Date.parse(s.date))?brazilDateKey(new Date(s.date)):"");
    return !!date && date>=range.from && date<=range.to;
  });
}
export function balancedCounts(total:number,drivers:number):number[] {
  if (!Number.isInteger(total)||!Number.isInteger(drivers)||total<1||total>MAX_AUTO_ORDERS||drivers<1||drivers>MAX_AUTO_COURIERS||drivers>total) return [];
  const base=Math.floor(total/drivers), remainder=total%drivers;
  if (base+(remainder?1:0)>100) return [];
  return Array.from({length:drivers},(_,i)=>base+(i<remainder?1:0));
}
export function chooseOrders(stops:RouteStop[],count:number):RouteStop[] {
  if (!Number.isInteger(count)||count<1||count>MAX_AUTO_ORDERS||count>stops.length) return [];
  return [...stops].sort((a,b)=>(a.date||"").localeCompare(b.date||"")||a.id.localeCompare(b.id)).slice(0,count);
}

/** Directional route sequencing. City buckets stay contiguous; visit the
 * closest municipality from the configured departure, then move outward.
 * 2-opt improves the remaining path while preserving the first municipality.
 * No road-network or live-traffic claim is made. */
function sequenceFromOrigin(entries:Location[], origin:RouteOrigin):Location[] {
  const start:Location={stop:{id:"__departure",customer:"",address:null,district:null,city:origin.label,date:""},city:origin.city+":"+origin.state,district:"",quality:"municipality",lat:origin.lat,lng:origin.lng};
  type Bucket={key:string;entries:Location[];center:Location};
  const byCity=new Map<string,Location[]>();
  for(const entry of entries) {
    const key=entry.city||"unknown:"+entry.stop.id;
    const bucket=byCity.get(key)||[];
    bucket.push(entry);byCity.set(key,bucket);
  }
  const buckets:Bucket[]=Array.from(byCity,([key,stops])=>{
    const known=stops.filter(p=>p.lat!=null&&p.lng!=null);
    return {key,entries:stops,center:{...stops[0],city:stops[0].city,district:"",quality:known.length?"municipality":"unknown",
      lat:known.length?known.reduce((n,p)=>n+p.lat!,0)/known.length:undefined,
      lng:known.length?known.reduce((n,p)=>n+p.lng!,0)/known.length:undefined}};
  });
  function arrange<T>(items:T[],anchor:Location,loc:(item:T)=>Location,cost:(a:Location,b:Location)=>number,lockFirst:boolean,end?:Location):T[] {
    const remaining=[...items],path:T[]=[];
    let cursor=anchor;
    while(remaining.length) {
      let best=0;
      for(let i=1;i<remaining.length;i++) if(cost(cursor,loc(remaining[i]))<cost(cursor,loc(remaining[best]))) best=i;
      const item=remaining.splice(best,1)[0];path.push(item);cursor=loc(item);
    }
    // Open-path 2-opt: the departure is an actual edge, not a freely reversible route.
    for(let pass=0;pass<5;pass++) {
      let improvement=-0.001,from=-1,to=-1;
      for(let i=lockFirst?1:0;i<path.length-1;i++) for(let j=i+1;j<path.length;j++) {
        const left=i?loc(path[i-1]):anchor,a=loc(path[i]),b=loc(path[j]),right=j+1<path.length?loc(path[j+1]):end;
        const delta=cost(left,b)-cost(left,a)+(right?cost(a,right)-cost(b,right):0);
        if(delta<improvement){improvement=delta;from=i;to=j;}
      }
      if(from<0) break;
      path.splice(from,to-from+1,...path.slice(from,to+1).reverse());
    }
    return path;
  }
  const geographic=(a:Location,b:Location)=>straightLine(a,b)??routingCost(a,b);
  const known=buckets.filter(b=>b.center.lat!=null&&b.center.lng!=null);
  const unknown=buckets.filter(b=>b.center.lat==null||b.center.lng==null);
  const path=[...arrange(known,start,b=>b.center,geographic,true),...unknown];
  let cursor=start;
  const result:Location[]=[];
  path.forEach((bucket,index)=>{
    // Use known coordinates when entering the city; district affinity fills the gaps.
    const stopCost=(a:Location,b:Location)=>{
      const km=straightLine(a,b);
      if((a===start||a.city!==b.city||a.quality==="gps"&&b.quality==="gps")&&km!==null) return km+(a.city===b.city&&a.district!==b.district?0.1:0);
      return routingCost(a,b);
    };
    const next=path[index+1]?.center;
    const ordered=arrange(bucket.entries,cursor,p=>p,stopCost,false,next?.lat!=null&&next?.lng!=null?next:undefined);
    result.push(...ordered);
    const lastKnown=[...ordered].reverse().find(p=>p.lat!=null&&p.lng!=null);
    if(lastKnown) cursor=lastKnown;
  });
  return result;
}

export function buildAutomaticRoutes(stops:RouteStop[], capacities:number[], origin?:RouteOrigin):AutomaticRoute[] {
  if (!capacities.length||capacities.length>MAX_AUTO_COURIERS||capacities.some(n=>!Number.isInteger(n)||n<1||n>100)
      || capacities.reduce((a,b)=>a+b,0)!==stops.length||stops.length>MAX_AUTO_ORDERS||new Set(stops.map(s=>s.id)).size!==stops.length)
    throw new Error("A quantidade de pedidos precisa corresponder à capacidade de todos os entregadores.");
  const points=locations([...stops].sort((a,b)=>normalize(a.city).localeCompare(normalize(b.city))||normalize(a.district).localeCompare(normalize(b.district))||a.id.localeCompare(b.id)),origin?.state);
  const n=points.length;
  const cost=points.map((a,i)=>points.map((b,j)=>i===j?0:routingCost(a,b)));
  const all=Array.from({length:n},(_,i)=>i);
  function nearestPath(indices:number[],start:number):number[] {
    const pending=new Set(indices); pending.delete(start);
    const path=[start];
    while (pending.size) {
      let best=-1, score=Infinity;
      for (const ix of pending) {const d=cost[path[path.length-1]][ix];if(d<score){best=ix;score=d;}}
      path.push(best);pending.delete(best);
    }
    return path;
  }
  function pathCost(group:number[]):number {
    return group.slice(1).reduce((sum,p,i)=>sum+cost[group[i]][p],0);
  }
  function compactCost(group:number[]):number {
    let sum=0;
    for (let i=0;i<group.length;i++) for (let j=i+1;j<group.length;j++) sum+=cost[group[i]][group[j]];
    return sum/Math.max(1,group.length);
  }
  function split(path:number[]):number[][] {
    let offset=0;
    return capacities.map(size=>{const group=path.slice(offset,offset+size);offset+=size;return group;});
  }
  const numeric=all.filter(i=>points[i].lat!=null&&points[i].lng!=null);
  const seeds=new Set<number>([0,n-1,Math.floor(n/2)]);
  for(const key of ["lat","lng"] as const) {
    if(numeric.length) {
      const ordered=[...numeric].sort((a,b)=>points[a][key]!-points[b][key]!);
      seeds.add(ordered[0]);seeds.add(ordered[ordered.length-1]);
    }
  }
  let groups:number[][]=[], bestScore=Infinity;
  for(const seed of seeds) {
    const path=nearestPath(all,seed);
    for(const sequence of [path,[...path].reverse()]) {
      const draft=split(sequence);
      const score=draft.reduce((sum,group)=>sum+compactCost(group)+pathCost(group),0);
      if(score<bestScore){bestScore=score;groups=draft;}
    }
  }
  // Improve geographic compactness without changing the exact courier capacities.
  // The small-plan swap search is capped; large plans still use multi-start clustering.
  if(n<=140 && groups.length>1) {
    for(let pass=0;pass<6;pass++) {
      let bestDelta=-0.001, swap:[number,number,number,number]|null=null;
      for(let g=0;g<groups.length;g++) for(let h=g+1;h<groups.length;h++) {
        const a=groups[g], b=groups[h];
        for(let i=0;i<a.length;i++) for(let j=0;j<b.length;j++) {
          const p=a[i],q=b[j];
          let delta=0;
          for(let x=0;x<a.length;x++) if(x!==i) delta+=(cost[q][a[x]]-cost[p][a[x]])/a.length;
          for(let x=0;x<b.length;x++) if(x!==j) delta+=(cost[p][b[x]]-cost[q][b[x]])/b.length;
          if(delta<bestDelta){bestDelta=delta;swap=[g,h,i,j];}
        }
      }
      if(!swap) break;
      const [g,h,i,j]=swap;[groups[g][i],groups[h][j]]=[groups[h][j],groups[g][i]];
    }
  }
  return groups.map((group,index)=>{
    let path=group, best=Infinity;
    for(const seed of [...new Set([group[0],group[group.length-1],group[Math.floor(group.length/2)]])]) {
      const candidate=nearestPath(group,seed), score=pathCost(candidate);
      if(score<best){best=score;path=candidate;}
    }
    const entries=origin?sequenceFromOrigin(group.map(i=>points[i]),origin):path.map(i=>points[i]);
    return summarizeRoute(entries,index);
  });
}

function summarizeRoute(entries:Location[],index:number):AutomaticRoute {
  const cities=[...new Map(entries.filter(p=>p.city).map(p=>[p.city,p.stop.city!.trim()])).values()];
  const label=cities.length?cities.slice(0,2).join(" + ")+(cities.length>2?" + "+(cities.length-2):""):"Revisar endereços";
  return {stops:entries.map(p=>p.stop),name:("Rota "+(index+1)+" · "+label).slice(0,100),cities,
    gpsCount:entries.filter(p=>p.quality==="gps").length,municipalCount:entries.filter(p=>p.quality==="municipality").length,unknownCount:entries.filter(p=>p.quality==="unknown").length};
}

/** Edit only the preview. Keep each courier's original slot and remaining stop
 * order; exclusions are not assigned, cancelled, or silently redistributed.
 * Filtering the original lists also lets the operator restore the exact stop. */
export function editAutomaticRoutePreview(
  original:readonly AutomaticRoute[], courierIds:readonly string[], excludedIds:readonly string[], origin?:RouteOrigin,
) {
  const excludedSet=new Set(excludedIds);
  const excluded: {stop:RouteStop;routeIndex:number;courierId:string}[]=[];
  const assignments: {name:string;courier_id:string;order_ids:string[]}[]=[];
  const routes=original.map((route,index)=>{
    const remaining=route.stops.filter(stop=>{
      if(!excludedSet.has(stop.id)) return true;
      excluded.push({stop,routeIndex:index,courierId:courierIds[index]});
      return false;
    });
    const edited=remaining.length===route.stops.length?route:summarizeRoute(locations(remaining,origin?.state),index);
    if(remaining.length) assignments.push({name:edited.name,courier_id:courierIds[index],order_ids:remaining.map(stop=>stop.id)});
    return edited;
  });
  return {routes,excluded,assignments};
}

/** Put a courier in a route slot. If already selected, exchange the two slots
 * instead of creating a duplicate or silently removing an existing courier.
 * Route capacities and planned stop lists belong to their slots.
 */
export function assignCourierSlot(ids: readonly string[], index: number, courierId: string): string[] {
  const next = [...ids];
  if (!Number.isInteger(index) || index < 0 || index >= next.length || !courierId || next[index] === courierId) return next;
  const previousIndex = next.indexOf(courierId);
  if (previousIndex >= 0) next[previousIndex] = next[index];
  next[index] = courierId;
  return next;
}
