import { readFile } from "node:fs/promises";
import { join } from "node:path";

const dir = process.argv[2] || process.env.DATA_DIR;
const token = process.env.DATA_INGEST_TOKEN;
const rawUrl = process.env.DATA_INGEST_URL;

if (!dir || !token || !rawUrl) {
  console.error("Usage: DATA_INGEST_URL=https://<host> DATA_INGEST_TOKEN=... node scripts/push-history.mjs <folder>");
  console.error("The folder must contain swt_history.json, ssg_history.json, and shi_history.json.");
  console.error('Each file is { "generated_at": "...", "jobs": [ ... ] } with sheet tabs of 2024 or earlier.');
  process.exit(1);
}

const endpoint = new URL(rawUrl);
endpoint.pathname = "/api/ingest/data";
endpoint.hash = "";

const files = [
  ["swt", "swt_history.json"],
  ["ssg", "ssg_history.json"],
  ["shi", "shi_history.json"],
];

function jobsOf(file, name) {
  if (Array.isArray(file)) return { generated_at: null, jobs: file };
  if (file && typeof file === "object" && Array.isArray(file.jobs)) {
    return { generated_at: file.generated_at ?? null, jobs: file.jobs };
  }
  throw new Error(`${name} must be a JSON object with a jobs array.`);
}

for (const [company, name] of files) {
  let parsed;
  try {
    parsed = JSON.parse(await readFile(join(dir, name), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      console.error(`Missing ${name} in ${dir}`);
      process.exit(1);
    }
    throw error;
  }
  const file = jobsOf(parsed, name);
  const url = new URL(endpoint);
  url.search = `scope=history&company=${company}`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      scope: "history",
      company,
      generated_at: file.generated_at,
      jobs: file.jobs,
    }),
  });
  const text = await response.text();
  console.log(`${response.status} ${url.pathname}?${url.searchParams.toString()} ${name}`);
  console.log(text);
  if (!response.ok) process.exit(1);
}
