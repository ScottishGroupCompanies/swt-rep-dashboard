import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { handle as accountingApi } from "../api/data/accounting.js";
import { handle as dashboard } from "../api/data/dashboard.js";
import { handle as approvalApi } from "../api/data/approval.js";
import { setCalculatorFetchForTests } from "../src/swt-calculator.js";
import { lookupClerkUser, setClerkDepsForTests } from "../api/lib/clerk.js";
import { resetMemoryStore, writeCommission } from "../api/lib/store.js";
import {
  accountingJobId,
  applySubmission,
  baselineBreakdown,
  parseOpening,
  buildPayroll,
  currentPeriod,
  listJobs,
  payableCommission,
  payrollDate,
  periodForDate,
  periodLabel,
  swtRate,
} from "../src/accounting.js";
import { commissionView, mergeCommissionSnapshots, prepareCommissionSnapshot } from "../src/approved-commissions.js";
import { demoCalculatorJob } from "../src/demo-lines.js";
import { clearQuoteResolveCache } from "../src/quote-resolve.js";
import { renderAccountingPage, showAccountingNav } from "../src/accounting-page.js";

process.env.DATA_STORE = "memory";

function row(overrides = {}) {
  return {
    company: "SWT",
    rep: "Dana Hojnacki",
    year: "2026",
    tab: "SWT 2026",
    job_no: "WT-01000",
    client: "Northwind Sample",
    loc: "CO - Denver",
    zoho: "WT-01000",
    date_sold: "2026-12-01",
    job_total: 100000,
    total_comm: 7000,
    first_commission: 7000,
    first_paid_date: "2026-12-18",
    first_paid: true,
    second_commission: 0,
    second_paid_date: null,
    second_paid: false,
    validated: true,
    notes: "",
    validator_note: "",
    over_under: 0,
    admin_approved: true,
    admin_approved_on: "",
    admin_approved_at: "",
    approval_source: "legacy",
    ...overrides,
  };
}

function store(rows) {
  return {
    version: 1,
    reps: [{ rep: rows[0]?.rep || "Dana Hojnacki", rows }],
  };
}

test("SWT rates match the owner schedule", () => {
  assert.equal(swtRate("Dana Hojnacki"), 0.07);
  assert.equal(swtRate("Amy Haley"), 0.05);
  assert.equal(swtRate("Blake Parish"), 0.15);
  assert.equal(swtRate("Scott Gafney"), 0.15);
  assert.equal(swtRate("John"), 0.15);
  assert.equal(swtRate("Ada Example"), null);
});

test("pay periods are Monday through Sunday from 2026-09-21", () => {
  const first = periodForDate("2026-09-21");
  assert.equal(first.start, "2026-09-21");
  assert.equal(first.end, "2026-10-04");
  assert.equal(periodLabel(first), "09.21–10.04");
  assert.equal(periodForDate("2026-10-04").start, "2026-09-21");
  const second = periodForDate("2026-10-05");
  assert.equal(second.start, "2026-10-05");
  assert.equal(second.end, "2026-10-18");
  const current = periodForDate("2026-12-21");
  assert.equal(current.start, "2026-12-14");
  assert.equal(current.end, "2026-12-27");
  assert.equal(periodLabel(current), "12.14–12.27");
  const next = periodForDate("2026-12-28");
  assert.equal(next.start, "2026-12-28");
  assert.equal(next.end, "2027-01-10");
  assert.equal(periodLabel(next), "12.28–01.10");
  assert.equal(currentPeriod(new Date("2026-12-21T18:00:00Z")).start, "2026-12-14");
});

test("payroll uses the sheet pay period, then a paid date, then a computed sale date", () => {
  const labeled = payrollDate(row({ pay_period: "12.14-12.27", year: "2026", first_paid_date: "2026-12-01" }));
  assert.equal(labeled.date, "2026-12-14");
  assert.equal(labeled.source, "pay_period");
  assert.equal(labeled.onSheet, true);
  assert.equal(payrollDate(row()).source, "paid");
  assert.equal(payrollDate(row()).onSheet, true);
  const computed = payrollDate(row({ first_paid_date: null, second_paid_date: null, date_sold: "2026-11-02" }));
  assert.equal(computed.source, "computed");
  assert.equal(computed.onSheet, false);
  assert.equal(computed.date, "2026-11-02");
});

