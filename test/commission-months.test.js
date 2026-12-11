import assert from "node:assert/strict";
import test from "node:test";
import { currentMonthKey, monthCommission, monthOptions, soldMonth } from "../src/commission-months.js";

const now = new Date(2026, 11, 1);

test("Date Sold groups into a month and rejects unusable dates", () => {
  assert.equal(soldMonth("2026-03-02"), "2026-03");
  assert.equal(soldMonth(""), "");
  assert.equal(soldMonth("3/2/2026"), "");
  assert.equal(soldMonth("2026-13-01"), "");
  assert.equal(currentMonthKey(now), "2026-12");
});

test("the selector lists every month of the current year plus earlier months with data", () => {
  const options = monthOptions(
    [
      { date: "2026-03-02", totalComm: 30, company: "SWT" },
      { date: "2025-11-01", totalComm: 8, company: "SSG" },
      { date: "", totalComm: 4, company: "SWT" },
    ],
    now,
  );
  assert.deepEqual(
    options.map((option) => option.key),
    [
      "2026-12",
      "2026-11",
      "2026-10",
      "2026-09",
      "2026-08",
      "2026-07",
      "2026-06",
      "2026-05",
      "2026-04",
      "2026-03",
      "2026-02",
      "2026-01",
      "2025-11",
      "undated",
    ],
  );
  assert.equal(options[0].label, "December 2026");
  assert.equal(options.find((option) => option.key === "2026-01").label, "January 2026");
  assert.equal(options.at(-1).label, "No date sold");
  assert.equal(monthCommission([], [], "2026-06").approved, 0);
  assert.equal(monthCommission([], [], "2026-06").count, 0);

  const only2025 = monthOptions(
    [
      { date: "2026-03-02", totalComm: 30, company: "SWT" },
      { date: "2025-11-01", totalComm: 8, company: "SSG" },
      { date: "", totalComm: 4, company: "SWT" },
    ],
    now,
    [],
    "2025",
  );
  assert.equal(only2025.some((option) => option.key.startsWith("2026")), false);
  assert.equal(only2025[0].key, "2025-12");
  assert.equal(only2025.at(-1).key, "undated");
  assert.equal(only2025.some((option) => option.key === "2025-11"), true);
});

test("a month totals approved commission only and splits SWT and SSG", () => {
  const approved = [
    { date: "2026-03-02", totalComm: 30, company: "SWT", jobNo: "J-1", client: "Northwind Sample" },
    { date: "2026-03-18", totalComm: 10, company: "SSG", jobNo: "J-2", client: "Harbor Sample" },
    { date: "2026-04-01", totalComm: 99, company: "SWT", jobNo: "J-3", client: "Later Sample" },
    { date: "", totalComm: 4, company: "SWT", jobNo: "J-4", client: "Undated Sample" },
  ];
  const pending = [
    { date: "2026-03-09", totalComm: 7, company: "SWT" },
    { date: "2026-04-02", totalComm: 5, company: "SSG" },
  ];
  const march = monthCommission(approved, pending, "2026-03");
  assert.equal(march.count, 2);
  assert.equal(march.approved, 40);
  assert.equal(march.swt.approved, 30);
  assert.equal(march.swt.count, 1);
  assert.equal(march.ssg.approved, 10);
  assert.equal(march.pending, 7);
  assert.deepEqual(march.jobs.map((job) => job.jobNo), ["J-2", "J-1"]);

  const december = monthCommission(approved, pending, "2026-12");
  assert.equal(december.count, 0);
  assert.equal(december.approved, 0);
  assert.equal(december.pending, 0);

  const undated = monthCommission(approved, pending, "undated");
  assert.equal(undated.count, 1);
  assert.equal(undated.approved, 4);
  assert.equal(undated.jobs[0].client, "Undated Sample");
});
