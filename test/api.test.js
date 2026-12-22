import assert from "node:assert/strict";
delete process.env.DASHBOARD_SWT_REPS;
import { describe, test } from "node:test";
import { repKey } from "../src/reps.js";
import { handle as dashboard } from "../api/data/dashboard.js";
import { handle as session } from "../api/auth/session.js";
import { handle as ingest } from "../api/ingest/data.js";
import { handle as commission } from "../api/ingest/commission.js";
import { setClerkDepsForTests } from "../api/lib/clerk.js";
import { handle as approval } from "../api/data/approval.js";
import { handle as accountingApi } from "../api/data/accounting.js";
import { memoryCommission, readApprovals, readSnapshot, resetMemoryStore } from "../api/lib/store.js";

process.env.DATA_STORE = "memory";
process.env.DATA_INGEST_TOKEN = "ingest-test-token";
process.env.COMMISSION_INGEST_TOKEN = "commission-test-token";
process.env.CLERK_SECRET_KEY = "test-clerk-secret";
process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
  "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
  "jenny@example.com": { name: "Jenny", role: "rep", rep: "Jenny" },
  "admin@example.com": { name: "Admin", role: "admin" },
  "lead@example.com": { name: "Jenny", role: "admin", demoRep: "Jenny" },
  "manager@example.com": { name: "Jordan", role: "admin", demoRep: "Ada Example" },
  "house@example.com": { name: "House", role: "rep", rep: "HOO" },
});

