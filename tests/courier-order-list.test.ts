import { describe, expect, test } from "bun:test";
import { compactCourierProductSummary, toggleCourierOrder } from "../src/lib/courier-order-list";
import { courierDeliveryProducts } from "../src/lib/courier-product-checklist";

describe("lista compacta do motoboy", () => {
  test("começa recolhida, abre um único ID e alterna sem depender da posição", () => {
    let opened: string | null = null;
    opened = toggleCourierOrder(opened, "order-a");
    expect(opened).toBe("order-a");
    opened = toggleCourierOrder(opened, "order-b");
    expect(opened).toBe("order-b");
    opened = toggleCourierOrder(opened, "order-b");
    expect(opened).toBeNull();
  });
  test("resumo conta unidades e mostra conferência parcial sem confundir produtos", () => {
    const lines = courierDeliveryProducts({order: {items: [
      {name: "WL11 MINI ROSÉ", qty: 2},
      {name: "WL11 PRO PRETO", qty: 1},
    ]}}).outgoing;
    expect(compactCourierProductSummary(lines, [], true)).toEqual({label: "0/3 un. confer.", complete: false});
    expect(compactCourierProductSummary(lines, [lines[0].key], true)).toEqual({label: "2/3 un. confer.", complete: false});
    expect(compactCourierProductSummary(lines, lines.map(x=>x.key), true)).toEqual({label: "3 un. · Conferido", complete: true});
    expect(compactCourierProductSummary(lines, [], false)).toEqual({label: "3 un.", complete: false});
  });
  test("itens sem quantidade não geram um total enganoso", () => {
    const lines = courierDeliveryProducts({order: {items: [{name:"Produto antigo", qty:0}]}}).outgoing;
    expect(compactCourierProductSummary(lines, [], true)).toEqual({label:"0/1 item confer.", complete:false});
    expect(compactCourierProductSummary([], [], false)).toEqual({label:"Sem itens", complete:false});
  });
});
