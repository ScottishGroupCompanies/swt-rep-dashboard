import { approvalSentToRep, attachApprovalResponses, sendIsCurrent, splitAnsweredApprovals } from "../../src/approval.js";
import { readAccountingEdits } from "../lib/store.js";
import { commissionView, isJennyName, rowsForRep } from "../../src/approved-commissions.js";
import { attachApprovalMath, attachCommissionMath } from "../../src/commission-math.js";
import { COMPANIES, companyLabel } from "../../src/reps.js";
import { mergeSales } from "../../src/sales.js";
import { buildDashboard, fullNameForKey } from "../../src/view.js";
import { queryOf, vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";
import { readApprovals, readCommission, readHistoryAll, readQuoteMatches, readQuoteStatus, readSnapshot, writeQuoteMatches } from "../lib/store.js";
import { attachJobQuoteStatus } from "../../src/quote-status.js";
import { approvalProcessOpen, commissionViewAllowed } from "../../src/approval-process.js";

function emptySnapshot() {
  return {
    swt: { generated_at: null, jobs: [] },
    ssg: { generated_at: null, jobs: [] },
    shi: { generated_at: null, jobs: [] },
    reps: { generated_at: null, reps: [] },
    updated_at: null,
  };
}

async function loadCommission() {
  try {
    return await readCommission();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return null;
    return { unavailable: true };
  }
}

export async function handle(req) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return { status: 405, body: { error: "Method not allowed." } };
  }
  const viewer = await resolveViewer(req);
  const rejected = rejectViewer(viewer);
  if (rejected) return rejected;
  if (viewer.role === "accounting") {
    if (!commissionViewAllowed(viewer)) {
      return {
        status: 200,
        body: {
          role: "accounting",
          viewer: viewer.name,
          accountingOnly: false,
          companies: [],
          commission: { status: "hidden" },
          message: "Commission views are closed until January 1, 2027.",
        },
      };
    }
    return {
      status: 200,
      body: {
        role: "accounting",
        viewer: viewer.name,
        accountingOnly: true,
        companies: [],
        commission: { status: "hidden" },
      },
    };
  }
  const query = queryOf(req);
  const session = scopeSession(viewer, query);

  let snapshot;
  try {
    snapshot = await readSnapshot();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Sales data could not be read." } };
  }
  let history;
  try {
    history = await readHistoryAll();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Sales data could not be read." } };
  }
  const commissionStore = await loadCommission();
  const hasHistory = ["swt", "ssg", "shi"].some((key) => history?.[key]?.jobs?.length);
  if (!snapshot && !hasHistory) {
    if (session.role === "rep") {
      return hideCommissionViews(
        await attachQuoteStatuses(
          await attachApprovals(annotate(buildDashboard(emptySnapshot(), session, query, commissionStore), viewer), session, commissionStore, query, emptySnapshot()),
          session,
        ),
        viewer,
      );
    }
    return hideCommissionViews(annotate({
      status: 200,
      body: {
        empty: true,
        role: session.role,
        viewer: session.name,
        companies: ["SGC", ...COMPANIES].map((id) => ({ id, label: companyLabel(id) })),
        commission: commissionView(commissionStore, null, { all: session.role === "admin", omitDemo: true }),
      },
    }, viewer), viewer);
  }
  return hideCommissionViews(
    await attachQuoteStatuses(
      await attachApprovals(annotate(buildDashboard(mergeSales(snapshot || emptySnapshot(), history), session, query, commissionStore), viewer), session, commissionStore, query, snapshot),
      session,
    ),
    viewer,
  );
}

function hideCommissionViews(result, viewer) {
  if (!result?.body || commissionViewAllowed(viewer)) return result;
  result.body.commission = { status: "hidden" };
  delete result.body.canAccount;
  result.body.accountingOnly = false;
  return result;
}

async function attachQuoteStatuses(result, session) {
  const body = result?.body;
  if (!body || result.status !== 200) return result;
  if (isJennyName(session?.rep)) return result;
  const company = String(body.company || "").toUpperCase();
  if (company !== "SWT" && company !== "SSG") return result;
  let stored = null;
  try {
    stored = await readQuoteStatus(company);
  } catch {
    stored = null;
  }
  const quotes = Array.isArray(stored?.quotes) ? stored.quotes : [];
  if (Array.isArray(body.jobs)) body.jobs = body.jobs.map((job) => attachJobQuoteStatus(job, quotes));
  if (Array.isArray(body.recent)) body.recent = body.recent.map((job) => attachJobQuoteStatus(job, quotes));
  return result;
}

