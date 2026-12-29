import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { createClerkClient, verifyToken } from "@clerk/backend";
import * as clerkConfig from "../functions/api/auth/clerk-config.js";
import * as logout from "../functions/api/auth/logout.js";
import * as session from "../functions/api/auth/session.js";
import * as accounting from "../functions/api/data/accounting.js";
import * as dashboard from "../functions/api/data/dashboard.js";
import * as approval from "../functions/api/data/approval.js";
import * as disputeAttachment from "../functions/api/data/dispute-attachment.js";
import * as commission from "../functions/api/ingest/commission.js";
import * as quoteStatus from "../functions/api/ingest/quote-status.js";
import * as ingest from "../functions/api/ingest/data.js";
import { setClerkDepsForTests } from "../api/lib/clerk.js";
import { runWithEnv } from "../api/lib/env.js";
import { resetMemoryStore } from "../api/lib/store.js";
import { isExcludedRep } from "../src/reps.js";
import { isSwtListedRep } from "../src/swt-reps.js";

const ENV_KEYS = [
  "DATA_STORE",
  "BLOB_READ_WRITE_TOKEN",
  "DATA_INGEST_TOKEN",
  "COMMISSION_INGEST_TOKEN",
  "CLERK_SECRET_KEY",
  "DASHBOARD_CLERK_USERS",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "CLERK_PUBLISHABLE_KEY",
  "DASHBOARD_SWT_REPS",
  "DASHBOARD_EXCLUDE_REPS",
  "VERCEL",
];

const ROUTES = [
  ["/api/auth/clerk-config", clerkConfig],
  ["/api/auth/session", session],
  ["/api/auth/logout", logout],
  ["/api/data/dashboard", dashboard],
  ["/api/data/approval", approval],
  ["/api/data/dispute-attachment", disputeAttachment],
  ["/api/data/accounting", accounting],
  ["/api/ingest/data", ingest],
  ["/api/ingest/commission", commission],
  ["/api/ingest/quote-status", quoteStatus],
];

function memoryBucket() {
  const objects = new Map();
  return {
    objects,
    async get(key) {
      if (!objects.has(key)) return null;
      return { text: async () => objects.get(key) };
    },
    async put(key, value) {
      objects.set(key, String(value));
    },
  };
}

function job(overrides = {}) {
  return {
    company: "SWT",
    rep: "Ada Example",
    date_sold: "2024-06-01",
    month: "2024-06",
    quote_no: "WT-1",
    job_name: "Sample Shop",
    state: "CO",
    location: "CO - Denver",
    job_type: "Residential",
    amount: 90,
    amount_pre_fee: 90,
    is_change_order: false,
    status: "",
    tab: "2026",
    row: 2,
    ...overrides,
  };
}

function snapshotBody() {
  return {
    swt_jobs: { generated_at: "2026-03-01T00:00:00Z", jobs: [job({ date_sold: "2026-03-01", month: "2026-03", tab: "2026" })] },
    ssg_jobs: { generated_at: "2026-03-01T00:00:00Z", jobs: [] },
    shi_jobs: { generated_at: "2026-03-01T00:00:00Z", jobs: [] },
    reps: {
      generated_at: "2026-03-01T00:00:00Z",
      reps: [{ company: "SWT", rep: "Ada Example", active: true }],
    },
  };
}

const allowlist = {
  "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
  "admin@example.com": { name: "Admin", role: "admin" },
};

function appEnv(bucket, extra = {}) {
  return {
    STORAGE: bucket,
    DATA_INGEST_TOKEN: "ingest-test-token",
    COMMISSION_INGEST_TOKEN: "commission-test-token",
    CLERK_SECRET_KEY: "test-clerk-secret",
    DASHBOARD_CLERK_USERS: JSON.stringify(allowlist),
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_from_context",
    ...extra,
  };
}

async function call(routeModule, path, { method = "GET", headers = {}, body, env = {}, protocol = "https" } = {}) {
  const init = { method, headers };
  if (body != null && method !== "GET" && method !== "HEAD") {
    init.body = typeof body === "string" ? body : JSON.stringify(body);
    if (!headers["content-type"] && typeof body !== "string") init.headers = { ...headers, "content-type": "application/json" };
  }
  const request = new Request(`${protocol}://dashboard.example${path}`, init);
  const response = await routeModule.onRequest({ request, env });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    // keep the raw body when a handler returns non-JSON
  }
  return { status: response.status, headers: response.headers, body: parsed };
}

