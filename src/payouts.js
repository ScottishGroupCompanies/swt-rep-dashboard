/**
 * Payout dates and paid / scheduled / unpaid totals.
 * A date is YYYY-MM-DD. Today is the calendar day in America/Denver.
 * Blank cells, TBD, dashes, and notes are not dates.
 */
import { canonicalDate } from "./months.js";

const NOT_A_DATE = /^(tbd|tba|n\/a|na|pending|none|hold|notes?|-+|—|–|\.{1,3}|x|y|yes|no|true|false|checked|on)$/i;

export function denverToday(now = new Date()) {
  const when = now instanceof Date ? now : new Date(now);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(when);
  const value = (type) => parts.find((part) => part.type === type)?.value || "";
  const year = value("year");
  const month = value("month");
  const day = value("day");
  if (/^\d{4}$/.test(year) && /^\d{2}$/.test(month) && /^\d{2}$/.test(day)) return `${year}-${month}-${day}`;
  return when.toISOString().slice(0, 10);
}

export function asOfDay(today) {
  if (typeof today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(today)) return today;
  if (today instanceof Date && !Number.isNaN(today.getTime())) return denverToday(today);
  return denverToday();
}

/** ISO payout date, or null when the cell is blank or not a date. */
export function paidDate(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return paidDate(value.toISOString().slice(0, 10));
  }
  if (typeof value === "number" || typeof value === "boolean") return null;
  const text = String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim();
  if (!text || NOT_A_DATE.test(text) || /^(0|1)$/.test(text)) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) {
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  return canonicalDate(text);
}

/**
 * paid: a payout date on or before today, or a legacy checkbox with no date.
 * scheduled: a payout date after today.
 * unpaid: no payout date and no legacy checkbox.
 */
export function payoutState(date, markedPaid, today) {
  const iso = paidDate(date);
  const day = asOfDay(today);
  if (iso) return { date: iso, status: iso <= day ? "paid" : "scheduled" };
  if (markedPaid) return { date: null, status: "paid" };
  return { date: null, status: "unpaid" };
}

export function formatPayoutDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!match) return "";
  return `${match[2]}/${match[3]}/${match[1]}`;
}

function cents(amount) {
  return Math.round((Number(amount) || 0) * 100);
}

function partsOf(row) {
  return [
    {
      part: "1st",
      amount: row.firstCommission,
      status: row.firstStatus || (row.firstPaid ? "paid" : "unpaid"),
      date: row.firstPaidDate || null,
    },
    {
      part: "2nd",
      amount: row.secondCommission,
      status: row.secondStatus || (row.secondPaid ? "paid" : "unpaid"),
      date: row.secondPaidDate || null,
    },
    {
      part: "3rd",
      amount: row.thirdCommission,
      status: row.thirdStatus || (row.thirdPaid ? "paid" : "unpaid"),
      date: row.thirdPaidDate || null,
    },
  ];
}

export function groupPayouts(rows) {
  const buckets = new Map();
  for (const row of rows || []) {
    for (const part of partsOf(row)) {
      if ((part.status !== "paid" && part.status !== "scheduled") || !part.date) continue;
      const amount = cents(part.amount);
      if (!amount) continue;
      const key = `${part.status}|${part.date}`;
      const bucket = buckets.get(key) || { date: part.date, status: part.status, cents: 0, payouts: [] };
      bucket.cents += amount;
      bucket.payouts.push({
        part: part.part,
        amount: amount / 100,
        client: row.client || "",
        jobNo: row.jobNo || "",
        company: row.company || "",
        year: row.year || "",
        name: row.name || "",
      });
      buckets.set(key, bucket);
    }
  }
  const groups = [...buckets.values()].map((bucket) => ({
    date: bucket.date,
    status: bucket.status,
    total: bucket.cents / 100,
    count: bucket.payouts.length,
    payouts: bucket.payouts.sort(
      (a, b) =>
        String(a.client).localeCompare(String(b.client)) ||
        String(a.jobNo).localeCompare(String(b.jobNo)) ||
        a.part.localeCompare(b.part),
    ),
  }));
  const upcoming = groups.filter((group) => group.status === "scheduled").sort((a, b) => a.date.localeCompare(b.date));
  const past = groups.filter((group) => group.status === "paid").sort((a, b) => b.date.localeCompare(a.date));
  const next = upcoming[0] ? { date: upcoming[0].date, amount: upcoming[0].total, count: upcoming[0].count } : null;
  return { upcoming, past, next };
}

export function totalsFromPublic(rows) {
  let approved = 0;
  let paid = 0;
  let scheduled = 0;
  let unpaid = 0;
  for (const row of rows || []) {
    approved += cents(row.totalComm);
    for (const part of partsOf(row)) {
      const amount = cents(part.amount);
      if (part.status === "paid") paid += amount;
      else if (part.status === "scheduled") scheduled += amount;
      else unpaid += amount;
    }
  }
  const schedule = groupPayouts(rows);
  return {
    approved: approved / 100,
    paid: paid / 100,
    scheduled: scheduled / 100,
    unpaid: unpaid / 100,
    count: (rows || []).length,
    next: schedule.next,
  };
}