const emails = {
  ada: "ada@example.com",
  jenny: "jenny@example.com",
  admin: "admin@example.com",
  lead: "lead@example.com",
  manager: "manager@example.com",
  house: "house@example.com",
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

function as(who) {
  return { authorization: `Bearer ${who}` };
}

function job(overrides = {}) {
  return {
    company: "SWT",
    rep: "Ada Example",
    date_sold: "2026-03-01",
    month: "2026-03",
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

const upload = {
  swt_jobs: {
    generated_at: "2026-03-01T00:00:00Z",
    jobs: [
      job(),
      job({
        rep: "Ben Sample",
        amount: 40,
        amount_pre_fee: 40,
        tab: "2025",
        month: "2025-05",
        date_sold: "2025-05-02",
        row: 9,
      }),
    ],
  },
  ssg_jobs: {
    generated_at: "2026-03-01T00:00:00Z",
    jobs: [
      job({ company: "SSG", rep: "HOO", amount: 70, amount_pre_fee: 70, job_name: "Shared Code Job" }),
      job({ company: "SSG", rep: "Ada Example", amount: 25, amount_pre_fee: 25, month: "2026-04", job_name: "Glass Sample" }),
    ],
  },
  reps: {
    generated_at: "2026-03-01T00:00:00Z",
    reps: [
      { company: "SWT", rep: "Ada Example", active: true },
      { company: "SSG", rep: "Ada Example", active: true },
      { company: "SWT", rep: "Ben Sample", active: false },
      { company: "SSG", rep: "HOO", active: true },
    ],
  },
};

function post(body, headers = {}, ip = "10.0.0.8") {
  return {
    method: "POST",
    headers: { authorization: headers.authorization || "", "x-forwarded-for": ip, ...headers },
    body,
    socket: { remoteAddress: ip },
  };
}

describe("api", { concurrency: false }, () => {
test.beforeEach(() => {
  resetMemoryStore();
});

test("a full upload replaces the snapshot once and a bad upload does not", async () => {
  const first = await ingest(post(upload, { authorization: "Bearer ingest-test-token" }));
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.counts, { swt: 2, ssg: 2, shi: 0, reps: 4 });
  const again = await ingest(post(upload, { authorization: "Bearer ingest-test-token" }));
  assert.equal(again.status, 200);
  assert.equal((await readSnapshot()).swt.jobs.length, 2);

  const rejected = await ingest(
    post({ swt_jobs: upload.swt_jobs, reps: upload.reps }, { authorization: "Bearer ingest-test-token" }),
  );
  assert.equal(rejected.status, 400);
  assert.equal((await readSnapshot()).ssg.jobs.length, 2);

  const wrong = await ingest(post(upload, { authorization: "Bearer nope" }));
  assert.equal(wrong.status, 401);
});

test("reps only receive their own companies and HOO has no personal dashboard", async () => {
  await ingest(post(upload, { authorization: "Bearer ingest-test-token" }));
  const ada = await dashboard({
    method: "GET",
    headers: as("ada"),
    url: "/api/data/dashboard?company=SSG",
  });
  assert.equal(ada.status, 200);
  assert.equal(ada.body.kpis.sales, 25);
  assert.equal(JSON.stringify(ada.body).includes("HOO"), false);
  assert.equal(JSON.stringify(ada.body).includes("Ada Example"), false);

  const hoo = await dashboard({
    method: "GET",
    headers: as("house"),
    url: "/api/data/dashboard?company=SSG",
  });
  assert.equal(hoo.status, 403);
  assert.equal(hoo.body.clerk, "not_allowlisted");

  const admin = await dashboard({
    method: "GET",
    headers: as("admin"),
    url: "/api/data/dashboard?company=SSG&year=2026",
  });
  assert.equal(admin.body.kpis.sales, 95);
  assert.equal(admin.body.leaderboard.find((row) => row.name === "HOO").sales, 70);
});

test("a rep cannot request another rep's comparison", async () => {
  await ingest(post(upload, { authorization: "Bearer ingest-test-token" }));
  const denied = await dashboard({
    method: "GET",
    headers: as("ada"),
    url: `/api/data/dashboard?company=SSG&compare=month&year=2026&month=3&reps=${repKey("HOO")},${repKey("Ada Example")}`,
  });
  assert.equal(denied.status, 403);
  assert.equal(JSON.stringify(denied.body).includes("repCompare"), false);
  assert.equal(JSON.stringify(denied.body).includes("70"), false);

  const admin = await dashboard({
    method: "GET",
    headers: as("admin"),
    url: `/api/data/dashboard?company=SSG&compare=quarter&year=2026&quarter=1&reps=${repKey("HOO")},${repKey("Ada Example")}`,
  });
  assert.equal(admin.status, 200);
  assert.deepEqual(
    admin.body.repCompare.periods[0].rows.map((row) => [row.name, row.jobs, row.sales]),
    [
      ["HOO", 1, 70],
      ["Ada", 0, 0],
    ],
  );
});

const COMMISSION_HEADERS = [
  "Client", "Zoho #", "Job #", "", "", "", "LOC", "Date Sold", "Job Total", "Total Comm",
  "1st Commission", "Comm Paid", "", "2nd Commission", "Comm Paid", "", "Over/Under", "Csht",
  "Notes", "Validated", "Validator Note", "Admin Approved",
];

function commissionSheet(company, tab, rows) {
  return { company, tab, headers: COMMISSION_HEADERS, rows };
}

function commissionRep(rep, sheets) {
  return { generated_at: "2026-12-01T00:00:00Z", reps: [{ rep, sheets }] };
}

test("each rep upload keeps only that rep's TRUE rows and the admin sees all", async () => {
  await ingest(post(upload, { authorization: "Bearer ingest-test-token" }));
  const rejected = await commission(
    post({ marker: "secret-payout-999" }, { authorization: "Bearer commission-test-token" }),
  );
  assert.equal(rejected.status, 400);
  assert.equal(memoryCommission(), null);

  const wrong = await commission(
    post(commissionRep("Ada", [commissionSheet("swt", "SWT 2026", [])]), { authorization: "Bearer nope" }),
  );
  assert.equal(wrong.status, 401);
  assert.equal(memoryCommission(), null);

  const ada = await commission(
    post(
      commissionRep("Ada", [
        commissionSheet("swt", "SWT 2026", [
          ["Pinetree Sample", "Z-HIDE", "J-100", "NOT-A-FIELD", "", "", "CO", "3/2/2026", 100, 30, 20, "TRUE", "NOT-A-FIELD", 10, "FALSE", "", 0, "", "demo row", "TRUE", "validator-off", "TRUE"],
          ["Hidden Sample", "Z-9", "J-999", "", "", "", "CO", "3/4/2026", 999, 999, 999, "TRUE", "", 0, "FALSE", "", 0, "", "do not keep", "FALSE", "", "FALSE"],
        ]),
        commissionSheet("ssg", "SSG 2026", [
          ["Harbor Sample", "Z-2", "J-200", "", "", "", "CO", "4/1/2026", 20, 10, 10, "FALSE", "", 0, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(ada.status, 200);
  assert.equal(ada.body.counts.approved, 2);
  assert.equal(ada.body.counts.pending, 1);
  assert.equal(ada.body.counts.stored_reps, 1);
  assert.equal(memoryCommission().reps[0].rep, "Ada Example");
  const stored = JSON.stringify(memoryCommission());
  assert.equal(stored.includes("Hidden Sample"), true);
  assert.equal(stored.includes("secret-payout-999"), false);
  assert.equal(stored.includes("NOT-A-FIELD"), false);
  assert.equal(JSON.stringify(memoryCommission()).includes("validator-off"), false);
  assert.equal(memoryCommission().reps[0].rows.find((item) => item.job_no === "J-100").zoho, "Z-HIDE");

  const ben = await commission(
    post(
      commissionRep("Ben Sample", [
        commissionSheet("swt", "SWT 2026", [
          ["Glass Sample Co", "Z-3", "J-7", "", "", "", "CO", "5/1/2026", 40, 5, 5, "TRUE", "", 0, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(ben.status, 200);
  assert.equal(ben.body.counts.stored_reps, 2);

  const adaDash = await dashboard({
    method: "GET",
    headers: as("ada"),
    url: "/api/data/dashboard?company=SWT&rep=jenny",
  });
  assert.equal(adaDash.body.commission.scope, "rep");
  assert.equal(adaDash.body.commission.totals.approved, 40);
  assert.equal(adaDash.body.commission.totals.paid, 20);
  assert.equal(adaDash.body.commission.totals.unpaid, 20);
  assert.equal(adaDash.body.commission.swt.rows.some((row) => row.client === "Pinetree Sample"), true);
  assert.equal(adaDash.body.commission.pending.rows.some((row) => row.client === "Hidden Sample"), true);
  assert.equal(adaDash.body.commission.totals.approved, 40);
  assert.equal(JSON.stringify(adaDash.body).includes("validator-off"), false);
  assert.equal(JSON.stringify(adaDash.body).includes("Z-HIDE"), false);
  assert.equal(JSON.stringify(adaDash.body).includes("Glass Sample Co"), false);
  assert.equal(JSON.stringify(adaDash.body).includes("Ada Example"), false);
  assert.equal(adaDash.body.kpis.sales, 90);

  const jennySheet = await commission(
    post(
      commissionRep("Jenny", [
        commissionSheet("swt", "SWT 2026", [
          ["Approved Sample", "", "J-10", "", "", "", "CO", "3/2/2026", 100, 30, 20, "TRUE", "", 10, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
          ["Waiting Sample", "", "J-11", "", "", "", "CO", "4/4/2026", 40, 9, 9, "FALSE", "", 0, "FALSE", "", 0, "", "", "FALSE", "", "FALSE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(jennySheet.status, 200);
  assert.equal(jennySheet.body.counts.stored_reps, 3);

  const jennyDash = await dashboard({
    method: "GET",
    headers: as("jenny"),
    url: "/api/data/dashboard?company=SWT",
  });
  assert.equal(jennyDash.body.role, "rep");
  assert.equal(jennyDash.body.kpis.sales, 100);
  assert.deepEqual(
    jennyDash.body.recent.map((job) => [job.quote, job.amount]),
    [["J-10", 100]],
  );
  assert.equal(jennyDash.body.commission.approval.open, true);
  assert.deepEqual(jennyDash.body.commission.approval.items, []);
  const jennyBooks = await accountingApi({ method: "GET", url: "/api/data/accounting", headers: as("admin"), query: { stage: "validate" } });
  const waitingJob = jennyBooks.body.jobs.find((job) => job.jobNo === "J-11");
  const jennySend = await accountingApi({ method: "POST", url: "/api/data/accounting", headers: as("admin"), body: { job: waitingJob.id, action: "sent-to-rep" } });
  assert.equal(jennySend.status, 200);
  const jennySent = await dashboard({ method: "GET", headers: as("jenny"), url: "/api/data/dashboard?company=SWT" });
  assert.equal(jennySent.body.commission.approval.items[0].jobNo, "J-11");
  assert.equal(jennySent.body.commission.approval.items[0].sale, 40);
  assert.equal(adaDash.body.commission.approval.open, false);
  assert.deepEqual(adaDash.body.commission.approval.items, []);
  assert.equal(adaDash.body.commission.totals.approved, 40);
  assert.equal(jennyDash.body.commission.totals.approved, 30);
  assert.equal(jennyDash.body.commission.pending.totalComm, 9);
  assert.equal(jennyDash.body.commission.pending.rows[0].client, "Waiting Sample");
  assert.equal(JSON.stringify(jennyDash.body).includes("Pinetree Sample"), false);
  const combined = await dashboard({
    method: "GET",
    headers: as("jenny"),
    url: "/api/data/dashboard?company=SGC",
  });
  assert.equal(combined.status, 403);

  const admin = await dashboard({
    method: "GET",
    headers: as("admin"),
    url: "/api/data/dashboard?company=SWT",
  });
  assert.equal(admin.body.commission.approval, null);
  assert.equal(admin.body.commission.scope, "all");
  assert.equal(admin.body.demoRep, undefined);
  assert.equal(admin.body.personalDemo, undefined);
  assert.deepEqual(admin.body.commission.swt.reps.map((group) => group.name), ["Ada", "Ben"]);
  assert.equal(admin.body.commission.ssg.reps.map((group) => group.name).join(","), "Ada");
  assert.equal(admin.body.commission.pending.rows.some((row) => row.client === "Hidden Sample"), true);
  assert.equal(admin.body.commission.pending.rows.some((row) => row.client === "Waiting Sample"), false);
  assert.equal(admin.body.commission.swt.rows.some((row) => row.client === "Hidden Sample"), false);
  assert.equal(JSON.stringify(admin.body.commission).includes("Ada Example"), false);
  assert.equal(JSON.stringify(admin.body).includes("Jenny"), false);
  assert.equal(JSON.stringify(admin.body).includes("secret-payout-999"), false);
  assert.equal(admin.body.kpis.sales, 90);
  assert.equal(admin.body.leaderboard.some((row) => row.name === "Jenny"), false);

  const adaKey = admin.body.leaderboard.find((row) => row.name === "Ada").repKey;
  const drilled = await dashboard({
    method: "GET",
    headers: as("admin"),
    url: `/api/data/dashboard?company=SWT&rep=${adaKey}`,
  });
  assert.equal(drilled.body.commission.scope, "rep");
  assert.equal(drilled.body.commission.swt.rows.some((row) => row.client === "Glass Sample Co"), false);
  assert.equal(drilled.body.commission.swt.rows.some((row) => row.client === "Pinetree Sample"), true);

  const clearAda = await commission(
    post(
      commissionRep("Ada Example", [
        commissionSheet("swt", "SWT 2026", [
          ["Hidden Sample", "", "J-1", "", "", "", "", "3/2/2026", 1, 1, 1, "FALSE", "", 0, "FALSE", "", "", "", "", "", "", "FALSE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(clearAda.status, 200);
  assert.equal(clearAda.body.counts.pending, 1);
  assert.equal(clearAda.body.counts.stored_reps, 3);
  assert.equal(JSON.stringify(memoryCommission()).includes("Pinetree Sample"), false);
  assert.equal(JSON.stringify(memoryCommission()).includes("Hidden Sample"), true);
  assert.equal(JSON.stringify(memoryCommission()).includes("Waiting Sample"), true);
});

test("demo view matches that rep and is ignored without demoRep", async () => {
  await ingest(post(upload, { authorization: "Bearer ingest-test-token" }));
  const jenny = await commission(
    post(
      commissionRep("Jenny", [
        commissionSheet("swt", "SWT 2026", [
          ["Jenny Sample", "", "J-10", "", "", "", "CO", "3/2/2026", 100, 30, 20, "TRUE", "", 10, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(jenny.status, 200);

  const asRep = await dashboard({
    method: "GET",
    headers: as("jenny"),
    url: "/api/data/dashboard?company=SWT",
  });
  const asDemo = await dashboard({
    method: "GET",
    headers: as("lead"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.equal(asDemo.status, 200);
  assert.equal(asDemo.body.role, "rep");
  assert.equal(asDemo.body.demoRep, "Jenny");
  assert.equal(asDemo.body.personalDemo, true);
  assert.equal(asDemo.body.commission.scope, "rep");
  assert.equal(asDemo.body.kpis.sales, 100);
  assert.equal(asDemo.body.canAccount, true);
  assert.equal(asRep.body.canAccount, undefined);
  const { demoRep: shown, personalDemo: demoFlag, canAccount: demoAccount, ...demoBody } = asDemo.body;
  assert.equal(shown, "Jenny");
  assert.equal(demoFlag, true);
  assert.equal(demoAccount, true);
  const { personalDemo: repFlag, canAccount: repAccount, ...repBody } = asRep.body;
  assert.equal(repFlag, undefined);
  assert.equal(repAccount, undefined);
  assert.deepEqual(demoBody, repBody);

  const ada = await dashboard({
    method: "GET",
    headers: as("ada"),
    url: "/api/data/dashboard?company=SWT",
  });
  assert.equal(ada.body.role, "rep");
  assert.equal(ada.body.demoRep, undefined);
  assert.equal(ada.body.kpis.sales, 90);
  assert.equal(ada.body.commission.status, "ready");
  assert.equal(ada.body.commission.totals.approved, 0);
  assert.equal(ada.body.commission.pending.count, 0);
  assert.equal(JSON.stringify(ada.body).includes("Jenny Sample"), false);

  const mine = await dashboard({
    method: "GET",
    headers: as("manager"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.equal(mine.body.role, "rep");
  assert.equal(mine.body.canAccount, true);
  assert.equal(mine.body.demoRep, "Ada Example");
  assert.equal(mine.body.personalDemo, false);
  assert.equal(mine.body.kpis.sales, 90);
  assert.equal(mine.body.commission.status, "ready");
  assert.equal(mine.body.commission.totals.approved, 0);
  assert.equal(mine.body.commission.pending.count, 0);
  assert.equal(JSON.stringify(mine.body).includes("Jenny Sample"), false);

  const adminView = await dashboard({
    method: "GET",
    headers: as("lead"),
    url: "/api/data/dashboard?company=SWT",
  });
  assert.equal(adminView.body.role, "admin");
  assert.equal(adminView.body.canAccount, true);
  assert.equal(adminView.body.demoRep, "Jenny");
  assert.equal(adminView.body.personalDemo, true);
  assert.equal(adminView.body.commission.scope, "all");
  assert.equal(adminView.body.kpis.sales, 90);
  assert.equal(adminView.body.leaderboard.some((row) => row.name === "Jenny"), false);
  assert.equal(JSON.stringify(adminView.body).includes("Jenny Sample"), false);
  assert.equal(adminView.body.commission.swt.reps.some((group) => group.name === "Jenny"), false);

  const combined = await dashboard({
    method: "GET",
    headers: as("admin"),
    url: "/api/data/dashboard?company=SGC&year=2026",
  });
  assert.equal(combined.body.summary.companies.find((company) => company.id === "SWT").sales, 90);
  assert.equal(combined.body.summary.total.sales, 185);
  assert.equal(combined.body.summary.leaderboard.some((row) => row.name === "Jenny"), false);
  assert.equal(JSON.stringify(combined.body.commission).includes("Jenny Sample"), false);

  const ignored = await dashboard({
    method: "GET",
    headers: as("admin"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.equal(ignored.body.role, "admin");
  assert.equal(ignored.body.demoRep, undefined);
  assert.equal(ignored.body.commission.scope, "all");
  assert.equal(ignored.body.kpis.sales, adminView.body.kpis.sales);

  const leadSession = await session({ method: "GET", headers: as("lead") });
  assert.deepEqual(leadSession.body, { name: "Jenny", role: "admin", method: "clerk", demoRep: "Jenny" });
  const adaSession = await session({ method: "GET", headers: as("ada") });
  assert.equal(adaSession.body.demoRep, undefined);
  assert.equal(adaSession.body.role, "rep");
});

test("demo agree and dispute persist, and a real rep queue stays empty", async () => {
  await ingest(post(upload, { authorization: "Bearer ingest-test-token" }));
  const adaSheet = await commission(
    post(
      commissionRep("Ada Example", [
        commissionSheet("swt", "SWT 2026", [
          ["Ada Approved", "Z-A", "A-1", "", "", "", "CO", "3/2/2026", 80, 20, 10, "TRUE", "", 10, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
          ["Ada Waiting", "Z-B", "A-2", "", "", "", "CO", "4/4/2026", 50, 7, 7, "FALSE", "", 0, "FALSE", "", -2, "", "", "FALSE", "", "FALSE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(adaSheet.status, 200);
  const jenny = await commission(
    post(
      commissionRep("Jenny", [
        commissionSheet("swt", "SWT 2026", [
          ["Demo Approved", "Z-1", "D-1", "", "", "", "CO", "3/2/2026", 100, 30, 20, "TRUE", "", 10, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
          ["Demo Open", "Z-2", "D-2", "", "", "", "CO", "4/4/2026", 40, 9, 9, "FALSE", "", 0, "FALSE", "", -4, "", "looks low", "FALSE", "", "FALSE"],
          ["Demo Other", "Z-3", "D-3", "", "", "", "CO", "5/5/2026", 25, 5, 5, "FALSE", "", 0, "FALSE", "", 1, "", "", "FALSE", "", "FALSE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(jenny.status, 200);

  const ada = await dashboard({ method: "GET", headers: as("ada"), url: "/api/data/dashboard?company=SWT" });
  assert.equal(ada.body.commission.approval.open, false);
  assert.deepEqual(ada.body.commission.approval.items, []);
  assert.equal(ada.body.commission.pending.rows.some((row) => row.jobNo === "A-2"), true);
  assert.equal(ada.body.commission.totals.approved, 20);
  assert.equal(ada.body.kpis.sales, 90);

  const denied = await approval(post({ decision: "agree", company: "SWT", jobNo: "A-2", quote: "Z-B", note: "no" }, as("ada")));
  assert.equal(denied.status, 403);
  const adaAfter = await dashboard({ method: "GET", headers: as("ada"), url: "/api/data/dashboard?company=SWT" });
  assert.equal(adaAfter.body.kpis.sales, 90);
  assert.equal(adaAfter.body.commission.totals.approved, 20);
  assert.equal(adaAfter.body.commission.pending.totalComm, 7);

  const demo = await dashboard({
    method: "GET",
    headers: as("lead"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.equal(demo.body.personalDemo, true);
  assert.equal(demo.body.commission.approval.open, true);
  assert.deepEqual(demo.body.commission.approval.items, []);
  const demoBooks = await accountingApi({ method: "GET", url: "/api/data/accounting?view=demo", headers: as("lead"), query: { view: "demo", stage: "validate" } });
  const demoSend = await accountingApi({
    method: "POST",
    url: "/api/data/accounting?view=demo",
    headers: as("lead"),
    body: { action: "sent-to-rep", jobs: demoBooks.body.jobs.filter((job) => job.jobNo === "D-2" || job.jobNo === "D-3").map((job) => job.id), view: "demo" },
  });
  assert.equal(demoSend.status, 200);
  const demoSent = await dashboard({ method: "GET", headers: as("lead"), url: "/api/data/dashboard?company=SWT&view=demo" });
  assert.deepEqual(
    demoSent.body.commission.approval.items.map((item) => [item.quote, item.jobNo, item.sale, item.commission]),
    [
      ["Z-3", "D-3", 25, 5],
      ["Z-2", "D-2", 40, 9],
    ],
  );
  assert.equal(demoSent.body.commission.approval.items[1].breakdown.find((line) => line.label === "Over / under").amount, -4);
  assert.equal(demo.body.commission.totals.approved, 30);
  assert.equal(demo.body.kpis.sales, 100);
  assert.equal(JSON.stringify(demo.body.commission.schedule).includes("D-2"), false);
  assert.equal(JSON.stringify(demo.body.commission.swt.rows).includes("D-2"), false);

  const missingView = await approval(post({ decision: "agree", company: "SWT", jobNo: "D-2", quote: "Z-2" }, as("lead")));
  assert.equal(missingView.status, 403);
  const approvedRow = await approval(post({ decision: "agree", company: "SWT", jobNo: "D-1", quote: "Z-1", view: "demo" }, as("lead")));
  assert.equal(approvedRow.status, 404);

  const agree = await approval(
    post({ decision: "agree", company: "SWT", jobNo: "D-2", quote: "Z-2", note: "Looks right", view: "demo" }, as("lead")),
  );
  assert.equal(agree.status, 200);
  assert.equal(agree.body.decision, "agree");
  const dispute = await approval(
    post({ decision: "dispute", company: "SWT", jobNo: "D-3", quote: "Z-3", note: "Rate is off", view: "demo" }, as("lead")),
  );
  assert.equal(dispute.status, 200);

  const again = await dashboard({
    method: "GET",
    headers: as("lead"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.equal(again.body.commission.approval.items.some((item) => item.jobNo === "D-2"), false);
  assert.equal(again.body.commission.approval.answered.some((item) => item.jobNo === "D-2"), true);
  assert.equal(again.body.commission.approval.items.some((item) => item.jobNo === "D-3"), false);
  assert.equal(again.body.commission.approval.answered.some((item) => item.jobNo === "D-3"), true);
  assert.equal(again.body.commission.totals.approved, 30);
  const books = await accountingApi({ method: "GET", url: "/api/data/accounting?view=demo", headers: as("lead"), query: { view: "demo" } });
  const agreedJob = books.body.jobs.find((job) => job.jobNo === "D-2" || job.zoho === "Z-2");
  assert.equal(agreedJob.workflow.rep.decision, "agree");
  const disputedJob = books.body.jobs.find((job) => job.jobNo === "D-3" || job.zoho === "Z-3");
  assert.equal(disputedJob.workflow.rep.decision, "dispute");
  assert.equal(disputedJob.workflow.rep.note, "Rate is off");
  assert.ok(disputedJob.workflow.rep.at);
  assert.equal(again.body.kpis.sales, 100);
  const stored = await readApprovals();
  assert.equal(stored.responses.length, 2);
  assert.equal(stored.responses.every((row) => row.rep === "Jenny" && row.demo === true), true);
  assert.equal(JSON.stringify(stored).includes("Demo Open"), false);
  assert.equal(JSON.stringify(stored).includes("Looks right"), true);

  const repReset = await approval(post({ action: "reset-demo" }, as("ada")));
  assert.equal(repReset.status, 403);
  const adminReset = await approval(post({ action: "reset-demo" }, as("admin")));
  assert.equal(adminReset.status, 403);
  assert.equal((await readApprovals()).responses.length, 2);
  const reset = await approval(post({ action: "reset-demo" }, as("lead")));
  assert.equal(reset.status, 200);
  const cleared = await dashboard({
    method: "GET",
    headers: as("lead"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.deepEqual(cleared.body.commission.approval.items, []);
  assert.equal((await readApprovals()).responses.length, 0);
  assert.equal(((await readApprovals()).sends || []).length, 0);
  const resent = await accountingApi({
    method: "POST",
    url: "/api/data/accounting?view=demo",
    headers: as("lead"),
    body: { action: "sent-to-rep", jobs: demoBooks.body.jobs.filter((job) => job.jobNo === "D-2" || job.jobNo === "D-3").map((job) => job.id), view: "demo" },
  });
  assert.equal(resent.status, 200);
  const reopened = await dashboard({ method: "GET", headers: as("lead"), url: "/api/data/dashboard?company=SWT&view=demo" });
  assert.equal(reopened.body.commission.approval.items.some((item) => item.jobNo === "D-2"), true);
  assert.equal(reopened.body.commission.approval.items.some((item) => item.jobNo === "D-3"), true);
  assert.equal(reopened.body.commission.approval.items.every((item) => !item.response), true);

  const adminView = await dashboard({ method: "GET", headers: as("lead"), url: "/api/data/dashboard?company=SWT" });
  assert.equal(adminView.body.commission.approval, null);
  assert.equal(JSON.stringify(adminView.body.commission).includes("Demo Open"), false);
});

test("demo approve cards carry fake film lines and a real rep queue stays closed", async () => {
  const jenny = await commission(
    post(
      commissionRep("Jenny", [
        commissionSheet("swt", "SWT 2026", [
          ["Demo Film", "WT-03725", "WT-03725", "", "", "", "CO", "4/4/2026", 40, 9, 9, "FALSE", "", 0, "FALSE", "", -4, "", "", "FALSE", "", "FALSE"],
        ]),
      ]),
      { authorization: "Bearer commission-test-token" },
    ),
  );
  assert.equal(jenny.status, 200);
  const beforeSend = await dashboard({
    method: "GET",
    headers: as("lead"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.equal(beforeSend.body.commission.approval.items.some((entry) => entry.quote === "WT-03725"), false);
  const filmBooks = await accountingApi({ method: "GET", url: "/api/data/accounting?view=demo", headers: as("lead"), query: { view: "demo", stage: "validate" } });
  const filmJob = filmBooks.body.jobs.find((job) => job.jobNo === "WT-03725" || job.zoho === "WT-03725");
  const filmSend = await accountingApi({ method: "POST", url: "/api/data/accounting?view=demo", headers: as("lead"), body: { job: filmJob.id, action: "sent-to-rep", view: "demo" } });
  assert.equal(filmSend.status, 200);
  const demo = await dashboard({
    method: "GET",
    headers: as("lead"),
    url: "/api/data/dashboard?company=SWT&view=demo",
  });
  assert.equal(demo.status, 200);
  const item = demo.body.commission.approval.items.find((entry) => entry.quote === "WT-03725");
  assert.equal(item.math.lines[0].film, "Prestige 70");
  assert.equal(item.math.lines[0].room, "Office");
  assert.equal(item.math.commission, 9);
  assert.equal(item.math.tierRule.includes("rate"), true);
  assert.equal(demo.body.commission.totals.approved, 0);
  assert.equal(JSON.stringify(demo.body).includes("SWT_COMMISSION"), false);
  const ada = await dashboard({ method: "GET", headers: as("ada"), url: "/api/data/dashboard?company=SWT" });
  assert.equal(ada.body.commission.approval.open, false);
  assert.deepEqual(ada.body.commission.approval.items, []);
});
});
