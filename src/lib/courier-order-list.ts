import { allProductsConfirmed, productChecklistProgress, type CourierProductLine } from "./courier-product-checklist";

/** Key by the delivery ID, not its index: a refreshed or reordered list must
 * never open the details of another customer's delivery. */
export function toggleCourierOrder(expandedId: string | null, selectedId: string): string | null {
  return expandedId === selectedId ? null : selectedId;
}

/** Compact cards do not duplicate product rows or mislabel partial checks.
 * Full quantities, exact variants and the checklist remain in expanded details. */
export function compactCourierProductSummary(
  lines: readonly CourierProductLine[],
  confirmed: readonly string[],
  requiresCheck: boolean,
): { label: string; complete: boolean } {
  const progress = productChecklistProgress(lines, confirmed);
  if (!lines.length) return { label: "Sem itens", complete: false };
  const complete = requiresCheck && allProductsConfirmed(lines, confirmed);
  const total = progress.knownQuantities ? progress.total : lines.length;
  const format = (number: number) => number.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  const unit = progress.knownQuantities ? "un." : (total === 1 ? "item" : "itens");
  if (requiresCheck && !complete) {
    const checked = progress.knownQuantities ? progress.checked : progress.checkedLines;
    return { label: `${format(checked)}/${format(total)} ${unit} confer.`, complete: false };
  }
  return { label: `${format(total)} ${unit}${complete ? " · Conferido" : ""}`, complete };
}
