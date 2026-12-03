import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newLaunch } from "../../src/astro-agent/launch";
import { registry } from "../../src/astro-agent/registry";

const id = "aa-12345678-8123-4567-8123-123456789abc";
const target = { space: "sp1", cwd: "/project", machine: null };
const choices = { model: "", effort: "", skills: [], roleRef: "", memories: false };

async function isolatedStore(use: (root: string, read: (path: string) => Promise<string | null>, write: (path: string, text: string, expected: string | null) => Promise<void>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "astro-agent-registry-"));
  async function read(path: string) {
    try { return await readFile(path, "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  }
  try {
    await use(root, read, async (path, text, expected) => {
      if ((await read(path)) !== expected) throw new Error("stale snapshot");
      await mkdir(join(root, "astro-agent"), { recursive: true });
      await writeFile(path, text);
    });
  } finally { await rm(root, { recursive: true, force: true }); }
}

test("saved instances reload with stable identity without storing launcher secrets or terminal claims", async () => {
  await isolatedStore(async (root, read, write) => {
    const store = registry(root, read, write);
    const custom = { key: "claude", name: "Custom", installed: true, run: ["wrapper", "--token=never-store-this"] };
    await store.add(newLaunch(custom, target, choices, id).instance);
    const saved = await registry(root, read, write).list();
    expect(saved).toEqual([{ id, provider: "claude", cwd: "/project", machine: null, choices }]);
    const raw = await read(join(root, "astro-agent", "instances.json"));
    expect(raw).not.toContain("never-store-this");
    expect(JSON.parse(raw!).schema).toBe("astro-agent-instances/1");
    await expect(store.add(saved[0])).rejects.toThrow(/already exists/i);
  });
});

test("a conflict does not replace a newer snapshot or retry the write", async () => {
  await isolatedStore(async (root, read, write) => {
    const a = { key: "pi", name: "Pi", run: ["pi"], installed: true };
    const next = newLaunch(a, target, choices, "aa-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa").instance;
    const own = newLaunch(a, target, choices, id).instance;
    const other = registry(root, read, write);
    const stale = registry(root, read, async (path, text, expected) => {
      await other.add(next);
      await write(path, text, expected);
    });
    await expect(stale.add(own)).rejects.toThrow(/could not save.*try launching again/i);
    expect(await other.list()).toEqual([next]);
  });
});

test("unknown schemas and corrupt records fail closed instead of being overwritten", async () => {
  await isolatedStore(async (root, read, write) => {
    const path = join(root, "astro-agent", "instances.json");
    const bad = JSON.stringify({ schema: "astro-agent-instances/2", instances: [] });
    await write(path, bad, null);
    const store = registry(root, read, write);
    const instance = newLaunch({ key: "pi", name: "Pi", run: ["pi"], installed: true }, target, choices, id).instance;
    await expect(store.add(instance)).rejects.toThrow(/registry/i);
    expect(await read(path)).toBe(bad);
    await write(path, JSON.stringify({ schema: "astro-agent-instances/1", instances: [{ ...instance, cwd: "contains\u0000nul" }] }), bad);
    await expect(store.list()).rejects.toThrow(/registry/i);
  });
});

test("a Pi model keeps its provider across a reload; a legacy record stays without one", async () => {
  await isolatedStore(async (root, read, write) => {
    const pi = { key: "pi", name: "Pi", run: ["pi"], installed: true };
    const legacy = { id: "aa-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", provider: "pi", cwd: "/project", machine: null, resume: "pi" as const,
      choices: { ...choices, model: "openai/gpt-6.2-sol" } };
    const path = join(root, "astro-agent", "instances.json");
    await write(path, JSON.stringify({ schema: "astro-agent-instances/1", instances: [legacy] }), null);
    const store = registry(root, read, write);
    const bound = newLaunch(pi, target, { ...choices, model: "anthropic/claude-opus-5-5", modelProvider: "anthropic" }, id).instance;
    await store.add(bound);
    expect((await registry(root, read, write).list()).map(instance => instance.choices)).toEqual([
      { ...choices, model: "openai/gpt-6.2-sol" },
      { ...choices, model: "anthropic/claude-opus-5-5", modelProvider: "anthropic" },
    ]);
    expect(JSON.parse((await read(path))!).instances[0].choices).not.toHaveProperty("modelProvider");
    await write(path, JSON.stringify({ schema: "astro-agent-instances/1", instances: [{ ...legacy, choices: { ...legacy.choices, modelProvider: 7 } }] }), await read(path));
    await expect(store.list()).rejects.toThrow(/registry/i);
  });
});
