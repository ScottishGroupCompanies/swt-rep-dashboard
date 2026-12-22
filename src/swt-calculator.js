/**
 * Read-only client for the SWT commission calculator.
 * GET https://swt-commission-calculator.vercel.app/api/v1/jobs/:quote
 * The key is SWT_COMMISSION_API_KEY. This module never writes to Zoho.
 */
import { getEnv } from "../api/lib/env.js";

const DEFAULT_BASE = "https://swt-commission-calculator.vercel.app";

let fetchForTests = null;

export function setCalculatorFetchForTests(fn) {
  fetchForTests = fn;
}

export function calculatorConfig() {
  const key = getEnv("SWT_COMMISSION_API_KEY").trim();
  const base = (getEnv("SWT_COMMISSION_API_BASE").trim() || DEFAULT_BASE).replace(/\/$/, "");
  return { key, base, configured: Boolean(key) };
}

async function calculatorGet(path, deps = {}) {
  const config = deps.config || calculatorConfig();
  if (!config.configured) return { status: "missing_key", body: null };
  const fetchImpl = deps.fetch || fetchForTests || fetch;
  let response;
  try {
    response = await fetchImpl(`${config.base}${path}`, {
      headers: {
        Authorization: `Bearer ${config.key}`,
        Accept: "application/json",
      },
    });
  } catch {
    return { status: "error", body: null };
  }
  if (response.status === 401 || response.status === 403) return { status: "unauthorized", body: null };
  if (response.status === 404) return { status: "not_found", body: null };
  if (!response.ok) return { status: "error", body: null };
  try {
    return { status: "ok", body: await response.json() };
  } catch {
    return { status: "error", body: null };
  }
}

export async function fetchCalculatorJobs(filters = {}, deps = {}) {
  const params = new URLSearchParams();
  if (filters.rep) params.set("rep", String(filters.rep));
  if (filters.q) params.set("q", String(filters.q));
  if (filters.from) params.set("from", String(filters.from));
  if (filters.to) params.set("to", String(filters.to));
  const query = params.toString();
  const result = await calculatorGet(`/api/v1/jobs${query ? `?${query}` : ""}`, deps);
  if (result.status !== "ok") return { status: result.status, jobs: [], fetchedAt: null };
  const jobs = Array.isArray(result.body?.jobs) ? result.body.jobs : [];
  return { status: "ok", jobs, fetchedAt: result.body?.fetchedAt || null, truncated: result.body?.truncated === true };
}

export async function fetchCalculatorJob(quote, deps = {}) {
  const quoteText = String(quote || "").trim();
  if (!quoteText) return { status: "not_found", quote: "", job: null };
  const config = deps.config || calculatorConfig();
  if (!config.configured) return { status: "missing_key", quote: quoteText, job: null };
  const fetchImpl = deps.fetch || fetchForTests || fetch;
  let response;
  try {
    response = await fetchImpl(`${config.base}/api/v1/jobs/${encodeURIComponent(quoteText)}`, {
      headers: {
        Authorization: `Bearer ${config.key}`,
        Accept: "application/json",
      },
    });
  } catch {
    return { status: "error", quote: quoteText, job: null };
  }
  if (response.status === 401 || response.status === 403) return { status: "unauthorized", quote: quoteText, job: null };
  if (response.status === 404) return { status: "not_found", quote: quoteText, job: null };
  if (!response.ok) return { status: "error", quote: quoteText, job: null };
  let body;
  try {
    body = await response.json();
  } catch {
    return { status: "error", quote: quoteText, job: null };
  }
  const jobs = Array.isArray(body?.jobs) ? body.jobs : [];
  const job = jobs[0] || null;
  if (!job) return { status: "not_found", quote: quoteText, job: null, fetchedAt: body?.fetchedAt || null };
  return {
    status: "ok",
    quote: quoteText,
    fetchedAt: body?.fetchedAt || null,
    job: { ...job, fetchedAt: body?.fetchedAt || null },
  };
}
