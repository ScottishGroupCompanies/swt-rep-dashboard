import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { handle as approval } from "../api/data/approval.js";
import { handle as accountingApi } from "../api/data/accounting.js";
import { handle as dashboard } from "../api/data/dashboard.js";
import { handle as attachment } from "../api/data/dispute-attachment.js";
import { setClerkDepsForTests } from "../api/lib/clerk.js";
import { readApprovals, resetMemoryStore, writeCommission } from "../api/lib/store.js";
import { renderAccountingPage } from "../src/accounting-page.js";
import { baselineBreakdown } from "../src/accounting.js";
import {
  approvalEmailPayload,
  decodeAttachmentData,
  MAX_ATTACHMENT_BYTES,
  validateAttachment,
} from "../src/dispute-attachments.js";
import { prepareCommissionSnapshot } from "../src/approved-commissions.js";

process.env.DATA_STORE = "memory";
process.env.CLERK_SECRET_KEY = "test-clerk-secret";
process.env.DASHBOARD_CLERK_USERS = JSON.stringify({
  "ada@example.com": { name: "Ada", role: "rep", rep: "Ada Example" },
  "jenny@example.com": { name: "Jenny", role: "rep", rep: "Jenny" },
  "admin@example.com": { name: "Admin", role: "admin" },
  "lead@example.com": { name: "Jenny", role: "admin", demoRep: "Jenny" },
  "books@example.com": { name: "Books", role: "accounting" },
});

const emails = {
  ada: "ada@example.com",
  jenny: "jenny@example.com",
  admin: "admin@example.com",
  lead: "lead@example.com",
  books: "books@example.com",
};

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

function as(who) {
  return { authorization: `Bearer ${who}` };
}

function pdfBytes() {
  return Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
}

function pdfPayload(name = "manager-approval.pdf") {
  return {
    filename: name,
    contentType: "application/pdf",
    data: pdfBytes().toString("base64"),
  };
}

function commissionSheet(company, tab, rows) {
  return {
    company,
    tab,
    headers: ["Client", "Zoho #", "Job #", "Date Sold", "Job Total", "List", "Charged", "Percent", "Over/Under", "Total Comm", "Admin Approved"],
    rows,
  };
}

async function seedDemoDisputeQueue() {
  const prepared = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Jenny",
        sheets: [
          commissionSheet("swt", "SWT 2026", [
            ["Demo Other", "Z-3", "D-3", "5/5/2026", 25, 5, 5, "FALSE", 1, 5, "FALSE"],
          ]),
        ],
      },
    ],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  await writeCommission(prepared.snapshot);
  const books = await accountingApi({
    method: "GET",
    url: "/api/data/accounting?view=demo",
    headers: as("lead"),
    query: { view: "demo", stage: "validate" },
  });
  const job = books.body.jobs.find((entry) => entry.jobNo === "D-3" || entry.zoho === "Z-3");
  const sent = await accountingApi({
    method: "POST",
    url: "/api/data/accounting?view=demo",
    headers: as("lead"),
    body: { job: job.id, action: "sent-to-rep", view: "demo" },
  });
  assert.equal(sent.status, 200);
  return job;
}

