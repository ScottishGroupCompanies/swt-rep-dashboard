/**
 * Commission rows from a rep's SWT / SSG sheet.
 * Every data row is stored. Approved rows feed the commission totals.
 * Unapproved rows stay available for the pending list.
 * Jenny's sheet is a demo. Her personal sales and charts use approved rows only.
 * Unapproved demo rows are the Approve queue and stay out of totals and payouts.
 * Amounts are integer cents.
 */
import { payrollDate, periodForDate, periodFromPayCell, periodLabel } from "./accounting.js";
import { canonicalDate } from "./months.js";
import { asOfDay, denverToday, groupPayouts, paidDate, payoutState, totalsFromPublic } from "./payouts.js";
import { firstName } from "./reps.js";
import { allJobs } from "./sales.js";
import { hideKatie, repLabel } from "./swt-reps.js";

export const JENNY_REP = "Jenny";

const MAX_ROWS = 20000;
const MAX_REPS = 500;
const COMPANIES = ["SWT", "SSG"];

const HEADER_FIELDS = [
  ["client", ["client", "customer"]],
  ["job_no", ["job #", "job#", "job no", "job no.", "job number"]],
  ["date_sold", ["date sold"]],
  ["job_total", ["job total", "pre fee $", "pre fee", "post tax", "pre tax $", "pre tax", "amount pre tax"]],
  ["total_comm", ["total comm", "total commission", "comm"]],
  ["first_commission", ["1st commission", "1st comm", "first commission", "first comm"]],
  ["second_commission", ["2nd commission", "2nd comm", "second commission", "second comm"]],
  ["third_commission", ["3rd commission", "3rd comm", "third commission", "third comm"]],
  ["validated", ["validated"]],
  ["first_pay_period", ["1st pay period", "1st payroll period", "first pay period", "1st comm period"]],
  ["second_pay_period", ["2nd pay period", "2nd payroll period", "second pay period", "2nd comm period"]],
  ["third_pay_period", ["3rd pay period", "3rd payroll period", "third pay period", "3rd comm period"]],
  ["notes", ["notes", "note"]],
  ["loc", ["loc", "location"]],
  ["over_under", ["over/under", "over under", "over-under", "o/u"]],
  ["admin_approved", ["admin approved"]],
  ["charged", ["charged", "amount charged", "charged $", "charged amount"]],
  ["list_price", ["list", "list price", "list $", "list price $"]],
  ["percent", ["percent", "pct", "%", "comm %", "commission %", "comm percent", "rate", "comm rate"]],
  ["pay_period", ["pay period", "payroll period", "comm period", "commission period"]],
];

const TRUE_VALUES = new Set(["true", "yes", "y", "x", "1", "checked", "on", "✓", "✔", "☑"]);

