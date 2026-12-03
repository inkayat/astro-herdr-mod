export interface Launcher {
  key: string;
  name: string;
  run: string[];
  installed: boolean;
}

export interface Target {
  space: string;
  cwd: string;
  machine: string | null;
}

export interface Choices {
  model: string;
  effort: string;
  skills: string[];
  roleRef: string;
  memories: boolean;
}

type ExactResume = "claude" | "pi";

export interface Instance {
  id: string;
  provider: string;
  cwd: string;
  machine: string | null;
  choices: Choices;
  resume?: ExactResume;
}

export interface Capability {
  reason?: string;
  model?: { flag: string; hint: string; extendedContext?: boolean };
  effort?: { flag: string; values: readonly string[] };
  skill?: { flag: string; kind: "plugin" | "file" | "name" };
  role?: string;
  memories?: boolean;
  memory: string;
  conversation: string;
  resume?: ExactResume;
}

type Profile = Capability & { stock: string[] };
const profiles = new Map<string, Profile>(Object.entries({
  claude: {
    stock: ["claude"], model: { flag: "--model", hint: "e.g. sonnet", extendedContext: true },
    effort: { flag: "--effort", values: ["low", "medium", "high", "xhigh", "max", "ultracode"] },
    skill: { flag: "--plugin-dir", kind: "plugin" }, role: "--append-system-prompt-file", resume: "claude",
    memory: "Claude manages CLAUDE.md and auto memory. Its settings control whether auto memory is on.",
    conversation: "Saved sessions can be reopened by ID here. Core auto-resume is not verified for Claude.",
  },
  pi: {
    stock: ["pi"], model: { flag: "--model", hint: "e.g. openai/gpt-5.4" },
    effort: { flag: "--thinking", values: ["off", "minimal", "low", "medium", "high", "xhigh", "max"] },
    skill: { flag: "--skill", kind: "file" }, role: "--append-system-prompt", resume: "pi",
    memory: "Pi reads persistent project context such as AGENTS.md. Astro does not manage a separate Pi memory store.",
    conversation: "Reopen by ID here or let Pi report native Core auto-resume once it has saved the session. Requires compatible Pi and Core.",
  },
  codex: {
    stock: ["codex", "--no-daemon"], model: { flag: "--model", hint: "e.g. gpt-5.4" },
    effort: { flag: "-c", values: ["none", "minimal", "low", "medium", "high", "xhigh", "max"] },
    memories: true,
    memory: "Codex manages AGENTS.md and account-local memories. Opt in for this launch or leave settings unchanged.",
    conversation: "Resume in Codex itself. The launcher cannot assign an ID to a new Codex conversation.",
  },
  hermes: {
    stock: ["hermes"], model: { flag: "--model", hint: "e.g. anthropic/claude-sonnet-4" },
    effort: { flag: "--reasoning", values: ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] },
    skill: { flag: "--skills", kind: "name" },
    memory: "Hermes manages MEMORY.md and USER.md in its provider profile.",
    conversation: "Resume in Hermes itself. Astro does not use a session-title match as an exact ID.",
  },
  gemini: {
    stock: ["gemini"], model: { flag: "--model", hint: "e.g. flash" },
    memory: "Gemini manages persistent context such as GEMINI.md. Astro does not change Gemini settings.",
    conversation: "Resume in Gemini itself. Astro has no verified exact-ID launch and resume contract.",
  },
  opencode: {
    stock: ["opencode"],
    reason: "No version-verified option is declared here for the stock OpenCode launcher.",
    memory: "OpenCode manages persistent project instructions such as AGENTS.md.",
    conversation: "Resume in OpenCode itself. Astro has no verified exact-ID launch and resume contract.",
  },
} satisfies Record<string, Profile>));

