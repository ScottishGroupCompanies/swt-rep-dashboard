import assert from "node:assert/strict";
import test from "node:test";
import { computeCommission } from "../src/commission.js";

const NICK = 0.07;

test("$1000 at 5% sold $1100 / $950 / $900 is $55 / $25 / $0", () => {
  const rate = 0.05;
  const list = 1000;

  const over = computeCommission(rate, 1100, list);
  assert.equal(over.status, "oversold");
  assert.equal(over.commissionBase, 1100);
  assert.equal(over.commission.toFixed(2), "55.00");

  const near = computeCommission(rate, 950, list);
  assert.equal(near.status, "undersold");
  assert.equal(near.commissionBase, null);
  assert.equal(near.commission.toFixed(2), "25.00");
  assert.equal(near.commission, rate * list - 0.5 * (list - 950));

  const floor = computeCommission(rate, 900, list);
  assert.equal(floor.status, "below_floor");
  assert.equal(floor.listVerified, true);
  assert.equal(floor.commissionBase, 0);
  assert.equal(floor.commission.toFixed(2), "0.00");
});

test("at list: commission is rate × charged", () => {
  const row = computeCommission(NICK, 500, 500);
  assert.equal(row.status, "ok");
  assert.equal(row.commissionBase, 500);
  assert.equal(row.commission.toFixed(2), "35.00");
});

test("exactly 90% of list is $0 even when the undersold formula would pay", () => {
  const atFloor = computeCommission(NICK, 900, 1000);
  assert.equal(atFloor.status, "below_floor");
  assert.equal(atFloor.commission, 0);

  const justAbove = computeCommission(NICK, 901, 1000);
  assert.equal(justAbove.status, "undersold");
  assert.equal(justAbove.commission.toFixed(2), "20.50");
});

test("no list: commission is rate × charged and list is not verified", () => {
  for (const listPrice of [null, undefined]) {
    const row = computeCommission(NICK, 400, listPrice);
    assert.equal(row.status, "list_not_verified");
    assert.equal(row.listVerified, false);
    assert.equal(row.listPrice, null);
    assert.equal(row.difference, null);
    assert.equal(row.commissionBase, 400);
    assert.equal(row.commission.toFixed(2), "28.00");
  }
});

test("commission clamps at $0", () => {
  const negativeSale = computeCommission(NICK, -420, null);
  assert.equal(negativeSale.status, "list_not_verified");
  assert.equal(negativeSale.commission, 0);

  const penaltyExceedsRate = computeCommission(0.04, 910, 1000);
  assert.equal(penaltyExceedsRate.status, "undersold");
  assert.equal(penaltyExceedsRate.commission, 0);
});

test("manager approval pays the rate on the commissionable amount under the floor", () => {
  const approved = computeCommission(0.05, 900, 1000, { managerApproved: true });
  assert.equal(approved.status, "manager_approved");
  assert.equal(approved.commission.toFixed(2), "45.00");

  const near = computeCommission(0.05, 950, 1000, { managerApproved: true });
  assert.equal(near.commission.toFixed(2), "47.50");
});

test("a card payment over $10,000 deducts 2.9% after the tier", () => {
  const card = computeCommission(0.15, 20000, 20000, { paidByCard: true });
  assert.equal(card.creditCardFee, 580);
  assert.equal(card.commission.toFixed(2), "2913.00");
  assert.equal(card.status, "ok");

  const small = computeCommission(0.15, 10000, 10000, { paidByCard: true });
  assert.equal(small.creditCardFee, 0);
  assert.equal(small.commission.toFixed(2), "1500.00");
});

test("invalid charged amount is flagged for review", () => {
  const row = computeCommission(NICK, null, 500);
  assert.equal(row.status, "needs_review");
  assert.equal(row.commission, null);
  assert.equal(row.listVerified, false);
});