function normalizeName(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function isJennyName(name) {
  return normalizeName(name) === JENNY_REP.toLowerCase();
}

export function sameRep(left, right) {
  const a = normalizeName(left);
  const b = normalizeName(right);
  return Boolean(a) && a === b;
}

export function repNamesFromSnapshot(snapshot) {
  const names = [];
  const seen = new Set();
  const add = (value) => {
    const text = clip(value, 120);
    const key = normalizeName(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    names.push(text);
  };
  for (const row of snapshot?.reps?.reps || []) add(row?.rep);
  for (const job of allJobs(snapshot)) add(job?.rep);
  return names;
}

/**
 * Map an uploaded label onto one dashboard rep.
 * Full names match ignoring case and extra spaces.
 * A single first name matches only when one dashboard rep has that first name.
 * An unknown name is kept as typed so a demo rep can exist before any sales row.
 */
export function canonicalRepName(uploaded, knownReps = []) {
  const raw = clip(uploaded, 120);
  const wanted = normalizeName(raw);
  if (!wanted) return "";
  const known = [];
  const seen = new Set();
  for (const name of knownReps || []) {
    const text = clip(name, 120);
    const key = normalizeName(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    known.push(text);
  }
  const exact = known.filter((name) => normalizeName(name) === wanted);
  if (exact.length >= 1) return exact[0];
  if (!wanted.includes(" ")) {
    const matches = known.filter((name) => firstName(name).toLowerCase() === wanted);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      return { error: "matches more than one dashboard rep. Send the full name." };
    }
  }
  return raw;
}

export function checked(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0 || value == null) return false;
  const text = String(value).replace(/\u00a0/g, " ").trim().toLowerCase();
  if (!text) return false;
  return TRUE_VALUES.has(text);
}

function clip(value, max) {
  return String(value ?? "").replace(/\u00a0/g, " ").trim().slice(0, max);
}

function normalizeHeader(value) {
  return clip(value, 80)
    .toLowerCase()
    .replace(/[:*]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function companyOf(value) {
  const text = clip(value, 80).toUpperCase();
  if (text === "SWT" || text === "SSG") return text;
  if (text.includes("STAIN")) return "SSG";
  if (text.includes("TINT")) return "SWT";
  return COMPANIES.includes(text) ? text : null;
}

function yearOf(value, tab) {
  const source = `${value ?? ""} ${tab ?? ""}`;
  const match = source.match(/(?:19|20)\d{2}/);
  return match ? match[0] : "";
}

function percentText(value) {
  const text = clip(value, 40);
  if (!text || text === "-" || text.toLowerCase() === "n/a") return "";
  if (text.includes("%")) return text.replace(/\s+/g, "");
  const amount = Number(text.replace(/[$,\s]/g, ""));
  if (!Number.isFinite(amount)) return text;
  const shown = Math.abs(amount) < 1 ? amount * 100 : amount;
  const digits = Number.isInteger(shown) ? String(shown) : shown.toFixed(2).replace(/\.?0+$/, "").replace(/\.$/, "");
  return `${digits}%`;
}

function columnMoney(index, raw, field) {
  if (index[field] == null) return null;
  return moneyCents(cell(raw, index[field]));
}

function moneyCents(value) {
  if (value == null || value === "") return 0;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 100);
  }
  let text = String(value).replace(/\u00a0/g, " ").trim();
  if (!text || text === "-" || text.toLowerCase() === "n/a") return 0;
  const negative = /^\(.*\)$/.test(text) || text.startsWith("-");
  text = text.replace(/[$,\s]/g, "").replace(/[()]/g, "").replace(/^-/, "");
  if (!text) return 0;
  const amount = Number(text);
  if (!Number.isFinite(amount)) return 0;
  return Math.round((negative ? -amount : amount) * 100);
}

function dateSold(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = clip(value, 40);
  if (!text) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) {
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  return canonicalDate(text) || "";
}

function locateHeaders(headers) {
  if (!Array.isArray(headers)) return { error: "headers must be an array." };
  const index = {};
  const paid = [];
  const paidChecks = [];
  headers.forEach((header, position) => {
    const key = normalizeHeader(header);
    if (!key) return;
    if (key === "comm paid" || key === "commission paid") {
      paid.push(position);
      return;
    }
    if ((key === "1st pd date" || key === "1st paid date") && index.firstPaidDate == null) {
      index.firstPaidDate = position;
      return;
    }
    if ((key === "2nd pd date" || key === "2nd paid date") && index.secondPaidDate == null) {
      index.secondPaidDate = position;
      return;
    }
    if ((key === "3rd pd date" || key === "3rd paid date" || key === "third pd date" || key === "third paid date") && index.thirdPaidDate == null) {
      index.thirdPaidDate = position;
      return;
    }
    if ((key === "dh vrfy" || key === "ah" || key === "ah vrfy" || key === "bp") && !paidChecks.includes(position)) {
      paidChecks.push(position);
      return;
    }
    if ((/^zoho\b/.test(key) || key === "quote" || key === "quote #" || key === "quote no" || key === "quote no." || key === "quote number") && index.zoho == null) {
      index.zoho = position;
      return;
    }
    if (
      (key === "admin approved date" || key === "admin approved on" || key === "date admin approved") &&
      index.admin_approved_on == null
    ) {
      index.admin_approved_on = position;
      return;
    }
    for (const [field, aliases] of HEADER_FIELDS) {
      if (aliases.includes(key) && index[field] == null) index[field] = position;
    }
  });
  if (index.admin_approved == null) return { error: "Admin Approved column is required." };
  const checks = assignPaidChecks(index, paidChecks);
  return { index, paid: assignPaid(index, paid), ...checks };
}

function assignPaidChecks(index, checks) {
  const firstAt = index.firstPaidDate ?? -1;
  const secondAt = index.secondPaidDate ?? -1;
  const thirdAt = index.thirdPaidDate ?? -1;
  let firstPaidCheck = -1;
  let secondPaidCheck = -1;
  let thirdPaidCheck = -1;
  for (const position of checks) {
    if (thirdAt >= 0 && position > thirdAt && thirdPaidCheck < 0) {
      thirdPaidCheck = position;
      continue;
    }
    if (secondAt >= 0 && position > secondAt && (thirdAt < 0 || position < thirdAt) && secondPaidCheck < 0) {
      secondPaidCheck = position;
      continue;
    }
    if (firstAt >= 0 && position > firstAt && (secondAt < 0 || position < secondAt) && firstPaidCheck < 0) {
      firstPaidCheck = position;
      continue;
    }
    if (firstPaidCheck < 0) firstPaidCheck = position;
    else if (secondPaidCheck < 0) secondPaidCheck = position;
    else if (thirdPaidCheck < 0) thirdPaidCheck = position;
  }
  return {
    firstPaidDate: firstAt,
    secondPaidDate: secondAt,
    thirdPaidDate: thirdAt,
    firstPaidCheck,
    secondPaidCheck,
    thirdPaidCheck,
  };
}

function assignPaid(index, paidIndexes) {
  const firstAt = index.first_commission ?? -1;
  const secondAt = index.second_commission ?? -1;
  const thirdAt = index.third_commission ?? -1;
  let firstPaid = -1;
  let secondPaid = -1;
  let thirdPaid = -1;
  const leftover = [];
  for (const position of paidIndexes) {
    if (thirdAt >= 0 && position > thirdAt && thirdPaid < 0) {
      thirdPaid = position;
      continue;
    }
    if (secondAt >= 0 && position > secondAt && (thirdAt < 0 || position < thirdAt) && secondPaid < 0) {
      secondPaid = position;
      continue;
    }
    if (firstAt >= 0 && position > firstAt && (secondAt < 0 || position < secondAt) && firstPaid < 0) {
      firstPaid = position;
      continue;
    }
    leftover.push(position);
  }
  for (const position of leftover) {
    if (firstPaid < 0) firstPaid = position;
    else if (secondPaid < 0) secondPaid = position;
    else if (thirdPaid < 0) thirdPaid = position;
  }
  return { firstPaid, secondPaid, thirdPaid };
}

function cell(row, position) {
  if (!Array.isArray(row) || position == null || position < 0) return "";
  return row[position];
}

function blankRow(row) {
  if (!Array.isArray(row)) return false;
  return row.every((value) => clip(value, 20) === "");
}

function touchRep(bucket, rep) {
  const key = normalizeName(rep);
  if (!key || bucket.byRep.has(key)) return;
  bucket.byRep.set(key, { rep, rows: [], companies: new Set() });
}

function noteCompany(bucket, rep, company) {
  touchRep(bucket, rep);
  const entry = bucket.byRep.get(normalizeName(rep));
  if (entry && company) entry.companies.add(company);
}

function pushRow(bucket, rep, row) {
  const key = normalizeName(rep);
  const entry = bucket.byRep.get(key) || { rep, rows: [], companies: new Set() };
  if (!entry.companies) entry.companies = new Set();
  entry.rows.push(row);
  bucket.byRep.set(key, entry);
  if (row.admin_approved) bucket.approved += 1;
  else bucket.pending += 1;
}

function readPayout(raw, datePos, checkPos, paidPos) {
  const date = paidDate(cell(raw, datePos)) || paidDate(cell(raw, paidPos)) || null;
  const legacy = !date && [cell(raw, datePos), cell(raw, checkPos), cell(raw, paidPos)].some((value) => checked(value));
  return { date, paid: Boolean(date) || legacy };
}

function paidFlags(raw, located) {
  const first = readPayout(raw, located.firstPaidDate, located.firstPaidCheck, located.paid?.firstPaid);
  const second = readPayout(raw, located.secondPaidDate, located.secondPaidCheck, located.paid?.secondPaid);
  const third = readPayout(raw, located.thirdPaidDate, located.thirdPaidCheck, located.paid?.thirdPaid);
  return {
    first_paid_date: first.date,
    first_paid: first.paid,
    second_paid_date: second.date,
    second_paid: second.paid,
    third_paid_date: third.date,
    third_paid: third.paid,
  };
}

function inferDateColumn(rows, index, headers = []) {
  const neighbors = new Set();
  (headers || []).forEach((header, at) => {
    if (!normalizeHeader(header)) neighbors.add(at);
  });
  const addNeighbors = (at) => {
    if (at == null || at < 0) return;
    if (at > 0) neighbors.add(at - 1);
    neighbors.add(at + 1);
  };
  addNeighbors(index.loc);
  addNeighbors(index.zoho);
  const used = new Set(Object.values(index).filter((value) => typeof value === "number" && value >= 0));
  if (index.date_sold != null) used.delete(index.date_sold);
  const data = (rows || []).filter((row) => Array.isArray(row) && !blankRow(row));
  let best = null;
  let bestCount = 0;
  for (const column of neighbors) {
    if (used.has(column)) continue;
    const count = data.filter((row) => dateSold(cell(row, column))).length;
    if (count > bestCount) {
      best = column;
      bestCount = count;
    }
  }
  return bestCount > 0 ? best : null;
}

function sheetRow(raw, located, company, year, tab) {
  const { index } = located;
  const paid = paidFlags(raw, located);
  return {
    company,
    year,
    tab,
    job_no: clip(cell(raw, index.job_no), 80),
    zoho: clip(cell(raw, index.zoho), 80),
    pay_period: clip(cell(raw, index.pay_period), 40),
    client: clip(cell(raw, index.client), 200),
    loc: clip(cell(raw, index.loc), 80),
    date_sold: dateSold(cell(raw, index.date_sold)),
    job_total: moneyCents(cell(raw, index.job_total)),
    total_comm: moneyCents(cell(raw, index.total_comm)),
    over_under: columnMoney(index, raw, "over_under"),
    charged: columnMoney(index, raw, "charged"),
    list_price: columnMoney(index, raw, "list_price"),
    percent: index.percent == null ? "" : percentText(cell(raw, index.percent)),
    first_commission: moneyCents(cell(raw, index.first_commission)),
    first_paid_date: paid.first_paid_date,
    first_paid: paid.first_paid,
    second_commission: moneyCents(cell(raw, index.second_commission)),
    second_paid_date: paid.second_paid_date,
    second_paid: paid.second_paid,
    second_pay_period: clip(cell(raw, index.second_pay_period), 40),
    third_commission: moneyCents(cell(raw, index.third_commission)),
    third_paid_date: paid.third_paid_date,
    third_paid: paid.third_paid,
    third_pay_period: clip(cell(raw, index.third_pay_period), 40),
    first_pay_period: clip(cell(raw, index.first_pay_period), 40),
    validated: index.validated == null ? false : checked(cell(raw, index.validated)),
    validated_on_sheet: index.validated != null,
    notes: clip(cell(raw, index.notes), 1000),
    admin_approved: checked(cell(raw, index.admin_approved)),
    admin_approved_on: dateSold(cell(raw, index.admin_approved_on)),
  };
}

function readSheets(rep, sheets, where, bucket, errors) {
  if (!Array.isArray(sheets) || sheets.length === 0) {
    errors.push(`${where}.sheets must include at least one year tab.`);
    return;
  }
  touchRep(bucket, rep);
  sheets.forEach((sheet, sheetIndex) => {
    const label = `${where}.sheets[${sheetIndex}]`;
    if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) {
      errors.push(`${label} must be an object.`);
      return;
    }
    const company = companyOf(sheet.company);
    if (!company) {
      errors.push(`${label}.company must be SWT or SSG.`);
      return;
    }
    const located = locateHeaders(sheet.headers);
    if (located.error) {
      errors.push(`${label}: ${located.error}`);
      return;
    }
    noteCompany(bucket, rep, company);
    if (Array.isArray(sheet.rows)) {
      const labelled = located.index.date_sold;
      const hasDates = labelled != null && sheet.rows.some((row) => Array.isArray(row) && dateSold(cell(row, labelled)));
      if (!hasDates) {
        const inferred = inferDateColumn(sheet.rows, located.index, sheet.headers);
        if (inferred != null) located.index.date_sold = inferred;
      }
    }
    if (!Array.isArray(sheet.rows)) {
      errors.push(`${label}.rows must be an array.`);
      return;
    }
    const year = yearOf(sheet.year, sheet.tab);
    const tab = clip(sheet.tab, 40) || (year ? `${company} ${year}` : company);
    bucket.sheets += 1;
    sheet.rows.forEach((raw, rowIndex) => {
      if (bucket.approved + bucket.pending >= MAX_ROWS) {
        if (!bucket.capped) {
          errors.push("Too many commission rows.");
          bucket.capped = true;
        }
        return;
      }
      if (blankRow(raw)) return;
      if (!Array.isArray(raw)) {
        errors.push(`${label}.rows[${rowIndex}] must be an array.`);
        return;
      }
      pushRow(bucket, rep, sheetRow(raw, located, company, year, tab));
    });
  });
}

