import assert from "node:assert/strict";
import test from "node:test";
import { hasAvailableStock, validateCartStock } from "../src/lib/product-availability.ts";

test("stock tabs separate available and sold-out variants", () => {
  const products = [{ id: "black", stock: 3 }, { id: "purple", stock: 0 }, { id: "white", stock: -1 }];
  assert.deepEqual(products.filter(hasAvailableStock).map((p) => p.id), ["black"]);
  assert.deepEqual(products.filter((p) => !hasAvailableStock(p)).map((p) => p.id), ["purple", "white"]);
  products[1].stock = 2;
  assert.deepEqual(products.filter(hasAvailableStock).map((p) => p.id), ["black", "purple"]);
  products[0].stock = 0;
  assert.deepEqual(products.filter(hasAvailableStock).map((p) => p.id), ["purple"]);
});

test("checkout rejects unavailable variants and invalid quantities", () => {
  const products = [{ id: "black", name: "Preto", stock: 3 }, { id: "purple", name: "Roxo", stock: 0 }];
  assert.equal(validateCartStock([{ productId: "black", qty: 3 }], products), null);
  assert.match(validateCartStock([{ productId: "purple", qty: 1 }], products) ?? "", /indisponível/);
  assert.match(validateCartStock([{ productId: "missing", qty: 1 }], products) ?? "", /indisponível/);
  assert.match(validateCartStock([{ productId: "black", qty: 1.5 }], products) ?? "", /Quantidade inválida/);
  assert.match(validateCartStock([{ productId: "black", qty: 4 }], products) ?? "", /Estoque insuficiente/);
  assert.match(validateCartStock([{ productId: "black", qty: 2 }, { productId: "black", qty: 2 }], products) ?? "", /Estoque insuficiente/);
});
