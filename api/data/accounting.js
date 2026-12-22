import {
  applySubmission,
  baselineBreakdown,
  buildPayroll,
  canSeeAccounting,
  currentPeriod,
  emptyEdits,
  findRow,
  listJobs,
  overlayEdit,
  payrollCsv,
  periodForDate,
  listIssue,
  repDecision,
  workflowFor,
  accountingStage,
} from "../../src/accounting.js";
import { isJennyName } from "../../src/approved-commissions.js";
import { resolveCalculatorJob } from "../../src/quote-resolve.js";
import { queryOf, readJson, vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";
import { readAccountingEdits, readApprovals, readCommission, readQuoteMatches, storageMode, writeAccountingEdits, writeApprovals, writeQuoteMatches } from "../lib/store.js";
import { approvalProcessAllowed, commissionViewAllowed } from "../../src/approval-process.js";
import { latestAdminMark, recordAdminMark, recordSend, sendIsCurrent } from "../../src/approval.js";
import { rememberMatch } from "../../src/quote-resolve.js";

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
  let matches = null;
  try {
    matches = await readQuoteMatches();
  } catch {
    matches = null;
  }
  const calculator = await resolveCalculatorJob(row, matches);
  if (calculator?.job && calculator.status !== "demo") {
    const next = rememberMatch(matches, row, calculator);
    if (JSON.stringify(next?.matches || {}) !== JSON.stringify(matches?.matches || {})) {
      try { await writeQuoteMatches(next); } catch { /* The breakdown still opens if the match cache cannot be saved. */ }
    }
  }
  return calculator;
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
  const item = { company: row.company, jobNo: row.job_no || "", zoho: row.zoho || "", quote: row.zoho || row.job_no || "", id: `${row.company}:${row.job_no || row.zoho || ""}` };
  const send = sendIsCurrent(item, approvals, edits.jobs?.[job.id]);
  return {
    ...job,
    workflow: workflowFor(row, {
      response: repDecision(row, approvals),
      flags: job.flags,
      edit: edits.jobs?.[job.id],
      send,
      adminMark: latestAdminMark(item, approvals),
    }),
  };
}

