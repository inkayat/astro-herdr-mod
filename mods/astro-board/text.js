// Everything read from a FirstMate home is untrusted: it is shown as plain text only.

// C0/C1 controls, zero-width and bidi formatting, line separators, and lone surrogates.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ud800-\udfff\ufeff]/gu;

/** A single display line: unsafe characters become spaces, whitespace collapses, long text ends in "…". */
export function cleanText(value, max = 160) {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return "";
  const text = value.replace(UNSAFE, " ").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const end = max - 1; // Reserve one UTF-16 code unit for the ellipsis.
  const splitsPair = text.codePointAt(end - 1) > 0xffff;
  return `${text.slice(0, splitsPair ? end - 1 : end).trimEnd()}…`;
}

/** The first line of a string, or the value unchanged when it is not a string. */
export function firstLine(value) {
  return typeof value === "string" ? value.split(/\r?\n/, 1)[0] : value;
}

// FirstMate task ids: letters, digits, dot, underscore and hyphen, no leading dot, at most 64.
const TASK_ID = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}$/;

/** True for a name that is safe to use as one path segment under the FirstMate home. */
export function isTaskId(value) {
  return typeof value === "string" && TASK_ID.test(value);
}
