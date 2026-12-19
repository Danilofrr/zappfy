export type ReturnDatePreset = "all" | "today" | "yesterday" | "last7" | "last30" | "month" | "custom";
export type ReturnDateRange = { start: string; end: string };
type DatedReturn = { id: string; return_date: string; created_at?: string | null };

function localDateKey(date: Date): string {
  if (!Number.isFinite(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Treat date-only values as calendar dates and timestamps as the local date shown in the UI. */
export function returnDateKey(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return localDateKey(new Date(value));
}

export function formatReturnDate(value: string): string {
  const key = returnDateKey(value);
  return key ? key.split("-").reverse().join("/") : "—";
}

export function returnDateRange(
  preset: ReturnDatePreset,
  custom: ReturnDateRange,
  now = new Date(),
): ReturnDateRange {
  if (preset === "custom") return custom;
  if (preset === "all") return { start: "", end: "" };
  const today = localDateKey(now);
  const daysAgo = (days: number) => localDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));
  if (preset === "yesterday") {
    const yesterday = daysAgo(1);
    return { start: yesterday, end: yesterday };
  }
  if (preset === "last7") return { start: daysAgo(6), end: today };
  if (preset === "last30") return { start: daysAgo(29), end: today };
  if (preset === "month") return { start: localDateKey(new Date(now.getFullYear(), now.getMonth(), 1)), end: today };
  return { start: today, end: today };
}

export function filterReturnsByDate<T extends DatedReturn>(rows: readonly T[], range: ReturnDateRange): T[] {
  if (!range.start && !range.end) return [...rows];
  if (range.start && range.end && range.start > range.end) return [];
  return rows.filter((row) => {
    const key = returnDateKey(row.return_date);
    return !!key && (!range.start || key >= range.start) && (!range.end || key <= range.end);
  });
}

/** Latest return date first, then newest registration on that same day. */
export function sortReturnsNewestFirst<T extends DatedReturn>(rows: readonly T[]): T[] {
  const timestamp = (value?: string | null) => {
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? time : 0;
  };
  return [...rows].sort((a, b) =>
    returnDateKey(b.return_date).localeCompare(returnDateKey(a.return_date)) ||
    timestamp(b.created_at) - timestamp(a.created_at) ||
    timestamp(b.return_date) - timestamp(a.return_date) ||
    b.id.localeCompare(a.id)
  );
}
