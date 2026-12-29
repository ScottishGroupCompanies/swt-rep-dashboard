import { JENNY_REP, commissionView, isJennyName } from "../../src/approved-commissions.js";
import {
  approvalWaitingOnRep,
  attachApprovalResponses,
  clearDemoResponses,
  findQueueItem,
  notifyApprovalDecision,
  prepareApprovalRecord,
  recordApproval,
} from "../../src/approval.js";
import { readAccountingEdits } from "../lib/store.js";
import { queryOf, readJson, vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";
import { deleteDemoAttachments, readApprovals, readAttachment, readCommission, storageMode, writeApprovals } from "../lib/store.js";
import { approvalProcessAllowed } from "../../src/approval-process.js";
import { attachmentMatchesDispute, MAX_ATTACHMENTS_PER_DISPUTE, publicAttachment } from "../../src/dispute-attachments.js";

function viewOf(query, body) {
  if (query.view) return String(query.view);
  return typeof body?.view === "string" ? body.view : "";
}

function jennyQueue(viewer, view) {
  if (viewer.demoRep && isJennyName(viewer.demoRep) && view === "demo") return true;
  return viewer.role === "rep" && isJennyName(viewer.rep);
}

export async function handle(req) {
  if (req.method !== "POST") return { status: 405, body: { error: "Method not allowed." } };
  const viewer = await resolveViewer(req);
  const rejected = rejectViewer(viewer);
  if (rejected) return rejected;
  if (storageMode() === "unconfigured") return { status: 503, body: { error: "Storage is not configured." } };

  const body = await readJson(req);
  const view = viewOf(queryOf(req), body);
  const now = new Date().toISOString();
  if (body?.action !== "reset-demo" && !approvalProcessAllowed(viewer, view)) {
    return { status: 403, body: { error: "Commission approval is closed until January 1, 2027." } };
  }

  if (body?.action === "reset-demo") {
    if (viewer.role !== "admin" || !isJennyName(viewer.demoRep)) {
      return { status: 403, body: { error: "Demo reset is admin only." } };
    }
    let existing = null;
    try {
      existing = await readApprovals();
    } catch (error) {
      if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
      return { status: 502, body: { error: "The demo responses could not be reset." } };
    }
    try {
      await writeApprovals(clearDemoResponses(existing, now));
      await deleteDemoAttachments();
    } catch (error) {
      if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
      return { status: 502, body: { error: "The demo responses could not be reset." } };
    }
    return { status: 200, body: { ok: true } };
  }

  if (!jennyQueue(viewer, view)) {
    return { status: 403, body: { error: "Nothing is waiting for your approval." } };
  }
  if (body?.decision !== "agree" && body?.decision !== "dispute") {
    return { status: 400, body: { error: "Choose agree or dispute." } };
  }

  let store;
  try {
    store = await readCommission();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Commission data could not be read." } };
  }
  const queue = commissionView(store, JENNY_REP, { approval: "demo" }).approval?.items || [];
  const item = findQueueItem(queue, body);
  if (!item) return { status: 404, body: { error: "That commission is not waiting for your approval." } };
  let approvals = null;
  let edits = null;
  try {
    approvals = await readApprovals();
    edits = await readAccountingEdits();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "The response could not be saved." } };
  }
  const [withResponse] = attachApprovalResponses([item], approvals);
  const edit = edits?.jobs?.[`${item.company}:${item.jobNo || item.zoho || ""}`];
  if (!approvalWaitingOnRep(withResponse, approvals, edit)) {
    return { status: 404, body: { error: "That commission is not waiting for your approval." } };
  }
  let attachments = [];
  if (body.decision === "dispute") {
    const requested = Array.isArray(body.attachments) ? body.attachments : [];
    if (requested.length > MAX_ATTACHMENTS_PER_DISPUTE) {
      return { status: 400, body: { error: "Attach up to 5 files." } };
    }
    for (const raw of requested) {
      const id = String(raw?.id || raw || "").trim();
      if (!id) return { status: 400, body: { error: "That attachment was not found." } };
      let stored;
      try {
        stored = await readAttachment(id);
      } catch (error) {
        if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
        return { status: 502, body: { error: "The response could not be saved." } };
      }
      if (!stored?.meta) return { status: 400, body: { error: "That attachment was not found." } };
      if (!attachmentMatchesDispute(stored.meta, { rep: viewer.name, company: item.company, quote: item.jobNo || item.zoho || item.quote, jobNo: item.jobNo })) {
        return { status: 403, body: { error: "That attachment does not belong to this dispute." } };
      }
      attachments.push(publicAttachment(stored.meta));
    }
  }
  const prepared = prepareApprovalRecord(item, { decision: body.decision, note: body.note, at: now, rep: viewer.name, attachments });
  if (prepared.error) return { status: 400, body: { error: prepared.error } };

  let existing = null;
  try {
    existing = await readApprovals();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "The response could not be saved." } };
  }
  try {
    await writeApprovals(recordApproval(existing, prepared.record));
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "The response could not be saved." } };
  }
  if (prepared.record.decision === "dispute") await notifyApprovalDecision(prepared.record);
  return {
    status: 200,
    body: { ok: true, decision: prepared.record.decision, quote: prepared.record.quote, at: prepared.record.at },
  };
}

export default vercel(handle);
