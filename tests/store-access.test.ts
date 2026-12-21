import assert from "node:assert/strict";
import test from "node:test";
import { lookupStoreAccess, recoverVerifiedAccess, selectAccessibleStore, type StoreAccess, type VerifiedStoreAccess } from "../src/lib/store-access.ts";

const employee = { store_id: "esparta", owner_id: "owner", is_owner: false, role: "employee", permissions: ["orders", "returns", "inventory"] };
const listRow = { ...employee, id: "esparta", member_role: "employee" };
const denied = async () => ({ data: null, error: null });
const networkError = async () => ({ data: null, error: { message: "Failed to fetch" }, status: 0 });

test("loads the exact permissions the server assigned to a team member", async () => {
  const result = await lookupStoreAccess("esparta", async () => ({ data: employee }), async () => { throw new Error("unneeded"); });
  assert.deepEqual(result, { status: "ready", access: { storeId: "esparta", ownerId: "owner", isOwner: false, role: "employee", permissions: ["orders", "returns", "inventory"] } });
});

test("a temporary access RPC failure recovers from freshly authenticated store list", async () => {
  const result = await lookupStoreAccess("esparta", networkError, async () => ({ data: [listRow] }));
  assert.equal(result.status, "ready");
  if (result.status === "ready") {
    assert.equal(result.access.isOwner, false);
    assert.deepEqual(result.access.permissions, employee.permissions);
    assert.equal(result.access.permissions.includes("finance"), false);
  }
});

test("explicit revocation must not be overridden by fallback or stale permissions", async () => {
  let readFallback = false;
  const result = await lookupStoreAccess("esparta", denied, async () => { readFallback = true; return { data: [listRow] }; });
  assert.equal(result.status, "denied");
  assert.equal(readFallback, false);
  assert.equal((await lookupStoreAccess("esparta", networkError, async () => ({ data: [] }))).status, "denied");
});

test("authorization errors fail closed, including the fallback RPC", async () => {
  const unauthorized = async () => ({ status: 401, error: { code: "PGRST301" } });
  assert.equal((await lookupStoreAccess("esparta", unauthorized, async () => ({ data: [listRow] }))).status, "denied");
  assert.equal((await lookupStoreAccess("esparta", networkError, unauthorized)).status, "denied");
});

test("both network calls failing is recoverable, not explicit revocation", async () => {
  assert.equal((await lookupStoreAccess("esparta", networkError, networkError)).status, "unavailable");
});

test("never use permissions from another store or an invalid RPC response", async () => {
  const other = { ...employee, store_id: "other", is_owner: true };
  assert.equal((await lookupStoreAccess("esparta", async () => ({ data: other }), async () => ({ data: [] }))).status, "denied");
  assert.equal((await lookupStoreAccess("esparta", async () => ({ data: { ...employee, is_owner: "true" } }), networkError)).status, "unavailable");
});

test("temporary retention is scoped to the verified user, store, and a bounded recovery window", () => {
  const access: StoreAccess = { storeId: "esparta", ownerId: "owner", isOwner: false, role: "employee", permissions: ["orders", "returns"] };
  const previous: VerifiedStoreAccess = { userId: "lucas", access, verifiedAt: 1000 };
  assert.equal(recoverVerifiedAccess(previous, "lucas", "esparta", 31_000), access);
  assert.equal(recoverVerifiedAccess(previous, "another-login", "esparta", 31_000), null);
  assert.equal(recoverVerifiedAccess(previous, "lucas", "other-store", 31_000), null);
  assert.equal(recoverVerifiedAccess(previous, "lucas", "esparta", 61_000), null);
});

test("new login ignores a remembered store from a different account", () => {
  const available = [{id:"team",is_default:true,is_owner:false},{id:"delivery-test",is_default:true,is_owner:true}];
  assert.equal(selectAccessibleStore(available,"old-esparta")?.id,"delivery-test");
  assert.equal(selectAccessibleStore(available,"team")?.id,"team");
  assert.equal(selectAccessibleStore([],"old-esparta"),undefined);
});
