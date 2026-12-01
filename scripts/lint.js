// Static guard for each module's boundary: what a mod may import from Herdr, and the
// capabilities it must never use (timers, programs, network, writes).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MODS = join(import.meta.dir, "..", "mods");
const ALLOWED_HERDR = {
  "astro-board": new Set(["watchFolder", "readTextFile", "theme", "settings", "home", "pickFolder", "checking"]),
};
const FORBIDDEN = [
  [/\bcx\.timer\b/, "timers (cx.timer)"],
  [/\bset(Timeout|Interval)\s*\(/, "setTimeout/setInterval"],
  [/\bfetch\s*\(/, "network (fetch)"],
  [/from\s+["'](net|websocket)["']/, "network modules"],
  [/\bfs\.(writeFile|unlink|rmdir|mkdir)\b/, "file writes"],
];

const problems = [];
for (const mod of readdirSync(MODS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
  const dir = join(MODS, mod);
  try {
    const manifest = JSON.parse(readFileSync(join(dir, "mod.json"), "utf8"));
    if (typeof manifest.place !== "string") problems.push(`${mod}/mod.json: missing "place"`);
  } catch (e) {
    problems.push(`${mod}/mod.json: ${e.message}`);
  }
  const allowed = ALLOWED_HERDR[mod];
  if (!allowed) problems.push(`${mod}: no Herdr import allow-list in scripts/lint.js`);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    const source = readFileSync(join(dir, file), "utf8");
    for (const [pattern, what] of FORBIDDEN) if (pattern.test(source)) problems.push(`${mod}/${file}: uses ${what}`);
    for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']herdr["']/g)) {
      for (const name of match[1].split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!allowed?.has(name)) problems.push(`${mod}/${file}: imports "${name}" from herdr`);
      }
    }
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("lint: ok");
