import assert from "node:assert/strict";
import test from "node:test";
import { prepareCommissionSnapshot } from "../src/approved-commissions.js";
import { buildDashboard } from "../src/view.js";
import { repKey } from "../src/reps.js";

const allowlist = "Dana Hojnacki,Amy Haley,Blake Parish,Scott Gafney,Scott Gaffney,Jenny";

function job(rep, company, amount) {
  return {
    company,
    rep,
    date_sold: "2026-03-02",
    month: "2026-03",
    quote_no: "Q-1",
    job_name: "Sample Job",
    state: "CO",
    location: "CO",
    job_type: "Residential",
    amount,
    is_change_order: false,
    status: "",
    tab: "2026",
    year: "2026",
    row: 1,
  };
}

function snapshot() {
  const jobs = [
    job("Dana Hojnacki", "SWT", 80),
    job("Mike Kinsey", "SWT", 50),
    { ...job("Katie Hidden", "SWT", 30), job_name: "Katie Levy" },
    job("HOO", "SWT", 10),
    job("Katie Hidden", "SSG", 20),
    job("Mike Kinsey", "SSG", 15),
  ];
  return {
    swt: { jobs: jobs.filter((row) => row.company === "SWT") },
    ssg: { jobs: jobs.filter((row) => row.company === "SSG") },
    shi: { jobs: [] },
    reps: {
      reps: [
        { company: "SWT", rep: "Dana Hojnacki", active: true },
        { company: "SWT", rep: "Mike Kinsey", active: true },
        { company: "SWT", rep: "Katie Hidden", active: true },
        { company: "SSG", rep: "Katie Hidden", active: true },
        { company: "SSG", rep: "Mike Kinsey", active: true },
      ],
    },
  };
}

test("SWT lists only allowlisted reps and keeps the sheet total", () => {
  const previous = process.env.DASHBOARD_SWT_REPS;
  process.env.DASHBOARD_SWT_REPS = allowlist;
  try {
    const admin = { role: "admin", name: "Admin", rep: null };
    const swt = buildDashboard(snapshot(), admin, { company: "SWT", year: "2026" });
    assert.equal(swt.body.kpis.sales, 170);
    assert.deepEqual(
      swt.body.leaderboard.map((row) => row.name).sort(),
      ["Dana", "HOO", "Other/House"],
    );
    const house = swt.body.leaderboard.find((row) => row.name === "Other/House");
    assert.equal(house.sales, 80);
    assert.equal(house.house, true);
    const body = JSON.stringify(swt.body);
    assert.equal(body.includes("Katie Hidden"), false);
    assert.equal(body.includes("Katie Levy"), false);
    assert.equal(body.includes("Mike Kinsey"), false);
    assert.equal(body.includes("Kinsey"), false);
    assert.equal(body.includes("Levy"), false);
    assert.equal(swt.body.recent.every((row) => row.rep !== "Mike" && row.rep !== "Katie"), true);

    const mike = buildDashboard(snapshot(), admin, { company: "SWT", rep: repKey("Mike Kinsey") });
    assert.equal(mike.status, 404);
    const katieSwt = buildDashboard(snapshot(), admin, { company: "SWT", rep: repKey("Katie Hidden") });
    assert.equal(katieSwt.status, 404);

    const ssg = buildDashboard(snapshot(), admin, { company: "SSG", year: "2026" });
    assert.deepEqual(ssg.body.leaderboard.map((row) => row.name).sort(), ["Katie", "Mike"]);
    assert.equal(JSON.stringify(ssg.body).includes("Katie Hidden"), false);
    assert.equal(JSON.stringify(ssg.body).includes("Kinsey"), false);
    const katie = buildDashboard(snapshot(), admin, { company: "SSG", rep: repKey("Katie Hidden") });
    assert.equal(katie.status, 200);
    assert.equal(katie.body.viewing, "Katie");
    assert.equal(katie.body.kpis.sales, 20);
  } finally {
    if (previous == null) delete process.env.DASHBOARD_SWT_REPS;
    else process.env.DASHBOARD_SWT_REPS = previous;
  }
});

test("customer, pre fee, comm, paid dates, a blank date header, and a second block parse", () => {
  const dana = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Dana Hojnacki",
        sheets: [
          {
            company: "swt",
            tab: "SWT 2026",
            headers: ["Customer", "Zoho #", "Job #", "", "", "", "LOC", "", "Pre Fee $", "Comm", "1st Commission", "1st Pd Date", "DH Vrfy", "2nd Commission", "2nd Pd Date", "AH", "Notes", "Admin Approved"],
            rows: [["Northwind Sample", "Z-1", "J-10", "", "", "", "CO", "3/2/2026", 100, 40, 20, "4/1/2026", "", 10, "", "TRUE", "note", "FALSE"]],
          },
        ],
      },
    ],
  });
  assert.equal(dana.ok, true, dana.errors?.join(" "));
  const row = dana.snapshot.reps[0].rows[0];
  assert.equal(row.client, "Northwind Sample");
  assert.equal(row.date_sold, "2026-03-02");
  assert.equal(row.job_total, 10000);
  assert.equal(row.total_comm, 4000);
  assert.equal(row.first_paid, true);
  assert.equal(row.second_paid, true);
  assert.equal(row.admin_approved, false);

  const scott = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Scott Gaffney",
        sheets: [
          {
            company: "swt",
            tab: "SWT 2026",
            headers: ["Customer", "Zoho #", "Job #", "LOC", "Comm", "1st Commission", "1st Pd Date", "BP", "2nd Commission", "2nd Pd Date", "Notes", "Admin Approved", "Customer", "Job #", "Comm", "Admin Approved"],
            rows: [["Northwind Sample", "Z-1", "J-10", "CO", 15, 15, "", "TRUE", 0, "", "note", "FALSE", "Second Block", "J-99", 50, "TRUE"]],
          },
        ],
      },
    ],
  });
  assert.equal(scott.ok, true, scott.errors?.join(" "));
  const scottRow = scott.snapshot.reps[0].rows[0];
  assert.equal(scottRow.client, "Northwind Sample");
  assert.equal(scottRow.job_no, "J-10");
  assert.equal(scottRow.date_sold, "");
  assert.equal(scottRow.job_total, 0);
  assert.equal(scottRow.total_comm, 1500);
  assert.equal(scottRow.first_paid, true);
  assert.equal(scottRow.admin_approved, false);
  assert.equal(JSON.stringify(scottRow).includes("Second Block"), false);
  assert.equal(JSON.stringify(scottRow).includes("J-99"), false);
});
