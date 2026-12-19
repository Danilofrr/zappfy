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
