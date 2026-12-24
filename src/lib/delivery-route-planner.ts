export type RouteStop = {
  id: string;
  customer: string;
  address: string | null;
  district: string | null;
  city: string | null;
  date: string;
  latitude?: number | null;
  longitude?: number | null;
  item_count?: number;
};
export type PlannedStop = RouteStop & {
  order_id: string;
  route_group_id: string;
  route_name: string;
  route_position: number;
  courier_id: string;
  courier_name: string;
  scheduled_for: string;
  status: string;
  accepted_at: string | null;
  started_at: string | null;
};
export type RouteGrouping = "city" | "district" | "nearby";
export type RouteSuggestion = { key: string; name: string; stops: RouteStop[] };
export type RouteSequence = { route_group_id?: string | null; route_position?: number | null; scheduled_for?: string | null; created_at?: string | null };

export function normalizePlace(value?: string | null): string {
  return (value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\s*[/,\-]\s*(pe|pernambuco)\s*$/, "").replace(/[^a-z0-9]+/g, " ").trim();
}
export function cityKey(city?: string | null): string {
  const key = normalizePlace(city);
  if (key === "cabo" || key === "cabo de santo agostinho") return "cabo de santo agostinho";
  if (key === "sao lourenco" || key === "sao lourenco da mata") return "sao lourenco da mata";
  return key;
}
export function hasPoint(stop: RouteStop): stop is RouteStop & {latitude: number; longitude: number} {
  return typeof stop.latitude === "number" && typeof stop.longitude === "number"
    && Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude)
    && Math.abs(stop.latitude) <= 90 && Math.abs(stop.longitude) <= 180
    && !(stop.latitude === 0 && stop.longitude === 0);
}
export function distanceKm(a: RouteStop, b: RouteStop): number | null {
  if (!hasPoint(a) || !hasPoint(b)) return null;
  const rad = Math.PI / 180;
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2
    + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((b.longitude-a.longitude)*rad/2)**2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
function compareArea(a: RouteStop, b: RouteStop): number {
  return cityKey(a.city).localeCompare(cityKey(b.city), "pt-BR")
    || normalizePlace(a.district).localeCompare(normalizePlace(b.district), "pt-BR")
    || (a.date || "").localeCompare(b.date || "") || a.id.localeCompare(b.id);
}
/** Nearest-neighbor heuristic, starting from the first selected point; never claims road distance. */
export function orderStops(stops: RouteStop[]): RouteStop[] {
  if (stops.length < 2) return [...stops];
  if (!stops.every(hasPoint)) return [...stops].sort(compareArea);
  const remaining = [...stops];
  const result = [remaining.shift()!];
  while (remaining.length) {
    const last = result[result.length-1];
    let closest = 0;
    remaining.forEach((stop,i) => {
      if (distanceKm(last,stop)! < distanceKm(last,remaining[closest])!) closest=i;
    });
    result.push(remaining.splice(closest,1)[0]);
  }
  return result;
}
export function routeDistanceKm(stops: RouteStop[]): number | null {
  if (stops.length < 2 || !stops.every(hasPoint)) return null;
  return stops.slice(1).reduce((sum,stop,i)=>sum + distanceKm(stops[i],stop)!,0);
}
export function suggestRoutes(stops: RouteStop[], mode: RouteGrouping, maxStops: number, radiusKm = 8): RouteSuggestion[] {
  const limit = Math.min(100, Math.max(1, Math.floor(maxStops) || 1));
  const buckets: Array<{key:string;stops:RouteStop[]}> = [];
  const byArea = new Map<string, RouteStop[]>();
  for (const stop of [...stops].sort(compareArea)) {
    if (mode === "nearby" && hasPoint(stop)) {
      const group = buckets.find((b)=>b.stops.length < limit && b.stops.every(s=>(distanceKm(s,stop) ?? Infinity) <= radiusKm));
      if (group) group.stops.push(stop);
      else buckets.push({key:"gps:"+stop.id,stops:[stop]});
      continue;
    }
    const city = cityKey(stop.city);
    // Never automatically combine addresses without a city, or unknown neighborhoods in neighborhood mode.
    const area = city ? mode === "district" ? city+":"+(normalizePlace(stop.district)||stop.id) : city : "unknown:"+stop.id;
    const group = byArea.get(area) || [];
    group.push(stop);
    byArea.set(area,group);
  }
  for (const [key,group] of byArea) {
    const ordered = orderStops(group);
    for (let i=0; i<ordered.length; i+=limit) buckets.push({key:key+":"+i,stops:ordered.slice(i,i+limit)});
  }
  return buckets.map(({key,stops:group})=>{
    const cities = [...new Map(group.filter(s=>cityKey(s.city)).map(s=>[cityKey(s.city),s.city!.trim()])).values()];
    let name = cities.join(" + ") || "Cidade não informada";
    if (mode==="district" && group[0]?.district) name += " · "+group[0].district;
    return {key,name,stops:orderStops(group)};
  });
}
export function compareRouteStops(a: RouteSequence, b: RouteSequence): number {
  const date = (a.scheduled_for || "9999-12-31").localeCompare(b.scheduled_for || "9999-12-31");
  if (date) return date;
  if (!!a.route_group_id !== !!b.route_group_id) return a.route_group_id ? -1 : 1;
  const group = (a.route_group_id || "").localeCompare(b.route_group_id || "");
  if (group) return group;
  if (a.route_group_id && b.route_group_id) return (a.route_position || 0) - (b.route_position || 0);
  return (b.created_at || "").localeCompare(a.created_at || "");
}
export function brazilDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
  return ["year","month","day"].map(type=>parts.find(p=>p.type===type)?.value).join("-");
}
export function addressText(stop: Pick<RouteStop,"address"|"district"|"city">): string {
  return [stop.address, stop.district, stop.city].filter(Boolean).join(", ");
}
export function mapsStopUrl(stop: Pick<RouteStop,"address"|"district"|"city">): string {
  return "https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(addressText(stop)+", Brasil");
}
export function mapsDirectionsUrl(stops: Array<Pick<RouteStop,"address"|"district"|"city">>): string | null {
  if (!stops.length || stops.length > 4 || stops.some(s=>!s.address || !s.city)) return null;
  const addresses = stops.map(s=>addressText(s)+", Brasil");
  const params = new URLSearchParams({api:"1",destination:addresses.at(-1)!,travelmode:"driving"});
  if (addresses.length>1) params.set("waypoints", addresses.slice(0,-1).join("|"));
  return "https://www.google.com/maps/dir/?"+params.toString();
}
export function isRouteEditable(stops: PlannedStop[]): boolean {
  return stops.length > 0 && stops.every(s=>["aguardando_motoboy","preparando"].includes(s.status) && !s.accepted_at && !s.started_at);
}

