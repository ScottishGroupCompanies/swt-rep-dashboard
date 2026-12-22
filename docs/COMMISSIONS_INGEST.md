# Commission ingest

Approved commission rows are uploaded by the owner's assistant. This server does not read Zoho or Google Sheets. The assistant reads those sheets itself and `POST`s the payload below.

Every data row is stored. Rows whose Admin Approved cell is `TRUE` are the approved commissions. Every other row is kept as pending: it is listed on the Commissions page and is not included in the approved, paid, or unpaid totals. A rep sees only the rows stored under their own name. A missing sheet is an empty list, not another rep's rows. The admin login sees every stored rep except Jenny's demo sheet.

## Endpoint

`POST /api/ingest/commission`

```http
Authorization: Bearer <COMMISSION_INGEST_TOKEN>
Content-Type: application/json
```

`COMMISSION_INGEST_TOKEN` is the existing server environment variable for this upload. A missing token is `503`. A wrong token is `401`. Storage that is not configured is `503`.

The body limit is about 4 MB. A `400` response stores nothing, so the previous snapshot stays in place. `200` updates only the reps named in the payload:

```json
{ "ok": true, "replaced_at": "2026-12-01T00:00:00.000Z", "counts": { "reps": 1, "sheets": 2, "approved": 1, "pending": 1, "stored_reps": 4 } }
```

Upload one rep at a time, and include every year tab that should remain for that company. Reps omitted from the payload stay as they are. Sending a rep again replaces only the companies included in that upload, so an SWT upload leaves that rep's SSG rows in place. A sheet with an empty `rows` array clears that rep for that company. `stored_reps` is how many reps have rows after the upload.

```bash
DATA_INGEST_URL=https://<host> COMMISSION_INGEST_TOKEN=... node scripts/push-commissions.mjs /path/to/commissions.json
```

Do not commit the JSON file.

## Sheet payload

Use this shape for the Zoho export. One object per rep. Each company year tab is one sheet. Row 1 of the sheet (the title) is not sent. `headers` is row 2. `rows` are the data rows from row 3 on.

Columns are matched by header name, not by letter. Blank header cells are ignored. These headers also match: `Customer` is the client, `Pre Fee $` / `Pre Fee` / `Post Tax` is the job total, and `Comm` is total commission. `1st Pd Date` / `2nd Pd Date` / `3rd Pd Date` and a date typed in `Comm Paid` (such as `1/15/26` or `12/18/2026`) are stored as `first_paid_date`, `second_paid_date`, and `third_paid_date` in `YYYY-MM-DD`. `3rd Commission`, `3rd Comm`, and `Third Commission` are stored as `third_commission`. A payout may also have its own `1st Pay Period`, `2nd Pay Period`, or `3rd Pay Period`. `Validated` and `Validated Notes` are optional. Admin Approved is the approval column, and a sheet without Validated still ingests. Blank cells, `TBD`, `-`, and notes are stored as null. A legacy checkbox with no date — `TRUE`, `YES`, `X`, or `1`, including `DH Vrfy`, `AH`, and `BP` — still marks that half paid and stores no date. When a cell has a real date, the date wins over a checkbox in the same payout. If Date Sold has a blank header, the date column is the one beside LOC or Zoho # whose cells are dates. A missing Date Sold is stored blank and shown as “No date” on the pending list. The first of two side-by-side blocks is the one that is read. The first `Comm Paid` column that belongs to `1st Commission` is the first payout, whether that cell is a checkbox or a date.

`rep` is matched to the rep already on the dashboard. Send the Designer full name, such as `Ada Example`. A single first name is accepted only when exactly one dashboard rep has that first name; it is stored as that full name. A name that is not on the dashboard yet is stored as typed. Jenny's demo sheet uses `Jenny`.

`company` is `swt` or `ssg`. One sheet object is one year tab. A rep with a 2025 tab and a 2026 tab sends two objects in `sheets`. `year` may be omitted when `tab` contains the year, as in `SWT 2026`.

Zoho checkbox cells arrive as the strings `TRUE` and `FALSE`. Boolean `true` / `false`, `yes` / `no`, `x`, and `1` / `0` are also accepted. Blank is not approved.

```json
{
  "generated_at": "2026-12-01T00:00:00Z",
  "reps": [
    {
      "rep": "Example Person",
      "sheets": [
        {
          "company": "swt",
          "tab": "SWT 2026",
          "year": 2026,
          "headers": [
            "Client", "Zoho #", "Job #", "", "", "", "LOC", "Date Sold", "Job Total",
            "Total Comm", "1st Commission", "Comm Paid", "", "2nd Commission", "Comm Paid",
            "", "Over/Under", "Csht", "Notes", "Validated", "Validator Note", "Admin Approved"
          ],
          "rows": [
            ["Northwind Sample", "Z-100", "J-100", "", "", "", "CO", "3/2/2026", 10, 4, 2, true, "", 2, false, "", 0, "", "Sample note", true, "", true],
            ["Dropped Sample", "Z-101", "J-101", "", "", "", "CO", "3/3/2026", 10, 9, 9, false, "", 0, false, "", 0, "", "", false, "", false]
          ]
        },
        {
          "company": "ssg",
          "tab": "SSG 2026",
          "year": 2026,
          "headers": [
            "Client", "Zoho #", "Job #", "", "", "", "LOC", "Date Sold", "Job Total",
            "Total Comm", "1st Commission", "Comm Paid", "", "2nd Commission", "Comm Paid",
            "", "Over/Under", "Csht", "Notes", "Validated", "Validator Note", "Admin Approved"
          ],
          "rows": [
            ["Harbor Sample", "Z-200", "J-200", "", "", "", "CO", "4/1/2026", 20, 5, 5, false, "", 0, false, "", 0, "", "", true, "", "TRUE"]
          ]
        }
      ]
    }
  ]
}
```

