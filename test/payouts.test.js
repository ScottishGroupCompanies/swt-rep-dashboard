import assert from "node:assert/strict";
import test from "node:test";
import { commissionView, mergeCommissionSnapshots, prepareCommissionSnapshot } from "../src/approved-commissions.js";
import { renderCommissionPage } from "../src/commission-page.js";
import { applyListAction, resetListLimits } from "../src/dashboard.js";
import { denverToday, formatPayoutDate, payoutState } from "../src/payouts.js";
import { repKey } from "../src/reps.js";
import { buildDashboard } from "../src/view.js";

delete process.env.DASHBOARD_SWT_REPS;

const TODAY = "2026-12-11";

test("today is the America/Denver calendar day", () => {
  assert.equal(denverToday(new Date("2026-12-11T06:30:00Z")), "2026-12-10");
  assert.equal(denverToday(new Date("2026-12-11T07:30:00Z")), "2026-12-11");
  assert.equal(payoutState("2026-12-11", false, TODAY).status, "paid");
  assert.equal(payoutState("2026-12-12", false, TODAY).status, "scheduled");
  assert.deepEqual(payoutState("TBD", true, TODAY), { date: null, status: "paid" });
  assert.equal(payoutState("-", false, TODAY).status, "unpaid");
  assert.equal(payoutState("see notes", false, TODAY).status, "unpaid");
  assert.equal(formatPayoutDate("2026-12-18"), "12/18/2026");
});

