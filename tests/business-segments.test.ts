import {test} from "node:test";
import assert from "node:assert/strict";
import { BUSINESS_SEGMENTS, isBusinessSegment,readBusinessSegment, segmentNavLabel, catalogCategory, catalogMatches,changeCatalogQuantity } from "../src/lib/business-segments.ts";
test("segmentos disponíveis e valores inválidos não alteram loja existente",()=>{
  assert.equal(new Set(BUSINESS_SEGMENTS.map(s=>s.value)).size,6);
  assert.equal(readBusinessSegment(undefined),"general");
  assert.equal(readBusinessSegment(null),null);
  assert.equal(readBusinessSegment("delivery"),"delivery");
  assert.equal(readBusinessSegment("admin"),"general");
  assert.equal(isBusinessSegment("admin"),false);
});
test("delivery altera apresentação, mas não navegação legada nem permissões",()=>{
  assert.equal(segmentNavLabel("delivery","/produtos","Estoque"),"Cardápio e estoque");
  assert.equal(segmentNavLabel("general","/produtos","Estoque"),"Estoque");
  assert.equal(segmentNavLabel("electronics","/produtos","Estoque"),"Estoque");
  assert.equal(segmentNavLabel("delivery","/financeiro","Financeiro"),"Financeiro");
  assert.equal(segmentNavLabel("barbershop","/pedidos","Pedidos"),"Atendimentos e vendas");
});
test("categorias e busca por prato ignorando acentos",()=>{
  const p={name:"Açaí especial",category:"Sobremesas",description:"Granola e banana"};
  assert.equal(catalogMatches(p,"Sobremesas","acai"),true);
  assert.equal(catalogMatches(p,"","banana"),true);
  assert.equal(catalogMatches(p,"Bebidas","acai"),false);
  assert.equal(catalogCategory(" "),"Outros");
});
test("carrinho inicia vazio, respeita disponibilidade e permite remover o último prato",()=>{
  let cart=changeCatalogQuantity([],{id:"pizza",stock:2},1);
  assert.deepEqual(cart,[{productId:"pizza",qty:1}]);
  cart=changeCatalogQuantity(cart,{id:"pizza",stock:2},1);
  assert.deepEqual(changeCatalogQuantity(cart,{id:"pizza",stock:2},1),cart);
  assert.deepEqual(changeCatalogQuantity(cart,{id:"suco",stock:0},1),cart);
  cart=changeCatalogQuantity(cart,{id:"pizza",stock:2},-1);
  assert.deepEqual(changeCatalogQuantity(cart,{id:"pizza",stock:2},-1),[]);
});
