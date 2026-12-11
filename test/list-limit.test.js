import assert from "node:assert/strict";
import test from "node:test";
import { renderCommissionPage } from "../src/commission-page.js";
import {
  applyListAction,
  isSectionOpen,
  listFooter,
  readListVisible,
  resetListLimit,
  resetListLimits,
  setSectionOpen,
} from "../src/dashboard.js";

function approvedRow(index, date, status) {
  return {
    company: "SWT",
    year: "2026",
    jobNo: `J-${index}`,
    client: `Client ${index}`,
    date: "2026-03-02",
    jobTotal: 100,
    totalComm: 10,
    firstCommission: 10,
    firstPaidDate: date,
    firstStatus: status,
    firstPaid: status === "paid",
    secondCommission: 0,
    secondPaidDate: null,
    secondStatus: "unpaid",
    secondPaid: false,
    validated: true,
    notes: "",
  };
}

function pendingRow(index) {
  return {
    company: "SWT",
    year: "2026",
    jobNo: `P-${index}`,
    client: `Queue ${index}`,
    date: "2026-04-04",
    jobTotal: 50,
    totalComm: 5,
    validated: false,
  };
}

function pageFor({ approved = [], pending = [], scope = "rep", reps = null, month = "2026-03" } = {}) {
  const swt = reps ? { rows: [], reps } : { rows: approved, reps: [] };
  return renderCommissionPage(
    {
      status: "ready",
      scope,
      swt,
      ssg: { rows: [], reps: [] },
      pending: {
        count: pending.length,
        totalComm: pending.length * 5,
        jobTotal: pending.length * 50,
        rows: pending,
      },
    },
    { year: "all", month, now: new Date(2026, 11, 11) },
  );
}

test("footer shows the compact status and steps by 25", () => {
  resetListLimits();
  const html = listFooter({ id: "sales-jobs", total: 395, limit: 15, noun: "jobs" });
  assert.match(html, /Showing 15 of 395 jobs/);
  assert.match(html, /Show 25 more/);
  assert.match(html, /Show all \(395\)/);
  assert.equal(html.includes("Show less"), false);
  assert.equal(readListVisible("sales-jobs", 395, 15), 15);
});

test("show remaining replaces show 25 more when one step would finish the list", () => {
  resetListLimits();
  const atStep = listFooter({ id: "edge", total: 40, limit: 15, noun: "rows" });
  assert.match(atStep, /Show remaining 25/);
  assert.equal(atStep.includes("Show all"), false);

  resetListLimits();
  const over = listFooter({ id: "edge2", total: 41, limit: 15, noun: "rows" });
  assert.match(over, /Show 25 more/);
  assert.match(over, /Show all \(41\)/);
});

test("show less returns to the compact limit and a short list has no footer", () => {
  resetListLimits();
  applyListAction("sales-jobs", "more", 50, 15, 25);
  assert.equal(readListVisible("sales-jobs", 50, 15), 40);
  let html = listFooter({ id: "sales-jobs", total: 50, limit: 15, noun: "jobs" });
  assert.match(html, /Showing 40 of 50 jobs/);
  assert.match(html, /Show remaining 10/);
  assert.match(html, /Show less/);
  assert.equal(html.includes("Show all"), false);

  applyListAction("sales-jobs", "less", 50, 15, 25);
  assert.equal(readListVisible("sales-jobs", 50, 15), 15);
  applyListAction("sales-jobs", "all", 395, 15, 25);
  resetListLimit("sales-jobs");
  assert.equal(readListVisible("sales-jobs", 395, 15), 15);
  assert.equal(listFooter({ id: "short", total: 15, limit: 15, noun: "jobs" }), "");
  assert.equal(listFooter({ id: "shorter", total: 3, limit: 10, noun: "rows" }), "");
});

test("upcoming and past paydays use their own controls", () => {
  resetListLimits();
  const past = listFooter({ id: "payout-past", total: 8, limit: 3, noun: "paydays", mode: "older" });
  assert.match(past, /Showing 3 of 8 paydays/);
  assert.match(past, /Show older paydays \(5 more\)/);
  assert.equal(past.includes("Show less"), false);

  const upcoming = listFooter({ id: "payout-upcoming", total: 7, limit: 5, noun: "paydays", mode: "more" });
  assert.match(upcoming, /Showing 5 of 7 paydays/);
  assert.match(upcoming, />Show more</);
  assert.equal(upcoming.includes("Show 25 more"), false);

  applyListAction("payout-upcoming", "all", 7, 5, 25);
  const open = listFooter({ id: "payout-upcoming", total: 7, limit: 5, noun: "paydays", mode: "more" });
  assert.match(open, /Showing 7 of 7 paydays/);
  assert.match(open, /Show less/);
  assert.equal(open.includes(">Show more<"), false);
});

