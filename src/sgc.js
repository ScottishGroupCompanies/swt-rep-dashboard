import { change } from "./compare.js";
import { canonicalMonth } from "./months.js";
import { COMPANIES, companyLabel, firstName } from "./reps.js";
import { hideKatie, isHouseSwtRep, isKatie, OTHER_HOUSE } from "./swt-reps.js";
import { dollars } from "./sales.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function centsOf(amount) {
  return Math.round(Number(amount) * 100);
}

function sumSales(jobs) {
  return dollars(jobs.reduce((total, job) => total + centsOf(job.amount), 0));
}

function onSheet(job, year) {
  return String(job.year) === String(year);
}

function calendarMonth(job, year) {
  const key = canonicalMonth(job.month, job.year);
  if (!key?.startsWith(`${year}-`)) return null;
  return Number(key.slice(5, 7));
}

function activityDate(job) {
  const dated = job.date_sold || job.date;
  if (typeof dated === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dated)) return dated;
  const key = canonicalMonth(job.month, job.year);
  return key ? `${key}-01` : null;
}

export function sameDateCutoff(jobs2026) {
  const dates = jobs2026.map(activityDate).filter(Boolean).sort();
  return dates.at(-1) || null;
}

function through(job, year, cutoff) {
  if (!onSheet(job, year) || !cutoff) return false;
  const date = activityDate(job);
  if (!date) return false;
  return date <= `${year}-${cutoff.slice(5)}`;
}

function yearPair(year, priorYear, currentSales, priorSales, currentJobs, priorJobs) {
  const avg = currentJobs ? currentSales / currentJobs : 0;
  return {
    sales: currentSales,
    salesPrior: priorSales,
    jobs: currentJobs,
    jobsPrior: priorJobs,
    avg,
    [`sales${year}`]: currentSales,
    [`sales${priorYear}`]: priorSales,
    [`jobs${year}`]: currentJobs,
    [`jobs${priorYear}`]: priorJobs,
    [`avg${year}`]: avg,
  };
}

function companyRow(jobs, company, year, priorYear) {
  const prior = jobs.filter((job) => job.company === company && onSheet(job, priorYear));
  const current = jobs.filter((job) => job.company === company && onSheet(job, year));
  const salesPrior = sumSales(prior);
  const salesCurrent = sumSales(current);
  return {
    id: company,
    label: companyLabel(company),
    ...yearPair(year, priorYear, salesCurrent, salesPrior, current.length, prior.length),
    yoy: change(salesCurrent, salesPrior),
  };
}

function largest(jobs) {
  if (!jobs.length) return null;
  const winner = [...jobs].sort((a, b) => centsOf(b.amount) - centsOf(a.amount) || String(b.date_sold || b.date || "").localeCompare(String(a.date_sold || a.date || "")))[0];
  return {
    name: hideKatie(winner.job_name || winner.name || "Untitled job"),
    company: winner.company,
    companyLabel: companyLabel(winner.company),
    rep: winner.company === "SWT" && isHouseSwtRep(winner.rep) ? OTHER_HOUSE : isKatie(winner.rep) ? "Katie" : firstName(winner.rep),
    amount: Number(winner.amount),
    date: winner.date_sold || winner.date || null,
  };
}

