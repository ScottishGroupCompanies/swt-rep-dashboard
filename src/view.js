import { commissionView, isJennyName, jennySalesJobs, JENNY_REP, rowsForRep, sameRep } from "./approved-commissions.js";
import { change } from "./compare.js";
import { compareReps } from "./rep-compare.js";
import { COMPANIES, companyLabel, firstName, isExcludedRep, isUnmatchedInitialCode, repKey } from "./reps.js";
import { hideKatie, isHouseSwtRep, isSwtAlwaysListedRep, OTHER_HOUSE, repLabel, swtAlwaysListedReps } from "./swt-reps.js";
import { allJobs, dollars, monthLabel, sumCents } from "./sales.js";
import { buildSgcReport } from "./sgc.js";

const ADMIN_COMPANIES = ["SGC", ...COMPANIES];

function jennyPersonalView(session) {
  return session?.role !== "admin" && isJennyName(session?.rep);
}

function approvalMode(session) {
  if (jennyPersonalView(session)) return "demo";
  if (session.role === "rep") return "closed";
  return "off";
}

function dashboardCommission(store, session, repName, today) {
  return commissionView(store, repName, {
    all: session.role === "admin" && !repName,
    omitDemo: !jennyPersonalView(session),
    today,
    approval: approvalMode(session),
  });
}

// Jenny's commission sheet is demo data. Use it only on her personal view.
// Unapproved rows stay off those sales and charts. They wait on Approve.
function withJennySales(snapshot, commissionStore) {
  const jobs = jennySalesJobs(commissionStore);
  if (!snapshot || !jobs.length) return snapshot;
  const next = {
    ...snapshot,
    swt: { ...(snapshot.swt || {}), jobs: [...(snapshot.swt?.jobs || [])] },
    ssg: { ...(snapshot.ssg || {}), jobs: [...(snapshot.ssg?.jobs || [])] },
    shi: snapshot.shi,
    reps: { ...(snapshot.reps || {}), reps: [...(snapshot.reps?.reps || [])] },
  };
  for (const company of ["swt", "ssg"]) {
    next[company].jobs = next[company].jobs.filter((job) => !sameRep(job.rep, JENNY_REP));
  }
  for (const job of jobs) {
    const key = job.company.toLowerCase();
    if (!next[key]) next[key] = { generated_at: null, jobs: [] };
    next[key].jobs = [...next[key].jobs, job];
  }
  const reps = next.reps.reps.filter((row) => !sameRep(row.rep, JENNY_REP));
  for (const company of [...new Set(jobs.map((job) => job.company))]) {
    reps.push({ company, rep: JENNY_REP, active: true });
  }
  next.reps = { ...next.reps, reps };
  return next;
}

function companyOption(id) {
  return { id, label: companyLabel(id) };
}

function fullNames(snapshot) {
  const names = new Set();
  for (const row of snapshot?.reps?.reps || []) names.add(row.rep);
  for (const job of allJobs(snapshot)) names.add(job.rep);
  for (const name of swtAlwaysListedReps()) names.add(name);
  return [...names];
}

export function fullNameForKey(snapshot, key) {
  if (!key) return null;
  return fullNames(snapshot).find((name) => repKey(name) === key) || null;
}

export function companiesForRep(snapshot, fullName, commissionStore = null) {
  const found = new Set();
  for (const row of snapshot?.reps?.reps || []) {
    if (row.rep === fullName) found.add(row.company);
  }
  for (const job of allJobs(snapshot)) {
    if (job.rep === fullName) found.add(job.company);
  }
  for (const row of rowsForRep(commissionStore, fullName)) {
    if (row.company === "SWT" || row.company === "SSG") found.add(row.company);
  }
  return COMPANIES.filter((company) => found.has(company));
}

function activeByRep(snapshot, company) {
  const map = new Map();
  for (const row of snapshot?.reps?.reps || []) {
    if (row.company !== company) continue;
    map.set(row.rep, row.active === true);
  }
  return map;
}

