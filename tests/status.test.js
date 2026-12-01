import { describe, expect, test } from "bun:test";
import { openBlockers } from "../mods/astro-board/status.js";

describe("openBlockers", () => {
  test("a blocked line stays open after later working or done lines", () => {
    const text = "working [at=1]: start\nblocked [at=2]: tests need a database\nworking [at=3]: still going\n";
    expect(openBlockers(text)).toEqual([{ state: "blocked", key: "", text: "tests need a database" }]);
  });

  test("a keyed decision closes only with a resolved line carrying the same key", () => {
    const text = [
      "needs-decision [key=api] [at=1]: REST or RPC?",
      "needs-decision [key=db] [at=2]: which database?",
      "resolved [key=db] [at=3]: postgres",
      "done [at=4]: finished",
      "",
    ].join("\n");
    expect(openBlockers(text)).toEqual([{ state: "needs-decision", key: "api", text: "REST or RPC?" }]);
  });

  test("an unkeyed resolved line closes unkeyed blockers", () => {
    expect(openBlockers("blocked [at=1]: down\nresolved [at=2]: back up\n")).toEqual([]);
  });

  test("a trailing line without a newline is still being written and is ignored", () => {
    expect(openBlockers("working [at=1]: a\nblocked [at=2]: half")).toEqual([]);
  });

  test("malformed lines and unknown states are ignored", () => {
    expect(openBlockers("garbage\n: nothing\ncaptain-held [key=x] [at=1]: tracked\n")).toEqual([]);
  });

  test("empty or missing input has no blockers", () => {
    expect(openBlockers("")).toEqual([]);
    expect(openBlockers(null)).toEqual([]);
  });
});
