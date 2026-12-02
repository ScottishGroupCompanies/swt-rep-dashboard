import assert from "node:assert/strict";
import test from "node:test";
import { commissionView, mergeCommissionSnapshots, prepareCommissionSnapshot } from "../src/approved-commissions.js";
import { monthCommission } from "../src/commission-months.js";

delete process.env.DASHBOARD_SWT_REPS;

function sheet(company, headers, rows, tab = "SSG 2026") {
  return { company, tab, headers, rows };
}

test("SSG sheets read dates from the real header layouts", () => {
  const amy = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Amy Haley",
        sheets: [
          sheet(
            "ssg",
            ["CUSTOMER", "JOB #", "", "DATE SOLD", "", "PRE TAX $", "LOC", "COMM", "1ST COMM", "1ST PD DATE", "AH Vrfy", "2ND COMM", "2ND PD DATE", "AH Vrfy", "Notes", "", "As of 01/01/25", "0.05", "Admin Approved"],
            [["Northwind Sample", "J-10", "", "AH", "3/2/2026", 100, "CO", 40, 20, "4/1/2026", "TRUE", 10, "", "", "note", "", "", "", "TRUE"]],
          ),
        ],
      },
    ],
  });
  assert.equal(amy.ok, true, amy.errors?.join(" "));
  const amyRow = amy.snapshot.reps[0].rows[0];
  assert.equal(amyRow.client, "Northwind Sample");
  assert.equal(amyRow.job_no, "J-10");
  assert.equal(amyRow.date_sold, "2026-03-02");
  assert.equal(amyRow.job_total, 10000);
  assert.equal(amyRow.total_comm, 4000);
  assert.equal(amyRow.first_paid, true);
  assert.equal(amyRow.second_paid, false);
  assert.equal(amyRow.admin_approved, true);
  assert.equal(JSON.stringify(amyRow).includes("AH"), false);

  const shannon = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Shannon Malenfant",
        sheets: [
          sheet(
            "ssg",
            ["Client", "Zoho #", "Job #", "", "", "Job Total", "Location", "Total Comm", "1st Commission", "1st Pd Date", "Admin Approved"],
            [["Harbor Sample", "Z-1", "J-20", "", "5/4/2026", 80, "CO", 12, 12, "", "FALSE"]],
          ),
        ],
      },
    ],
  });
  assert.equal(shannon.ok, true, shannon.errors?.join(" "));
  const shannonRow = shannon.snapshot.reps[0].rows[0];
  assert.equal(shannonRow.date_sold, "2026-05-04");
  assert.equal(shannonRow.job_total, 8000);
  assert.equal(shannonRow.total_comm, 1200);
  assert.equal(shannonRow.admin_approved, false);

  const barb = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Barb Kjellsen",
        sheets: [
          sheet(
            "ssg",
            ["CUSTOMER", "JOB #", "DATE SOLD", "AMOUNT PRE TAX", "LOC", "COMM", "Admin Approved"],
            [["Cedar Sample", "J-30", "6/1/2026", 55, "CO", 8, "TRUE"]],
          ),
        ],
      },
    ],
  });
  assert.equal(barb.ok, true, barb.errors?.join(" "));
  const barbRow = barb.snapshot.reps[0].rows[0];
  assert.equal(barbRow.date_sold, "2026-06-01");
  assert.equal(barbRow.job_total, 5500);
  assert.equal(barbRow.total_comm, 800);

  const view = commissionView(amy.snapshot, "Amy Haley");
  assert.equal(view.ssg.rows[0].date, "2026-03-02");
  assert.equal(view.ssg.totals.approved, 40);
  const march = monthCommission(view.ssg.rows, [], "2026-03");
  assert.equal(march.count, 1);
  assert.equal(march.ssg.approved, 40);
  assert.equal(march.approved, 40);
});

test("an SWT-only upload keeps that rep's SSG rows", () => {
  const both = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Amy Haley",
        sheets: [
          sheet("swt", ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "Admin Approved"], [["Northwind Sample", "J-1", "3/2/2026", 10, 4, "TRUE"]], "SWT 2026"),
          sheet("ssg", ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "Admin Approved"], [["Harbor Sample", "J-2", "4/1/2026", 20, 6, "TRUE"]]),
        ],
      },
    ],
  });
  assert.equal(both.ok, true, both.errors?.join(" "));
  const swtOnly = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Amy Haley",
        sheets: [
          sheet("swt", ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "Admin Approved"], [["Cedar Sample", "J-9", "5/1/2026", 15, 5, "TRUE"]], "SWT 2026"),
        ],
      },
    ],
  });
  const merged = mergeCommissionSnapshots(both.snapshot, swtOnly.snapshot);
  const rows = merged.reps[0].rows;
  assert.equal(rows.some((row) => row.company === "SSG" && row.client === "Harbor Sample"), true);
  assert.equal(rows.some((row) => row.company === "SWT" && row.client === "Cedar Sample"), true);
  assert.equal(rows.some((row) => row.client === "Northwind Sample"), false);

  const cleared = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Amy Haley",
        sheets: [sheet("ssg", ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "Admin Approved"], [])],
      },
    ],
  });
  const after = mergeCommissionSnapshots(merged, cleared.snapshot);
  assert.equal(after.reps[0].rows.some((row) => row.company === "SSG"), false);
  assert.equal(after.reps[0].rows.some((row) => row.company === "SWT" && row.client === "Cedar Sample"), true);
});
