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
  /** Set only for a model listed under one provider; legacy records have none. */
  modelProvider?: string;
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
  model?: { flag: string; providerFlag?: string; choices: readonly ModelChoice[]; note: string; extendedContext?: boolean };
  modelReason?: string;
  effort?: { flag: string; values: readonly string[] };
  skill?: { flag: string; kind: "plugin" | "file" | "name" };
  role?: string;
  memories?: boolean;
  memory: string;
  conversation: string;
  resume?: ExactResume;
}

export interface ModelChoice { value: string; label: string; provider?: string }

// Aliases: https://code.claude.com/docs/en/model-config#model-aliases (current for Claude Code 2.1.335).
const claudeModels = [
  { value: "opus", label: "Opus" }, { value: "sonnet", label: "Sonnet" }, { value: "haiku", label: "Haiku" },
  { value: "fable", label: "Fable" }, { value: "opus[1m]", label: "Opus 1M" }, { value: "sonnet[1m]", label: "Sonnet 1M" },
  { value: "opusplan", label: "Opus plan, Sonnet build" },
];
// Listed models in codex-rs/models-manager/models.json at rust-v0.173.0, in its priority order.
const codexModels = [
  { value: "gpt-6.2-sol", label: "GPT-6.2-Sol" }, { value: "gpt-6.2-astra", label: "GPT-6.2-Astra" },
  { value: "gpt-6.1-terra", label: "GPT-6.1 Terra" }, { value: "gpt-6.1-sol", label: "GPT-6.1-Sol" },
  { value: "gpt-6-astra", label: "GPT-6-Astra" }, { value: "gpt-6-sol", label: "GPT-6-Sol" }, { value: "gpt-6-luna", label: "GPT-6-Luna" },
  { value: "gpt-5.6-sol", label: "GPT-5.6-Sol" }, { value: "gpt-5.6-terra", label: "GPT-5.6-Terra" },
  { value: "gpt-5.6-luna", label: "GPT-5.6-Luna" }, { value: "gpt-5.5", label: "GPT-5.5" },
];
// defaultModelPerProvider in packages/coding-agent/src/core/model-resolver.ts at pi-mono v1.7.0, as provider/id.
const piModels = [
  "amazon-bedrock/us.anthropic.claude-opus-5-5", "ant-ling/Ling-3.1-flash", "anthropic/claude-opus-5-5", "openai/gpt-6.2-sol",
  "azure/gpt-6.2-sol", "openai-codex/gpt-6.2-sol", "radius/balanced", "nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",
  "deepseek/deepseek-v4-pro", "google/gemini-4-argon", "google-vertex/gemini-4-argon", "github-copilot/gpt-6.1-sol",
  "openrouter/moonshotai/kimi-k2.7-code", "vercel-ai-gateway/zai/glm-5.3", "xai/grok-4.7", "groq/openai/gpt-oss-120b",
  "cerebras/gpt-oss-120b", "zai/glm-5.3", "zai-coding-cn/glm-5.3", "mistral/mistral-medium-latest",
  "minimax/MiniMax-M3", "minimax-cn/MiniMax-M3", "moonshotai/kimi-k2.7-code", "moonshotai-cn/kimi-k2.7-code",
  "huggingface/moonshotai/Kimi-K2.7-Code", "fireworks/accounts/fireworks/models/kimi-k3", "together/moonshotai/Kimi-K3", "baseten/zai-org/GLM-5.3",
  "opencode/kimi-k2.7-code", "opencode-go/kimi-k3.1-pro", "kimi-coding/kimi-for-coding", "meta/muse-spark-1.3",
  "cloudflare-workers-ai/@cf/zai-org/glm-5.3", "cloudflare-ai-gateway/workers-ai/@cf/zai-org/glm-5.3", "qwen-token-plan/qwen3.8-max", "qwen-token-plan-cn/qwen3.8-max",
  "qwen-token-plan-individual/qwen3.8-max", "qwen-token-plan-individual-cn/qwen3.8-max", "xiaomi/mimo-v2.6-pro", "xiaomi-token-plan-cn/mimo-v2.6-pro",
  "xiaomi-token-plan-ams/mimo-v2.6-pro", "xiaomi-token-plan-sgp/mimo-v2.6-pro",
].map(value => ({ value, label: value, provider: value.slice(0, value.indexOf("/")) }));
// Model aliases in docs/cli/cli-reference.md at gemini-cli v0.72.0.
const geminiModels = [{ value: "auto", label: "Auto" }, { value: "pro", label: "Pro" }, { value: "flash", label: "Flash" }, { value: "flash-lite", label: "Flash-Lite" }];