describe("dispute attachments", { concurrency: false }, () => {
  beforeEach(() => {
    resetMemoryStore();
  });

  afterEach(() => {
    resetMemoryStore();
  });

  test("server validation accepts a PDF and rejects a mismatched or oversized file", () => {
    const pdf = validateAttachment({ filename: "note.pdf", contentType: "application/pdf", bytes: pdfBytes() });
    assert.equal(pdf.contentType, "application/pdf");
    const mismatch = validateAttachment({
      filename: "note.pdf",
      contentType: "application/pdf",
      bytes: Buffer.from("not a pdf"),
    });
    assert.equal(mismatch.error, "That file does not match its type.");
    const huge = validateAttachment({
      filename: "note.pdf",
      contentType: "application/pdf",
      bytes: Buffer.concat([pdfBytes(), Buffer.alloc(MAX_ATTACHMENT_BYTES)]),
    });
    assert.equal(huge.error, "Each file must be 10 MB or smaller.");
    const exe = validateAttachment({
      filename: "note.exe",
      contentType: "application/octet-stream",
      bytes: Buffer.from("MZ"),
    });
    assert.equal(exe.error, "Attach a photo, PDF, or common document.");
    assert.equal(decodeAttachmentData("").error, "Choose a file to attach.");
  });

  test("email payload includes authenticated attachment links", () => {
    const email = approvalEmailPayload({
      rep: "Jenny",
      company: "SWT",
      quote: "D-3",
      decision: "dispute",
      note: "See manager email",
      attachments: [{ id: "abc", filename: "manager-approval.pdf", contentType: "application/pdf", size: 20 }],
    });
    assert.match(email.text, /https:\/\/dashboard\.scottishgroupcompanies\.com\/api\/data\/dispute-attachment\?id=abc/);
    assert.equal(email.attachments[0].filename, "manager-approval.pdf");
  });

  test("a demo dispute can store a private attachment that accounting can download", async () => {
    await seedDemoDisputeQueue();
    const denied = await attachment({
      method: "POST",
      headers: as("ada"),
      body: { ...pdfPayload(), company: "SWT", jobNo: "D-3", quote: "Z-3" },
    });
    assert.equal(denied.status, 403);

    const uploaded = await attachment({
      method: "POST",
      headers: as("lead"),
      body: { ...pdfPayload(), company: "SWT", jobNo: "D-3", quote: "Z-3", view: "demo" },
    });
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.body.attachment.filename, "manager-approval.pdf");
    const id = uploaded.body.attachment.id;

    const dispute = await approval({
      method: "POST",
      headers: as("lead"),
      body: {
        decision: "dispute",
        company: "SWT",
        jobNo: "D-3",
        quote: "Z-3",
        note: "See attached approval",
        attachments: [{ id }],
        view: "demo",
      },
    });
    assert.equal(dispute.status, 200);
    const stored = await readApprovals();
    assert.equal(stored.responses[0].attachments[0].id, id);

    const books = await accountingApi({
      method: "GET",
      url: "/api/data/accounting?view=demo",
      headers: as("books"),
      query: { view: "demo" },
    });
    const job = books.body.jobs.find((entry) => entry.jobNo === "D-3" || entry.zoho === "Z-3");
    assert.equal(job.workflow.rep.decision, "dispute");
    assert.equal(job.workflow.rep.attachments[0].filename, "manager-approval.pdf");

    const opened = await accountingApi({
      method: "GET",
      url: `/api/data/accounting?view=demo&job=${job.id}`,
      headers: as("admin"),
      query: { view: "demo", job: job.id },
    });
    const html = renderAccountingPage({
      tab: "jobs",
      approvalProcess: true,
      job: opened.body.job,
    });
    assert.match(html, /manager-approval\.pdf/);
    assert.match(html, /data-dispute-attachment=/);

    const download = await attachment({
      method: "GET",
      headers: as("books"),
      url: `/api/data/dispute-attachment?id=${id}`,
      query: { id },
    });
    assert.equal(download.status, 200);
    assert.equal(Buffer.from(download.bytes).includes(Buffer.from("%PDF")), true);
    assert.match(download.headers["Content-Disposition"], /manager-approval\.pdf/);

    const adminDownload = await attachment({
      method: "GET",
      headers: as("admin"),
      url: `/api/data/dispute-attachment?id=${id}`,
      query: { id },
    });
    assert.equal(adminDownload.status, 200);

    const ownerDownload = await attachment({
      method: "GET",
      headers: as("lead"),
      url: `/api/data/dispute-attachment?id=${id}`,
      query: { id },
    });
    assert.equal(ownerDownload.status, 200);

    const stranger = await attachment({
      method: "GET",
      headers: as("ada"),
      url: `/api/data/dispute-attachment?id=${id}`,
      query: { id },
    });
    assert.equal(stranger.status, 403);

    const anonymous = await attachment({
      method: "GET",
      headers: {},
      url: `/api/data/dispute-attachment?id=${id}`,
      query: { id },
    });
    assert.equal(anonymous.status, 401);

    const hidden = await dashboard({
      method: "GET",
      headers: as("ada"),
      url: "/api/data/dashboard?company=SWT",
    });
    assert.equal(hidden.body.commission.status, "hidden");
  });

  test("accounting HTML lists dispute attachments next to the workflow", () => {
    const job = baselineBreakdown({
      company: "SWT",
      rep: "Jenny",
      year: "2026",
      tab: "SWT 2026",
      job_no: "WT-00001",
      client: "Demo Shop",
      zoho: "WT-00001",
      date_sold: "2026-12-01",
      job_total: 10000,
      total_comm: 500,
      admin_approved: false,
    });
    job.workflow = {
      validator: "Pending admin approval",
      mikeEmail: "not_needed",
      sentToRepAt: "2026-12-22T00:00:00.000Z",
      stage: "disputed",
      adminApproved: false,
      rep: {
        decision: "dispute",
        at: "2026-12-22T01:00:00.000Z",
        note: "See email",
        attachments: [{ id: "file-1", filename: "manager-approval.pdf", contentType: "application/pdf", size: 20 }],
      },
    };
    const html = renderAccountingPage({ tab: "jobs", approvalProcess: true, job });
    assert.match(html, /manager-approval\.pdf/);
    assert.match(html, /data-dispute-attachment="file-1"/);
  });
});
