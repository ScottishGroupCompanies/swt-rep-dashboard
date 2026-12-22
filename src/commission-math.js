/**
 * Commission math for a rep's own quotes.
 * SWT lines come from the calculator on the server. SSG uses the sheet.
 * The API key never leaves the server.
 */
import { baselineBreakdown, round2 } from "./accounting.js";
import { computeCommission } from "./commission.js";
import { resolveCalculatorJob, rememberMatch } from "./quote-resolve.js";
import { quoteFromJob } from "./quote-match.js";

function dollars(cents) {
  if (cents == null || cents === "") return null;
  const amount = Number(cents);
  return Number.isFinite(amount) ? round2(amount / 100) : null;
}

function sheetRate(row) {
  const text = String(row?.percent ?? "").replace("%", "").trim();
  if (text) {
    const amount = Number(text);
    if (Number.isFinite(amount) && amount !== 0) return Math.abs(amount) <= 1 ? amount : round2(amount) / 100;
  }
  const sale = dollars(row?.job_total);
  const commission = dollars(row?.total_comm);
  if (!sale) return null;
  return round2(commission / sale * 10000) / 10000;
}

function tierRule(status, managerApproved) {
  if (status === "ok" || status === "oversold") return "At or over list: rate × charged.";
  if (status === "undersold") return "Under list by less than 10%: rate × list − 0.5 × shortfall.";
  if (status === "below_floor") return "10% or more under list: $0 unless a manager approved it.";
  if (status === "manager_approved" || managerApproved) return "Manager approved: rate × charged.";
  if (status === "list_not_verified") return "List not verified: rate × charged.";
  return "Commission follows the SWT tier rules.";
}

function overUnderPercent(charged, list) {
  if (charged == null || list == null || !list) return null;
  return round2(((charged - list) / list) * 100);
}

function publicLines(lines) {
  return (lines || [])
    .filter((line) => line.kind !== "fee")
    .map((line) => ({
      room: line.room || "",
      film: line.film || "",
      itemName: line.itemName || "",
      description: line.description || "",
      width: line.width ?? "",
      height: line.height ?? "",
      qty: line.qty ?? "",
      sqft: line.sqft ?? "",
      sellPerSf: line.sellPerSf ?? "",
      price: line.price ?? "",
      listPrice: line.listPrice ?? "",
      flags: line.flags || "",
      kind: line.kind || "film",
    }));
}

export function sheetMath(row, note = "") {
  const sale = dollars(row?.job_total) ?? 0;
  const commission = dollars(row?.total_comm) ?? 0;
  const rate = sheetRate(row);
  return {
    company: row?.company === "SSG" ? "SSG" : row?.company || "",
    source: "sheet",
    sale,
    rate,
    commission,
    charged: dollars(row?.charged),
    list: dollars(row?.list_price),
    lines: [],
    note: note || (row?.company === "SSG" ? "SSG uses the commission sheet: sale, rate, and commission." : ""),
  };
}

export function mathFromCalculator(row, calculator) {
  if (row?.company !== "SWT" || !calculator?.job) {
    const unmatched = calculator?.status === "unmatched" || calculator?.status === "not_found";
    return sheetMath(row, unmatched ? "No matching quote found." : "Calculator lines are not available for this quote. Sheet sale and commission are shown.");
  }
  const job = baselineBreakdown(row, calculator);
  const charged = job.amounts?.charged ?? null;
  const list = job.amounts?.list ?? null;
  const rate = job.amounts?.rate ?? null;
  const summary = job.amounts || {};
  const math = rate == null || charged == null
    ? null
    : computeCommission(rate, charged, list, {
      managerApproved: job.amounts?.managerApproved === true,
      paidByCard: job.amounts?.paidByCard === true,
    });
  const bulk = (job.lines || []).find((line) => line.kind === "other" && /bulk discount/i.test(line.film || ""));
  const fee = (job.lines || []).filter((line) => line.kind === "fee").reduce((total, line) => total + (Number(line.price) || 0), 0);
  const warnings = [];
  for (const line of job.lines || []) {
    if (String(line.flags || "").includes("Film is missing")) warnings.push("Film is missing.");
    if (String(line.flags || "").includes("Square footage is missing")) warnings.push("Square footage is missing.");
  }
  if (math?.status === "list_not_verified") warnings.push("List not verified.");
  const flags = [...(job.flags || [])];
  if (math?.status === "list_not_verified" && !flags.includes("List not verified")) flags.push("List not verified");
  return {
    company: "SWT",
    source: calculator.status === "demo" ? "demo" : "calculator",
    quote: job.header?.zoho || quoteFromJob(calculator.job) || calculator.quote || "",
    jobNumber: calculator.job?.jobNumber || row.job_no || "",
    dateSold: row.date_sold || calculator.job?.dateSold || calculator.job?.acceptedDate || "",
    location: job.header?.location || calculator.job?.location || "",
    filmType: calculator.job?.filmType || "",
    booksStatus: calculator.job?.status || "",
    quoteAmount: job.amounts?.totalCost ?? calculator.job?.quoteAmount ?? null,
    charged,
    list,
    bulkDiscount: bulk ? bulk.price : 0,
    overUnderPercent: overUnderPercent(charged, list),
    tier: math?.status || "",
    tierRule: tierRule(math?.status, job.amounts?.managerApproved === true),
    managerApproved: job.amounts?.managerApproved === true,
    cardFee: math?.cardFeeApplied ? math.creditCardFee : 0,
    excludedFee: round2(fee),
    rate,
    commission: job.amounts?.commission ?? math?.commission ?? null,
    sheetSale: dollars(row.job_total),
    sheetCommission: dollars(row.total_comm),
    filmTotal: summary.filmTotal ?? null,
    attachment: summary.attachment ?? null,
    other: summary.other ?? null,
    cBond: summary.cBond ?? null,
    subtotal: summary.subtotal ?? null,
    fee: summary.fee ?? null,
    totalCost: summary.totalCost ?? null,
    deposit: summary.deposit ?? 0,
    balanceDue: summary.balanceDue ?? null,
    difference: summary.difference ?? null,
    differencePercent: summary.differencePercent ?? null,
    commissionOverUnder: summary.commissionOverUnder ?? null,
    paidByCard: summary.paidByCard === true,
    listNote: job.listNote || "",
    quoteStatusLabel: job.quoteStatusLabel || "",
    mismatches: job.mismatches || [],
    flags: [...flags, ...(job.mismatches || [])],
    warnings: [...new Set([...(job.listNote ? [job.listNote] : []), ...(job.quoteStatusLabel ? [job.quoteStatusLabel] : []), ...warnings])],
    lines: publicLines(job.lines),
    note: calculator.status === "demo" ? "Demo film lines. These quotes are not Zoho estimates." : "",
  };
}

