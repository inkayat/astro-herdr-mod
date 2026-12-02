// FirstMate worker status files are append-only lines:
//   <state> [key=<slug>] [at=<epoch>]: <text>
// A blocked or needs-decision line stays open until a resolved line with the same key
// (no key matches no key); later working or done lines do not close it.
import { cleanText } from "./text.js";

const LINE = /^([a-z][a-z-]*)((?:\s+\[[A-Za-z0-9_-]+=[^\]\n]*\])*)\s*:\s?(.*)$/;
const KEY = /\[key=([^\]]*)\]/;

/** The open blockers in a status file's complete lines, oldest first. */
export function openBlockers(text) {
  if (typeof text !== "string") return [];
  const end = text.lastIndexOf("\n");
  if (end < 0) return [];
  const open = new Map();
  for (const line of text.slice(0, end).split("\n")) {
    const match = LINE.exec(line);
    if (!match) continue;
    const [, state, tags, body] = match;
    const key = KEY.exec(tags)?.[1] ?? "";
    if (state === "blocked" || state === "needs-decision") {
      open.delete(key);
      open.set(key, { state, key: cleanText(key, 64), text: cleanText(body, 240) });
    } else if (state === "resolved") {
      open.delete(key);
    }
  }
  return [...open.values()];
}
