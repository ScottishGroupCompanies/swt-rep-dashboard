import { readAccountingForm, renderAccountingPage } from "./accounting-page.js";
import { approvalDecisionFrom, approvalFileError, approvalFiles, approvalNote, beginApprovalSend, describeApprovalFiles, failApprovalSend, fileToBase64 } from "./approval-client.js";
import { approvalPageAfterRemoval, omitQueuedPending, renderApprovalSection, renderCommissionPage } from "./commission-page.js";
import { change, comparePeriods, orientPeriods, periodChange, presets, topStates, typeRows } from "./compare.js";
import { canonicalMonth } from "./months.js";
import { compareReps, periodLabel } from "./rep-compare.js";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const view = { company: null, year: null, rep: null, mode: "admin", commissionYear: "all", commissionMonth: "" };
let careerRep = "";
let careerCompany = "all";
const VIEW_KEY = "sgc-dashboard-view";
const HIDE_ADMIN_TOGGLE_FOR_JENNY = false;
let demoRep = null;
let current = null;
let charts = [];
let requestId = 0;
let rendering = false;
let jobQuery = "";
let approvalPage = 0;
const accounting = {
  tab: "jobs",
  company: "all",
  rep: "all",
  status: "all",
  q: "",
  stage: "validate",
  period: "",
  jobId: "",
  job: null,
  list: null,
  payroll: null,
  error: "",
  editingLines: null,
};
const painters = new Map();

export const LIST_LIMITS = {
  jobs: 15,
  reps: 15,
  rows: 10,
  upcoming: 5,
  past: 3,
  step: 25,
  pendingCollapseAfter: 10,
};

const listCounts = new Map();
const openSections = new Map();

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

export function resetListLimits() {
  listCounts.clear();
  openSections.clear();
}

export function resetListLimit(id) {
  listCounts.delete(id);
}

export function readListVisible(id, total, limit) {
  const cap = Math.max(0, Number(total) || 0);
  const compact = Math.max(0, Number(limit) || 0);
  const stored = listCounts.get(id);
  if (!Number.isFinite(stored) || stored < compact) return Math.min(compact, cap);
  return Math.min(stored, cap);
}

export function applyListAction(id, action, total, limit, step = LIST_LIMITS.step) {
  const cap = Math.max(0, Number(total) || 0);
  const compact = Math.max(0, Number(limit) || 0);
  const size = Math.max(1, Number(step) || LIST_LIMITS.step);
  const shown = readListVisible(id, cap, compact);
  let next = shown;
  if (action === "more") next = Math.min(cap, shown + size);
  else if (action === "all") next = cap;
  else if (action === "less") next = Math.min(compact, cap);
  listCounts.set(id, next);
  return next;
}

export function isSectionOpen(id, count, collapseAfter = LIST_LIMITS.pendingCollapseAfter) {
  if (openSections.has(id)) return openSections.get(id) === true;
  return (Number(count) || 0) <= collapseAfter;
}

export function setSectionOpen(id, open) {
  openSections.set(id, Boolean(open));
}

function listNoun(noun, total) {
  const name = String(noun || "rows");
  if (total === 1 && name.endsWith("s")) return name.slice(0, -1);
  return name;
}

export function listFooter({ id, total, limit, step = LIST_LIMITS.step, noun = "rows", mode = "standard" }) {
  const cap = Math.max(0, Number(total) || 0);
  const compact = Math.max(0, Number(limit) || 0);
  if (cap <= compact) return "";
  const shown = readListVisible(id, cap, compact);
  const remaining = cap - shown;
  const size = Math.max(1, Number(step) || LIST_LIMITS.step);
  const buttons = [];
  if (mode === "older") {
    if (remaining > 0) buttons.push({ action: "all", label: `Show older paydays (${remaining} more)` });
    if (shown > compact) buttons.push({ action: "less", label: "Show less" });
  } else if (mode === "more") {
    if (remaining > 0) buttons.push({ action: "all", label: "Show more" });
    if (shown > compact) buttons.push({ action: "less", label: "Show less" });
  } else {
    if (remaining > 0) {
      buttons.push({
        action: "more",
        label: remaining <= size ? `Show remaining ${remaining}` : `Show ${size} more`,
      });
    }
    if (remaining > size) buttons.push({ action: "all", label: `Show all (${cap})` });
    if (shown > compact) buttons.push({ action: "less", label: "Show less" });
  }
  const status = `Showing ${shown} of ${cap} ${listNoun(noun, cap)}`;
  const actions = buttons
    .map((button) => `<button type="button" data-list-action="${esc(button.action)}">${esc(button.label)}</button>`)
    .join("");
  return `<div class="list-footer" data-list-id="${esc(id)}" data-list-total="${cap}" data-list-limit="${compact}" data-list-step="${size}"><span class="list-status" role="status">${esc(status)}</span><div class="list-actions">${actions}</div></div>`;
}

function resetPageLists() {
  resetListLimits();
  jobQuery = "";
}

function formatCompact(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "$0";
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const trimmed = (number, digits) => number.toFixed(digits).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  if (abs >= 999_500) return `${sign}$${trimmed(abs / 1_000_000, abs >= 10_000_000 ? 1 : 2)}M`;
  if (abs >= 1_000) return `${sign}$${trimmed(abs / 1_000, abs >= 100_000 ? 0 : 1)}k`;
  if (abs >= 100 || Number.isInteger(abs)) return `${sign}$${trimmed(abs, 0)}`;
  return `${sign}$${trimmed(abs, 2)}`;
}

function signedMoney(value) {
  const amount = Number(value) || 0;
  return amount > 0 ? `+${money.format(amount)}` : money.format(amount);
}

function deltaHtml(change, asMoney = true) {
  if (!change) return "—";
  const cls = change.diff > 0 ? "up" : change.diff < 0 ? "down" : "";
  const amount = asMoney ? signedMoney(change.diff) : `${change.diff > 0 ? "+" : ""}${change.diff}`;
  const pct = change.pct == null ? "" : ` / ${change.pct > 0 ? "+" : ""}${change.pct.toFixed(1)}%`;
  return `<span class="delta ${cls}">${amount}${pct}</span>`;
}

function clearCharts() {
  for (const chart of charts) chart.destroy();
  charts = [];
}

function chart(canvas, config) {
  if (!canvas || typeof Chart === "undefined") return;
  const existing = typeof Chart.getChart === "function" ? Chart.getChart(canvas) : null;
  if (existing) {
    charts = charts.filter((item) => item !== existing);
    existing.destroy();
  }
  charts.push(new Chart(canvas, config));
}

function showGate() {
  document.body.classList.add("locked");
  document.getElementById("gate").classList.remove("hidden");
  document.getElementById("app").classList.remove("visible");
}

function showApp() {
  document.body.classList.remove("locked");
  document.getElementById("gate").classList.add("hidden");
  document.getElementById("app").classList.add("visible");
}

function storedView() {
  try {
    return localStorage.getItem(VIEW_KEY) === "demo" ? "demo" : "admin";
  } catch {
    return "admin";
  }
}

function rememberView(mode) {
  try {
    localStorage.setItem(VIEW_KEY, mode);
  } catch {
    // The choice still applies until the page is closed.
  }
}

function showUnconfigured() {
  const error = document.getElementById("gateError");
  const mount = document.getElementById("clerkSignIn");
  if (mount) mount.hidden = true;
  if (error) {
    error.hidden = false;
    error.textContent = "Sign-in is not configured.";
  }
}

function hideUnconfigured() {
  const error = document.getElementById("gateError");
  if (error) error.hidden = true;
}

async function load() {
  const id = ++requestId;
  const params = new URLSearchParams();
  if (view.company) params.set("company", view.company);
  if (view.year) params.set("year", view.year);
  if (view.rep) params.set("rep", view.rep);
  if (view.mode === "demo" && demoRep) params.set("view", "demo");
  const response = await fetch(`/api/data/dashboard?${params}`, {
    credentials: "same-origin",
    cache: "no-store",
    headers: await clerkHeaders(),
  });
  if (id !== requestId) return;
  if (response.status === 401 || response.status === 403) {
    const denied = await response.json().catch(() => ({}));
    if (id !== requestId) return;
    if (denied.clerk === "not_allowlisted") {
      showClerkDenied();
      return;
    }
    if (response.status === 401) {
      hideClerkDenied();
      showGate();
      return;
    }
    if (view.mode === "demo" && view.company === "SGC") {
      view.company = null;
      await load();
      return;
    }
    document.getElementById("dash").innerHTML = `<section class="card"><p>${esc(denied.error || "The dashboard could not be loaded.")}</p></section>`;
    return;
  }
  const body = await response.json();
  if (id !== requestId) return;
  if (response.status === 404 && view.rep) {
    view.rep = null;
    await load();
    return;
  }
  if (!response.ok) {
    document.getElementById("dash").innerHTML = `<section class="card"><p>${esc(body.error || "The dashboard could not be loaded.")}</p></section>`;
    return;
  }
  current = body;
  if (body.accountingOnly) view.section = "accounting";
  if (body.company) view.company = body.company;
  if (body.year) view.year = body.year;
  resetPageLists();
  render(body);
  if (view.section === "accounting") void refreshAccounting();
}

function bars(rows) {
  const max = Math.max(...rows.map((row) => Math.abs(row.sales)), 1);
  if (!rows.length) return `<p class="notice">No rows for this sheet year.</p>`;
  return `<div class="state-bars">${rows
    .map((row) => {
      const width = Math.max(2, Math.round((Math.abs(row.sales) / max) * 100));
      return `<div class="state-row"><span>${esc(row.name)}</span><div class="bar"><div class="fill" style="width:${width}%"></div></div><span class="money">${money.format(row.sales)}</span></div>`;
    })
    .join("")}</div>`;
}

