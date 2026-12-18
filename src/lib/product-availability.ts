export type StockProduct = { id: string; stock: number; name: string };
export type CartStockLine = { productId: string; qty: number };

/** Shared by the inventory list and checkout; stock is supplied by their existing data sources. */
export function hasAvailableStock(product: { stock: number }): boolean {
  return Number.isFinite(product.stock) && product.stock > 0;
}

/** Validate the total requested quantity per product, including repeated cart lines. */
export function validateCartStock(items: readonly CartStockLine[], products: readonly StockProduct[]): string | null {
  const quantities = new Map<string, number>();
  const byId = new Map(products.map((p) => [p.id, p]));
  for (const item of items) {
    if (!Number.isSafeInteger(item.qty) || item.qty < 1) return "Quantidade inválida.";
    const product = byId.get(item.productId);
    if (!product || !hasAvailableStock(product)) return "Produto indisponível — revise seu pedido.";
    const qty = (quantities.get(item.productId) ?? 0) + item.qty;
    if (qty > product.stock) return `Estoque insuficiente para ${product.name}.`;
    quantities.set(item.productId, qty);
  }
  return null;
}
