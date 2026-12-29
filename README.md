# Scottish Group Companies rep dashboard

Sales dashboards for **Scottish Window Tinting (SWT)**, **Scottish Stained Glass (SSG)**, and **Scottish Home Improvements (SHI)**. Each active rep signs in to their own sales. Admins see every company. Jenny signs in as an admin and can switch to a demo view of her own sales. Approved commission rows show on each rep's Commissions tab, and the admin tab lists every rep. Rows that are not admin-approved are stored and listed as pending. They are not part of the approved totals.

Real job files, rep codes, and sign-in codes are not part of this repository. The browser downloads no sales file until someone signs in, and the static site contains none.

## Sign-in

Sign-in is Clerk email only. The browser loads Clerk when `GET /api/auth/clerk-config` returns a publishable key. If that key is missing, the page says sign-in is not configured. There is no name list and no access code.

`DASHBOARD_CLERK_USERS` is a JSON object keyed by email. Lookup is case-insensitive. Each value is `{ "name", "role", "rep" }`. `role` is `admin`, `accounting`, or `rep`. A rep entry's `rep` is the Designer value from the sheet, matched across SWT, SSG, and SHI. An email that is not in the map can sign in to Clerk and then sees that the email is not set up. No dashboard data is returned.

Admins see an Accounting section. An `accounting` role sees only that section. Reps never see it. When a rep disputes a commission they can attach up to 5 photos, PDFs, or common documents, 10 MB each. Those files stay private in R2 and download only through `/api/data/dispute-attachment` after Clerk checks that the viewer is the owning rep, an admin, or accounting. Accounting sees the files on the disputed job. Dispute emails are still a later stage; the prepared email payload includes the authenticated download links. `DASHBOARD_ACCOUNTING_EMAILS` is an optional comma-separated list of extra accounting emails. It does not upgrade a rep. Do not commit the addresses. Payroll uses the sheet Pay Period column, otherwise 1st Pd Date or Comm Paid, then 2nd Pd Date. A row with none of those is marked period not set on sheet. There is no separate sale-notes box.

An admin entry may include `demoRep`. That person gets an **Admin view** button and a second button for their own sales. The second button says **Demo view** only when `demoRep` is Jenny. For every other name it says **My sales**. Jenny's demo uses her demo commission sheet for sales and commissions. Everyone else's personal view uses that person's sales from the sales upload, and commissions only from the sheet stored under that same name. A person with no commission sheet sees an empty commission list, and their sales still show. Jenny's demo rows stay off company totals, the SGC view, leaderboards, comparisons, and the admin commission list. The choice is remembered in the browser. Anyone else sending `view=demo` is unchanged. Admins can still open one rep with `?rep=`.

`HOO` is a non-person code. It never gets a personal dashboard, even if it is pasted into the allowlist. Its sales stay in the admin company totals and leaderboard. Add more non-person codes with `DASHBOARD_EXCLUDE_REPS` (comma-separated).

Display names in the dashboard are the first name only (`Ada Example` is shown as Ada). Initials that are a single word stay as written.

On the admin company view, pick two or more reps, then Year vs year, Month vs month, or Quarter vs quarter. Quarters are calendar quarters of Month Sold on that sheet tab. Check “Second period” to put the same reps side by side for another year, month, or quarter. Rep logins cannot request that comparison.

The admin view opens on **SGC**, the three companies together: 2025 versus 2026, a same-date year-to-date line, monthly and quarterly charts, 2026 mix, the top five reps, and the largest jobs. That view has no rep comparison and no recent-jobs list. A rep login never receives it. Jenny's demo view sees only her own sales and commissions. Her sales totals use the admin-approved job totals on her demo commission sheet. Unapproved rows wait on Approve and stay out of those totals, charts, and payouts. That sheet is not mixed into any other dashboard. SHI commissions are not part of this dashboard.

`DASHBOARD_LOGINS` is no longer read. Sign-out still clears any old `sgc_session` cookie.

## Sales files

`swt_jobs.json`, `ssg_jobs.json`, and optional `shi_jobs.json` use the same job shape. SHI job totals already include the contract, permits, and change orders, and they have no separate 4% fee, so `amount` still equals `amount_pre_fee`.

```json
{
  "generated_at": "2026-01-01T00:00:00Z",
  "jobs": [{
    "company": "SWT",
    "rep": "Ada Example",
    "date_sold": "2026-01-15",
    "month": "2026-01",
    "quote_no": "WT-100",
    "job_name": "Sample Shop",
    "state": "CO",
    "location": "CO - Denver",
    "job_type": "Residential",
    "amount": 10,
    "amount_pre_fee": 10,
    "is_change_order": false,
    "status": "",
    "tab": "2026",
    "row": 2
  }]
}
```