export type CourierSequenceStop = RouteSequence & {
  id: string;
  status: string;
  accepted_at?: string | null;
};
const normalizedStatus=(status:string)=>String(status||"").trim().toLowerCase();
export function isForwardRouteStop(stop: Pick<CourierSequenceStop,"status">):boolean {
  return ["aguardando_motoboy","preparando","saiu_para_entrega","chegando"].includes(normalizedStatus(stop.status));
}
function inProgress(stop: Pick<CourierSequenceStop,"status">):boolean {
  return ["saiu_para_entrega","chegando"].includes(normalizedStatus(stop.status));
}
/** The same ordering is used for the courier list and map. An active delivery
 * stays first; the remaining stops in each planned route follow saved positions. */
export function compareCourierDeliverySequence(a:CourierSequenceStop,b:CourierSequenceStop):number {
  const rank=(row:CourierSequenceStop)=>inProgress(row)?0:isForwardRouteStop(row)?1:normalizedStatus(row.status)==="nao_entregue"?2:3;
  const pa=rank(a),pb=rank(b);
  if(pa!==pb) return pa-pb;
  if(pa===1&&!!a.route_group_id!==!!b.route_group_id) return a.route_group_id?-1:1;
  if(pa===1&&!a.route_group_id&&!b.route_group_id&&!!a.accepted_at!==!!b.accepted_at) return a.accepted_at?-1:1;
  return compareRouteStops(a,b)||a.id.localeCompare(b.id);
}
export function nextPlannedRouteStop<T extends CourierSequenceStop>(stops:readonly T[],today:string):T|undefined {
  return [...stops].filter(s=>s.route_group_id&&isForwardRouteStop(s)&&(inProgress(s)||!s.scheduled_for||s.scheduled_for<=today))
    .sort(compareCourierDeliverySequence)[0];
}
/** Navigation should never connect separate routes or future/failed deliveries. */
export function upcomingRouteStops<T extends CourierSequenceStop>(stops:readonly T[],today:string,limit=4):T[] {
  const next=nextPlannedRouteStop(stops,today);
  if(!next) return [];
  return [...stops].filter(s=>s.route_group_id===next.route_group_id&&isForwardRouteStop(s)&&(inProgress(s)||!s.scheduled_for||s.scheduled_for<=today))
    .sort(compareCourierDeliverySequence).slice(0,Math.max(1,limit));
}

/** The courier never has to choose a route. Keep every assigned stop in one
 * operational queue, separate future appointments and completed history. */
export function partitionCourierDeliveries<T extends CourierSequenceStop & { completed_at?: string | null }>(
  stops: readonly T[], today: string,
): { pending: T[]; scheduled: T[]; history: T[] } {
  const pending: T[] = [], scheduled: T[] = [], history: T[] = [];
  for (const stop of stops) {
    const status = normalizedStatus(stop.status);
    if (["entregue", "devolvido", "cancelado"].includes(status)) {
      history.push(stop);
    } else if (["aguardando_motoboy", "preparando"].includes(status) && stop.scheduled_for && stop.scheduled_for > today) {
      scheduled.push(stop);
    } else {
      // An already started delivery, a failed attempt or an ongoing return
      // always remains visible, even if the planned date was changed.
      pending.push(stop);
    }
  }
  pending.sort(compareCourierDeliverySequence);
  scheduled.sort((a,b) => (a.scheduled_for || "").localeCompare(b.scheduled_for || "") || compareCourierDeliverySequence(a,b));
  history.sort((a,b) => (b.completed_at || b.created_at || "").localeCompare(a.completed_at || a.created_at || "") || a.id.localeCompare(b.id));
  return { pending, scheduled, history };
}
