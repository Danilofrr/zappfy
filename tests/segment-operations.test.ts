import test from "node:test";import assert from "node:assert/strict";
import {readDeliveryConfig,zoneForAddress,kitchenColumn,recipeTotals} from "../src/lib/segment-operations.ts";
test("legacy delivery config defaults to open without requiring pickup or zones",()=>{const c=readDeliveryConfig(null);assert.equal(c.mode,"always");assert.equal(c.pickup,false);assert.deepEqual(c.zones,[])});
test("matches exact locality and bairro with accents and state suffix",()=>{const z=[{city:"São Lourenço da Mata",district:"São João",fee:6}];assert.equal(zoneForAddress(z,"Sao Lourenco da Mata/PE"," São João ")?.fee,6);assert.equal(zoneForAddress(z,"Recife","São João"),undefined)});
test("kitchen ready remains distinct from payment status",()=>{assert.equal(kitchenColumn({status:"pago"}),"new");assert.equal(kitchenColumn({status:"separando",kitchen_ready_at:"2026-12-21"}),"ready")});
test("recipe cost and limiting ingredient determine portions",()=>{assert.deepEqual(recipeTotals([{quantity:100,unit_cost:0.02,available:1000},{quantity:2,unit_cost:1,available:8}]),{cost:4,portions:4})});