test("pending stays open through 10 rows and collapses above that", () => {
  resetListLimits();
  assert.equal(isSectionOpen("pending", 0), true);
  assert.equal(isSectionOpen("pending", 3), true);
  assert.equal(isSectionOpen("pending", 5), true);
  assert.equal(isSectionOpen("pending", 10), true);
  assert.equal(isSectionOpen("pending", 11), false);
  assert.equal(isSectionOpen("pending", 395), false);
  setSectionOpen("pending", true);
  assert.equal(isSectionOpen("pending", 395), true);
  resetListLimits();
  assert.equal(isSectionOpen("pending", 395), false);
});

test("a short pending queue stays open and a long one stays collapsed until opened", () => {
  resetListLimits();
  const demo = pageFor({ pending: [1, 2, 3].map(pendingRow) });
  assert.match(demo.html, /Pending admin approval \(3\)/);
  assert.match(demo.html, /aria-expanded="true"/);
  assert.match(demo.html, />Queue 1</);
  assert.match(demo.html, />Queue 3</);
  assert.equal(demo.html.includes("Showing 3 of 3"), false);

  resetListLimits();
  const mid = pageFor({ pending: Array.from({ length: 8 }, (_, index) => pendingRow(index + 1)) });
  assert.match(mid.html, /aria-expanded="true"/);
  assert.match(mid.html, />Queue 8</);
  assert.equal(mid.html.includes("Show 25 more"), false);

  resetListLimits();
  const closed = pageFor({ pending: Array.from({ length: 12 }, (_, index) => pendingRow(index + 1)) });
  assert.match(closed.html, /Pending admin approval \(12\)/);
  assert.match(closed.html, /aria-expanded="false"/);
  assert.match(closed.html, />Show</);
  assert.equal(closed.html.includes(">Queue 1<"), false);

  setSectionOpen("pending", true);
  const opened = pageFor({ pending: Array.from({ length: 12 }, (_, index) => pendingRow(index + 1)) });
  assert.match(opened.html, /Showing 10 of 12 rows/);
  assert.match(opened.html, /Show remaining 2/);
  assert.match(opened.html, />Queue 1</);
  assert.equal(opened.html.includes(">Queue 12<"), false);
});

test("approved rows and paydays render only the compact window", () => {
  resetListLimits();
  const pastDates = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01"];
  const futureDates = ["2026-12-20", "2026-12-27", "2027-01-03", "2027-01-10", "2027-01-17", "2027-01-24"];
  const approved = [
    ...pastDates.map((date, index) => approvedRow(index + 1, date, "paid")),
    ...futureDates.map((date, index) => approvedRow(index + 7, date, "scheduled")),
  ];
  const page = pageFor({ approved });
  assert.match(page.html, /Showing 10 of 12 rows/);
  assert.match(page.html, /Show remaining 2/);
  const upcoming = page.html.split('data-list-root="payout-upcoming"')[1].split('data-list-root="payout-past"')[0];
  const past = page.html.split('data-list-root="payout-past"')[1].split("<h2>Scottish Window Tinting")[0];
  assert.equal((upcoming.match(/class="payday upcoming"/g) || []).length, 5);
  assert.match(upcoming, />Show more</);
  assert.equal(upcoming.includes("01/24/2027"), false);
  assert.match(upcoming, /12\/20\/2026/);
  assert.equal((past.match(/class="payday past"/g) || []).length, 3);
  assert.match(past, /Show older paydays \(3 more\)/);
  assert.match(past, /06\/01\/2026/);
  assert.equal(past.includes("01/01/2026"), false);

  applyListAction("payout-upcoming", "all", 6, 5, 25);
  applyListAction("payout-past", "all", 6, 3, 25);
  const expanded = pageFor({ approved });
  const upcomingAll = expanded.html.split('data-list-root="payout-upcoming"')[1].split('data-list-root="payout-past"')[0];
  const pastAll = expanded.html.split('data-list-root="payout-past"')[1].split("<h2>Scottish Window Tinting")[0];
  assert.equal((upcomingAll.match(/class="payday upcoming"/g) || []).length, 6);
  assert.match(upcomingAll, /01\/24\/2027/);
  assert.match(upcomingAll, /Show less/);
  assert.equal((pastAll.match(/class="payday past"/g) || []).length, 6);
  assert.match(pastAll, /01\/01\/2026/);
  assert.match(pastAll, /Show less/);
});

test("each rep approved table keeps its own compact window", () => {
  resetListLimits();
  const reps = ["Ada", "Ben"].map((name) => ({
    name,
    rows: Array.from({ length: 12 }, (_, index) => ({
      ...approvedRow(index + 1, null, "unpaid"),
      name,
      jobNo: `${name}-${index + 1}`,
      client: `${name} ${index + 1}`,
      firstCommission: 0,
      totalComm: 0,
    })),
  }));
  const page = pageFor({ scope: "all", reps, month: "2026-01" });
  assert.equal((page.html.match(/Showing 10 of 12 rows/g) || []).length, 2);
  assert.match(page.html, />Ada-1</);
  assert.equal(page.html.includes(">Ada-12<"), false);
  assert.match(page.html, />Ben-10</);
  assert.equal(page.html.includes(">Ben-12<"), false);
});