describe("pages functions", { concurrency: false }, () => {
  let saved;

  beforeEach(() => {
    saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) delete process.env[key];
    resetMemoryStore();
    setClerkDepsForTests({
      async verifyToken(token) {
        if (token !== "ada" && token !== "admin") throw new Error("invalid");
        return { sub: token };
      },
      async getUser(id) {
        const email = id === "admin" ? "admin@example.com" : "ada@example.com";
        return {
          primaryEmailAddressId: "idn_1",
          emailAddresses: [{ id: "idn_1", emailAddress: email, verification: { status: "verified" } }],
        };
      },
    });
  });

  afterEach(() => {
    setClerkDepsForTests(null);
    resetMemoryStore();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  test("@clerk/backend loads for the Pages nodejs_compat runtime", () => {
    assert.equal(typeof verifyToken, "function");
    assert.equal(typeof createClerkClient, "function");
    const client = createClerkClient({ secretKey: "sk_test_not_a_real_key" });
    assert.equal(typeof client.users.getUser, "function");
  });

  test("the function files export onRequest for the API routes", () => {
    assert.deepEqual(ROUTES.map(([path]) => path), [
      "/api/auth/clerk-config",
      "/api/auth/session",
      "/api/auth/logout",
      "/api/data/dashboard",
      "/api/data/approval",
      "/api/data/dispute-attachment",
      "/api/data/accounting",
      "/api/ingest/data",
      "/api/ingest/commission",
      "/api/ingest/quote-status",
    ]);
    for (const [, routeModule] of ROUTES) assert.equal(typeof routeModule.onRequest, "function");
  });

  test("clerk-config reads the publishable key from context.env and does not cache the response", async () => {
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_from_process";
    const preferred = await call(clerkConfig, "/api/auth/clerk-config", {
      env: { NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_from_context" },
    });
    assert.equal(preferred.status, 200);
    assert.deepEqual(preferred.body, { enabled: true, publishableKey: "pk_from_context" });
    assert.equal(preferred.headers.get("cache-control"), "no-store");

    delete process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    process.env.CLERK_PUBLISHABLE_KEY = "pk_process_fallback";
    const fallback = await call(clerkConfig, "/api/auth/clerk-config", { env: {} });
    assert.deepEqual(fallback.body, { enabled: true, publishableKey: "pk_process_fallback" });

    const wrong = await call(clerkConfig, "/api/auth/clerk-config", { method: "POST", env: {} });
    assert.equal(wrong.status, 405);
    assert.equal(wrong.headers.get("cache-control"), "no-store");
  });

  test("session uses the context allowlist even when process.env names someone else", async () => {
    process.env.CLERK_SECRET_KEY = "process-secret";
    process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
      "other@example.com": { name: "Other", role: "admin" },
    });
    const signedIn = await call(session, "/api/auth/session", {
      headers: { authorization: "Bearer ada" },
      env: {
        CLERK_SECRET_KEY: "context-secret",
        DASHBOARD_CLERK_USERS: { "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" } },
      },
    });
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.name, "Ada");
    assert.equal(signedIn.body.role, "rep");

    const signedOut = await call(session, "/api/auth/session", { env: {} });
    assert.equal(signedOut.status, 401);
  });

  test("logout clears the old session cookie and marks it Secure on https", async () => {
    const https = await call(logout, "/api/auth/logout", { method: "POST" });
    assert.equal(https.status, 200);
    assert.match(https.headers.get("set-cookie"), /sgc_session=;/);
    assert.match(https.headers.get("set-cookie"), /Max-Age=0/);
    assert.match(https.headers.get("set-cookie"), /Secure/);

    const http = await call(logout, "/api/auth/logout", { method: "POST", protocol: "http" });
    assert.equal(/Secure/.test(http.headers.get("set-cookie")), false);

    const get = await call(logout, "/api/auth/logout", { method: "GET" });
    assert.equal(get.status, 405);
  });

  test("rep allowlists are read from context.env", () => {
    delete process.env.DASHBOARD_EXCLUDE_REPS;
    delete process.env.DASHBOARD_SWT_REPS;
    assert.equal(runWithEnv({ DASHBOARD_EXCLUDE_REPS: "QX" }, () => isExcludedRep("QX")), true);
    assert.equal(isExcludedRep("QX"), false);
    assert.equal(runWithEnv({ DASHBOARD_SWT_REPS: "Ada Example" }, () => isSwtListedRep("Ben Sample")), false);
    assert.equal(runWithEnv({ DASHBOARD_SWT_REPS: "Ada Example" }, () => isSwtListedRep("Taylor Richardson")), true);
    assert.equal(runWithEnv({ DASHBOARD_SWT_REPS: "Ada Example" }, () => isSwtListedRep("TR")), false);
    assert.equal(isSwtListedRep("Ben Sample"), true);
  });

  test("ingest writes the snapshot and history objects, then the dashboard reads them", async () => {
    const bucket = memoryBucket();
    const env = appEnv(bucket);
    const ingestAuth = { authorization: "Bearer ingest-test-token" };
    const saved = await call(ingest, "/api/ingest/data", { method: "POST", headers: ingestAuth, body: snapshotBody(), env });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.body.counts, { swt: 1, ssg: 0, shi: 0, reps: 1 });
    assert.equal(bucket.objects.has("sgc/sales-snapshot.json"), true);

    const history = await call(ingest, "/api/ingest/data?scope=history&company=swt", {
      method: "POST",
      headers: ingestAuth,
      body: {
        company: "swt",
        generated_at: "2024-12-31T00:00:00Z",
        jobs: [job({ tab: "2024", month: "2024-06", date_sold: "2024-06-01", amount: 15, amount_pre_fee: 15 })],
      },
      env,
    });
    assert.equal(history.status, 200);
    assert.equal(history.body.scope, "history");
    assert.equal(history.body.company, "swt");
    assert.equal(bucket.objects.has("sgc/sales-history-swt.json"), true);
    assert.equal(JSON.parse(bucket.objects.get("sgc/sales-snapshot.json")).swt.jobs.length, 1);

    const mismatch = await call(ingest, "/api/ingest/data?scope=history&company=ssg", {
      method: "POST",
      headers: ingestAuth,
      body: { company: "swt", jobs: [] },
      env,
    });
    assert.equal(mismatch.status, 400);
    assert.equal(bucket.objects.has("sgc/sales-history-ssg.json"), false);

    const paid = await call(commission, "/api/ingest/commission", {
      method: "POST",
      headers: { authorization: "Bearer commission-test-token" },
      env,
      body: {
        generated_at: "2026-12-01T00:00:00Z",
        reps: [{
          rep: "Ada Example",
          sheets: [{
            company: "swt",
            tab: "SWT 2026",
            headers: [
              "Client", "Job #", "Date Sold", "Job Total", "Total Comm",
              "1st Commission", "1st Pd Date", "2nd Commission", "2nd Pd Date", "Admin Approved",
            ],
            rows: [[
              "Pinetree Sample", "J-100", "3/2/2026", 100, 30, 20, "12/18/2026", 10, "1/15/2026", "TRUE",
            ]],
          }],
        }],
      },
    });
    assert.equal(paid.status, 200);
    const storedCommission = JSON.parse(bucket.objects.get("sgc/commission.json"));
    assert.equal(storedCommission.reps[0].rep, "Ada Example");
    assert.equal(storedCommission.reps[0].rows[0].first_paid_date, "2026-12-18");
    assert.equal(storedCommission.reps[0].rows[0].second_paid_date, "2026-01-15");

    const view = await call(dashboard, "/api/data/dashboard?company=SWT&year=2026", {
      headers: { authorization: "Bearer ada" },
      env,
    });
    assert.equal(view.status, 200);
    assert.equal(view.headers.get("cache-control"), "no-store");
    assert.equal(view.body.kpis.sales, 90);
    assert.equal(view.body.viewer, "Ada");
    assert.equal(view.body.commission.status, "hidden");
    assert.equal(storedCommission.reps[0].rows[0].first_paid_date, "2026-12-18");
    assert.equal(storedCommission.reps[0].rows[0].second_paid_date, "2026-01-15");

    const wrong = await call(ingest, "/api/ingest/data", {
      method: "POST",
      headers: { authorization: "Bearer nope" },
      body: snapshotBody(),
      env,
    });
    assert.equal(wrong.status, 401);

    const unconfigured = await call(ingest, "/api/ingest/data", {
      method: "POST",
      headers: ingestAuth,
      body: snapshotBody(),
      env: { DATA_INGEST_TOKEN: "ingest-test-token" },
    });
    assert.equal(unconfigured.status, 503);
    assert.equal(unconfigured.body.error, "Storage is not configured.");

    const missingToken = await call(commission, "/api/ingest/commission", {
      method: "POST",
      body: {},
      env: { STORAGE: bucket },
    });
    assert.equal(missingToken.status, 503);

    const invalid = await call(ingest, "/api/ingest/data", {
      method: "POST",
      headers: { authorization: "Bearer ingest-test-token", "content-type": "application/json" },
      body: "{",
      env,
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, "Invalid JSON.");
    assert.equal(invalid.headers.get("cache-control"), "no-store");
  });
});
