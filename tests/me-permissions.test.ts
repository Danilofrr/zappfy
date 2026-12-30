import test from "node:test";
import assert from "node:assert/strict";
import {employeeCan} from "../supabase/functions/melhor-envio-oficial/permissions.ts";
import {firstAllowedPath,TEAM_PERMISSION_OPTIONS} from "../src/lib/team-permissions.ts";

const orders=["orders","me_orders"];
const settings=["me_settings"];
const all=[...orders,...settings,"me_pay"];
const shipping=["orderRead","orderList","orderCart","orderQuote","orderGenerate","orderPrint","orderTrack"];
const config=["status","quote","save","saveOrigin","senderRead","senderSave"];

test("permissões anteriores não liberam o Melhor Envio",()=>{
  for(const action of [...shipping,...config,"orderPay","saveOrderPackage"])
    for(const p of [null,undefined,[],["orders","finance","integrations","settings"],["me_orders"],["me_pay"]])
      assert.equal(employeeCan(p,action),false);
});
test("operações de pedidos e configurações são independentes",()=>{
  for(const a of shipping){
    assert.equal(employeeCan(orders,a),true);
    assert.equal(employeeCan(settings,a),false);
  }
  for(const a of config){
    assert.equal(employeeCan(orders,a),false);
    assert.equal(employeeCan(settings,a),true);
  }
  assert.equal(firstAllowedPath(settings),"/integracoes");
  assert.equal(firstAllowedPath(orders),"/pedidos");
  for(const key of all)assert.ok(TEAM_PERMISSION_OPTIONS.some(p=>p.key===key));
});
test("salvar um pacote de pedido exige ambos os acessos",()=>{
  for(const p of [orders,settings])assert.equal(employeeCan(p,"saveOrderPackage"),false);
  assert.equal(employeeCan([...orders,...settings],"saveOrderPackage"),true);
});
test("saldo exige autorização adicional e revogável",()=>{
  for(const p of [orders,["orders","me_pay"],["me_orders","me_pay"],[...orders,...settings,"finance"]])
    assert.equal(employeeCan(p,"orderPay"),false);
  assert.equal(employeeCan([...orders,"me_pay"],"orderPay"),true);
});
test("nenhum acesso de funcionário autoriza troca de conta ou ações desconhecidas",()=>{
  for(const a of ["connect","disconnect","webhook","orderUnknown","senderDelete",null,["orderPay"]])
    assert.equal(employeeCan(all,a),false);
});