test("ingest records the day a pending row becomes admin approved and leaves older approved rows undated", () => {
  const pending = prepareCommissionSnapshot({
    reps: [{
      rep: "Dana Hojnacki",
      sheets: [{
        company: "swt",
        tab: "SWT 2026",
        headers: ["Client", "Zoho #", "Job #", "Date Sold", "Job Total", "Total Comm", "Admin Approved"],
        rows: [["Northwind Sample", "WT-01000", "WT-01000", "12/1/2026", 1000, 70, "FALSE"]],
      }],
    }],
  });
  const approved = prepareCommissionSnapshot({
    reps: [{
      rep: "Dana Hojnacki",
      sheets: [{
        company: "swt",
        tab: "SWT 2026",
        headers: ["Client", "Zoho #", "Job #", "Date Sold", "Job Total", "Total Comm", "1st Pd Date", "Admin Approved", "Admin Approved Date"],
        rows: [
          ["Northwind Sample", "WT-01000", "WT-01000", "12/1/2026", 1000, 70, "12/18/2026", "TRUE", ""],
          ["Already Sample", "WT-01001", "WT-01001", "11/1/2026", 500, 35, "11/15/2026", "TRUE", "11/20/2026"],
        ],
      }],
    }],
  });
  const stamped = mergeCommissionSnapshots(pending.snapshot, approved.snapshot, { now: "2026-12-21T18:00:00Z" });
  const became = stamped.reps[0].rows.find((item) => item.job_no === "WT-01000");
  const dated = stamped.reps[0].rows.find((item) => item.job_no === "WT-01001");
  assert.equal(became.approval_source, "first_seen");
  assert.equal(became.admin_approved_at, "2026-12-21");
  assert.equal(dated.approval_source, "column");
  assert.equal(dated.admin_approved_at, "2026-11-20");

  const again = mergeCommissionSnapshots(stamped, approved.snapshot, { now: "2026-12-28T18:00:00Z" });
  assert.equal(again.reps[0].rows.find((item) => item.job_no === "WT-01000").admin_approved_at, "2026-12-21");

  const arrived = mergeCommissionSnapshots(null, approved.snapshot, { now: "2026-12-21T18:00:00Z" });
  assert.equal(arrived.reps[0].rows.find((item) => item.job_no === "WT-01000").approval_source, "legacy");
});

test("an edit recalculates SWT commission, marks the field, and revert drops it", () => {
  const source = store([row()]);
  const baseline = baselineBreakdown(source.reps[0].rows[0], { status: "missing_key", job: null });
  assert.equal(baseline.amounts.rate, 0.07);
  assert.equal(baseline.amounts.commission, 70);
  assert.ok(baseline.flags.includes("Needs review"));
  const edited = applySubmission(baseline, {
    touched: ["amounts.charged", "amounts.list", "amounts.paidByCard"],
    amounts: { charged: 20000, list: 20000, paidByCard: true, rate: 0.15 },
  });
  assert.equal(edited.amounts.commission, 2913);
  assert.ok(edited.editedFields.includes("amounts.charged"));
  assert.ok(edited.flags.includes("Card fee"));
  assert.equal(payableCommission(source.reps[0].rows[0], edited), 2913);
  assert.equal(payableCommission(source.reps[0].rows[0], baseline), 70);
});

test("SSG keeps the sheet sale, rate, and commission", () => {
  const ssg = row({
    company: "SSG",
    rep: "Ada Example",
    job_no: "SG-10",
    zoho: "SG-10",
    job_total: 20000,
    total_comm: 5000,
    approval_source: "legacy",
  });
  const sheet = baselineBreakdown(ssg, null);
  assert.equal(sheet.amounts.charged, 200);
  assert.equal(sheet.amounts.commission, 50);
  assert.equal(sheet.calculator.status, "ssg");
  assert.equal(sheet.rules, "");
});

