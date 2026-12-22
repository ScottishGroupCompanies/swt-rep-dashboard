/**
 * Zoho Books quote status for the sales table.
 * Stored quotes keep only number, status, and lastModified.
 */

const COMPANIES = new Set(["SWT", "SSG"]);
const MAX_QUOTES = 20000;

function clip(value, max) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .slice(0, max);
}

export function quoteStatusCompany(value) {
  const company = clip(value, 8).toUpperCase();
  return COMPANIES.has(company) ? company : "";
}

export function prepareQuoteStatus(body) {
  const company = quoteStatusCompany(body?.company);
  if (!company) return { ok: false, errors: ["company must be SWT or SSG."] };
  if (!Array.isArray(body?.quotes)) return { ok: false, errors: ["quotes must be an array."] };
  if (body.quotes.length > MAX_QUOTES) return { ok: false, errors: ["Too many quotes."] };
  const quotes = [];
  for (const raw of body.quotes) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const number = clip(raw.number, 80);
    const status = clip(raw.status, 40).toLowerCase();
    if (!number || !status) continue;
    quotes.push({
      number,
      status,
      lastModified: clip(raw.lastModified ?? raw.last_modified, 40),
    });
  }
  return {
    ok: true,
    snapshot: {
      company,
      fetchedAt: clip(body.fetchedAt, 40) || null,
      updated_at: new Date().toISOString(),
      quotes,
    },
  };
}

export function quoteMatchesJob(quoteNumber, jobNumber) {
  const quote = clip(quoteNumber, 80).toUpperCase();
  const job = clip(jobNumber, 80).toUpperCase();
  if (!quote || !job) return false;
  return quote === job || quote.startsWith(`${job}-`);
}

function accepted(status) {
  const key = clip(status, 40).toLowerCase();
  return key === "accepted" || key === "invoiced";
}

function modifiedAt(value) {
  const time = Date.parse(value || "");
  return Number.isFinite(time) ? time : 0;
}

/** Prefer accepted or invoiced. Otherwise the most recently modified match. */
export function pickQuoteStatus(jobNumber, quotes) {
  const matches = (quotes || []).filter((quote) => quoteMatchesJob(quote?.number, jobNumber));
  if (!matches.length) return null;
  const preferred = matches.filter((quote) => accepted(quote.status));
  const pool = preferred.length ? preferred : matches;
  return [...pool].sort((a, b) => modifiedAt(b.lastModified) - modifiedAt(a.lastModified) || String(a.number).localeCompare(String(b.number)))[0];
}

export function quoteStatusLabel(status) {
  const key = clip(status, 40).toLowerCase();
  if (!key) return "";
  if (key === "sent") return "Sent / Pending Customer Approval";
  if (key === "accepted" || key === "invoiced") return "Accepted";
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export function quoteStatusTone(status) {
  const key = clip(status, 40).toLowerCase();
  if (key === "sent") return "sent";
  if (key === "accepted" || key === "invoiced") return "accepted";
  return "other";
}

export function attachJobQuoteStatus(job, quotes) {
  const match = pickQuoteStatus(job?.quote, quotes);
  if (!match) return { ...job, quoteStatus: "", quoteStatusTone: "" };
  return {
    ...job,
    quoteStatus: quoteStatusLabel(match.status),
    quoteStatusTone: quoteStatusTone(match.status),
  };
}
