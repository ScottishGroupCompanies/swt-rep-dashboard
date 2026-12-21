import { createClerkClient, verifyToken } from "@clerk/backend";
import { getEnv } from "./env.js";
import { header } from "./http.js";
import { isExcludedRep } from "../../src/reps.js";

let cachedKey = "";
let cachedClient = null;

function clientFor(secretKey) {
  if (!cachedClient || cachedKey !== secretKey) {
    cachedClient = createClerkClient({ secretKey });
    cachedKey = secretKey;
  }
  return cachedClient;
}

const defaultDeps = {
  verifyToken,
  async getUser(userId, secretKey) {
    return clientFor(secretKey).users.getUser(userId);
  },
};

let deps = defaultDeps;

/** Test seam. Production calls the Clerk SDK; tests pass mocks so nothing touches the network. */
export function setClerkDepsForTests(next) {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps;
  cachedClient = null;
  cachedKey = "";
}

function userMap() {
  const raw = getEnv("DASHBOARD_CLERK_USERS");
  if (!raw || !String(raw).trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const map = new Map();
  for (const [email, value] of Object.entries(parsed)) {
    const key = String(email).trim().toLowerCase();
    const viewer = normalizeViewer(value);
    if (!key || !key.includes("@") || !viewer) continue;
    map.set(key, viewer);
  }
  return map;
}

function optionalDemoRep(value) {
  const demoRep = String(value?.demoRep ?? "").trim();
  if (!demoRep || isExcludedRep(demoRep)) return "";
  return demoRep;
}

function withDemoRep(viewer, value) {
  const demoRep = optionalDemoRep(value);
  if (!demoRep) return viewer;
  return { ...viewer, demoRep };
}

export function accountingEmails() {
  return getEnv("DASHBOARD_ACCOUNTING_EMAILS")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.includes("@") && !item.includes(" "));
}

function accountingDisplayName(email) {
  const local = email.split("@")[0].replace(/[._-]+/g, " ").trim();
  if (!local) return "Accounting";
  return local.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()).slice(0, 80);
}

function normalizeViewer(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const name = String(value.name ?? "").trim();
  if (!name || isExcludedRep(name)) return null;
  if (value.role === "admin") return withDemoRep({ name, role: "admin", rep: null }, value);
  if (value.role === "accounting") return { name, role: "accounting", rep: null };
  if (value.role !== "rep") return null;
  const rep = String(value.rep ?? "").trim();
  if (!rep || isExcludedRep(rep)) return null;
  return withDemoRep({ name, role: "rep", rep }, value);
}

export function lookupClerkUser(email) {
  const key = String(email ?? "").trim().toLowerCase();
  if (!key || !key.includes("@")) return null;
  const listed = userMap()?.get(key) || null;
  if (listed?.role === "rep") return listed;
  if (listed) return listed;
  if (!accountingEmails().includes(key)) return null;
  return { name: accountingDisplayName(key), role: "accounting", rep: null };
}

export function verifiedPrimaryEmail(user) {
  const emails = Array.isArray(user?.emailAddresses) ? user.emailAddresses : [];
  const primary = emails.find((entry) => entry?.id && entry.id === user.primaryEmailAddressId);
  if (!primary || primary.verification?.status !== "verified") return "";
  return String(primary.emailAddress ?? "").trim().toLowerCase();
}

function bearerToken(req) {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header(req, "authorization"));
  return match ? match[1] : "";
}

function cookieToken(req) {
  const match = header(req, "cookie").match(/(?:^|;\s*)__session=([^;]*)/);
  if (!match?.[1]) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function clerkReady() {
  const secret = getEnv("CLERK_SECRET_KEY").trim();
  const map = userMap();
  if (!secret || !map) return null;
  return { secret, map };
}

async function identityFor(token, secret) {
  let payload;
  try {
    payload = await deps.verifyToken(token, { secretKey: secret });
  } catch {
    return null;
  }
  const userId = payload?.sub;
  if (!userId) return null;
  let user;
  try {
    user = await deps.getUser(userId, secret);
  } catch {
    return null;
  }
  const email = verifiedPrimaryEmail(user);
  if (!email) return { clerk: "not_allowlisted" };
  const viewer = lookupClerkUser(email);
  if (!viewer) return { clerk: "not_allowlisted" };
  return viewer;
}

/**
 * Clerk session → allowlisted viewer, `{ clerk: "not_allowlisted" }`, or null.
 * Null means Clerk is not configured, there is no token, or the token is not a Clerk session.
 */
export async function readClerkViewer(req) {
  const ready = clerkReady();
  if (!ready) return null;
  const tokens = [];
  for (const token of [cookieToken(req), bearerToken(req)]) {
    if (token && !tokens.includes(token)) tokens.push(token);
  }
  if (!tokens.length) return null;
  for (const token of tokens) {
    const viewer = await identityFor(token, ready.secret);
    if (viewer) return viewer;
  }
  return null;
}