function optionalDollars(raw, ...keys) {
  const present = keys.some((key) => raw[key] != null && raw[key] !== "");
  if (!present) return null;
  for (const key of keys) {
    if (raw[key] != null && raw[key] !== "") return moneyCents(raw[key]);
  }
  return null;
}

function normalizedPayout(raw, which) {
  const camel = which;
  const dateRaw = raw[`${which}_paid_date`] ?? raw[`${camel}PaidDate`];
  const flagRaw = raw[`${which}_paid`] ?? raw[`${camel}Paid`];
  const date = paidDate(dateRaw) || paidDate(flagRaw) || null;
  const legacy = !date && checked(flagRaw);
  return { date, paid: Boolean(date) || legacy };
}

function normalizedRow(raw, company) {
  const year = yearOf(raw.year, raw.tab);
  const tab = clip(raw.tab, 40) || (year ? `${company} ${year}` : company);
  const first = normalizedPayout(raw, "first");
  const second = normalizedPayout(raw, "second");
  const third = normalizedPayout(raw, "third");
  return {
    company,
    year,
    tab,
    job_no: clip(raw.job_no ?? raw.jobNo, 80),
    zoho: clip(raw.zoho ?? raw.zoho_no ?? raw.zohoNo, 80),
    pay_period: clip(raw.pay_period ?? raw.payPeriod, 40),
    client: clip(raw.client, 200),
    loc: clip(raw.loc ?? raw.location, 80),
    date_sold: dateSold(raw.date_sold ?? raw.dateSold),
    job_total: moneyCents(raw.job_total ?? raw.jobTotal),
    total_comm: moneyCents(raw.total_comm ?? raw.totalComm),
    over_under: optionalDollars(raw, "over_under", "overUnder"),
    charged: optionalDollars(raw, "charged"),
    list_price: optionalDollars(raw, "list_price", "listPrice"),
    percent: percentText(raw.percent ?? raw.comm_percent ?? raw.commPercent),
    first_commission: moneyCents(raw.first_commission ?? raw.firstCommission),
    first_paid_date: first.date,
    first_paid: first.paid,
    second_commission: moneyCents(raw.second_commission ?? raw.secondCommission),
    second_paid_date: second.date,
    second_paid: second.paid,
    second_pay_period: clip(raw.second_pay_period ?? raw.secondPayPeriod, 40),
    third_commission: moneyCents(raw.third_commission ?? raw.thirdCommission),
    third_paid_date: third.date,
    third_paid: third.paid,
    third_pay_period: clip(raw.third_pay_period ?? raw.thirdPayPeriod, 40),
    first_pay_period: clip(raw.first_pay_period ?? raw.firstPayPeriod, 40),
    validated: checked(raw.validated),
    validated_on_sheet: raw.validated_on_sheet === true || raw.validatedOnSheet === true || raw.validated != null,
    notes: clip(raw.notes, 1000),
    admin_approved: checked(raw.admin_approved ?? raw.adminApproved),
    admin_approved_on: dateSold(raw.admin_approved_on ?? raw.adminApprovedOn),
  };
}

