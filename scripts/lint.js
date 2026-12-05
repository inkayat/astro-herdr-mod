// Static guard for each module's boundary: what each mod may import from Herdr and the
// host, and what no mod may use (timers, fetch, network modules, direct fs writes).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MODS = join(import.meta.dir, "..", "mods");
const ALLOWED_HERDR = {
  "astro-board": new Set(["watchFolder", "readTextFile", "theme", "settings", "home", "pickFolder", "checking"]),
  "astro-agent": new Set(["appHome", "checking", "closeOverlay", "exec", "focused", "home", "knownAgents", "machines", "panes", "pickFiles", "pickFolder",
    "props", "readTextFile", "run", "spaces", "terminals", "theme", "writeTextFile"]),
};
const LIMITED_AGENT_IMPORTS = new Map([
  ["crypto", new Set(["randomUUID"])],
  ["fs/promises", new Set(["exists"])],
]);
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
    for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
      const importedFrom = match[2];
      const names = importedFrom === "herdr" ? allowed : mod === "astro-agent" ? LIMITED_AGENT_IMPORTS.get(importedFrom) : undefined;
      if (importedFrom !== "herdr" && !names) continue;
      for (const name of match[1].split(",").map((s) => s.trim()).filter(Boolean)) {
        if (!names?.has(name)) problems.push(`${mod}/${file}: imports "${name}" from ${importedFrom}`);
      }
    }
  }
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("lint: ok");
