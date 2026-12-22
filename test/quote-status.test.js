import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { handle as dashboard } from "../api/data/dashboard.js";
import { handle as ingest } from "../api/ingest/data.js";
import { handle as quoteStatus } from "../api/ingest/quote-status.js";
import { setClerkDepsForTests } from "../api/lib/clerk.js";
import { readQuoteStatus, resetMemoryStore } from "../api/lib/store.js";
import {
  pickQuoteStatus,
  prepareQuoteStatus,
  quoteMatchesJob,
  quoteStatusLabel,
} from "../src/quote-status.js";

process.env.DATA_STORE = "memory";
process.env.DATA_INGEST_TOKEN = "ingest-test-token";
process.env.COMMISSION_INGEST_TOKEN = "commission-test-token";
process.env.CLERK_SECRET_KEY = "test-clerk-secret";
process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
  "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
  "ben@example.com": { name: "Ben", role: "rep", rep: "Ben Sample" },
  "jenny@example.com": { name: "Jenny", role: "rep", rep: "Jenny" },
  "admin@example.com": { name: "Admin", role: "admin" },
});

const emails = {
  ada: "ada@example.com",
  ben: "ben@example.com",
  jenny: "jenny@example.com",
  admin: "admin@example.com",
};

setClerkDepsForTests({
  async verifyToken(token) {
    if (!emails[token]) throw new Error("invalid");
    return { sub: token };
  },
  async getUser(id) {
    return {
      primaryEmailAddressId: "idn_1",
      emailAddresses: [{ id: "idn_1", emailAddress: emails[id], verification: { status: "verified" } }],
    };
  },
});

beforeEach(() => {
  resetMemoryStore();
});

test("quote numbers match a job number or that job number plus a suffix", () => {
  assert.equal(quoteMatchesJob("WT-03728", "WT-03728"), true);
  assert.equal(quoteMatchesJob("WT-03728-QT01", "WT-03728"), true);
  assert.equal(quoteMatchesJob("wt-03728-co01", "WT-03728"), true);
  assert.equal(quoteMatchesJob("WT-037280", "WT-03728"), false);
  assert.equal(quoteMatchesJob("WT-0372", "WT-03728"), false);
});

test("several matches prefer accepted or invoiced, otherwise the newest change", () => {
  const quotes = [
    { number: "WT-03728-QT01", status: "sent", lastModified: "2026-12-20T00:00:00Z" },
    { number: "WT-03728-QT02", status: "accepted", lastModified: "2026-12-10T00:00:00Z" },
    { number: "WT-03728-QT03", status: "draft", lastModified: "2026-12-21T00:00:00Z" },
  ];
  assert.equal(pickQuoteStatus("WT-03728", quotes).number, "WT-03728-QT02");
  const pending = [
    { number: "WT-01000-QT01", status: "sent", lastModified: "2026-12-01T00:00:00Z" },
    { number: "WT-01000-QT02", status: "declined", lastModified: "2026-12-18T00:00:00Z" },
  ];
  assert.equal(pickQuoteStatus("WT-01000", pending).status, "declined");
  assert.equal(pickQuoteStatus("WT-09999", quotes), null);
});

test("quote status labels stay short and plain", () => {
  assert.equal(quoteStatusLabel("sent"), "Sent / Pending Customer Approval");
  assert.equal(quoteStatusLabel("accepted"), "Accepted");
  assert.equal(quoteStatusLabel("invoiced"), "Accepted");
  assert.equal(quoteStatusLabel("draft"), "Draft");
  assert.equal(quoteStatusLabel("declined"), "Declined");
  assert.equal(quoteStatusLabel("expired"), "Expired");
});