function sheetJobs(data) {
  const year = String(data?.year || "");
  const fromSheet = (data?.jobs || []).filter((job) => !year || String(job.year || "") === year);
  const source = fromSheet.length ? fromSheet : data?.recent || [];
  return source.slice().sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.name || "").localeCompare(String(b.name || "")));
}

function filteredSheetJobs(data) {
  const jobs = sheetJobs(data);
  const query = jobQuery.trim().toLowerCase();
  if (!query) return jobs;
  return jobs.filter((job) =>
    [job.date, job.month, job.name, job.quote, job.rep, job.state, job.type, job.status, job.location, job.quoteStatus]
      .join("\n")
      .toLowerCase()
      .includes(query),
  );
}

function salesJobsBlock(data) {
  const jobs = filteredSheetJobs(data);
  const limit = LIST_LIMITS.jobs;
  const id = "sales-jobs";
  const visible = readListVisible(id, jobs.length, limit);
  const body = jobs.length
    ? jobRows(jobs.slice(0, visible))
    : `<tr><td colspan="8">${jobQuery.trim() ? "No jobs match this search." : "No jobs on this sheet year."}</td></tr>`;
  return `<div class="scroll"><table class="jobs"><thead><tr><th>Date sold</th><th>Month sold</th><th>Job</th><th>${data.role === "admin" ? "Rep" : ""}</th><th>State</th><th>Type</th><th>Amount</th><th>Quote status</th></tr></thead><tbody>${body}</tbody></table></div>${listFooter({ id, total: jobs.length, limit, noun: "jobs" })}`;
}

function quoteStatusChip(job) {
  if (!job?.quoteStatus) return "—";
  const tone = job.quoteStatusTone === "sent" ? "quote-sent" : job.quoteStatusTone === "accepted" ? "quote-accepted" : "quote-other";
  return `<span class="pill ${tone}">${esc(job.quoteStatus)}</span>`;
}

function jobRows(jobs) {
  if (!jobs.length) return `<tr><td colspan="8">No jobs on this sheet year.</td></tr>`;
  return jobs
    .map((job) => {
      const pills = [
        job.changeOrder ? `<span class="pill">Change order</span>` : "",
        job.status ? `<span class="pill ${job.status === "Cancelled" ? "danger" : "muted"}">${esc(job.status)}</span>` : "",
      ].join(" ");
      return `<tr>
        <td>${esc(job.date || "—")}</td>
        <td>${esc(job.month || "—")}</td>
        <td>${esc(job.name)}<div class="caption">${esc(job.quote || "")}</div></td>
        <td>${current.role === "admin" ? esc(job.rep) : ""}</td>
        <td>${esc(job.state)}</td>
        <td>${esc(job.type)} ${pills}</td>
        <td class="money">${money.format(job.amount)}</td>
        <td>${quoteStatusChip(job)}</td>
      </tr>`;
    })
    .join("");
}

function leaderboardTable(rows) {
  const limit = LIST_LIMITS.reps;
  const id = "leaderboard";
  const visible = readListVisible(id, rows.length, limit);
  const body = rows
    .slice(0, visible)
    .map((row) => {
      const flag = !row.active ? `<span class="pill warn">Inactive</span>` : !row.login ? `<span class="pill muted">No login</span>` : "";
      const name = row.house
        ? esc(row.name)
        : `<button type="button" class="name-button" data-rep="${esc(row.repKey)}">${esc(row.name)}</button>`;
      const open = row.house ? "" : `<button type="button" data-rep="${esc(row.repKey)}">Open</button>`;
      return `<tr><td>${name} ${flag}</td><td class="money">${money.format(row.sales)}</td><td>${row.jobs}</td><td>${open}</td></tr>`;
    })
    .join("");
  return `<div class="scroll"><table class="jobs"><thead><tr><th>Rep</th><th>Sales</th><th>Jobs</th><th></th></tr></thead><tbody>${body}</tbody></table></div>${listFooter({ id, total: rows.length, limit, noun: "reps" })}`;
}

function leaderboardHtml(rows, years) {
  const yearOptions = (years || []).map((year) => `<option value="${esc(year)}">${esc(year)}</option>`).join("");
  const monthOptions = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    .map((name, index) => `<option value="${index + 1}">${name}</option>`)
    .join("");
  const quarterOptions = [1, 2, 3, 4].map((quarter) => `<option value="${quarter}">Q${quarter}</option>`).join("");
  return `<section class="card" id="leaderboardCard"><h2>Leaderboard</h2><p class="caption">Everyone on this company sheet, including inactive reps and codes with no login. Names are first names.</p>
    <div data-list-root="leaderboard">${leaderboardTable(rows)}</div>
    <h2 style="margin-top:18px">Compare reps</h2>
    <p class="caption">Pick two or more reps in this company. Compare a full sheet year, one Month Sold, or a calendar quarter. Add a second period to see the same reps side by side.</p>
    <div class="rep-picker" id="repPicker">${rows
      .filter((row) => !row.house)
      .map((row) => `<label><input type="checkbox" data-versus="rep" data-versus-name="${esc(row.name)}" value="${esc(row.repKey)}" /> ${esc(row.name)}</label>`)
      .join("")}</div>
    <div class="filters">
      <label>Mode <select id="versusMode" data-versus="mode"><option value="month">Month vs month</option><option value="quarter">Quarter vs quarter</option><option value="year">Year vs year</option></select></label>
      <label>Year <select id="versusYear" data-versus="year">${yearOptions}</select></label>
      <label id="versusMonthWrap">Month <select id="versusMonth" data-versus="month">${monthOptions}</select></label>
      <label id="versusQuarterWrap" hidden>Quarter <select id="versusQuarter" data-versus="quarter">${quarterOptions}</select></label>
      <label><input type="checkbox" id="versusSecond" data-versus="second" value="yes" /> Second period</label>
      <label id="versusYear2Wrap" hidden>Year <select id="versusYear2" data-versus="year2">${yearOptions}</select></label>
      <label id="versusMonth2Wrap" hidden>Month <select id="versusMonth2" data-versus="month2">${monthOptions}</select></label>
      <label id="versusQuarter2Wrap" hidden>Quarter <select id="versusQuarter2" data-versus="quarter2">${quarterOptions}</select></label>
    </div>
    <div id="repCompare"></div>
    <div class="chart-wrap"><canvas id="repCompareChart"></canvas></div>
  </section>`;
}

function compareMonthKeys(jobs) {
  const years = new Set(
    (jobs || [])
      .map((job) => canonicalMonth(job.month, job.year))
      .filter(Boolean)
      .map((key) => key.slice(0, 4)),
  );
  const keys = [];
  for (const year of [...years].sort()) {
    for (let month = 1; month <= 12; month += 1) {
      keys.push(`${year}-${String(month).padStart(2, "0")}`);
    }
  }
  return keys;
}

function sgcHtml(summary) {
  const year = summary.year || "2026";
  const prior = summary.priorYear || String(Number(year) - 1);
  const companies = summary.companies || [];
  const total = summary.total || { sales: 0, salesPrior: 0, jobs: 0, jobsPrior: 0, avg: 0, yoy: null };
  const ytd = summary.ytd;
  const companyRows = [...companies, { ...total, label: "SGC total", id: "SGC" }]
    .map(
      (row) => `<tr>
        <td>${esc(row.label)}</td>
        <td class="money">${money.format(row.salesPrior || 0)}</td>
        <td>${row.jobsPrior || 0}</td>
        <td class="money">${money.format(row.sales || 0)}</td>
        <td>${row.jobs || 0}</td>
        <td class="money">${money.format(row.avg || 0)}</td>
        <td>${deltaHtml(row.yoy)}</td>
      </tr>`,
    )
    .join("");
  const leaders = (summary.leaderboard || [])
    .map(
      (row) => `<tr><td>${esc(row.name)}</td><td>${esc(row.companies.join(", "))}</td><td class="money">${money.format(row.sales)}</td><td>${row.jobs}</td></tr>`,
    )
    .join("");
  const jobLine = (job) =>
    job
      ? `<tr><td>${esc(job.company)}</td><td>${esc(job.name)}</td><td>${esc(job.rep)}</td><td>${esc(job.date || "—")}</td><td class="money">${money.format(job.amount)}</td></tr>`
      : "";
  return `
    <section class="kpi-grid">
      <article class="kpi accent"><div class="label">${esc(year)} sales</div><div class="value">${money.format(total.sales || 0)}</div><div class="hint">${total.jobs || 0} jobs · avg ${money.format(total.avg || 0)}</div></article>
      <article class="kpi"><div class="label">${esc(prior)} sales</div><div class="value">${money.format(total.salesPrior || 0)}</div><div class="hint">${total.jobsPrior || 0} jobs · full sheet year</div></article>
      <article class="kpi"><div class="label">${esc(year)} vs ${esc(prior)}</div><div class="value">${deltaHtml(total.yoy)}</div><div class="hint">Full sheet tabs</div></article>
      <article class="kpi"><div class="label">${esc(year)} through ${esc(ytd?.through || "—")}</div><div class="value">${ytd ? money.format(ytd.sales || 0) : "—"}</div><div class="hint">${ytd ? `${ytd.jobs || 0} jobs` : `No ${esc(year)} dates yet`}</div></article>
      <article class="kpi"><div class="label">${esc(prior)} through ${esc(ytd?.through || "—")}</div><div class="value">${ytd ? money.format(ytd.salesPrior || 0) : "—"}</div><div class="hint">${ytd ? `${ytd.jobsPrior || 0} jobs` : ""}</div></article>
      <article class="kpi"><div class="label">Same-date change</div><div class="value">${ytd ? deltaHtml(ytd.yoy) : "—"}</div><div class="hint">${esc(year)} year to date vs ${esc(prior)} to the same date</div></article>
    </section>
    <section class="card"><h2>${esc(prior)} vs ${esc(year)}</h2><p class="caption">Every job on each sheet tab. Change is ${esc(year)} minus ${esc(prior)}.</p>
      <div class="scroll"><table class="jobs"><thead><tr><th>Company</th><th>${esc(prior)} sales</th><th>${esc(prior)} jobs</th><th>${esc(year)} sales</th><th>${esc(year)} jobs</th><th>${esc(year)} avg</th><th>Change</th></tr></thead><tbody>${companyRows}</tbody></table></div>
    </section>
    <section class="grid-2">
      <article class="card"><h2>${esc(year)} mix</h2><p class="caption">Share of combined ${esc(year)} sales.</p><div class="chart-wrap sm"><canvas id="sgcMix"></canvas></div>${bars((summary.mix || []).map((row) => ({ name: row.id, sales: row.sales })))}</article>
      <article class="card"><h2>Quarters</h2><p class="caption">Calendar quarters of Month Sold on each sheet year.</p><div class="chart-wrap sm"><canvas id="sgcQuarters"></canvas></div></article>
    </section>
    <section class="card"><h2>Months</h2><p class="caption">Combined Month Sold, ${esc(prior)} and ${esc(year)}.</p><div class="chart-wrap"><canvas id="sgcMonths"></canvas></div></section>
    <section class="card"><h2>Top reps</h2><p class="caption">Highest ${esc(year)} sales across all three companies. The same full name is one row.</p>
      <div class="scroll"><table class="jobs"><thead><tr><th>Rep</th><th>Companies</th><th>Sales</th><th>Jobs</th></tr></thead><tbody>${leaders || `<tr><td colspan="4">No ${esc(year)} jobs.</td></tr>`}</tbody></table></div>
    </section>
    <section class="card"><h2>Top job</h2><p class="caption">Largest ${esc(year)} job, then the largest in each company.</p>
      <div class="scroll"><table class="jobs"><thead><tr><th>Company</th><th>Job</th><th>Rep</th><th>Date sold</th><th>Amount</th></tr></thead><tbody>
        ${summary.topJob ? `<tr><td>SGC</td><td>${esc(summary.topJob.name)}</td><td>${esc(summary.topJob.rep)}</td><td>${esc(summary.topJob.date || "—")}</td><td class="money">${money.format(summary.topJob.amount)}</td></tr>` : ""}
        ${(summary.topByCompany || []).map(jobLine).join("")}
      </tbody></table></div>
    </section>
    ${(summary.states || []).length ? `<section class="card"><h2>States</h2><p class="caption">Top states by ${esc(year)} sales.</p>${bars(summary.states)}</section>` : ""}`;
}

