import test from "node:test";
import assert from "node:assert/strict";
import {cep,parcel,rates} from "../supabase/functions/melhor-envio/freight.ts";
test("CEP preserva zeros",()=>{assert.equal(cep("01001-000"),"01001000");assert.throws(()=>cep("123"));});
test("pacote válido e medidas inválidas",()=>{
 const box={width:20,height:10,length:30,weight:0.4};
 assert.deepEqual(parcel(box),box);
 for(const weight of [NaN,Infinity,0,-1]) assert.throws(()=>parcel({...box,weight}));
});
test("somente tarifas disponíveis de um volume, em ordem de preço",()=>{
 const row={id:1,price:"18.50",name:"PAC",company:{name:"Correios"}};
 const data=rates([row,{...row,error:"CEP"},{...row,packages:[{},{}]},{...row,price:null},{...row,id:2,price:12}]);
 assert.deepEqual(data.map(x=>x.price),[12,18.5]);assert.equal(data[1].label,"Correios PAC");
});
