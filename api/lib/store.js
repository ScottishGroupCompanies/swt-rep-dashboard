import { get, put } from "@vercel/blob";

const SALES_PATH = "sgc/sales-snapshot.json";
const COMMISSION_PATH = "sgc/commission.json";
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
  history: { swt: null, ssg: null, shi: null },
};

export function storageMode() {
  if (process.env.DATA_STORE === "memory") return "memory";
  if (process.env.BLOB_READ_WRITE_TOKEN) return "blob";
  return "unconfigured";
}

export function resetMemoryStore() {
  memory.snapshot = null;
  memory.commission = null;
  memory.history = { swt: null, ssg: null, shi: null };
}

function unconfigured() {
  const error = new Error("Storage is not configured");
  error.code = "UNCONFIGURED";
  throw error;
}

async function readBlob(pathname) {
  try {
    const result = await get(pathname, { access: "private", useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const text = await new Response(result.stream).text();
    return JSON.parse(text);
  } catch (error) {
    if (error?.name === "BlobNotFoundError") return null;
    throw error;
  }
}

async function writeBlob(pathname, value) {
  await put(pathname, JSON.stringify(value), {
    access: "private",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });
}

export async function readSnapshot() {
  if (storageMode() === "memory") return memory.snapshot;
  if (storageMode() !== "blob") unconfigured();
  return readBlob(SALES_PATH);
}

export async function writeSnapshot(snapshot) {
  if (storageMode() === "memory") {
    memory.snapshot = snapshot;
    return;
  }
  if (storageMode() !== "blob") unconfigured();
  await writeBlob(SALES_PATH, snapshot);
}

export async function readHistory(company) {
  const key = historyKey(company);
  if (storageMode() === "memory") return memory.history[key];
  if (storageMode() !== "blob") unconfigured();
  return readBlob(historyPath(key));
}

export async function writeHistory(company, history) {
  const key = historyKey(company);
  if (storageMode() === "memory") {
    memory.history[key] = history;
    return;
  }
  if (storageMode() !== "blob") unconfigured();
  await writeBlob(historyPath(key), history);
}

export async function readHistoryAll() {
  const entries = await Promise.all(HISTORY_KEYS.map(async (key) => [key, await readHistory(key)]));
  return Object.fromEntries(entries);
}

export async function readCommission() {
  if (storageMode() === "memory") return memory.commission;
  if (storageMode() !== "blob") unconfigured();
  return readBlob(COMMISSION_PATH);
}

export async function writeCommission(snapshot) {
  if (storageMode() === "memory") {
    memory.commission = snapshot;
    return;
  }
  if (storageMode() !== "blob") unconfigured();
  await writeBlob(COMMISSION_PATH, snapshot);
}

export function memoryCommission() {
  return memory.commission;
}
