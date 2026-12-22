import { describe, expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { createNavigationCheckCache, operationalScopeKey } from "../src/lib/navigation-check-cache";

describe("workspace navigation", () => {
  test("deduplicates concurrent checks and reuses only a short-lived result", async () => {
    let now = 0, calls = 0;
    const cache = createNavigationCheckCache<number>(10_000, () => now);
    const load = async () => ++calls;
    expect(await Promise.all([cache.read("token-a", load), cache.read("token-a", load)])).toEqual([1, 1]);
    now = 9999;
    expect(await cache.read("token-a", load)).toBe(1);
    now = 10000;
    expect(await cache.read("token-a", load)).toBe(2);
    expect(await cache.read("token-b", load)).toBe(3);
    cache.clear();
    expect(await cache.read("token-b", load)).toBe(4);
  });

  test("never caches failed or incomplete authorization checks", async () => {
    const cache = createNavigationCheckCache<number>(10_000);
    await expect(cache.read("a", async () => { throw new Error("network"); })).rejects.toThrow("network");
    let calls = 0;
    const load = async () => ++calls;
    expect(await cache.read("a", load, () => false)).toBe(1);
    expect(await cache.read("a", load)).toBe(2);
    expect(await cache.read("a", load)).toBe(2);
  });

  test("an old response cannot repopulate a cache cleared during a store change", async () => {
    const cache = createNavigationCheckCache<number>(10_000);
    let finish!: (value: number) => void;
    const old = cache.read("a", () => new Promise<number>(resolve => { finish = resolve; }));
    await Promise.resolve();
    cache.clear();
    expect(await cache.read("a", async () => 2)).toBe(2);
    finish(1);
    expect(await old).toBe(1);
    expect(await cache.read("a", async () => 3)).toBe(2);
  });

  test("operation cache keeps data separated by user, store, role and permissions", async () => {
    const client = new QueryClient();
    const scope = operationalScopeKey("alice", "store-a", false, ["orders", "couriers"]);
    const courierKey = [...scope, "couriers"];
    let reads = 0;
    const query = { queryKey: courierKey, queryFn: async () => [++reads], staleTime: 20_000 };
    expect(await Promise.all([client.fetchQuery(query), client.fetchQuery(query)])).toEqual([[1], [1]]);
    expect(client.getQueryData([...operationalScopeKey("alice", "store-a", false, ["couriers", "orders"]), "couriers"])).toEqual([1]);
    expect(client.getQueryData([...operationalScopeKey("bob", "store-a", false, ["orders", "couriers"]), "couriers"])).toBeUndefined();
    expect(client.getQueryData([...operationalScopeKey("alice", "store-b", false, ["orders", "couriers"]), "couriers"])).toBeUndefined();
    expect(client.getQueryData([...operationalScopeKey("alice", "store-a", false, ["orders"]), "couriers"])).toBeUndefined();
    expect(client.getQueryData([...operationalScopeKey("alice", "store-a", true, []), "couriers"])).toBeUndefined();
    client.removeQueries({ queryKey: ["operational"] });
    expect(client.getQueryData(courierKey)).toBeUndefined();
    client.clear();
  });
});
