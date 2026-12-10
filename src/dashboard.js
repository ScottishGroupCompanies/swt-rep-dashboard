import { change, comparePeriods, orientPeriods, periodChange, presets, topStates, typeRows } from "./compare.js";
import { currentMonthKey, monthCommission, monthOptions } from "./commission-months.js";
import { canonicalMonth } from "./months.js";
import { compareReps, periodLabel } from "./rep-compare.js";

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const view = { company: null, year: null, rep: null };
let current = null;
let charts = [];
let requestId = 0;
let rendering = false;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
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
  if (existing) existing.destroy();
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

async function loadNames() {
  const error = document.getElementById("gateError");
  const select = document.getElementById("name");
  try {
    const response = await fetch("/api/auth/names", { credentials: "same-origin" });
    const body = await response.json();
    if (!response.ok) {
      error.textContent = body.error || "Sign-in is not available.";
      select.innerHTML = `<option value="">Sign-in unavailable</option>`;
      return;
    }
    select.innerHTML = `<option value="">Choose your name</option>${body.names
      .map((name) => `<option value="${esc(name)}">${esc(name)}</option>`)
      .join("")}`;
    error.textContent = "";
  } catch {
    error.textContent = "Sign-in is not available.";
  }
}

async function load() {
  const id = ++requestId;
  const params = new URLSearchParams();
  if (view.company) params.set("company", view.company);
  if (view.year) params.set("year", view.year);
  if (view.rep) params.set("rep", view.rep);
  const response = await fetch(`/api/data/dashboard?${params}`, {
    credentials: "same-origin",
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
      await loadNames();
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
  if (body.company) view.company = body.company;
  if (body.year) view.year = body.year;
  render(body);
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

function jobRows(jobs) {
  if (!jobs.length) return `<tr><td colspan="7">No jobs on this sheet year.</td></tr>`;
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
      </tr>`;
    })
    .join("");
}

function leaderboardHtml(rows, years) {
  const yearOptions = (years || []).map((year) => `<option value="${esc(year)}">${esc(year)}</option>`).join("");
  const monthOptions = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    .map((name, index) => `<option value="${index + 1}">${name}</option>`)
    .join("");
  const quarterOptions = [1, 2, 3, 4].map((quarter) => `<option value="${quarter}">Q${quarter}</option>`).join("");
  return `<section class="card"><h2>Leaderboard</h2><p class="caption">Everyone on this company sheet, including inactive reps and codes with no login. Names are first names.</p>
    <div class="scroll"><table class="jobs"><thead><tr><th>Rep</th><th>Sales</th><th>Jobs</th><th></th></tr></thead><tbody>
    ${rows
      .map((row) => {
        const flag = !row.active ? `<span class="pill warn">Inactive</span>` : !row.login ? `<span class="pill muted">No login</span>` : "";
        const name = row.house
          ? esc(row.name)
          : `<button type="button" class="name-button" data-rep="${esc(row.repKey)}">${esc(row.name)}</button>`;
        const open = row.house ? "" : `<button type="button" data-rep="${esc(row.repKey)}">Open</button>`;
        return `<tr><td>${name} ${flag}</td><td class="money">${money.format(row.sales)}</td><td>${row.jobs}</td><td>${open}</td></tr>`;
      })
      .join("")}
    </tbody></table></div>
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
  const companies = summary.companies || [];
  const total = summary.total || { sales2025: 0, sales2026: 0, jobs2025: 0, jobs2026: 0, avg2026: 0, yoy: null };
  const ytd = summary.ytd;
  const companyRows = [...companies, { ...total, label: "SGC total", id: "SGC" }]
    .map(
      (row) => `<tr>
        <td>${esc(row.label)}</td>
        <td class="money">${money.format(row.sales2025)}</td>
        <td>${row.jobs2025}</td>
        <td class="money">${money.format(row.sales2026)}</td>
        <td>${row.jobs2026}</td>
        <td class="money">${money.format(row.avg2026 || 0)}</td>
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
      <article class="kpi accent"><div class="label">2026 sales</div><div class="value">${money.format(total.sales2026)}</div><div class="hint">${total.jobs2026} jobs · avg ${money.format(total.avg2026 || 0)}</div></article>
      <article class="kpi"><div class="label">2025 sales</div><div class="value">${money.format(total.sales2025)}</div><div class="hint">${total.jobs2025} jobs · full sheet year</div></article>
      <article class="kpi"><div class="label">2026 vs 2025</div><div class="value">${deltaHtml(total.yoy)}</div><div class="hint">Full sheet tabs</div></article>
      <article class="kpi"><div class="label">2026 through ${esc(ytd?.through || "—")}</div><div class="value">${ytd ? money.format(ytd.sales2026) : "—"}</div><div class="hint">${ytd ? `${ytd.jobs2026} jobs` : "No 2026 dates yet"}</div></article>
      <article class="kpi"><div class="label">2025 through ${esc(ytd?.through || "—")}</div><div class="value">${ytd ? money.format(ytd.sales2025) : "—"}</div><div class="hint">${ytd ? `${ytd.jobs2025} jobs` : ""}</div></article>
      <article class="kpi"><div class="label">Same-date change</div><div class="value">${ytd ? deltaHtml(ytd.yoy) : "—"}</div><div class="hint">2026 year to date vs 2025 to the same date</div></article>
    </section>
    <section class="card"><h2>2025 vs 2026</h2><p class="caption">Every job on each sheet tab. 2025 is the finished year. Change is 2026 minus 2025.</p>
      <div class="scroll"><table class="jobs"><thead><tr><th>Company</th><th>2025 sales</th><th>2025 jobs</th><th>2026 sales</th><th>2026 jobs</th><th>2026 avg</th><th>Change</th></tr></thead><tbody>${companyRows}</tbody></table></div>
    </section>
    <section class="grid-2">
      <article class="card"><h2>2026 mix</h2><p class="caption">Share of combined 2026 sales.</p><div class="chart-wrap sm"><canvas id="sgcMix"></canvas></div>${bars((summary.mix || []).map((row) => ({ name: row.id, sales: row.sales })))}</article>
      <article class="card"><h2>Quarters</h2><p class="caption">Calendar quarters of Month Sold on each sheet year.</p><div class="chart-wrap sm"><canvas id="sgcQuarters"></canvas></div></article>
    </section>
    <section class="card"><h2>Months</h2><p class="caption">Combined Month Sold, 2025 and 2026.</p><div class="chart-wrap"><canvas id="sgcMonths"></canvas></div></section>
    <section class="card"><h2>Top reps</h2><p class="caption">Highest 2026 sales across all three companies. The same full name is one row.</p>
      <div class="scroll"><table class="jobs"><thead><tr><th>Rep</th><th>Companies</th><th>Sales</th><th>Jobs</th></tr></thead><tbody>${leaders || `<tr><td colspan="4">No 2026 jobs.</td></tr>`}</tbody></table></div>
    </section>
    <section class="card"><h2>Top job</h2><p class="caption">Largest 2026 job, then the largest in each company.</p>
      <div class="scroll"><table class="jobs"><thead><tr><th>Company</th><th>Job</th><th>Rep</th><th>Date sold</th><th>Amount</th></tr></thead><tbody>
        ${summary.topJob ? `<tr><td>SGC</td><td>${esc(summary.topJob.name)}</td><td>${esc(summary.topJob.rep)}</td><td>${esc(summary.topJob.date || "—")}</td><td class="money">${money.format(summary.topJob.amount)}</td></tr>` : ""}
        ${(summary.topByCompany || []).map(jobLine).join("")}
      </tbody></table></div>
    </section>
    ${(summary.states || []).length ? `<section class="card"><h2>States</h2><p class="caption">Top states by 2026 sales.</p>${bars(summary.states)}</section>` : ""}`;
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
        { label: "2025", data: quarters.map((row) => row.sales2025), backgroundColor: "#8B98B3" },
        { label: "2026", data: quarters.map((row) => row.sales2026), backgroundColor: "#1B2A4A" },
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
        { label: "2025", data: months.map((row) => row.sales2025), backgroundColor: "#8B98B3" },
        { label: "2026", data: months.map((row) => row.sales2026), backgroundColor: "#1B2A4A" },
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

function render(data) {
  rendering = true;
  try {
  clearCharts();
  const onCommissions = data.commission?.status === "ready" && view.section === "commissions";
  document.getElementById("pageTitle").textContent = data.viewing
    ? `${data.viewing} · ${data.companyLabel}`
    : data.role === "admin"
      ? data.companyLabel || "Sales"
      : `${data.viewer} · ${data.companyLabel || "Sales"}`;
  document.getElementById("pageSub").textContent = onCommissions
    ? data.commission?.scope === "all"
      ? "Admin-approved commissions for every rep · SWT and SSG are listed separately"
      : "Admin-approved commissions · SWT and SSG are listed separately"
    : data.sgc
        ? "All companies · 2025 and 2026 sheet tabs"
        : data.empty
          ? "No sales file has been uploaded yet."
          : `Sheet ${data.year || "—"} · Month Sold · pre-fee totals`;
  document.getElementById("back").hidden = !data.viewing;
  const yearSelect = document.getElementById("yearSelect");
  yearSelect.innerHTML = (data.years || []).map((year) => `<option value="${esc(year)}">${esc(year)}</option>`).join("");
  if (data.year) yearSelect.value = data.year;
  yearSelect.disabled = onCommissions || Boolean(data.sgc) || !(data.years || []).length;
  document.getElementById("companySwitch").innerHTML = (data.companies || [])
    .map(
      (company) =>
        `<button type="button" data-company="${esc(company.id)}" class="${company.id === data.company ? "active" : ""}" aria-pressed="${company.id === data.company}">${esc(company.label)}</button>`,
    )
    .join("");
  const sectionSwitch = document.getElementById("sectionSwitch");
  sectionSwitch.innerHTML = data.commission?.status === "ready"
    ? `<button type="button" data-section="sales" class="${onCommissions ? "" : "active"}" aria-pressed="${!onCommissions}">Sales</button><button type="button" data-section="commissions" class="${onCommissions ? "active" : ""}" aria-pressed="${onCommissions}">Commissions</button>`
    : "";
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
    ${data.leaderboard ? leaderboardHtml(data.leaderboard, data.years) : ""}
    <section class="card"><h2>Recent jobs</h2><p class="caption">Latest dates on this sheet year.</p>
      <div class="scroll"><table class="jobs"><thead><tr><th>Date sold</th><th>Month sold</th><th>Job</th><th>${data.role === "admin" ? "Rep" : ""}</th><th>State</th><th>Type</th><th>Amount</th></tr></thead><tbody>${jobRows(data.recent || [])}</tbody></table></div>
    </section>`;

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
  applyVersus(data);
  renderRepCompare();
  } finally {
    rendering = false;
  }
}

function paidPill(paid) {
  return paid ? `<span class="pill ok">Paid</span>` : `<span class="pill warn">Unpaid</span>`;
}

function commissionTable(rows) {
  if (!rows.length) return `<p class="notice">No admin-approved rows.</p>`;
  return `<div class="scroll"><table class="jobs"><thead><tr>
    <th>Year</th><th>Job #</th><th>Client</th><th>Date sold</th><th>Job total</th><th>Total comm</th>
    <th>1st commission</th><th></th><th>2nd commission</th><th></th><th>Validated</th><th>Notes</th>
  </tr></thead><tbody>${rows
    .map(
      (row) => `<tr>
        <td>${esc(row.year || "—")}</td>
        <td>${esc(row.jobNo || "—")}</td>
        <td>${esc(row.client || "—")}</td>
        <td>${esc(row.date || "—")}</td>
        <td class="money">${money.format(row.jobTotal || 0)}</td>
        <td class="money">${money.format(row.totalComm || 0)}</td>
        <td class="money">${money.format(row.firstCommission || 0)}</td>
        <td>${paidPill(row.firstPaid)}</td>
        <td class="money">${money.format(row.secondCommission || 0)}</td>
        <td>${paidPill(row.secondPaid)}</td>
        <td>${row.validated ? `<span class="pill ok">Yes</span>` : `<span class="pill muted">No</span>`}</td>
        <td>${esc(row.notes || "")}</td>
      </tr>`,
    )
    .join("")}</tbody></table></div>`;
}

function commissionKpis(totals) {
  const row = totals || { approved: 0, paid: 0, unpaid: 0, count: 0 };
  const label = `${row.count} admin-approved row${row.count === 1 ? "" : "s"}`;
  return `<section class="kpi-grid">
    <article class="kpi accent"><div class="label">Approved commission</div><div class="value">${money.format(row.approved || 0)}</div><div class="hint">${label}</div></article>
    <article class="kpi"><div class="label">Paid</div><div class="value">${money.format(row.paid || 0)}</div><div class="hint">1st and 2nd amounts marked Comm Paid</div></article>
    <article class="kpi"><div class="label">Unpaid</div><div class="value">${money.format(row.unpaid || 0)}</div><div class="hint">1st and 2nd amounts not marked paid</div></article>
  </section>`;
}

function commissionCaption(totals) {
  const row = totals || { approved: 0, paid: 0, unpaid: 0, count: 0 };
  return `${row.count} approved · ${money.format(row.approved || 0)} commission · ${money.format(row.paid || 0)} paid · ${money.format(row.unpaid || 0)} unpaid`;
}

function commissionCompany(title, block, scope) {
  const data = block || { totals: { approved: 0, paid: 0, unpaid: 0, count: 0 }, rows: [], reps: [] };
  const groups = scope === "all" ? data.reps || [] : [];
  const body = scope === "all"
    ? groups.length
      ? groups
          .map(
            (group) => `<h3>${esc(group.name)}</h3><p class="caption">${commissionCaption(group.totals)}</p>${commissionTable(group.rows || [])}`,
          )
          .join("")
      : `<p class="notice">No admin-approved rows.</p>`
    : commissionTable(data.rows || []);
  return `<section class="card"><h2>${esc(title)}</h2>
    <p class="caption">${commissionCaption(data.totals)}</p>
    ${body}
  </section>`;
}

function pendingCard(commission) {
  const pending = commission.pending || { count: 0, totalComm: 0, jobTotal: 0, rows: [] };
  const showRep = commission.scope === "all";
  const count = pending.count || 0;
  const caption = count
    ? `${count} row${count === 1 ? "" : "s"} · ${money.format(pending.totalComm || 0)} total comm · ${money.format(pending.jobTotal || 0)} job total · not included in the approved totals`
    : "No rows are waiting for admin approval.";
  const table = count
    ? `<div class="scroll"><table class="jobs"><thead><tr>
        ${showRep ? "<th>Rep</th>" : ""}<th>Company</th><th>Job #</th><th>Client</th><th>Date sold</th><th>Job total</th><th>Total comm</th><th>Validated</th>
      </tr></thead><tbody>${(pending.rows || [])
        .map(
          (row) => `<tr>
            ${showRep ? `<td>${esc(row.name || "")}</td>` : ""}
            <td>${esc(row.company || "")}</td>
            <td>${esc(row.jobNo || "—")}</td>
            <td>${esc(row.client || "—")}</td>
            <td>${esc(row.date || "No date")}</td>
            <td class="money">${money.format(row.jobTotal || 0)}</td>
            <td class="money">${money.format(row.totalComm || 0)}</td>
            <td>${row.validated ? `<span class="pill ok">Yes</span>` : `<span class="pill muted">No</span>`}</td>
          </tr>`,
        )
        .join("")}</tbody></table></div>`
    : `<p class="notice">${caption}</p>`;
  return `<section class="card" id="pendingApproval"><h2>Pending admin approval</h2>
    ${count ? `<p class="caption">${caption}</p>${table}` : table}
  </section>`;
}

function approvedRows(commission) {
  const rows = [];
  for (const company of ["swt", "ssg"]) {
    const block = commission?.[company];
    if (!block) continue;
    if (commission.scope === "all" && block.reps?.length) {
      for (const group of block.reps) {
        for (const row of group.rows || []) rows.push({ ...row, company: row.company || company.toUpperCase(), name: group.name });
      }
    } else {
      for (const row of block.rows || []) rows.push({ ...row, company: row.company || company.toUpperCase() });
    }
  }
  return rows;
}

function monthJobRows(summary, showRep) {
  if (!summary.jobs.length) return `<p class="notice">No admin-approved jobs in ${esc(summary.label)}.</p>`;
  return `<div class="scroll"><table class="jobs"><thead><tr>
    ${showRep ? "<th>Rep</th>" : ""}<th>Company</th><th>Job #</th><th>Client</th><th>Date sold</th><th>Total comm</th>
  </tr></thead><tbody>${summary.jobs
    .map(
      (row) => `<tr>
        ${showRep ? `<td>${esc(row.name || "")}</td>` : ""}
        <td>${esc(row.company || "")}</td>
        <td>${esc(row.jobNo || "—")}</td>
        <td>${esc(row.client || "—")}</td>
        <td>${esc(row.date || "—")}</td>
        <td class="money">${money.format(row.totalComm || 0)}</td>
      </tr>`,
    )
    .join("")}</tbody></table></div>`;
}

function monthBody(commission, key, undated) {
  const summary = monthCommission(approvedRows(commission), commission.pending?.rows || [], key);
  const showRep = commission.scope === "all";
  const note = key === "undated"
    ? `<p class="muted-line">These approved jobs have a missing or unreadable Date Sold, so they are not included in a month.</p>`
    : undated
      ? `<p class="muted-line">${undated} approved job${undated === 1 ? "" : "s"} have no usable Date Sold and are listed under “No date sold”.</p>`
      : "";
  const pending = summary.pendingCount
    ? `<p class="muted-line">${key === "undated" ? "Pending with no date sold" : "Pending this month"}: ${money.format(summary.pending)} · ${summary.pendingCount} job${summary.pendingCount === 1 ? "" : "s"} · not in the total</p>`
    : "";
  return `<div class="month-kpis">
      <article class="kpi accent"><div class="label">Approved commission</div><div class="value">${money.format(summary.approved)}</div><div class="hint">${summary.count} job${summary.count === 1 ? "" : "s"} in ${esc(summary.label)}</div></article>
      <article class="kpi"><div class="label">Scottish Window Tinting</div><div class="value">${money.format(summary.swt.approved)}</div><div class="hint">${summary.swt.count} job${summary.swt.count === 1 ? "" : "s"}</div></article>
      <article class="kpi"><div class="label">Scottish Stained Glass</div><div class="value">${money.format(summary.ssg.approved)}</div><div class="hint">${summary.ssg.count} job${summary.ssg.count === 1 ? "" : "s"}</div></article>
    </div>
    ${monthJobRows(summary, showRep)}
    ${pending}
    ${note}`;
}

function commissionMonthCard(data) {
  const commission = data.commission || {};
  const approved = approvedRows(commission);
  const options = monthOptions(approved, new Date(), commission.pending?.rows || []);
  const current = currentMonthKey(new Date());
  const selected = options.some((option) => option.key === view.commissionMonth) ? view.commissionMonth : current;
  view.commissionMonth = selected;
  const undated = approved.filter((row) => !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date || ""))).length;
  return `<section class="card" id="commissionMonthCard"><h2>Monthly commission</h2>
    <p class="caption">Approved commission by Date Sold, SWT and SSG together. Pending rows are not included.</p>
    <label class="month-field"><span>Month</span><select id="commissionMonth" class="month-select">${options
      .map((option) => `<option value="${esc(option.key)}"${option.key === selected ? " selected" : ""}>${esc(option.label)}</option>`)
      .join("")}</select></label>
    <div id="commissionMonthBody">${monthBody(commission, selected, undated)}</div>
  </section>`;
}

function commissionPage(data) {
  const commission = data.commission || {};
  const count = commission.totals?.count || 0;
  const scope = commission.scope === "all" ? "all" : "rep";
  return `${commissionMonthCard(data)}
    ${commissionKpis(commission.totals)}
    ${count ? "" : `<section class="card"><h2>Commissions</h2><p class="notice">No admin-approved commissions yet.</p></section>`}
    ${commissionCompany("Scottish Window Tinting", commission.swt, scope)}
    ${commissionCompany("Scottish Stained Glass", commission.ssg, scope)}
    ${pendingCard(commission)}`;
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

function showCodeOption(show) {
  const option = document.getElementById("codeOption");
  if (option) option.hidden = !show;
}

function showClerkDenied() {
  showGate();
  const denied = document.getElementById("clerkDenied");
  const button = document.getElementById("clerkSignOut");
  const mount = document.getElementById("clerkSignIn");
  if (denied) {
    denied.hidden = false;
    denied.textContent = "This email isn't set up for the dashboard.";
  }
  if (button) button.hidden = false;
  if (mount) mount.hidden = true;
  showCodeOption(true);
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
    showCodeOption(true);
  } catch {
    showCodeOption(false);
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
    if (!response.ok) return;
    config = await response.json();
  } catch {
    return;
  }
  if (!config?.enabled || !config.publishableKey) return;
  let clerk;
  try {
    clerk = await loadClerkBrowser(config.publishableKey);
    await clerk.load({
      ui: { ClerkUI: window.__internal_ClerkUICtor },
    });
  } catch {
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
    await loadNames();
  } finally {
    signingOut = false;
  }
}

document.getElementById("signIn").addEventListener("submit", async (event) => {
  event.preventDefault();
  const error = document.getElementById("gateError");
  const button = document.getElementById("signInBtn");
  button.disabled = true;
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: document.getElementById("name").value,
        code: document.getElementById("code").value,
      }),
    });
    const body = await response.json();
    if (!response.ok) {
      error.textContent = body.error || "That name or code is not valid.";
      return;
    }
    error.textContent = "";
    document.getElementById("code").value = "";
    hideClerkDenied();
    view.company = null;
    view.year = null;
    view.rep = null;
    view.section = "sales";
    showApp();
    await load();
  } catch {
    error.textContent = "Sign-in is not available.";
  } finally {
    button.disabled = false;
  }
});

document.body.addEventListener("click", (event) => {
  const section = event.target.closest("[data-section]");
  if (section && current) {
    view.section = section.dataset.section === "commissions" ? "commissions" : "sales";
    render(current);
    return;
  }
  const company = event.target.closest("[data-company]");
  if (company) {
    view.company = company.dataset.company;
    view.year = null;
    view.versus = null;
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

document.body.addEventListener("change", (event) => {
  if (event.target.id === "commissionMonth" && !rendering && current) {
    view.commissionMonth = event.target.value;
    const body = document.getElementById("commissionMonthBody");
    if (body) {
      const approved = approvedRows(current.commission || {});
      const undated = approved.filter((row) => !/^\d{4}-\d{2}-\d{2}$/.test(String(row.date || ""))).length;
      body.innerHTML = monthBody(current.commission || {}, event.target.value, undated);
    }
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
const clerkPromise = setupClerk();
loadNames().then(async () => {
  try {
    const response = await fetch("/api/auth/session", {
      credentials: "same-origin",
      headers: await clerkHeaders(),
    });
    const body = await response.json().catch(() => ({}));
    if (body.clerk === "not_allowlisted") {
      showClerkDenied();
      return;
    }
    if (response.ok) {
      showApp();
      await load();
      return;
    }
  } catch {
    // A stored access-code session can still be restored after Clerk finishes loading.
  }
  await clerkPromise;
});