`reps.json`:

```json
{
  "generated_at": "2026-01-01T00:00:00Z",
  "reps": [{
    "company": "SWT",
    "rep": "Ada Example",
    "active": true,
    "jobs_2025": 0,
    "sales_2025": 0,
    "jobs_2026_ytd": 1,
    "sales_2026_ytd": 10
  }]
}
```

`amount` and `amount_pre_fee` are the same pre-fee job total. Fees are already excluded. Extra fields are ignored.

The sheet **tab** is the year (`2025` or `2026`). **Month Sold** is the month. SWT and SSG send `YYYY-MM`. SHI's sheet writes Month Sold as `8-August` or `1-January`; the tab supplies the year, so those become `2026-08` and `2026-01`. Date Sold may be `M/D/YYYY`. Do not group by the calendar year of `date_sold`. A later-year tab includes prior-year cancellation credits, and those credits belong to that tab.

Company totals on the admin view add every row on the tab, including inactive reps and `HOO`.

## Upload

The hourly job should send all three files on every run. The handler replaces the stored snapshot in one write. A rejected upload leaves the previous snapshot in place. Sending the same three files again is safe.

`POST /api/ingest/data`

```http
Authorization: Bearer <DATA_INGEST_TOKEN>
Content-Type: application/json
```

```json
{
  "swt_jobs": { "generated_at": "…", "jobs": [] },
  "ssg_jobs": { "generated_at": "…", "jobs": [] },
  "shi_jobs": {
    "generated_at": "…",
    "jobs": [{
      "company": "SHI",
      "rep": "Ada Example",
      "date_sold": "2026-02-01",
      "month": "2026-02",
      "quote_no": "HI-100",
      "job_name": "Sample Remodel",
      "state": "CO",
      "location": "CO - Denver",
      "job_type": "Remodel",
      "amount": 10,
      "amount_pre_fee": 10,
      "is_change_order": false,
      "status": "",
      "tab": "2026",
      "row": 2
    }]
  },
  "reps": { "generated_at": "…", "reps": [] }
}
```

`swt_jobs`, `ssg_jobs`, and `reps` are required. `shi_jobs` is optional: when it is omitted, Scottish Home Improvements is stored with no jobs, so the current SWT and SSG upload still succeeds. Once SHI sales should stay on the dashboard, send `shi_jobs` on every upload, because a payload without it replaces SHI with an empty list. `200` returns `{ "ok": true, "replaced_at": "…", "counts": { "swt": 0, "ssg": 0, "shi": 0, "reps": 0 } }`. `400` means nothing was saved. A missing token is `503`. A wrong token is `401`.

```bash
DATA_INGEST_URL=https://<preview-host> DATA_INGEST_TOKEN=... node scripts/push-data.mjs /path/to/folder
```

The folder contains `swt_jobs.json`, `ssg_jobs.json`, and `reps.json`. Add `shi_jobs.json` when Scottish Home Improvements should be included; the script sends that file only when it is present. The script posts to `/api/ingest/data`. Keep the JSON under about 4 MB.

Historical years (sheet tabs `2024` and earlier) are a separate upload, one company at a time, so the hourly 2025–2026 snapshot stays small. Post the same bearer token to `/api/ingest/data?scope=history&company=swt` (or `ssg` or `shi`). The JSON body can carry the same fields:

```json
{
  "scope": "history",
  "company": "swt",
  "generated_at": "2024-12-31T00:00:00Z",
  "jobs": []
}
```

`jobs` uses the same job shape as `swt_jobs.json`. `tab` must be `2024` or earlier. A tab of `2025` or `2026` is rejected and nothing is saved. Each company is stored in its own R2 object: `sgc/sales-history-swt.json`, `sgc/sales-history-ssg.json`, and `sgc/sales-history-shi.json`. A company that has not been uploaded yet is skipped when the dashboard is read.

```bash
DATA_INGEST_URL=https://<preview-host> DATA_INGEST_TOKEN=... node scripts/push-history.mjs /path/to/folder
```

The folder contains `swt_history.json`, `ssg_history.json`, and `shi_history.json`. Each file is `{ "generated_at": "...", "jobs": [] }`. The script posts one company at a time. Keep each file under about 4 MB.

Commissions are a separate store. `POST /api/ingest/commission` with `Authorization: Bearer <COMMISSION_INGEST_TOKEN>`. The payload shape, the `TRUE` / `FALSE` checkbox strings, and the per-rep upload rules are in [docs/COMMISSIONS_INGEST.md](docs/COMMISSIONS_INGEST.md). One upload updates the reps it names and leaves the others in place. The server keeps rows whose Admin Approved cell is `TRUE` and drops the rest.

