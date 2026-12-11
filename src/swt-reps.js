import { getEnv } from "../api/lib/env.js";
import { firstName, isExcludedRep } from "./reps.js";

/** Shown for SWT sales that are not on the allowlist. Not a person and not a login. */
export const OTHER_HOUSE = "Other/House";

function norm(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Comma-separated Designer names. Empty means SWT lists every person, as before. */
export function swtAllowlist() {
  return getEnv("DASHBOARD_SWT_REPS")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function isSwtListedRep(name) {
  const list = swtAllowlist();
  if (!list.length) return true;
  const wanted = norm(name);
  if (!wanted) return false;
  return list.some((item) => norm(item) === wanted);
}

export function isHouseSwtRep(name) {
  if (!swtAllowlist().length) return false;
  if (!String(name ?? "").trim()) return false;
  if (isExcludedRep(name)) return false;
  return !isSwtListedRep(name);
}

export function isKatie(name) {
  return firstName(name).toLowerCase() === "katie";
}

/** Katie is only ever shown as her first name, including when a job title uses the full name. */
export function hideKatie(value) {
  if (value == null) return value;
  return String(value).replace(/\bKatie(?:\s+[A-Za-z][A-Za-z'’.-]+)+/g, "Katie");
}

/** Name safe to show. Katie is only ever the first name. SWT outsiders are Other/House. */
export function repLabel(name, company) {
  if (company === "SWT" && isHouseSwtRep(name)) return OTHER_HOUSE;
  if (isKatie(name)) return "Katie";
  return firstName(name);
}
