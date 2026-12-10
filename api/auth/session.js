import { vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";

export async function handle(req) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return { status: 405, body: { error: "Method not allowed." } };
  }
  const viewer = await resolveViewer(req);
  const rejected = rejectViewer(viewer);
  if (rejected) return rejected;
  const body = { name: viewer.name, role: viewer.role, method: viewer.method };
  if (viewer.demoRep) body.demoRep = viewer.demoRep;
  return { status: 200, body };
}

export default vercel(handle);
