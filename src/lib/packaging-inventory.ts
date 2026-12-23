export type PackagingMode = "per_order" | "per_unit";
export function packagingRestock(stock: number, minimum: number, used: number, createdAt: string, now = Date.now()) {
  const days = Math.max(1, Math.min(30, Math.ceil((now - new Date(createdAt).getTime()) / 86400000)));
  const daily = days >= 3 && used > 0 ? used / days : 0;
  const target = Math.max(minimum, Math.ceil(daily * 30));
  return {
    low: stock <= minimum,
    daysRemaining: daily > 0 ? Math.floor(Math.max(stock, 0) / daily) : null,
    suggested: Math.max(0, target - stock),
    hasHistory: daily > 0,
  };
}
export function validPackagingQuantity(value: string, min = 0, max = 10000000) {
  if (!/^\d+$/.test(value.trim())) return false;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= min && n <= max;
}
