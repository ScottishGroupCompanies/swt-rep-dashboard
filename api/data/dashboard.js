import { commissionView } from "../../src/approved-commissions.js";
import { COMPANIES, companyLabel } from "../../src/reps.js";
import { buildDashboard, isJennyRepQuery } from "../../src/view.js";
import { queryOf, vercel } from "../lib/http.js";
import { readSession } from "../lib/session.js";
import { readCommission, readSnapshot } from "../lib/store.js";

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
  const session = readSession(req);
  if (!session) return { status: 401, body: { error: "Sign in required." } };

  let snapshot;
  try {
    snapshot = await readSnapshot();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Sales data could not be read." } };
  }
  const commissionStore = await loadCommission();
  const query = queryOf(req);
  if (!snapshot) {
    if (session.role === "rep" || (session.role === "admin" && isJennyRepQuery(query.rep))) {
      return buildDashboard(emptySnapshot(), session, query, commissionStore);
    }
    return {
      status: 200,
      body: {
        empty: true,
        role: session.role,
        viewer: session.name,
        companies: ["SGC", ...COMPANIES].map((id) => ({ id, label: companyLabel(id) })),
        demoRep: session.role === "admin" ? { query: "jenny", label: "Jenny (rep view)" } : null,
        viewingDemo: false,
        commission: commissionView(commissionStore, null, { all: session.role === "admin" }),
      },
    };
  }
  return buildDashboard(snapshot, session, query, commissionStore);
}

export default vercel(handle);