test("paid-date columns and date-valued Comm Paid both store ISO dates", () => {
  const dated = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Parker Sample",
        sheets: [
          {
            company: "swt",
            tab: "SWT 2026",
            headers: ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "1st Commission", "1st Pd Date", "DH Vrfy", "2nd Commission", "2nd Pd Date", "Admin Approved"],
            rows: [
              ["Northwind Sample", "J-1", "3/2/2026", 100, 150, 100, "12/18/2026", "TRUE", 50, "TBD", "TRUE"],
              ["Harbor Sample", "J-2", "3/3/2026", 40, 40, 40, "12/11/2026", "", 0, "-", "TRUE"],
              ["Cedar Sample", "J-3", "3/4/2026", 20, 20, 20, "", "TRUE", 0, "notes", "TRUE"],
            ],
          },
          {
            company: "swt",
            tab: "SWT 2026",
            headers: ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "1st Commission", "1st Pd Date", "Comm Paid", "2nd Commission", "Comm Paid", "Admin Approved"],
            rows: [
              ["Glass Sample", "J-4", "4/1/2026", 30, 30, 12, "", "1/15/26", 18, "1/1/27", "TRUE"],
              ["Legacy Sample", "J-5", "4/2/2026", 15, 15, 9, "TRUE", "", 6, "YES", "TRUE"],
              ["Marked Sample", "J-6", "4/3/2026", 8, 8, 5, "X", "", 3, "FALSE", "TRUE"],
            ],
          },
        ],
      },
    ],
  });
  assert.equal(dated.ok, true, dated.errors?.join(" "));
  const rows = Object.fromEntries(dated.snapshot.reps[0].rows.map((row) => [row.job_no, row]));
  assert.equal(rows["J-1"].first_paid_date, "2026-12-18");
  assert.equal(rows["J-1"].first_paid, true);
  assert.equal(rows["J-1"].second_paid_date, null);
  assert.equal(rows["J-1"].second_paid, false);
  assert.equal(rows["J-2"].first_paid_date, "2026-12-11");
  assert.equal(rows["J-3"].first_paid_date, null);
  assert.equal(rows["J-3"].first_paid, true);
  assert.equal(rows["J-4"].first_paid_date, "2026-01-15");
  assert.equal(rows["J-4"].second_paid_date, "2027-01-01");
  assert.equal(rows["J-5"].first_paid_date, null);
  assert.equal(rows["J-5"].first_paid, true);
  assert.equal(rows["J-5"].second_paid, true);
  assert.equal(rows["J-6"].first_paid, true);
  assert.equal(rows["J-6"].second_paid_date, null);
  assert.equal(rows["J-6"].second_paid, false);
  assert.equal(rows["J-3"].notes, "");
  assert.equal(rows["J-3"].second_paid_date, null);
  assert.equal(JSON.stringify(rows).includes("TBD"), false);

  const view = commissionView(dated.snapshot, "Parker Sample", { today: TODAY });
  const byJob = Object.fromEntries(view.swt.rows.map((row) => [row.jobNo, row]));
  assert.equal(byJob["J-1"].firstStatus, "scheduled");
  assert.equal(byJob["J-1"].firstPaid, false);
  assert.equal(byJob["J-1"].firstPaidDate, "2026-12-18");
  assert.equal(byJob["J-1"].secondStatus, "unpaid");
  assert.equal(byJob["J-1"].secondPaid, false);
  assert.equal(byJob["J-2"].firstStatus, "paid");
  assert.equal(byJob["J-2"].firstPaid, true);
  assert.equal(byJob["J-3"].firstStatus, "paid");
  assert.equal(byJob["J-3"].firstPaidDate, null);
  assert.equal(byJob["J-4"].firstStatus, "paid");
  assert.equal(byJob["J-4"].secondStatus, "scheduled");
  assert.equal(byJob["J-4"].secondPaid, false);
  assert.equal(byJob["J-5"].firstPaidDate, null);
  assert.equal(byJob["J-5"].secondStatus, "paid");
  assert.deepEqual(view.schedule.upcoming.map((group) => [group.date, group.total, group.count]), [
    ["2026-12-18", 100, 1],
    ["2027-01-01", 18, 1],
  ]);
  assert.equal(view.totals.scheduled, 118);
  assert.equal(view.totals.paid, 40 + 20 + 9 + 6 + 5 + 12);
  assert.equal(view.totals.unpaid, 50 + 3);
  assert.equal(view.totals.next.date, "2026-12-18");
  assert.equal(view.totals.next.amount, 100);
  assert.equal(view.asOf, TODAY);

  const merged = mergeCommissionSnapshots(null, dated.snapshot);
  const kept = merged.reps[0].rows.find((row) => row.job_no === "J-4");
  assert.equal(kept.first_paid_date, "2026-01-15");
  assert.equal(kept.second_paid_date, "2027-01-01");
  const cleaned = mergeCommissionSnapshots(null, {
    reps: [
      {
        rep: "Parker Sample",
        companies: ["SWT"],
        rows: [
          {
            company: "SWT",
            year: "2026",
            job_no: "J-9",
            client: "Northwind Sample",
            date_sold: "2026-03-02",
            job_total: 1000,
            total_comm: 400,
            first_commission: 200,
            first_paid_date: "TBD",
            first_paid: true,
            second_commission: 200,
            second_paid_date: "12/18/2026",
            second_paid: false,
            admin_approved: true,
          },
        ],
      },
    ],
  });
  const normalized = cleaned.reps[0].rows[0];
  assert.equal(normalized.first_paid_date, null);
  assert.equal(normalized.first_paid, true);
  assert.equal(normalized.second_paid_date, "2026-12-18");
  assert.equal(normalized.second_paid, true);
  const again = commissionView(cleaned, "Parker Sample", { today: TODAY });
  assert.equal(again.swt.rows[0].firstStatus, "paid");
  assert.equal(again.swt.rows[0].firstPaid, true);
  assert.equal(again.swt.rows[0].secondStatus, "scheduled");
  assert.equal(again.swt.rows[0].secondPaid, false);
});

