import assert from "node:assert/strict";
delete process.env.DASHBOARD_SWT_REPS;
import test from "node:test";
import {
  canonicalRepName,
  checked,
  commissionView,
  jennySalesJobs,
  mergeCommissionSnapshots,
  prepareCommissionSnapshot,
} from "../src/approved-commissions.js";

const HEADERS = [
  "Client",
  "Zoho #",
  "Job #",
  "",
  "",
  "",
  "LOC",
  "Date Sold",
  "Job Total",
  "Total Comm",
  "1st Commission",
  "Comm Paid",
  "",
  "2nd Commission",
  "Comm Paid",
  "",
  "Over/Under",
  "Csht",
  "Notes",
  "Validated",
  "Validator Note",
  "Admin Approved",
];

function sheet(company, tab, rows, year) {
  return { company, tab, year, headers: HEADERS, rows };
}

test("sheet checkboxes use the string TRUE and FALSE", () => {
  assert.equal(checked("TRUE"), true);
  assert.equal(checked(" TRUE "), true);
  assert.equal(checked("FALSE"), false);
  assert.equal(checked("false"), false);
  assert.equal(checked(""), false);
  assert.equal(checked(null), false);
});

test("approved rows are kept and matched by header name, not column letter", () => {
  const prepared = prepareCommissionSnapshot({
    generated_at: "2026-12-01T00:00:00Z",
    reps: [
      {
        rep: "Ada Example",
        sheets: [
          sheet("swt", "SWT 2026", [
            [
              "Pinetree Sample",
              "Z-HIDE",
              "J-100",
              "NOT-A-FIELD",
              "NOT-A-FIELD",
              "NOT-A-FIELD",
              "CO",
              "3/2/2026",
              "$100.00",
              30,
              20,
              "TRUE",
              "NOT-A-FIELD",
              10,
              "FALSE",
              "NOT-A-FIELD",
              -5,
              "cs",
              "demo row",
              "TRUE",
              "validator-off",
              "TRUE",
            ],
            [
              "Hidden Sample",
              "Z-9",
              "J-999",
              "",
              "",
              "",
              "CO",
              "3/4/2026",
              999,
              999,
              999,
              "TRUE",
              "",
              0,
              "FALSE",
              "",
              0,
              "",
              "do not keep",
              "FALSE",
              "",
              "FALSE",
            ],
          ], 2026),
          sheet("SSG", "SSG 2025", [
            ["Harbor Sample", "Z-2", "J-50", "", "", "", "CO", "2025-01-05", 20, 8, 8, "FALSE", "", 0, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
          ]),
        ],
      },
    ],
  });

  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  assert.equal(prepared.counts.approved, 2);
  assert.equal(prepared.counts.pending, 1);
  assert.equal(prepared.counts.sheets, 2);
  const stored = JSON.stringify(prepared.snapshot);
  assert.equal(stored.includes("Hidden Sample"), true);
  assert.equal(prepared.snapshot.reps[0].rows.find((item) => item.job_no === "J-999").admin_approved, false);
  assert.equal(stored.includes("NOT-A-FIELD"), false);
  assert.equal(stored.includes("validator-off"), false);
  const row = prepared.snapshot.reps[0].rows.find((item) => item.job_no === "J-100");
  assert.equal(row.zoho, "Z-HIDE");
  assert.equal(row.over_under, -500);
  assert.equal(row.client, "Pinetree Sample");
  assert.equal(row.date_sold, "2026-03-02");
  assert.equal(row.job_total, 10000);
  assert.equal(row.total_comm, 3000);
  assert.equal(row.first_commission, 2000);
  assert.equal(row.first_paid, true);
  assert.equal(row.second_commission, 1000);
  assert.equal(row.second_paid, false);
  assert.equal(row.validated, true);
  assert.equal(row.notes, "demo row");
  assert.equal(row.company, "SWT");
  const older = prepared.snapshot.reps[0].rows.find((item) => item.job_no === "J-50");
  assert.equal(older.year, "2025");
  assert.equal(older.company, "SSG");
  assert.equal(older.first_paid, false);

  const view = commissionView(prepared.snapshot, "Ada Example");
  assert.equal(view.scope, "rep");
  assert.equal(view.totals.approved, 38);
  assert.equal(view.totals.paid, 20);
  assert.equal(view.totals.unpaid, 18);
  assert.equal(view.swt.rows.length, 1);
  assert.equal(view.ssg.rows.length, 1);
  assert.equal(view.pending.count, 1);
  assert.equal(view.pending.totalComm, 999);
  assert.equal(view.pending.rows[0].client, "Hidden Sample");
  assert.equal(view.pending.rows[0].jobNo, "J-999");
  assert.equal(view.swt.rows.some((row) => row.client === "Hidden Sample"), false);
});

test("reordered headers still assign the two Comm Paid columns", () => {
  const prepared = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Ben Sample",
        sheets: [
          {
            company: "swt",
            tab: "SWT 2026",
            headers: ["Admin Approved", "", "Job #", "Client", "2nd Commission", "Comm Paid", "1st Commission", "Comm Paid", "Total Comm", "Date Sold", "Job Total", "Notes", "Validated"],
            rows: [["TRUE", "IGNORE", "J-7", "Glass Sample Co", 4, "FALSE", 6, "TRUE", 10, "4/1/2026", 50, "ok", "TRUE"]],
          },
        ],
      },
    ],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  const row = prepared.snapshot.reps[0].rows[0];
  assert.equal(row.job_no, "J-7");
  assert.equal(row.client, "Glass Sample Co");
  assert.equal(row.first_commission, 600);
  assert.equal(row.first_paid, true);
  assert.equal(row.second_commission, 400);
  assert.equal(row.second_paid, false);
  assert.equal(JSON.stringify(row).includes("IGNORE"), false);
});