function readNormalized(rows, bucket, errors) {
  rows.forEach((raw, index) => {
    if (bucket.approved + bucket.pending >= MAX_ROWS) {
      if (!bucket.capped) {
        errors.push("Too many commission rows.");
        bucket.capped = true;
      }
      return;
    }
    const where = `rows[${index}]`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`${where} must be an object.`);
      return;
    }
    const rep = clip(raw.rep, 120);
    if (!rep) {
      errors.push(`${where}.rep is required.`);
      return;
    }
    const company = companyOf(raw.company);
    if (!company) {
      errors.push(`${where}.company must be SWT or SSG.`);
      return;
    }
    const resolved = canonicalRepName(rep, bucket.knownReps);
    if (resolved?.error) {
      errors.push(`${where}.rep ${resolved.error}`);
      return;
    }
    noteCompany(bucket, resolved, company);
    pushRow(bucket, resolved, normalizedRow(raw, company));
  });
}

function finish(body, bucket, errors) {
  if (bucket.byRep.size > MAX_REPS) errors.push("Too many reps.");
  if (bucket.approved + bucket.pending > MAX_ROWS) errors.push("Too many commission rows.");
  if (errors.length) return { ok: false, errors: errors.slice(0, 12) };
  const reps = [...bucket.byRep.values()]
    .map((entry) => ({
      rep: entry.rep,
      companies: [...(entry.companies || [])].sort(),
      rows: entry.rows,
    }))
    .sort((a, b) => a.rep.localeCompare(b.rep));
  return {
    ok: true,
    snapshot: {
      version: 1,
      updated_at: new Date().toISOString(),
      generated_at: typeof body.generated_at === "string" ? body.generated_at.slice(0, 40) : null,
      reps,
    },
    counts: {
      reps: reps.length,
      sheets: bucket.sheets,
      approved: bucket.approved,
      pending: bucket.pending,
    },
  };
}