test("quote status ingest uses the commission token and stores only status fields", async () => {
  const denied = await quoteStatus({
    method: "POST",
    headers: { authorization: "Bearer wrong-token" },
    body: { company: "SWT", quotes: [] },
  });
  assert.equal(denied.status, 401);

  const missing = await quoteStatus({
    method: "POST",
    headers: {},
    body: { company: "SWT", quotes: [] },
  });
  assert.equal(missing.status, 401);

  const savedToken = process.env.COMMISSION_INGEST_TOKEN;
  delete process.env.COMMISSION_INGEST_TOKEN;
  const unconfigured = await quoteStatus({
    method: "POST",
    headers: { authorization: "Bearer commission-test-token" },
    body: { company: "SWT", quotes: [] },
  });
  process.env.COMMISSION_INGEST_TOKEN = savedToken;
  assert.equal(unconfigured.status, 503);

  const rejected = prepareQuoteStatus({
    company: "SWT",
    quotes: [{ number: "WT-03728-QT01", status: "sent", lastModified: "2026-12-18", customer: "Hidden", amount: 20, email: "hidden@example.com" }],
  });
  assert.equal(rejected.ok, true);
  assert.deepEqual(rejected.snapshot.quotes, [{ number: "WT-03728-QT01", status: "sent", lastModified: "2026-12-18" }]);

  const saved = await quoteStatus({
    method: "POST",
    headers: { authorization: "Bearer commission-test-token" },
    body: {
      company: "swt",
      fetchedAt: "2026-12-22T18:00:00Z",
      quotes: [
        { number: "WT-03728-QT01", status: "sent", lastModified: "2026-12-18", customer: "Hidden Sample", amount: 100 },
        { number: "WT-01000", status: "accepted", lastModified: "2026-12-19", salesperson: "Nobody" },
      ],
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.count, 2);
  const stored = await readQuoteStatus("SWT");
  assert.deepEqual(stored.quotes, [
    { number: "WT-03728-QT01", status: "sent", lastModified: "2026-12-18" },
    { number: "WT-01000", status: "accepted", lastModified: "2026-12-19" },
  ]);
  assert.equal(JSON.stringify(stored).includes("Hidden"), false);
  assert.equal(JSON.stringify(stored).includes("Nobody"), false);

  const replaced = await quoteStatus({
    method: "POST",
    headers: { authorization: "Bearer commission-test-token" },
    body: { company: "SWT", fetchedAt: "2026-12-22T19:00:00Z", quotes: [{ number: "WT-01000", status: "invoiced", lastModified: "2026-12-20" }] },
  });
  assert.equal(replaced.status, 200);
  assert.equal((await readQuoteStatus("SWT")).quotes.length, 1);
});

function sale(overrides = {}) {
  return {
    company: "SWT",
    rep: "Ada Example",
    date_sold: "2026-03-01",
    month: "2026-03",
    quote_no: "WT-03728",
    job_name: "Northwind Sample",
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

test("each rep sees quote status only on the sales rows already shown to them", async () => {
  const uploaded = await ingest({
    method: "POST",
    headers: { authorization: "Bearer ingest-test-token" },
    body: {
      swt_jobs: {
        generated_at: "2026-03-01T00:00:00Z",
        jobs: [
          sale(),
          sale({ rep: "Ben Sample", quote_no: "WT-01000", job_name: "Harbor Sample", amount: 40, amount_pre_fee: 40, row: 3 }),
        ],
      },
      ssg_jobs: { generated_at: "2026-03-01T00:00:00Z", jobs: [] },
      reps: { generated_at: "2026-03-01T00:00:00Z", reps: [{ company: "SWT", rep: "Ada Example", active: true }, { company: "SWT", rep: "Ben Sample", active: true }] },
    },
  });
  assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));

  const saved = await quoteStatus({
    method: "POST",
    headers: { authorization: "Bearer commission-test-token" },
    body: {
      company: "SWT",
      fetchedAt: "2026-12-22T18:00:00Z",
      quotes: [
        { number: "WT-03728-QT01", status: "sent", lastModified: "2026-12-18" },
        { number: "WT-01000-QT01", status: "accepted", lastModified: "2026-12-19" },
        { number: "WT-09999-QT01", status: "draft", lastModified: "2026-12-20" },
      ],
    },
  });
  assert.equal(saved.status, 200);

  const ada = await dashboard({
    method: "GET",
    headers: { authorization: "Bearer ada" },
    url: "/api/data/dashboard?company=SWT&year=2026",
  });
  assert.equal(ada.status, 200);
  assert.equal(ada.body.jobs.length, 1);
  assert.equal(ada.body.jobs[0].quote, "WT-03728");
  assert.equal(ada.body.jobs[0].quoteStatus, "Sent / Pending Customer Approval");
  assert.equal(ada.body.jobs[0].quoteStatusTone, "sent");
  const adaJson = JSON.stringify(ada.body);
  assert.equal(adaJson.includes("WT-01000"), false);
  assert.equal(adaJson.includes("WT-09999"), false);
  assert.equal(adaJson.includes("\"quotes\""), false);

  const ben = await dashboard({
    method: "GET",
    headers: { authorization: "Bearer ben" },
    url: "/api/data/dashboard?company=SWT&year=2026",
  });
  assert.equal(ben.body.jobs.length, 1);
  assert.equal(ben.body.jobs[0].quoteStatus, "Accepted");
  assert.equal(JSON.stringify(ben.body).includes("WT-03728"), false);

  const admin = await dashboard({
    method: "GET",
    headers: { authorization: "Bearer admin" },
    url: "/api/data/dashboard?company=SWT&year=2026",
  });
  assert.equal(admin.body.jobs.length, 2);
  assert.equal(admin.body.jobs.find((job) => job.quote === "WT-03728").quoteStatus, "Sent / Pending Customer Approval");
  assert.equal(JSON.stringify(admin.body).includes("WT-09999"), false);
});