function drawSgcCharts(summary) {
  const mix = summary.mix || [];
  chart(document.getElementById("sgcMix"), {
    type: "doughnut",
    data: {
      labels: mix.map((row) => row.id),
      datasets: [{ data: mix.map((row) => row.sales), backgroundColor: ["#1B2A4A", "#4E628A", "#8B98B3"] }],
    },
    options: { maintainAspectRatio: false, plugins: { legend: { position: "bottom" } } },
  });
  const quarters = summary.quarters || [];
  chart(document.getElementById("sgcQuarters"), {
    type: "bar",
    data: {
      labels: quarters.map((row) => row.label),
      datasets: [
        { label: summary.priorYear || "Prior", data: quarters.map((row) => row.salesPrior || 0), backgroundColor: "#8B98B3" },
        { label: summary.year || "Selected", data: quarters.map((row) => row.sales || 0), backgroundColor: "#1B2A4A" },
      ],
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
  });
  const months = summary.months || [];
  chart(document.getElementById("sgcMonths"), {
    type: "bar",
    data: {
      labels: months.map((row) => row.label),
      datasets: [
        { label: summary.priorYear || "Prior", data: months.map((row) => row.salesPrior || 0), backgroundColor: "#8B98B3" },
        { label: summary.year || "Selected", data: months.map((row) => row.sales || 0), backgroundColor: "#1B2A4A" },
      ],
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
  });
}

function compareHtml(months) {
  if (months.length < 2) return "";
  const options = months
    .map((key) => `<option value="${esc(key)}">${esc(key)}</option>`)
    .join("");
  return `<section class="card" id="compare"><h2>Compare</h2>
    <p class="caption">Change is the later Month Sold period minus the earlier one. Increases are green and decreases are red.</p>
    <div class="compare-toolbar">
      <button type="button" data-preset="month" aria-pressed="false">This month vs last</button>
      <button type="button" data-preset="quarter" aria-pressed="false">This quarter vs last</button>
    </div>
    <div class="compare-ranges">
      <div class="period a"><strong>Period A</strong>
        <label>From<select id="fromA" data-compare="period">${options}</select></label>
        <label>To<select id="toA" data-compare="period">${options}</select></label>
      </div>
      <div class="period b"><strong>Period B</strong>
        <label>From<select id="fromB" data-compare="period">${options}</select></label>
        <label>To<select id="toB" data-compare="period">${options}</select></label>
      </div>
    </div>
    <div id="compareOut"></div></section>`;
}

function yearsInJobs(jobs) {
  return [...new Set((jobs || []).map((job) => String(job.year || "")).filter(Boolean))].sort().reverse();
}

function seriesTotal(series) {
  return (series || []).reduce((sum, point) => sum + (Number(point.sales) || 0), 0);
}

function careerCompanies(series) {
  const found = new Set();
  for (const point of series || []) {
    for (const [company, bucket] of Object.entries(point.byCompany || {})) {
      if ((bucket.jobs || 0) >= 1 || (bucket.sales || 0) > 0) found.add(company);
    }
  }
  return ["SWT", "SSG", "SHI"].filter((company) => found.has(company));
}

function careerSource(data) {
  if (Array.isArray(data?.career) && data.career.length) {
    return { locked: true, name: data.viewing || data.viewer || "", series: data.career };
  }
  const map = data?.repCareers;
  if (!map || typeof map !== "object") return null;
  const names = Object.keys(map).sort((a, b) => seriesTotal(map[b]) - seriesTotal(map[a]) || a.localeCompare(b));
  if (!names.length) return null;
  if (!names.includes(careerRep)) careerRep = names[0];
  return { locked: false, name: careerRep, names, series: map[careerRep] };
}

function shownCareer(series, company) {
  if (!series?.length) return [];
  if (!company || company === "all") return series;
  const points = series.map((point) => {
    const part = point.byCompany?.[company] || { sales: 0, jobs: 0 };
    return { ...point, sales: part.sales || 0, jobs: part.jobs || 0 };
  });
  const first = points.findIndex((point) => point.sales > 0 || point.jobs >= 1);
  if (first < 0) return [];
  return points.slice(first);
}

function careerSummary(series) {
  if (!series.length) return null;
  const first = series[0];
  const current = series[series.length - 1];
  const peak = series.reduce((best, point) => {
    if (point.sales > best.sales) return point;
    if (point.sales === best.sales && point.year > best.year) return point;
    return best;
  }, series[0]);
  const total = series.reduce((sum, point) => sum + Math.round((Number(point.sales) || 0) * 100), 0) / 100;
  return { first, peak, current, total };
}

function careerStrip(series) {
  const summary = careerSummary(series);
  if (!summary) return `<p class="notice">No career sales for this rep.</p>`;
  return `<article><div class="label">First year</div><div class="value">${esc(summary.first.label || summary.first.year)}</div><div class="hint">${formatCompact(summary.first.sales)} · ${summary.first.jobs} jobs</div></article>
    <article><div class="label">Peak year</div><div class="value">${esc(summary.peak.label || summary.peak.year)}</div><div class="hint">${formatCompact(summary.peak.sales)} · ${summary.peak.jobs} jobs</div></article>
    <article><div class="label">Current YTD</div><div class="value">${formatCompact(summary.current.sales)}</div><div class="hint">${esc(summary.current.label || summary.current.year)} · ${summary.current.jobs} jobs</div></article>
    <article><div class="label">Career total</div><div class="value">${formatCompact(summary.total)}</div><div class="hint">${series.reduce((sum, point) => sum + (point.jobs || 0), 0)} jobs</div></article>`;
}

function careerCard(data) {
  const source = careerSource(data);
  if (!source) return "";
  const companies = careerCompanies(source.series);
  const currentCompany = companies.includes(data.company) ? data.company : "all";
  if (careerCompany !== "all" && careerCompany !== currentCompany) careerCompany = "all";
  const activeCompany = careerCompany === "all" ? "all" : currentCompany;
  const shown = shownCareer(source.series, activeCompany);
  const picker = source.locked
    ? ""
    : `<label>Rep <select id="careerRep">${source.names
        .map((name) => `<option value="${esc(name)}"${name === source.name ? " selected" : ""}>${esc(name)}</option>`)
        .join("")}</select></label>`;
  const toggle =
    companies.length > 1 && currentCompany !== "all"
      ? `<div class="switch" role="group" aria-label="Career companies">
          <button type="button" data-career-company="all" class="${activeCompany === "all" ? "active" : ""}" aria-pressed="${activeCompany === "all"}">All companies</button>
          <button type="button" data-career-company="${esc(currentCompany)}" class="${activeCompany === currentCompany ? "active" : ""}" aria-pressed="${activeCompany === currentCompany}">${esc(data.companyLabel || currentCompany)}</button>
        </div>`
      : "";
  return `<section class="card career-card" id="careerCard">
    <div class="career-head">
      <div>
        <h2>Career Sales Growth (All Years)</h2>
        <p class="caption">${source.locked ? `${esc(source.name)} · ` : ""}First year worked through the current year. This chart stays put when the sheet year changes.</p>
      </div>
      <div class="filters">${picker}${toggle}</div>
    </div>
    <div class="career-strip" id="careerStrip">${careerStrip(shown)}</div>
    <div class="chart-wrap career"><canvas id="careerChart"></canvas></div>
  </section>`;
}

function drawCareerChart(series) {
  const canvas = document.getElementById("careerChart");
  if (!canvas) return;
  if (!series?.length) {
    const existing = typeof Chart !== "undefined" && typeof Chart.getChart === "function" ? Chart.getChart(canvas) : null;
    if (existing) {
      charts = charts.filter((item) => item !== existing);
      existing.destroy();
    }
    return;
  }
  chart(canvas, {
    type: "bar",
    data: {
      labels: series.map((point) => point.label || point.year),
      datasets: [
        {
          type: "bar",
          label: "Sales",
          data: series.map((point) => point.sales),
          backgroundColor: "#1B2A4A",
          order: 2,
        },
        {
          type: "line",
          label: "Growth",
          data: series.map((point) => point.sales),
          borderColor: "#C4A35A",
          backgroundColor: "#C4A35A",
          tension: 0.35,
          borderWidth: 2,
          pointRadius: 3,
          pointHoverRadius: 4,
          order: 1,
        },
      ],
    },
    options: {
      maintainAspectRatio: false,
      scales: {
        y: {
          beginAtZero: true,
          ticks: { callback: (value) => formatCompact(value) },
        },
      },
      plugins: {
        tooltip: {
          callbacks: {
            label(item) {
              const point = series[item.dataIndex];
              const jobs = point.jobs === 1 ? "1 job" : `${point.jobs} jobs`;
              if (item.dataset.label === "Growth") return `Growth ${formatCompact(point.sales)}`;
              return `${formatCompact(point.sales)} · ${jobs}`;
            },
          },
        },
      },
    },
  });
}

function refreshCareer(data) {
  const strip = document.getElementById("careerStrip");
  const source = careerSource(data);
  if (!strip || !source) return;
  const companies = careerCompanies(source.series);
  const currentCompany = companies.includes(data.company) ? data.company : "all";
  if (careerCompany !== "all" && careerCompany !== currentCompany) careerCompany = "all";
  const shown = shownCareer(source.series, careerCompany === "all" ? "all" : currentCompany);
  strip.innerHTML = careerStrip(shown);
  for (const button of document.querySelectorAll("[data-career-company]")) {
    const on = button.dataset.careerCompany === (careerCompany === "all" ? "all" : currentCompany);
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  }
  drawCareerChart(shown);
}

function seesAccounting(data) {
  return data?.canAccount === true || data?.role === "admin" || data?.role === "accounting" || data?.accountingOnly === true;
}

function accountingParams(params) {
  if (view.mode === "demo" && current?.personalDemo) params.set("view", "demo");
  return params;
}

function sectionButtons(data, onCommissions, onAccounting) {
  if (!seesAccounting(data) && data.commission?.status !== "ready") return "";
  const sales = `<button type="button" data-section="sales" class="${onCommissions || onAccounting ? "" : "active"}" aria-pressed="${!onCommissions && !onAccounting}">Sales</button>`;
  const commissions = data.commission?.status === "ready"
    ? `<button type="button" data-section="commissions" class="${onCommissions ? "active" : ""}" aria-pressed="${onCommissions}">Commissions</button>`
    : "";
  const books = seesAccounting(data)
    ? `<button type="button" data-section="accounting" class="${onAccounting ? "active" : ""}" aria-pressed="${onAccounting}">Accounting</button>`
    : "";
  if (data.accountingOnly) return books;
  return `${sales}${commissions}${books}`;
}

async function refreshAccounting() {
  const id = ++requestId;
  const params = new URLSearchParams();
  if (accounting.tab === "payroll") {
    params.set("tab", "payroll");
    if (accounting.period) params.set("period", accounting.period);
  } else if (accounting.jobId) {
    params.set("job", accounting.jobId);
  } else {
    if (accounting.company !== "all") params.set("company", accounting.company);
    if (accounting.rep !== "all") params.set("rep", accounting.rep);
    if (accounting.status !== "all") params.set("status", accounting.status);
    if (accounting.q) params.set("q", accounting.q);
    if (accounting.stage) params.set("stage", accounting.stage);
  }
  const response = await fetch(`/api/data/accounting?${accountingParams(params)}`, {
    credentials: "same-origin",
    cache: "no-store",
    headers: await clerkHeaders(),
  });
  if (id !== requestId || view.section !== "accounting") return;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    accounting.error = body.error || "Accounting could not be loaded.";
    if (current) render(current);
    return;
  }
  accounting.error = "";
  accounting.demoView = Boolean(body.demoView);
  if (body.approvalProcess === false) accounting.approvalProcess = false;
  else if (body.approvalProcess === true) accounting.approvalProcess = true;
  if (body.tab === "payroll") {
    accounting.payroll = body.payroll;
    accounting.period = body.payroll?.period?.start || accounting.period;
  } else if (body.tab === "job") {
    accounting.job = body.job;
    accounting.editingLines = null;
    accounting.jobId = body.job?.id || accounting.jobId;
  } else {
    accounting.list = body;
    accounting.job = null;
  }
  if (current) render(current);
}

async function markOpenedJobApproved(button) {
  const quote = accounting.job?.header?.zoho || accounting.job?.jobNo || "Job";
  try {
    const response = await fetch(`/api/data/accounting?${accountingParams(new URLSearchParams())}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(await clerkHeaders()) },
      body: JSON.stringify({ job: accounting.jobId, action: "admin-approved" }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      accounting.error = body.error || "The approval could not be saved.";
      if (button) {
        button.disabled = false;
        button.textContent = "Mark admin approved";
      }
      if (current) render(current);
      return;
    }
    accounting.error = "";
    accounting.job = null;
    accounting.jobId = "";
    accounting.stage = "approved";
    showApprovalToast(`${quote} marked admin approved`);
    await refreshAccounting();
  } catch {
    accounting.error = "The approval could not be saved.";
    if (button) {
      button.disabled = false;
      button.textContent = "Mark admin approved";
    }
    if (current) render(current);
  }
}

async function sendOpenedJob(button) {
  const quote = accounting.job?.header?.zoho || accounting.job?.jobNo || "Job";
  try {
    const response = await fetch(`/api/data/accounting?${accountingParams(new URLSearchParams())}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(await clerkHeaders()) },
      body: JSON.stringify({ job: accounting.jobId, action: "sent-to-rep" }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      accounting.error = body.error || "The send could not be saved.";
      if (button) {
        button.disabled = false;
        button.textContent = accounting.job?.workflow?.stage === "disputed" ? "Re-send to rep" : "Send to rep";
      }
      if (current) render(current);
      return;
    }
    accounting.error = "";
    accounting.job = null;
    accounting.jobId = "";
    accounting.stage = "waiting";
    showApprovalToast(`${quote} sent to rep`);
    await refreshAccounting();
  } catch {
    accounting.error = "The send could not be saved.";
    if (button) {
      button.disabled = false;
      button.textContent = "Send to rep";
    }
    if (current) render(current);
  }
}

async function postAccounting(payload) {
  const response = await fetch(`/api/data/accounting?${accountingParams(new URLSearchParams())}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", ...(await clerkHeaders()) },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    accounting.error = body.error || "The edit could not be saved.";
    if (current) render(current);
    return;
  }
  accounting.error = "";
  accounting.demoView = Boolean(body.demoView);
  if (body.job) {
    accounting.job = body.job;
    accounting.jobId = body.job?.id || accounting.jobId;
  }
  if (current) render(current);
}

function mergeAccountingForm(job, form) {
  const lines = (job.lines || []).map((line, index) => (form.lines?.[index] ? { ...line, ...form.lines[index] } : line));
  if ((form.lines || []).length > lines.length) {
    for (let index = lines.length; index < form.lines.length; index += 1) {
      if (form.lines[index]) lines.push(form.lines[index]);
    }
  }
  return {
    ...job,
    header: { ...job.header, ...form.header },
    amounts: { ...job.amounts, ...form.amounts },
    lines,
    touched: form.touched || [],
  };
}

function blankLine() {
  return { kind: "film", room: "", exposure: "", frame: "", pane: "", film: "", itemName: "", description: "", width: "", height: "", qty: "", sqft: "", sellPerSf: "", price: "", listPrice: "", pricingGroup: "", flags: "" };
}

function handleAccountingClick(event) {
  if (view.section !== "accounting" || !current || !seesAccounting(current)) return false;
  const tab = event.target.closest("[data-accounting-tab]");
  if (tab) {
    accounting.tab = tab.dataset.accountingTab === "payroll" ? "payroll" : "jobs";
    accounting.job = null;
    accounting.jobId = "";
    render(current);
    void refreshAccounting();
    return true;
  }
  const stage = event.target.closest("[data-accounting-stage]");
  if (stage) {
    accounting.stage = stage.dataset.accountingStage || "validate";
    accounting.job = null;
    accounting.jobId = "";
    void refreshAccounting();
    return true;
  }
  const filter = event.target.closest("[data-accounting-filter]");
  if (filter && event.type === "change") {
    accounting[filter.dataset.accountingFilter] = filter.value;
    void refreshAccounting();
    return true;
  }
  const action = event.target.closest("[data-accounting-action]")?.dataset.accountingAction;
  const open = event.target.closest("[data-accounting-job]");
  if (open) {
    accounting.jobId = open.dataset.accountingJob;
    accounting.tab = "jobs";
    render(current);
    void refreshAccounting();
    return true;
  }
  if (!action) return false;
  if (action === "back") {
    accounting.job = null;
    accounting.jobId = "";
    accounting.editingLines = null;
    render(current);
    void refreshAccounting();
    return true;
  }
  if (action === "period") {
    const shift = Number(event.target.closest("[data-accounting-action]").dataset.shift);
    const next = shift < 0 ? accounting.payroll?.previous : accounting.payroll?.next;
    if (next?.start) accounting.period = next.start;
    void refreshAccounting();
    return true;
  }
  if (action === "edit-lines" && accounting.job) {
    accounting.editingLines = "all";
    render(current);
    return true;
  }
  if (action === "edit-line" && accounting.job) {
    accounting.editingLines = Number(event.target.closest("[data-accounting-action]").dataset.line);
    render(current);
    return true;
  }
  if (action === "done-edit" && accounting.job) {
    accounting.job = mergeAccountingForm(accounting.job, readAccountingForm(document.getElementById("dash")));
    accounting.editingLines = null;
    render(current);
    return true;
  }
  if (action === "add-line" && accounting.job) {
    const job = mergeAccountingForm(accounting.job, readAccountingForm(document.getElementById("dash")));
    accounting.job = { ...job, lines: [...(job.lines || []), blankLine()] };
    accounting.editingLines = "all";
    render(current);
    return true;
  }
  if (action === "save" && accounting.jobId) {
    const job = mergeAccountingForm(accounting.job, readAccountingForm(document.getElementById("dash")));
    accounting.editingLines = null;
    void postAccounting({ job: accounting.jobId, header: job.header, lines: job.lines, amounts: job.amounts, touched: job.touched || [] });
    return true;
  }
  if (action === "revert" && accounting.jobId) {
    void postAccounting({ job: accounting.jobId, revert: true });
    return true;
  }
  if (action === "admin-approved" && accounting.jobId) {
    const button = event.target.closest("[data-accounting-action]");
    if (!button || button.disabled) return true;
    button.disabled = true;
    button.textContent = "Sending...";
    void markOpenedJobApproved(button);
    return true;
  }
  if (action === "sent" && accounting.jobId) {
    const button = event.target.closest("[data-accounting-action]");
    if (!button || button.disabled) return true;
    button.disabled = true;
    button.textContent = "Sending...";
    void sendOpenedJob(button);
    return true;
  }
  if (action === "mike") return true;
  if (action === "csv") {
    void downloadPayroll();
    return true;
  }
  return false;
}

async function downloadPayroll() {
  const params = new URLSearchParams({ tab: "payroll", format: "csv" });
  if (accounting.period) params.set("period", accounting.period);
  const response = await fetch(`/api/data/accounting?${accountingParams(params)}`, { credentials: "same-origin", cache: "no-store", headers: await clerkHeaders() });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.csv) {
    accounting.error = body.error || "The CSV could not be exported.";
    if (current) render(current);
    return;
  }
  const url = URL.createObjectURL(new Blob([body.csv], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = body.filename || "payroll.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function render(data) {
  rendering = true;
  try {
  painters.clear();
  clearCharts();
  updateViewToggle(data.demoRep || "", Boolean(data.personalDemo));
  const allowedAccounting = seesAccounting(data);
  const onAccounting = allowedAccounting && view.section === "accounting";
  const onCommissions = !onAccounting && data.commission?.status === "ready" && view.section === "commissions";
  document.getElementById("pageTitle").textContent = onAccounting
    ? "Accounting"
    : data.viewing
    ? `${data.viewing} · ${data.companyLabel}`
    : data.role === "admin"
      ? data.companyLabel || "Sales"
      : data.accountingOnly
        ? "Accounting"
        : `${data.viewer} · ${data.companyLabel || "Sales"}`;
  document.getElementById("pageSub").textContent = onAccounting
    ? data.personalDemo && view.mode === "demo"
      ? "Demo view. Jenny's demo rows only, so Approve and Accounting show the same jobs."
      : accounting.tab === "payroll"
      ? "One pay period at a time. Admin-approved commissions only."
      : "Every rep's commission jobs. Edits stay here and are not written back to Zoho."
    : onCommissions
    ? data.commission?.scope === "all"
      ? "Paid, scheduled, and unpaid commissions for every rep · SWT and SSG are listed separately"
      : "Paid, scheduled, and unpaid commissions · SWT and SSG are listed separately"
    : data.sgc
        ? `All companies · sheet ${data.year || "—"} vs ${data.summary?.priorYear || "prior"}`
        : data.empty
          ? "No sales file has been uploaded yet."
          : `Sheet ${data.year || "—"} · Month Sold · pre-fee totals`;
  document.getElementById("back").hidden = onAccounting || !data.viewing;
  const yearSelect = document.getElementById("yearSelect");
  yearSelect.innerHTML = (data.years || []).map((year) => `<option value="${esc(year)}">${esc(year)}</option>`).join("");
  if (data.year) yearSelect.value = data.year;
  yearSelect.disabled = onAccounting || onCommissions || !(data.years || []).length;
  yearSelect.parentElement.hidden = onAccounting;
  const companyChoices = data.companies || [];
  const showCompanyToggle = data.role === "admin" || companyChoices.length > 1;
  document.getElementById("companySwitch").innerHTML = onAccounting || !showCompanyToggle
    ? ""
    : companyChoices
    .map(
      (company) =>
        `<button type="button" data-company="${esc(company.id)}" class="${company.id === data.company ? "active" : ""}" aria-pressed="${company.id === data.company}">${esc(company.label)}</button>`,
    )
    .join("");
  document.getElementById("companySwitch").hidden = onAccounting || !showCompanyToggle;
  const sectionSwitch = document.getElementById("sectionSwitch");
  sectionSwitch.innerHTML = sectionButtons(data, onCommissions, onAccounting);
  if (onAccounting) {
    document.getElementById("dash").innerHTML = renderAccountingPage(accounting);
    return;
  }
  if (onCommissions) {
    document.getElementById("dash").innerHTML = commissionPage(data);
    return;
  }

  if (data.sgc) {
    document.getElementById("dash").innerHTML = sgcHtml(data.summary || {});
    drawSgcCharts(data.summary || {});
    return;
  }

  if (data.empty) {
    document.getElementById("dash").innerHTML = `<section class="card"><h2>Waiting for sales data</h2><p>${esc(data.message || "No sales file has been uploaded yet.")}</p></section>`;
    return;
  }

  const kpis = data.kpis;
  const monthKeys = [...new Set((data.jobs || []).map((job) => canonicalMonth(job.month, job.year)).filter(Boolean))].sort();
  const compareMonths = compareMonthKeys(data.jobs || []);
  document.getElementById("dash").innerHTML = `
    <section class="kpi-grid">
      <article class="kpi accent"><div class="label">Sales</div><div class="value" id="kpiSales">${money.format(kpis.sales)}</div><div class="hint">${kpis.jobs} jobs on sheet ${esc(data.year || "")}</div></article>
      <article class="kpi"><div class="label">Jobs</div><div class="value">${kpis.jobs}</div><div class="hint">Every row on this sheet tab</div></article>
      <article class="kpi"><div class="label">Average job</div><div class="value">${money.format(kpis.avg)}</div></article>
      <article class="kpi"><div class="label">${esc(kpis.monthLabel || "Latest month")}</div><div class="value">${money.format(kpis.monthSales)}</div><div class="hint">${kpis.monthJobs} jobs</div></article>
      <article class="kpi"><div class="label">Vs prior month</div><div class="value">${deltaHtml(kpis.mom)}</div></article>
      <article class="kpi"><div class="label">${kpis.priorYear ? `Vs sheet ${esc(kpis.priorYear)}` : "Prior sheet"}</div><div class="value">${kpis.yoy ? deltaHtml(kpis.yoy) : "—"}</div><div class="hint">${kpis.priorYear ? `${money.format(kpis.priorSales)} · ${kpis.priorJobs} jobs` : "No prior sheet tab"}</div></article>
    </section>
    ${kpis.noMonthJobs ? `<p class="notice">${kpis.noMonthJobs} jobs on this sheet have no Month Sold (${money.format(kpis.noMonthSales)}). They stay in the sheet total.</p>` : ""}
    ${careerCard(data)}
    <section class="grid-2">
      <article class="card"><h2>Monthly sales</h2><p class="caption">Grouped by Month Sold. Prior-year credits stay on this sheet tab.</p><div class="chart-wrap"><canvas id="monthChart"></canvas></div></article>
      <article class="card"><h2>Cumulative sales</h2><p class="caption">Running total for sheet ${esc(data.year || "")}.</p><div class="chart-wrap"><canvas id="cumChart"></canvas></div></article>
    </section>
    <section class="grid-2">
      <article class="card"><h2>States</h2><p class="caption">Top states by sales on this sheet.</p>${bars(data.states)}</article>
      <article class="card"><h2>Job type</h2><p class="caption">Residential, commercial, and the other types on the sheet.</p>${bars(data.types)}</article>
    </section>
    ${data.yoyMonths ? `<section class="card"><h2>Year over year</h2><p class="caption">Sheet ${esc(data.year)} against sheet ${esc(kpis.priorYear)}, matched on calendar month.</p><div class="chart-wrap"><canvas id="yoyChart"></canvas></div></section>` : ""}
    ${compareHtml(compareMonths)}
    ${data.leaderboard ? leaderboardHtml(data.leaderboard, yearsInJobs(data.jobs).length ? yearsInJobs(data.jobs) : data.years) : ""}
    <section class="card" id="allJobs"><h2>All jobs</h2><p class="caption">Every job on this sheet year, newest first.</p>
      <label class="job-search">Search <input id="jobSearch" type="search" value="${esc(jobQuery)}" placeholder="Job, rep, state, type" autocomplete="off" /></label>
      <div data-list-root="sales-jobs">${salesJobsBlock(data)}</div>
    </section>`;
  painters.set("sales-jobs", () => salesJobsBlock(data));
  if (data.leaderboard) painters.set("leaderboard", () => leaderboardTable(data.leaderboard));

  const latest = monthKeys[monthKeys.length - 1];
  const previous = monthKeys[monthKeys.length - 2];
  if (latest && previous) {
    document.getElementById("fromA").value = latest;
    document.getElementById("toA").value = latest;
    document.getElementById("fromB").value = previous;
    document.getElementById("toB").value = previous;
    renderCompare();
  }
  drawCharts(data);
  const career = careerSource(data);
  if (career) {
    const companies = careerCompanies(career.series);
    const currentCompany = companies.includes(data.company) ? data.company : "all";
    drawCareerChart(shownCareer(career.series, careerCompany === "all" ? "all" : currentCompany));
  }
  applyVersus(data);
  renderRepCompare();
  } finally {
    rendering = false;
  }
}

function approvalSection(data) {
  const approval = data?.commission?.approval;
  const count = approval?.items?.length || 0;
  const pages = Math.max(1, Math.ceil(count / 6));
  if (approvalPage > pages - 1) approvalPage = pages - 1;
  const open = openApproval(count);
  return renderApprovalSection(approval, { reset: Boolean(data?.personalDemo), open, page: approvalPage });
}

function openApproval(count) {
  if (count <= 0) return false;
  return isSectionOpen("approve", count, Number.MAX_SAFE_INTEGER);
}

function commissionPage(data) {
  const rendered = renderCommissionPage(omitQueuedPending(data.commission || {}), {
    year: view.commissionYear || "all",
    month: view.commissionMonth || "",
    now: new Date(),
  });
  view.commissionYear = rendered.year;
  view.commissionMonth = rendered.month;
  return `${approvalSection(data)}${rendered.html}`;
}

function drawCharts(data) {
  const labels = data.months.map((month) => month.label);
  chart(document.getElementById("monthChart"), {
    type: "bar",
    data: { labels, datasets: [{ label: "Sales", data: data.months.map((month) => month.sales), backgroundColor: "#1B2A4A" }] },
    options: {
      maintainAspectRatio: false,
      scales: { y: { beginAtZero: true } },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            afterBody(items) {
              const mom = data.months[items[0].dataIndex]?.mom;
              if (!mom) return "";
              const pct = mom.pct == null ? "" : ` / ${mom.pct > 0 ? "+" : ""}${mom.pct.toFixed(1)}%`;
              return `MoM ${signedMoney(mom.diff)}${pct}`;
            },
          },
        },
      },
    },
  });
  chart(document.getElementById("cumChart"), {
    type: "line",
    data: {
      labels: data.cumulative.map((month) => month.label),
      datasets: [{ label: "Cumulative sales", data: data.cumulative.map((month) => month.sales), borderColor: "#1B2A4A", backgroundColor: "#1B2A4A", tension: 0.25 }],
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } }, plugins: { legend: { display: false } } },
  });
  if (data.yoyMonths) {
    chart(document.getElementById("yoyChart"), {
      type: "bar",
      data: {
        labels: data.yoyMonths.map((month) => month.label),
        datasets: [
          { label: data.kpis.priorYear, data: data.yoyMonths.map((month) => month.previous), backgroundColor: "#8B98B3" },
          { label: data.year, data: data.yoyMonths.map((month) => month.current), backgroundColor: "#1B2A4A" },
        ],
      },
      options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
    });
  }
}

function salesJobs() {
  return (current?.jobs || [])
    .filter((job) => job.month)
    .map((job) => ({
      monthKey: canonicalMonth(job.month, job.year),
      charged: job.amount,
      commission: 0,
      jobType: job.type,
      state: job.state,
      status: "ok",
    }));
}

function renderCompare() {
  const root = document.getElementById("compareOut");
  if (!root || !current) return;
  const jobs = salesJobs();
  const rangeA = { start: document.getElementById("fromA").value, end: document.getElementById("toA").value };
  const rangeB = { start: document.getElementById("fromB").value, end: document.getElementById("toB").value };
  const { a, b } = comparePeriods(jobs, rangeA, rangeB);
  const direction = orientPeriods(a, b);
  const sales = periodChange(a, b, (period) => period.sales);
  const count = periodChange(a, b, (period) => period.count);
  const avg = periodChange(a, b, (period) => period.avg);
  const types = typeRows(a, b);
  const states = topStates(a, b);
  root.innerHTML = `
    <h2 style="margin-top:16px">${esc(direction.label)}</h2>
    <div class="scroll"><table class="compare-table"><thead><tr><th></th><th>${esc(direction.earlierLabel)}</th><th>${esc(direction.laterLabel)}</th><th>Change</th></tr></thead><tbody>
      <tr><td>Sales</td><td class="money">${money.format(direction.earlier.sales)}</td><td class="money">${money.format(direction.later.sales)}</td><td>${deltaHtml(sales)}</td></tr>
      <tr><td>Jobs</td><td>${direction.earlier.count}</td><td>${direction.later.count}</td><td>${deltaHtml(count, false)}</td></tr>
      <tr><td>Average</td><td class="money">${money.format(direction.earlier.avg)}</td><td class="money">${money.format(direction.later.avg)}</td><td>${deltaHtml(avg)}</td></tr>
      ${types
        .map(
          (row) =>
            `<tr><td>${esc(row.name)}</td><td class="money">${money.format(row.earlier.sales)}</td><td class="money">${money.format(row.later.sales)}</td><td>${deltaHtml(row.change)}</td></tr>`,
        )
        .join("")}
      ${states
        .map(
          (row) =>
            `<tr><td>${esc(row.state)}</td><td class="money">${money.format(row.earlier.sales)}</td><td class="money">${money.format(row.later.sales)}</td><td>${deltaHtml(row.change)}</td></tr>`,
        )
        .join("")}
    </tbody></table></div>
    <div class="chart-wrap" style="margin-top:12px"><canvas id="compareChart"></canvas></div>`;
  chart(document.getElementById("compareChart"), {
    type: "bar",
    data: {
      labels: ["Sales"],
      datasets: [
        { label: direction.earlierLabel, data: [direction.earlier.sales], backgroundColor: "#4E628A" },
        { label: direction.laterLabel, data: [direction.later.sales], backgroundColor: "#1B2A4A" },
      ],
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
  });
}

function selectedVersusReps() {
  return [...document.querySelectorAll("[data-versus='rep']:checked")].map((box) => ({
    repKey: box.value,
    name: box.dataset.versusName,
  }));
}

function versusPeriod(suffix) {
  const mode = document.getElementById("versusMode").value;
  return {
    mode,
    year: document.getElementById(suffix ? "versusYear2" : "versusYear").value,
    month: Number(document.getElementById(suffix ? "versusMonth2" : "versusMonth").value),
    quarter: Number(document.getElementById(suffix ? "versusQuarter2" : "versusQuarter").value),
  };
}

function showVersusFields() {
  const mode = document.getElementById("versusMode")?.value;
  const second = document.getElementById("versusSecond")?.checked;
  const month = mode === "month";
  const quarter = mode === "quarter";
  document.getElementById("versusMonthWrap").hidden = !month;
  document.getElementById("versusQuarterWrap").hidden = !quarter;
  document.getElementById("versusYear2Wrap").hidden = !second;
  document.getElementById("versusMonth2Wrap").hidden = !second || !month;
  document.getElementById("versusQuarter2Wrap").hidden = !second || !quarter;
}

function applyVersus(data) {
  const year = document.getElementById("versusYear");
  if (!year) return;
  const saved = view.versus;
  document.getElementById("versusMode").value = saved?.mode || "month";
  year.value = saved?.year || data.year || year.value;
  document.getElementById("versusMonth").value = saved?.month || "8";
  document.getElementById("versusQuarter").value = saved?.quarter || "1";
  document.getElementById("versusSecond").checked = Boolean(saved?.second);
  if (saved?.year2) document.getElementById("versusYear2").value = saved.year2;
  if (saved?.month2) document.getElementById("versusMonth2").value = saved.month2;
  if (saved?.quarter2) document.getElementById("versusQuarter2").value = saved.quarter2;
}

function rememberVersus() {
  const mode = document.getElementById("versusMode");
  if (!mode) return;
  view.versus = {
    mode: mode.value,
    year: document.getElementById("versusYear").value,
    month: document.getElementById("versusMonth").value,
    quarter: document.getElementById("versusQuarter").value,
    second: document.getElementById("versusSecond").checked,
    year2: document.getElementById("versusYear2").value,
    month2: document.getElementById("versusMonth2").value,
    quarter2: document.getElementById("versusQuarter2").value,
  };
}

function renderRepCompare() {
  const root = document.getElementById("repCompare");
  const canvas = document.getElementById("repCompareChart");
  if (!root || !current?.leaderboard || !document.getElementById("versusMode")) return;
  rememberVersus();
  showVersusFields();
  const reps = selectedVersusReps();
  if (reps.length < 2) {
    root.innerHTML = `<p class="notice">Select at least two reps.</p>`;
    const existing = typeof Chart !== "undefined" && Chart.getChart?.(canvas);
    if (existing) existing.destroy();
    return;
  }
  const periods = [versusPeriod(false)];
  if (document.getElementById("versusSecond").checked) periods.push(versusPeriod(true));
  const result = compareReps(current.jobs || [], { reps, periods });
  const two = result.periods.length === 2;
  const header = two
    ? `<th>${esc(result.periods[0].label)} jobs</th><th>${esc(result.periods[0].label)} sales</th><th>${esc(result.periods[1].label)} jobs</th><th>${esc(result.periods[1].label)} sales</th><th>Second − first</th>`
    : `<th>Jobs</th><th>Sales</th>`;
  const body = result.periods[0].rows
    .map((row, index) => {
      const other = two ? result.periods[1].rows[index] : null;
      const delta = other ? deltaHtml(change(other.sales, row.sales)) : "";
      return `<tr><td>${esc(row.name)}</td>${
        two
          ? `<td>${row.jobs}</td><td class="money">${money.format(row.sales)}</td><td>${other.jobs}</td><td class="money">${money.format(other.sales)}</td><td>${delta}</td>`
          : `<td>${row.jobs}</td><td class="money">${money.format(row.sales)}</td>`
      }</tr>`;
    })
    .join("");
  root.innerHTML = `<div class="scroll"><table class="jobs"><thead><tr><th>Rep</th>${header}</tr></thead><tbody>${body}</tbody></table></div>`;
  chart(canvas, {
    type: "bar",
    data: {
      labels: result.periods[0].rows.map((row) => row.name),
      datasets: result.periods.map((period, index) => ({
        label: period.label,
        data: period.rows.map((row) => row.sales),
        backgroundColor: index === 0 ? "#1B2A4A" : "#4E628A",
      })),
    },
    options: { maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
  });
  root.dataset.period = result.periods.map((period) => periodLabel(period)).join("|");
}

function applyPreset(kind) {
  const keys = [...new Set((current?.jobs || []).map((job) => canonicalMonth(job.month, job.year)).filter(Boolean))].sort();
  const preset = presets(keys)[kind];
  if (!preset) return;
  for (const button of document.querySelectorAll("[data-preset]")) {
    const on = button.dataset.preset === kind;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", on ? "true" : "false");
  }
  document.getElementById("fromA").value = preset.a.start;
  document.getElementById("toA").value = preset.a.end;
  document.getElementById("fromB").value = preset.b.start;
  document.getElementById("toB").value = preset.b.end;
  renderCompare();
}

function clerkFrontendHost(publishableKey) {
  const match = /^pk_(?:test|live)_(.+)$/.exec(String(publishableKey || "").trim());
  if (!match) return "";
  try {
    const padded = match[1] + "=".repeat((4 - (match[1].length % 4)) % 4);
    const decoded = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
    if (!decoded.endsWith("$")) return "";
    const host = decoded.slice(0, -1);
    return /^[a-z0-9.-]+$/i.test(host) ? host : "";
  } catch {
    return "";
  }
}

function loadScript(src, dataset) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.async = true;
    script.crossOrigin = "anonymous";
    if (dataset) {
      for (const [key, value] of Object.entries(dataset)) script.dataset[key] = value;
    }
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(src));
    };
    document.head.appendChild(script);
  });
}

function clerkScriptSources(publishableKey) {
  const host = clerkFrontendHost(publishableKey);
  const sources = [];
  if (host) {
    sources.push({
      ui: `https://${host}/npm/@clerk/ui@1/dist/ui.browser.js`,
      clerk: `https://${host}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`,
    });
  }
  sources.push({
    ui: "https://cdn.jsdelivr.net/npm/@clerk/ui@1/dist/ui.browser.js",
    clerk: "https://cdn.jsdelivr.net/npm/@clerk/clerk-js@6/dist/clerk.browser.js",
  });
  return sources;
}

