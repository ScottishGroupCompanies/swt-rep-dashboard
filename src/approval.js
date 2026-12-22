/**
 * Rep agree / dispute responses for commissions that are waiting on approval.
 * Responses live in the dashboard store. Email to accounting is a later stage:
 * notifyApprovalDecision is the only hook that will send it.
 */
import { isJennyName } from "./approved-commissions.js";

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

export function prepareApprovalRecord(item, { decision, note, at, rep } = {}) {
  if (decision !== "agree" && decision !== "dispute") return { error: "Choose agree or dispute." };
  const quote = clip(item?.jobNo || item?.zoho || item?.quote, MAX_QUOTE);
  const company = item?.company === "SSG" ? "SSG" : item?.company === "SWT" ? "SWT" : "";
  if (!quote || !company) return { error: "That commission is not waiting for your approval." };
  return {
    record: {
      rep: clip(rep, 120) || "Jenny",
      company,
      quote,
      decision,
      note: clip(note, MAX_NOTE),
      at: clip(at, 40),
      demo: true,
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
  };
}

export function clearDemoResponses(store, at) {
  const responses = (Array.isArray(store?.responses) ? store.responses : []).filter(
    (row) => row?.demo !== true && !isJennyName(row?.rep),
  );
  return {
    version: 1,
    updated_at: clip(at, 40) || new Date().toISOString(),
    responses,
  };
}

function sameItem(item, row) {
  if (!row || (row.decision !== "agree" && row.decision !== "dispute")) return false;
  if (row.company && item.company && row.company !== item.company) return false;
  const quote = clip(row.quote, MAX_QUOTE);
  if (!quote) return false;
  return quote === item.jobNo || quote === item.zoho || quote === item.quote || quote === item.id;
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
      },
    };
  });
}

/**
 * Later stage: email accounting for a dispute, or for a $0 / nonsensical commission.
 * An agree does not email accounting. This stays a no-op until that mailer is added.
 */
export async function notifyApprovalDecision(_record) {
  return { sent: false };
}
