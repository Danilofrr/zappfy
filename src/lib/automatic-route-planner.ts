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
function locations(stops:RouteStop[]):Location[] {
  const hint=inferState(stops);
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

export function buildAutomaticRoutes(stops:RouteStop[], capacities:number[]):AutomaticRoute[] {
  if (!capacities.length||capacities.length>MAX_AUTO_COURIERS||capacities.some(n=>!Number.isInteger(n)||n<1||n>100)
      || capacities.reduce((a,b)=>a+b,0)!==stops.length||stops.length>MAX_AUTO_ORDERS||new Set(stops.map(s=>s.id)).size!==stops.length)
    throw new Error("A quantidade de pedidos precisa corresponder à capacidade de todos os entregadores.");
  const points=locations([...stops].sort((a,b)=>normalize(a.city).localeCompare(normalize(b.city))||normalize(a.district).localeCompare(normalize(b.district))||a.id.localeCompare(b.id)));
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
    const entries=path.map(i=>points[i]);
    const cities=[...new Map(entries.filter(p=>p.city).map(p=>[p.city,p.stop.city!.trim()])).values()];
    const label=cities.length?cities.slice(0,2).join(" + ")+(cities.length>2?" + "+(cities.length-2):""):"Revisar endereços";
    return {stops:entries.map(p=>p.stop),name:("Rota "+(index+1)+" · "+label).slice(0,100),cities,
      gpsCount:entries.filter(p=>p.quality==="gps").length,municipalCount:entries.filter(p=>p.quality==="municipality").length,unknownCount:entries.filter(p=>p.quality==="unknown").length};
  });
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
