/**
 * Accounting view. Reads commission rows and an optional SWT calculator job.
 * Edits stay in this module's override object. Nothing here writes to Zoho.
 */
import { createHash } from "node:crypto";
import { attachApprovalResponses, latestAdminMark, sendIsCurrent } from "./approval.js";
import { isJennyName } from "./approved-commissions.js";
import { computeCommission } from "./commission.js";
import { denverToday } from "./payouts.js";

export const PERIOD_ANCHOR = "2026-09-21";
const PERIOD_DAYS = 14;

const HEADER_KEYS = ["customer", "estimateDate", "installDate", "designer", "location", "manufacturer", "warranty", "zoho"];
const LINE_KEYS = [
  "room",
  "exposure",
  "frame",
  "pane",
  "film",
  "itemName",
  "description",
  "width",
  "height",
  "qty",
  "sqft",
  "sellPerSf",
  "price",
  "listPrice",
  "pricingGroup",
  "flags",
  "kind",
];
const NUMBER_LINE_KEYS = new Set(["sqft", "price", "listPrice", "qty", "width", "height", "sellPerSf"]);
const MONEY_KEYS = [
  "filmTotal",
  "attachment",
  "other",
  "cBond",
  "subtotal",
  "fee",
  "totalCost",
  "deposit",
  "balanceDue",
  "charged",
  "list",
  "commission",
  "difference",
  "commissionOnSale",
  "commissionOverUnder",
];
const KINDS = new Set(["film", "removal", "cbond", "attachment", "other", "fee", "discount"]);

