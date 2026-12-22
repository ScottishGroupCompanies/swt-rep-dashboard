import { bearerStatus } from "../../src/auth.js";
import { prepareQuoteStatus } from "../../src/quote-status.js";
import { getEnv } from "../lib/env.js";
import { header, readJson, vercel } from "../lib/http.js";
import { storageMode, writeQuoteStatus } from "../lib/store.js";

export const config = {
  api: { bodyParser: { sizeLimit: "4mb" } },
};

export async function handle(req) {
  if (req.method !== "POST") return { status: 405, body: { error: "Method not allowed." } };
  const auth = bearerStatus(header(req, "authorization"), getEnv("COMMISSION_INGEST_TOKEN"));
  if (auth) {
    return { status: auth, body: { error: auth === 503 ? "Ingest is not configured." : "Unauthorized." } };
  }
  const length = Number(header(req, "content-length") || 0);
  if (length > 4_500_000) return { status: 413, body: { error: "Upload is too large." } };
  if (storageMode() === "unconfigured") return { status: 503, body: { error: "Storage is not configured." } };

  const body = await readJson(req);
  const prepared = prepareQuoteStatus(body);
  if (!prepared.ok) return { status: 400, body: { error: "Upload was rejected.", errors: prepared.errors } };

  try {
    await writeQuoteStatus(prepared.snapshot.company, prepared.snapshot);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Quote status could not be saved." } };
  }
  return {
    status: 200,
    body: {
      ok: true,
      company: prepared.snapshot.company,
      replaced_at: prepared.snapshot.updated_at,
      count: prepared.snapshot.quotes.length,
    },
  };
}

export default vercel(handle);
