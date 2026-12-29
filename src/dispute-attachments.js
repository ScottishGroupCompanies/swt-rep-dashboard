/**
 * Private dispute attachments. Files stay in R2 and are served only through
 * the authenticated download route. Email to accounting is still a later stage;
 * this module builds the payload that mailer will send, including download links.
 */

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_DISPUTE = 5;
export const ATTACHMENT_DOWNLOAD_PATH = "/api/data/dispute-attachment";

const ALLOWED_TYPES = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/gif": [".gif"],
  "image/webp": [".webp"],
  "application/pdf": [".pdf"],
  "text/plain": [".txt"],
  "text/csv": [".csv"],
  "application/msword": [".doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.ms-excel": [".xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
};

const EXT_TO_TYPE = Object.fromEntries(
  Object.entries(ALLOWED_TYPES).flatMap(([type, extensions]) => extensions.map((ext) => [ext, type])),
);

function clip(value, max) {
  return String(value ?? "").replace(/\u00a0/g, " ").trim().slice(0, max);
}

function lower(value) {
  return clip(value, 200).toLowerCase();
}

export function attachmentPath(id) {
  return `sgc/dispute-attachments/${clip(id, 80)}`;
}

export function attachmentMetaPath(id) {
  return `${attachmentPath(id)}.json`;
}

export function safeFilename(name) {
  const base = clip(name, 180).split(/[/\\]/).pop() || "attachment";
  const cleaned = base.replace(/[^\w.\- ()[\]]+/g, "_").replace(/^\.+/, "") || "attachment";
  return cleaned.slice(0, 120);
}

export function extensionOf(filename) {
  const match = /\.[A-Za-z0-9]+$/.exec(safeFilename(filename));
  return match ? match[0].toLowerCase() : "";
}

export function declaredType(contentType, filename) {
  const raw = lower(contentType).split(";")[0];
  if (ALLOWED_TYPES[raw]) return raw;
  return EXT_TO_TYPE[extensionOf(filename)] || "";
}

function startsWith(bytes, signature) {
  if (!bytes || bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

function ascii(bytes, start, length) {
  return String.fromCharCode(...bytes.slice(start, start + length));
}

export function sniffContentType(bytes) {
  if (!bytes || !bytes.length) return "";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (ascii(bytes, 0, 6) === "GIF87a" || ascii(bytes, 0, 6) === "GIF89a") return "image/gif";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (ascii(bytes, 0, 4) === "%PDF") return "application/pdf";
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "application/msword";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
    return "application/zip";
  }
  if (bytes.every((value) => value === 0x09 || value === 0x0a || value === 0x0d || (value >= 0x20 && value !== 0x7f))) {
    return "text/plain";
  }
  return "";
}

function zipKind(filename, declared) {
  const ext = extensionOf(filename);
  if (ext === ".docx" || declared === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (ext === ".xlsx" || declared === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  return "";
}

export function decodeAttachmentData(data) {
  const raw = String(data ?? "").replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!raw) return { error: "Choose a file to attach." };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 !== 0) return { error: "That file could not be read." };
  try {
    const bytes = Uint8Array.from(Buffer.from(raw, "base64"));
    return { bytes };
  } catch {
    return { error: "That file could not be read." };
  }
}

export function validateAttachment({ filename, contentType, bytes } = {}) {
  const name = safeFilename(filename);
  const declared = declaredType(contentType, name);
  if (!declared) return { error: "Attach a photo, PDF, or common document." };
  if (!bytes || !bytes.length) return { error: "Choose a file to attach." };
  if (bytes.length > MAX_ATTACHMENT_BYTES) return { error: "Each file must be 10 MB or smaller." };
  const sniffed = sniffContentType(bytes);
  let type = declared;
  if (sniffed === "application/zip") {
    type = zipKind(name, declared);
    if (!type) return { error: "Attach a photo, PDF, or common document." };
  } else if (declared === "text/plain" || declared === "text/csv") {
    if (sniffed && sniffed !== "text/plain") return { error: "That file does not match its type." };
    type = declared;
  } else if (declared === "application/msword" || declared === "application/vnd.ms-excel") {
    if (sniffed !== "application/msword") return { error: "That file does not match its type." };
    type = declared;
  } else if (sniffed !== declared) {
    return { error: "That file does not match its type." };
  }
  const allowedExt = ALLOWED_TYPES[type] || [];
  const ext = extensionOf(name);
  if (ext && !allowedExt.includes(ext) && !(type === "application/msword" && ext === ".xls") && !(type === "application/vnd.ms-excel" && ext === ".doc")) {
    return { error: "Attach a photo, PDF, or common document." };
  }
  return { filename: name, contentType: type, size: bytes.length };
}

export function publicAttachment(meta) {
  if (!meta?.id) return null;
  return {
    id: clip(meta.id, 80),
    filename: safeFilename(meta.filename),
    contentType: clip(meta.contentType, 120),
    size: Number(meta.size) || 0,
  };
}

export function publicAttachments(list) {
  return (Array.isArray(list) ? list : []).map(publicAttachment).filter(Boolean).slice(0, MAX_ATTACHMENTS_PER_DISPUTE);
}

export function attachmentDownloadUrl(id, origin = "") {
  const path = `${ATTACHMENT_DOWNLOAD_PATH}?id=${encodeURIComponent(clip(id, 80))}`;
  const base = clip(origin, 200).replace(/\/$/, "");
  return base ? `${base}${path}` : path;
}

export function sameAttachmentOwner(viewer, meta) {
  if (!viewer || !meta) return false;
  if (viewer.role === "admin" || viewer.role === "accounting") return true;
  const names = [viewer.rep, viewer.name, viewer.demoRep].map(lower).filter(Boolean);
  return names.includes(lower(meta.rep)) || names.includes(lower(meta.uploadedBy));
}

export function attachmentMatchesDispute(meta, { rep, company, quote, jobNo } = {}) {
  if (!meta) return false;
  if (company && meta.company && meta.company !== company) return false;
  const keys = [quote, jobNo].map((value) => clip(value, 80)).filter(Boolean);
  if (keys.length && meta.quote && !keys.includes(meta.quote) && meta.jobNo && !keys.includes(meta.jobNo)) return false;
  if (rep && meta.rep && lower(meta.rep) !== lower(rep) && lower(meta.uploadedBy) !== lower(rep)) return false;
  return true;
}

export function approvalEmailPayload(record, { origin = "https://dashboard.scottishgroupcompanies.com" } = {}) {
  const attachments = publicAttachments(record?.attachments).map((file) => ({
    ...file,
    url: attachmentDownloadUrl(file.id, origin),
  }));
  const lines = [
    `Rep: ${clip(record?.rep, 120) || "Unknown"}`,
    `Company: ${clip(record?.company, 8)}`,
    `Quote: ${clip(record?.quote, 80)}`,
    `Decision: ${clip(record?.decision, 20)}`,
    record?.note ? `Note: ${clip(record.note, 1000)}` : "",
    attachments.length ? "Attachments:" : "Attachments: none",
    ...attachments.map((file) => `- ${file.filename}: ${file.url}`),
    attachments.length ? "Sign in to the dashboard to download each attachment." : "",
  ].filter(Boolean);
  return {
    to: "accounting",
    subject: `Commission dispute: ${clip(record?.company, 8)} ${clip(record?.quote, 80)}`.trim(),
    text: lines.join("\n"),
    attachments,
  };
}
