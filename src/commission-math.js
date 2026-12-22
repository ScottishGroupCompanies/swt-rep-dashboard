/**
 * Commission math for a rep's own quotes.
 * SWT lines come from the calculator on the server. SSG uses the sheet.
 * The API key never leaves the server.
 */
import { baselineBreakdown, calculatorQuote, round2 } from "./accounting.js";
import { demoCalculatorJob } from "./demo-lines.js";
import { computeCommission } from "./commission.js";
import { fetchCalculatorJob } from "./swt-calculator.js";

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

async function calculatorFor(row) {
  if (row.company !== "SWT") return { status: "ssg", job: null, quote: "" };
  const demo = demoCalculatorJob(row);
  if (demo) return demo;
  const quote = calculatorQuote(row);
  if (!quote) return { status: "not_found", job: null, quote: "" };
  return fetchCalculatorJob(quote);
}

function publicLines(lines) {
  return (lines || [])
    .filter((line) => line.kind !== "fee")
    .map((line) => ({
      room: line.room || "",
      film: line.film || "",
      itemName: line.itemName || "",
      description: line.description || "",
      sqft: line.sqft ?? "",
      price: line.price ?? "",
      listPrice: line.listPrice ?? "",
      flags: line.flags || "",
      kind: line.kind || "film",
    }));
}

export function sheetMath(row) {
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
    note: row?.company === "SSG" ? "SSG uses the commission sheet: sale, rate, and commission." : "",
  };
}

export function mathFromCalculator(row, calculator) {
  if (row?.company !== "SWT" || !calculator?.job) {
    const sheet = sheetMath(row);
    if (row?.company === "SWT") sheet.note = calculator?.status === "demo" ? sheet.note : "Calculator lines are not available for this quote. Sheet sale and commission are shown.";
    return sheet;
  }
  const job = baselineBreakdown(row, calculator);
  const charged = job.amounts?.charged ?? null;
  const list = job.amounts?.list ?? null;
  const rate = job.amounts?.rate ?? null;
  const math = rate == null || charged == null
    ? null
    : computeCommission(rate, charged, list, {
      managerApproved: job.amounts?.managerApproved === true,
      paidByCard: job.amounts?.paidByCard === true,
    });
  const bulk = (job.lines || []).find((line) => line.kind === "other" && /bulk discount/i.test(line.film || ""));
  return {
    company: "SWT",
    source: calculator.status === "demo" ? "demo" : "calculator",
    charged,
    list,
    bulkDiscount: bulk ? bulk.price : 0,
    overUnderPercent: overUnderPercent(charged, list),
    tier: math?.status || "",
    tierRule: tierRule(math?.status, job.amounts?.managerApproved === true),
    managerApproved: job.amounts?.managerApproved === true,
    cardFee: math?.cardFeeApplied ? math.creditCardFee : 0,
    rate,
    commission: math?.commission ?? job.amounts?.commission ?? null,
    sheetCommission: dollars(row.total_comm),
    lines: publicLines(job.lines),
    note: calculator.status === "demo" ? "Demo film lines. These quotes are not Zoho estimates." : "",
  };
}

export async function mathForRow(row) {
  if (!row) return null;
  if (row.company !== "SWT") return sheetMath(row);
  let calculator;
  try {
    calculator = await calculatorFor(row);
  } catch {
    calculator = { status: "error", job: null };
  }
  return mathFromCalculator(row, calculator);
}

function sameJob(row, company, jobNo, zoho) {
  if (company && row.company !== company) return false;
  const keys = [jobNo, zoho].map((value) => String(value || "").trim()).filter(Boolean);
  return keys.some((key) => key === row.job_no || key === row.zoho);
}

function findStored(rows, company, jobNo, zoho) {
  return (rows || []).find((row) => sameJob(row, company, jobNo, zoho)) || null;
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

export async function attachRowMath(publicRows, storedRows) {
  const list = Array.isArray(publicRows) ? publicRows : [];
  return mapLimit(list, 4, async (row) => {
    const stored = findStored(storedRows, row.company, row.jobNo, row.zoho);
    if (!stored) return row;
    return { ...row, math: await mathForRow(stored) };
  });
}

export async function attachCommissionMath(commission, storedRows) {
  if (!commission || commission.status !== "ready" || commission.scope === "all") return commission;
  for (const company of ["swt", "ssg"]) {
    if (commission[company]?.rows) commission[company].rows = await attachRowMath(commission[company].rows, storedRows);
  }
  return commission;
}

export async function attachApprovalMath(items, storedRows, rep) {
  const list = Array.isArray(items) ? items : [];
  return mapLimit(list, 4, async (item) => {
    const stored = (storedRows || []).find((row) => {
      if (rep && String(row.rep || "").trim().toLowerCase() !== String(rep).trim().toLowerCase()) return false;
      if (row.admin_approved !== false) return false;
      return sameJob(row, item.company, item.jobNo, item.zoho || item.quote);
    });
    if (!stored) return { ...item, lines: item.lines || [], math: null };
    const math = await mathForRow(stored);
    return { ...item, math, lines: math?.lines || [], lineSummary: null };
  });
}
