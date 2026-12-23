import { describe, expect, test } from "bun:test";
import { packagingRestock, validPackagingQuantity } from "../src/lib/packaging-inventory";

describe("packaging inventory", () => {
  const now=Date.parse("2026-12-23T12:00:00Z");
  test("calculates minimum and projected stock from actual consumption", () => {
    const r=packagingRestock(500,50,600,"2026-11-01T12:00:00Z",now);
    expect(r.daysRemaining).toBe(25);
    expect(r.suggested).toBe(100);
    expect(r.low).toBe(false);
  });
  test("negative balances remain visible and need replenishment", () => {
    expect(packagingRestock(-3,20,0,"2026-12-23T12:00:00Z",now)).toMatchObject({low:true,suggested:23,daysRemaining:null});
  });
  test("does not forecast from insufficient history",()=>{
    expect(packagingRestock(500,50,20,"2026-12-22T12:00:00Z",now).hasHistory).toBe(false);
  });
  test("validates whole stock quantities and catches blank or negative input",()=>{
    expect(validPackagingQuantity("500")).toBe(true);
    expect(validPackagingQuantity("0",1)).toBe(false);
    for(const q of ["","-5","1.5","abc","1e3","10000001"]) expect(validPackagingQuantity(q)).toBe(false);
  });
});
