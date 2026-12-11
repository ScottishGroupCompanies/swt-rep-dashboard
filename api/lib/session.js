import { readClerkViewer } from "./clerk.js";
import { getEnv } from "./env.js";
import { header } from "./http.js";

const COOKIE = "sgc_session";

export function clearCookie({ secure }) {
  const parts = [`${COOKIE}=`, "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=0"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function requestIsSecure(req) {
  if (getEnv("VERCEL") === "1") return true;
  const proto = header(req, "x-forwarded-proto");
  return proto.split(",")[0].trim() === "https";
}

export async function resolveViewer(req) {
  const clerk = await readClerkViewer(req);
  if (!clerk) return null;
  if (clerk.clerk === "not_allowlisted") return { clerk: "not_allowlisted" };
  const viewer = { name: clerk.name, role: clerk.role, rep: clerk.rep, method: "clerk" };
  if (clerk.demoRep) viewer.demoRep = clerk.demoRep;
  return viewer;
}

export function rejectViewer(viewer) {
  if (!viewer) return { status: 401, body: { error: "Sign in required." } };
  if (viewer.clerk === "not_allowlisted") {
    return {
      status: 403,
      body: { error: "This email isn't set up for the dashboard.", clerk: "not_allowlisted" },
    };
  }
  return null;
}