export function prepareCommissionSnapshot(body, options = {}) {
  const errors = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, errors: ["Body must be a JSON object."] };
  }
  const hasReps = body.reps != null;
  const hasRows = body.rows != null;
  if (hasReps && hasRows) {
    return { ok: false, errors: ["Send either reps (sheet tabs) or rows (normalized), not both."] };
  }
  if (!hasReps && !hasRows) {
    return { ok: false, errors: ["Send reps (sheet tabs) or rows (normalized commissions)."] };
  }
  const bucket = { byRep: new Map(), approved: 0, pending: 0, sheets: 0, knownReps: options.knownReps || [] };
  if (hasRows) {
    if (!Array.isArray(body.rows)) return { ok: false, errors: ["rows must be an array."] };
    readNormalized(body.rows, bucket, errors);
    return finish(body, bucket, errors);
  }
  if (!Array.isArray(body.reps)) return { ok: false, errors: ["reps must be an array."] };
  body.reps.forEach((entry, index) => {
    const where = `reps[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${where} must be an object.`);
      return;
    }
    const rep = clip(entry.rep, 120);
    if (!rep) {
      errors.push(`${where}.rep is required.`);
      return;
    }
    const resolved = canonicalRepName(rep, bucket.knownReps);
    if (resolved?.error) {
      errors.push(`${where}.rep ${resolved.error}`);
      return;
    }
    readSheets(resolved, entry.sheets, where, bucket, errors);
  });
  return finish(body, bucket, errors);
}

function dollars(cents) {
  return (Number(cents) || 0) / 100;
}

function sumCents(rows, field) {
  return rows.reduce((total, row) => total + (Number(row[field]) || 0), 0);
}

function payoutPeriodLabel(row, payPeriod, paidDate) {
  const explicit = periodFromPayCell(payPeriod, row.year || row.date_sold || "");
  if (explicit) return { label: periodLabel(explicit), onSheet: true };
  if (paidDate) {
    const period = periodForDate(paidDate);
    if (period) return { label: periodLabel(period), onSheet: true };
  }
  return null;
}

function publicPayPeriod(row) {
  const pay = payrollDate(row);
  const period = pay.date ? periodForDate(pay.date) : null;
  const parts = [
    ["1st", payoutPeriodLabel(row, row.first_pay_period, row.first_paid_date), row.first_commission],
    ["2nd", payoutPeriodLabel(row, row.second_pay_period, row.second_paid_date), row.second_commission],
    ["3rd", payoutPeriodLabel(row, row.third_pay_period, row.third_paid_date), row.third_commission],
  ].filter(([, placed, amount]) => placed && Number(amount));
  const labels = [...new Set(parts.map(([, placed]) => placed.label))];
  const split = labels.length > 1;
  return {
    payPeriod: split ? parts.map(([name, placed]) => `${name} ${placed.label}`).join(" · ") : (period ? periodLabel(period) : ""),
    payPeriodOnSheet: split ? parts.every(([, placed]) => placed.onSheet) : Boolean(period) && pay.onSheet !== false && pay.source !== "computed",
  };
}