test("payroll counts only admin-approved jobs in the period, with company subtotals", () => {
  const rows = [
    row(),
    row({
      rep: "Jenny",
      job_no: "WT-01002",
      zoho: "WT-01002",
      client: "Demo Shop",
      total_comm: 1000,
      first_paid_date: "2026-12-16",
    }),
    row({
      company: "SSG",
      rep: "Ada Example",
      job_no: "SG-1",
      zoho: "SG-1",
      client: "Harbor Sample",
      total_comm: 2500,
      first_paid_date: "2026-12-20",
    }),
    row({ job_no: "WT-01999", zoho: "WT-01999", admin_approved: false, total_comm: 999900, first_paid_date: "2026-12-20" }),
    row({ job_no: "WT-01800", zoho: "WT-01800", first_paid_date: "2026-11-01", total_comm: 100 }),
  ];
  const payroll = buildPayroll({ reps: [
    { rep: "Dana Hojnacki", rows: rows.filter((item) => item.rep === "Dana Hojnacki" && item.company === "SWT") },
    { rep: "Jenny", rows: rows.filter((item) => item.rep === "Jenny") },
    { rep: "Ada Example", rows: rows.filter((item) => item.rep === "Ada Example") },
  ] }, { jobs: {} }, periodForDate("2026-12-21"));
  assert.equal(payroll.label, "12.14–12.27");
  assert.equal(payroll.total.jobs, 3);
  assert.equal(payroll.total.commission, 105);
  assert.equal(payroll.rows.find((item) => item.rep === "Jenny").demo, true);
  assert.equal(payroll.companies.find((item) => item.company === "SWT").commission, 80);
  assert.equal(payroll.companies.find((item) => item.company === "SSG").commission, 25);
  assert.match(payroll.dateSourceNote, /payout date or Comm Paid/);
  const listed = listJobs(store(rows), { q: "WT-01000", status: "approved" });
  assert.equal(listed.count, 1);
  assert.equal(listed.jobs[0].id, accountingJobId(rows[0]));
});

test("calculator lines fill film, size, price, list, and the bulk discount", () => {
  assert.deepEqual(parseOpening("Office 36x48 (2)"), { room: "Office", width: 36, height: 48, qty: 2 });
  assert.deepEqual(parseOpening("Prestige 70"), { room: "", width: "", height: "", qty: "" });
  const job = baselineBreakdown(row(), {
    status: "ok",
    quote: "WT-01000",
    job: {
      customer: "Northwind Sample",
      listAmount: 900,
      commissionableAmount: 1000,
      quoteAmount: 1040,
      rate: 0.07,
      lines: [{
        itemName: "Window Film",
        description: "Office 36x48 (2) Prestige 70",
        film: "Prestige 70",
        catalogProduct: "3M Prestige 70",
        sellPerSf: 14,
        pricingGroup: 4,
        sf: 24,
        quoteLineAmount: 336,
        listAmount: 336,
        removal: false,
        cBond: false,
        french: false,
        lump: false,
      }, {
        itemName: "Film Removal",
        description: "Lobby 48x72 existing film",
        film: "",
        catalogProduct: "Removal",
        sellPerSf: 1.25,
        pricingGroup: 4,
        sf: 24,
        quoteLineAmount: 30,
        listAmount: 30,
        removal: true,
        cBond: true,
        french: true,
        lump: true,
      }],
      listDetail: {
        bulkDiscountRate: 0.05,
        bulkDiscount: 18.3,
        bulkDiscountBase: 366,
        highestPricingGroup: 4,
        bulkDiscountThreshold: 0,
      },
      excludedLines: [],
      discountLines: [],
    },
  });
  const film = job.lines[0];
  assert.equal(film.film, "Prestige 70");
  assert.equal(film.itemName, "Window Film");
  assert.equal(film.description, "Office 36x48 (2) Prestige 70");
  assert.equal(film.room, "Office");
  assert.equal(film.width, 36);
  assert.equal(film.height, 48);
  assert.equal(film.qty, 2);
  assert.equal(film.sqft, 24);
  assert.equal(film.sellPerSf, 14);
  assert.equal(film.price, 336);
  assert.equal(film.listPrice, 336);
  assert.equal(film.pricingGroup, "4");
  assert.equal(job.lines[1].film, "Removal");
  assert.equal(job.lines[1].flags, "Removal, French panes, C-Bond, Lump sum");
  assert.equal(job.lines[1].room, "Lobby");
  const other = job.lines.find((line) => line.kind === "other");
  assert.equal(other.film, "Bulk discount");
  assert.equal(other.price, -18.3);
  assert.match(other.description, /5% bulk discount/);
  assert.match(other.description, /group 4/);
  assert.equal(job.amounts.other, -18.3);
  assert.equal(job.amounts.list, 900);
  const html = renderAccountingPage({ tab: "jobs", company: "all", rep: "all", status: "all", q: "", job });
  assert.match(html, /Prestige 70/);
  assert.match(html, /\$\/SF/);
  assert.match(html, /Bulk discount/);
  assert.match(html, /French panes/);
  assert.match(html, /Office 36x48 \(2\) Prestige 70/);
  assert.match(html, /36 × 48 in, qty 2, 24 sq ft/);
  assert.equal(html.includes("sheet-lines"), false);
  assert.equal(html.includes("Exp."), false);
  const editing = renderAccountingPage({ tab: "jobs", company: "all", rep: "all", status: "all", q: "", job, editingLines: "all" });
  assert.match(editing, /sheet-lines/);
  assert.match(editing, /data-path="lines.0.film"/);
});

