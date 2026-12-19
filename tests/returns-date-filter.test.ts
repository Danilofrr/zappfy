import assert from "node:assert/strict";
import test from "node:test";
import { filterReturnsByDate, formatReturnDate, returnDateRange, sortReturnsNewestFirst } from "../src/lib/returns-date-filter.ts";

const rows = [
  { id: "z", name: "Zélia", return_date: "2026-12-19", created_at: "2026-12-19T09:00:00Z" },
  { id: "a", name: "Ana", return_date: "2026-12-19", created_at: "2026-12-19T12:00:00Z" },
  { id: "b", name: "Bruno", return_date: "2026-12-18", created_at: "2026-12-19T15:00:00Z" },
  { id: "c", name: "Carlos", return_date: "2026-12-20", created_at: "2026-12-19T08:00:00Z" },
];

test("orders by return day, with most recently registered first when dates match", () => {
  assert.deepEqual(sortReturnsNewestFirst(rows).map((row) => row.id), ["c", "a", "z", "b"]);
  assert.deepEqual(rows.map((row) => row.id), ["z", "a", "b", "c"], "original list remains intact");
});

test("custom range includes both start and end dates, supports an open bound, and excludes reversed ranges", () => {
  assert.deepEqual(filterReturnsByDate(rows, { start: "2026-12-18", end: "2026-12-19" }).map((row) => row.id), ["z", "a", "b"]);
  assert.deepEqual(filterReturnsByDate(rows, { start: "", end: "2026-12-18" }).map((row) => row.id), ["b"]);
  assert.equal(filterReturnsByDate(rows, { start: "2026-12-20", end: "2026-12-19" }).length, 0);
});

test("presets cover inclusive local calendar days and a date-only value never shifts to the previous day", () => {
  const now = new Date(2026, 11, 19, 10);
  const empty = { start: "", end: "" };
  assert.deepEqual(returnDateRange("today", empty, now), { start: "2026-12-19", end: "2026-12-19" });
  assert.deepEqual(returnDateRange("yesterday", empty, now), { start: "2026-12-18", end: "2026-12-18" });
  assert.deepEqual(returnDateRange("last7", empty, now), { start: "2026-12-13", end: "2026-12-19" });
  assert.deepEqual(returnDateRange("last30", empty, now), { start: "2026-11-20", end: "2026-12-19" });
  assert.deepEqual(returnDateRange("month", empty, now), { start: "2026-12-01", end: "2026-12-19" });
  assert.equal(formatReturnDate("2026-12-19"), "19/12/2026");
});

test("two timestamps on the same local day use registration time rather than scheduled time", () => {
  const early = new Date(2026, 11, 19, 8).toISOString();
  const late = new Date(2026, 11, 19, 18).toISOString();
  const sameDay = [
    { id: "old", return_date: late, created_at: early },
    { id: "new", return_date: early, created_at: late },
  ];
  assert.deepEqual(sortReturnsNewestFirst(sameDay).map((row) => row.id), ["new", "old"]);
  assert.equal(filterReturnsByDate(sameDay, { start: "2026-12-19", end: "2026-12-19" }).length, 2);
});
