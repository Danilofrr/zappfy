import { test } from "node:test";
import assert from "node:assert/strict";
import { hasAccessReduction, previousAccessForScope, verifyStoreAccess } from "../src/lib/store-access";

const storeId = "shop-1";
const employee = { store_id: storeId, owner_id: "owner", is_owner: false, role: "employee", permissions: ["orders", "returns"] };
const access = { storeId, ownerId: "owner", isOwner: false, role: "employee", permissions: ["orders", "returns"] };
const temporaryError = async () => ({ error: { message: "Failed to fetch" }, status: 503 });
const unexpected = async () => { assert.fail("fallback was not expected"); };

test("authenticated RPC returns exactly the employee's permissions", async () => {
  assert.deepEqual(await verifyStoreAccess(storeId, async () => ({ data: employee }), unexpected), { kind: "ready", access });
});

test("temporary access RPC failure recovers permissions from the authenticated store list", async () => {
  const result = await verifyStoreAccess(storeId, temporaryError, async () => ({
    data: [{ id: "other-shop", owner_id: "owner", is_owner: true, permissions: [] },
      { id: storeId, owner_id: "owner", is_owner: false, member_role: "employee", permissions: ["orders", "returns"] }],
  }));
  assert.deepEqual(result, { kind: "ready", access });
});

test("two temporary failures preserve the distinction from revoked access", async () => {
  assert.deepEqual(await verifyStoreAccess(storeId, temporaryError, temporaryError), { kind: "retrying" });
  assert.deepEqual(await verifyStoreAccess(storeId, async () => { throw Error("network"); }, temporaryError), { kind: "retrying" });
});

test("confirmed absent membership or authorization error does not restore cached permissions", async () => {
  let fallbackCalls = 0;
  const fallback = async () => { fallbackCalls++; return { data: [] }; };
  assert.deepEqual(await verifyStoreAccess(storeId, async () => ({ data: null }), fallback), { kind: "denied" });
  assert.deepEqual(await verifyStoreAccess(storeId, async () => ({ error: { code: "42501" }, status: 403 }), fallback), { kind: "denied" });
  assert.equal(fallbackCalls, 0);
  assert.deepEqual(await verifyStoreAccess(storeId, temporaryError, async () => ({ data: [{ id: "other-shop" }] })), { kind: "denied" });
});

test("cache never crosses user or store boundaries", () => {
  const previous = { userId: "employee", access };
  assert.deepEqual(previousAccessForScope(previous, "employee", storeId), access);
  assert.equal(previousAccessForScope(previous, "other-employee", storeId), null);
  assert.equal(previousAccessForScope(previous, "employee", "other-shop"), null);
});

test("confirmed permission or owner reduction invalidates previous data", () => {
  assert.equal(hasAccessReduction(access, { ...access, permissions: ["orders"] }), true);
  assert.equal(hasAccessReduction(access, { ...access, permissions: [...access.permissions, "stock"] }), false);
  assert.equal(hasAccessReduction({ ...access, isOwner: true }, access), true);
});

test("malformed or mismatched responses never grant permissions", async () => {
  assert.deepEqual(await verifyStoreAccess(storeId, async () => ({ data: { ...employee, store_id: "other-shop", is_owner: true } }), temporaryError), { kind: "retrying" });
  assert.deepEqual(await verifyStoreAccess(storeId, temporaryError, async () => ({ data: [{ id: storeId, owner_id: "owner", is_owner: "true", permissions: [] }] })), { kind: "retrying" });
});
