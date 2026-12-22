import {
  applySubmission,
  baselineBreakdown,
  buildPayroll,
  calculatorQuote,
  canSeeAccounting,
  currentPeriod,
  emptyEdits,
  findRow,
  listJobs,
  overlayEdit,
  payrollCsv,
  periodForDate,
  repDecision,
  workflowFor,
} from "../../src/accounting.js";
import { isJennyName } from "../../src/approved-commissions.js";
import { demoCalculatorJob } from "../../src/demo-lines.js";
import { fetchCalculatorJob } from "../../src/swt-calculator.js";
import { queryOf, readJson, vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";
import { readAccountingEdits, readApprovals, readCommission, storageMode, writeAccountingEdits } from "../lib/store.js";

async function loadStore() {
  if (storageMode() === "unconfigured") {
    const error = new Error("Storage is not configured");
    error.code = "UNCONFIGURED";
    throw error;
  }
  const [commission, edits, approvals] = await Promise.all([readCommission(), readAccountingEdits(), readApprovals()]);
  return { commission, edits: edits?.jobs ? edits : emptyEdits(), approvals };
}

async function calculatorFor(row) {
  if (row.company !== "SWT") return { status: "ssg", job: null, quote: "" };
  const demo = demoCalculatorJob(row);
  if (demo) return demo;
  const quote = calculatorQuote(row);
  if (!quote) return { status: "not_found", job: null, quote: "" };
  return fetchCalculatorJob(quote);
}

function jennyDemo(viewer, query) {
  return Boolean(viewer?.demoRep && isJennyName(viewer.demoRep) && String(query?.view || "") === "demo");
}

function scopeCommission(store, demo) {
  if (!demo) return store;
  return { ...(store || {}), reps: (store?.reps || []).filter((entry) => isJennyName(entry?.rep)) };
}

function presentJob(row, calculator, edits, approvals) {
  const baseline = baselineBreakdown(row, calculator);
  const job = overlayEdit(baseline, edits.jobs?.[baseline.id]);
  return {
    ...job,
    workflow: workflowFor(row, {
      response: repDecision(row, approvals),
      flags: job.flags,
      edit: edits.jobs?.[job.id],
    }),
  };
}

export async function handle(req) {
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "POST") {
    return { status: 405, body: { error: "Method not allowed." } };
  }
  const viewer = await resolveViewer(req);
  const rejected = rejectViewer(viewer);
  if (rejected) return rejected;
  if (!canSeeAccounting(viewer.role)) {
    return { status: 403, body: { error: "Accounting is limited to admins and accounting." } };
  }

  let loaded;
  try {
    loaded = await loadStore();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Accounting data could not be read." } };
  }

  const demo = jennyDemo(viewer, queryOf(req));
  const scoped = { ...loaded, commission: scopeCommission(loaded.commission, demo), demo };
  if (req.method === "POST") return save(req, viewer, scoped);
  return read(req, scoped);
}

async function save(req, viewer, loaded) {
  const body = await readJson(req);
  const id = String(body?.job || "").trim();
  const row = findRow(loaded.commission, id);
  if (!row) return { status: 404, body: { error: "Unknown commission job." } };
  const calculator = await calculatorFor(row);
  const edits = { ...loaded.edits, jobs: { ...(loaded.edits.jobs || {}) } };
  if (body.action === "sent-to-rep") {
    const prior = edits.jobs[id] || {};
    edits.jobs[id] = { ...prior, sentToRepAt: prior.sentToRepAt || new Date().toISOString(), updated_by: viewer.name };
  } else if (body.revert === true) {
    delete edits.jobs[id];
  } else {
    const baseline = baselineBreakdown(row, calculator);
    const draft = applySubmission(baseline, body);
    if (!draft.editedFields.length) delete edits.jobs[id];
    else {
      edits.jobs[id] = {
        header: draft.header,
        lines: draft.lines,
        amounts: draft.amounts,
        editedFields: draft.editedFields,
        sentToRepAt: edits.jobs[id]?.sentToRepAt || "",
        updated_at: new Date().toISOString(),
        updated_by: viewer.name,
      };
    }
  }
  edits.updated_at = new Date().toISOString();
  edits.version = 1;
  try {
    await writeAccountingEdits(edits);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Accounting edits could not be saved." } };
  }
  return { status: 200, body: { ok: true, demoView: Boolean(loaded.demo), job: presentJob(row, calculator, edits, loaded.approvals) } };
}

async function read(req, loaded) {
  const query = queryOf(req);
  if (query.tab === "payroll") {
    const period = query.period ? periodForDate(query.period) : currentPeriod();
    if (query.period && !period) return { status: 400, body: { error: "Period must be YYYY-MM-DD." } };
    const payroll = buildPayroll(loaded.commission, loaded.edits, period);
    if (query.format === "csv") {
      return {
        status: 200,
        body: { filename: `payroll-${payroll.period.start}.csv`, csv: payrollCsv(payroll) },
      };
    }
    return { status: 200, body: { tab: "payroll", demoView: Boolean(loaded.demo), payroll } };
  }
  if (query.job) {
    const row = findRow(loaded.commission, query.job);
    if (!row) return { status: 404, body: { error: "Unknown commission job." } };
    const calculator = await calculatorFor(row);
    return { status: 200, body: { tab: "job", demoView: Boolean(loaded.demo), job: presentJob(row, calculator, loaded.edits, loaded.approvals) } };
  }
  const filters = {
    company: String(query.company || "all").toUpperCase() === "ALL" ? "all" : String(query.company || "all").toUpperCase(),
    rep: query.rep || "all",
    status: query.status || "all",
    q: query.q || "",
  };
  if (filters.company !== "all" && filters.company !== "SWT" && filters.company !== "SSG") {
    return { status: 400, body: { error: "Company must be SWT or SSG." } };
  }
  return {
    status: 200,
    body: { tab: "jobs", demoView: Boolean(loaded.demo), ...listJobs(loaded.commission, filters, loaded.approvals), filters },
  };
}

export default vercel(handle);
