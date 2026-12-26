import { describe, expect, test } from "bun:test";
import {
  allProductsConfirmed, beginCourierDelivery, confirmedProductKeys, courierChecklistRequired, courierDeliveryProducts,
  identifyProductColors, identifyProductModels, productChecklistProgress, productChecklistSignature, productImagePath,
} from "../src/lib/courier-product-checklist";
const roseId="11111111-1111-4111-8111-111111111111";
const blackId="22222222-2222-4222-8222-222222222222";
const order={items:[
  {productId:roseId,name:"SMARTWATCH WL11 MINI ROSÉ",qty:2},
  {productId:blackId,name:"SMARTWATCH WL11 PRO PRETO",qty:1},
]};
const now=Date.parse("2026-12-25T17:00:00Z");
describe("conferência de produtos do motoboy",()=>{
  test("mantém quantidades, cores, modelos e identidade exatos de cada linha",()=>{
    const {outgoing}=courierDeliveryProducts({order});
    expect(outgoing.map(r=>r.quantity)).toEqual([2,1]);
    expect(outgoing.map(r=>r.name)).toEqual(order.items.map(r=>r.name));
    expect(outgoing.map(r=>r.colors.map(c=>c.label))).toEqual([["ROSÉ"],["PRETO"]]);
    expect(outgoing.map(r=>r.models)).toEqual([["MINI"],["PRO"]]);
    expect(productImagePath(outgoing[0].productId)).toBe("/api/public/product-image/"+roseId);
    expect(productImagePath("different-product")).toBeNull();
    expect(allProductsConfirmed(outgoing,[])).toBe(false);
    expect(allProductsConfirmed(outgoing,[outgoing[0].key])).toBe(false);
    expect(productChecklistProgress(outgoing,[outgoing[0].key])).toEqual({total:3,checked:2,knownQuantities:true,checkedLines:1});
    expect(allProductsConfirmed(outgoing,outgoing.map(r=>r.key))).toBe(true);
  });
  test("não mistura produtos de cores distintas nem confirma outra entrega por engano",()=>{
    const lines=courierDeliveryProducts({order}).outgoing;
    const record={signature:productChecklistSignature(lines),confirmed:lines.map(r=>r.key),timestamp:now};
    expect(confirmedProductKeys(record,lines,now)).toHaveLength(2);
    const changed=courierDeliveryProducts({order:{items:[order.items[0],{...order.items[1],name:"SMARTWATCH WL11 PRO PRATA"}]}}).outgoing;
    expect(confirmedProductKeys(record,changed,now)).toEqual([]);
    const changedQty=courierDeliveryProducts({order:{items:[{...order.items[0],qty:3},order.items[1]]}}).outgoing;
    expect(confirmedProductKeys(record,changedQty,now)).toEqual([]);
    expect(confirmedProductKeys(record,lines,now+13*60*60*1000)).toEqual([]);
    expect(confirmedProductKeys({...record,confirmed:["invalid"]},lines,now)).toEqual([]);
  });
  test("identifica termos inteiros e não deduz a cor de um nome sem cor",()=>{
    expect(identifyProductColors("RELÓGIO ROSE GOLD").map(c=>c.label)).toEqual(["ROSÉ"]);
    expect(identifyProductColors("RELOGIO PRATEADO").map(c=>c.label)).toEqual(["PRATA"]);
    expect(identifyProductColors("GAME STICK GD10").length).toBe(0);
    expect(identifyProductModels("PROJETOR HY300 PRO")).toEqual(["PRO"]);
    expect(identifyProductModels("PROJETOR HY300")).toEqual([]);
  });
  test("troca usa o novo produto, devolução exige somente recolhimento",()=>{
    const info={resolution_type:"exchange_other",product_name:"WL11 MINI ROSÉ",product_id:roseId,new_product_name:"WL11 PRO PRETO",new_product_id:blackId,quantity:1};
    const exchange=courierDeliveryProducts({order,operation_type:"exchange",return_info:info});
    expect(exchange.outgoing.map(r=>r.name)).toEqual(["WL11 PRO PRETO"]);
    expect(exchange.pickup.map(r=>r.name)).toEqual(["WL11 MINI ROSÉ"]);
    expect(exchange.outgoing[0].productId).toBe(blackId);
    // The token view may omit product IDs for after-sales, but must retain
    // the same checklist across both views of that exchange.
    const detail=courierDeliveryProducts({order,operation_type:"exchange",return_info:{...info,product_id:null,new_product_id:null}});
    expect(productChecklistSignature(detail.outgoing)).toBe(productChecklistSignature(exchange.outgoing));
    const returned=courierDeliveryProducts({order,operation_type:"return",return_info:info});
    expect(returned.outgoing).toEqual([]);
    expect(returned.pickup).toHaveLength(1);
    expect(courierDeliveryProducts({order,operation_type:"exchange",return_info:{...info,new_product_name:null}}).outgoing).toEqual([]);
  });
  test("pedidos antigos e em andamento não são bloqueados; quantidade desconhecida é explícita",()=>{
    expect(courierChecklistRequired("aguardando_motoboy")).toBe(true);
    expect(courierChecklistRequired("preparando")).toBe(true);
    for(const status of ["saiu_para_entrega","chegando","entregue","retornando","devolvido","cancelado"]) expect(courierChecklistRequired(status)).toBe(false);
    expect(allProductsConfirmed([],[])).toBe(true);
    const lines=courierDeliveryProducts({order:{items:[{name:"Produto",qty:0}]}}).outgoing;
    expect(lines[0].quantity).toBeNull();
    expect(productChecklistProgress(lines,[]).knownQuantities).toBe(false);
    expect(allProductsConfirmed(lines,[])).toBe(false);
    expect(allProductsConfirmed(lines,[lines[0].key])).toBe(true);
  });
});


describe("início da entrega independente do GPS", () => {
  test("a entrega é liberada mesmo enquanto o GPS ainda aguarda resposta", async () => {
    const calls: string[] = [];
    let finishGps!: () => void;
    const gps = new Promise<void>(resolve => { finishGps = resolve; });
    const result = await beginCourierDelivery(
      async () => { calls.push("status"); return true; },
      async () => { calls.push("gps"); await gps; },
      () => { calls.push("erro"); },
    );
    expect(result).toBe(true);
    expect(calls).toEqual(["status", "gps"]);
    finishGps();
  });
  test("falha no GPS não invalida o início confirmado", async () => {
    const errors: unknown[] = [];
    const result = await beginCourierDelivery(
      async () => true,
      async () => { throw new Error("GPS negado"); },
      error => { errors.push(error); },
    );
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(result).toBe(true);
    expect(errors).toHaveLength(1);
  });
  test("não ativa rastreamento se o servidor não confirmar o início", async () => {
    let tracking = false;
    const result = await beginCourierDelivery(async () => false, async () => { tracking = true; }, () => {});
    expect(result).toBe(false);
    expect(tracking).toBe(false);
  });
});