async function loadClerkBrowser(publishableKey) {
  let lastError = null;
  for (const source of clerkScriptSources(publishableKey)) {
    try {
      if (!window.__internal_ClerkUICtor) await loadScript(source.ui);
      if (!window.Clerk) {
        await loadScript(source.clerk, { clerkPublishableKey: publishableKey });
      }
      const clerk = clerkGlobal(publishableKey);
      if (clerk && window.__internal_ClerkUICtor) return clerk;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Clerk did not load");
}

function clerkGlobal(publishableKey) {
  const value = window.Clerk;
  if (value && typeof value.load === "function" && typeof value.mountSignIn === "function") return value;
  if (typeof value === "function") {
    window.Clerk = new value(publishableKey);
    return window.Clerk;
  }
  return null;
}

function signInProps() {
  const here = `${window.location.pathname}${window.location.search}`;
  return {
    routing: "hash",
    fallbackRedirectUrl: here,
    signUpFallbackRedirectUrl: here,
  };
}

function updateViewToggle(name, personalDemo) {
  const group = document.getElementById("viewSwitch");
  if (!group) return;
  if (!name || (HIDE_ADMIN_TOGGLE_FOR_JENNY && personalDemo)) {
    group.hidden = true;
    group.innerHTML = "";
    return;
  }
  const personal = view.mode === "demo";
  const personalLabel = personalDemo ? `Demo view (${esc(name)})` : "My sales";
  group.hidden = false;
  group.innerHTML = `<button type="button" data-dashboard-view="admin" class="${personal ? "" : "active"}" aria-pressed="${personal ? "false" : "true"}">Admin view</button><button type="button" data-dashboard-view="demo" class="${personal ? "active" : ""}" aria-pressed="${personal ? "true" : "false"}">${personalLabel}</button>`;
}

function showClerkDenied() {
  showGate();
  const denied = document.getElementById("clerkDenied");
  const button = document.getElementById("clerkSignOut");
  const mount = document.getElementById("clerkSignIn");
  hideUnconfigured();
  if (denied) {
    denied.hidden = false;
    denied.textContent = "This email isn't set up for the dashboard.";
  }
  if (button) button.hidden = false;
  if (mount) mount.hidden = true;
}

function hideClerkDenied() {
  const denied = document.getElementById("clerkDenied");
  const button = document.getElementById("clerkSignOut");
  if (denied) denied.hidden = true;
  if (button) button.hidden = true;
}

async function clerkHeaders() {
  const session = window.Clerk?.session;
  if (!session || typeof session.getToken !== "function") return {};
  try {
    const token = await session.getToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

function mountClerkSignIn() {
  const clerk = window.Clerk;
  const mount = document.getElementById("clerkSignIn");
  const denied = document.getElementById("clerkDenied");
  if (!clerk || !mount || typeof clerk.mountSignIn !== "function") return;
  if (denied && !denied.hidden) return;
  mount.hidden = false;
  try {
    clerk.unmountSignIn?.(mount);
  } catch {
    // The node was not mounted yet.
  }
  try {
    clerk.mountSignIn(mount, signInProps());
    hideUnconfigured();
  } catch {
    showUnconfigured();
  }
}

let clerkEntry = null;
let signingOut = false;

function enterFromClerk() {
  if (signingOut) return Promise.resolve();
  if (document.getElementById("app").classList.contains("visible")) return Promise.resolve();
  if (!clerkEntry) clerkEntry = enterFromClerkOnce().finally(() => {
    clerkEntry = null;
  });
  return clerkEntry;
}

async function enterFromClerkOnce() {
  if (document.getElementById("app").classList.contains("visible")) return;
  const response = await fetch("/api/auth/session", {
    credentials: "same-origin",
    headers: await clerkHeaders(),
  });
  const body = await response.json().catch(() => ({}));
  if (document.getElementById("app").classList.contains("visible")) return;
  if (body.clerk === "not_allowlisted") {
    showClerkDenied();
    return;
  }
  if (!response.ok) return;
  demoRep = body.demoRep || null;
  view.mode = demoRep ? storedView() : "admin";
  if (HIDE_ADMIN_TOGGLE_FOR_JENNY && String(demoRep || "").trim().toLowerCase() === "jenny") view.mode = "demo";
  hideClerkDenied();
  view.company = null;
  view.year = null;
  view.rep = null;
  view.section = "sales";
  showApp();
  await load();
}

async function setupClerk() {
  let config;
  try {
    const response = await fetch("/api/auth/clerk-config", { credentials: "same-origin" });
    if (!response.ok) {
      showUnconfigured();
      return;
    }
    config = await response.json();
  } catch {
    showUnconfigured();
    return;
  }
  if (!config?.enabled || !config.publishableKey) {
    showUnconfigured();
    return;
  }
  let clerk;
  try {
    clerk = await loadClerkBrowser(config.publishableKey);
    await clerk.load({
      ui: { ClerkUI: window.__internal_ClerkUICtor },
    });
  } catch {
    showUnconfigured();
    return;
  }
  clerk.addListener((resources) => {
    if (resources?.session && !signingOut) void enterFromClerk();
  });
  if (clerk.session) {
    await enterFromClerk();
    return;
  }
  mountClerkSignIn();
}

async function signOut() {
  if (signingOut) return;
  signingOut = true;
  current = null;
  view.company = null;
  view.year = null;
  view.rep = null;
  view.section = "sales";
  hideClerkDenied();
  showGate();
  try {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    } catch {
      // Still sign out of Clerk so the next person does not inherit the email session.
    }
    const clerk = window.Clerk;
    if (clerk && typeof clerk.signOut === "function") {
      try {
        const here = `${window.location.origin}${window.location.pathname}${window.location.search}`;
        await clerk.signOut({ redirectUrl: here });
      } catch {
        // The access-code cookie is already cleared.
      }
    }
    mountClerkSignIn();
  } finally {
    signingOut = false;
  }
}

function listRoot(id) {
  return document.querySelector(`[data-list-root="${id}"]`);
}

function refreshCommission() {
  if (!current || view.section !== "commissions" || current.commission?.status !== "ready") return;
  const y = window.scrollY;
  rendering = true;
  try {
    document.getElementById("dash").innerHTML = commissionPage(current);
  } finally {
    rendering = false;
  }
  window.scrollTo(0, y);
}

function refreshOpenList(id) {
  const paint = painters.get(id);
  const root = listRoot(id);
  if (paint && root) {
    root.innerHTML = paint();
    return;
  }
  refreshCommission();
}

function handleListClick(event) {
  const collapse = event.target.closest("[data-collapse]");
  if (collapse) {
    setSectionOpen(collapse.dataset.collapse, collapse.getAttribute("aria-expanded") !== "true");
    refreshCommission();
    return true;
  }
  const button = event.target.closest("[data-list-action]");
  if (!button) return false;
  const footer = button.closest("[data-list-id]");
  if (!footer) return false;
  const id = footer.dataset.listId;
  applyListAction(id, button.dataset.listAction, Number(footer.dataset.listTotal), Number(footer.dataset.listLimit), Number(footer.dataset.listStep));
  refreshOpenList(id);
  return true;
}

function approvalError(node, message) {
  if (!node) return;
  node.hidden = false;
  node.textContent = message || "Could not save that response.";
}

function showApprovalToast(message) {
  let toast = document.querySelector("[data-approval-toast-live]");
  if (!toast) {
    toast = document.createElement("p");
    toast.className = "approval-toast";
    toast.dataset.approvalToastLive = "yes";
    document.body.appendChild(toast);
  }
  toast.hidden = false;
  toast.textContent = message;
  window.clearTimeout(showApprovalToast.timer);
  showApprovalToast.timer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

function removeAnsweredCard(card) {
  const approval = current?.commission?.approval;
  if (!approval) return;
  const id = card.dataset.approvalId;
  const gone = (approval.items || []).find((item) => item.id === id);
  approval.items = (approval.items || []).filter((item) => item.id !== id);
  if (gone) {
    approval.answered = [...(approval.answered || []), { company: gone.company, jobNo: gone.jobNo || "", quote: gone.quote || "" }];
  }
  approvalPage = approvalPageAfterRemoval(approvalPage, approval.items.length);
}

async function uploadDisputeFiles(card) {
  const files = approvalFiles(card);
  const problem = approvalFileError(files);
  if (problem) throw new Error(problem);
  const attachments = [];
  for (const file of files) {
    const response = await fetch("/api/data/dispute-attachment", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(await clerkHeaders()) },
      body: JSON.stringify({
        company: card.dataset.approvalCompany,
        jobNo: card.dataset.approvalJob,
        quote: card.dataset.approvalQuote,
        filename: file.name,
        contentType: file.type,
        data: await fileToBase64(file),
        view: view.mode === "demo" && demoRep ? "demo" : undefined,
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || "Could not save that attachment.");
    attachments.push(body.attachment);
  }
  return attachments;
}

async function downloadDisputeAttachment(id, filename) {
  const response = await fetch(`/api/data/dispute-attachment?id=${encodeURIComponent(id)}`, {
    credentials: "same-origin",
    cache: "no-store",
    headers: await clerkHeaders(),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || "Could not download that attachment.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename || "attachment";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function submitApproval(button) {
  const card = button.closest("[data-approval-id]");
  const decision = approvalDecisionFrom(button, card);
  if (!decision || !beginApprovalSend(card)) return;
  const note = approvalNote(card);
  try {
    const attachments = decision === "dispute" ? await uploadDisputeFiles(card) : [];
    const response = await fetch("/api/data/approval", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(await clerkHeaders()) },
      body: JSON.stringify({
        decision,
        company: card.dataset.approvalCompany,
        jobNo: card.dataset.approvalJob,
        quote: card.dataset.approvalQuote,
        note,
        attachments,
        view: view.mode === "demo" && demoRep ? "demo" : undefined,
      }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      failApprovalSend(card, decision, body.error || "Could not save that response.");
      return;
    }
    card.classList.add("approval-leaving");
    await new Promise((resolve) => window.setTimeout(resolve, 220));
    const quote = card.dataset.approvalQuote || card.dataset.approvalJob || "Commission";
    removeAnsweredCard(card);
    if (current) render(current);
    showApprovalToast(`${quote} sent to accounting`);
  } catch (error) {
    failApprovalSend(card, decision, error?.message || "Could not save that response.");
  }
}

async function resetDemoApprovals() {
  const root = document.getElementById("approve");
  const error = root?.querySelector("[data-approval-reset-error]");
  if (typeof window.confirm === "function" && !window.confirm("Reset the demo responses? Agree and dispute notes on these demo commissions will be cleared.")) return;
  if (error) error.hidden = true;
  try {
    const response = await fetch("/api/data/approval", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(await clerkHeaders()) },
      body: JSON.stringify({ action: "reset-demo", view: "demo" }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      approvalError(error, body.error || "Could not reset the demo responses.");
      return;
    }
    await load();
  } catch {
    approvalError(error, "Could not reset the demo responses.");
  }
}

if (typeof document !== "undefined") {
document.body.addEventListener("click", (event) => {
  const approvalDecision = event.target.closest("[data-approval-decision]");
  if (approvalDecision) {
    void submitApproval(approvalDecision);
    return;
  }
  const approvalRetry = event.target.closest("[data-approval-retry]");
  if (approvalRetry) {
    void submitApproval(approvalRetry);
    return;
  }
  const attachmentButton = event.target.closest("[data-dispute-attachment]");
  if (attachmentButton) {
    void downloadDisputeAttachment(attachmentButton.dataset.disputeAttachment, attachmentButton.textContent).catch((error) => {
      accounting.error = error?.message || "Could not download that attachment.";
      if (current) render(current);
    });
    return;
  }
  const noteToggle = event.target.closest("[data-approval-note-toggle]");
  if (noteToggle) {
    const label = noteToggle.parentElement?.querySelector(".approval-note-label");
    if (label) label.hidden = false;
    noteToggle.hidden = true;
    label?.querySelector("textarea")?.focus();
    return;
  }
  const mathToggle = event.target.closest("[data-approval-math]");
  if (mathToggle) {
    const pop = mathToggle.parentElement?.querySelector(".approval-math-pop");
    const open = pop?.hidden !== false;
    if (pop) pop.hidden = !open;
    mathToggle.setAttribute("aria-expanded", open ? "true" : "false");
    return;
  }
  const approvalReset = event.target.closest("[data-approval-reset]");
  if (approvalReset) {
    void resetDemoApprovals();
    return;
  }
  const approvalPageButton = event.target.closest("[data-approval-page]");
  if (approvalPageButton && !approvalPageButton.disabled) {
    approvalPage += approvalPageButton.dataset.approvalPage === "next" ? 1 : -1;
    if (approvalPage < 0) approvalPage = 0;
    refreshCommission();
    return;
  }
  if (handleListClick(event)) return;
  if (handleAccountingClick(event)) return;
  const dashboardView = event.target.closest("[data-dashboard-view]");
  if (dashboardView && demoRep) {
    if (HIDE_ADMIN_TOGGLE_FOR_JENNY && current?.personalDemo) return;
    const next = dashboardView.dataset.dashboardView === "demo" ? "demo" : "admin";
    view.mode = next;
    rememberView(next);
    if (next === "demo") {
      view.rep = null;
      view.section = "sales";
      view.company = null;
      view.year = null;
    }
    load();
    return;
  }
  const section = event.target.closest("[data-section]");
  if (section && current) {
    if (section.dataset.section === "accounting" && seesAccounting(current)) {
      view.section = "accounting";
      render(current);
      void refreshAccounting();
      return;
    }
    view.section = section.dataset.section === "commissions" ? "commissions" : "sales";
    render(current);
    return;
  }
  const careerButton = event.target.closest("[data-career-company]");
  if (careerButton && current) {
    careerCompany = careerButton.dataset.careerCompany || "all";
    refreshCareer(current);
    return;
  }
  const company = event.target.closest("[data-company]");
  if (company) {
    view.company = company.dataset.company;
    view.year = null;
    view.versus = null;
    careerRep = "";
    careerCompany = "all";
    load();
    return;
  }
  const rep = event.target.closest("[data-rep]");
  if (rep && current?.role === "admin") {
    view.rep = rep.dataset.rep;
    view.section = "sales";
    load();
    return;
  }
  if (event.target.id === "back") {
    view.rep = null;
    view.section = "sales";
    load();
  }
  if (event.target.id === "signOut" || event.target.id === "clerkSignOut") {
    void signOut();
  }
  if (event.target.dataset.preset) applyPreset(event.target.dataset.preset);
});

document.body.addEventListener("input", (event) => {
  if (event.target?.dataset?.path) event.target.dataset.touched = "yes";
  if (rendering || event.target.id !== "jobSearch") return;
  jobQuery = event.target.value;
  resetListLimit("sales-jobs");
  refreshOpenList("sales-jobs");
});

document.body.addEventListener("change", (event) => {
  if (event.target?.dataset?.path) event.target.dataset.touched = "yes";
  if (handleAccountingClick(event)) return;
  const fileInput = event.target.closest?.("[data-approval-files]");
  if (fileInput) {
    const card = fileInput.closest("[data-approval-id]");
    const list = card?.querySelector("[data-approval-file-list]");
    const files = approvalFiles(card);
    const problem = approvalFileError(files);
    if (list) list.textContent = problem || describeApprovalFiles(files);
    return;
  }
  if ((event.target.id === "commissionMonth" || event.target.id === "commissionYear") && !rendering && current) {
    resetPageLists();
    if (event.target.id === "commissionMonth") view.commissionMonth = event.target.value;
    if (event.target.id === "commissionYear") view.commissionYear = event.target.value;
    render(current);
    return;
  }
  if (event.target.id === "careerRep" && !rendering && current) {
    careerRep = event.target.value;
    careerCompany = "all";
    render(current);
    return;
  }
  if (event.target.id === "yearSelect" && !rendering && event.target.value !== view.year) {
    view.year = event.target.value;
    load();
  }
  if (event.target.closest?.("[data-compare]")) renderCompare();
  if (event.target.closest?.("[data-versus]")) renderRepCompare();
});

  showGate();
  setupClerk();
}
