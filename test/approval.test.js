import assert from "node:assert/strict";
import test from "node:test";
import { runWithEnv } from "../api/lib/env.js";
import { readApprovals, resetMemoryStore, writeApprovals } from "../api/lib/store.js";
import {
  attachApprovalResponses,
  clearDemoResponses,
  notifyApprovalDecision,
  recordApproval,
  splitAgreedApprovals,
} from "../src/approval.js";
import { commissionView, prepareCommissionSnapshot } from "../src/approved-commissions.js";
import { approvalCommissionLines, approvalPageAfterRemoval, omitQueuedPending, renderApprovalSection, renderCommissionMath } from "../src/commission-page.js";
import { mathFromCalculator, sheetMath } from "../src/commission-math.js";
import { demoCalculatorJob } from "../src/demo-lines.js";

test("the accounting notifier does not send email", async () => {
  const result = await notifyApprovalDecision({
    rep: "Jenny",
    decision: "dispute",
    company: "SWT",
    quote: "J-1",
    attachments: [{ id: "att-1", filename: "manager.pdf", contentType: "application/pdf", size: 12 }],
  });
  assert.equal(result.sent, false);
  assert.equal(result.email.attachments[0].url.includes("/api/data/dispute-attachment?id=att-1"), true);
  assert.match(result.email.text, /manager\.pdf/);
});

test("a response replaces the previous one for that quote and demo reset clears only demo rows", () => {
  const first = recordApproval(null, {
    rep: "Jenny",
    company: "SWT",
    quote: "J-1",
    decision: "agree",
    note: "ok",
    at: "2026-12-21T00:00:00.000Z",
    demo: true,
  });
  const second = recordApproval(first, {
    rep: "Jenny",
    company: "SWT",
    quote: "J-1",
    decision: "dispute",
    note: "changed",
    at: "2026-12-21T01:00:00.000Z",
    demo: true,
  });
  const kept = recordApproval(second, {
    rep: "Ada Example",
    company: "SWT",
    quote: "A-1",
    decision: "agree",
    note: "",
    at: "2026-12-21T02:00:00.000Z",
    demo: false,
  });
  assert.equal(kept.responses.length, 2);
  assert.equal(kept.responses.find((row) => row.quote === "J-1").decision, "dispute");
  const cleared = clearDemoResponses(kept, "2026-12-21T03:00:00.000Z");
  assert.deepEqual(cleared.responses.map((row) => row.quote), ["A-1"]);
  const items = attachApprovalResponses(
    [{ company: "SWT", quote: "J-1", jobNo: "J-1", zoho: "" }],
    second,
  );
  assert.equal(items[0].response.decision, "dispute");
  assert.equal(items[0].response.note, "changed");
});

test("approval math keeps charged, list, percent, and over/under off the totals", () => {
  const prepared = prepareCommissionSnapshot({
    reps: [
      {
        rep: "Jenny",
        sheets: [
          {
            company: "swt",
            tab: "SWT 2026",
            headers: ["Client", "Zoho #", "Job #", "Date Sold", "Job Total", "List", "Charged", "Percent", "Over/Under", "Total Comm", "Admin Approved"],
            rows: [["Sample", "Z-9", "J-9", "4/4/2026", 100, 110, 100, 0.05, -10, 5, "FALSE"]],
          },
        ],
      },
    ],
  });
  assert.equal(prepared.ok, true, prepared.errors?.join(" "));
  const view = commissionView(prepared.snapshot, "Jenny", { approval: "demo" });
  const item = view.approval.items[0];
  assert.equal(item.quote, "Z-9");
  assert.equal(item.jobNo, "J-9");
  assert.equal(item.sale, 100);
  assert.equal(item.commission, 5);
  assert.deepEqual(
    item.breakdown.map((line) => [line.label, line.text ?? line.amount]),
    [
      ["List", 110],
      ["Charged", 100],
      ["Over / under", -10],
      ["Percent", "5%"],
      ["Total commission", 5],
    ],
  );
  assert.equal(view.totals.approved, 0);
  assert.equal(view.totals.count || 0, 0);
  assert.equal(view.pending.count, 1);
  const closed = commissionView(prepared.snapshot, "Ada Example", { approval: "closed" });
  assert.deepEqual(closed.approval, { open: false, items: [] });
  assert.equal(closed.pending.count, 0);

  const page = omitQueuedPending(view);
  assert.equal(page.pending.count, 0);
  assert.equal(page.approval.items[0].quote, "Z-9");
});

