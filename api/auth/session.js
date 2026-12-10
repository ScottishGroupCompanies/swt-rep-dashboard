import { vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";

export async function handle(req) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return { status: 405, body: { error: "Method not allowed." } };
  }
  const viewer = await resolveViewer(req);
  const rejected = rejectViewer(viewer);
  if (rejected) return rejected;
  return { status: 200, body: { name: viewer.name, role: viewer.role, method: viewer.method } };
}

export default vercel(handle);