test("a normalized payout date is kept and a future date is not paid", () => {
  const prepared = prepareCommissionSnapshot({
    rows: [
      {
        rep: "Parker Sample",
        company: "SWT",
        year: "2026",
        job_no: "J-20",
        client: "Northwind Sample",
        date_sold: "2026-03-02",
        job_total: 10,
        total_comm: 4,
        first_commission: 2,
        firstPaidDate: "2026-12-18",
        first_paid: true,
        second_commission: 2,
        second_paid: "1/15/26",
        admin_approved: true,
      },
    ],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  const stored = prepared.snapshot.reps[0].rows[0];
  assert.equal(stored.first_paid_date, "2026-12-18");
  assert.equal(stored.second_paid_date, "2026-01-15");
  const view = commissionView(prepared.snapshot, "Parker Sample", { today: TODAY });
  assert.equal(view.swt.rows[0].firstStatus, "scheduled");
  assert.equal(view.swt.rows[0].firstPaid, false);
  assert.equal(view.swt.rows[0].secondStatus, "paid");
  assert.equal(view.swt.rows[0].secondPaid, true);
  assert.equal(view.totals.paid, 2);
  assert.equal(view.totals.scheduled, 2);
  assert.equal(view.totals.unpaid, 0);
});

function jennyRow({ client, job, sold, jobTotal, first, firstDate, second, secondDate, approved }) {
  return [client, job, "CO", sold, jobTotal, first + second, first, firstDate, second, secondDate, "", approved ? "TRUE" : "FALSE"];
}

function jennySnapshot() {
  const headers = ["Client", "Job #", "LOC", "Date Sold", "Job Total", "Total Comm", "1st Commission", "1st Pd Date", "2nd Commission", "2nd Pd Date", "Notes", "Admin Approved"];
  const older = [];
  for (let index = 1; index <= 20; index += 1) {
    const n = String(index).padStart(2, "0");
    older.push(jennyRow({
      client: `Sample 2025 ${n}`,
      job: `J-25-${n}`,
      sold: "6/15/2025",
      jobTotal: 22000,
      first: 1000,
      firstDate: "6/15/2025",
      second: 500,
      secondDate: "12/1/2025",
      approved: true,
    }));
  }
  const current = [];
  for (let index = 1; index <= 10; index += 1) {
    const n = String(index).padStart(2, "0");
    current.push(jennyRow({
      client: `Sample 2026 ${n}`,
      job: `J-26-${n}`,
      sold: "3/2/2026",
      jobTotal: 18000,
      first: 2000,
      firstDate: "11/20/2026",
      second: 0,
      secondDate: "",
      approved: true,
    }));
  }
  for (let index = 11; index <= 18; index += 1) {
    const n = String(index).padStart(2, "0");
    current.push(jennyRow({
      client: `Sample 2026 ${n}`,
      job: `J-26-${n}`,
      sold: "3/2/2026",
      jobTotal: 18000,
      first: 1500,
      firstDate: "12/18/2026",
      second: 500,
      secondDate: "TBD",
      approved: true,
    }));
  }
  for (let index = 19; index <= 23; index += 1) {
    const n = String(index).padStart(2, "0");
    current.push(jennyRow({
      client: `Sample 2026 ${n}`,
      job: `J-26-${n}`,
      sold: "3/2/2026",
      jobTotal: 18000,
      first: 800,
      firstDate: "1/1/2027",
      second: 200,
      secondDate: "11/20/2026",
      approved: true,
    }));
  }
  for (let index = 24; index <= 25; index += 1) {
    const n = String(index).padStart(2, "0");
    current.push(jennyRow({
      client: `Sample 2026 ${n}`,
      job: `J-26-${n}`,
      sold: "3/2/2026",
      jobTotal: 18000,
      first: 3000,
      firstDate: "",
      second: 1000,
      secondDate: "-",
      approved: true,
    }));
  }
  for (let index = 26; index <= 28; index += 1) {
    const n = String(index).padStart(2, "0");
    current.push(jennyRow({
      client: `Pending 2026 ${n}`,
      job: `J-26-${n}`,
      sold: "4/4/2026",
      jobTotal: 50000,
      first: 100,
      firstDate: "",
      second: 0,
      secondDate: "",
      approved: false,
    }));
  }
  return prepareCommissionSnapshot({
    reps: [
      {
        rep: "Jenny",
        sheets: [
          { company: "swt", tab: "SWT 2025", year: 2025, headers, rows: older },
          { company: "swt", tab: "SWT 2026", year: 2026, headers, rows: current },
        ],
      },
    ],
  });
}

test("Jenny's demo view covers 2025 and 2026 sales, the career chart, and commissions", () => {
  const prepared = jennySnapshot();
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  assert.equal(prepared.counts.approved, 45);
  assert.equal(prepared.counts.pending, 3);
  const byYear = { 2025: 0, 2026: 0 };
  for (const row of prepared.snapshot.reps[0].rows) byYear[row.year] += 1;
  assert.deepEqual(byYear, { 2025: 20, 2026: 28 });

  const empty = { swt: { jobs: [] }, ssg: { jobs: [] }, shi: { jobs: [] }, reps: { reps: [] } };
  const session = { role: "rep", name: "Jenny", rep: "Jenny" };
  const dash = buildDashboard(empty, session, { company: "SWT" }, prepared.snapshot, { today: TODAY });
  assert.equal(dash.status, 200);
  assert.equal(dash.body.role, "rep");
  assert.equal(dash.body.viewer, "Jenny");
  assert.deepEqual(dash.body.years, ["2026", "2025"]);
  assert.equal(dash.body.year, "2026");
  assert.equal(dash.body.kpis.sales, 450000);
  assert.equal(dash.body.kpis.jobs, 25);
  assert.equal(dash.body.kpis.priorYear, "2025");
  assert.equal(dash.body.kpis.priorSales, 440000);
  assert.equal(dash.body.kpis.yoy.diff, 10000);
  assert.deepEqual(
    dash.body.career.map((point) => [point.year, point.label, point.sales, point.jobs]),
    [
      ["2025", "2025", 440000, 20],
      ["2026", "2026 YTD", 450000, 25],
    ],
  );
  assert.equal(dash.body.career.find((point) => point.year === "2025").byCompany.SWT.sales, 440000);
  assert.equal(dash.body.career.find((point) => point.year === "2026").byCompany.SWT.sales, 450000);

  const prior = buildDashboard(empty, session, { company: "SWT", year: "2025" }, prepared.snapshot, { today: TODAY });
  assert.equal(prior.body.year, "2025");
  assert.equal(prior.body.kpis.sales, 440000);
  assert.equal(prior.body.kpis.jobs, 20);
  assert.equal(prior.body.career.find((point) => point.year === "2026").label, "2026 YTD");

  const commission = dash.body.commission;
  assert.equal(commission.scope, "rep");
  assert.equal(commission.asOf, TODAY);
  assert.equal(commission.swt.rows.length, 45);
  assert.equal(commission.pending.count, 3);
  assert.deepEqual(
    commission.pending.rows.map((row) => row.jobNo),
    ["J-26-26", "J-26-27", "J-26-28"],
  );
  assert.equal(commission.totals.approved, 79000);
  assert.equal(commission.totals.paid, 51000);
  assert.equal(commission.totals.scheduled, 16000);
  assert.equal(commission.totals.unpaid, 12000);
  assert.deepEqual(commission.totals.next, { date: "2026-12-18", amount: 12000, count: 8 });
  assert.deepEqual(
    commission.schedule.upcoming.map((group) => [group.date, group.total, group.count]),
    [
      ["2026-12-18", 12000, 8],
      ["2027-01-01", 4000, 5],
    ],
  );
  assert.deepEqual(
    commission.schedule.past.map((group) => [group.date, group.total, group.count]),
    [
      ["2026-11-20", 21000, 15],
      ["2025-12-01", 10000, 20],
      ["2025-06-15", 20000, 20],
    ],
  );
  const scheduled = commission.swt.rows.find((row) => row.jobNo === "J-26-11");
  assert.equal(scheduled.firstStatus, "scheduled");
  assert.equal(scheduled.firstPaid, false);
  assert.equal(scheduled.firstPaidDate, "2026-12-18");
  assert.equal(scheduled.secondStatus, "unpaid");
  const open = commission.swt.rows.find((row) => row.jobNo === "J-26-24");
  assert.equal(open.firstStatus, "unpaid");
  assert.equal(open.firstPaidDate, null);
  assert.equal(open.secondPaidDate, null);

  resetListLimits();
  const page = renderCommissionPage(commission, { year: "all", month: "2026-03", now: new Date(2026, 11, 11) });
  assert.match(page.html, /Approved Commission/);
  assert.match(page.html, /Paid Out/);
  assert.match(page.html, /Scheduled \/ Upcoming/);
  assert.match(page.html, /Unpaid \(Date TBD\)/);
  assert.match(page.html, /Next: \$12,000\.00 on 12\/18\/2026/);
  assert.match(page.html, /Payout Schedule &amp; History/);
  assert.match(page.html, /Upcoming · 12\/18\/2026 — \$12,000\.00 \(8 payouts\)/);
  assert.match(page.html, /Upcoming · 01\/01\/2027 — \$4,000\.00 \(5 payouts\)/);
  assert.match(page.html, /Paid · 11\/20\/2026 — \$21,000\.00 \(15 payouts\)/);
  assert.match(page.html, /<details class="payday past">/);
  assert.equal(page.html.includes("Scheduled 12/18/2026"), false);
  assert.match(page.html, /Paid 11\/20\/2026/);
  assert.match(page.html, /Unpaid · Date TBD/);
  assert.match(page.html, /Showing 10 of 45 rows/);
  assert.match(page.html, /Show 25 more/);
  assert.match(page.html, /Show all \(45\)/);
  assert.match(page.html, /Pending admin approval \(3\)/);
  assert.match(page.html, /aria-expanded="true"/);
  assert.equal(page.html.includes("Show older paydays"), false);
  assert.match(page.html, /All years/);
  assert.match(page.html, /<option value="2026"/);
  assert.match(page.html, /<option value="2025"/);
  assert.match(page.html, /Pending admin approval/);
  assert.match(page.html, /Pending 2026 26/);
  assert.equal(page.years.join(","), "2026,2025");

  resetListLimits();
  const year2026 = renderCommissionPage(commission, { year: "2026", now: new Date(2026, 11, 11) });
  assert.equal(year2026.year, "2026");
  assert.equal(year2026.html.includes("06/15/2025"), false);
  assert.match(year2026.html, /Upcoming · 12\/18\/2026/);
  assert.match(year2026.html, /value="2026-03"/);
  assert.equal(year2026.html.includes('value="2025-06"'), false);
  assert.match(year2026.html, /Pending 2026 26/);

  resetListLimits();
  const year2025 = renderCommissionPage(commission, { year: "2025", now: new Date(2026, 11, 11) });
  assert.equal(year2025.year, "2025");
  assert.equal(year2025.html.includes("12/18/2026"), false);
  assert.equal(year2025.html.includes("Pending 2026"), false);
  assert.match(year2025.html, /Paid · 06\/15\/2025 — \$20,000\.00 \(20 payouts\)/);
  assert.match(year2025.html, /No dated payouts ahead/);
  assert.match(year2025.html, /No rows are waiting for admin approval/);

  resetListLimits();
  applyListAction("approved-swt", "all", 45, 10, 25);
  const expanded = renderCommissionPage(commission, { year: "all", month: "2026-03", now: new Date(2026, 11, 11) });
  assert.match(expanded.html, /Scheduled 12\/18\/2026/);
  assert.match(expanded.html, /Showing 45 of 45 rows/);
  assert.match(expanded.html, /Show less/);
});

test("Jenny's demo sheet stays off real sales, company totals, and other people's commissions", () => {
  const prepared = jennySnapshot();
  const job = (overrides) => ({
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
    year: "2026",
    tab: "2026",
    row: 2,
    ...overrides,
  });
  const snapshot = {
    swt: {
      jobs: [
        job(),
        job({ rep: "Jenny", quote_no: "REAL-1", job_name: "Real Shop", amount: 15, date_sold: "2026-02-02", month: "2026-02", row: 3 }),
        job({ rep: "Mike Kinsey", quote_no: "WT-9", job_name: "Mike Shop", amount: 40, row: 4 }),
      ],
    },
    ssg: { jobs: [] },
    shi: { jobs: [job({ company: "SHI", rep: "Jordan Faith", quote_no: "H-1", job_name: "Home Sample", amount: 50, row: 1 })] },
    reps: {
      reps: [
        { company: "SWT", rep: "Ada Example", active: true },
        { company: "SWT", rep: "Jenny", active: true },
        { company: "SWT", rep: "Mike Kinsey", active: true },
        { company: "SHI", rep: "Jordan Faith", active: true },
      ],
    },
  };
  const adminSession = { role: "admin", name: "Admin", rep: null };

  const admin = buildDashboard(snapshot, adminSession, { company: "SWT", year: "2026" }, prepared.snapshot, { today: TODAY });
  assert.equal(admin.body.kpis.sales, 145);
  assert.equal(admin.body.leaderboard.find((row) => row.name === "Jenny").sales, 15);
  assert.equal(JSON.stringify(admin.body).includes("Sample 2026"), false);
  assert.equal(admin.body.commission.totals.approved, 0);
  assert.equal(admin.body.commission.pending.count, 0);
  assert.deepEqual(admin.body.commission.swt.reps, []);

  const drilled = buildDashboard(snapshot, adminSession, { company: "SWT", year: "2026", rep: repKey("Jenny") }, prepared.snapshot, { today: TODAY });
  assert.equal(drilled.body.kpis.sales, 15);
  assert.equal(JSON.stringify(drilled.body.recent).includes("REAL-1"), true);
  assert.equal(drilled.body.commission.status, "ready");
  assert.equal(drilled.body.commission.totals.approved, 0);
  assert.equal(drilled.body.commission.pending.count, 0);

  const compared = buildDashboard(snapshot, adminSession, {
    company: "SWT",
    year: "2026",
    compare: "year",
    reps: `${repKey("Jenny")},${repKey("Ada Example")}`,
  }, prepared.snapshot, { today: TODAY });
  assert.deepEqual(
    compared.body.repCompare.periods[0].rows.map((row) => [row.name, row.sales]),
    [["Jenny", 15], ["Ada", 90]],
  );

  const sgc = buildDashboard(snapshot, adminSession, { company: "SGC", year: "2026" }, prepared.snapshot, { today: TODAY });
  assert.equal(sgc.body.summary.total.sales, 195);
  assert.equal(sgc.body.summary.companies.find((company) => company.id === "SHI").sales, 50);
  assert.equal(sgc.body.summary.leaderboard.some((row) => row.name === "Jenny" && row.sales === 600000), false);
  assert.equal(JSON.stringify(sgc.body).includes("J-26-01"), false);

  const shi = buildDashboard(snapshot, adminSession, { company: "SHI", year: "2026" }, prepared.snapshot, { today: TODAY });
  assert.equal(shi.body.kpis.sales, 50);

  const demo = buildDashboard(snapshot, { role: "rep", name: "Jenny", rep: "Jenny" }, { company: "SWT", year: "2026" }, prepared.snapshot, { today: TODAY });
  assert.equal(demo.body.kpis.sales, 450000);
  assert.equal(JSON.stringify(demo.body).includes("REAL-1"), false);
  assert.equal(demo.body.commission.totals.approved, 79000);

  const jordan = buildDashboard(snapshot, { role: "rep", name: "Jordan", rep: "Jordan Faith" }, { company: "SHI", year: "2026" }, prepared.snapshot, { today: TODAY });
  assert.equal(jordan.body.kpis.sales, 50);
  assert.equal(jordan.body.commission.status, "ready");
  assert.equal(jordan.body.commission.totals.approved, 0);
  assert.equal(jordan.body.commission.pending.count, 0);
  assert.equal(JSON.stringify(jordan.body).includes("Sample 2026"), false);

  const mike = buildDashboard(snapshot, { role: "rep", name: "Mike", rep: "Mike Kinsey" }, { company: "SWT", year: "2026" }, prepared.snapshot, { today: TODAY });
  assert.equal(mike.body.kpis.sales, 40);
  assert.equal(mike.body.commission.status, "ready");
  assert.equal(mike.body.commission.pending.count, 0);
  assert.equal(JSON.stringify(mike.body).includes("Sample 2026"), false);
});

test("a three-payout row stores each payout and places them in their pay periods", () => {
  const prepared = prepareCommissionSnapshot({
    reps: [{
      rep: "Parker Sample",
      sheets: [{
        company: "swt",
        tab: "SWT 2026",
        headers: [
          "Client", "Job #", "Date Sold", "Job Total", "Total Comm",
          "1st Commission", "Comm Paid", "2nd Comm", "2nd Pd Date", "Third Commission", "3rd Pd Date",
          "Admin Approved",
        ],
        rows: [["Northwind Sample", "J-3P", "12/1/2026", 2000, 165, 100, "12/18/2026", 40, "12/20/2026", 25, "1/2/2027", "TRUE"]],
      }],
    }],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  const row = prepared.snapshot.reps[0].rows[0];
  assert.equal(row.first_commission, 10000);
  assert.equal(row.first_paid_date, "2026-12-18");
  assert.equal(row.second_commission, 4000);
  assert.equal(row.second_paid_date, "2026-12-20");
  assert.equal(row.third_commission, 2500);
  assert.equal(row.third_paid_date, "2027-01-02");
  assert.equal(row.validated_on_sheet, false);

  const view = commissionView(prepared.snapshot, "Parker Sample", { today: "2026-12-22" });
  const shown = view.swt.rows[0];
  assert.equal(shown.thirdCommission, 25);
  assert.equal(shown.thirdPaidDate, "2027-01-02");
  assert.equal(shown.thirdStatus, "scheduled");
  assert.match(shown.payPeriod, /1st 12\.14–12\.27/);
  assert.match(shown.payPeriod, /3rd 12\.28–01\.10/);
  assert.equal(view.totals.paid, 140);
  assert.equal(view.totals.scheduled, 25);
  const scheduled = view.schedule.upcoming.find((group) => group.date === "2027-01-02");
  assert.equal(scheduled.total, 25);
  assert.equal(scheduled.payouts[0].part, "3rd");

  const html = renderCommissionPage(view, { year: "all" }).html;
  assert.match(html, /3rd commission/);
  assert.equal(html.includes(">Validated<"), false);
  assert.match(html, /12\.28–01\.10/);
});