function toPublic(row, today, includeRep) {
  const first = payoutState(row.first_paid_date, row.first_paid, today);
  const second = payoutState(row.second_paid_date, row.second_paid, today);
  const third = payoutState(row.third_paid_date, row.third_paid, today);
  const publicRow = {
    company: row.company,
    year: row.year || "",
    tab: row.tab || "",
    jobNo: row.job_no || "",
    client: hideKatie(row.client || ""),
    date: row.date_sold || "",
    jobTotal: dollars(row.job_total),
    totalComm: dollars(row.total_comm),
    firstCommission: dollars(row.first_commission),
    firstPaidDate: first.date,
    firstStatus: first.status,
    firstPaid: first.status === "paid",
    secondCommission: dollars(row.second_commission),
    secondPaidDate: second.date,
    secondStatus: second.status,
    secondPaid: second.status === "paid",
    thirdCommission: dollars(row.third_commission),
    thirdPaidDate: third.date,
    thirdStatus: third.status,
    thirdPaid: third.status === "paid",
    validated: Boolean(row.validated),
    notes: hideKatie(row.notes || ""),
    ...publicPayPeriod(row),
  };
  if (includeRep) publicRow.name = repLabel(row.rep, row.company) || "";
  return publicRow;
}

function sortRows(rows) {
  return [...rows].sort((a, b) => {
    const year = String(b.year || "").localeCompare(String(a.year || ""));
    if (year) return year;
    const date = String(b.date_sold || "").localeCompare(String(a.date_sold || ""));
    if (date) return date;
    return String(a.job_no || "").localeCompare(String(b.job_no || ""));
  });
}

function usableRow(row) {
  return row && (row.company === "SWT" || row.company === "SSG");
}

function demoMarked(row, marks) {
  if (!isJennyName(row?.rep) || !Array.isArray(marks) || !marks.length) return false;
  const quote = String(row.zoho || row.job_no || "");
  return marks.some((mark) => mark?.demo === true && mark.company === row.company && (mark.quote === quote || mark.quote === row.job_no || mark.quote === row.zoho));
}

function isApproved(row, marks) {
  return row.admin_approved !== false || demoMarked(row, marks);
}

export function rowsForRep(store, repName) {
  if (!store || store.unavailable || !Array.isArray(store.reps) || !repName) return [];
  const match = store.reps.find((entry) => sameRep(entry?.rep, repName));
  if (!match || !Array.isArray(match.rows)) return [];
  return sortRows(match.rows.filter(usableRow).map((row) => ({ ...row, rep: match.rep })));
}

function rowsForAll(store) {
  if (!store || store.unavailable || !Array.isArray(store.reps)) return [];
  const rows = [];
  for (const entry of store.reps) {
    if (!entry?.rep || !Array.isArray(entry.rows)) continue;
    for (const row of entry.rows) {
      if (!usableRow(row)) continue;
      rows.push({ ...row, rep: entry.rep });
    }
  }
  return rows;
}

export function jennySalesJobs(store) {
  return rowsForRep(store, JENNY_REP)
    .filter((row) => row.admin_approved !== false)
    .map((row, index) => {
    const year = row.year || String(row.date_sold || "").slice(0, 4);
    const month = /^\d{4}-\d{2}/.test(row.date_sold || "") ? row.date_sold.slice(0, 7) : null;
    const loc = row.loc || "";
    const state = /^([A-Za-z]{2})\b/.exec(loc);
    return {
      company: row.company,
      rep: JENNY_REP,
      date_sold: row.date_sold || null,
      month,
      quote_no: row.job_no || null,
      job_name: row.client || row.job_no || "Untitled job",
      state: state ? state[1].toUpperCase() : loc || null,
      location: loc || null,
      job_type: null,
      amount: (Number(row.job_total) || 0) / 100,
      is_change_order: false,
      status: "",
      tab: year || String(row.tab || ""),
      year: year || null,
      row: index + 1,
    };
  });
}

export function repHasCommission(store, repName) {
  return rowsForRep(store, repName).length > 0;
}

