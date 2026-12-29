import assert from "node:assert/strict";
import test from "node:test";
import {
  approvalDecisionFrom,
  approvalFileError,
  approvalNote,
  beginApprovalSend,
  describeApprovalFiles,
  failApprovalSend,
} from "../src/approval-client.js";
import { approvalPageAfterRemoval } from "../src/commission-page.js";
import { attachApprovalResponses, recordApproval, splitAnsweredApprovals } from "../src/approval.js";

function fakeCard({ note = "" } = {}) {
  const agree = { dataset: { approvalDecision: "agree" }, disabled: false, textContent: "Agree" };
  const dispute = { dataset: { approvalDecision: "dispute" }, disabled: false, textContent: "Dispute" };
  const error = { hidden: true, textContent: "" };
  const retry = { hidden: true };
  const textarea = { value: note };
  const nodes = {
    "[data-approval-decision]": [agree, dispute],
    "[data-approval-error]": error,
    "[data-approval-retry]": retry,
    "[data-approval-note]": textarea,
  };
  return {
    dataset: { sending: "", retryDecision: "" },
    agree,
    dispute,
    error,
    retry,
    textarea,
    querySelector(selector) {
      const hit = nodes[selector];
      return Array.isArray(hit) ? hit[0] : hit;
    },
    querySelectorAll(selector) {
      const hit = nodes[selector];
      return Array.isArray(hit) ? hit : hit ? [hit] : [];
    },
  };
}

test("a second Agree or Dispute click is ignored while the first save is sending", () => {
  const card = fakeCard();
  assert.equal(beginApprovalSend(card), true);
  assert.equal(card.agree.disabled, true);
  assert.equal(card.dispute.disabled, true);
  assert.equal(card.agree.textContent, "Sending...");
  assert.equal(card.dispute.textContent, "Sending...");
  assert.equal(beginApprovalSend(card), false);
});

test("a failed save keeps the note and offers retry", () => {
  const card = fakeCard({ note: "Rate looks low" });
  assert.equal(beginApprovalSend(card), true);
  failApprovalSend(card, "dispute", "Could not save that response.");
  assert.equal(card.dataset.sending, "");
  assert.equal(card.agree.disabled, false);
  assert.equal(card.dispute.textContent, "Dispute");
  assert.equal(card.error.hidden, false);
  assert.equal(card.error.textContent, "Could not save that response.");
  assert.equal(card.retry.hidden, false);
  assert.equal(approvalNote(card), "Rate looks low");
  assert.equal(approvalDecisionFrom({ dataset: {} }, card), "dispute");
  assert.equal(beginApprovalSend(card), true);
  assert.equal(describeApprovalFiles([{ name: "manager.pdf" }]), "manager.pdf");
  assert.equal(approvalFileError([{ name: "a.pdf", size: 12 }]), "");
  assert.equal(approvalFileError(Array.from({ length: 6 }, (_, index) => ({ name: `${index}.pdf`, size: 12 }))), "Attach up to 5 files.");
});

test("answering the last card on a page moves back instead of showing an empty page", () => {
  assert.equal(approvalPageAfterRemoval(1, 6), 0);
  assert.equal(approvalPageAfterRemoval(1, 7), 1);
  assert.equal(approvalPageAfterRemoval(0, 0), 0);
});

test("a saved agree or dispute stays gone after the dashboard is read again", () => {
  const stored = recordApproval(null, {
    rep: "Jenny",
    company: "SWT",
    quote: "WT-03728",
    decision: "dispute",
    note: "Check the rate",
    at: "2026-12-22T16:00:00.000Z",
    demo: true,
  });
  const attached = attachApprovalResponses(
    [
      { company: "SWT", jobNo: "WT-03728", quote: "WT-03728", id: "SWT:WT-03728" },
      { company: "SWT", jobNo: "WT-03727", quote: "WT-03727", id: "SWT:WT-03727" },
    ],
    stored,
  );
  const split = splitAnsweredApprovals(attached);
  assert.deepEqual(split.waiting.map((item) => item.jobNo), ["WT-03727"]);
  assert.equal(split.answered[0].response.decision, "dispute");
  assert.equal(split.answered[0].response.note, "Check the rate");
  assert.equal(stored.responses[0].rep, "Jenny");
  assert.equal(stored.responses[0].at, "2026-12-22T16:00:00.000Z");
});
