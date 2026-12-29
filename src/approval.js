/**
 * Rep agree / dispute responses for commissions that are waiting on approval.
 * Responses live in the dashboard store. Email to accounting is a later stage:
 * notifyApprovalDecision is the only hook that will send it.
 */
import { isJennyName } from "./approved-commissions.js";
import { approvalEmailPayload, publicAttachments } from "./dispute-attachments.js";

const MAX_NOTE = 1000;
const MAX_QUOTE = 80;
const MAX_RESPONSES = 2000;

function clip(value, max) {
  return String(value ?? "").replace(/\u00a0/g, " ").trim().slice(0, max);
}

export function responseKey(record) {
  return [clip(record?.rep, 120).toLowerCase(), clip(record?.company, 8).toUpperCase(), clip(record?.quote, MAX_QUOTE)].join("|");
}

export function findQueueItem(items, body) {
  const company = clip(body?.company, 8).toUpperCase();
  const keys = [body?.jobNo, body?.quote, body?.zoho].map((value) => clip(value, MAX_QUOTE)).filter(Boolean);
  if (!keys.length) return null;
  return (items || []).find((item) => {
    if (company && item?.company !== company) return false;
    return keys.some((key) => key === item.jobNo || key === item.zoho || key === item.quote || key === item.id);
  }) || null;
}

export function prepareApprovalRecord(item, { decision, note, at, rep, attachments } = {}) {
  if (decision !== "agree" && decision !== "dispute") return { error: "Choose agree or dispute." };
  const quote = clip(item?.jobNo || item?.zoho || item?.quote, MAX_QUOTE);
  const company = item?.company === "SSG" ? "SSG" : item?.company === "SWT" ? "SWT" : "";
  if (!quote || !company) return { error: "That commission is not waiting for your approval." };
  const files = decision === "dispute" ? publicAttachments(attachments) : [];
  return {
    record: {
      rep: clip(rep, 120) || "Jenny",
      company,
      quote,
      decision,
      note: clip(note, MAX_NOTE),
      at: clip(at, 40),
      demo: true,
      attachments: files,
    },
  };
}

export function recordApproval(store, record) {
  const key = responseKey(record);
  const kept = (Array.isArray(store?.responses) ? store.responses : []).filter((row) => responseKey(row) !== key);
  kept.push(record);
  return {
    version: 1,
    updated_at: record.at || new Date().toISOString(),
    responses: kept.slice(-MAX_RESPONSES),
    sends: Array.isArray(store?.sends) ? store.sends : [],
    adminMarks: Array.isArray(store?.adminMarks) ? store.adminMarks : [],
  };
}

export function clearDemoResponses(store, at) {
  const responses = (Array.isArray(store?.responses) ? store.responses : []).filter(
    (row) => row?.demo !== true && !isJennyName(row?.rep),
  );
  const sends = (Array.isArray(store?.sends) ? store.sends : []).filter(
    (row) => row?.demo !== true && !isJennyName(row?.rep),
  );
  const adminMarks = (Array.isArray(store?.adminMarks) ? store.adminMarks : []).filter(
    (row) => row?.demo !== true && !isJennyName(row?.rep),
  );
  return {
    version: 1,
    updated_at: clip(at, 40) || new Date().toISOString(),
    responses,
    sends,
    adminMarks,
  };
}

export function recordAdminMark(store, record) {
  const key = responseKey(record);
  const kept = (Array.isArray(store?.adminMarks) ? store.adminMarks : []).filter((row) => responseKey(row) !== key);
  kept.push(record);
  return {
    version: 1,
    updated_at: record.markedAt || new Date().toISOString(),
    responses: Array.isArray(store?.responses) ? store.responses : [],
    sends: Array.isArray(store?.sends) ? store.sends : [],
    adminMarks: kept.slice(-MAX_RESPONSES),
  };
}

export function latestAdminMark(item, store) {
  const marks = Array.isArray(store?.adminMarks) ? store.adminMarks : [];
  return [...marks].reverse().find((row) => sameQuote(item, row)) || null;
}

function sameQuote(item, row) {
  if (!row) return false;
  if (row.company && item.company && row.company !== item.company) return false;
  const quote = clip(row.quote, MAX_QUOTE);
  if (!quote) return false;
  return quote === item.jobNo || quote === item.zoho || quote === item.quote || quote === item.id;
}

function sameItem(item, row) {
  if (!row || (row.decision !== "agree" && row.decision !== "dispute")) return false;
  return sameQuote(item, row);
}

export function sendKey(record) {
  return responseKey(record);
}

export function recordSend(store, record) {
  const key = sendKey(record);
  const kept = (Array.isArray(store?.sends) ? store.sends : []).filter((row) => sendKey(row) !== key);
  kept.push(record);
  return {
    version: 1,
    updated_at: record.sentAt || new Date().toISOString(),
    responses: Array.isArray(store?.responses) ? store.responses : [],
    sends: kept.slice(-MAX_RESPONSES),
    adminMarks: Array.isArray(store?.adminMarks) ? store.adminMarks : [],
  };
}

export function latestSend(item, store) {
  const sends = Array.isArray(store?.sends) ? store.sends : [];
  return [...sends].reverse().find((row) => sameQuote(item, row)) || null;
}

export function sendIsCurrent(item, store, edit = null) {
  const send = latestSend(item, store);
  if (send?.sentAt) return send;
  if (edit?.sentToRepAt) return { sentAt: edit.sentToRepAt, sentBy: edit.updated_by || "", quote: item.quote || item.jobNo || "" };
  return null;
}

/** A rep sees an item only after accounting sent it, and only until a response newer than that send. */
export function approvalWaitingOnRep(item, store, edit = null) {
  const send = sendIsCurrent(item, store, edit);
  if (!send) return false;
  const responseAt = item?.response?.at || "";
  if ((item?.response?.decision === "agree" || item?.response?.decision === "dispute") && responseAt >= send.sentAt) return false;
  return true;
}

export function approvalSentToRep(item, store, edit = null) {
  return Boolean(sendIsCurrent(item, store, edit));
}

/** Answered cards leave the Approve queue. The stored decision stays for accounting. */
export function splitAnsweredApprovals(items) {
  const waiting = [];
  const answered = [];
  for (const item of items || []) {
    if (item?.response?.decision === "agree" || item?.response?.decision === "dispute") answered.push(item);
    else waiting.push(item);
  }
  return { waiting, answered };
}

export function splitAgreedApprovals(items) {
  const split = splitAnsweredApprovals(items);
  return { waiting: split.waiting, agreed: split.answered };
}

export function attachApprovalResponses(items, store) {
  const responses = Array.isArray(store?.responses) ? store.responses : [];
  return (items || []).map((item) => {
    const hit = [...responses].reverse().find((row) => sameItem(item, row));
    if (!hit) return item;
    return {
      ...item,
      response: {
        decision: hit.decision,
        note: clip(hit.note, MAX_NOTE),
        at: clip(hit.at, 40),
        attachments: publicAttachments(hit.attachments),
      },
    };
  });
}

/**
 * Later stage: email accounting for a dispute, or for a $0 / nonsensical commission.
 * An agree does not email accounting. This stays a no-op until that mailer is added.
 * The prepared email includes authenticated attachment download links.
 */
export async function notifyApprovalDecision(record) {
  return { sent: false, email: approvalEmailPayload(record) };
}
