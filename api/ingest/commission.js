import { bearerStatus } from "../../src/auth.js";
import {
  mergeCommissionSnapshots,
  prepareCommissionSnapshot,
  repNamesFromSnapshot,
} from "../../src/approved-commissions.js";
import { getEnv } from "../lib/env.js";
import { header, readJson, vercel } from "../lib/http.js";
import { readCommission, readSnapshot, storageMode, writeCommission } from "../lib/store.js";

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
  let knownReps = [];
  let existing = null;
  try {
    knownReps = repNamesFromSnapshot(await readSnapshot());
    existing = await readCommission();
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Commission data could not be saved." } };
  }
  const prepared = prepareCommissionSnapshot(body, { knownReps });
  if (!prepared.ok) return { status: 400, body: { error: "Upload was rejected.", errors: prepared.errors } };
  const merged = mergeCommissionSnapshots(existing, prepared.snapshot);

  try {
    await writeCommission(merged);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Commission data could not be saved." } };
  }
  return {
    status: 200,
    body: {
      ok: true,
      replaced_at: merged.updated_at,
      counts: { ...prepared.counts, stored_reps: merged.reps.length },
    },
  };
}

export default vercel(handle);
