import assert from "node:assert/strict";
import test from "node:test";
import { runWithEnv } from "../api/lib/env.js";
import { readApprovals, resetMemoryStore, writeApprovals } from "../api/lib/store.js";
import {
  attachApprovalResponses,
  clearDemoResponses,
  notifyApprovalDecision,
  recordApproval,
} from "../src/approval.js";
import { commissionView, prepareCommissionSnapshot } from "../src/approved-commissions.js";
import { omitQueuedPending, renderApprovalSection } from "../src/commission-page.js";

test("the accounting notifier does not send email", async () => {
  assert.deepEqual(await notifyApprovalDecision({ rep: "Jenny", decision: "agree", quote: "J-1" }), { sent: false });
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
  assert.match(html, /Quote/);
  assert.match(html, /Z-9/);
  assert.match(html, /Sale amount/);
  assert.match(html, /\$100\.00/);
  assert.match(html, /Commission/);
  assert.match(html, /Over \/ under/);
  assert.match(html, /-\$10\.00/);
  assert.match(html, /5%/);
  assert.match(html, /You disputed/);
  assert.match(html, /check the rate/);
  assert.match(html, /Reset demo/);
  assert.match(html, /data-approval-decision="agree"/);
  assert.match(html, /data-approval-decision="dispute"/);
  assert.match(html, /optional/);
  assert.equal(html.includes("pay period"), false);
  assert.equal(html.includes("Paid"), false);
  assert.equal(html.includes("Scheduled"), false);

  const empty = renderApprovalSection({ open: false, items: [] });
  assert.match(empty, /Nothing waiting for your approval/);
  assert.equal(empty.includes("Reset demo"), false);
  assert.equal(renderApprovalSection(null), "");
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
