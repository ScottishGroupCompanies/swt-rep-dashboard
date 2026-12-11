import { getEnv } from "../lib/env.js";
import { vercel } from "../lib/http.js";

export function publishableKey() {
  return getEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY").trim() || getEnv("CLERK_PUBLISHABLE_KEY").trim();
}

export async function handle(req) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return { status: 405, body: { error: "Method not allowed." } };
  }
  const key = publishableKey();
  return { status: 200, body: { enabled: Boolean(key), publishableKey: key } };
}

export default vercel(handle);
