import { runWithEnv } from "./env.js";

/**
 * Adapt a Node-style `{ status, headers, body }` handler to a Pages Function.
 * Every API response is `Cache-Control: no-store`. A `_headers` file does not
 * apply to Pages Functions, so the header has to be set here.
 */
export function pagesFunction(handle) {
  return async function onRequest(context) {
    const env = context?.env || {};
    return runWithEnv(env, async () => {
      try {
        const result = await handle(await toNodeRequest(context.request));
        return toResponse(result);
      } catch (error) {
        const status = error.status || 500;
        if (status === 500) {
          console.error(JSON.stringify({
            message: "request failed",
            error: error instanceof Error ? error.message : String(error),
          }));
        }
        return toResponse({
          status,
          body: { error: status === 400 ? "Invalid JSON." : "Something went wrong." },
        });
      }
    });
  };
}

export async function toNodeRequest(request) {
  const url = new URL(request.url);
  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  if (!headers["x-forwarded-proto"]) headers["x-forwarded-proto"] = url.protocol.replace(":", "");
  let body;
  if (request.method !== "GET" && request.method !== "HEAD") {
    body = await request.text();
    headers["content-length"] = String(new TextEncoder().encode(body).byteLength);
  }
  return {
    method: request.method,
    url: `${url.pathname}${url.search}`,
    headers,
    body,
    query: Object.fromEntries(url.searchParams),
  };
}

function toResponse(result) {
  const headers = new Headers();
  headers.set("Cache-Control", "no-store");
  for (const [key, value] of Object.entries(result?.headers || {})) {
    if (value != null) headers.set(key, String(value));
  }
  if (result?.bytes) {
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/octet-stream");
    return new Response(result.bytes, {
      status: result?.status || 500,
      headers,
    });
  }
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(result?.body ?? {}), {
    status: result?.status || 500,
    headers,
  });
}
