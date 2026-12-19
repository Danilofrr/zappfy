import test from "node:test";
import assert from "node:assert/strict";
import { permissionForPath } from "../src/lib/team-permissions.ts";
import { calculatePersonalMonth, personalCardTotal, personalMonthRange, shiftPersonalMonth, personalSection, type PersonalTransaction } from "../src/lib/personal-finance.ts";

const entry = (patch: Partial<PersonalTransaction>): PersonalTransaction => ({
  id: "a", kind: "expense", description: "Despesa", category: "Moradia",
  expense_type: "variable", amount: 100, due_date: "2026-12-15",
  status: "pending", settled_date: null, card_id: null, created_at: "2026-12-10T00:00:00Z", ...patch,
});
test("calculates personal month once per transaction, excluding previous and next months", () => {
  const summary = calculatePersonalMonth([
    entry({kind:"income", amount: 5000, status:"settled"}),
    entry({kind:"income", amount: 500}),
    entry({amount:1500, status:"settled", expense_type:"fixed"}),
    entry({amount:250.55, card_id:"card"}),
    entry({amount:19.45, category:"Alimentação"}),
    entry({amount:9999, due_date:"2027-01-01"}),
    entry({amount:9999, due_date:"2026-11-30"}),
  ], "2026-12");
  assert.equal(summary.received,5000);
  assert.equal(summary.pendingIncome,500);
  assert.equal(summary.paid,1500);
  assert.equal(summary.pendingExpenses,270);
  assert.equal(summary.expenses,1770);
  assert.equal(summary.result,3500);
  assert.equal(summary.afterCommitments,3230);
  assert.equal(summary.fixed,1500);
  assert.equal(summary.variable,270);
});
test("groups card purchases and does not count card registration as an expense", () => {
  const total=personalCardTotal([entry({card_id:"one",amount:20.1}),entry({card_id:"one",amount:10.2,status:"settled"}),entry({card_id:"two",amount:999})], "one");
  assert.deepEqual(total,{settled:10.2,pending:20.1,total:30.3});
});
test("month navigation handles year transitions and inclusive month range", () => {
  assert.deepEqual(personalMonthRange("2026-12"),{start:"2026-12-01",end:"2027-01-01"});
  assert.equal(shiftPersonalMonth("2026-12",1),"2027-01");
  assert.equal(shiftPersonalMonth("2026-01",-1),"2025-12");
  assert.equal(personalSection("bad"),"visao-geral");
});

test("personal routes remain owner-only and business permission mapping is unchanged", () => {
  assert.equal(permissionForPath("/pessoal"), "owner");
  assert.equal(permissionForPath("/pessoal/cartoes"), "owner");
  assert.equal(permissionForPath("/pedidos"), "orders");
  assert.equal(permissionForPath("/produtos"), "inventory");
});

import { accountBalances, outstandingAmount, personalNetWorth, personalStatement, splitInstallments, withPaidAmounts, type PersonalAccount, type PersonalPayment, type PersonalMovement } from "../src/lib/personal-finance.ts";
test("partial payments only reduce the remaining balance, and income/expenses are not double counted",()=>{
  const tx=entry({id:"one",amount:1000});
  const payment:PersonalPayment={id:"p",transaction_id:"one",amount:350,payment_date:"2026-12-12",bank_id:"bank",created_at:""};
  const [row]=withPaidAmounts([tx],[payment]);
  assert.equal(outstandingAmount(row),650);
  const summary=calculatePersonalMonth([row],"2026-12");
  assert.equal(summary.paid,350);assert.equal(summary.pendingExpenses,650);assert.equal(summary.expenses,1000);
});
test("installments preserve total cents and clamp end-of-month due dates",()=>{
  const items=splitInstallments(100,3,"2026-12-31");
  assert.deepEqual(items.map(x=>x.due_date),["2026-12-31","2027-01-31","2027-02-28"]);
  assert.deepEqual(items.map(x=>x.amount),[33.34,33.33,33.33]);
  assert.throws(()=>splitInstallments(0.01,3,"2026-12-31"));
});
test("linked payments reduce bank balance; transfers to jars and investments don't duplicate net worth",()=>{
  const account=(id:string,kind:PersonalAccount["kind"],opening_amount:number,current_value:number|null=null):PersonalAccount=>({id,kind,name:id,opening_amount,target_amount:null,current_value,notes:""});
  const accounts=[account("bank","bank",1000),account("jar","jar",0),account("investment","investment",0),account("asset","asset",500,500),account("liability","liability",0,100)];
  const rows=[entry({id:"expense",amount:100})];
  const payments:PersonalPayment[]=[{id:"payment",transaction_id:"expense",amount:100,payment_date:"2026-12-12",bank_id:"bank",created_at:""}];
  const moves:PersonalMovement[]=[{id:"move",from_account_id:"bank",to_account_id:"jar",amount:200,movement_date:"2026-12-12",description:"Reserva",created_at:""},{id:"invest",from_account_id:"bank",to_account_id:"investment",amount:50,movement_date:"2026-12-12",description:"Aporte",created_at:""}];
  const balances=accountBalances(accounts,rows,payments,moves);
  assert.equal(balances.get("bank"),650);assert.equal(balances.get("jar"),200);
  const wealth=personalNetWorth(accounts,balances);
  assert.equal(wealth.net,1300);assert.equal(wealth.investment,50);
  assert.equal(personalStatement(rows,payments,accounts,moves,"2026-12").reduce((a,r)=>a+r.signed,0),-100);
  assert.equal(personalStatement(rows,payments,accounts,moves,"2026-12","bank").reduce((a,r)=>a+r.signed,0),-350);
});
test("all personal module routes are supported",()=>{for(const section of ["resumo","contas-a-pagar","gastos-fixos","gastos-variaveis","parcelamentos","cartoes","receitas","cofrinhos","bancos","baixas-parciais","extrato","investimentos","patrimonio"])assert.equal(personalSection(section),section)});

import {monthlyDueDates} from "../src/lib/personal-finance.ts";
test("fixed expenses can repeat monthly while preserving their original due day",()=>{
  assert.deepEqual(monthlyDueDates("2027-01-31",3),["2027-01-31","2027-02-28","2027-03-31"]);
  assert.throws(()=>monthlyDueDates("2027-02-30",3));
});

import {personalCategoryEmoji,personalCategoryLabel,personalCategoryOptions,personalAccountEmoji} from "../src/lib/personal-finance.ts";
test("personal category emojis are semantic, accent tolerant and never doubled",()=>{
  assert.equal(personalCategoryLabel("Moradia"),"🏠 Moradia");
  assert.equal(personalCategoryEmoji("Saúde"),"💊");
  assert.equal(personalCategoryLabel("🐾 Pet"),"🐾 Pet");
  assert.equal(personalCategoryLabel("Personalizada"),"🏷️ Personalizada");
  assert.equal(personalAccountEmoji({name:"Carro",kind:"jar"}),"🚗");
  assert.equal(personalAccountEmoji({name:"Carro",kind:"jar",emoji:"⭐"}),"⭐");
});
test("saved custom categories are reusable without mixing expense and income",()=>{
  const rows=[entry({category:"Música",kind:"expense"}),entry({category:"MÚSICA",kind:"expense"}),entry({category:"Venda de bicicleta",kind:"income"})];
  const options=personalCategoryOptions(rows,"expense");
  assert.equal(options.filter(c=>c.toLocaleLowerCase("pt-BR")==="música").length,1);
  assert.ok(!options.includes("Venda de bicicleta"));
  assert.ok(personalCategoryOptions(rows,"income").includes("Venda de bicicleta"));
});
