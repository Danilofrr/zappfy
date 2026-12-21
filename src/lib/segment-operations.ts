export type DeliveryZone={city:string;district:string;fee:number};
export type DeliveryConfig={mode:"always"|"schedule"|"closed";days:number[];opens:string;closes:string;pickup:boolean;zones:DeliveryZone[]};
export const defaultDeliveryConfig:DeliveryConfig={mode:"always",days:[0,1,2,3,4,5,6],opens:"18:00",closes:"23:00",pickup:false,zones:[]};
export function readDeliveryConfig(value:unknown):DeliveryConfig {
 const v=value&&typeof value==="object"?value as Partial<DeliveryConfig>:{};
 return {...defaultDeliveryConfig,...v,days:Array.isArray(v.days)?v.days:defaultDeliveryConfig.days,zones:Array.isArray(v.zones)?v.zones:[]};
}
export const normalPlace=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR").trim().replace(/\s+/g," ");
export function zoneForAddress(zones:DeliveryZone[],city:string,district:string) {
 return zones.find(z=>normalPlace(z.city.split("/")[0])===normalPlace(city.split("/")[0])&&normalPlace(z.district)===normalPlace(district));
}
export function kitchenColumn(o:{status:string;kitchen_ready_at?:string|null;fulfillment?:string}) {
 if(o.status==="entregue")return "done";
 if(o.status==="entrega")return "out";
 if(o.status==="separando")return o.kitchen_ready_at?"ready":"preparing";
 if(["aguardando","pago"].includes(o.status))return "new";
 return "unknown";
}
export function recipeTotals(rows:{quantity:number;unit_cost:number;available:number}[]) {
 return {cost:rows.reduce((n,r)=>n+r.quantity*r.unit_cost,0),portions:rows.length?Math.min(...rows.map(r=>r.quantity>0?Math.floor(r.available/r.quantity):0)):0};
}
export const pickupAddress="Retirada na loja";