export async function mathForRow(row, store = null) {
  if (!row) return { math: null, calculator: null, store };
  if (row.company !== "SWT") return { math: sheetMath(row), calculator: null, store };
  let calculator;
  try {
    calculator = await resolveCalculatorJob(row, store);
  } catch {
    calculator = { status: "error", job: null };
  }
  const nextStore = calculator?.job && calculator.status !== "demo" ? rememberMatch(store, row, calculator) : store;
  return { math: mathFromCalculator(row, calculator), calculator, store: nextStore };
}

function sameJob(row, company, jobNo, zoho) {
  if (company && row.company !== company) return false;
  const keys = [jobNo, zoho].map((value) => String(value || "").trim()).filter(Boolean);
  if (!keys.length) return false;
  return keys.some((key) => key === row.job_no || key === row.zoho);
}

function sameSale(row, publicRow) {
  if (publicRow?.company && row.company !== publicRow.company) return false;
  if (publicRow?.client && String(row.client || "") !== String(publicRow.client || "")) return false;
  if (publicRow?.date && String(row.date_sold || "") !== String(publicRow.date || "")) return false;
  const sale = dollars(row.job_total);
  return sale != null && publicRow?.jobTotal != null && Math.abs(sale - Number(publicRow.jobTotal)) < 0.02;
}

function findStored(rows, publicRow) {
  const numbered = (rows || []).find((row) => sameJob(row, publicRow.company, publicRow.jobNo, publicRow.zoho || publicRow.jobNo));
  if (numbered) return numbered;
  const loose = (rows || []).filter((row) => sameSale(row, publicRow));
  return loose.length === 1 ? loose[0] : null;
}

async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await worker(items[index], index);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(workers);
  return out;
}

function matchedQuote(math) {
  const quote = String(math?.quote || "");
  return /^WT-\d+/i.test(quote) ? quote.toUpperCase().replace(/-QT\d+$/i, "") : "";
}

function displayJobNo(row, math) {
  if (!row.jobNo && matchedQuote(math)) return matchedQuote(math);
  return row.jobNo || row.zoho || "";
}

export async function attachRowMath(publicRows, storedRows, store = null) {
  const list = Array.isArray(publicRows) ? publicRows : [];
  let nextStore = store;
  const rows = await mapLimit(list, 4, async (row) => {
    const stored = findStored(storedRows, row);
    if (!stored) return row;
    const resolved = await mathForRow(stored, nextStore);
    nextStore = resolved.store;
    return { ...row, zoho: matchedQuote(resolved.math) || row.zoho || "", jobNo: displayJobNo(row, resolved.math), math: resolved.math };
  });
  return { rows, store: nextStore };
}

export async function attachCommissionMath(commission, storedRows, store = null) {
  if (!commission || commission.status !== "ready" || commission.scope === "all") return { commission, store };
  let nextStore = store;
  for (const company of ["swt", "ssg"]) {
    if (commission[company]?.rows) {
      const attached = await attachRowMath(commission[company].rows, storedRows, nextStore);
      commission[company].rows = attached.rows;
      nextStore = attached.store;
    }
  }
  if (commission.pending?.rows) {
    const attached = await attachRowMath(commission.pending.rows, storedRows, nextStore);
    commission.pending.rows = attached.rows;
    nextStore = attached.store;
  }
  return { commission, store: nextStore };
}

export async function attachApprovalMath(items, storedRows, rep, store = null) {
  const list = Array.isArray(items) ? items : [];
  let nextStore = store;
  const rows = await mapLimit(list, 4, async (item) => {
    const stored = (storedRows || []).find((row) => {
      if (rep && String(row.rep || "").trim().toLowerCase() !== String(rep).trim().toLowerCase()) return false;
      if (row.admin_approved !== false) return false;
      if (sameJob(row, item.company, item.jobNo, item.zoho || item.quote)) return true;
      return sameSale(row, { company: item.company, client: item.client, date: item.date, jobTotal: item.sale });
    });
    if (!stored) return { ...item, lines: item.lines || [], math: null };
    const resolved = await mathForRow(stored, nextStore);
    nextStore = resolved.store;
    return {
      ...item,
      quote: item.quote || matchedQuote(resolved.math),
      jobNo: item.jobNo || matchedQuote(resolved.math),
      math: resolved.math,
      lines: resolved.math?.lines || [],
      lineSummary: null,
    };
  });
  return { items: rows, store: nextStore };
}
