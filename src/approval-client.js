/** Client helpers for the Approve waiting list. The dashboard owns fetch and render. */

export function approvalDecisionFrom(button, card) {
  const decision = button?.dataset?.approvalDecision || card?.dataset?.retryDecision || "";
  return decision === "agree" || decision === "dispute" ? decision : "";
}

function decisionButtons(card) {
  return [...(card?.querySelectorAll?.("[data-approval-decision]") || [])];
}

export function beginApprovalSend(card) {
  if (!card || card.dataset.sending === "yes") return false;
  card.dataset.sending = "yes";
  const error = card.querySelector("[data-approval-error]");
  const retry = card.querySelector("[data-approval-retry]");
  if (error) error.hidden = true;
  if (retry) retry.hidden = true;
  for (const item of decisionButtons(card)) {
    item.disabled = true;
    item.textContent = "Sending...";
  }
  return true;
}

export function failApprovalSend(card, decision, message) {
  if (!card) return;
  card.dataset.sending = "";
  card.dataset.retryDecision = decision;
  for (const item of decisionButtons(card)) {
    item.disabled = false;
    item.textContent = item.dataset.approvalDecision === "dispute" ? "Dispute" : "Agree";
  }
  const error = card.querySelector("[data-approval-error]");
  const retry = card.querySelector("[data-approval-retry]");
  if (error) {
    error.hidden = false;
    error.textContent = message || "Could not save that response.";
  }
  if (retry) retry.hidden = false;
}

export function approvalNote(card) {
  return card?.querySelector?.("[data-approval-note]")?.value || "";
}
