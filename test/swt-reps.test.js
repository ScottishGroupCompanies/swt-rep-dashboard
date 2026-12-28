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
      ["Dana", "HOO", "Katie", "Mike", "Other/House", "Taylor"],
    );
    const taylorRow = swt.body.leaderboard.find((row) => row.name === "Taylor");
    assert.equal(taylorRow.sales, 0);
    assert.equal(taylorRow.jobs, 0);
    assert.equal(taylorRow.house, undefined);
    const mikeRow = swt.body.leaderboard.find((row) => row.name === "Mike");
    assert.equal(mikeRow.sales, 50);
    assert.equal(mikeRow.jobs, 1);
    const house = swt.body.leaderboard.find((row) => row.name === "Other/House");
    assert.equal(house.sales, 30);
    assert.equal(house.house, true);
    const body = JSON.stringify(swt.body);
    assert.equal(body.includes("Katie Hidden"), false);
    assert.equal(body.includes("Katie Levy"), false);
    assert.equal(body.includes("Mike Kinsey"), false);
    assert.equal(body.includes("Kinsey"), false);
    assert.equal(body.includes("Levy"), false);
    assert.equal(swt.body.recent.some((row) => row.rep === "Mike"), true);
    assert.equal(swt.body.recent.every((row) => row.rep !== "Katie"), true);

    const mike = buildDashboard(snapshot(), admin, { company: "SWT", rep: repKey("Mike Kinsey") });
    assert.equal(mike.status, 200);
    assert.equal(mike.body.viewing, "Mike");
    assert.equal(mike.body.kpis.sales, 50);
    assert.equal(mike.body.leaderboard, null);
    const katieSwt = buildDashboard(snapshot(), admin, { company: "SWT", rep: repKey("Katie Hidden") });
    assert.equal(katieSwt.status, 404);

    const mikeRep = buildDashboard(snapshot(), { role: "rep", name: "Mike", rep: "Mike Kinsey" }, { company: "SWT", year: "2026" });
    assert.equal(mikeRep.status, 200);
    assert.equal(mikeRep.body.kpis.sales, 50);
    assert.equal(mikeRep.body.leaderboard, null);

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

test("SWT admin leaderboard includes the two always-listed admins with their sales", () => {
  const previous = process.env.DASHBOARD_SWT_REPS;
  process.env.DASHBOARD_SWT_REPS = allowlist;
  try {
    const jobs = [
      job("Dana Hojnacki", "SWT", 80),
      job("Katie Pelowich Faith", "SWT", 45),
      job("Mike Kinsey", "SWT", 50),
      { ...job("Katie Hidden", "SWT", 30), job_name: "Katie Levy" },
      job("HOO", "SWT", 10),
      job("Katie Pelowich Faith", "SSG", 12),
      job("Mike Kinsey", "SSG", 15),
    ];
    const snap = {
      swt: { jobs: jobs.filter((row) => row.company === "SWT") },
      ssg: { jobs: jobs.filter((row) => row.company === "SSG") },
      shi: { jobs: [] },
      reps: {
        reps: [
          { company: "SWT", rep: "Dana Hojnacki", active: true },
          { company: "SWT", rep: "Katie Pelowich Faith", active: true },
          { company: "SWT", rep: "Mike Kinsey", active: true },
          { company: "SWT", rep: "Katie Hidden", active: true },
          { company: "SSG", rep: "Katie Pelowich Faith", active: true },
          { company: "SSG", rep: "Mike Kinsey", active: false },
        ],
      },
    };
    const admin = { role: "admin", name: "Admin", rep: null };
    const swt = buildDashboard(snap, admin, { company: "SWT", year: "2026" });
    assert.equal(swt.body.kpis.sales, 215);
    assert.deepEqual(
      swt.body.leaderboard.map((row) => [row.name, row.sales, row.jobs]),
      [
        ["Dana", 80, 1],
        ["Mike", 50, 1],
        ["Katie", 45, 1],
        ["Other/House", 30, 1],
        ["HOO", 10, 1],
        ["Taylor", 0, 0],
      ],
    );
    const katieRow = swt.body.leaderboard.find((row) => row.name === "Katie");
    assert.equal(katieRow.active, true);
    assert.equal(katieRow.house, undefined);
    const mikeRow = swt.body.leaderboard.find((row) => row.name === "Mike");
    assert.equal(mikeRow.active, true);
    const body = JSON.stringify(swt.body);
    assert.equal(body.includes("Katie Pelowich Faith"), false);
    assert.equal(body.includes("Pelowich"), false);
    assert.equal(body.includes("Mike Kinsey"), false);
    assert.equal(swt.body.recent.some((row) => row.rep === "Katie" && row.amount === 45), true);
    assert.equal(swt.body.recent.some((row) => row.rep === "Mike" && row.amount === 50), true);

    const katie = buildDashboard(snap, admin, { company: "SWT", rep: repKey("Katie Pelowich Faith") });
    assert.equal(katie.status, 200);
    assert.equal(katie.body.viewing, "Katie");
    assert.equal(katie.body.kpis.sales, 45);
    assert.equal(katie.body.leaderboard, null);

    const katieRep = buildDashboard(snap, { role: "rep", name: "Katie", rep: "Katie Pelowich Faith" }, { company: "SWT", year: "2026" });
    assert.equal(katieRep.body.kpis.sales, 45);
    assert.equal(katieRep.body.leaderboard, null);

    const ssg = buildDashboard(snap, admin, { company: "SSG", year: "2026" });
    assert.deepEqual(
      ssg.body.leaderboard.map((row) => [row.name, row.sales, row.active]).sort((a, b) => a[0].localeCompare(b[0])),
      [
        ["Katie", 12, true],
        ["Mike", 15, false],
      ],
    );
  } finally {
    if (previous == null) delete process.env.DASHBOARD_SWT_REPS;
    else process.env.DASHBOARD_SWT_REPS = previous;
  }
});

