import { readFile } from "node:fs/promises";

const file = process.argv[2];
const token = process.env.COMMISSION_INGEST_TOKEN;
const rawUrl = process.env.DATA_INGEST_URL;

if (!file || !token || !rawUrl) {
  console.error("Usage: DATA_INGEST_URL=https://<host> COMMISSION_INGEST_TOKEN=... node scripts/push-commissions.mjs <file.json>");
  process.exit(1);
}

const endpoint = new URL(rawUrl);
if (!endpoint.pathname.replace(/\/$/, "").endsWith("/api/ingest/commission")) {
  endpoint.pathname = "/api/ingest/commission";
  endpoint.search = "";
  endpoint.hash = "";
}

const body = JSON.parse(await readFile(file, "utf8"));
const response = await fetch(endpoint, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(body),
});

const text = await response.text();
console.log(`${response.status} ${endpoint.pathname}`);
console.log(text);
if (!response.ok) process.exit(1);
