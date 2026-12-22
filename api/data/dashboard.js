import { attachApprovalResponses, splitAgreedApprovals } from "../../src/approval.js";
import { commissionView, isJennyName, rowsForRep } from "../../src/approved-commissions.js";
import { attachApprovalMath, attachCommissionMath } from "../../src/commission-math.js";
import { COMPANIES, companyLabel } from "../../src/reps.js";
import { mergeSales } from "../../src/sales.js";
import { buildDashboard, fullNameForKey } from "../../src/view.js";
import { queryOf, vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";
import { readApprovals, readCommission, readHistoryAll, readSnapshot } from "../lib/store.js";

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
      return attachApprovals(annotate(buildDashboard(emptySnapshot(), session, query, commissionStore), viewer), session, commissionStore, query, emptySnapshot());
    }
    return annotate({
      status: 200,
      body: {
        empty: true,
        role: session.role,
        viewer: session.name,
        companies: ["SGC", ...COMPANIES].map((id) => ({ id, label: companyLabel(id) })),
        commission: commissionView(commissionStore, null, { all: session.role === "admin", omitDemo: true }),
      },
    }, viewer);
  }
  return attachApprovals(annotate(buildDashboard(mergeSales(snapshot || emptySnapshot(), history), session, query, commissionStore), viewer), session, commissionStore, query, snapshot);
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
  const commission = result?.body?.commission;
  if (!commission || commission.status !== "ready") return result;
  const rep = mathRepName(session, query, snapshot, commissionStore);
  const rows = rep ? rowsForRep(commissionStore, rep) : [];
  if (rep && commission.scope !== "all") await attachCommissionMath(commission, rows);
  const approval = commission.approval;
  if (!approval?.open || !Array.isArray(approval.items) || !approval.items.length) return result;
  let stored = null;
  try {
    stored = await readApprovals();
  } catch {
    stored = null;
  }
  const split = splitAgreedApprovals(await attachApprovalMath(attachApprovalResponses(approval.items, stored), rows, rep));
  approval.items = split.waiting;
  approval.agreed = split.agreed.map((item) => ({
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
