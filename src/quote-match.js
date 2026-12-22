/**
 * Match a commission-sheet row to one calculator job.
 * A sheet quote or job number wins. Otherwise the match needs one candidate
 * with the same rep, a close customer name, a close date, and a close amount.
 * Ambiguous rows stay unmatched.
 */

const DATE_WINDOW_DAYS = 21;

function norm(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function firstName(value) {
  return norm(value).split(" ")[0] || "";
}

export function sheetQuote(row) {
  const blob = `${row?.zoho || ""} ${row?.job_no || row?.jobNo || ""}`;
  const match = blob.match(/WT-\d+(?:-[A-Za-z0-9]+)?/i);
  return match ? match[0].toUpperCase().replace(/-QT\d+$/i, "") : "";
}

export function matchKey(row) {
  return [
    norm(row?.company),
    norm(row?.rep),
    norm(row?.job_no || row?.jobNo),
    norm(row?.zoho),
    norm(row?.client),
    norm(row?.date_sold || row?.date),
    String(row?.job_total ?? row?.jobTotal ?? ""),
  ].join("|");
}

function parseDay(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const us = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (us) return Date.UTC(Number(us[3]), Number(us[1]) - 1, Number(us[2]));
  return null;
}

function daysApart(left, right) {
  const a = parseDay(left);
  const b = parseDay(right);
  if (a == null || b == null) return null;
  return Math.abs(a - b) / 86400000;
}

function sheetAmount(row) {
  if (row?.jobTotal != null && row.job_total == null) return Number(row.jobTotal);
  const cents = Number(row?.job_total);
  return Number.isFinite(cents) ? cents / 100 : null;
}

function amountClose(sheet, job) {
  if (sheet == null || !Number.isFinite(sheet)) return false;
  const candidates = [job?.commissionableAmount, job?.quoteAmount, job?.charged, job?.preFeeCharged]
    .map((value) => (value == null || value === "" ? null : Number(value)))
    .filter((value) => value != null && Number.isFinite(value));
  if (!candidates.length) return false;
  return candidates.some((amount) => {
    const tolerance = Math.max(1, Math.abs(sheet) * 0.01, Math.abs(amount) * 0.01);
    return Math.abs(amount - sheet) <= tolerance || Math.abs(amount * 1.04 - sheet) <= tolerance || Math.abs(amount - sheet * 1.04) <= tolerance;
  });
}

function customerClose(sheetName, jobName) {
  const left = norm(sheetName).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const right = norm(jobName).replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (!left || !right) return false;
  if (left === right || left.includes(right) || right.includes(left)) return true;
  const tokens = left.split(" ").filter((token) => token.length >= 4);
  return tokens.length > 0 && tokens.every((token) => right.includes(token));
}

function repClose(sheetRep, job) {
  const sheet = firstName(sheetRep);
  if (!sheet) return false;
  return [job?.rep, job?.repName, job?.salesperson].some((name) => firstName(name) === sheet);
}

function dateClose(row, job) {
  const sheetDate = row?.date_sold || row?.date;
  const jobDate = job?.estimateDate || job?.quoteDate || job?.date || job?.acceptedDate || job?.dateSold;
  const gap = daysApart(sheetDate, jobDate);
  if (gap == null) return null;
  return gap <= DATE_WINDOW_DAYS;
}

export function confidentMatch(row, jobs) {
  const candidates = (jobs || []).filter((job) => {
    const status = String(job?.status || "").toLowerCase();
    if (status === "draft") return false;
    if (!job?.quoteNumber && !job?.estimateNumber) return false;
    if (!repClose(row?.rep, job)) return false;
    if (!customerClose(row?.client, job?.customer || job?.client)) return false;
    const dated = dateClose(row, job);
    if (dated === false) return false;
    return amountClose(sheetAmount(row), job);
  });
  const quotes = [...new Set(candidates.map((job) => String(job.quoteNumber || job.estimateNumber || "").toUpperCase().replace(/-QT\d+$/i, "")).filter(Boolean))];
  if (quotes.length !== 1) return null;
  return candidates.find((job) => String(job.quoteNumber || job.estimateNumber || "").toUpperCase().startsWith(quotes[0])) || candidates[0];
}

export function quoteFromJob(job) {
  const quote = String(job?.quoteNumber || job?.estimateNumber || "").toUpperCase();
  const match = quote.match(/WT-\d+/);
  return match ? match[0] : "";
}