test("the approve card shows the quote, the math, and the saved response", () => {
  const html = renderApprovalSection(
    {
      open: true,
      items: [
        {
          id: "SWT:J-9",
          company: "SWT",
          quote: "Z-9",
          jobNo: "J-9",
          zoho: "Z-9",
          client: "Sample",
          sale: 100,
          commission: 5,
          breakdown: [
            { label: "List", amount: 110 },
            { label: "Charged", amount: 100 },
            { label: "Over / under", amount: -10 },
            { label: "Percent", text: "5%" },
            { label: "Total commission", amount: 5 },
          ],
          response: { decision: "dispute", note: "check the rate", at: "2026-12-21T00:00:00.000Z" },
        },
      ],
    },
    { reset: true },
  );
  assert.match(html, /id="approve"/);
  assert.match(html, /Approve \(1 waiting\)/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /Quote/);
  assert.match(html, /Z-9/);
  assert.match(html, /Sale amount/);
  assert.match(html, /\$100\.00/);
  assert.match(html, /Total commission/);
  assert.match(html, /Add note/);
  assert.equal(html.includes("Over / under"), false);
  const lined = renderApprovalSection({
    open: true,
    items: [{
      id: "SWT:WT-03725",
      company: "SWT",
      quote: "WT-03725",
      jobNo: "WT-03725",
      zoho: "WT-03725",
      client: "Demo Shop",
      sale: 100,
      commission: 5,
      breakdown: [{ label: "Total commission", amount: 5 }],
      lines: [{ room: "Office", film: "Prestige 70", itemName: "Window Film", description: "Office 36x48 (2)", sqft: 24, price: 336, listPrice: 336, flags: "" }],
      math: {
        company: "SWT",
        source: "demo",
        charged: 1792.46,
        list: 1980.4,
        bulkDiscount: -52.1,
        overUnderPercent: -9.49,
        tierRule: "Under list by less than 10%: rate × list − 0.5 × shortfall.",
        managerApproved: false,
        cardFee: 0,
        rate: 0.15,
        commission: 12,
        lines: [{ room: "Office", film: "Prestige 70", sqft: 24, price: 336, listPrice: 336 }],
      },
    }],
  });
  assert.match(lined, /Show math/);
  assert.match(lined, /Prestige 70/);
  assert.match(lined, /Charged to Client/);
  assert.match(lined, /<dt>List<\/dt>/);
  assert.match(lined, /Difference \(list vs charged\)/);
  assert.equal(lined.includes("data-path"), false);
  const paged = renderApprovalSection({
    open: true,
    items: [1, 2, 3].map((n) => ({
      id: `SWT:D-${n}`,
      company: "SWT",
      quote: `D-${n}`,
      jobNo: `D-${n}`,
      sale: 10,
      commission: 1,
      breakdown: [],
    })),
  }, { page: 1 });
  assert.equal(paged.includes("Previous"), false);
  assert.match(paged, /D-1/);
  assert.match(paged, /D-3/);
  const wide = renderApprovalSection({
    open: true,
    items: [1, 2, 3, 4, 5, 6, 7].map((n) => ({
      id: `SWT:D-${n}`,
      company: "SWT",
      quote: `D-${n}`,
      jobNo: `D-${n}`,
      sale: 10,
      commission: 1,
      breakdown: [],
    })),
  }, { page: 1 });
  assert.match(wide, /7–7 of 7/);
  assert.match(wide, /D-7/);
  assert.equal(wide.includes(">D-1<"), false);
  assert.equal(approvalPageAfterRemoval(1, 6), 0);
  assert.equal(approvalPageAfterRemoval(0, 6), 0);
  assert.deepEqual(approvalCommissionLines({ commission: 5, firstCommission: 5 }), { lines: [], total: 5, once: true });
  assert.equal(approvalCommissionLines({ commission: 9, firstCommission: 4, secondCommission: 5 }).once, false);
  const collapsed = renderApprovalSection({ open: true, items: [{ id: "SWT:D-1", company: "SWT", quote: "D-1", jobNo: "D-1", sale: 10, commission: 1, breakdown: [] }] }, { open: false });
  assert.match(collapsed, /aria-expanded="false"/);
  assert.equal(collapsed.includes("data-approval-decision"), false);
  assert.match(html, /\$5\.00/);
  assert.match(html, /Reset demo/);
  assert.match(html, /data-approval-decision="agree"/);
  assert.match(html, /data-approval-decision="dispute"/);
  assert.match(html, /data-approval-files/);
  assert.match(html, /Attach files/);
  assert.match(html, /optional/);
  assert.equal(html.includes("pay period"), false);
  assert.equal(html.includes("Paid"), false);
  assert.equal(html.includes("Scheduled"), false);

  const empty = renderApprovalSection({ open: false, items: [] });
  assert.match(empty, /You're all caught up/);
  assert.match(empty, /Approve \(0 waiting\)/);
  assert.equal(empty.includes("Reset demo"), false);
  assert.equal(renderApprovalSection(null), "");
});

test("commission math names the SWT tier and SSG sheet numbers", () => {
  const demo = demoCalculatorJob({ company: "SWT", rep: "Jenny", zoho: "WT-03725", job_no: "WT-03725" });
  const math = mathFromCalculator({
    company: "SWT",
    rep: "Jenny",
    zoho: "WT-03725",
    job_no: "WT-03725",
    job_total: 179246,
    total_comm: 0,
    validated: true,
  }, demo);
  assert.equal(math.lines[0].film, "Prestige 70");
  assert.equal(math.charged, 1792.46);
  assert.match(math.tierRule, /rate/);
  const html = renderCommissionMath(math);
  assert.match(html, /Charged to Client/);
  assert.match(html, /Film Total/);
  assert.match(html, /Prestige 70/);
  assert.match(html, /Zoho quote/);
  assert.equal(html.includes("Quote check"), false);
  assert.equal(html.includes("Sheet vs"), false);
  assert.equal(html.includes("Needs check"), false);
  assert.equal(html.includes("before sending to rep"), false);
  assert.equal(html.includes("Dana"), false);
  assert.equal(html.includes("Amy"), false);
  assert.equal(html.includes("Blake"), false);
  const ssg = renderCommissionMath(sheetMath({ company: "SSG", job_total: 10000, total_comm: 1500, percent: "15%" }));
  assert.match(ssg, /Sale/);
  assert.match(ssg, /15%/);
  assert.match(ssg, /\$15\.00/);
  assert.equal(ssg.includes("Charged (pre-fee)"), false);
});

test("answered cards leave the queue and stay stored for accounting", () => {
  const split = splitAgreedApprovals([
    { jobNo: "D-2", response: { decision: "agree" } },
    { jobNo: "D-3", response: { decision: "dispute" } },
    { jobNo: "D-4" },
  ]);
  assert.deepEqual(split.waiting.map((item) => item.jobNo), ["D-4"]);
  assert.deepEqual(split.agreed.map((item) => item.jobNo), ["D-2", "D-3"]);
  const hidden = omitQueuedPending({
    approval: {
      open: true,
      items: split.waiting.map((item) => ({ company: "SWT", jobNo: item.jobNo })),
      answered: split.agreed.map((item) => ({ company: "SWT", jobNo: item.jobNo })),
    },
    pending: { count: 3, totalComm: 3, jobTotal: 3, rows: [
      { company: "SWT", jobNo: "D-2", totalComm: 1, jobTotal: 1 },
      { company: "SWT", jobNo: "D-3", totalComm: 1, jobTotal: 1 },
      { company: "SWT", jobNo: "D-4", totalComm: 1, jobTotal: 1 },
    ] },
  });
  assert.equal(hidden.pending.count, 0);
});

test("approval responses round-trip through R2", async () => {
  const previous = process.env.DATA_STORE;
  delete process.env.DATA_STORE;
  try {
    const objects = new Map();
    const bucket = {
      async get(key) {
        if (!objects.has(key)) return null;
        return { text: async () => objects.get(key) };
      },
      async put(key, value) {
        objects.set(key, String(value));
      },
    };
    const saved = recordApproval(null, {
      rep: "Jenny",
      company: "SWT",
      quote: "J-9",
      decision: "agree",
      note: "ok",
      at: "2026-12-21T00:00:00.000Z",
      demo: true,
    });
    await runWithEnv({ STORAGE: bucket }, async () => {
      await writeApprovals(saved);
      assert.deepEqual(await readApprovals(), saved);
    });
    assert.equal(objects.has("sgc/approval-responses.json"), true);
    assert.equal(JSON.parse(objects.get("sgc/approval-responses.json")).responses[0].quote, "J-9");
  } finally {
    if (previous === undefined) delete process.env.DATA_STORE;
    else process.env.DATA_STORE = previous;
    resetMemoryStore();
  }
});
