/**
 * SWT commission engine (owner policy).
 * The charged amount is the commissionable amount: window film, removal,
 * C-Bond, and labor, minus discounts. The 4% fee, attachments, travel, and
 * lifts are not part of that amount. Commission is never negative.
 *
 * charged >= list              → rate × charged
 * undersold by less than 10%   → rate × list − 0.5 × (list − charged)
 * charged <= 90% of list       → $0 unless managerApproved, then rate × charged
 * manager approval under list  → rate × charged (no floor, no half-shortfall)
 * no list                      → rate × charged, list not verified
 *
 * A credit-card job whose commissionable amount is over $10,000 deducts 2.9%
 * after the tier is chosen. The fee cannot move the job into another tier.
 * At or above list, and on a manager-approved job, commission is
 * rate × (charged − fee). Undersold by less than 10% with no approval is
 * U − rate × fee, and it does not go below $0.
 *
 * $1,000 list at 5%: sold $1,100 → $55; sold $950 → $25; sold $900 → $0.
 * The same $900 with manager approval pays $45. $20,000 on a card at 15% pays $2,913.
 */
const cents = (n) => Math.round(Number(n) * 100);
const dollars = (c) => c / 100;
const CARD_FEE_RATE = 0.029;
const CARD_FEE_FLOOR_CENTS = 1_000_000;

function clampCents(rawCents) {
  return Math.max(0, Math.round(rawCents));
}

function withCardFee(result, rate, chargedCents, paidByCard) {
  const before = result.commission;
  const shared = {
    ...result,
    managerApproved: Boolean(result.managerApproved),
    paidByCard: Boolean(paidByCard),
    creditCardFee: 0,
    commissionBeforeCreditCard: before,
    cardFeeApplied: false,
  };
  if (!paidByCard || chargedCents <= CARD_FEE_FLOOR_CENTS || before == null) return shared;
  const feeCents = Math.round(chargedCents * CARD_FEE_RATE);
  const fee = dollars(feeCents);
  let nextCents = 0;
  if (result.status === "below_floor") nextCents = 0;
  else if (result.status === "undersold") nextCents = Math.max(0, cents(before) - Math.round(rate * feeCents));
  else nextCents = clampCents(rate * (chargedCents - feeCents));
  return {
    ...shared,
    creditCardFee: fee,
    commission: dollars(nextCents),
    cardFeeApplied: true,
  };
}

export function computeCommission(rate, charged, listPrice, options = {}) {
  const managerApproved = options.managerApproved === true;
  const paidByCard = options.paidByCard === true;
  if (charged === null || charged === undefined || Number.isNaN(Number(charged))) {
    return withCardFee({
      listPrice: listPrice ?? null,
      charged: null,
      difference: null,
      commissionBase: null,
      commission: null,
      rate,
      status: "needs_review",
      listVerified: false,
      reason: "invalid charged",
      managerApproved,
    }, rate, 0, false);
  }

  const chargedCents = cents(charged);
  const ch = dollars(chargedCents);
  const listVerified = listPrice !== null && listPrice !== undefined && !Number.isNaN(Number(listPrice));

  if (!listVerified) {
    return withCardFee({
      listPrice: null,
      charged: ch,
      difference: null,
      commissionBase: ch,
      commission: dollars(clampCents(rate * chargedCents)),
      rate,
      status: "list_not_verified",
      listVerified: false,
      reason: "list not verified — used charged as base",
      managerApproved,
    }, rate, chargedCents, paidByCard);
  }

  const listCents = cents(listPrice);
  const list = dollars(listCents);
  const difference = dollars(chargedCents - listCents);
  const shared = {
    listPrice: list,
    charged: ch,
    difference,
    rate,
    listVerified: true,
    managerApproved,
  };

  if (chargedCents >= listCents) {
    return withCardFee({
      ...shared,
      commissionBase: ch,
      commission: dollars(clampCents(rate * chargedCents)),
      status: Math.abs(difference) < 0.01 ? "ok" : "oversold",
      reason: null,
    }, rate, chargedCents, paidByCard);
  }

  if (managerApproved) {
    return withCardFee({
      ...shared,
      commissionBase: ch,
      commission: dollars(clampCents(rate * chargedCents)),
      status: "manager_approved",
      reason: null,
    }, rate, chargedCents, paidByCard);
  }

  // charged <= 90% of list. Integer compare avoids binary float on the boundary.
  if (chargedCents * 10 <= listCents * 9) {
    return withCardFee({
      ...shared,
      commissionBase: 0,
      commission: 0,
      status: "below_floor",
      reason: "charged at or below 90% of list",
    }, rate, chargedCents, paidByCard);
  }

  const shortfallCents = listCents - chargedCents;
  return withCardFee({
    ...shared,
    commissionBase: null,
    commission: dollars(clampCents(rate * listCents - 0.5 * shortfallCents)),
    status: "undersold",
    reason: null,
  }, rate, chargedCents, paidByCard);
}