function groupReps(rows, today) {
  const map = new Map();
  for (const row of rows) {
    const name = repLabel(row.rep, row.company) || "Rep";
    const entry = map.get(name) || { name, rows: [] };
    entry.rows.push(row);
    map.set(name, entry);
  }
  return [...map.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((entry) => {
      const publicRows = sortRows(entry.rows).map((row) => toPublic(row, today, false));
      return {
        name: entry.name,
        totals: totalsFromPublic(publicRows),
        rows: publicRows,
      };
    });
}

function companyBlock(rows, company, grouped, today) {
  const mine = sortRows(rows.filter((row) => row.company === company));
  const publicRows = mine.map((row) => toPublic(row, today, false));
  const block = { totals: totalsFromPublic(publicRows), rows: publicRows };
  if (grouped) block.reps = groupReps(mine, today);
  return block;
}

function approvalItem(row) {
  const zoho = row.zoho || "";
  const jobNo = row.job_no || "";
  const breakdown = [];
  if (row.list_price != null) breakdown.push({ label: "List", amount: dollars(row.list_price) });
  if (row.charged != null) breakdown.push({ label: "Charged", amount: dollars(row.charged) });
  if (row.over_under != null) breakdown.push({ label: "Over / under", amount: dollars(row.over_under) });
  if (row.percent) breakdown.push({ label: "Percent", text: row.percent });
  breakdown.push({ label: "Total commission", amount: dollars(row.total_comm) });
  return {
    id: `${row.company}:${jobNo || zoho}`,
    company: row.company,
    quote: zoho || jobNo,
    jobNo,
    zoho,
    client: hideKatie(row.client || ""),
    sale: dollars(row.job_total),
    commission: dollars(row.total_comm),
    firstCommission: dollars(row.first_commission),
    secondCommission: dollars(row.second_commission),
    thirdCommission: dollars(row.third_commission),
    breakdown,
  };
}

function approvalSection(rows, mode) {
  if (mode === "closed") return { open: false, items: [] };
  if (mode !== "demo") return null;
  return { open: true, items: sortRows(rows).map(approvalItem) };
}

function pendingView(rows, grouped) {
  const sorted = sortRows(rows);
  return {
    count: sorted.length,
    totalComm: dollars(sumCents(sorted, "total_comm")),
    jobTotal: dollars(sumCents(sorted, "job_total")),
    rows: sorted.map((row) => ({
      ...(grouped ? { name: repLabel(row.rep, row.company) || "" } : {}),
      company: row.company,
      year: row.year || "",
      jobNo: row.job_no || "",
      client: hideKatie(row.client || ""),
      date: row.date_sold || "",
      jobTotal: dollars(row.job_total),
      totalComm: dollars(row.total_comm),
      validated: Boolean(row.validated),
    })),
  };
}

export function commissionView(store, repName, options = {}) {
  const all = Boolean(options.all) && !repName;
  if (!repName && !all) return { status: "pick_rep" };
  if (store?.unavailable) return { status: "unavailable" };
  const today = asOfDay(options.today || denverToday());
  let rows = all ? rowsForAll(store) : rowsForRep(store, repName);
  if (options.omitDemo) rows = rows.filter((row) => !isJennyName(row.rep));
  const approved = rows.filter((row) => isApproved(row, options.demoApproved));
  const pending = rows.filter((row) => !isApproved(row, options.demoApproved));
  const publicRows = sortRows(approved).map((row) => toPublic(row, today, all));
  return {
    status: "ready",
    scope: all ? "all" : "rep",
    asOf: today,
    updatedAt: store?.updated_at || null,
    totals: totalsFromPublic(publicRows),
    schedule: groupPayouts(publicRows),
    swt: companyBlock(approved, "SWT", all, today),
    ssg: companyBlock(approved, "SSG", all, today),
    pending: pendingView(pending, all),
    approval: approvalSection(pending, options.approval),
  };
}

function storedCents(value) {
  if (value == null || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount) : null;
}

function cleanStoredRow(row) {
  if (!usableRow(row)) return null;
  return {
    company: row.company,
    year: clip(row.year, 4),
    tab: clip(row.tab, 40),
    job_no: clip(row.job_no, 80),
    zoho: clip(row.zoho, 80),
    pay_period: clip(row.pay_period, 40),
    client: clip(row.client, 200),
    loc: clip(row.loc, 80),
    date_sold: clip(row.date_sold, 40),
    job_total: Number(row.job_total) || 0,
    total_comm: Number(row.total_comm) || 0,
    over_under: storedCents(row.over_under),
    charged: storedCents(row.charged),
    list_price: storedCents(row.list_price),
    percent: clip(row.percent, 40),
    first_commission: Number(row.first_commission) || 0,
    first_paid_date: paidDate(row.first_paid_date),
    first_paid: Boolean(row.first_paid) || Boolean(paidDate(row.first_paid_date)),
    second_commission: Number(row.second_commission) || 0,
    second_paid_date: paidDate(row.second_paid_date),
    second_paid: Boolean(row.second_paid) || Boolean(paidDate(row.second_paid_date)),
    second_pay_period: clip(row.second_pay_period, 40),
    third_commission: Number(row.third_commission) || 0,
    third_paid_date: paidDate(row.third_paid_date),
    third_paid: Boolean(row.third_paid) || Boolean(paidDate(row.third_paid_date)),
    third_pay_period: clip(row.third_pay_period, 40),
    first_pay_period: clip(row.first_pay_period, 40),
    validated: Boolean(row.validated),
    validated_on_sheet: row.validated_on_sheet === true,
    notes: clip(row.notes, 1000),
    admin_approved: row.admin_approved !== false,
    admin_approved_on: dateSold(row.admin_approved_on) || "",
    admin_approved_at: dateSold(row.admin_approved_at) || "",
    approval_source: approvalSource(row.approval_source),
    commission_change: cleanCommissionChange(row.commission_change),
  };
}

const CHANGE_FIELDS = [
  ["total_comm", "Total commission"],
  ["first_commission", "1st commission"],
  ["second_commission", "2nd commission"],
  ["third_commission", "3rd commission"],
];

function cleanCommissionChange(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.fields)) return null;
  const fields = [];
  for (const item of value.fields) {
    const known = CHANGE_FIELDS.find(([field]) => field === item?.field);
    if (!known) continue;
    const oldCents = Number(item.old);
    const newCents = Number(item.new);
    if (!Number.isFinite(oldCents) || !Number.isFinite(newCents) || oldCents === newCents) continue;
    fields.push({ field: known[0], label: known[1], old: Math.round(oldCents), new: Math.round(newCents) });
  }
  if (!fields.length) return null;
  return { at: clip(value.at, 40), fields };
}