## Storage and Cloudflare Pages

The site is a Cloudflare Pages project. Pages is the host so `dashboard.scottishgroupcompanies.com` can be one CNAME in GoDaddy while `scottishgroupcompanies.com` stays on GoDaddy nameservers. Static files come from `npm run build` into `public/`. Pages serves `/` from `index.html` and redirects `/index.html` to `/`, which is the previous clean-URL behavior. API routes are Pages Functions in `functions/` and answer with `Cache-Control: no-store`.

Sales, commissions, and history each live in one object in the R2 bucket `swt-rep-dashboard-data`, bound as `STORAGE`. Readers see the previous full object or the new one, not a half-written company. A missing history object leaves the snapshot unchanged. The object keys are:

| Key | Contents |
| --- | --- |
| `sgc/sales-snapshot.json` | Current SWT, SSG, and SHI snapshot |
| `sgc/commission.json` | Commission rows |
| `sgc/accounting-edits.json` | Accounting edits. Not written back to Zoho or the commission upload |
| `sgc/quote-matches.json` | Confident sheet-row to Zoho quote matches. Runtime cache only |
| `sgc/approval-responses.json` | Rep agree / dispute responses, including dispute attachment metadata |
| `sgc/dispute-attachments/<id>` | Private dispute attachment bytes. Not public |
| `sgc/dispute-attachments/<id>.json` | Private dispute attachment metadata |
| `sgc/sales-history-swt.json` | SWT years through 2024 |
| `sgc/sales-history-ssg.json` | SSG years through 2024 |
| `sgc/sales-history-shi.json` | SHI years through 2024 |

`wrangler.jsonc` is the project config: `pages_build_output_dir` is `public`, the compatibility date is `2026-12-11`, `compatibility_flags` includes `nodejs_compat`, and the R2 binding name is `STORAGE`. Create the bucket before the first deploy. Preview and production share that bucket unless `env.preview` overrides it.

In the Pages project settings, set the build command to `npm run build` and the output directory to `public`. Put these names on **Production** and **Preview** as environment variables or secrets. Do not commit the values.

| Name | Purpose |
| --- | --- |
| `CLERK_SECRET_KEY` | Verifies Clerk session tokens |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Public Clerk key. `CLERK_PUBLISHABLE_KEY` is the fallback |
| `DASHBOARD_CLERK_USERS` | Email allowlist. `role` is `admin`, `accounting`, or `rep`. Optional `demoRep` on an admin entry |
| `DASHBOARD_LOGINS` | Unused. Left from the old access-code login |
| `SESSION_SECRET` | Unused. Sign-out still clears an old `sgc_session` cookie |
| `DATA_INGEST_TOKEN` | Bearer token for the hourly sales upload |
| `COMMISSION_INGEST_TOKEN` | Bearer token for the commission upload |
| `DASHBOARD_EXCLUDE_REPS` | Optional extra non-person codes, comma-separated |
| `DASHBOARD_SWT_REPS` | Optional comma-separated Designer names shown as SWT reps. Anyone else on SWT stays in the company total as Other/House and is omitted from SWT rep lists, except named SWT people the dashboard always lists, including a listed rep with no jobs yet. Legacy initials stay on their current handling. SSG and SHI are unchanged. |
| `DASHBOARD_ACCOUNTING_EMAILS` | Optional comma-separated emails that may open Accounting. A rep entry is never upgraded. |
| `SWT_COMMISSION_API_KEY` | Read-only key for `https://swt-commission-calculator.vercel.app/api/v1/jobs`. SWT line items and list prices need it. The accounting sheet still opens from the commission upload without it. |
| `SWT_COMMISSION_API_BASE` | Optional. Defaults to `https://swt-commission-calculator.vercel.app`. |

Pages Functions read those names from `context.env`, then from `process.env`. `DATA_STORE=memory` is for local tests and `npm start` only. It is not a production setting.

The build does not need those variables. Upload returns 503 until its token is set. The login page says sign-in is not configured until the Clerk publishable key is set.

For a local Pages preview, `npm run pages:dev` after `npm run build`. Wrangler reads a gitignored `.dev.vars` file for the same names. `npm start` still serves the built site and the API with Node.

## Local

```bash
npm test
npm start
```

`npm start` runs the tests, writes `public/`, and serves the site and API at http://localhost:4173. Point `DATA_STORE=memory` plus the auth and ingest variables at the dev server when you want to sign in locally. Do not commit the files you upload.

To check a real upload folder without committing it:

```bash
SGC_DATA_DIR=/path/to/folder npm test
```

That test is skipped when `SGC_DATA_DIR` is unset.
