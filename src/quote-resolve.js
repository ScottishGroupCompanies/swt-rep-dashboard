/**
 * Resolve a sheet row to a calculator job and remember confident matches.
 * The API key stays on the server. Cached quotes live in the dashboard store.
 */
import { demoCalculatorJob } from "./demo-lines.js";
import { confidentMatch, matchKey, quoteFromJob, sheetQuote } from "./quote-match.js";
import { fetchCalculatorJob, fetchCalculatorJobs } from "./swt-calculator.js";

const listCache = new Map();

function repQuery(rep) {
  return String(rep || "").trim().split(/\s+/)[0] || "";
}

async function jobsForRep(rep) {
  const key = repQuery(rep).toLowerCase();
  if (!key) return [];
  if (!listCache.has(key)) {
    listCache.set(key, fetchCalculatorJobs({ rep: repQuery(rep) }).then((result) => (result.status === "ok" ? result.jobs.filter((job) => String(job.status || "").toLowerCase() !== "draft") : [])));
  }
  return listCache.get(key);
}

export function clearQuoteResolveCache() {
  listCache.clear();
}

function cachedQuote(store, row) {
  const hit = store?.matches?.[matchKey(row)];
  return hit?.quote ? String(hit.quote) : "";
}

export async function resolveCalculatorJob(row, store = null) {
  if (row?.company !== "SWT") return { status: "ssg", job: null, quote: "" };
  const demo = demoCalculatorJob(row);
  if (demo) return demo;

  const direct = sheetQuote(row) || cachedQuote(store, row);
  if (direct) {
    const found = await fetchCalculatorJob(direct);
    if (found.job) return found;
    if (sheetQuote(row)) return found.status === "not_found" ? { status: "unmatched", job: null, quote: "" } : found;
  }

  const jobNumber = String(row?.job_no || row?.jobNo || "").trim();
  if (jobNumber && !sheetQuote(row)) {
    const listed = await fetchCalculatorJobs({ q: jobNumber, rep: repQuery(row.rep) });
    const exact = (listed.jobs || []).filter((job) => {
      const numbers = [job.jobNumber, job.jobId, job.estimateNumber, job.quoteNumber].map((value) => String(value || "").trim().toLowerCase());
      return numbers.includes(jobNumber.toLowerCase());
    });
    if (exact.length === 1) {
      const quote = quoteFromJob(exact[0]);
      if (quote) return fetchCalculatorJob(quote);
    }
  }

  const jobs = await jobsForRep(row?.rep);
  const matched = confidentMatch(row, jobs);
  const quote = quoteFromJob(matched);
  if (!quote) return { status: "unmatched", job: null, quote: "" };
  const found = await fetchCalculatorJob(quote);
  if (found.job) return found;
  return { status: "unmatched", job: null, quote: "" };
}

export function rememberMatch(store, row, calculator) {
  const quote = quoteFromJob(calculator?.job) || calculator?.quote || "";
  if (!quote || calculator?.status === "demo") return store;
  const matches = { ...(store?.matches || {}) };
  matches[matchKey(row)] = { quote, at: new Date().toISOString() };
  return { version: 1, updated_at: new Date().toISOString(), matches };
}
