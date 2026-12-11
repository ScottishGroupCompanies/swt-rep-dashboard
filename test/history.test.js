import assert from "node:assert/strict";
delete process.env.DASHBOARD_SWT_REPS;
import { describe, test } from "node:test";
import { handle as dashboard } from "../api/data/dashboard.js";
import { handle as ingest } from "../api/ingest/data.js";
import { setClerkDepsForTests } from "../api/lib/clerk.js";
import { readHistory, readHistoryAll, readSnapshot, resetMemoryStore } from "../api/lib/store.js";
import { repKey } from "../src/reps.js";
import { allJobs, mergeSales, prepareHistory, prepareSnapshot } from "../src/sales.js";
import { buildSgcReport } from "../src/sgc.js";
import { buildCareer, buildDashboard } from "../src/view.js";

process.env.DATA_STORE = "memory";
process.env.DATA_INGEST_TOKEN = "ingest-test-token";
process.env.CLERK_SECRET_KEY = "test-clerk-secret";
process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
  "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
  "admin@example.com": { name: "Admin", role: "admin" },
  "lead@example.com": { name: "Jenny", role: "admin", demoRep: "Ada Example" },
});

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

const emails = {
  ada: "ada@example.com",
  admin: "admin@example.com",
  lead: "lead@example.com",
};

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
    amount: 10,
    amount_pre_fee: 10,
    is_change_order: false,
    status: "",
    tab: "2026",
    row: 2,
    ...overrides,
  };
}

function snapshotBody(swtJobs, ssgJobs = [], shiJobs = []) {
  return {
    swt_jobs: { generated_at: "2026-03-01T00:00:00Z", jobs: swtJobs },
    ssg_jobs: { generated_at: "2026-03-01T00:00:00Z", jobs: ssgJobs },
    shi_jobs: { generated_at: "2026-03-01T00:00:00Z", jobs: shiJobs },
    reps: {
      generated_at: "2026-03-01T00:00:00Z",
      reps: [
        { company: "SWT", rep: "Ada Example", active: true },
        { company: "SSG", rep: "Ada Example", active: true },
        { company: "SWT", rep: "Ben Sample", active: true },
      ],
    },
  };
}

function post(body, options = {}) {
  const url = typeof options === "string" ? options : options.url || "/api/ingest/data";
  const headers = typeof options === "string" ? {} : options.headers || {};
  return {
    method: "POST",
    url,
    headers: { authorization: "Bearer ingest-test-token", ...headers },
    body,
  };
}

