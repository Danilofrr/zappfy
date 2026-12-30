import test from "node:test";
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {pack,verifiedEvent} from "../supabase/functions/melhor-envio/packing.ts";
const a={width:15,height:8,length:25,weight:.5};
const items=[{productId:"a",qty:2,price:19.99},{productId:"b",qty:1,price:10}];
test("soma quantidades, seguro e peso e conserva a maior base",()=>{
 const r=pack(items,{a,b:{...a,width:18,weight:.25}});
 assert.deepEqual(r.box,{width:18,height:24,length:25,weight:1.25});
 assert.equal(r.value,49.98);assert.equal(r.products[0].quantity,2);
});
test("medidas confirmadas valem para o volume completo",()=>{
 assert.deepEqual(pack(items,{},a).box,a);
 assert.throws(()=>pack(items,{a}));assert.throws(()=>pack([],{}));
 assert.throws(()=>pack([{...items[0],qty:-1}],{a}));
});
test("webhook aceita somente a assinatura do corpo exato",async()=>{
 const body='{"event":"order.posted"}';
 const sig=createHmac('sha256','test').update(body).digest('base64');
 assert.equal((await verifiedEvent(body,sig,"test")).event,"order.posted");
 assert.equal(await verifiedEvent(body+' ',sig,"test"),null);
 assert.equal(await verifiedEvent(body,sig,"other"),null);
 assert.equal(await verifiedEvent(body,"","test"),null);
});
