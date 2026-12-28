import assert from "node:assert/strict";
import test from "node:test";
import { isUnmatchedInitialCode, repKey } from "../src/reps.js";
import { buildDashboard, careerReps, leaderboard } from "../src/view.js";
import { allJobs } from "../src/sales.js";

const NAMED = [
  "Martin",
  "Derek",
  "Amy",
  "Barb",
  "Brooke",
  "Shannon",
  "Brittanie",
  "Jonathan",
  "Sammy",
  "Katie",
  "Dana",
  "Blake",
  "Scott",
  "Mike Kinsey",
  "Rigo",
  "Larry",
  "Jim Archer",
  "Dana Hojnacki",
  "Amy Haley",
  "Shannon Malenfant",
  "SHI NA",
];

const CODES = ["MO", "TJ", "NN", "MH", "NA", "VT", "NC", "RC", "LH", "NB", "NF", "MM", "JM", "JB", "JF", "MB", "DL", "JC", "LB", "DR", "HW", "MG", "HOO", "  VT  "];

test("isUnmatchedInitialCode matches only 2-4 letter all-caps codes", () => {
  for (const name of NAMED) assert.equal(isUnmatchedInitialCode(name), false, name);
  for (const code of CODES) assert.equal(isUnmatchedInitialCode(code), true, code);
  for (const value of ["", "  ", "A", "ABCDE", "Mo", "na", "M1", "N A", null, undefined]) {
    assert.equal(isUnmatchedInitialCode(value), false, String(value));
  }
});

function job(company, rep, amount, row) {
  return {
    company,
    rep,
    date_sold: "2026-03-02",
    month: "2026-03",
    quote_no: `Q-${row}`,
    job_name: "Sample Job",
    state: "CO",
    location: "CO",
    job_type: "Residential",
    amount,
    is_change_order: false,
    status: "",
    tab: "2026",
    year: "2026",
    row,
  };
}

function companySnapshot(company) {
  const people = [
    ["Martin", 100],
    ["Brooke", 80],
    ["Mike Kinsey", 60],
    ["Jim Archer", 40],
    ["MO", 15],
    ["TJ", 12],
    ["VT", 9],
    ["NN", 6],
    ["HOO", 20],
  ];
  const jobs = people.map(([rep, amount], index) => job(company, rep, amount, index + 1));
  return {
    swt: { jobs: company === "SWT" ? jobs : [] },
    ssg: { jobs: company === "SSG" ? jobs : [] },
    shi: { jobs: company === "SHI" ? jobs : [] },
    reps: {
      reps: people.map(([rep]) => ({ company, rep, active: true })),
    },
  };
}

test("careerReps omits unmatched initials and leaderboard folds them without dropping sales", () => {
  const previousAllow = process.env.DASHBOARD_SWT_REPS;
  const previousExclude = process.env.DASHBOARD_EXCLUDE_REPS;
  delete process.env.DASHBOARD_SWT_REPS;
  delete process.env.DASHBOARD_EXCLUDE_REPS;
  try {
    for (const company of ["SWT", "SSG", "SHI"]) {
      const snapshot = companySnapshot(company);
      const jobs = allJobs(snapshot);
      const careers = careerReps(jobs, company);
      assert.deepEqual(Object.keys(careers).sort(), ["Brooke", "Jim", "Martin", "Mike"], company);
      assert.equal(careers.Mike.find((point) => point.year === "2026").sales, 60, company);
      assert.equal(careers.Jim.find((point) => point.year === "2026").sales, 40, company);
      assert.equal(careers.Martin.find((point) => point.year === "2026").sales, 100, company);
      assert.equal(careers.Brooke.find((point) => point.year === "2026").sales, 80, company);
      for (const code of ["MO", "TJ", "VT", "NN", "HOO"]) assert.equal(careers[code], undefined, company);

      const board = leaderboard(jobs, snapshot, company, "2026");
      assert.deepEqual(
        board.map((row) => row.name).sort(),
        company === "SWT"
          ? ["Brooke", "HOO", "Jim", "Katie", "Martin", "Mike", "Other/House", "Taylor"]
          : ["Brooke", "HOO", "Jim", "Martin", "Mike", "Other/House"],
        company,
      );
      if (company === "SWT") {
        const taylor = board.find((row) => row.name === "Taylor");
        assert.equal(taylor.sales, 0, company);
        assert.equal(taylor.jobs, 0, company);
      }
      const house = board.find((row) => row.name === "Other/House");
      assert.equal(house.house, true, company);
      assert.equal(house.login, false, company);
      assert.equal(house.repKey, "", company);
      assert.equal(house.jobs, 4, company);
      assert.equal(house.sales, 42, company);
      const hoo = board.find((row) => row.name === "HOO");
      assert.equal(hoo.sales, 20, company);
      assert.equal(hoo.house, undefined, company);
      assert.equal(
        board.reduce((sum, row) => sum + row.sales, 0),
        342,
        company,
      );
      assert.equal(
        board.reduce((sum, row) => sum + row.jobs, 0),
        9,
        company,
      );
      const picker = board.filter((row) => !row.house);
      assert.deepEqual(
        picker.map((row) => row.name).sort(),
        company === "SWT"
          ? ["Brooke", "HOO", "Jim", "Katie", "Martin", "Mike", "Taylor"]
          : ["Brooke", "HOO", "Jim", "Martin", "Mike"],
        company,
      );
      assert.equal(picker.some((row) => row.repKey === repKey("MO")), false, company);

      const view = buildDashboard(snapshot, { role: "admin", name: "Admin", rep: null }, { company, year: "2026" });
      assert.equal(view.status, 200, company);
      assert.equal(view.body.kpis.sales, 342, company);
      assert.equal(view.body.kpis.jobs, 9, company);
      assert.deepEqual(view.body.leaderboard, board, company);
      assert.deepEqual(Object.keys(view.body.repCareers).sort(), ["Brooke", "Jim", "Martin", "Mike"], company);
      assert.deepEqual(
        view.body.jobs.map((row) => row.rep).sort(),
        ["Brooke", "HOO", "Jim", "MO", "Martin", "Mike", "NN", "TJ", "VT"],
        company,
      );
      assert.deepEqual(
        view.body.recent.map((row) => row.rep).sort(),
        ["Brooke", "HOO", "Jim", "MO", "Martin", "Mike", "NN", "TJ", "VT"],
        company,
      );
    }
  } finally {
    if (previousAllow == null) delete process.env.DASHBOARD_SWT_REPS;
    else process.env.DASHBOARD_SWT_REPS = previousAllow;
    if (previousExclude == null) delete process.env.DASHBOARD_EXCLUDE_REPS;
    else process.env.DASHBOARD_EXCLUDE_REPS = previousExclude;
  }
});