test("Jenny demo quotes open with fake film lines", () => {
  for (const quote of ["WT-03725", "WT-03726", "WT-03727", "WT-03728"]) {
    const sample = row({
      rep: "Jenny",
      client: "Demo Shop",
      job_no: quote,
      zoho: quote,
      admin_approved: false,
    });
    const calculator = demoCalculatorJob(sample);
    assert.equal(calculator.status, "demo");
    const job = baselineBreakdown(sample, calculator);
    assert.ok(job.lines.some((line) => line.film && line.film !== "Bulk discount"));
    assert.ok(job.lines.some((line) => line.room || line.flags.includes("Lump sum")));
    const html = renderAccountingPage({ tab: "jobs", company: "all", rep: "all", status: "all", q: "", job });
    assert.match(html, /Demo line items/);
    assert.match(html, new RegExp(job.lines[0].film));
  }
  assert.equal(demoCalculatorJob(row({ zoho: "WT-03725", job_no: "WT-03725" })), null);
});

test("the breakdown page labels the paper sheet and a demo rep", () => {
  const html = renderAccountingPage({
    tab: "jobs",
    company: "all",
    rep: "all",
    status: "all",
    q: "",
    job: baselineBreakdown(row({ rep: "Jenny", client: "Demo Shop", job_no: "WT-00001", zoho: "WT-00001" }), { status: "missing_key" }),
  });
  assert.match(html, /Demo rep/);
  assert.match(html, /Film Total/);
  assert.match(html, /Charged to Client/);
  assert.match(html, /Total Commission/);
  assert.match(html, /Revert to Zoho/);
  assert.equal(html.includes("@"), false);
  assert.equal(html.includes("Dana 7%"), false);
  assert.equal(html.includes("SWT rules"), false);
  const list = renderAccountingPage({ tab: "jobs", company: "all", rep: "all", status: "all", q: "", list: { count: 0, jobs: [] } });
  assert.equal(list.includes("Dana 7%"), false);
  assert.equal(list.includes("Amy 5%"), false);
  assert.equal(list.includes("15%"), false);
});

