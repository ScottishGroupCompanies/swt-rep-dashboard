import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";

const HASH_BYTES = 32;

export function hashCode(code) {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(String(code), salt, HASH_BYTES).toString("base64url");
  return `scrypt$${salt}$${hash}`;
}

export function bearerStatus(header, secret) {
  if (!secret) return 503;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(String(header ?? ""));
  if (!match) return 401;
  const got = createHash("sha256").update(match[1]).digest();
  const want = createHash("sha256").update(String(secret)).digest();
  if (!timingSafeEqual(got, want)) return 401;
  return null;
}
