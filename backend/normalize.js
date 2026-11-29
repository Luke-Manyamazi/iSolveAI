import crypto from "node:crypto";

export const MAX_INPUT_CHARS = 2000;

/**
 * Redact details that vary per user or could be private, while keeping the
 * parts that identify the error itself (error codes, exception names, messages).
 * The redacted text is what we hash, cache, and send to the AI.
 */
export function redact(input) {
  let t = String(input).slice(0, MAX_INPUT_CHARS);

  t = t
    // emails
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    // GUIDs
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      "<guid>"
    )
    // IPv4 addresses (optionally with port)
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d{2,5})?\b/g, "<ip>")
    // long token-like strings (API keys, JWTs, session ids)
    .replace(/\b[A-Za-z0-9_\-]{32,}\b/g, "<token>")
    // long hex memory addresses (error codes like 0x80070005 are 8 digits and kept)
    .replace(/\b0x[0-9a-f]{9,16}\b/gi, "<addr>")
    // Windows paths: C:\Users\name\...
    .replace(/\b[a-z]:\\(?:[^\s\\"'<>|:*?]+\\?)*/gi, "<path>")
    // UNC paths
    .replace(/\\\\[^\s\\]+(?:\\[^\s\\]+)*/g, "<path>")
    // Unix paths with at least two segments: /home/user/app/file.js
    .replace(/(?<![\w:])\/(?:[\w.@~+-]+\/)+[\w.@~+-]*/g, "<path>")
    // ISO / common timestamps
    .replace(
      /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g,
      "<time>"
    )
    .replace(/\b\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?\b/g, "<time>")
    // line/column suffixes left after a path was replaced: <path>:42:13
    .replace(/<path>:\d+(?::\d+)?/g, "<path>")
    // pid / line / column numbers
    .replace(/\b(pid|process id|line|col|column)[\s:=#]+\d+/gi, "$1 <n>")
    // file:line:col suffixes such as app.js:42:13
    .replace(/(\.\w{1,5}):\d+(?::\d+)?\b/g, "$1:<n>");

  return t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

/** Canonical form used for cache keys. Case and whitespace insensitive. */
export function normalizeForKey(redacted) {
  return redacted.toLowerCase().replace(/\s+/g, " ").trim();
}

export function hashKey(normalized) {
  return crypto.createHash("sha256").update(normalized).digest("hex");
}
