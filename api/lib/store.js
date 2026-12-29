import { getBinding, getEnv } from "./env.js";

const SALES_PATH = "sgc/sales-snapshot.json";
const COMMISSION_PATH = "sgc/commission.json";
const APPROVAL_PATH = "sgc/approval-responses.json";
const ACCOUNTING_PATH = "sgc/accounting-edits.json";
const QUOTE_MATCH_PATH = "sgc/quote-matches.json";
const ATTACHMENT_PREFIX = "sgc/dispute-attachments/";

function quoteStatusPath(company) {
  const key = String(company || "").trim().toLowerCase();
  if (key !== "swt" && key !== "ssg") {
    const error = new Error("Unknown company");
    error.code = "BAD_COMPANY";
    throw error;
  }
  return `sgc/quote-status-${key}.json`;
}
const HISTORY_KEYS = ["swt", "ssg", "shi"];

export function historyPath(company) {
  return `sgc/sales-history-${historyKey(company)}.json`;
}

function historyKey(company) {
  const key = String(company || "").trim().toLowerCase();
  if (!HISTORY_KEYS.includes(key)) {
    const error = new Error("Unknown company");
    error.code = "BAD_COMPANY";
    throw error;
  }
  return key;
}

const memory = {
  snapshot: null,
  commission: null,
  approvals: null,
  accounting: null,
  quoteMatches: null,
  quoteStatus: { swt: null, ssg: null },
  history: { swt: null, ssg: null, shi: null },
  attachments: new Map(),
};

function r2Bucket() {
  const bucket = getBinding("STORAGE");
  if (!bucket || typeof bucket.get !== "function" || typeof bucket.put !== "function") return null;
  return bucket;
}

export function storageMode() {
  if (getEnv("DATA_STORE") === "memory") return "memory";
  if (r2Bucket()) return "r2";
  return "unconfigured";
}

export function resetMemoryStore() {
  memory.snapshot = null;
  memory.commission = null;
  memory.approvals = null;
  memory.accounting = null;
  memory.quoteMatches = null;
  memory.quoteStatus = { swt: null, ssg: null };
  memory.history = { swt: null, ssg: null, shi: null };
  memory.attachments = new Map();
}

function unconfigured() {
  const error = new Error("Storage is not configured");
  error.code = "UNCONFIGURED";
  throw error;
}

async function readR2(pathname) {
  const object = await r2Bucket().get(pathname);
  if (!object) return null;
  const text = await object.text();
  return JSON.parse(text);
}

async function writeR2(pathname, value) {
  await r2Bucket().put(pathname, JSON.stringify(value), {
    httpMetadata: {
      contentType: "application/json",
      cacheControl: "max-age=60",
    },
  });
}

function attachmentObjectPath(id) {
  return `${ATTACHMENT_PREFIX}${String(id || "").trim()}`;
}

function attachmentMetaObjectPath(id) {
  return `${attachmentObjectPath(id)}.json`;
}

function asBytes(value) {
  if (!value) return new Uint8Array();
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === "string") return new TextEncoder().encode(value);
  return new Uint8Array();
}

export async function writeAttachment(id, bytes, meta) {
  const key = String(id || "").trim();
  if (!key) {
    const error = new Error("Unknown attachment");
    error.code = "BAD_ATTACHMENT";
    throw error;
  }
  const payload = asBytes(bytes);
  const record = { ...(meta || {}), id: key, size: payload.length };
  if (storageMode() === "memory") {
    memory.attachments.set(key, { bytes: payload, meta: record });
    return record;
  }
  if (storageMode() !== "r2") unconfigured();
  await r2Bucket().put(attachmentObjectPath(key), payload, {
    httpMetadata: {
      contentType: record.contentType || "application/octet-stream",
      cacheControl: "private, no-store",
    },
  });
  await writeR2(attachmentMetaObjectPath(key), record);
  return record;
}

export async function readAttachment(id) {
  const key = String(id || "").trim();
  if (!key) return null;
  if (storageMode() === "memory") return memory.attachments.get(key) || null;
  if (storageMode() !== "r2") unconfigured();
  const object = await r2Bucket().get(attachmentObjectPath(key));
  if (!object) return null;
  const bytes = asBytes(await object.arrayBuffer());
  let meta = null;
  try {
    meta = await readR2(attachmentMetaObjectPath(key));
  } catch {
    meta = null;
  }
  if (!meta) {
    meta = {
      id: key,
      filename: "attachment",
      contentType: object.httpMetadata?.contentType || "application/octet-stream",
      size: bytes.length,
    };
  }
  return { bytes, meta };
}