function publicJob(job) {
  const house = job.company === "SWT" && isHouseSwtRep(job.rep);
  return {
    rep: repLabel(job.rep, job.company),
    repKey: house ? "" : repKey(job.rep),
    month: job.month,
    year: job.year,
    date: job.date_sold,
    quote: hideKatie(job.quote_no),
    name: hideKatie(job.job_name),
    state: job.state || "Unknown",
    location: hideKatie(job.location),
    type: job.job_type || "Unspecified",
    amount: job.amount,
    changeOrder: job.is_change_order,
    status: job.status,
  };
}

function ranked(jobs, pick, limit) {
  const map = new Map();
  for (const job of jobs) {
    const name = pick(job);
    const row = map.get(name) || { name, jobs: 0, cents: 0 };
    row.jobs += 1;
    row.cents += Math.round(Number(job.amount) * 100);
    map.set(name, row);
  }
  const all = [...map.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  const asDollars = (row) => ({ name: row.name, jobs: row.jobs, sales: dollars(row.cents) });
  if (all.length <= limit) return all.map(asDollars);
  const rest = all.slice(limit).reduce(
    (total, row) => ({ name: "Other", jobs: total.jobs + row.jobs, cents: total.cents + row.cents }),
    { name: "Other", jobs: 0, cents: 0 },
  );
  return [...all.slice(0, limit).map(asDollars), asDollars(rest)];
}

export function leaderboard(jobs, snapshot, company, year) {
  const active = activeByRep(snapshot, company);
  const names = new Set(active.keys());
  for (const job of jobs) {
    if (job.company === company) names.add(job.rep);
  }
  if (company === "SWT") {
    for (const name of swtAlwaysListedReps()) names.add(name);
  }
  let houseJobs = 0;
  let houseCents = 0;
  const rows = [];
  for (const rep of names) {
    const mine = jobs.filter((job) => job.company === company && job.rep === rep && job.year === year);
    // Unmatched initials share the non-clickable Other/House row. HOO stays its own
    // row because it is already a non-person code, not a former named rep.
    const foldIntoHouse =
      (company === "SWT" && isHouseSwtRep(rep)) || (isUnmatchedInitialCode(rep) && !isExcludedRep(rep));
    if (foldIntoHouse) {
      houseJobs += mine.length;
      houseCents += sumCents(mine);
      continue;
    }
    const rosterActive = active.get(rep) === true;
    const isActive = active.has(rep) ? rosterActive : company === "SWT" && isSwtAlwaysListedRep(rep);
    rows.push({
      repKey: repKey(rep),
      name: repLabel(rep, company),
      active: isActive,
      login: rosterActive && !isExcludedRep(rep),
      jobs: mine.length,
      sales: dollars(sumCents(mine)),
    });
  }
  if (houseJobs || houseCents) {
    rows.push({
      repKey: "",
      name: OTHER_HOUSE,
      house: true,
      active: false,
      login: false,
      jobs: houseJobs,
      sales: dollars(houseCents),
    });
  }
  return rows.sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
}

function yearView(jobs, year) {
  const rows = jobs.filter((job) => job.year === String(year));
  const byMonth = new Map();
  let noMonthJobs = 0;
  let noMonthCents = 0;
  for (const job of rows) {
    const sale = Math.round(Number(job.amount) * 100);
    if (!job.month) {
      noMonthJobs += 1;
      noMonthCents += sale;
      continue;
    }
    const bucket = byMonth.get(job.month) || { key: job.month, jobs: 0, cents: 0 };
    bucket.jobs += 1;
    bucket.cents += sale;
    byMonth.set(job.month, bucket);
  }
  const months = [...byMonth.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((bucket, index, list) => {
      const sales = dollars(bucket.cents);
      const previous = index > 0 ? dollars(list[index - 1].cents) : null;
      return {
        key: bucket.key,
        label: monthLabel(bucket.key),
        jobs: bucket.jobs,
        sales,
        mom: previous == null ? null : change(sales, previous),
      };
    });
  let running = 0;
  const cumulative = months.map((month) => {
    running += Math.round(month.sales * 100);
    return { key: month.key, label: month.label, sales: dollars(running) };
  });
  if (noMonthJobs) {
    running += noMonthCents;
    cumulative.push({ key: "", label: "No month", sales: dollars(running) });
  }
  const salesCents = sumCents(rows);
  const latest = months[months.length - 1] || null;
  return {
    rows,
    sales: dollars(salesCents),
    jobs: rows.length,
    avg: rows.length ? dollars(salesCents) / rows.length : 0,
    months,
    cumulative,
    noMonthJobs,
    noMonthSales: dollars(noMonthCents),
    monthKey: latest?.key || null,
    monthLabel: latest?.label || null,
    monthSales: latest?.sales || 0,
    monthJobs: latest?.jobs || 0,
    mom: latest?.mom || null,
    states: ranked(rows, (job) => job.state || "Unknown", 8),
    types: ranked(rows, (job) => job.job_type || "Unspecified", 8),
  };
}

function yoyMonths(currentRows, previousRows, currentYear, previousYear) {
  const months = [];
  for (let month = 1; month <= 12; month += 1) {
    const mm = String(month).padStart(2, "0");
    const currentKey = `${currentYear}-${mm}`;
    const previousKey = `${previousYear}-${mm}`;
    const current = currentRows.filter((job) => job.month === currentKey);
    const previous = previousRows.filter((job) => job.month === previousKey);
    if (!current.length && !previous.length) continue;
    const currentSales = dollars(sumCents(current));
    const previousSales = dollars(sumCents(previous));
    months.push({
      month: mm,
      label: monthLabel(currentKey).replace(` ${currentYear}`, ""),
      current: currentSales,
      previous: previousSales,
      change: change(currentSales, previousSales),
    });
  }
  return months;
}

function recentJobs(rows) {
  return [...rows]
    .sort((a, b) => {
      const date = String(b.date_sold || "").localeCompare(String(a.date_sold || ""));
      if (date) return date;
      return (b.row || 0) - (a.row || 0);
    })
    .slice(0, 20)
    .map(publicJob);
}

export function buildCareer(jobs, options = {}) {
  const currentYear = Number(options.currentYear) || new Date().getFullYear();
  const byYear = new Map();
  for (const job of jobs || []) {
    const year = Number(job?.year);
    if (!Number.isFinite(year)) continue;
    const row = byYear.get(year) || { cents: 0, jobs: 0, companies: new Map() };
    const sale = Math.round(Number(job.amount) * 100);
    row.cents += Number.isFinite(sale) ? sale : 0;
    row.jobs += 1;
    if (job.company) {
      const bucket = row.companies.get(job.company) || { cents: 0, jobs: 0 };
      bucket.cents += Number.isFinite(sale) ? sale : 0;
      bucket.jobs += 1;
      row.companies.set(job.company, bucket);
    }
    byYear.set(year, row);
  }
  const active = [...byYear.entries()].filter(([, row]) => row.jobs >= 1 || row.cents > 0).map(([year]) => year);
  if (!active.length) return [];
  const first = Math.min(...active);
  const end = Math.max(currentYear, ...active);
  const series = [];
  for (let year = first; year <= end; year += 1) {
    const row = byYear.get(year) || { cents: 0, jobs: 0, companies: new Map() };
    const byCompany = {};
    for (const [company, bucket] of row.companies) {
      if (bucket.jobs >= 1 || bucket.cents !== 0) {
        byCompany[company] = { sales: dollars(bucket.cents), jobs: bucket.jobs };
      }
    }
    const point = {
      year: String(year),
      label: year === currentYear ? `${year} YTD` : String(year),
      sales: dollars(row.cents),
      jobs: row.jobs,
    };
    if (Object.keys(byCompany).length) point.byCompany = byCompany;
    series.push(point);
  }
  return series;
}

export function careerReps(jobs, company) {
  const buckets = new Map();
  const include = new Set();
  for (const job of jobs) {
    if (!job.rep || isExcludedRep(job.rep) || isUnmatchedInitialCode(job.rep)) continue;
    if (company === "SWT" && isHouseSwtRep(job.rep)) continue;
    const list = buckets.get(job.rep) || [];
    list.push(job);
    buckets.set(job.rep, list);
    if (job.company === company) include.add(job.rep);
  }
  const map = {};
  for (const name of include) {
    const label = repLabel(name, company);
    if (!label || label === OTHER_HOUSE) continue;
    const series = buildCareer(buckets.get(name));
    if (series.length) map[label] = series;
  }
  return map;
}

function responseJobs(scope, year, priorYear) {
  return scope.filter((job) => job.year === year || (priorYear && job.year === priorYear)).map(publicJob);
}

function comparisonFromQuery(query, jobs, roster) {
  const mode = query.compare;
  if (!["year", "month", "quarter"].includes(mode)) return null;
  const keys = String(query.reps || "")
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  const reps = keys.map((key) => roster.find((rep) => rep.repKey === key)).filter(Boolean);
  const period = {
    mode,
    year: String(query.year || ""),
    month: Number(query.month),
    quarter: Number(query.quarter),
  };
  const periods = [period];
  if (query.year2) {
    periods.push({
      mode,
      year: String(query.year2),
      month: Number(query.month2 || query.month),
      quarter: Number(query.quarter2 || query.quarter),
    });
  }
  return compareReps(jobs, { reps, periods });
}

export function buildDashboard(snapshot, session, query, commissionStore = null, options = {}) {
  const today = options.today;
  if (session?.role === "accounting") {
    return {
      status: 200,
      body: {
        role: "accounting",
        viewer: session.name,
        accountingOnly: true,
        companies: [],
        commission: { status: "hidden" },
      },
    };
  }
  if (jennyPersonalView(session)) snapshot = withJennySales(snapshot, commissionStore);
  if (query.compare && session.role !== "admin") {
    return { status: 403, body: { error: "Rep comparisons are admin only." } };
  }
  if (session.role !== "admin" && (isExcludedRep(session.rep) || isExcludedRep(session.name))) {
    return { status: 403, body: { error: "This login has no personal dashboard." } };
  }

  let viewingFull = null;
  if (session.role === "admin" && query.rep) {
    viewingFull = fullNameForKey(snapshot, String(query.rep));
    if (!viewingFull) return { status: 404, body: { error: "Unknown rep." } };
    if (String(query.company || "").toUpperCase() === "SWT" && isHouseSwtRep(viewingFull)) {
      return { status: 404, body: { error: "Unknown rep." } };
    }
  }

  let allowed = session.role === "admin" ? ADMIN_COMPANIES : companiesForRep(snapshot, session.rep, commissionStore);
  const commissionRep = viewingFull || (session.role === "rep" ? session.rep : null);
  if (!allowed.length) {
    return {
      status: 200,
      body: {
        empty: true,
        role: session.role,
        viewer: session.name,
        companies: [],
        commission: dashboardCommission(commissionStore, session, commissionRep, today),
        message: "No sales are assigned to this login yet.",
      },
    };
  }
  const requested = String(query.company || allowed[0] || "SWT").toUpperCase();
  if (requested === "SGC" && session.role !== "admin") {
    return { status: 403, body: { error: "The combined view is admin only." } };
  }
  if (!allowed.includes(requested)) {
    return { status: 403, body: { error: "That company is not on this login." } };
  }
  if (requested === "SGC") {
    const jobs = allJobs(snapshot);
    const generated = [snapshot.swt?.generated_at, snapshot.ssg?.generated_at, snapshot.shi?.generated_at]
      .filter(Boolean)
      .sort()
      .at(-1);
    const years = [...new Set(jobs.map((job) => job.year).filter(Boolean))].sort().reverse();
    const year = years.includes(String(query.year || "")) ? String(query.year) : years[0] || null;
    return {
      status: 200,
      body: {
        sgc: true,
        empty: jobs.length === 0,
        company: "SGC",
        companyLabel: companyLabel("SGC"),
        companies: allowed.map(companyOption),
        role: "admin",
        viewer: session.name,
        viewing: null,
        year,
        years,
        generatedAt: generated || snapshot.updated_at || null,
        summary: buildSgcReport(jobs, year),
        commission: dashboardCommission(commissionStore, session, null, today),
      },
    };
  }

  const generatedAt = snapshot[requested.toLowerCase()]?.generated_at;
  let scope = allJobs(snapshot).filter((job) => job.company === requested);
  let viewing = null;
  let viewingKey = null;

  if (session.role === "admin") {
    if (viewingFull) {
      viewing = firstName(viewingFull);
      viewingKey = repKey(viewingFull);
      scope = scope.filter((job) => job.rep === viewingFull);
    }
  } else {
    scope = allJobs(snapshot).filter((job) => job.rep === session.rep && job.company === requested);
  }

  const years = [...new Set(scope.map((job) => job.year).filter(Boolean))].sort().reverse();
  const year = years.includes(String(query.year || "")) ? String(query.year) : years[0] || null;
  const current = year ? yearView(scope, year) : yearView([], "");
  const priorYear = year ? String(Number(year) - 1) : null;
  const hasPrior = priorYear && years.includes(priorYear);
  const prior = hasPrior ? yearView(scope, priorYear) : null;

  const showLeaderboard = session.role === "admin" && !viewing;
  const companyJobs = allJobs(snapshot).filter((job) => job.company === requested);
  const roster = showLeaderboard ? leaderboard(companyJobs, snapshot, requested, year) : [];
  const repCompare =
    session.role === "admin" && query.compare
      ? comparisonFromQuery(query, companyJobs.map(publicJob), roster.length ? roster : leaderboard(companyJobs, snapshot, requested, year))
      : null;
  const person = viewingFull || (session.role !== "admin" ? session.rep : null);
  const career = person ? buildCareer(allJobs(snapshot).filter((job) => job.rep === person)) : [];
  const repCareers = showLeaderboard ? careerReps(allJobs(snapshot), requested) : null;
  return {
    status: 200,
    body: {
      empty: false,
      company: requested,
      companyLabel: companyLabel(requested),
      companies: allowed.map(companyOption),
      year,
      years,
      role: session.role,
      viewer: session.name,
      viewing,
      repKey: viewingKey,
      generatedAt: generatedAt || snapshot.updated_at || null,
      kpis: {
        sales: current.sales,
        jobs: current.jobs,
        avg: current.avg,
        monthKey: current.monthKey,
        monthLabel: current.monthLabel,
        monthSales: current.monthSales,
        monthJobs: current.monthJobs,
        mom: current.mom,
        priorYear: hasPrior ? priorYear : null,
        priorSales: prior?.sales ?? null,
        priorJobs: prior?.jobs ?? null,
        yoy: hasPrior ? change(current.sales, prior.sales) : null,
        noMonthJobs: current.noMonthJobs,
        noMonthSales: current.noMonthSales,
      },
      months: current.months,
      cumulative: current.cumulative,
      states: current.states,
      types: current.types,
      yoyMonths: hasPrior ? yoyMonths(current.rows, prior.rows, year, priorYear) : null,
      recent: recentJobs(current.rows),
      leaderboard: showLeaderboard ? roster : null,
      repCompare,
      career: career.length ? career : null,
      repCareers: repCareers && Object.keys(repCareers).length ? repCareers : null,
      jobs: responseJobs(scope, year, priorYear),
      commission: dashboardCommission(commissionStore, session, commissionRep, today),
    },
  };
}