test("a first name maps to the one matching dashboard rep", () => {
  const known = ["Ada Example", "Ben Sample"];
  assert.equal(canonicalRepName("Ada", known), "Ada Example");
  assert.equal(canonicalRepName("ben sample", known), "Ben Sample");
  assert.equal(canonicalRepName("Jenny", known), "Jenny");
  const ambiguous = canonicalRepName("Pat", ["Pat One", "Pat Two"]);
  assert.equal(ambiguous.error, "matches more than one dashboard rep. Send the full name.");
  assert.equal(JSON.stringify(ambiguous).includes("Pat One"), false);
});

test("a missing Admin Approved column is rejected", () => {
  const prepared = prepareCommissionSnapshot({
    reps: [{ rep: "Ada Example", sheets: [{ company: "swt", tab: "SWT 2026", headers: ["Client", "Job #"], rows: [] }] }],
  });
  assert.equal(prepared.ok, false);
  assert.match(prepared.errors.join(" "), /Admin Approved/);
});

test("uploading one rep replaces only that rep", () => {
  const ada = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Ada",
        sheets: [sheet("swt", "SWT 2026", [["Pinetree Sample", "", "J-1", "", "", "", "", "3/2/2026", 10, 4, 4, "TRUE", "", 0, "FALSE", "", "", "", "", "", "", "TRUE"]])],
      },
    ],
  }, { knownReps: ["Ada Example", "Ben Sample"] });
  assert.equal(ada.snapshot.reps[0].rep, "Ada Example");
  const ben = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Ben Sample",
        sheets: [sheet("swt", "SWT 2026", [["Glass Sample Co", "", "J-2", "", "", "", "", "4/1/2026", 10, 5, 5, "TRUE", "", 0, "FALSE", "", "", "", "", "", "", "TRUE"]])],
      },
    ],
  });
  const both = mergeCommissionSnapshots(ada.snapshot, ben.snapshot);
  assert.deepEqual(both.reps.map((entry) => entry.rep), ["Ada Example", "Ben Sample"]);

  const cleared = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Ada Example",
        sheets: [sheet("swt", "SWT 2026", [["Hidden Sample", "", "J-9", "", "", "", "", "3/2/2026", 10, 9, 9, "FALSE", "", 0, "FALSE", "", "", "", "", "", "", "FALSE"]])],
      },
    ],
  });
  const after = mergeCommissionSnapshots(both, cleared.snapshot);
  assert.deepEqual(after.reps.map((entry) => entry.rep), ["Ada Example", "Ben Sample"]);
  assert.equal(JSON.stringify(after).includes("Hidden Sample"), true);
  assert.equal(JSON.stringify(after).includes("Pinetree Sample"), false);
  const adaAfter = commissionView(after, "Ada Example");
  assert.equal(adaAfter.totals.approved, 0);
  assert.equal(adaAfter.pending.totalComm, 9);
  assert.equal(adaAfter.pending.rows[0].client, "Hidden Sample");

  const admin = commissionView(both, null, { all: true });
  assert.equal(admin.scope, "all");
  assert.deepEqual(admin.swt.reps.map((group) => group.name), ["Ada", "Ben"]);
  assert.equal(JSON.stringify(admin).includes("Ada Example"), false);
  assert.equal(JSON.stringify(admin).includes("Ben Sample"), false);
  const adaOnly = commissionView(both, "Ada Example");
  assert.equal(adaOnly.swt.rows.some((row) => row.client === "Glass Sample Co"), false);
  assert.equal(adaOnly.swt.rows.some((row) => row.client === "Pinetree Sample"), true);
});

