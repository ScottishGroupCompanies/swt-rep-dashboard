const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function currentMonthKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

/** YYYY-MM from a normalized Date Sold (YYYY-MM-DD). Blank when the date is missing or not usable. */
export function soldMonth(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? "").trim());
  if (!match) return "";
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return "";
  return `${match[1]}-${match[2]}`;
}

export function monthLabel(key) {
  if (key === "undated") return "No date sold";
  const [year, month] = String(key || "").split("-");
  const name = MONTH_NAMES[Number(month) - 1];
  return name ? `${name} ${year}` : key;
}

function cents(value) {
  return Math.round((Number(value) || 0) * 100);
}

function dollars(total) {
  return total / 100;
}

function sum(rows, field) {
  return dollars(rows.reduce((total, row) => total + cents(row[field]), 0));
}

/**
 * Approved commission for one Date Sold month.
 * `key` is YYYY-MM, or "undated" for rows with no usable Date Sold.
 * Pending rows are counted separately and are not part of `approved`.
 */
export function monthCommission(approvedRows, pendingRows, key) {
  const match = (row) => (key === "undated" ? !soldMonth(row.date) : soldMonth(row.date) === key);
  const jobs = (approvedRows || []).filter(match);
  const pending = (pendingRows || []).filter(match);
  const company = (id) => {
    const rows = jobs.filter((row) => String(row.company || "").toUpperCase() === id);
    return { count: rows.length, approved: sum(rows, "totalComm") };
  };
  return {
    key,
    label: monthLabel(key),
    count: jobs.length,
    approved: sum(jobs, "totalComm"),
    swt: company("SWT"),
    ssg: company("SSG"),
    pending: sum(pending, "totalComm"),
    pendingCount: pending.length,
    jobs: [...jobs].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(a.jobNo || "").localeCompare(String(b.jobNo || ""))),
  };
}

export function monthOptions(approvedRows, now = new Date(), pendingRows = [], year = "") {
  const current = currentMonthKey(now);
  const focus = /^\d{4}$/.test(String(year || "")) ? String(year) : "";
  const baseYear = focus || current.slice(0, 4);
  const keys = new Set();
  for (let month = 1; month <= 12; month += 1) {
    keys.add(`${baseYear}-${String(month).padStart(2, "0")}`);
  }
  let undated = 0;
  const keep = (key) => !focus || key.startsWith(`${focus}-`);
  for (const row of approvedRows || []) {
    const key = soldMonth(row.date);
    if (key && keep(key)) keys.add(key);
    else if (!key) undated += 1;
  }
  for (const row of pendingRows || []) {
    const key = soldMonth(row.date);
    if (key && keep(key)) keys.add(key);
  }
  const options = [...keys].sort((a, b) => b.localeCompare(a)).map((key) => ({ key, label: monthLabel(key) }));
  if (undated) options.push({ key: "undated", label: monthLabel("undated") });
  return options;
}