function norm(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function clip(value, max) {
  return String(value ?? "").replace(/\u00a0/g, " ").trim().slice(0, max);
}

export function round2(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

function num(value) {
  if (value == null || value === "") return 0;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

function dollars(cents) {
  return round2((Number(cents) || 0) / 100);
}

export function canSeeAccounting(role) {
  return role === "admin" || role === "accounting";
}

export function swtRate(rep) {
  const name = norm(rep);
  if (/^dana\b/.test(name)) return 0.07;
  if (/^amy\b/.test(name)) return 0.05;
  if (/^(blake|scott|john)\b/.test(name)) return 0.15;
  return null;
}

export function accountingJobId(row) {
  const job = norm(row.job_no);
  const zoho = norm(row.zoho);
  const identity = job
    ? [row.company, norm(row.rep), job]
    : zoho
      ? [row.company, norm(row.rep), zoho]
      : [row.company, norm(row.rep), norm(row.client), row.date_sold || "", row.year || ""];
  return createHash("sha256").update(identity.join("|")).digest("hex").slice(0, 20);
}

export function commissionRows(store) {
  if (!store || store.unavailable || !Array.isArray(store.reps)) return [];
  const rows = [];
  for (const entry of store.reps) {
    if (!entry?.rep || !Array.isArray(entry.rows)) continue;
    for (const row of entry.rows) {
      if (row?.company !== "SWT" && row?.company !== "SSG") continue;
      rows.push({ ...row, rep: entry.rep });
    }
  }
  return rows;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

/** A Pay Period cell: 12.14–12.27, 12/14-12/27, or a single date. */
export function periodFromPayCell(value, yearHint) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const range = text.replace(/[–—]/g, "-").match(/(\d{1,2})[./](\d{1,2})\s*-\s*(\d{1,2})[./](\d{1,2})/);
  if (range && Number(range[1]) <= 12 && Number(range[3]) <= 12) {
    const label = `${pad2(range[1])}.${pad2(range[2])}–${pad2(range[3])}.${pad2(range[4])}`;
    const year = Number(String(yearHint || "").slice(0, 4)) || 2026;
    for (let index = -40; index <= 80; index += 1) {
      const start = new Date(Date.UTC(2026, 8, 21) + index * PERIOD_DAYS * 86400000);
      const period = periodForDate(start.toISOString().slice(0, 10));
      if (!period || periodLabel(period) !== label) continue;
      if (period.start.startsWith(String(year)) || period.end.startsWith(String(year))) return period;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return periodForDate(text.slice(0, 10));
  const slash = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slash) {
    const year = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return periodForDate(`${year}-${pad2(slash[1])}-${pad2(slash[2])}`);
  }
  return null;
}

/**
 * Payroll date for an admin-approved row.
 * Pay Period column first, then 1st Pd Date / the first Comm Paid date,
 * then 2nd Pd Date. Anything else is computed from the sale date and marked
 * period not set on sheet.
 */
export function payrollDate(row) {
  const year = row?.year || row?.date_sold || "";
  const explicit = periodFromPayCell(row?.pay_period, year);
  if (explicit) return { date: explicit.start, source: "pay_period", onSheet: true };
  if (row?.first_paid_date) return { date: row.first_paid_date, source: "paid", onSheet: true };
  if (row?.second_paid_date) return { date: row.second_paid_date, source: "paid", onSheet: true };
  if (row?.third_paid_date) return { date: row.third_paid_date, source: "paid", onSheet: true };
  if (row?.date_sold) return { date: row.date_sold, source: "computed", onSheet: false };
  return { date: "", source: "missing", onSheet: false };
}

function utcDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (date.getUTCFullYear() !== Number(match[1]) || date.getUTCMonth() !== Number(match[2]) - 1 || date.getUTCDate() !== Number(match[3])) {
    return null;
  }
  return date;
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function periodForDate(iso) {
  const day = utcDate(iso);
  const anchor = utcDate(PERIOD_ANCHOR);
  if (!day || !anchor) return null;
  const diff = Math.floor((day.getTime() - anchor.getTime()) / 86400000);
  const index = Math.floor(diff / PERIOD_DAYS);
  const start = new Date(anchor.getTime() + index * PERIOD_DAYS * 86400000);
  const end = new Date(start.getTime() + (PERIOD_DAYS - 1) * 86400000);
  return { id: isoDate(start), start: isoDate(start), end: isoDate(end), index };
}

export function shiftPeriod(period, delta) {
  const start = utcDate(period?.start || period?.id);
  if (!start) return null;
  const next = new Date(start.getTime() + Number(delta || 0) * PERIOD_DAYS * 86400000);
  return periodForDate(isoDate(next));
}

export function currentPeriod(now = new Date()) {
  return periodForDate(denverToday(now));
}

export function periodLabel(period) {
  if (!period?.start || !period?.end) return "";
  const short = (iso) => {
    const [, month, day] = iso.split("-");
    return `${month}.${day}`;
  };
  return `${short(period.start)}–${short(period.end)}`;
}

export function calculatorQuote(row) {
  const blob = `${row?.zoho || ""} ${row?.job_no || ""}`;
  const match = blob.match(/WT-\d+(?:-[A-Za-z0-9]+)?/i);
  return match ? match[0].toUpperCase() : "";
}

function kindOfExcluded(line) {
  const reason = `${line?.reason || ""} ${line?.name || ""} ${line?.description || ""}`;
  if (/fee/i.test(line?.reason || "") || /\bfee\b/i.test(reason)) return "fee";
  if (/travel|lift|equipment|attachment/i.test(reason)) return "attachment";
  return "other";
}

function cleanLine(raw, index) {
  const line = {};
  for (const key of LINE_KEYS) {
    if (key === "kind") {
      const kind = norm(raw?.[key]);
      line.kind = KINDS.has(kind) ? kind : "film";
      continue;
    }
    if (NUMBER_LINE_KEYS.has(key)) {
      if (raw?.[key] == null || raw[key] === "") line[key] = "";
      else line[key] = round2(raw[key]);
      continue;
    }
    line[key] = clip(raw?.[key], key === "description" || key === "flags" ? 500 : 120);
  }
  line.id = index;
  return line;
}

/**
 * Room, width, height, and qty when the line text carries them.
 * "Office 36x48 (2)" -> Office, 36, 48, 2. Anything else stays blank.
 */
export function parseOpening(text) {
  const source = String(text || "").replace(/\u00a0/g, " ").trim();
  const blank = { room: "", width: "", height: "", qty: "" };
  if (!source) return blank;
  const match = source.match(/^(.*?)(?:^|\s)(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)(?:\s*(?:\((\d+(?:\.\d+)?)\)|(?:qty\.?|quantity)\s*(\d+(?:\.\d+)?)))?(?:\s|$)/i);
  if (!match) return blank;
  const room = match[1].replace(/[\s,;:/-]+$/g, "").trim();
  const qty = match[4] || match[5] || "";
  return {
    room: room && !/^\d/.test(room) ? clip(room, 120) : "",
    width: round2(match[2]),
    height: round2(match[3]),
    qty: qty === "" ? "" : round2(qty),
  };
}

function openingFrom(film) {
  const fromDescription = parseOpening(film?.description);
  if (fromDescription.width !== "") return fromDescription;
  return parseOpening(film?.itemName);
}

function lineFlags(film) {
  const flags = [];
  if (film?.removal) flags.push("Removal");
  if (film?.french) flags.push("French panes");
  if (film?.cBond) flags.push("C-Bond");
  if (film?.lump) flags.push("Lump sum");
  if (!film?.lump && !film?.removal && !film?.cBond && !film?.french && !String(film?.film || film?.catalogProduct || "").trim()) {
    flags.push("Film is missing");
  }
  if (!film?.lump && (film?.sf == null || film?.sf === "")) flags.push("Square footage is missing");
  return flags.join(", ");
}

function bulkDiscountLine(detail) {
  if (!detail || detail.bulkDiscount == null || detail.bulkDiscount === "") return null;
  const amount = round2(detail.bulkDiscount);
  if (!(amount > 0)) return null;
  const rate = detail.bulkDiscountRate == null || detail.bulkDiscountRate === "" ? "" : `${round2(Number(detail.bulkDiscountRate) * 100)}%`;
  const bits = [
    rate ? `${rate} bulk discount` : "Bulk discount",
    detail.bulkDiscountBase == null || detail.bulkDiscountBase === "" ? "" : `base ${round2(detail.bulkDiscountBase)}`,
    detail.highestPricingGroup == null || detail.highestPricingGroup === "" ? "" : `group ${detail.highestPricingGroup}`,
    detail.bulkDiscountThreshold == null || detail.bulkDiscountThreshold === "" ? "" : `tier ${detail.bulkDiscountThreshold}`,
  ].filter(Boolean);
  return {
    film: "Bulk discount",
    itemName: "Other",
    description: bits.join(" · "),
    price: round2(-amount),
    listPrice: round2(-amount),
    kind: "other",
    flags: "",
  };
}

function linesFromCalculator(job) {
  const lines = [];
  for (const film of job?.lines || []) {
    const opening = openingFrom(film);
    lines.push(cleanLine({
      room: opening.room,
      width: opening.width,
      height: opening.height,
      qty: opening.qty,
      film: film.film || film.catalogProduct || "",
      itemName: film.itemName || "",
      description: film.description || "",
      sqft: film.sf ?? "",
      sellPerSf: film.sellPerSf ?? "",
      price: film.quoteLineAmount ?? "",
      listPrice: film.listAmount ?? "",
      pricingGroup: film.pricingGroup ?? "",
      flags: lineFlags(film),
      kind: film.cBond ? "cbond" : film.removal ? "removal" : "film",
    }, lines.length));
  }
  for (const extra of job?.excludedLines || []) {
    lines.push(cleanLine({
      film: extra.name || extra.reason || "",
      description: extra.description || extra.reason || "",
      price: extra.amount ?? "",
      kind: kindOfExcluded(extra),
    }, lines.length));
  }
  for (const discount of job?.discountLines || []) {
    lines.push(cleanLine({
      film: discount.name || "Discount",
      itemName: discount.name || "Discount",
      description: discount.description || "",
      price: discount.amount ?? "",
      kind: "discount",
    }, lines.length));
  }
  const bulk = bulkDiscountLine(job?.listDetail);
  if (bulk) lines.push(cleanLine(bulk, lines.length));
  return lines;
}

function sumKinds(lines, kinds) {
  return round2(lines.filter((line) => kinds.includes(line.kind)).reduce((total, line) => total + num(line.price), 0));
}

export function validatorFlags(math, { company, validated, validatedOnSheet, calculatorStatus } = {}) {
  const flags = [];
  const missingLines = company === "SWT" && calculatorStatus && calculatorStatus !== "ok";
  const unvalidated = validatedOnSheet === true && validated === false;
  if (unvalidated || math?.status === "needs_review" || math?.status === "list_not_verified" || missingLines) {
    flags.push("Needs review");
  }
  const underFloor = math?.status === "below_floor" || (math?.listVerified && math.charged != null && math.listPrice != null && Math.round(math.charged * 100) * 10 <= Math.round(math.listPrice * 100) * 9);
  if (underFloor) flags.push("Undersold 10%+");
  if (math?.cardFeeApplied) flags.push("Card fee");
  return flags;
}

function sheetPercent(value) {
  const text = String(value ?? "").replace("%", "").trim();
  if (!text) return null;
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount === 0) return null;
  return Math.abs(amount) <= 1 ? amount : round2(amount) / 100;
}

function impliedRate(row) {
  const sale = dollars(row.job_total);
  const commission = dollars(row.total_comm);
  if (!sale) return null;
  return round2(commission / sale * 10000) / 10000;
}

function emptyAmounts(row, rate) {
  const charged = dollars(row.job_total);
  const commission = dollars(row.total_comm);
  return {
    filmTotal: null,
    attachment: null,
    other: null,
    cBond: null,
    subtotal: null,
    fee: null,
    totalCost: null,
    deposit: 0,
    balanceDue: null,
    charged,
    list: null,
    rate,
    commission,
    managerApproved: false,
    paidByCard: false,
    difference: null,
    commissionOnSale: rate == null ? null : round2(rate * charged),
    commissionOverUnder: row.over_under ? dollars(row.over_under) : null,
  };
}

export function baselineBreakdown(row, calculator) {
  const company = row.company;
  const demo = isJennyName(row.rep);
  const named = company === "SWT" ? swtRate(row.rep) : null;
  const fromSheet = sheetPercent(row.percent);
  const rate = named ?? fromSheet ?? (company === "SWT" ? null : impliedRate(row));
  const job = calculator?.job || null;
  const lines = job ? linesFromCalculator(job) : [];
  const header = {
    customer: clip(job?.customer || row.client, 200),
    estimateDate: clip(job?.estimateDate || "", 40),
    installDate: "",
    designer: clip(row.rep, 120),
    location: clip(job?.location || row.loc, 120),
    manufacturer: "",
    warranty: "",
    zoho: clip(job?.estimateNumber || job?.quoteNumber || row.zoho || "", 80),
  };
  const amounts = emptyAmounts(row, rate);
  if (row.charged != null) amounts.charged = dollars(row.charged);
  if (row.list_price != null) amounts.list = dollars(row.list_price);
  if (row.over_under != null) amounts.commissionOverUnder = dollars(row.over_under);
  if (job) {
    if (job.listAmount != null) amounts.list = round2(job.listAmount);
    if (job.commissionableAmount != null) amounts.charged = round2(job.commissionableAmount);
    const feeLine = (job.excludedLines || []).find((line) => /fee/i.test(`${line.reason || ""} ${line.name || ""}`));
    if (feeLine?.amount != null) amounts.fee = round2(feeLine.amount);
    if (job.quoteAmount != null) amounts.totalCost = round2(job.quoteAmount);
    if (amounts.fee != null && amounts.totalCost != null) amounts.subtotal = round2(amounts.totalCost - amounts.fee);
    else if (amounts.charged != null) amounts.subtotal = round2(amounts.charged);
    amounts.managerApproved = job.managerApproved === true;
    amounts.paidByCard = job.paidByCreditCard === true;
    if (job.rate != null && company === "SWT") amounts.rate = Number(job.rate);
    if (job.commission != null && company === "SWT") amounts.commission = round2(job.commission);
  }
  const calculatorStatus = calculator?.status || (company === "SWT" ? "missing" : "ssg");
  const kept = [];
  if (job?.commissionableAmount != null) kept.push("amounts.charged");
  if (job?.listAmount != null) kept.push("amounts.list");
  if (job?.quoteAmount != null) kept.push("amounts.totalCost");
  if (job && amounts.fee != null) kept.push("amounts.fee");
  if (job && amounts.subtotal != null) kept.push("amounts.subtotal");
  if (job?.commission != null && company === "SWT") kept.push("amounts.commission");
  if (!job && (company !== "SWT" || rate == null)) kept.push("amounts.commission");
  const draft = priceBreakdown({
    company,
    lines,
    header,
    amounts,
    touched: kept,
    validated: Boolean(row.validated),
    validatedOnSheet: row.validated_on_sheet === true,
    calculatorStatus,
  });
  if (quoteStatusLabel(job?.status)) draft.amounts.commission = 0;
  return {
    id: accountingJobId(row),
    company,
    rep: row.rep,
    demo,
    demoLabel: demo ? "Demo" : "",
    year: row.year || "",
    jobNo: quoteNumberFor(row, job) || row.job_no || "",
    status: row.admin_approved === false ? "pending" : "approved",
    statusLabel: row.admin_approved === false ? "Pending admin approval" : "Admin approved",
    quoteStatus: job?.status || "",
    quoteStatusLabel: quoteStatusLabel(job?.status),
    listNote: listNoteFor(job, draft.lines || lines),
    quoteCheck: quoteCheck(row, job, { demo }),
    priceVerdict: priceVerdict(draft.amounts, listNoteFor(job, draft.lines || lines)),
    mismatches: quoteMismatches(row, job, draft.amounts),
    dateSold: row.date_sold || "",
    validated: Boolean(row.validated),
    validatorNote: row.validator_note || "",
    notes: row.notes || "",
    sheetCommission: dollars(row.total_comm),
    sheetSale: dollars(row.job_total),
    commissionChange: publicCommissionChange(row.commission_change),
    payroll: payrollDate(row),
    header: draft.header || header,
    lines: draft.lines || lines,
    amounts: draft.amounts,
    totalSqft: draft.totalSqft || 0,
    flags: draft.flags || [],
    math: draft.math || null,
    rules: "",
    calculator: {
      status: calculatorStatus,
      quote: calculator?.quote || calculatorQuote(row),
      fetchedAt: job?.fetchedAt || calculator?.fetchedAt || null,
      message: calculatorMessage(company, calculatorStatus),
    },
    editedFields: [],
    source: job ? "calculator" : "sheet",
  };
}

function quoteNumberFor(row, job) {
  const quote = String(job?.quoteNumber || job?.estimateNumber || "").toUpperCase().match(/WT-\d+/);
  return quote ? quote[0] : "";
}

export function quoteStatusLabel(status) {
  const value = String(status || "").trim().toLowerCase();
  if (value === "sent") return "Quote not accepted yet";
  if (value === "declined") return "Declined";
  return "";
}

function listNoteFor(job, lines) {
  if (!job || job.listAmount != null) return "";
  const reasons = [];
  for (const line of lines || []) {
    if (String(line.flags || "").includes("Film is missing") || !String(line.film || "").trim()) reasons.push("film is missing or not on the catalog");
    if (String(line.flags || "").includes("Square footage is missing") || line.sqft === "" || line.sqft == null) {
      if (!String(line.flags || "").includes("Lump sum")) reasons.push("square footage is missing");
    }
    if (String(line.flags || "").includes("Lump sum")) reasons.push("a lump-sum line has no catalog square footage");
  }
  const unique = [...new Set(reasons)];
  return unique.length ? `List not verified: ${unique.join("; ")}.` : "List not verified: the calculator could not compute a list price.";
}

function moneyText(value) {
  return `$${Number(value).toFixed(2)}`;
}

export function priceVerdict(amounts = {}, listNote = "") {
  const charged = amounts.charged == null || amounts.charged === "" ? null : round2(amounts.charged);
  const list = amounts.list == null || amounts.list === "" ? null : round2(amounts.list);
  if (list == null || charged == null) {
    return {
      state: "no_list",
      tone: "muted",
      verdict: "Can't compare to list - needs review",
      detail: listNote || "",
      list,
      charged,
    };
  }
  const gap = round2(Math.abs(charged - list));
  const pct = list ? round2((Math.abs(charged - list) / list) * 100) : 0;
  if (Math.abs(charged - list) < 0.01) {
    return { state: "at_list", tone: "muted", verdict: "At list price", detail: "", list, charged };
  }
  if (charged > list) {
    return {
      state: "oversold",
      tone: "ok",
      verdict: `Oversold by $${gap.toFixed(2)} (${pct}% above list)`,
      detail: "",
      list,
      charged,
    };
  }
  const floor = Math.round(charged * 100) * 10 <= Math.round(list * 100) * 9;
  if (floor && amounts.managerApproved === true) {
    return {
      state: "approved",
      tone: "ok",
      verdict: "Undersold - approved by manager",
      detail: `Undersold by $${gap.toFixed(2)} (${pct}% below list).`,
      list,
      charged,
    };
  }
  if (floor) {
    return {
      state: "floor",
      tone: "danger",
      verdict: `Undersold by $${gap.toFixed(2)} (${pct}% below list) - needs Mike's written approval`,
      detail: "",
      list,
      charged,
    };
  }
  return {
    state: "undersold",
    tone: "warn",
    verdict: `Undersold by $${gap.toFixed(2)} (${pct}% below list)`,
    detail: "The commission is reduced by half the shortfall.",
    list,
    charged,
  };
}

export function quoteCheck(row, job, { demo = false } = {}) {
  const sheetTotal = dollars(row?.job_total);
  const quoteLabel = demo ? "Demo quote" : "Zoho quote";
  if (!job || (job.quoteAmount == null && job.commissionableAmount == null)) {
    return {
      state: "missing",
      label: "No quote found",
      sheetTotal,
      quoteTotal: null,
      quoteNumber: "",
      status: "",
      difference: null,
      sentence: demo
        ? "No demo quote is available for this row, so the sheet total was not checked."
        : "No matching quote found. The sheet total cannot be checked against a quote.",
    };
  }
  const quoteTotal = job.quoteAmount != null ? round2(job.quoteAmount) : round2(job.commissionableAmount);
  const charged = job.commissionableAmount != null ? round2(job.commissionableAmount) : null;
  const matchesQuote = Math.abs(sheetTotal - quoteTotal) <= 0.01;
  const matchesCharged = charged != null && Math.abs(sheetTotal - charged) <= 0.01;
  const difference = round2(sheetTotal - quoteTotal);
  const quoteNumber = String(job.quoteNumber || job.estimateNumber || "").toUpperCase();
  const status = String(job.status || "");
  if (matchesQuote || matchesCharged) {
    return {
      state: "match",
      label: demo ? "Matches demo quote" : "Matches Zoho quote",
      sheetTotal,
      quoteTotal,
      quoteNumber,
      status,
      difference: matchesQuote ? 0 : difference,
      sentence: matchesQuote
        ? `The commission sheet's job total matches the ${quoteLabel}.`
        : `The commission sheet's job total matches the ${quoteLabel} before the 4% fee.`,
    };
  }
  const gap = Math.abs(difference);
  const direction = difference > 0 ? "higher" : "lower";
  return {
    state: "mismatch",
    label: "Needs check",
    sheetTotal,
    quoteTotal,
    quoteNumber,
    status,
    difference,
    sentence: `The commission sheet's job total is ${moneyText(gap)} ${direction} than the ${quoteLabel}. Check the sheet entry or the quote before sending to rep.`,
  };
}

function quoteMismatches(row, job, amounts) {
  const check = quoteCheck(row, job, { demo: isJennyName(row?.rep) });
  return check.state === "mismatch" ? [check.sentence] : [];
}

function calculatorMessage(company, status) {
  if (company !== "SWT") return "SSG has no commission calculator. These are the commission sheet numbers.";
  if (status === "ok") return "Line items and list prices are from the SWT commission calculator.";
  if (status === "demo") return "Demo line items. These quotes are not Zoho estimates, so the sheet uses the demo film lines.";
  if (status === "missing_key") return "SWT line items need SWT_COMMISSION_API_KEY on the Pages project. Sheet sale and commission are shown until then.";
  if (status === "not_found" || status === "unmatched") return "No matching quote found.";
  if (status === "unauthorized") return "The SWT commission calculator refused the API key. Sheet sale and commission are shown.";
  if (status === "error") return "The SWT commission calculator could not be read. Sheet sale and commission are shown.";
  return "Sheet sale and commission are shown.";
}

export function priceBreakdown(draft) {
  const touched = new Set(draft.touched || []);
  const lines = Array.isArray(draft.lines) ? draft.lines.map((line, index) => cleanLine(line, index)) : [];
  const amounts = { ...draft.amounts };
  if (lines.length) {
    if (!touched.has("amounts.filmTotal")) amounts.filmTotal = sumKinds(lines, ["film", "removal"]);
    if (!touched.has("amounts.attachment")) amounts.attachment = sumKinds(lines, ["attachment"]);
    if (!touched.has("amounts.other")) amounts.other = sumKinds(lines, ["other", "discount"]);
    if (!touched.has("amounts.cBond")) amounts.cBond = sumKinds(lines, ["cbond"]);
  }
  const film = num(amounts.filmTotal);
  const attachment = num(amounts.attachment);
  const other = num(amounts.other);
  const cBond = num(amounts.cBond);
  if (lines.length && !touched.has("amounts.subtotal")) amounts.subtotal = round2(film + attachment + other + cBond);
  if (lines.length && !touched.has("amounts.fee")) {
    amounts.fee = lines.some((line) => line.kind === "fee") ? sumKinds(lines, ["fee"]) : round2(num(amounts.subtotal) * 0.04);
  }
  if (lines.length && !touched.has("amounts.totalCost")) amounts.totalCost = round2(num(amounts.subtotal) + num(amounts.fee));
  if (amounts.deposit == null || amounts.deposit === "") amounts.deposit = 0;
  if (!touched.has("amounts.balanceDue")) amounts.balanceDue = round2(num(amounts.totalCost) - num(amounts.deposit));
  if (lines.length && !touched.has("amounts.charged")) {
    amounts.charged = sumKinds(lines, ["film", "removal", "cbond", "discount"]);
  }
  if (lines.length && !touched.has("amounts.list")) {
    const listed = lines.filter((line) => ["film", "removal", "cbond"].includes(line.kind) && line.listPrice !== "" && line.listPrice != null);
    if (listed.length) {
      const gross = listed.reduce((total, line) => total + num(line.listPrice), 0);
      const bulk = lines
        .filter((line) => line.kind === "other" && /bulk discount/i.test(line.film || ""))
        .reduce((total, line) => total + num(line.listPrice), 0);
      amounts.list = round2(gross + bulk);
    }
  }
  const rate = amounts.rate == null || amounts.rate === "" ? null : Number(amounts.rate);
  amounts.rate = rate != null && Number.isFinite(rate) ? rate : null;
  let math = null;
  if (draft.company === "SWT" && amounts.rate != null) {
    const list = amounts.list == null || amounts.list === "" ? null : Number(amounts.list);
    math = computeCommission(amounts.rate, Number(amounts.charged), list, {
      managerApproved: amounts.managerApproved === true,
      paidByCard: amounts.paidByCard === true,
    });
    if (!touched.has("amounts.commission")) amounts.commission = math.commission;
    amounts.commissionOnSale = round2(amounts.rate * num(amounts.charged));
    amounts.difference = list == null ? null : round2(list - num(amounts.charged));
    amounts.differencePercent = list ? round2(((num(amounts.charged) - list) / list) * 100) : null;
    amounts.commissionOverUnder = amounts.commission == null ? null : round2(Number(amounts.commission) - amounts.commissionOnSale);
  } else if (draft.company !== "SWT" && amounts.rate != null && !touched.has("amounts.commission")) {
    amounts.commission = round2(amounts.rate * num(amounts.charged));
    amounts.commissionOnSale = amounts.commission;
    amounts.difference = amounts.list == null || amounts.list === "" ? null : round2(num(amounts.charged) - num(amounts.list));
  }
  amounts.managerApproved = amounts.managerApproved === true;
  amounts.paidByCard = amounts.paidByCard === true;
  const flags = validatorFlags(math, {
    company: draft.company,
    validated: draft.validated,
    validatedOnSheet: draft.validatedOnSheet === true,
    calculatorStatus: lines.length ? "ok" : draft.calculatorStatus,
  });
  if ((lines || []).some((line) => /Lump sum/i.test(line.flags || "")) && !flags.includes("Needs review")) flags.push("Needs review");
  if (draft.company === "SWT" && (amounts.list == null || amounts.list === "") && !flags.includes("List not verified")) flags.push("List not verified");
  return {
    ...draft,
    header: draft.header,
    lines,
    amounts,
    totalSqft: round2(lines.reduce((total, line) => total + num(line.sqft), 0)),
    math,
    flags,
  };
}

function valuesEqual(left, right) {
  if (typeof left === "number" || typeof right === "number") return round2(left) === round2(right);
  if (typeof left === "boolean" || typeof right === "boolean") return Boolean(left) === Boolean(right);
  return clip(left, 500) === clip(right, 500);
}

export function diffBreakdown(baseline, next) {
  const edited = [];
  for (const key of HEADER_KEYS) {
    if (!valuesEqual(baseline.header?.[key], next.header?.[key])) edited.push(`header.${key}`);
  }
  const leftLines = baseline.lines || [];
  const rightLines = next.lines || [];
  if (leftLines.length !== rightLines.length) edited.push("lines");
  const count = Math.max(leftLines.length, rightLines.length);
  for (let index = 0; index < count; index += 1) {
    for (const key of LINE_KEYS) {
      if (!valuesEqual(leftLines[index]?.[key], rightLines[index]?.[key])) edited.push(`lines.${index}.${key}`);
    }
  }
  for (const key of [...MONEY_KEYS, "rate", "managerApproved", "paidByCard"]) {
    if (!valuesEqual(baseline.amounts?.[key], next.amounts?.[key])) edited.push(`amounts.${key}`);
  }
  return edited;
}

function cleanHeader(raw, fallback) {
  const header = { ...fallback };
  for (const key of HEADER_KEYS) {
    if (raw && Object.prototype.hasOwnProperty.call(raw, key)) header[key] = clip(raw[key], 200);
  }
  return header;
}

function cleanAmounts(raw, fallback) {
  const amounts = { ...fallback };
  if (!raw || typeof raw !== "object") return amounts;
  for (const key of MONEY_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    if (raw[key] == null || raw[key] === "") amounts[key] = key === "deposit" ? 0 : null;
    else amounts[key] = round2(raw[key]);
  }
  if (Object.prototype.hasOwnProperty.call(raw, "rate")) {
    amounts.rate = raw.rate == null || raw.rate === "" ? null : round2(Number(raw.rate) > 1 ? Number(raw.rate) / 100 : Number(raw.rate));
  }
  if (Object.prototype.hasOwnProperty.call(raw, "managerApproved")) amounts.managerApproved = raw.managerApproved === true;
  if (Object.prototype.hasOwnProperty.call(raw, "paidByCard")) amounts.paidByCard = raw.paidByCard === true;
  return amounts;
}

export function submissionTouched(submission) {
  const touched = new Set(Array.isArray(submission?.touched) ? submission.touched : []);
  return touched;
}

export function applySubmission(baseline, submission) {
  const touched = submissionTouched(submission);
  const header = cleanHeader(submission?.header, baseline.header);
  for (const key of HEADER_KEYS) {
    if (!valuesEqual(header[key], baseline.header[key])) touched.add(`header.${key}`);
  }
  const lines = Array.isArray(submission?.lines) ? submission.lines.slice(0, 200).map((line, index) => cleanLine(line, index)) : baseline.lines;
  if (JSON.stringify(lines) !== JSON.stringify(baseline.lines)) touched.add("lines");
  const amounts = cleanAmounts(submission?.amounts, baseline.amounts);
  const draft = priceBreakdown({
    ...baseline,
    header,
    lines,
    amounts,
    touched: [...touched],
  });
  const editedFields = diffBreakdown(baseline, draft).filter((field) => {
    if (field === "lines") return touched.has("lines");
    if (field.startsWith("lines.")) return touched.has("lines") || touched.has(field);
    return touched.has(field) || (field.startsWith("header.") && touched.has(field));
  });
  const direct = new Set([...touched].filter((field) => editedFields.includes(field) || field === "lines" || field.startsWith("lines.")));
  for (const field of editedFields) {
    if (field.startsWith("lines.") || field.startsWith("header.") || field === "lines") direct.add(field);
    if (touched.has(field)) direct.add(field);
  }
  draft.editedFields = [...direct];
  return draft;
}

export function overlayEdit(baseline, edit) {
  if (!edit) return { ...baseline, editedFields: [] };
  const draft = priceBreakdown({
    ...baseline,
    header: cleanHeader(edit.header, baseline.header),
    lines: Array.isArray(edit.lines) ? edit.lines : baseline.lines,
    amounts: cleanAmounts(edit.amounts, baseline.amounts),
    touched: edit.editedFields || [],
  });
  draft.editedFields = Array.isArray(edit.editedFields) ? edit.editedFields : [];
  draft.source = baseline.source;
  return draft;
}

export function payableCommission(row, breakdown) {
  const edited = breakdown?.editedFields || [];
  const changedMath = edited.some((field) => field.startsWith("amounts.") || field.startsWith("lines"));
  if (changedMath && breakdown?.amounts) return round2(breakdown.amounts.commission);
  return dollars(row.total_comm);
}

function rowMatches(row, filters) {
  if (filters.company && filters.company !== "all" && row.company !== filters.company) return false;
  if (filters.rep && filters.rep !== "all" && norm(row.rep) !== norm(filters.rep)) return false;
  const status = row.admin_approved === false ? "pending" : "approved";
  if (filters.status === "approved" && status !== "approved") return false;
  if (filters.status === "pending" && status !== "pending") return false;
  if (filters.q) {
    const haystack = [row.zoho, row.client, row.job_no, row.rep].join("\n").toLowerCase();
    if (!haystack.includes(filters.q.toLowerCase())) return false;
  }
  return true;
}

export function repDecision(row, approvals) {
  const item = {
    company: row.company,
    jobNo: row.job_no || "",
    zoho: row.zoho || "",
    quote: row.zoho || row.job_no || "",
    id: `${row.company}:${row.job_no || row.zoho || ""}`,
  };
  const [matched] = attachApprovalResponses([item], approvals);
  return matched?.response || null;
}

export const ACCOUNTING_STAGES = [
  { id: "validate", label: "Validate & send to rep" },
  { id: "waiting", label: "Waiting on rep" },
  { id: "disputed", label: "Disputed" },
  { id: "agreed", label: "Rep agreed, awaiting Admin Approved in Zoho sheet" },
  { id: "approved", label: "Admin approved" },
];

function approvalItemFor(row) {
  return {
    company: row.company,
    jobNo: row.job_no || "",
    zoho: row.zoho || "",
    quote: row.zoho || row.job_no || "",
    id: `${row.company}:${row.job_no || row.zoho || ""}`,
    rep: row.rep || "",
  };
}

export function accountingStage(row, { send = null, response = null, adminMark = null } = {}) {
  if (row?.admin_approved !== false) return "approved";
  if (adminMark?.markedAt) return "approved";
  if (!send?.sentAt) return "validate";
  const responseAt = response?.at || "";
  if (response?.decision === "dispute" && responseAt >= send.sentAt) return "disputed";
  if (response?.decision === "agree" && responseAt >= send.sentAt) return "agreed";
  return "waiting";
}

export function workflowFor(row, { response = null, flags = [], edit = null, send = null, adminMark = null } = {}) {
  const undersold = (flags || []).some((flag) => /undersold|10%/i.test(String(flag)));
  const sentAt = send?.sentAt || edit?.sentToRepAt || "";
  const currentResponse = response && sentAt && (response.at || "") >= sentAt ? response : null;
  const zohoConfirmed = row?.admin_approved !== false;
  const stage = accountingStage(row, { send: sentAt ? { sentAt } : null, response: currentResponse, adminMark });
  return {
    validator: row?.validated_on_sheet
      ? (row?.validated ? "Validated" : "Not validated")
      : (row?.admin_approved === false ? "Pending admin approval" : "Admin approved"),
    mikeEmail: undersold ? "not_sent" : "not_needed",
    sentToRepAt: sentAt,
    sentBy: send?.sentBy || "",
    stage,
    rep: currentResponse ? { decision: currentResponse.decision, at: currentResponse.at || "", note: currentResponse.note || "", attachments: Array.isArray(currentResponse.attachments) ? currentResponse.attachments : [] } : null,
    adminApproved: zohoConfirmed,
    adminMarkedAt: adminMark?.markedAt || "",
    adminMarkedBy: adminMark?.markedBy || "",
    zohoReminder: stage === "approved" ? (zohoConfirmed ? "Confirmed in Zoho sheet" : "Check Admin Approved in the Zoho sheet") : "",
    zeroCommission: (Number(row?.total_comm) || 0) === 0,
  };
}

export function listIssue(breakdown) {
  if (breakdown?.quoteCheck?.state === "mismatch") return "Quote mismatch";
  const state = breakdown?.priceVerdict?.state;
  if (state === "no_list") return "No list price";
  if (state === "undersold" || state === "floor") return "Undersold";
  if (state === "oversold") return "Oversold";
  return "";
}

export function listJobs(store, filters = {}, approvals = null, edits = null) {
  const rows = commissionRows(store).filter((row) => rowMatches(row, filters));
  rows.sort((a, b) => String(b.date_sold || "").localeCompare(String(a.date_sold || "")) || String(a.client || "").localeCompare(String(b.client || "")));
  const reps = [...new Set(commissionRows(store).map((row) => row.rep))].sort((a, b) => a.localeCompare(b));
  const jobs = rows.map((row) => {
    const id = accountingJobId(row);
    const item = approvalItemFor(row);
    const edit = edits?.jobs?.[id] || null;
    const send = sendIsCurrent(item, approvals, edit);
    const response = repDecision(row, approvals);
    const adminMark = latestAdminMark(item, approvals);
    const review = row.validated_on_sheet && !row.validated ? ["Needs review"] : [];
    const workflow = workflowFor(row, { response, flags: review, edit, send, adminMark });
    return {
      id,
      company: row.company,
      rep: row.rep,
      demo: isJennyName(row.rep),
      customer: row.client || "",
      zoho: row.zoho || "",
      jobNo: row.job_no || "",
      dateSold: row.date_sold || "",
      status: row.admin_approved === false ? "pending" : "approved",
      statusLabel: row.admin_approved === false ? "Pending admin approval" : "Admin approved",
      commission: dollars(row.total_comm),
      sale: dollars(row.job_total),
      commissionChange: publicCommissionChange(row.commission_change),
      flags: [...review, ...(row.quoteFlags || [])],
      stage: workflow.stage,
      workflow,
    };
  });
  const stage = ACCOUNTING_STAGES.some((item) => item.id === filters.stage) ? filters.stage : "";
  const counts = Object.fromEntries(ACCOUNTING_STAGES.map((item) => [item.id, jobs.filter((job) => job.stage === item.id).length]));
  const visible = stage ? jobs.filter((job) => job.stage === stage) : jobs;
  return {
    jobs: visible,
    reps: reps.map((rep) => ({ rep, demo: isJennyName(rep), label: isJennyName(rep) ? `${rep} (demo)` : rep })),
    count: visible.length,
    stageCounts: counts,
    stages: ACCOUNTING_STAGES,
  };
}

export function findRow(store, id) {
  return commissionRows(store).find((row) => accountingJobId(row) === id) || null;
}

function inPeriod(date, period) {
  return Boolean(date) && date >= period.start && date <= period.end;
}

function payoutWhen(row, payPeriod, paid) {
  const explicit = periodFromPayCell(payPeriod, row?.year || row?.date_sold || "");
  if (explicit) return { date: explicit.start, source: "pay_period", onSheet: true };
  if (paid) return { date: paid, source: "paid", onSheet: true };
  return null;
}

/**
 * One payroll slice per payout when those payouts fall in different periods.
 * A job whose payouts share one period still uses the job payroll date and the payable commission.
 */
export function payrollAllocations(row, commissionDollars) {
  const jobWhen = payrollDate(row);
  const slots = [
    { part: "1st", cents: Number(row?.first_commission) || 0, period: row?.first_pay_period, date: row?.first_paid_date },
    { part: "2nd", cents: Number(row?.second_commission) || 0, period: row?.second_pay_period, date: row?.second_paid_date },
    { part: "3rd", cents: Number(row?.third_commission) || 0, period: row?.third_pay_period, date: row?.third_paid_date },
  ].filter((slot) => slot.cents);
  const placed = slots.map((slot) => ({ ...slot, when: payoutWhen(row, slot.period, slot.date) || jobWhen }));
  const periodIds = new Set(placed.map((slot) => periodForDate(slot.when.date)?.start || slot.when.date || ""));
  const target = Math.round((Number(commissionDollars) || 0) * 100);
  if (placed.length < 2 || periodIds.size < 2) return [{ part: "", cents: target, when: jobWhen }];
  const allocations = placed.map((slot) => ({ part: slot.part, cents: slot.cents, when: slot.when }));
  const remainder = target - placed.reduce((sum, slot) => sum + slot.cents, 0);
  if (remainder) allocations.push({ part: "", cents: remainder, when: jobWhen });
  return allocations;
}

export function publicCommissionChange(change) {
  if (!change || !Array.isArray(change.fields) || !change.fields.length) return null;
  return {
    at: change.at || "",
    fields: change.fields.map((field) => ({
      field: field.field,
      label: field.label || field.field,
      old: dollars(field.old),
      new: dollars(field.new),
    })),
  };
}

export function buildPayroll(store, edits, period, today = denverToday()) {
  const selected = period?.start ? period : currentPeriod(today);
  const sources = { pay_period: 0, paid: 0, computed: 0, missing: 0 };
  const groups = new Map();
  const jobs = [];
  for (const row of commissionRows(store)) {
    if (row.admin_approved === false) continue;
    const id = accountingJobId(row);
    const breakdown = overlayEdit(baselineBreakdown(row, null), edits?.jobs?.[id]);
    const payable = payableCommission(row, breakdown);
    const slices = payrollAllocations(row, payable).filter((slice) => inPeriod(slice.when.date, selected));
    if (!slices.length) continue;
    const when = slices[0].when;
    const commission = round2(slices.reduce((sum, slice) => sum + slice.cents, 0) / 100);
    sources[when.source] = (sources[when.source] || 0) + 1;
    const key = `${row.company}|${norm(row.rep)}`;
    const group = groups.get(key) || {
      rep: row.rep,
      company: row.company,
      demo: isJennyName(row.rep),
      jobs: 0,
      commission: 0,
      items: [],
    };
    group.jobs += 1;
    group.commission = round2(group.commission + commission);
    const item = {
      id,
      customer: row.client || "",
      zoho: row.zoho || "",
      jobNo: row.job_no || "",
      commission,
      date: when.date,
      dateSource: when.source,
      dateSourceLabel: slices.map((slice) => slice.part).filter(Boolean).join(", ") || sourceLabel(when.source, when.onSheet),
      onSheet: when.onSheet !== false,
    };
    group.items.push(item);
    groups.set(key, group);
    jobs.push({ ...item, rep: row.rep, company: row.company, demo: group.demo });
  }
  const rows = [...groups.values()].sort((a, b) => a.company.localeCompare(b.company) || a.rep.localeCompare(b.rep));
  const companies = ["SWT", "SSG"].map((company) => {
    const mine = rows.filter((row) => row.company === company);
    return {
      company,
      jobs: mine.reduce((total, row) => total + row.jobs, 0),
      commission: round2(mine.reduce((total, row) => total + row.commission, 0)),
      reps: mine.length,
    };
  }).filter((row) => row.jobs);
  const total = {
    jobs: rows.reduce((sum, row) => sum + row.jobs, 0),
    commission: round2(rows.reduce((sum, row) => sum + row.commission, 0)),
    reps: rows.length,
  };
  return {
    period: selected,
    label: periodLabel(selected),
    previous: shiftPeriod(selected, -1),
    next: shiftPeriod(selected, 1),
    rows,
    companies,
    total,
    jobs,
    dateSources: sources,
    dateSourceNote: dateSourceNote(sources),
  };
}

function sourceLabel(source, onSheet = true) {
  if (source === "pay_period") return "Pay period";
  if (source === "paid") return "1st/2nd/3rd Pd Date";
  if (!onSheet || source === "computed") return "period not set on sheet";
  return "No date";
}

function dateSourceNote(sources) {
  const parts = [];
  if (sources.pay_period) parts.push(`${sources.pay_period} from the Pay Period column`);
  if (sources.paid) parts.push(`${sources.paid} from a payout date or Comm Paid`);
  if (sources.computed) parts.push(`${sources.computed} period not set on sheet`);
  if (sources.missing) parts.push(`${sources.missing} with no date`);
  if (!parts.length) return "No admin-approved commissions fall in this period.";
  return `Period dates: ${parts.join("; ")}. A recorded admin approved date is used first. Older approved rows with no recorded date use the paid date, then the sale date.`;
}

function csvCell(value) {
  const text = value == null ? "" : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function payrollCsv(payroll) {
  const lines = [[
    "Period",
    "Rep",
    "Company",
    "Demo",
    "Jobs",
    "Commission",
  ].join(",")];
  for (const row of payroll.rows) {
    lines.push([
      payroll.label,
      row.demo ? `${row.rep} (demo)` : row.rep,
      row.company,
      row.demo ? "demo" : "",
      row.jobs,
      row.commission.toFixed(2),
    ].map(csvCell).join(","));
  }
  for (const company of payroll.companies) {
    lines.push(["", `${company.company} subtotal`, company.company, "", company.jobs, company.commission.toFixed(2)].map(csvCell).join(","));
  }
  lines.push(["", "Period total", "", "", payroll.total.jobs, payroll.total.commission.toFixed(2)].map(csvCell).join(","));
  lines.push([]);
  lines.push(["Rep", "Company", "Customer", "Zoho", "Job", "Date", "Date source", "Commission"].join(","));
  for (const job of payroll.jobs) {
    lines.push([
      job.demo ? `${job.rep} (demo)` : job.rep,
      job.company,
      job.customer,
      job.zoho,
      job.jobNo,
      job.date,
      job.dateSourceLabel,
      job.commission.toFixed(2),
    ].map(csvCell).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function emptyEdits() {
  return { version: 1, updated_at: null, jobs: {} };
}