test("accounting API is closed to reps and open to accounting", async () => {
  const saved = {
    users: process.env.DASHBOARD_CLERK_USERS,
    secret: process.env.CLERK_SECRET_KEY,
    emails: process.env.DASHBOARD_ACCOUNTING_EMAILS,
  };
  process.env.CLERK_SECRET_KEY = "test-clerk-secret";
  process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
    "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
    "admin@example.com": { name: "Admin", role: "admin" },
    "books@example.com": { name: "Books", role: "accounting" },
  });
  process.env.DASHBOARD_ACCOUNTING_EMAILS = "ada@example.com,extra@example.com";
  assert.equal(lookupClerkUser("ada@example.com").role, "rep");
  assert.equal(lookupClerkUser("books@example.com").role, "accounting");
  assert.equal(lookupClerkUser("extra@example.com").role, "accounting");
  assert.equal(lookupClerkUser("extra@example.com").name.includes("@"), false);
  setClerkDepsForTests({
    async verifyToken(token) {
      return { sub: token };
    },
    async getUser(id) {
      const email = id === "admin" ? "admin@example.com" : id === "books" ? "books@example.com" : "ada@example.com";
      return {
        primaryEmailAddressId: "idn_1",
        emailAddresses: [{ id: "idn_1", emailAddress: email, verification: { status: "verified" } }],
      };
    },
  });
  resetMemoryStore();
  await writeCommission(store([row({ rep: "Jenny", client: "Demo Shop" })]));
  const rep = await accountingApi({ method: "GET", url: "/api/data/accounting", headers: { authorization: "Bearer ada" }, query: {} });
  assert.equal(rep.status, 403);
  const books = await accountingApi({ method: "GET", url: "/api/data/accounting", headers: { authorization: "Bearer books" }, query: {} });
  assert.equal(books.status, 200);
  assert.equal(books.body.approvalProcess, false);
  assert.equal(books.body.jobs[0].demo, true);
  const booksPayroll = await accountingApi({
    method: "GET",
    url: "/api/data/accounting?tab=payroll",
    headers: { authorization: "Bearer books" },
    query: { tab: "payroll" },
  });
  assert.equal(booksPayroll.status, 200);
  assert.equal(booksPayroll.body.tab, "payroll");
  assert.ok(booksPayroll.body.payroll);
  const booksCsv = await accountingApi({
    method: "GET",
    url: "/api/data/accounting?tab=payroll&format=csv",
    headers: { authorization: "Bearer books" },
    query: { tab: "payroll", format: "csv" },
  });
  assert.equal(booksCsv.status, 200);
  assert.match(booksCsv.body.filename, /^payroll-/);
  assert.equal(typeof booksCsv.body.csv, "string");
  const booksDash = await dashboard({ method: "GET", url: "/api/data/dashboard", headers: { authorization: "Bearer books" } });
  assert.equal(booksDash.status, 200);
  assert.equal(booksDash.body.role, "accounting");
  assert.equal(booksDash.body.accountingOnly, true);
  assert.equal(booksDash.body.commission.status, "hidden");
  const repDash = await dashboard({ method: "GET", url: "/api/data/dashboard?company=SWT", headers: { authorization: "Bearer ada" } });
  assert.equal(repDash.status, 200);
  assert.equal(repDash.body.commission.status, "hidden");
  const adminOpen = await accountingApi({ method: "GET", url: "/api/data/accounting", headers: { authorization: "Bearer admin" }, query: {} });
  assert.equal(adminOpen.status, 200);
  assert.equal(adminOpen.body.jobs[0].demo, true);
  assert.equal(adminOpen.body.approvalProcess, false);
  const pausedSend = await accountingApi({
    method: "POST",
    url: "/api/data/accounting",
    headers: { authorization: "Bearer admin" },
    body: { job: adminOpen.body.jobs[0].id, action: "sent-to-rep" },
  });
  assert.equal(pausedSend.status, 403);
  const booksSend = await accountingApi({
    method: "POST",
    url: "/api/data/accounting",
    headers: { authorization: "Bearer books" },
    body: { job: books.body.jobs[0].id, action: "sent-to-rep" },
  });
  assert.equal(booksSend.status, 403);
  const booksMark = await accountingApi({
    method: "POST",
    url: "/api/data/accounting",
    headers: { authorization: "Bearer books" },
    body: { job: books.body.jobs[0].id, action: "admin-approved" },
  });
  assert.equal(booksMark.status, 403);
  const booksAgree = await approvalApi({
    method: "POST",
    url: "/api/data/approval",
    headers: { authorization: "Bearer books" },
    body: { decision: "agree", company: "SWT", quote: "WT-01000" },
  });
  assert.equal(booksAgree.status, 403);
  setClerkDepsForTests(null);
  resetMemoryStore();
  for (const [key, value] of Object.entries({
    DASHBOARD_CLERK_USERS: saved.users,
    CLERK_SECRET_KEY: saved.secret,
    DASHBOARD_ACCOUNTING_EMAILS: saved.emails,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("Jenny's demo view keeps the accounting tab and opens only her demo rows", async () => {
  assert.equal(showAccountingNav({ role: "admin" }), true);
  assert.equal(showAccountingNav({ role: "accounting", accountingOnly: true }), true);
  assert.equal(showAccountingNav({ role: "rep", canAccount: true, personalDemo: true }), true);
  assert.equal(showAccountingNav({ role: "rep" }), false);

  const saved = {
    users: process.env.DASHBOARD_CLERK_USERS,
    secret: process.env.CLERK_SECRET_KEY,
  };
  process.env.CLERK_SECRET_KEY = "test-clerk-secret";
  process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
    "lead@example.com": { name: "Admin", role: "admin", demoRep: "Jenny" },
    "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
  });
  setClerkDepsForTests({
    async verifyToken(token) {
      return { sub: token };
    },
    async getUser(id) {
      return {
        primaryEmailAddressId: "idn_1",
        emailAddresses: [{
          id: "idn_1",
          emailAddress: id === "lead" ? "lead@example.com" : "ada@example.com",
          verification: { status: "verified" },
        }],
      };
    },
  });
  resetMemoryStore();
  await writeCommission({
    version: 1,
    reps: [
      { rep: "Dana Hojnacki", rows: [row({ zoho: "WT-REAL", job_no: "WT-REAL", client: "Real Sample" })] },
      { rep: "Jenny", rows: [row({ rep: "Jenny", zoho: "WT-03725", job_no: "WT-03725", client: "Demo Shop", admin_approved: false, total_comm: 0 })] },
    ],
  });
  const headers = { authorization: "Bearer lead" };
  const real = await accountingApi({ method: "GET", url: "/api/data/accounting", headers, query: {} });
  assert.equal(real.status, 200);
  assert.equal(real.body.demoView, false);
  assert.equal(real.body.jobs.length, 2);
  const demo = await accountingApi({ method: "GET", url: "/api/data/accounting?view=demo", headers, query: { view: "demo" } });
  assert.equal(demo.status, 200);
  assert.equal(demo.body.demoView, true);
  assert.equal(demo.body.jobs.length, 1);
  assert.equal(demo.body.jobs[0].zoho, "WT-03725");
  assert.equal(demo.body.jobs[0].demo, true);
  assert.equal(JSON.stringify(demo.body).includes("Real Sample"), false);
  const opened = await accountingApi({
    method: "GET",
    url: `/api/data/accounting?view=demo&job=${demo.body.jobs[0].id}`,
    headers,
    query: { view: "demo", job: demo.body.jobs[0].id },
  });
  assert.equal(opened.status, 200);
  assert.equal(opened.body.demoView, true);
  assert.equal(opened.body.job.header.zoho, "WT-03725");
  assert.equal(opened.body.job.calculator.status, "demo");
  assert.equal(opened.body.job.lines[0].film, "Prestige 70");
  assert.equal(opened.body.job.lines[0].room, "Office");
  assert.equal(opened.body.job.amounts.commission, 0);
  const rep = await accountingApi({ method: "GET", url: "/api/data/accounting?view=demo", headers: { authorization: "Bearer ada" }, query: { view: "demo" } });
  assert.equal(rep.status, 403);
  const page = renderAccountingPage({
    tab: "jobs",
    demoView: true,
    company: "all",
    rep: "all",
    status: "all",
    q: "",
    list: demo.body,
  });
  assert.match(page, /Demo view/);
  assert.match(page, /WT-03725/);
  assert.match(page, /Jenny \(demo\)/);

  const savedKey = process.env.SWT_COMMISSION_API_KEY;
  process.env.SWT_COMMISSION_API_KEY = "test-calculator-key";
  setCalculatorFetchForTests(async (url, options) => {
    assert.match(String(url), /\/api\/v1\/jobs\/WT-01088$/);
    assert.equal(options.headers.Authorization, "Bearer test-calculator-key");
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          fetchedAt: "2026-12-21T00:00:00Z",
          jobs: [{
            quoteNumber: "WT-01088",
            customer: "Real Sample",
            listAmount: 400,
            commissionableAmount: 380,
            quoteAmount: 395.2,
            rate: 0.07,
            lines: [{
              itemName: "Window Film",
              description: "Office 36x48 (2) Prestige 70",
              film: "Prestige 70",
              catalogProduct: "Prestige 70",
              sellPerSf: 14,
              pricingGroup: 4,
              sf: 24,
              quoteLineAmount: 336,
              listAmount: 336,
              removal: false,
              cBond: false,
              french: false,
              lump: false,
            }],
            listDetail: { bulkDiscountRate: 0.02, bulkDiscount: 8, bulkDiscountBase: 400, highestPricingGroup: 4, bulkDiscountThreshold: 0 },
            excludedLines: [],
            discountLines: [],
          }],
        };
      },
    };
  });
  await writeCommission({
    version: 1,
    reps: [{ rep: "Dana Hojnacki", rows: [row({ zoho: "WT-01088", job_no: "WT-01088", client: "Real Sample" })] }],
  });
  const listedReal = await accountingApi({ method: "GET", url: "/api/data/accounting", headers, query: {} });
  const realJob = await accountingApi({
    method: "GET",
    url: `/api/data/accounting?job=${listedReal.body.jobs[0].id}`,
    headers,
    query: { job: listedReal.body.jobs[0].id },
  });
  assert.equal(realJob.status, 200);
  assert.equal(realJob.body.job.lines[0].film, "Prestige 70");
  assert.equal(realJob.body.job.lines[0].room, "Office");
  assert.equal(realJob.body.job.lines[0].qty, 2);
  assert.equal(realJob.body.job.lines.some((line) => line.film === "Bulk discount" && line.price === -8), true);
  assert.equal(JSON.stringify(realJob.body).includes("test-calculator-key"), false);
  setCalculatorFetchForTests(null);
  if (savedKey === undefined) delete process.env.SWT_COMMISSION_API_KEY;
  else process.env.SWT_COMMISSION_API_KEY = savedKey;

  setClerkDepsForTests(null);
  for (const [key, value] of Object.entries({
    DASHBOARD_CLERK_USERS: saved.users,
    CLERK_SECRET_KEY: saved.secret,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  resetMemoryStore();
});

test("payroll puts a third payout in its own pay period and includes that amount", () => {
  const prepared = prepareCommissionSnapshot({
    reps: [{
      rep: "Dana Hojnacki",
      sheets: [{
        company: "swt",
        tab: "SWT 2026",
        headers: ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "1st Commission", "1st Pd Date", "2nd Commission", "2nd Pd Date", "3rd Comm", "3rd Paid Date", "Admin Approved"],
        rows: [["Northwind Sample", "WT-03000", "12/1/2026", 2000, 165, 100, "12/18/2026", 40, "12/20/2026", 25, "1/2/2027", "TRUE"]],
      }],
    }],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  const store = mergeCommissionSnapshots(null, prepared.snapshot, { now: "2026-12-22T18:00:00Z" });
  const current = buildPayroll(store, null, periodForDate("2026-12-22"), "2026-12-22");
  const next = buildPayroll(store, null, periodForDate("2026-12-28"), "2026-12-22");
  assert.equal(current.period.start, "2026-12-14");
  assert.equal(current.total.commission, 140);
  assert.equal(next.period.start, "2026-12-28");
  assert.equal(next.period.end, "2027-01-10");
  assert.equal(next.total.commission, 25);
  assert.equal(next.rows[0].items[0].commission, 25);
});

test("accounting shows a Changed marker when an approved commission changes", () => {
  const upload = (total) => prepareCommissionSnapshot({
    reps: [{
      rep: "Dana Hojnacki",
      sheets: [{
        company: "swt",
        tab: "SWT 2026",
        headers: ["Client", "Zoho #", "Job #", "Date Sold", "Job Total", "Total Comm", "1st Commission", "1st Pd Date", "Admin Approved"],
        rows: [["Northwind Sample", "WT-01000", "WT-01000", "12/1/2026", 1000, total, total, "12/18/2026", "TRUE"]],
      }],
    }],
  });
  const first = mergeCommissionSnapshots(null, upload(70).snapshot, { now: "2026-12-21T18:00:00Z" });
  const changed = mergeCommissionSnapshots(first, upload(85).snapshot, { now: "2026-12-22T18:00:00Z" });
  const listed = listJobs(changed, {});
  assert.equal(listed.jobs[0].commission, 85);
  assert.equal(listed.jobs[0].commissionChange.fields[0].old, 70);
  assert.equal(listed.jobs[0].commissionChange.fields[0].new, 85);
  const html = renderAccountingPage({ tab: "jobs", company: "all", rep: "all", status: "all", q: "", stage: "approved", list: listed });
  assert.match(html, /Changed/);
  assert.match(html, /\$70\.00 → \$85\.00/);
  const view = commissionView(changed, "Dana Hojnacki", { today: "2026-12-22" });
  assert.equal(view.swt.rows[0].totalComm, 85);
});

afterEach(() => {
  setClerkDepsForTests(null);
  setCalculatorFetchForTests(null);
  clearQuoteResolveCache();
  delete process.env.SWT_COMMISSION_API_KEY;
  resetMemoryStore();
});
