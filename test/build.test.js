import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

test("build publishes the sign-in shell without sales data", async () => {
  const result = spawnSync(process.execPath, ["scripts/build.mjs"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);

  const names = await readdir(new URL("../public/", import.meta.url));
  assert.deepEqual(names.sort(), ["commission-months.js", "compare.js", "dashboard.js", "favicon.svg", "index.html", "months.js", "rep-compare.js"]);

  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const client = await readFile(new URL("../public/dashboard.js", import.meta.url), "utf8");
  const favicon = await readFile(new URL("../public/favicon.svg", import.meta.url), "utf8");
  const published = `${html}\n${client}`;
  assert.match(html, /SCOTTISH/);
  assert.match(html, /GROUP COMPANIES/);
  assert.match(html, /id="name"/);
  assert.match(html, /type="password"/);
  assert.match(favicon, /#1B2A4A/);
  assert.match(client, /No admin-approved commissions yet/);
  assert.match(client, /Pending admin approval/);
  assert.match(client, /data-section="commissions"/);
  assert.match(client, /data-preset="month"/);
  assert.match(html, /border-radius: 999px/);
  assert.equal(html.includes("Jenny (rep view)"), false);
  assert.equal(client.includes("Open commissions"), false);
  assert.equal(client.includes("Commission coming soon"), false);
  assert.match(client, /\/api\/auth\/login/);
  assert.match(html, /\.gate\s*\{[^}]*overflow:\s*auto/);
  assert.match(html, /Use access code instead/);
  assert.match(html, /id="clerkSignIn"/);
  assert.match(html, /This email isn't set up for the dashboard/);
  assert.match(client, /\/api\/auth\/clerk-config/);
  assert.match(client, /cdn\.jsdelivr\.net\/npm\/@clerk\/clerk-js@6\/dist\/clerk\.browser\.js/);
  assert.match(client, /@clerk\/ui@1\/dist\/ui\.browser\.js/);
  assert.match(client, /Authorization/);
  assert.match(client, /signOut/);
  assert.equal(published.includes("CLERK_SECRET_KEY"), false);
  assert.equal(published.includes("DASHBOARD_CLERK_USERS"), false);
  assert.equal(published.includes("codeHash"), false);
  assert.equal(published.includes("nick_dashboard"), false);
  assert.equal(published.includes("admin-jobs"), false);
  assert.equal(published.includes("REP_CODE"), false);
  assert.equal(published.includes("ADMIN_CODE"), false);
  assert.equal(published.includes("#1f6feb"), false);
  assert.equal(html.includes("1234"), false);
});
