import { JENNY_REP, commissionView, isJennyName } from "../../src/approved-commissions.js";
import {
  approvalWaitingOnRep,
  attachApprovalResponses,
  findQueueItem,
} from "../../src/approval.js";
import {
  decodeAttachmentData,
  publicAttachment,
  sameAttachmentOwner,
  validateAttachment,
} from "../../src/dispute-attachments.js";
import { approvalProcessAllowed } from "../../src/approval-process.js";
import { queryOf, readJson, vercel } from "../lib/http.js";
import { rejectViewer, resolveViewer } from "../lib/session.js";
import {
  readAccountingEdits,
  readApprovals,
  readAttachment,
  readCommission,
  storageMode,
  writeAttachment,
} from "../lib/store.js";

function viewOf(query, body) {
  if (query.view) return String(query.view);
  return typeof body?.view === "string" ? body.view : "";
}

function jennyQueue(viewer, view) {
  if (viewer.demoRep && isJennyName(viewer.demoRep) && view === "demo") return true;
  return viewer.role === "rep" && isJennyName(viewer.rep);
}

function newId() {
  return crypto.randomUUID();
}

async function waitingItem(viewer, view, body) {
  const store = await readCommission();
  const queue = commissionView(store, JENNY_REP, { approval: "demo" }).approval?.items || [];
  const item = findQueueItem(queue, body);
  if (!item) return { error: { status: 404, body: { error: "That commission is not waiting for your approval." } } };
  const approvals = await readApprovals();
  const edits = await readAccountingEdits();
  const [withResponse] = attachApprovalResponses([item], approvals);
  const edit = edits?.jobs?.[`${item.company}:${item.jobNo || item.zoho || ""}`];
  if (!approvalWaitingOnRep(withResponse, approvals, edit)) {
    return { error: { status: 404, body: { error: "That commission is not waiting for your approval." } } };
  }
  return { item };
}

export async function handle(req) {
  const viewer = await resolveViewer(req);
  const rejected = rejectViewer(viewer);
  if (rejected) return rejected;
  if (storageMode() === "unconfigured") return { status: 503, body: { error: "Storage is not configured." } };

  if (req.method === "GET" || req.method === "HEAD") return download(req, viewer);
  if (req.method === "POST") return upload(req, viewer);
  return { status: 405, body: { error: "Method not allowed." } };
}

async function upload(req, viewer) {
  const body = await readJson(req);
  const query = queryOf(req);
  const view = viewOf(query, body);
  if (!approvalProcessAllowed(viewer, view)) {
    return { status: 403, body: { error: "Commission approval is closed until January 1, 2027." } };
  }
  if (!jennyQueue(viewer, view)) {
    return { status: 403, body: { error: "Nothing is waiting for your approval." } };
  }

  let waiting;
  try {
    waiting = await waitingItem(viewer, view, body);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "The attachment could not be saved." } };
  }
  if (waiting.error) return waiting.error;

  const decoded = decodeAttachmentData(body?.data);
  if (decoded.error) return { status: 400, body: { error: decoded.error } };
  const checked = validateAttachment({
    filename: body?.filename,
    contentType: body?.contentType,
    bytes: decoded.bytes,
  });
  if (checked.error) return { status: 400, body: { error: checked.error } };

  const item = waiting.item;
  const meta = {
    id: newId(),
    filename: checked.filename,
    contentType: checked.contentType,
    size: checked.size,
    rep: viewer.name || "Jenny",
    uploadedBy: viewer.name || "",
    company: item.company,
    quote: item.jobNo || item.zoho || item.quote || "",
    jobNo: item.jobNo || "",
    uploadedAt: new Date().toISOString(),
    demo: true,
  };
  try {
    await writeAttachment(meta.id, decoded.bytes, meta);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "The attachment could not be saved." } };
  }
  return { status: 200, body: { ok: true, attachment: publicAttachment(meta) } };
}

async function download(req, viewer) {
  const id = String(queryOf(req).id || "").trim();
  if (!id) return { status: 400, body: { error: "Choose an attachment." } };
  let stored;
  try {
    stored = await readAttachment(id);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "The attachment could not be read." } };
  }
  if (!stored?.bytes || !stored.meta) return { status: 404, body: { error: "That attachment was not found." } };
  if (!sameAttachmentOwner(viewer, stored.meta)) {
    return { status: 403, body: { error: "You cannot open that attachment." } };
  }
  const filename = stored.meta.filename || "attachment";
  return {
    status: 200,
    bytes: stored.bytes,
    headers: {
      "Content-Type": stored.meta.contentType || "application/octet-stream",
      "Content-Disposition": `attachment; filename="${filename.replace(/"/g, "")}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  };
}

export default vercel(handle);
