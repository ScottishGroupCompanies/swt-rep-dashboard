import { bearerStatus } from "../../src/auth.js";
import { prepareHistory, prepareSnapshot } from "../../src/sales.js";
import { getEnv } from "../lib/env.js";
import { header, queryOf, readJson, vercel } from "../lib/http.js";
import { storageMode, writeHistory, writeSnapshot } from "../lib/store.js";

export const config = {
  api: { bodyParser: { sizeLimit: "4mb" } },
};

export async function handle(req) {
  if (req.method !== "POST") return { status: 405, body: { error: "Method not allowed." } };
  const auth = bearerStatus(header(req, "authorization"), getEnv("DATA_INGEST_TOKEN"));
  if (auth) {
    return { status: auth, body: { error: auth === 503 ? "Ingest is not configured." : "Unauthorized." } };
  }
  const length = Number(header(req, "content-length") || 0);
  if (length > 4_500_000) return { status: 413, body: { error: "Upload is too large." } };

  if (storageMode() === "unconfigured") return { status: 503, body: { error: "Storage is not configured." } };

  const query = queryOf(req);
  const body = await readJson(req);
  const scope = String(query.scope || body?.scope || "").trim().toLowerCase();
  if (scope === "history") return saveHistory(query, body);

  const prepared = prepareSnapshot(body);
  if (!prepared.ok) return { status: 400, body: { error: "Upload was rejected.", errors: prepared.errors } };

  try {
    await writeSnapshot(prepared.snapshot);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    return { status: 502, body: { error: "Sales data could not be saved." } };
  }
  return {
    status: 200,
    body: { ok: true, replaced_at: prepared.snapshot.updated_at, counts: prepared.counts },
  };
}

async function saveHistory(query, body) {
  const requested = String(query.company || body?.company || "").trim().toLowerCase();
  const other = String(body?.company || "").trim().toLowerCase();
  if (query.company && body?.company && requested !== other) {
    return { status: 400, body: { error: "company does not match." } };
  }
  const prepared = prepareHistory(body, requested);
  if (!prepared.ok) return { status: 400, body: { error: "Upload was rejected.", errors: prepared.errors } };
  try {
    await writeHistory(requested, prepared.history);
  } catch (error) {
    if (error.code === "UNCONFIGURED") return { status: 503, body: { error: "Storage is not configured." } };
    if (error.code === "BAD_COMPANY") return { status: 400, body: { error: "company must be swt, ssg, or shi." } };
    return { status: 502, body: { error: "Sales data could not be saved." } };
  }
  return {
    status: 200,
    body: {
      ok: true,
      scope: "history",
      company: requested,
      replaced_at: prepared.history.updated_at,
      counts: prepared.counts,
    },
  };
}

export default vercel(handle);
