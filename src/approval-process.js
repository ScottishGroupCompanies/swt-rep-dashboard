/**
 * Commission approval stays off until this instant.
 * Change this one timestamp to move the start. America/Denver midnight on Jan 1, 2027 is UTC-7.
 */
export const APPROVAL_PROCESS_START = "2027-01-01T00:00:00-07:00";
/** Commission views stay hidden for individual reps until this instant. Admins and accounting-only users can see accounting now. */
export const COMMISSION_VIEW_START = APPROVAL_PROCESS_START;

function started(startAt, now) {
  const start = Date.parse(startAt);
  const at = now instanceof Date ? now.getTime() : Date.parse(now);
  return Number.isFinite(start) && Number.isFinite(at) && at >= start;
}

export function approvalProcessOpen(now = new Date()) {
  return started(APPROVAL_PROCESS_START, now);
}

export function commissionViewOpen(now = new Date()) {
  return started(COMMISSION_VIEW_START, now);
}

function jennyViewer(viewer) {
  const names = [viewer?.rep, viewer?.demoRep, viewer?.name];
  return names.some((name) => String(name || "").trim().toLowerCase() === "jenny");
}

/** Admins, accounting-only users, and Jenny can open commission and accounting views. Other reps wait until COMMISSION_VIEW_START. */
export function commissionViewAllowed(viewer, now = new Date()) {
  if (commissionViewOpen(now)) return true;
  if (viewer?.role === "admin" || viewer?.role === "accounting") return true;
  return jennyViewer(viewer);
}

/** Jenny's admin demo can preview the approval flow while it is off for everyone else. */
export function approvalProcessAllowed(viewer, view, now = new Date()) {
  if (approvalProcessOpen(now)) return true;
  const demo = String(view || "") === "demo";
  return viewer?.role === "admin" && String(viewer?.demoRep || "").trim().toLowerCase() === "jenny" && demo;
}