type Profile = Capability & { stock: string[] };
const profiles = new Map<string, Profile>(Object.entries({
  claude: {
    stock: ["claude"], model: { flag: "--model", choices: claudeModels, extendedContext: true,
      note: "Aliases follow your Claude provider. On the Anthropic API: Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.2." },
    effort: { flag: "--effort", values: ["low", "medium", "high", "xhigh", "max", "ultracode"] },
    skill: { flag: "--plugin-dir", kind: "plugin" }, role: "--append-system-prompt-file", resume: "claude",
    memory: "Claude manages CLAUDE.md and auto memory. Its settings control whether auto memory is on.",
    conversation: "Saved sessions can be reopened by ID here. Core auto-resume is not verified for Claude.",
  },
  pi: {
    stock: ["pi"], model: { flag: "--model", providerFlag: "--provider", choices: piModels,
      note: "The default model of each Pi 1.7.0 provider. Pi needs that provider signed in; pick other models in Pi with /model." },
    effort: { flag: "--thinking", values: ["off", "minimal", "low", "medium", "high", "xhigh", "max"] },
    skill: { flag: "--skill", kind: "file" }, role: "--append-system-prompt", resume: "pi",
    memory: "Pi reads persistent project context such as AGENTS.md. Astro does not manage a separate Pi memory store.",
    conversation: "Reopen by ID here or let Pi report native Core auto-resume once it has saved the session. Requires compatible Pi and Core.",
  },
  codex: {
    stock: ["codex", "--no-daemon"], model: { flag: "--model", choices: codexModels,
      note: "The models Codex 0.173.0 lists. Your plan decides which ones you can use." },
    effort: { flag: "-c", values: ["none", "minimal", "low", "medium", "high", "xhigh", "max"] },
    memories: true,
    memory: "Codex manages AGENTS.md and account-local memories. Opt in for this launch or leave settings unchanged.",
    conversation: "Resume in Codex itself. The launcher cannot assign an ID to a new Codex conversation.",
  },
  hermes: {
    stock: ["hermes"],
    modelReason: "Hermes resolves model names against the provider in its config.yaml and a remote catalog, which Astro does not read. Hermes uses its configured model.",
    effort: { flag: "--reasoning", values: ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] },
    skill: { flag: "--skills", kind: "name" },
    memory: "Hermes manages MEMORY.md and USER.md in its provider profile.",
    conversation: "Resume in Hermes itself. Astro does not use a session-title match as an exact ID.",
  },
  gemini: {
    stock: ["gemini"], model: { flag: "--model", choices: geminiModels,
      note: "Gemini CLI 0.72.0 aliases. Gemini resolves each one to a model your account can use." },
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

/** What a launch binding gets: Astro's inbox contract as text and as a file, as a skill folder inside an Agent Skills plugin, and as a setup turn file. */
export interface InboxContract { plugin: string; skill: string; contract: string; contractFile: string; firstTurn: string }
/**
 * How a stock launcher is told Astro's inbox contract when it starts: the only per-provider part of naming. Storage,
 * commands, notices and receipts are the same for every launcher. A future launcher becomes nameable by adding one
 * entry here: Herdr's stock argv for it, the version its documented interface was verified on, and how that interface
 * gets the contract. Launchers without an entry, and launchers whose argv differs from the stock one, start unnamed.
 */
interface InboxBinding { stock: string[]; verified: string; extend: (argv: string[], inbox: InboxContract) => string[] }
const inboxBindings = new Map<string, InboxBinding>(Object.entries({
  // https://code.claude.com/docs/en/plugins-reference: --plugin-dir loads a plugin, and with it the skill, for this session.
  claude: { stock: ["claude"], verified: "Claude Code 2.1.336", extend: (argv, inbox) => [...argv, "--plugin-dir", inbox.plugin] },
  // `pi --help` 1.7.0: --skill <path> loads a skill file or directory.
  pi: { stock: ["pi"], verified: "Pi 1.7.0", extend: (argv, inbox) => [...argv, "--skill", inbox.skill] },
  // docs/system-prompt-customization.md at oh-my-pi v19.4.3: a single-line --append-system-prompt value is read as a file
  // and appended to the system prompt. It takes the place of a discovered APPEND_SYSTEM.md for that run.
  omp: { stock: ["omp"], verified: "OMP 19.4.3", extend: (argv, inbox) => [...argv, "--append-system-prompt", inbox.contractFile] },
  // codex-rs config.schema.json at rust-v0.173.0: developer_instructions is inserted as a developer message; -c sets it for this run.
  codex: { stock: ["codex", "--no-daemon"], verified: "Codex 0.173.0",
    extend: (argv, inbox) => [...argv, "-c", `developer_instructions=${JSON.stringify(inbox.contract)}`] },
  // `hermes chat --help` v0.23.6: on a terminal, --query-file seeds the interactive session with the file as its first turn.
  // Hermes loads skills only from its own folders, so the contract comes as one visible setup turn per named launch.
  hermes: { stock: ["hermes"], verified: "Hermes v0.23.6", extend: (argv, inbox) =>
    [...argv[1] === "chat" ? argv : [argv[0], "chat", ...argv.slice(1)], "--query-file", inbox.firstTurn] },
} satisfies Record<string, InboxBinding>));

/** The binding of a stock launcher on this computer, or null: custom and remote launchers are never trusted to load it. */
export function inboxBinding(agent: Launcher, machine: string | null) {
  const binding = inboxBindings.get(agent.key);
  const stock = binding && agent.run.length === binding.stock.length && binding.stock.every((word, i) => word === agent.run[i]);
  return stock && machine === null ? binding : null;
}

/** The launcher versions whose binding was verified, for the dialog to name. */
export const boundLaunchers = () => [...inboxBindings.values()].map(binding => binding.verified);

export const skillLimit = 8;
export const validId = (id: string) => /^aa-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
function absolutePath(path: string) {
  return path.length <= 4096 && !/[\x00-\x1f\x7f]/.test(path) && /^(?:\/|[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/i.test(path);
}

export function validateChoices(profile: Capability, choices: Choices) {
  const { model, modelProvider, effort, skills, roleRef, memories } = choices;
  const modelName = profile.model?.extendedContext ? model.replace(/\[1m\]$/, "") : model;
  if (model && (!profile.model || model.length > 200 || !/^[a-z0-9][a-z0-9._:/@+ -]*$/i.test(modelName))) {
    throw new Error(profile.reason ?? "Choose a valid model name supported by this launcher.");
  }
  if (modelProvider && (!profile.model?.providerFlag || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(modelProvider) || !model.startsWith(`${modelProvider}/`))) {
    throw new Error(profile.reason ?? "Choose a model listed for its provider.");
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
  const { model, modelProvider, effort, skills, roleRef, memories } = choices;
  const argv = [...agent.run];
  if (agent.key === "hermes" && (effort || skills.length)) argv.push("chat");
  // Pi reads `provider/id` only as a hint; --provider pins the id to the listed provider.
  if (model && modelProvider && profile.model?.providerFlag) {
    argv.push(profile.model.providerFlag, modelProvider, profile.model.flag, model.slice(modelProvider.length + 1));
  } else if (model && profile.model) argv.push(profile.model.flag, model);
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
  // Saved instances keep their original model for exact resume; a new launch takes only a listed one.
  if (choices.model && !profile.model?.choices.some(choice => choice.value === choices.model && (choice.provider ?? "") === (choices.modelProvider ?? ""))) {
    throw new Error(profile.reason ?? profile.modelReason ?? "Choose a model from this launcher's list.");
  }
  const instance: Instance = { id, provider: agent.key, cwd: target.cwd, machine: target.machine, choices };
  if (profile.resume) instance.resume = profile.resume;
  return { instance, args: { space: target.space, name: agent.name, folder: target.cwd,
    argv: launchArgv(agent, profile, choices, id, false) } };
}

/** herdr-core's name rule (0.1.23); Astro also refuses every t+digit name because addresses such as t1f look like that. */
export function validName(name: string) {
  if (!/^[a-z0-9][a-z0-9._-]{0,31}$/.test(name) || /^t\d/.test(name)) {
    throw new Error("Use a name of 1-32 lowercase letters, digits, '.', '_' or '-' that starts with a letter or digit, but not with t and a digit.");
  }
}

/** herdr-core starts the agent under a name unique among its live terminals, labelled with its Astro identity, and Herdr shows it as a new tab in the space. */
export function namedRun(args: { space: string; folder: string; argv: string[] }, name: string, id: string) {
  validName(name);
  if (!validId(id)) throw new Error("Invalid Astro agent identity.");
  // herdr-core never reads a program containing "/" as a template (templates.rs `load`, 0.1.23), and spawns it directly.
  if (!/^\/[^\n\r]*$/.test(args.argv[0] ?? "")) throw new Error("A named agent needs its launcher's resolved program path.");
  return ["run", "--bg", "--json", "--no-parent", "--name", name, "--cwd", args.folder,
    "--label", `herdr.space=${args.space}`, "--label", `astro-agent=${id}`, "--", ...args.argv];
}

export function resumeLaunch(instance: Instance, agent: Launcher, target: Target) {
  const profile = capabilities(agent, target.machine);
  if (instance.machine !== target.machine || agent.key !== instance.provider || !profile.resume || profile.resume !== instance.resume) {
    throw new Error("Astro cannot resume this instance with the current launcher and space.");
  }
  return { space: target.space, name: agent.name, folder: instance.cwd,
    argv: launchArgv(agent, profile, instance.choices, instance.id, true) };
}
