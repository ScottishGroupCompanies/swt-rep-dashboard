import { commissionView, isJennyName } from "../../src/approved-commissions.js";
import { COMPANIES, companyLabel } from "../../src/reps.js";
import { mergeSales } from "../../src/sales.js";
import { buildDashboard } from "../../src/view.js";
import { queryOf, vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";
import { readCommission, readHistoryAll, readSnapshot } from "../lib/store.js";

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
      return annotate(buildDashboard(emptySnapshot(), session, query, commissionStore), viewer);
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
  return annotate(buildDashboard(mergeSales(snapshot || emptySnapshot(), history), session, query, commissionStore), viewer);
}

function scopeSession(viewer, query) {
  if (viewer.demoRep && query.view === "demo") {
    return { name: viewer.name, role: "rep", rep: viewer.demoRep };
  }
  return { name: viewer.name, role: viewer.role, rep: viewer.rep };
}

function annotate(result, viewer) {
  if (viewer.demoRep && result?.body && typeof result.body === "object") {
    result.body.demoRep = viewer.demoRep;
    result.body.personalDemo = isJennyName(viewer.demoRep);
  }
  return result;
}

export default vercel(handle);
