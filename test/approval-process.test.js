import assert from "node:assert/strict";
import { test } from "node:test";
import {
  APPROVAL_PROCESS_START,
  COMMISSION_VIEW_START,
  approvalProcessAllowed,
  approvalProcessOpen,
  commissionViewAllowed,
  commissionViewOpen,
} from "../src/approval-process.js";
import { renderAccountingPage } from "../src/accounting-page.js";

test("approval and commission views stay closed until January 1, 2027 Denver time", () => {
  assert.equal(APPROVAL_PROCESS_START, "2027-01-01T00:00:00-07:00");
  assert.equal(COMMISSION_VIEW_START, APPROVAL_PROCESS_START);
  assert.equal(approvalProcessOpen(new Date("2026-12-31T23:59:59-07:00")), false);
  assert.equal(commissionViewOpen(new Date("2026-12-31T23:59:59-07:00")), false);
  assert.equal(approvalProcessOpen(new Date("2027-01-01T00:00:00-07:00")), true);
  assert.equal(commissionViewOpen(new Date("2027-01-01T00:00:00-07:00")), true);
});

test("only Jenny's admin demo can use approval while it is closed", () => {
  const before = new Date("2026-12-22T12:00:00-07:00");
  const jenny = { role: "admin", name: "Jenny", demoRep: "Jenny" };
  assert.equal(approvalProcessAllowed(jenny, "demo", before), true);
  assert.equal(approvalProcessAllowed(jenny, "", before), false);
  assert.equal(approvalProcessAllowed({ role: "admin", name: "Admin" }, "demo", before), false);
  assert.equal(approvalProcessAllowed({ role: "rep", name: "Jenny", rep: "Jenny" }, "demo", before), false);
  assert.equal(commissionViewAllowed({ role: "rep", rep: "Ada Example", name: "Ada" }, before), false);
  assert.equal(commissionViewAllowed({ role: "admin", name: "Jordan" }, before), true);
  assert.equal(commissionViewAllowed({ role: "admin", name: "Katie" }, before), true);
  assert.equal(commissionViewAllowed({ role: "accounting", name: "Books" }, before), true);
  assert.equal(approvalProcessAllowed({ role: "accounting", name: "Books" }, "", before), false);
  assert.equal(approvalProcessAllowed({ role: "accounting", name: "Books" }, "demo", before), false);
  assert.equal(commissionViewAllowed({ role: "rep", rep: "Jenny", name: "Jenny" }, before), true);
  assert.equal(commissionViewAllowed(jenny, before), true);
});

test("accounting hides approval stages and the public rate list", () => {
  const html = renderAccountingPage({
    tab: "jobs",
    approvalProcess: false,
    company: "all",
    rep: "all",
    status: "all",
    q: "",
    list: { count: 0, jobs: [], approvalProcess: false, stages: [{ id: "validate", label: "Validate & send" }], stageCounts: { validate: 1 } },
  });
  assert.equal(html.includes("Validate &amp; send"), false);
  assert.equal(html.includes("Dana 7%"), false);
  assert.equal(html.includes("Amy 5%"), false);
  assert.equal(html.includes("SWT rates"), false);
});
