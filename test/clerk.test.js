import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, test } from "node:test";
import { handle as clerkConfig } from "../api/auth/clerk-config.js";
import { handle as logout } from "../api/auth/logout.js";
import { handle as session } from "../api/auth/session.js";
import { handle as dashboard } from "../api/data/dashboard.js";
import { lookupClerkUser, readClerkViewer, setClerkDepsForTests } from "../api/lib/clerk.js";
import { resetMemoryStore } from "../api/lib/store.js";

const ENV_KEYS = [
  "CLERK_SECRET_KEY",
  "DASHBOARD_CLERK_USERS",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "CLERK_PUBLISHABLE_KEY",
  "SESSION_SECRET",
  "DASHBOARD_LOGINS",
  "DATA_STORE",
  "DASHBOARD_EXCLUDE_REPS",
];

let saved;
let originalFetch;
let verifyCalls;

function installIdleDeps() {
  verifyCalls = 0;
  setClerkDepsForTests({
    async verifyToken() {
      verifyCalls += 1;
      throw new Error("verify should not run");
    },
    async getUser() {
      verifyCalls += 1;
      throw new Error("getUser should not run");
    },
  });
}

function clerkUser(email, { verified = true } = {}) {
  return {
    primaryEmailAddressId: "idn_1",
    emailAddresses: [
      {
        id: "idn_1",
        emailAddress: email,
        verification: { status: verified ? "verified" : "unverified" },
      },
    ],
  };
}

function useClerk(email, { verified = true, userId = "user_1" } = {}) {
  verifyCalls = 0;
  const seen = [];
  setClerkDepsForTests({
    async verifyToken(token) {
      verifyCalls += 1;
      seen.push(token);
      if (token === "invalid") throw new Error("invalid token");
      return { sub: userId };
    },
    async getUser(id) {
      assert.equal(id, userId);
      return clerkUser(email, { verified });
    },
  });
  return seen;
}

function allowlist(users) {
  process.env.CLERK_SECRET_KEY = "test-clerk-secret";
  process.env.DASHBOARD_CLERK_USERS = JSON.stringify(users);
}