The sample amounts above are fake. In that example the server stores `J-100` and `J-200` as approved and stores `Dropped Sample` as pending. Pending rows stay off the approved totals. Send the unapproved rows again whenever you upload that company; a new upload replaces that rep's rows for the companies in the payload only. `Pre Tax $`, `Pre Tax`, and `Amount Pre Tax` are also accepted as the job total.

Stored fields are job number, Zoho number, client, location, date sold, job total, total commission, over/under, 1st, 2nd, and 3rd commission, each payout date and paid flag, validated when that column is present, and notes, plus rep, company, year, and tab. Charged, list price, percent, and pay period are stored when those columns are on the sheet. Validator note is not stored. When a later upload changes Total Comm or a payout on a stored job, the snapshot keeps the latest amounts and records the previous and new cents on that row. An optional `Admin Approved Date` column is stored when the cell is a date. Otherwise the server records the day a previously pending row first becomes Admin Approved. Rows that are already approved when they arrive keep no invented approval date. Payroll uses a Pay Period, Payroll Period, Comm Period, or Commission Period column when it is present. Otherwise it uses `1st Pd Date` (including a date in the first `Comm Paid` column), then `2nd Pd Date`. With none of those, the period is computed from the sale date and marked period not set on sheet. A paid flag stays true when a payout date is present so an older reader still sees the mark. The dashboard decides paid versus scheduled from the date. Accounting edits are a separate object and are not part of this upload.

Date Sold and payout dates may be `M/D/YYYY`, `M/D/YY`, or `YYYY-MM-DD`. Amounts may be numbers or text such as `$1,000.00`. A blank amount is stored as zero.

## Normalized payload

Send this instead of sheet tabs when the assistant has already named the fields. Do not send `reps` and `rows` in the same body. `admin_approved` false stores the row as pending.

```json
{
  "generated_at": "2026-12-01T00:00:00Z",
  "rows": [
    {
      "rep": "Example Person",
      "company": "SWT",
      "year": "2026",
      "tab": "SWT 2026",
      "job_no": "J-100",
      "client": "Northwind Sample",
      "date_sold": "2026-03-02",
      "job_total": 10,
      "total_comm": 4,
      "first_commission": 2,
      "first_paid_date": "2026-03-15",
      "first_paid": true,
      "second_commission": 2,
      "second_paid_date": null,
      "second_paid": false,
      "validated": true,
      "notes": "Sample note",
      "admin_approved": true
    }
  ]
}
```

## What the dashboard shows

A rep login sees only the rows stored for that rep. Approved rows are split into Scottish Window Tinting and Scottish Stained Glass. Pending rows are one card at the bottom of the Commissions page. The admin Commissions tab lists every stored rep except Jenny. Sign in as **Admin** for that tab. Jenny's demo sheet is stored as `Jenny` and is shown only on her demo view.

- **Approved commission** is the sum of Total Comm on rows whose Admin Approved cell is `TRUE`.
- **Paid out** is each 1st, 2nd, or 3rd amount whose payout date is on or before today in America/Denver, plus a legacy paid checkbox that has no date.
- **Scheduled / upcoming** is each 1st, 2nd, or 3rd amount whose payout date is after today. Those amounts are not included in Paid out.
- **Unpaid (date TBD)** is each 1st, 2nd, or 3rd amount with no payout date and no legacy paid checkbox.
- **Pending admin approval** sums Total Comm for every other stored row. That sum is not part of the approved, paid, scheduled, or unpaid figures.

The Commissions page lists every payday: upcoming dates first, then paid dates newest first. The year filter (`All years`, `2026`, `2025`, and any other year on the rep's rows) sits next to the Month Sold picker and applies to the totals, the payday list, and the job table.

Jenny's demo view uses the job total of each admin-approved row on her demo sheet, with the date sold and job number. Unapproved demo rows are listed on Approve and stay out of her sales totals, charts, and commission payouts. Those rows stay off every other view. Other people's sales come from the sales upload. A person with no commission sheet sees empty commissions and still sees their own sales. Unapproved rows for every other rep stay on Pending admin approval and are not on Approve yet.

An empty approved list shows an empty state. Rows are served only after sign-in. Re-upload a rep's sheet, including rows that are not approved, after this change. Older uploads kept only the approved rows, so pending rows and Jenny's unapproved job totals appear only after a new upload.