export async function listAttachments() {
  if (storageMode() === "memory") {
    return [...memory.attachments.values()].map((entry) => entry.meta);
  }
  if (storageMode() !== "r2") unconfigured();
  const bucket = r2Bucket();
  if (typeof bucket.list !== "function") return [];
  const listed = await bucket.list({ prefix: ATTACHMENT_PREFIX });
  const metas = [];
  for (const object of listed?.objects || []) {
    const key = String(object?.key || "");
    if (!key.endsWith(".json")) continue;
    const meta = await readR2(key);
    if (meta?.id) metas.push(meta);
  }
  return metas;
}

export async function deleteAttachment(id) {
  const key = String(id || "").trim();
  if (!key) return;
  if (storageMode() === "memory") {
    memory.attachments.delete(key);
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  const bucket = r2Bucket();
  if (typeof bucket.delete === "function") {
    await bucket.delete(attachmentObjectPath(key));
    await bucket.delete(attachmentMetaObjectPath(key));
  }
}

export async function deleteDemoAttachments() {
  const items = await listAttachments();
  for (const item of items) {
    if (item?.demo === true) await deleteAttachment(item.id);
  }
}

export async function readSnapshot() {
  if (storageMode() === "memory") return memory.snapshot;
  if (storageMode() !== "r2") unconfigured();
  return readR2(SALES_PATH);
}

export async function writeSnapshot(snapshot) {
  if (storageMode() === "memory") {
    memory.snapshot = snapshot;
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  await writeR2(SALES_PATH, snapshot);
}

export async function readHistory(company) {
  const key = historyKey(company);
  if (storageMode() === "memory") return memory.history[key];
  if (storageMode() !== "r2") unconfigured();
  return readR2(historyPath(key));
}

export async function writeHistory(company, history) {
  const key = historyKey(company);
  if (storageMode() === "memory") {
    memory.history[key] = history;
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  await writeR2(historyPath(key), history);
}

export async function readHistoryAll() {
  const entries = await Promise.all(HISTORY_KEYS.map(async (key) => [key, await readHistory(key)]));
  return Object.fromEntries(entries);
}

export async function readCommission() {
  if (storageMode() === "memory") return memory.commission;
  if (storageMode() !== "r2") unconfigured();
  return readR2(COMMISSION_PATH);
}

export async function readApprovals() {
  if (storageMode() === "memory") return memory.approvals;
  if (storageMode() !== "r2") unconfigured();
  return readR2(APPROVAL_PATH);
}

export async function writeApprovals(snapshot) {
  if (storageMode() === "memory") {
    memory.approvals = snapshot;
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  await writeR2(APPROVAL_PATH, snapshot);
}

export async function writeCommission(snapshot) {
  if (storageMode() === "memory") {
    memory.commission = snapshot;
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  await writeR2(COMMISSION_PATH, snapshot);
}

export function memoryCommission() {
  return memory.commission;
}

export async function readAccountingEdits() {
  if (storageMode() === "memory") return memory.accounting;
  if (storageMode() !== "r2") unconfigured();
  return readR2(ACCOUNTING_PATH);
}

export async function writeAccountingEdits(snapshot) {
  if (storageMode() === "memory") {
    memory.accounting = snapshot;
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  await writeR2(ACCOUNTING_PATH, snapshot);
}

export async function readQuoteMatches() {
  if (storageMode() === "memory") return memory.quoteMatches;
  if (storageMode() !== "r2") unconfigured();
  return readR2(QUOTE_MATCH_PATH);
}

export async function writeQuoteMatches(snapshot) {
  if (storageMode() === "memory") {
    memory.quoteMatches = snapshot;
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  await writeR2(QUOTE_MATCH_PATH, snapshot);
}

export async function readQuoteStatus(company) {
  const key = String(company || "").trim().toLowerCase();
  quoteStatusPath(company);
  if (storageMode() === "memory") return memory.quoteStatus[key];
  if (storageMode() !== "r2") unconfigured();
  return readR2(quoteStatusPath(company));
}

export async function writeQuoteStatus(company, snapshot) {
  const key = String(company || "").trim().toLowerCase();
  const pathname = quoteStatusPath(company);
  if (storageMode() === "memory") {
    memory.quoteStatus[key] = snapshot;
    return;
  }
  if (storageMode() !== "r2") unconfigured();
  await writeR2(pathname, snapshot);
}