export function buildSgcReport(jobs, year) {
  const rows = (jobs || []).filter((job) => COMPANIES.includes(job.company));
  const available = [...new Set(rows.map((job) => String(job.year || "")).filter(Boolean))].sort();
  const selected = available.includes(String(year || "")) ? String(year) : available.at(-1) || String(new Date().getFullYear());
  const priorYear = String(Number(selected) - 1);
  const companies = COMPANIES.map((company) => companyRow(rows, company, selected, priorYear));
  const prior = rows.filter((job) => onSheet(job, priorYear));
  const current = rows.filter((job) => onSheet(job, selected));
  const salesPrior = sumSales(prior);
  const salesCurrent = sumSales(current);
  const total = {
    ...yearPair(selected, priorYear, salesCurrent, salesPrior, current.length, prior.length),
    yoy: change(salesCurrent, salesPrior),
  };
  const cutoff = sameDateCutoff(current);
  const ytdCurrent = cutoff ? current.filter((job) => through(job, selected, cutoff)) : [];
  const ytdPrior = cutoff ? prior.filter((job) => through(job, priorYear, cutoff)) : [];
  const ytdSalesCurrent = sumSales(ytdCurrent);
  const ytdSalesPrior = sumSales(ytdPrior);
  const months = MONTHS.map((label, index) => {
    const month = index + 1;
    const salesFor = (sheetYear) =>
      sumSales(rows.filter((job) => onSheet(job, sheetYear) && calendarMonth(job, sheetYear) === month));
    const currentSales = salesFor(selected);
    const previousSales = salesFor(priorYear);
    return {
      month,
      label,
      sales: currentSales,
      salesPrior: previousSales,
      [`sales${priorYear}`]: previousSales,
      [`sales${selected}`]: currentSales,
    };
  });
  const quarters = [1, 2, 3, 4].map((quarter) => {
    const salesFor = (sheetYear) =>
      sumSales(
        rows.filter((job) => {
          const month = calendarMonth(job, sheetYear);
          return onSheet(job, sheetYear) && month && Math.floor((month - 1) / 3) + 1 === quarter;
        }),
      );
    const jobsFor = (sheetYear) =>
      rows.filter((job) => {
        const month = calendarMonth(job, sheetYear);
        return onSheet(job, sheetYear) && month && Math.floor((month - 1) / 3) + 1 === quarter;
      }).length;
    const currentSales = salesFor(selected);
    const previousSales = salesFor(priorYear);
    const currentJobs = jobsFor(selected);
    const previousJobs = jobsFor(priorYear);
    return {
      quarter,
      label: `Q${quarter}`,
      sales: currentSales,
      salesPrior: previousSales,
      jobs: currentJobs,
      jobsPrior: previousJobs,
      [`sales${priorYear}`]: previousSales,
      [`sales${selected}`]: currentSales,
      [`jobs${priorYear}`]: previousJobs,
      [`jobs${selected}`]: currentJobs,
    };
  });
  const byRep = new Map();
  for (const job of current) {
    const raw = String(job.rep || "").trim();
    if (!raw) continue;
    const key = job.company === "SWT" && isHouseSwtRep(raw) ? OTHER_HOUSE : raw;
    const name = key === OTHER_HOUSE ? OTHER_HOUSE : isKatie(key) ? "Katie" : firstName(key);
    const row = byRep.get(key) || { name, companies: new Set(), cents: 0, jobs: 0 };
    row.companies.add(job.company);
    row.cents += centsOf(job.amount);
    row.jobs += 1;
    byRep.set(key, row);
  }
  const leaderboard = [...byRep.values()]
    .map((row) => ({
      name: row.name,
      companies: COMPANIES.filter((company) => row.companies.has(company)),
      sales: dollars(row.cents),
      jobs: row.jobs,
    }))
    .sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name))
    .slice(0, 5);
  const states = new Map();
  for (const job of current) {
    const name = job.state || "Unknown";
    const row = states.get(name) || { name, cents: 0, jobs: 0 };
    row.cents += centsOf(job.amount);
    row.jobs += 1;
    states.set(name, row);
  }
  return {
    year: selected,
    priorYear,
    companies,
    total,
    ytd: cutoff
      ? {
          cutoff,
          through: cutoff.slice(5),
          ...yearPair(selected, priorYear, ytdSalesCurrent, ytdSalesPrior, ytdCurrent.length, ytdPrior.length),
          yoy: change(ytdSalesCurrent, ytdSalesPrior),
        }
      : null,
    months,
    quarters,
    mix: companies.map((company) => ({
      id: company.id,
      label: company.label,
      sales: company.sales,
      jobs: company.jobs,
      share: salesCurrent ? (company.sales / salesCurrent) * 100 : 0,
    })),
    leaderboard,
    topJob: largest(current),
    topByCompany: COMPANIES.map((company) => largest(current.filter((job) => job.company === company))).filter(Boolean),
    states: [...states.values()]
      .map((row) => ({ name: row.name, sales: dollars(row.cents), jobs: row.jobs }))
      .sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name))
      .slice(0, 5),
  };
}
