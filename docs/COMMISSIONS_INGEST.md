# Commission ingest

Approved commission rows are uploaded by the owner's assistant. This server does not read Zoho or Google Sheets. The assistant reads those sheets itself and `POST`s the payload below.

Only rows with **Admin Approved** checked are stored. Everything else is counted as `skipped_unapproved` and discarded. The dashboard shows the stored rows to the matching rep after sign-in.

## Endpoint

`POST /api/ingest/commission`

```http
Authorization: Bearer <COMMISSION_INGEST_TOKEN>
Content-Type: application/json
```

`COMMISSION_INGEST_TOKEN` is the existing server environment variable for this upload. A missing token is `503`. A wrong token is `401`. Storage that is not configured is `503`.

The body limit is about 4 MB. A `400` response stores nothing, so the previous snapshot stays in place. `200` updates only the reps named in the payload:

```json
{ "ok": true, "replaced_at": "2026-12-01T00:00:00.000Z", "counts": { "reps": 1, "sheets": 2, "approved": 1, "skipped_unapproved": 1, "stored_reps": 4 } }
```

Upload one rep at a time, and include every year tab that should remain for that rep. Reps omitted from the payload stay as they are. Sending the same rep again replaces all of that rep's approved rows. A valid sheet whose rows are all unapproved clears that rep. `stored_reps` is how many reps have approved rows after the upload.

```bash
DATA_INGEST_URL=https://<host> COMMISSION_INGEST_TOKEN=... node scripts/push-commissions.mjs /path/to/commissions.json
```

Do not commit the JSON file.

## Sheet payload

Use this shape for the Zoho export. One object per rep. Each company year tab is one sheet. Row 1 of the sheet (the title) is not sent. `headers` is row 2. `rows` are the data rows from row 3 on.

Columns are matched by header name, not by letter. Blank header cells are ignored. The first `Comm Paid` column that belongs to `1st Commission` is the first paid flag. The `Comm Paid` column after `2nd Commission` is the second paid flag.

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

The sample amounts above are fake. In that example the server stores two rows (`J-100` and `J-200`) and discards `Dropped Sample`.

Stored fields are job number, client, date sold, job total, total commission, 1st and 2nd commission, both paid flags, validated, and notes, plus rep, company, year, and tab. Zoho number, location, over/under, and validator note are not stored.

Date Sold may be `M/D/YYYY` or `YYYY-MM-DD`. Amounts may be numbers or text such as `$1,000.00`. A blank amount is stored as zero.

## Normalized payload

Send this instead of sheet tabs when the assistant has already named the fields. Do not send `reps` and `rows` in the same body. `admin_approved` must be true or the row is discarded.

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
      "first_paid": true,
      "second_commission": 2,
      "second_paid": false,
      "validated": true,
      "notes": "Sample note",
      "admin_approved": true
    }
  ]
}
```

## What the dashboard shows

A rep login sees only the rows stored for that rep, split into Scottish Window Tinting and Scottish Stained Glass. The admin Commissions tab lists every rep. Opening one rep, including **Jenny (rep view)**, shows only that rep.

- **Approved commission** is the sum of Total Comm.
- **Paid** is the 1st Commission where the first Comm Paid box is checked, plus the 2nd Commission where the second Comm Paid box is checked.
- **Unpaid** is the 1st and 2nd amounts whose Comm Paid box is not checked.

An empty approved list shows an empty state. Rows are served only after sign-in.