export function capabilities(agent: Launcher, machine: string | null): Capability {
  const profile = profiles.get(agent.key);
  const reason = machine !== null ? "Provider options are not verified for remote launchers."
    : !profile ? "Astro has no version-verified options for this launcher."
    : agent.run.length !== profile.stock.length || profile.stock.some((word, i) => word !== agent.run[i])
      ? "Astro cannot verify options for a custom launcher." : "";
  if (!reason && profile) return profile;
  return { reason, memory: "Provider-managed; Astro changes no memory settings for this launcher.",
    conversation: "Astro cannot verify conversation resume for this launcher." };
}

export const skillLimit = 8;
export const validId = (id: string) => /^aa-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
function absolutePath(path: string) {
  return path.length <= 4096 && !/[\x00-\x1f\x7f]/.test(path) && /^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(path);
}

export function validateChoices(profile: Capability, choices: Choices) {
  const { model, effort, skills, roleRef, memories } = choices;
  const modelName = profile.model?.extendedContext ? model.replace(/\[1m\]$/, "") : model;
  if (model && (!profile.model || model.length > 200 || !/^[a-z0-9][a-z0-9._:/@+ -]*$/i.test(modelName))) {
    throw new Error(profile.reason ?? "Choose a valid model name supported by this launcher.");
  }
  if (effort && !profile.effort?.values.includes(effort)) throw new Error(profile.reason ?? "This effort is not supported by this launcher.");
  if (skills.length && (!profile.skill || skills.length > skillLimit || !skills.every(skill => profile.skill?.kind === "name"
    ? /^[a-z0-9][a-z0-9_.-]{0,99}$/i.test(skill) : absolutePath(skill)))) {
    throw new Error(profile.reason ?? "Choose valid skill files, plugin folders or installed skill names for this launcher.");
  }
  if (roleRef && (!profile.role || !absolutePath(roleRef))) throw new Error(profile.reason ?? "Choose an absolute role/instructions file supported by this launcher.");
  if (memories && !profile.memories) throw new Error(profile.reason ?? "This launcher does not support a memory override.");
}

function launchArgv(agent: Launcher, profile: Capability, choices: Choices, id: string, resume: boolean) {
  if (!agent.installed || !agent.run[0]) throw new Error("This launcher is not installed.");
  validateChoices(profile, choices);
  const { model, effort, skills, roleRef, memories } = choices;
  const argv = [...agent.run];
  if (agent.key === "hermes" && (model || effort || skills.length)) argv.push("chat");
  if (model && profile.model) argv.push(profile.model.flag, model);
  if (effort && profile.effort) argv.push(profile.effort.flag, agent.key === "codex" ? `model_reasoning_effort="${effort}"` : effort);
  if (profile.skill) for (const skill of skills) argv.push(profile.skill.flag, skill);
  if (roleRef && profile.role) argv.push(profile.role, roleRef);
  if (memories) argv.push("--enable", "memories");
  if (profile.resume) argv.push(resume ? profile.resume === "pi" ? "--session" : "--resume" : "--session-id", id.slice(3));
  return argv;
}

export function newLaunch(agent: Launcher, target: Target, choices: Choices, id: string) {
  if (!validId(id)) throw new Error("Invalid Astro instance ID.");
  const profile = capabilities(agent, target.machine);
  const instance: Instance = { id, provider: agent.key, cwd: target.cwd, machine: target.machine, choices };
  if (profile.resume) instance.resume = profile.resume;
  return { instance, args: { space: target.space, name: agent.name, folder: target.cwd,
    argv: launchArgv(agent, profile, choices, id, false) } };
}

export function resumeLaunch(instance: Instance, agent: Launcher, target: Target) {
  const profile = capabilities(agent, target.machine);
  if (instance.machine !== target.machine || agent.key !== instance.provider || !profile.resume || profile.resume !== instance.resume) {
    throw new Error("Astro cannot resume this instance with the current launcher and space.");
  }
  return { space: target.space, name: agent.name, folder: instance.cwd,
    argv: launchArgv(agent, profile, instance.choices, instance.id, true) };
}