describe("clerk", { concurrency: false }, () => {
  beforeEach(() => {
    saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) delete process.env[key];
    process.env.DATA_STORE = "memory";
    resetMemoryStore();
    installIdleDeps();
    originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error("Clerk tests must not use the network");
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setClerkDepsForTests(null);
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  test("mapping lookup is case-insensitive and skips excluded reps", () => {
    process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
      " Ada@Example.com ": { name: "Ada", role: "rep", rep: "Ada Example" },
      "admin@example.com": { name: "Admin", role: "admin", rep: "ignored" },
      "lead@example.com": { name: "Jenny", role: "admin", demoRep: "Jenny" },
      "skip@example.com": { name: "Ada", role: "admin", demoRep: "HOO" },
      "house@example.com": { name: "House", role: "rep", rep: "HOO" },
    });
    assert.deepEqual(lookupClerkUser("ADA@example.com"), { name: "Ada", role: "rep", rep: "Ada Example" });
    assert.deepEqual(lookupClerkUser("admin@example.com"), { name: "Admin", role: "admin", rep: null });
    assert.deepEqual(lookupClerkUser("lead@example.com"), {
      name: "Jenny",
      role: "admin",
      rep: null,
      demoRep: "Jenny",
    });
    assert.deepEqual(lookupClerkUser("skip@example.com"), { name: "Ada", role: "admin", rep: null });
    assert.equal(lookupClerkUser("house@example.com"), null);
    assert.equal(lookupClerkUser("other@example.com"), null);
    delete process.env.DASHBOARD_CLERK_USERS;
    assert.equal(lookupClerkUser("ada@example.com"), null);
  });

  test("a verified email is matched regardless of case", async () => {
    allowlist({ "Ada@Example.com": { name: "Ada", role: "rep", rep: "Ada Example" } });
    const seen = useClerk("ADA@example.com");
    const viewer = await readClerkViewer({
      headers: { authorization: "Bearer clerk-token" },
    });
    assert.deepEqual(viewer, { name: "Ada", role: "rep", rep: "Ada Example" });
    assert.deepEqual(seen, ["clerk-token"]);

    const response = await session({
      method: "GET",
      headers: { cookie: "__session=cookie-token" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { name: "Ada", role: "rep", method: "clerk" });
    assert.equal(JSON.stringify(response.body).includes("example.com"), false);

    const dash = await dashboard({
      method: "GET",
      headers: { authorization: "Bearer clerk-token" },
      url: "/api/data/dashboard",
    });
    assert.equal(dash.status, 200);
    assert.equal(dash.body.viewer, "Ada");
    assert.equal(dash.body.role, "rep");
    assert.equal(JSON.stringify(dash.body).includes("example.com"), false);
    assert.equal(JSON.stringify(dash.body).includes("test-clerk-secret"), false);
  });

  test("an unknown or unverified email is denied with no dashboard data", async () => {
    allowlist({ "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" } });
    useClerk("other@example.com");
    const unknown = await session({
      method: "GET",
      headers: { authorization: "Bearer other-token" },
    });
    assert.equal(unknown.status, 403);
    assert.deepEqual(unknown.body, {
      error: "This email isn't set up for the dashboard.",
      clerk: "not_allowlisted",
    });

    const dash = await dashboard({
      method: "GET",
      headers: { authorization: "Bearer other-token" },
      url: "/api/data/dashboard",
    });
    assert.equal(dash.status, 403);
    assert.deepEqual(Object.keys(dash.body).sort(), ["clerk", "error"]);
    assert.equal(dash.body.clerk, "not_allowlisted");
    assert.equal(JSON.stringify(dash.body).includes("other@example.com"), false);
    assert.equal(dash.body.viewer, undefined);
    assert.equal(dash.body.kpis, undefined);

    useClerk("ada@example.com", { verified: false });
    const unverified = await readClerkViewer({
      headers: { authorization: "Bearer clerk-token" },
    });
    assert.deepEqual(unverified, { clerk: "not_allowlisted" });
  });

  test("Clerk is skipped when the secret or allowlist is missing", async () => {
    process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
      "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
    });
    const noSecret = await readClerkViewer({
      headers: { authorization: "Bearer clerk-token" },
    });
    assert.equal(noSecret, null);
    assert.equal(verifyCalls, 0);

    delete process.env.DASHBOARD_CLERK_USERS;
    process.env.CLERK_SECRET_KEY = "test-clerk-secret";
    const noMap = await session({
      method: "GET",
      headers: { authorization: "Bearer clerk-token" },
    });
    assert.equal(noMap.status, 401);
    assert.deepEqual(noMap.body, { error: "Sign in required." });
    assert.equal(verifyCalls, 0);

    process.env.DASHBOARD_CLERK_USERS = "{";
    const badJson = await readClerkViewer({
      headers: { cookie: "__session=clerk-token" },
    });
    assert.equal(badJson, null);
    assert.equal(verifyCalls, 0);

    allowlist({ "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" } });
    useClerk("ada@example.com");
    const invalid = await session({
      method: "GET",
      headers: { authorization: "Bearer invalid" },
    });
    assert.equal(invalid.status, 401);
    assert.equal(invalid.body.clerk, undefined);
  });

  test("the __session cookie is preferred and a bearer token is the fallback", async () => {
    allowlist({ "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" } });
    const seen = useClerk("ada@example.com");
    await readClerkViewer({
      headers: { cookie: "sgc_session=nope; __session=from-cookie", authorization: "Bearer from-header" },
    });
    assert.deepEqual(seen, ["from-cookie"]);

    seen.length = 0;
    await readClerkViewer({
      headers: { authorization: "Bearer from-header", cookie: "sgc_session=only-code" },
    });
    assert.deepEqual(seen, ["from-header"]);
  });

  test("code endpoints are gone and a code cookie alone is 401", async () => {
    await assert.rejects(access(new URL("../api/auth/login.js", import.meta.url)));
    await assert.rejects(access(new URL("../api/auth/names.js", import.meta.url)));
    const devServer = await readFile(new URL("../scripts/dev-server.mjs", import.meta.url), "utf8");
    assert.equal(devServer.includes("/api/auth/login"), false);
    assert.equal(devServer.includes("/api/auth/names"), false);

    allowlist({ "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" } });
    useClerk("ada@example.com");
    const cookie = "sgc_session=old-code-session.sig";
    const codeSession = await session({ method: "GET", headers: { cookie } });
    assert.equal(codeSession.status, 401);
    assert.deepEqual(codeSession.body, { error: "Sign in required." });
    assert.equal(verifyCalls, 0);

    const dash = await dashboard({
      method: "GET",
      headers: { cookie },
      url: "/api/data/dashboard",
    });
    assert.equal(dash.status, 401);
    assert.deepEqual(dash.body, { error: "Sign in required." });
    assert.equal(dash.body.kpis, undefined);
    assert.equal(verifyCalls, 0);

    const cleared = await logout({ method: "POST", headers: { cookie } });
    assert.equal(cleared.status, 200);
    assert.match(cleared.headers["Set-Cookie"], /sgc_session=;/);
    assert.match(cleared.headers["Set-Cookie"], /Max-Age=0/);
  });

  test("session includes demoRep only for that viewer", async () => {
    allowlist({
      "lead@example.com": { name: "Jenny", role: "admin", demoRep: "Jenny" },
      "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
    });
    useClerk("lead@example.com", { userId: "user_lead" });
    const lead = await session({ method: "GET", headers: { authorization: "Bearer clerk-token" } });
    assert.deepEqual(lead.body, { name: "Jenny", role: "admin", method: "clerk", demoRep: "Jenny" });

    useClerk("ada@example.com");
    const ada = await session({ method: "GET", headers: { authorization: "Bearer clerk-token" } });
    assert.equal(ada.body.demoRep, undefined);
    assert.equal(ada.body.role, "rep");
  });

  test("clerk-config returns only the public publishable key", async () => {
    process.env.CLERK_SECRET_KEY = "test-clerk-secret";
    process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
      "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
    });
    const missing = await clerkConfig({ method: "GET", headers: {} });
    assert.deepEqual(missing.body, { enabled: false, publishableKey: "" });

    const publishable = `pk_test_${Buffer.from("example.clerk.accounts.dev$").toString("base64url")}`;
    process.env.CLERK_PUBLISHABLE_KEY = publishable;
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_next";
    const preferred = await clerkConfig({ method: "GET", headers: {} });
    assert.deepEqual(preferred.body, { enabled: true, publishableKey: "pk_test_next" });
    assert.equal(JSON.stringify(preferred.body).includes("test-clerk-secret"), false);
    assert.equal(JSON.stringify(preferred.body).includes("example.com"), false);

    delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    const fallback = await clerkConfig({ method: "GET", headers: {} });
    assert.deepEqual(fallback.body, { enabled: true, publishableKey: publishable });

    const wrong = await clerkConfig({ method: "POST", headers: {} });
    assert.equal(wrong.status, 405);
  });
});
