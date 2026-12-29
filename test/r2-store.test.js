import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { getEnv, runWithEnv } from "../api/lib/env.js";
import {
  memoryCommission,
  readCommission,
  readAttachment,
  readHistory,
  readSnapshot,
  resetMemoryStore,
  storageMode,
  writeAttachment,
  writeCommission,
  writeHistory,
  writeSnapshot,
} from "../api/lib/store.js";

const ENV_KEYS = ["DATA_STORE", "BLOB_READ_WRITE_TOKEN"];

function memoryBucket() {
  const objects = new Map();
  const puts = [];
  return {
    objects,
    puts,
    async get(key) {
      if (!objects.has(key)) return null;
      const value = objects.get(key);
      const bytes = value instanceof Uint8Array ? value : new TextEncoder().encode(String(value));
      return {
        text: async () => (typeof value === "string" ? value : new TextDecoder().decode(bytes)),
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        httpMetadata: { contentType: "application/octet-stream" },
      };
    },
    async put(key, value, options) {
      puts.push({ key, options });
      objects.set(key, value instanceof Uint8Array ? value : String(value));
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix } = {}) {
      return {
        objects: [...objects.keys()].filter((key) => !prefix || key.startsWith(prefix)).map((key) => ({ key })),
      };
    },
  };
}

describe("r2 store", { concurrency: false }, () => {
  let saved;

  beforeEach(() => {
    saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) delete process.env[key];
    resetMemoryStore();
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    resetMemoryStore();
  });

  test("storage is unconfigured until DATA_STORE=memory or an R2 binding is present", async () => {
    assert.equal(storageMode(), "unconfigured");
    await assert.rejects(readSnapshot(), (error) => error.code === "UNCONFIGURED");
    await assert.rejects(readCommission(), (error) => error.code === "UNCONFIGURED");
    await assert.rejects(readHistory("swt"), (error) => error.code === "UNCONFIGURED");
  });

  test("an unknown history company is rejected before storage is touched", async () => {
    await assert.rejects(readHistory("nope"), (error) => error.code === "BAD_COMPANY");
  });

  test("R2 reads and writes the same object keys", async () => {
    const bucket = memoryBucket();
    const snapshot = { swt: { jobs: [{ quote_no: "WT-1" }] } };
    const commission = { reps: [{ rep: "Ada Example" }] };
    const history = { company: "SWT", jobs: [{ tab: "2024" }] };

    await runWithEnv({ STORAGE: bucket }, async () => {
      assert.equal(storageMode(), "r2");
      await writeSnapshot(snapshot);
      await writeCommission(commission);
      await writeHistory("SWT", history);
      await writeHistory("ssg", { company: "SSG", jobs: [] });
      await writeHistory("shi", { company: "SHI", jobs: [] });
      assert.deepEqual(await readSnapshot(), snapshot);
      assert.deepEqual(await readCommission(), commission);
      assert.deepEqual(await readHistory("swt"), history);
    });

    assert.deepEqual(
      [...bucket.objects.keys()].sort(),
      [
        "sgc/commission.json",
        "sgc/sales-history-shi.json",
        "sgc/sales-history-ssg.json",
        "sgc/sales-history-swt.json",
        "sgc/sales-snapshot.json",
      ],
    );
    assert.equal(bucket.puts.every((put) => put.options.httpMetadata.contentType === "application/json"), true);
    assert.deepEqual(JSON.parse(bucket.objects.get("sgc/sales-snapshot.json")), snapshot);
    assert.deepEqual(await runWithEnv({ STORAGE: bucket }, () => readCommission()), commission);
    bucket.objects.delete("sgc/commission.json");
    assert.equal(await runWithEnv({ STORAGE: bucket }, () => readCommission()), null);
  });

  test("a missing history object stays null and corrupt JSON surfaces", async () => {
    const bucket = memoryBucket();
    assert.equal(await runWithEnv({ STORAGE: bucket }, () => readHistory("ssg")), null);
    bucket.objects.set("sgc/sales-history-ssg.json", "{");
    await assert.rejects(runWithEnv({ STORAGE: bucket }, () => readHistory("ssg")));
  });

  test("R2 stores dispute attachments under a private prefix", async () => {
    const bucket = memoryBucket();
    const bytes = new TextEncoder().encode("%PDF-1.4 test");
    await runWithEnv({ STORAGE: bucket }, async () => {
      await writeAttachment("att-1", bytes, {
        filename: "manager.pdf",
        contentType: "application/pdf",
        rep: "Jenny",
        demo: true,
      });
      const stored = await readAttachment("att-1");
      assert.equal(stored.meta.filename, "manager.pdf");
      assert.equal(new TextDecoder().decode(stored.bytes), "%PDF-1.4 test");
    });
    assert.equal(bucket.objects.has("sgc/dispute-attachments/att-1"), true);
    assert.equal(bucket.objects.has("sgc/dispute-attachments/att-1.json"), true);
    assert.equal(bucket.puts.find((put) => put.key === "sgc/dispute-attachments/att-1").options.httpMetadata.cacheControl, "private, no-store");
  });

  test("an R2 write failure is not swallowed", async () => {
    const bucket = memoryBucket();
    bucket.put = async () => {
      throw new Error("r2 down");
    };
    await assert.rejects(runWithEnv({ STORAGE: bucket }, () => writeSnapshot({ ok: false })), /r2 down/);
  });

  test("DATA_STORE=memory wins over a bound bucket and does not write to it", async () => {
    const bucket = memoryBucket();
    process.env.DATA_STORE = "memory";
    await runWithEnv({ STORAGE: bucket }, () => writeSnapshot({ from: "memory" }));
    assert.equal(bucket.objects.size, 0);
    assert.deepEqual(await readSnapshot(), { from: "memory" });

    await runWithEnv({ STORAGE: bucket, DATA_STORE: "memory" }, () => writeCommission({ reps: [] }));
    assert.equal(bucket.objects.size, 0);
    assert.deepEqual(memoryCommission(), { reps: [] });

    delete process.env.DATA_STORE;
    await runWithEnv({ STORAGE: bucket, DATA_STORE: "r2" }, () => writeSnapshot({ from: "r2" }));
    assert.deepEqual(JSON.parse(bucket.objects.get("sgc/sales-snapshot.json")), { from: "r2" });
  });

  test("context env overrides process.env and falls back when the binding value is empty", () => {
    const previous = process.env.DASHBOARD_EXCLUDE_REPS;
    process.env.DASHBOARD_EXCLUDE_REPS = "from-process";
    try {
      assert.equal(getEnv("DASHBOARD_EXCLUDE_REPS"), "from-process");
      assert.equal(runWithEnv({ DASHBOARD_EXCLUDE_REPS: "QX" }, () => getEnv("DASHBOARD_EXCLUDE_REPS")), "QX");
      assert.equal(runWithEnv({ DASHBOARD_EXCLUDE_REPS: "" }, () => getEnv("DASHBOARD_EXCLUDE_REPS")), "from-process");
      assert.equal(
        runWithEnv({ DASHBOARD_CLERK_USERS: { "ada@example.com": { role: "rep" } } }, () => getEnv("DASHBOARD_CLERK_USERS")),
        JSON.stringify({ "ada@example.com": { role: "rep" } }),
      );
    } finally {
      if (previous == null) delete process.env.DASHBOARD_EXCLUDE_REPS;
      else process.env.DASHBOARD_EXCLUDE_REPS = previous;
    }
  });
});