function mathRepName(session, query, snapshot, commissionStore) {
  if (session?.role === "rep" && session.rep) return session.rep;
  if (session?.role === "admin" && query?.rep) {
    const fromSales = fullNameForKey(snapshot, String(query.rep));
    if (fromSales) return fromSales;
    const key = String(query.rep).trim().toLowerCase();
    const match = (commissionStore?.reps || []).find((entry) => String(entry?.rep || "").trim().toLowerCase() === key || String(entry?.rep || "").trim().toLowerCase().startsWith(`${key} `));
    return match?.rep || "";
  }
  return "";
}

async function attachApprovals(result, session, commissionStore, query, snapshot) {
  let commission = result?.body?.commission;
  if (!commission || commission.status !== "ready") return result;
  const demoPreview = result.body?.personalDemo === true && String(query?.view || "") === "demo";
  if (!approvalProcessOpen() && !demoPreview) {
    commission.approval = null;
    return result;
  }
  if (session?.role === "rep" && isJennyName(session.rep)) {
    let marks = [];
    try {
      const storedMarks = await readApprovals();
      marks = Array.isArray(storedMarks?.adminMarks) ? storedMarks.adminMarks : [];
    } catch {
      marks = [];
    }
    if (marks.length) {
      commission = commissionView(commissionStore, session.rep, { approval: "demo", demoApproved: marks });
      result.body.commission = commission;
    }
  }
  const rep = mathRepName(session, query, snapshot, commissionStore);
  const rows = rep ? rowsForRep(commissionStore, rep) : [];
  let matches = null;
  try {
    matches = await readQuoteMatches();
  } catch {
    matches = null;
  }
  const before = JSON.stringify(matches?.matches || {});
  if (rep && commission.scope !== "all") {
    const attached = await attachCommissionMath(commission, rows, matches);
    matches = attached.store;
  }
  const approval = commission.approval;
  if (!approval?.open || !Array.isArray(approval.items) || !approval.items.length) {
    if (JSON.stringify(matches?.matches || {}) !== before) {
      try { await writeQuoteMatches(matches); } catch { /* The dashboard still opens if the match cache cannot be saved. */ }
    }
    return result;
  }
  let stored = null;
  try {
    stored = await readApprovals();
  } catch {
    stored = null;
  }
  const approvedMath = await attachApprovalMath(attachApprovalResponses(approval.items, stored), rows, rep, matches);
  matches = approvedMath.store;
  if (JSON.stringify(matches?.matches || {}) !== before) {
    try { await writeQuoteMatches(matches); } catch { /* The dashboard still opens if the match cache cannot be saved. */ }
  }
  let edits = null;
  try {
    edits = await readAccountingEdits();
  } catch {
    edits = null;
  }
  const sent = approvedMath.items
    .filter((item) => approvalSentToRep(item, stored, edits?.jobs?.[`${item.company}:${item.jobNo || item.zoho || ""}`]))
    .map((item) => {
      const send = sendIsCurrent(item, stored, edits?.jobs?.[`${item.company}:${item.jobNo || item.zoho || ""}`]);
      if (item.response && send && (item.response.at || "") < (send.sentAt || "")) {
        const { response, ...rest } = item;
        return rest;
      }
      return item;
    });
  const split = splitAnsweredApprovals(sent);
  approval.items = split.waiting;
  approval.answered = split.answered.map((item) => ({
    company: item.company,
    jobNo: item.jobNo || "",
    quote: item.quote || "",
  }));
  return result;
}

function scopeSession(viewer, query) {
  if (viewer.demoRep && query.view === "demo") {
    return { name: viewer.name, role: "rep", rep: viewer.demoRep };
  }
  return { name: viewer.name, role: viewer.role, rep: viewer.rep };
}

function annotate(result, viewer) {
  if (!result?.body || typeof result.body !== "object") return result;
  if (viewer.role === "admin" || viewer.role === "accounting") result.body.canAccount = true;
  if (viewer.demoRep) {
    result.body.demoRep = viewer.demoRep;
    result.body.personalDemo = isJennyName(viewer.demoRep);
  }
  return result;
}

export default vercel(handle);
