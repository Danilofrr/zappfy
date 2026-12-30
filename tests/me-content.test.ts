import test from "node:test";
import assert from "node:assert/strict";
import {summarize,cartDocument,type ShippingContent} from "../supabase/functions/melhor-envio-oficial/content.ts";
const draft:ShippingContent={kind:"invoice",insurance:null,lines:[
  {name:" Relógio ",qty:"2",price:"119,90"},{name:"Pulseira",qty:"1",price:"30.20"}
]};
const key="1".repeat(44);
test("itens e centavos, sem incluir frete",()=>{
  const result=summarize(draft);
  assert.deepEqual(result.products,[{name:"Relógio",quantity:2,unitary_value:119.90},{name:"Pulseira",quantity:1,unitary_value:30.20}]);
  assert.equal(result.value,270);
  assert.equal(result.insurance,270);
  assert.equal(summarize({...draft,insurance:"250,30"}).insurance,250.30);
});
test("declaração acompanha o total e rejeita seguro divergente",()=>{
  assert.equal(summarize({...draft,kind:"declaration"}).insurance,270);
  assert.throws(()=>summarize({...draft,kind:"declaration",insurance:"90"}));
});
test("declaração exige confirmação, sem nota, DC-e externa opcional",()=>{
  assert.throws(()=>cartDocument(true,{}));
  assert.throws(()=>cartDocument(true,{eligible:true,invoice:key}));
  assert.throws(()=>cartDocument(true,{eligible:true,dce:"123"}));
  assert.deepEqual(cartDocument(true,{eligible:true}),{sender:{state_register:"ISENTO"},options:{non_commercial:true}});
  assert.deepEqual(cartDocument(true,{eligible:true,dce:key}).options,{non_commercial:true,dce:{key}});
});
test("NF-e com IE e compatibilidade com painel antigo",()=>{
  assert.throws(()=>cartDocument(false,{invoice:key}));
  assert.throws(()=>cartDocument(false,{invoice:"123",registration:"12345678"}));
  assert.throws(()=>cartDocument(false,{invoice:key,dce:key,registration:"12345678"}));
  assert.deepEqual(cartDocument(false,{invoice:key,registration:"12345678"}),{sender:{state_register:"12345678"},options:{non_commercial:false,invoice:{key}}});
  assert.deepEqual(cartDocument(false,{invoice:key},true).options,{non_commercial:false,invoice:{key}});
});
test("recusa descrição vazia, quantidade fracionada, preço inválido e seguro negativo",()=>{
  for(const patch of [{name:"  "},{qty:"2.5"},{qty:"0"},{price:"-10"},{price:"0,00"},{price:"123.456"},{price:"NaN"}])
    assert.throws(()=>summarize({...draft,lines:[{...draft.lines[0],...patch}]}));
  assert.throws(()=>summarize({...draft,lines:[]}));
  assert.throws(()=>summarize({...draft,insurance:"-1"}));
});
