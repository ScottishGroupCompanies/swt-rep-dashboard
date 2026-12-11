import { AsyncLocalStorage } from "node:async_hooks";

const requestEnv = new AsyncLocalStorage();

/**
 * Run `fn` with the Pages Function `context.env` visible to `getEnv` / `getBinding`.
 * AsyncLocalStorage keeps that binding on this request only. A module-level `let`
 * would leak across concurrent requests on the same isolate.
 */
export function runWithEnv(env, fn) {
  return requestEnv.run(env || {}, fn);
}

function currentEnv() {
  return requestEnv.getStore() || null;
}

function present(value) {
  return value != null && value !== "";
}

function envString(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  // A JSON environment variable arrives as an object. Bindings such as R2 also
  // arrive as objects; those stay on getBinding and are not stringified.
  if (value && typeof value === "object" && typeof value.get !== "function" && typeof value.put !== "function") {
    try {
      return JSON.stringify(value);
    } catch {
      return null;
    }
  }
  return null;
}

/** String env var: Pages `context.env` first, then `process.env` for tests and the local Node server. */
export function getEnv(name) {
  const current = currentEnv();
  if (current && present(current[name])) {
    const asString = envString(current[name]);
    if (asString != null && asString !== "") return asString;
  }
  const fallback = process.env[name];
  return fallback == null ? "" : String(fallback);
}

/** Non-string binding such as the R2 bucket on `context.env.STORAGE`. */
export function getBinding(name) {
  const current = currentEnv();
  if (current && current[name] != null) return current[name];
  return null;
}