describe("history", { concurrency: false }, () => {
  test.beforeEach(() => {
    resetMemoryStore();
  });

  test("historical years normalize and a missing history blob leaves the snapshot alone", () => {
    const prepared = prepareSnapshot(
      snapshotBody([
        job({ amount: 10, amount_pre_fee: 10, tab: "2026", year: undefined }),
        job({ amount: 5, amount_pre_fee: 5, tab: "2024", date_sold: "2024-04-04", month: "2024-04", quote_no: "WT-OLD", row: 4 }),
        job({ amount: 2, amount_pre_fee: 2, tab: "2012", date_sold: "2012-01-01", month: "2012-01", quote_no: "WT-2012", row: 1 }),
      ]),
    );
    assert.equal(prepared.ok, true, prepared.errors?.join(" "));
    assert.equal(prepared.snapshot.swt.jobs.find((row) => row.quote_no === "WT-2012").year, "2012");

    const untouched = mergeSales(prepared.snapshot, null);
    assert.equal(allJobs(untouched).length, 3);
    const missing = mergeSales(prepared.snapshot, { swt: null, ssg: null, shi: null });
    assert.equal(missing.swt.jobs.find((row) => row.quote_no === "WT-OLD").amount, 5);

    const history = prepareHistory(
      {
        generated_at: "2024-12-31T00:00:00Z",
        jobs: [job({ amount: 80, amount_pre_fee: 80, tab: "2024", date_sold: "2024-06-01", month: "2024-06", quote_no: "WT-HIST", row: 8 })],
      },
      "swt",
    );
    assert.equal(history.ok, true, history.errors?.join(" "));
    const merged = mergeSales(prepared.snapshot, { swt: history.history, ssg: null });
    const swt = merged.swt.jobs;
    assert.equal(swt.some((row) => row.quote_no === "WT-OLD"), false);
    assert.equal(swt.some((row) => row.quote_no === "WT-2012"), false);
    assert.equal(swt.find((row) => row.quote_no === "WT-HIST").amount, 80);
    assert.equal(swt.find((row) => row.quote_no === "WT-1").amount, 10);
  });

  test("history uploads reject 2025 and later and do not replace the hourly snapshot", async () => {
    const current = await ingest(post(snapshotBody([job(), job({ tab: "2025", date_sold: "2025-05-02", month: "2025-05", quote_no: "WT-25", row: 9, amount: 7, amount_pre_fee: 7 })])));
    assert.equal(current.status, 200);
    assert.deepEqual(current.body.counts, { swt: 2, ssg: 0, shi: 0, reps: 3 });

    const rejected = await ingest(
      post({
        scope: "history",
        company: "swt",
        jobs: [job({ tab: "2025", date_sold: "2025-01-01", month: "2025-01", quote_no: "NOPE" })],
      }),
    );
    assert.equal(rejected.status, 400);
    assert.equal((await readSnapshot()).swt.jobs.length, 2);
    assert.equal(await readHistory("swt"), null);

    const saved = await ingest(
      post(
        {
          generated_at: "2024-01-01T00:00:00Z",
          jobs: [
            job({ tab: "2016", date_sold: "2016-02-02", month: "2016-02", amount: 40, amount_pre_fee: 40, quote_no: "WT-16", row: 3 }),
            job({ company: "SSG", rep: "Ada Example", tab: "2016", date_sold: "2016-03-03", month: "2016-03", amount: 1, amount_pre_fee: 1, quote_no: "SG-WRONG" }),
          ],
        },
        "/api/ingest/data?scope=history&company=swt",
      ),
    );
    assert.equal(saved.status, 400);

    const onlySwt = await ingest(
      post({
        scope: "history",
        company: "SWT",
        generated_at: "2024-01-01T00:00:00Z",
        jobs: [job({ tab: "2016", date_sold: "2016-02-02", month: "2016-02", amount: 40, amount_pre_fee: 40, quote_no: "WT-16", row: 3 })],
      }),
    );
    assert.equal(onlySwt.status, 200);
    assert.equal(onlySwt.body.scope, "history");
    assert.equal(onlySwt.body.company, "swt");
    assert.deepEqual(onlySwt.body.counts, { swt: 1 });
    assert.equal((await readSnapshot()).swt.jobs.length, 2);
    assert.equal((await readHistory("swt")).jobs[0].year, "2016");

    const wrong = await ingest(
      post({ scope: "history", company: "swt", jobs: [] }, { headers: { authorization: "Bearer nope" } }),
    );
    assert.equal(wrong.status, 401);
    assert.equal((await readHistory("swt")).jobs[0].quote_no, "WT-16");
    const badCompany = await ingest(post({ scope: "history", company: "nope", jobs: [] }));
    assert.equal(badCompany.status, 400);
  });

  test("years list every sheet, and jobs in the response are only the selected year and the prior year", async () => {
    await ingest(post(snapshotBody([
      job({ amount: 10, amount_pre_fee: 10, quote_no: "WT-26" }),
      job({ tab: "2025", date_sold: "2025-05-02", month: "2025-05", amount: 7, amount_pre_fee: 7, quote_no: "WT-25", row: 9 }),
    ], [
      job({ company: "SSG", rep: "Ada Example", tab: "2018", date_sold: "2018-04-04", month: "2018-04", amount: 15, amount_pre_fee: 15, quote_no: "SG-18", row: 4 }),
    ])));
    await ingest(post({
      scope: "history",
      company: "swt",
      jobs: [
        job({ tab: "2016", date_sold: "2016-01-01", month: "2016-01", amount: 100, amount_pre_fee: 100, quote_no: "WT-16", row: 1 }),
        job({ tab: "2018", date_sold: "2018-08-08", month: "2018-08", amount: 20, amount_pre_fee: 20, quote_no: "WT-18", row: 6 }),
      ],
    }));
    await ingest(post({
      scope: "history",
      company: "ssg",
      jobs: [job({ company: "SSG", rep: "Ada Example", tab: "2018", date_sold: "2018-04-04", month: "2018-04", amount: 15, amount_pre_fee: 15, quote_no: "SG-18", row: 4 })],
    }));
    const history = await readHistoryAll();
    assert.equal(history.shi, null);
    assert.equal(history.swt.jobs.length, 2);

    const admin = await dashboard({
      method: "GET",
      url: "/api/data/dashboard?company=SWT&year=2026",
      headers: { authorization: "Bearer admin" },
    });
    assert.equal(admin.status, 200);
    assert.deepEqual(admin.body.years, ["2026", "2025", "2018", "2016"]);
    assert.deepEqual([...new Set(admin.body.jobs.map((row) => row.year))].sort(), ["2025", "2026"]);
    assert.equal(admin.body.kpis.sales, 10);
    assert.equal(admin.body.kpis.priorSales, 7);
    assert.equal(JSON.stringify(admin.body.jobs).includes("WT-16"), false);

    const older = await dashboard({
      method: "GET",
      url: "/api/data/dashboard?company=SWT&year=2018",
      headers: { authorization: "Bearer admin" },
    });
    assert.equal(older.body.year, "2018");
    assert.deepEqual([...new Set(older.body.jobs.map((row) => row.year))].sort(), ["2018"]);
    assert.equal(older.body.kpis.sales, 20);
    const sheet2016 = await dashboard({
      method: "GET",
      url: "/api/data/dashboard?company=SWT&year=2016",
      headers: { authorization: "Bearer admin" },
    });
    assert.deepEqual(sheet2016.body.jobs.map((row) => row.year), ["2016"]);
    assert.equal(sheet2016.body.kpis.sales, 100);
  });

  test("the combined view compares whichever sheet year is selected with the prior year", () => {
    const prepared = prepareSnapshot(
      snapshotBody(
        [
          job({ amount: 30, amount_pre_fee: 30, tab: "2018", date_sold: "2018-03-01", month: "2018-03", quote_no: "A" }),
          job({ amount: 5, amount_pre_fee: 5, tab: "2016", date_sold: "2016-03-01", month: "2016-03", quote_no: "B" }),
        ],
        [job({ company: "SSG", rep: "Ben Sample", amount: 12, amount_pre_fee: 12, tab: "2018", date_sold: "2018-11-02", month: "2018-11", quote_no: "C" })],
        [job({ company: "SHI", rep: "Ada Example", amount: 8, amount_pre_fee: 8, tab: "2017", date_sold: "2017-01-01", month: "2017-01", quote_no: "D" })],
      ),
    );
    assert.equal(prepared.ok, true, prepared.errors?.join(" "));
    const jobs = allJobs(prepared.snapshot);
    const latest = buildSgcReport(jobs);
    assert.equal(latest.year, "2018");
    assert.equal(latest.priorYear, "2017");
    assert.equal(latest.total.sales, 42);
    assert.equal(latest.total.salesPrior, 8);
    assert.equal(latest.months[0].sales2018, 0);
    assert.equal(latest.months[2].sales2018, 30);

    const picked = buildSgcReport(jobs, "2016");
    assert.equal(picked.year, "2016");
    assert.equal(picked.priorYear, "2015");
    assert.equal(picked.total.sales2016, 5);
    assert.equal(picked.total.sales2015, 0);

    const view = buildDashboard(prepared.snapshot, { role: "admin", name: "Admin", rep: null }, {});
    assert.equal(view.body.sgc, true);
    assert.deepEqual(view.body.years, ["2018", "2017", "2016"]);
    assert.equal(view.body.year, "2018");
    const older = buildDashboard(prepared.snapshot, { role: "admin", name: "Admin", rep: null }, { year: "2016" });
    assert.equal(older.body.summary.year, "2016");
    assert.equal(older.body.summary.priorYear, "2015");
    assert.equal(older.body.summary.total.sales, 5);
  });

  test("a career series starts at the first year worked and runs through the current year", () => {
    const jobs = [
      job({ tab: "2018", year: "2018", date_sold: "2018-05-05", month: "2018-05", amount: 50, amount_pre_fee: 50, quote_no: "NEW" }),
      job({ tab: "2016", year: "2016", date_sold: "2016-01-01", month: "2016-01", amount: 100, amount_pre_fee: 100, quote_no: "OLD" }),
      job({ company: "SSG", rep: "Ada Example", tab: "2018", year: "2018", date_sold: "2018-06-06", month: "2018-06", amount: 25, amount_pre_fee: 25, quote_no: "GLASS" }),
      job({ tab: "2014", year: "2014", date_sold: "2014-01-01", month: "2014-01", amount: 0, amount_pre_fee: 0, quote_no: "ZERO" }),
    ];
    const series = buildCareer(jobs, { currentYear: 2026 });
    assert.equal(series[0].year, "2014");
    assert.equal(series[0].jobs, 1);
    assert.equal(series.at(-1).year, "2026");
    assert.equal(series.at(-1).label, "2026 YTD");
    assert.equal(series.at(-1).sales, 0);
    assert.equal(series.length, 2026 - 2014 + 1);
    const gap = series.find((point) => point.year === "2015");
    assert.equal(gap.sales, 0);
    assert.equal(gap.jobs, 0);
    assert.equal(gap.byCompany, undefined);
    const firstSales = series.find((point) => point.year === "2016");
    assert.equal(firstSales.sales, 100);
    assert.deepEqual(firstSales.byCompany, { SWT: { sales: 100, jobs: 1 } });
    const both = series.find((point) => point.year === "2018");
    assert.equal(both.sales, 75);
    assert.equal(both.jobs, 2);
    assert.deepEqual(both.byCompany, { SWT: { sales: 50, jobs: 1 }, SSG: { sales: 25, jobs: 1 } });

    const prepared = prepareSnapshot(snapshotBody(
      [job({ amount: 10, amount_pre_fee: 10 })],
      [job({ company: "SSG", rep: "Ada Example", tab: "2018", date_sold: "2018-04-04", month: "2018-04", amount: 40, amount_pre_fee: 40, quote_no: "SG", row: 3 })],
    ));
    const merged = mergeSales(prepared.snapshot, {
      swt: prepareHistory(
        {
          jobs: [
            job({ tab: "2016", date_sold: "2016-01-01", month: "2016-01", amount: 100, amount_pre_fee: 100, quote_no: "WT-16", row: 1 }),
            job({ rep: "Ben Sample", tab: "2016", date_sold: "2016-02-02", month: "2016-02", amount: 8, amount_pre_fee: 8, quote_no: "BEN", row: 5 }),
          ],
        },
        "swt",
      ).history,
    });
    const ada = buildDashboard(merged, { role: "rep", name: "Ada", rep: "Ada Example" }, { company: "SWT" });
    assert.equal(ada.body.career[0].year, "2016");
    assert.equal(ada.body.career.find((point) => point.year === "2017").sales, 0);
    assert.equal(ada.body.career.at(-1).year, String(new Date().getFullYear()));
    assert.match(ada.body.career.at(-1).label, /YTD$/);
    assert.equal(ada.body.repCareers, null);
    assert.equal(ada.body.jobs.some((row) => row.year === "2016"), false);
    assert.equal(JSON.stringify(ada.body).includes("Ben Sample"), false);

    const admin = buildDashboard(merged, { role: "admin", name: "Admin", rep: null }, { company: "SWT", year: "2026" });
    assert.equal(admin.body.career, null);
    assert.deepEqual(Object.keys(admin.body.repCareers).sort(), ["Ada", "Ben"]);
    assert.equal(admin.body.repCareers.Ada.find((point) => point.year === "2016").sales, 100);
    assert.equal(admin.body.repCareers.Ada.find((point) => point.year === "2018").byCompany.SSG.sales, 40);
    assert.equal(admin.body.repCareers.Ben[0].year, "2016");
    assert.equal(admin.body.repCareers.Ben.find((point) => point.year === "2018").sales, 0);

    const drilled = buildDashboard(merged, { role: "admin", name: "Admin", rep: null }, { company: "SWT", rep: repKey("Ada Example") });
    assert.equal(drilled.body.viewing, "Ada");
    assert.equal(drilled.body.repCareers, null);
    assert.equal(drilled.body.career.find((point) => point.year === "2018").byCompany.SSG.sales, 40);

    const demo = buildDashboard(merged, { role: "rep", name: "Jenny", rep: "Ada Example" }, { company: "SSG" });
    assert.equal(demo.body.career.find((point) => point.year === "2016").byCompany.SWT.sales, 100);
  });
});