/** Record a total or payout change against the previous stored row. An unchanged re-ingest clears the marker. */
export function stampCommissionChange(prior, row, at) {
  if (!prior) return { ...row, commission_change: null };
  const fields = [];
  for (const [field, label] of CHANGE_FIELDS) {
    const before = Number(prior[field]) || 0;
    const after = Number(row[field]) || 0;
    if (before !== after) fields.push({ field, label, old: before, new: after });
  }
  if (!fields.length) return { ...row, commission_change: null };
  return { ...row, commission_change: { at: clip(at, 40), fields } };
}

function approvalSource(value) {
  const source = clip(value, 20);
  if (source === "column" || source === "first_seen" || source === "legacy") return source;
  return "";
}

function sameStoredJob(left, right) {
  if (!left || !right || left.company !== right.company) return false;
  const job = normalizeName(left.job_no);
  if (job && job === normalizeName(right.job_no)) return true;
  if (job || normalizeName(right.job_no)) return false;
  const zoho = normalizeName(left.zoho);
  if (zoho && zoho === normalizeName(right.zoho)) return true;
  return normalizeName(left.client) === normalizeName(right.client) && left.date_sold === right.date_sold && left.year === right.year;
}

/**
 * Admin Approved has no date on the historical sheet. A date column wins.
 * A row that changes from not approved to approved while we are ingesting
 * records that day. Rows that arrive already approved, or were approved
 * before this stamp existed, stay legacy so payroll can fall back to the
 * paid date and then the sale date.
 */
export function stampApproval(prior, row, today) {
  const column = dateSold(row.admin_approved_on) || "";
  if (!row.admin_approved) {
    return { ...row, admin_approved_on: column, admin_approved_at: "", approval_source: "" };
  }
  if (column) return { ...row, admin_approved_on: column, admin_approved_at: column, approval_source: "column" };
  if (prior?.admin_approved && prior.approval_source === "column" && prior.admin_approved_at) {
    return { ...row, admin_approved_at: prior.admin_approved_at, approval_source: "column" };
  }
  if (prior?.admin_approved && prior.approval_source === "first_seen" && prior.admin_approved_at) {
    return { ...row, admin_approved_at: prior.admin_approved_at, approval_source: "first_seen" };
  }
  if (prior && prior.admin_approved === false) {
    return { ...row, admin_approved_at: today, approval_source: "first_seen" };
  }
  return { ...row, admin_approved_at: "", approval_source: "legacy" };
}

export function mergeCommissionSnapshots(existing, incoming, options = {}) {
  const today = dateSold(options.now) || new Date().toISOString().slice(0, 10);
  const byRep = new Map();
  for (const entry of existing?.reps || []) {
    const rep = clip(entry?.rep, 120);
    const key = normalizeName(rep);
    if (!key) continue;
    byRep.set(key, { rep, rows: (entry.rows || []).map(cleanStoredRow).filter(Boolean) });
  }
  for (const entry of incoming?.reps || []) {
    const rep = clip(entry?.rep, 120);
    const key = normalizeName(rep);
    if (!key) continue;
    const incomingRows = (entry.rows || []).map(cleanStoredRow).filter(Boolean);
    const replaced = new Set(
      Array.isArray(entry.companies) && entry.companies.length
        ? entry.companies.filter((company) => company === "SWT" || company === "SSG")
        : incomingRows.map((row) => row.company),
    );
    const prior = byRep.get(key);
    const priorRows = prior?.rows || [];
    const changedAt = typeof incoming?.updated_at === "string" ? incoming.updated_at : today;
    const rows = incomingRows.map((row) => {
      const prior = priorRows.find((item) => sameStoredJob(item, row));
      return stampCommissionChange(prior, stampApproval(prior, row, today), changedAt);
    });
    const kept = priorRows.filter((row) => !replaced.has(row.company));
    const next = [...kept, ...rows];
    if (!next.length) byRep.delete(key);
    else byRep.set(key, { rep: prior?.rep || rep, rows: next });
  }
  const reps = [...byRep.values()]
    .filter((entry) => entry.rows.length)
    .sort((a, b) => a.rep.localeCompare(b.rep));
  return {
    version: 1,
    updated_at: incoming?.updated_at || new Date().toISOString(),
    generated_at: typeof incoming?.generated_at === "string" ? incoming.generated_at : null,
    reps,
  };
}