test("SWT lists Taylor with no jobs and does not map TR to him", () => {
  const previous = process.env.DASHBOARD_SWT_REPS;
  process.env.DASHBOARD_SWT_REPS = allowlist;
  try {
    const jobs = [
      job("Dana Hojnacki", "SWT", 80),
      job("TR", "SWT", 25),
      job("Katie Hidden", "SWT", 30),
    ];
    const snap = {
      swt: { jobs },
      ssg: { jobs: [job("Taylor Richardson", "SSG", 9)] },
      shi: { jobs: [] },
      reps: {
        reps: [
          { company: "SWT", rep: "Dana Hojnacki", active: true },
          { company: "SWT", rep: "Taylor Richardson", active: false },
          { company: "SWT", rep: "TR", active: true },
          { company: "SSG", rep: "Taylor Richardson", active: true },
        ],
      },
    };
    const admin = { role: "admin", name: "Admin", rep: null };
    const swt = buildDashboard(snap, admin, { company: "SWT", year: "2026" });
    assert.equal(swt.body.kpis.sales, 135);
    const taylor = swt.body.leaderboard.find((row) => row.name === "Taylor");
    assert.equal(taylor.sales, 0);
    assert.equal(taylor.jobs, 0);
    assert.equal(taylor.active, false);
    assert.equal(taylor.repKey, repKey("Taylor Richardson"));
    assert.equal(swt.body.leaderboard.some((row) => row.name === "TR"), false);
    const house = swt.body.leaderboard.find((row) => row.name === "Other/House");
    assert.equal(house.sales, 55);
    assert.equal(house.jobs, 2);
    assert.equal(JSON.stringify(swt.body).includes("Taylor Richardson"), false);
    assert.equal(swt.body.recent.some((row) => row.rep === "Other/House" && row.amount === 25), true);
    assert.equal(swt.body.recent.some((row) => row.rep === "Taylor"), false);
    assert.equal(swt.body.jobs.some((row) => row.rep === "TR" || row.repKey === repKey("TR")), false);

    const opened = buildDashboard(snap, admin, { company: "SWT", year: "2026", rep: repKey("Taylor Richardson") });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.viewing, "Taylor");
    assert.equal(opened.body.kpis.sales, 0);
    assert.equal(opened.body.kpis.jobs, 0);
    assert.equal(opened.body.leaderboard, null);

    const ssg = buildDashboard(snap, admin, { company: "SSG", year: "2026" });
    assert.deepEqual(ssg.body.leaderboard.map((row) => [row.name, row.sales]), [["Taylor", 9]]);
  } finally {
    if (previous == null) delete process.env.DASHBOARD_SWT_REPS;
    else process.env.DASHBOARD_SWT_REPS = previous;
  }
});

test("SWT shows Taylor at zero when he is missing from the roster", () => {
  const previous = process.env.DASHBOARD_SWT_REPS;
  process.env.DASHBOARD_SWT_REPS = allowlist;
  try {
    const snap = {
      swt: { jobs: [job("Dana Hojnacki", "SWT", 80)] },
      ssg: { jobs: [] },
      shi: { jobs: [] },
      reps: { reps: [{ company: "SWT", rep: "Dana Hojnacki", active: true }] },
    };
    const admin = { role: "admin", name: "Admin", rep: null };
    const swt = buildDashboard(snap, admin, { company: "SWT", year: "2026" });
    const taylor = swt.body.leaderboard.find((row) => row.name === "Taylor");
    assert.equal(taylor.sales, 0);
    assert.equal(taylor.jobs, 0);
    assert.equal(taylor.active, true);
    assert.equal(taylor.login, false);
    assert.equal(swt.body.leaderboard.some((row) => !row.house && row.repKey === taylor.repKey), true);
    const opened = buildDashboard(snap, admin, { company: "SWT", rep: taylor.repKey });
    assert.equal(opened.status, 200);
    assert.equal(opened.body.kpis.sales, 0);
    assert.equal(opened.body.leaderboard, null);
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