function sendRecord(row, viewer, demo) {
  return {
    rep: row.rep || "",
    company: row.company,
    quote: row.zoho || row.job_no || "",
    sentBy: viewer.name || "",
    sentAt: new Date().toISOString(),
    demo: demo === true || String(row.rep || "").trim().toLowerCase() === "jenny",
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
  if (!commissionViewAllowed(viewer)) {
    return { status: 403, body: { error: "Commission views are closed until January 1, 2027." } };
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
  return read(req, scoped, viewer);
}

async function save(req, viewer, loaded) {
  const body = await readJson(req);
  const view = queryOf(req).view || body?.view || "";
  if ((body?.action === "sent-to-rep" || body?.action === "admin-approved") && !approvalProcessAllowed(viewer, view)) {
    return { status: 403, body: { error: "Commission approval is closed until January 1, 2027." } };
  }
  if (body?.action === "sent-to-rep" && Array.isArray(body.jobs)) {
    let approvals = loaded.approvals || { version: 1, responses: [], sends: [] };
    const edits = { ...loaded.edits, jobs: { ...(loaded.edits.jobs || {}) } };
    const sent = [];
    for (const rawId of body.jobs) {
      const id = String(rawId || "").trim();
      const row = findRow(loaded.commission, id);
      if (!row || row.admin_approved !== false) continue;
      const record = sendRecord(row, viewer, loaded.demo);
      approvals = recordSend(approvals, record);
      const prior = edits.jobs[id] || {};
      edits.jobs[id] = { ...prior, sentToRepAt: record.sentAt, sentBy: record.sentBy, updated_by: viewer.name };
      sent.push(id);
    }
    edits.updated_at = new Date().toISOString();
    edits.version = 1;
    try {
      await writeApprovals(approvals);
      await writeAccountingEdits(edits);
    } catch (error) {
      if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
      return { status: 502, body: { error: "The send could not be saved." } };
    }
    return { status: 200, body: { ok: true, sent, demoView: Boolean(loaded.demo) } };
  }
  const id = String(body?.job || "").trim();
  const row = findRow(loaded.commission, id);
  if (!row) return { status: 404, body: { error: "Unknown commission job." } };
  const calculator = await calculatorFor(row);
  const edits = { ...loaded.edits, jobs: { ...(loaded.edits.jobs || {}) } };
  if (body.action === "admin-approved") {
    const item = { company: row.company, jobNo: row.job_no || "", zoho: row.zoho || "", quote: row.zoho || row.job_no || "", rep: row.rep || "" };
    const send = sendIsCurrent(item, loaded.approvals, edits.jobs[id]);
    const response = repDecision(row, loaded.approvals);
    const stage = accountingStage(row, { send, response, adminMark: latestAdminMark(item, loaded.approvals) });
    if (stage !== "agreed") return { status: 400, body: { error: "Mark admin approved after the rep agrees." } };
    const record = {
      rep: row.rep || "",
      company: row.company,
      quote: row.zoho || row.job_no || "",
      markedBy: viewer.name || "",
      markedAt: new Date().toISOString(),
      demo: loaded.demo === true || String(row.rep || "").trim().toLowerCase() === "jenny",
    };
    try {
      await writeApprovals(recordAdminMark(loaded.approvals, record));
    } catch (error) {
      if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
      return { status: 502, body: { error: "The approval could not be saved." } };
    }
    const approvals = await readApprovals();
    return { status: 200, body: { ok: true, demoView: Boolean(loaded.demo), job: presentJob(row, calculator, edits, approvals) } };
  }
  if (body.action === "sent-to-rep") {
    if (row.admin_approved !== false) return { status: 400, body: { error: "Admin-approved jobs are already counted." } };
    const record = sendRecord(row, viewer, loaded.demo);
    const prior = edits.jobs[id] || {};
    edits.jobs[id] = { ...prior, sentToRepAt: record.sentAt, sentBy: record.sentBy, updated_by: viewer.name };
    try {
      await writeApprovals(recordSend(loaded.approvals, record));
    } catch (error) {
      if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
      return { status: 502, body: { error: "The send could not be saved." } };
    }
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
  const approvals = body.action === "sent-to-rep" ? await readApprovals() : loaded.approvals;
  return { status: 200, body: { ok: true, demoView: Boolean(loaded.demo), job: presentJob(row, calculator, edits, approvals) } };
}

async function read(req, loaded, viewer) {
  const query = queryOf(req);
  const approvalProcess = approvalProcessAllowed(viewer, query.view);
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
    return { status: 200, body: { tab: "job", demoView: Boolean(loaded.demo), approvalProcess, job: presentJob(row, calculator, loaded.edits, loaded.approvals) } };
  }
  const filters = {
    company: String(query.company || "all").toUpperCase() === "ALL" ? "all" : String(query.company || "all").toUpperCase(),
    rep: query.rep || "all",
    status: query.status || "all",
    q: query.q || "",
    stage: approvalProcess ? query.stage || "" : "",
  };
  if (filters.company !== "all" && filters.company !== "SWT" && filters.company !== "SSG") {
    return { status: 400, body: { error: "Company must be SWT or SSG." } };
  }
  const listed = listJobs(loaded.commission, filters, loaded.approvals, loaded.edits);
  for (const job of listed.jobs || []) {
    if (job.company !== "SWT") continue;
    const row = findRow(loaded.commission, job.id);
    if (!row) continue;
    const calculator = await calculatorFor(row);
    const breakdown = baselineBreakdown(row, calculator);
    job.zoho = breakdown.header?.zoho || job.zoho;
    job.jobNo = breakdown.jobNo || job.jobNo;
    job.quoteStatusLabel = breakdown.quoteStatusLabel || "";
    job.quoteCheck = breakdown.quoteCheck || null;
    job.issue = listIssue(breakdown);
    job.needsCheck = Boolean(job.issue);
    job.flags = [...new Set([...(job.flags || []), ...(breakdown.flags || [])])];
    job.math = {
      list: breakdown.amounts?.list ?? null,
      charged: breakdown.amounts?.charged ?? null,
      commission: breakdown.amounts?.commission ?? null,
      listNote: breakdown.listNote || "",
    };
  }
  return {
    status: 200,
    body: {
      tab: "jobs",
      demoView: Boolean(loaded.demo),
      approvalProcess,
      ...listed,
      stages: approvalProcess ? listed.stages : [],
      stageCounts: approvalProcess ? listed.stageCounts : {},
      filters,
    },
  };
}

export default vercel(handle);