test("Jenny's sales use approved job totals and pending commission stays out of the approved total", () => {
  const prepared = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Jenny",
        sheets: [
          sheet("swt", "SWT 2026", [
            ["Approved Sample", "", "J-1", "", "", "", "CO", "3/2/2026", 100, 30, 20, "TRUE", "", 10, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
            ["Waiting Sample", "", "J-2", "", "", "", "CO", "4/4/2026", 40, 9, 9, "FALSE", "", 0, "FALSE", "", 0, "", "", "FALSE", "", "FALSE"],
          ], 2026),
          sheet("ssg", "SSG 2026", [
            ["Glass Sample", "", "J-3", "", "", "", "CO", "5/1/2026", 25, 5, 5, "TRUE", "", 0, "FALSE", "", 0, "", "", "TRUE", "", "TRUE"],
          ], 2026),
        ],
      },
    ],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  const jobs = jennySalesJobs(prepared.snapshot);
  assert.deepEqual(
    jobs.map((job) => [job.company, job.quote_no, job.date_sold, job.amount, job.month, job.year]),
    [
      ["SSG", "J-3", "2026-05-01", 25, "2026-05", "2026"],
      ["SWT", "J-1", "2026-03-02", 100, "2026-03", "2026"],
    ],
  );
  const view = commissionView(prepared.snapshot, "Jenny", { approval: "demo" });
  assert.equal(view.totals.approved, 35);
  assert.equal(view.pending.count, 1);
  assert.equal(view.pending.totalComm, 9);
  assert.equal(view.pending.rows[0].jobNo, "J-2");
  assert.equal(view.approval.open, true);
  assert.equal(view.approval.items.length, 1);
  assert.equal(view.approval.items[0].quote, "J-2");
  assert.equal(view.approval.items[0].sale, 40);
  assert.equal(view.approval.items[0].commission, 9);
  assert.equal(JSON.stringify(view.schedule).includes("J-2"), false);
  assert.equal(JSON.stringify(view.totals).includes("9"), false);
  const hidden = commissionView(prepared.snapshot, null, { all: true, omitDemo: true });
  assert.equal(hidden.totals.approved, 0);
  assert.equal(hidden.pending.count, 0);
  assert.equal(JSON.stringify(hidden).includes("Approved Sample"), false);
  const other = commissionView(prepared.snapshot, "Ada Example", { omitDemo: true });
  assert.equal(other.status, "ready");
  assert.equal(other.totals.approved, 0);
  assert.equal(other.pending.count, 0);
});

test("ingest accepts a sheet with no Validated columns and still reads Admin Approved", () => {
  const prepared = prepareCommissionSnapshot({
    reps: [{
      rep: "Ada Example",
      sheets: [{
        company: "swt",
        tab: "SWT 2026",
        headers: ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "1st Commission", "1st Pd Date", "Notes", "Admin Approved"],
        rows: [
          ["Northwind Sample", "J-80", "12/1/2026", 1000, 70, 70, "12/18/2026", "Sheet note", "TRUE"],
          ["Pending Sample", "J-81", "12/2/2026", 400, 20, 20, "", "", "FALSE"],
        ],
      }],
    }],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  const rows = Object.fromEntries(prepared.snapshot.reps[0].rows.map((row) => [row.job_no, row]));
  assert.equal(rows["J-80"].admin_approved, true);
  assert.equal(rows["J-80"].validated, false);
  assert.equal(rows["J-80"].validated_on_sheet, false);
  assert.equal(rows["J-80"].notes, "Sheet note");
  assert.equal(rows["J-81"].admin_approved, false);
  const view = commissionView(prepared.snapshot, "Ada Example", { today: "2026-12-22" });
  assert.equal(view.totals.approved, 70);
  assert.equal(view.pending.count, 1);
  assert.equal(view.pending.rows[0].jobNo, "J-81");
});

test("a changed total commission is recorded against the previous ingest", () => {
  const sheet = (total, first) => prepareCommissionSnapshot({
    generated_at: "2026-12-22T18:00:00Z",
    reps: [{
      rep: "Ada Example",
      sheets: [{
        company: "swt",
        tab: "SWT 2026",
        headers: ["Client", "Job #", "Date Sold", "Job Total", "Total Comm", "1st Comm", "1st Pd Date", "Admin Approved"],
        rows: [["Northwind Sample", "J-90", "12/1/2026", 1000, total, first, "12/18/2026", "TRUE"]],
      }],
    }],
  });
  const first = sheet(70, 70);
  const second = sheet(85, 85);
  assert.equal(first.ok, true, first.errors?.join(" "));
  assert.equal(second.ok, true, second.errors?.join(" "));
  const stored = mergeCommissionSnapshots(null, first.snapshot, { now: "2026-12-21T18:00:00Z" });
  assert.equal(stored.reps[0].rows[0].commission_change, null);
  const changed = mergeCommissionSnapshots(stored, second.snapshot, { now: "2026-12-22T18:00:00Z" });
  const row = changed.reps[0].rows[0];
  assert.equal(row.total_comm, 8500);
  assert.equal(row.first_commission, 8500);
  assert.deepEqual(row.commission_change.fields.map((field) => [field.field, field.old, field.new]), [
    ["total_comm", 7000, 8500],
    ["first_commission", 7000, 8500],
  ]);
  const again = mergeCommissionSnapshots(changed, second.snapshot, { now: "2026-12-23T18:00:00Z" });
  assert.equal(again.reps[0].rows[0].commission_change, null);
  assert.equal(again.reps[0].rows[0].total_comm, 8500);
});
