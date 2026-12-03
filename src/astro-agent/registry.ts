import { skillLimit, validId, type Choices, type Instance } from "./launch";

const schema = "astro-agent-instances/1";
const invalid = () => new Error("Astro Agent registry is invalid or uses an unsupported version. It was not changed.");
const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const line = (value: unknown, limit: number): value is string => typeof value === "string" && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value);
const machineName = (value: unknown): value is string | null => value === null || line(value, 200);

function decodeInstance(value: unknown): Instance {
  if (!object(value)) throw invalid();
  const { id, provider, cwd, machine, choices, resume } = value;
  if (typeof id !== "string" || !validId(id) || !line(provider, 200) || !line(cwd, 4096) || !machineName(machine) || !object(choices)) throw invalid();
  if (resume !== undefined && ((resume !== "claude" && resume !== "pi") || resume !== provider || machine !== null)) throw invalid();
  const { model, modelProvider, effort, skills, roleRef, memories } = choices;
  if (!line(model, 200) || !line(effort, 32) || !Array.isArray(skills) || skills.length > skillLimit
    || !skills.every((skill): skill is string => line(skill, 4096)) || !line(roleRef, 4096) || typeof memories !== "boolean"
    || (modelProvider !== undefined && !line(modelProvider, 100))) throw invalid();
  const clean: Choices = { model, effort, skills, roleRef, memories, ...(modelProvider === undefined ? {} : { modelProvider }) };
  return { id, provider, cwd, machine, choices: clean, ...(resume === undefined ? {} : { resume }) };
}

function decode(raw: string | null): Instance[] {
  if (raw === null) return [];
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw invalid(); }
  if (!object(value) || value.schema !== schema || !Array.isArray(value.instances)) throw invalid();
  const instances = value.instances.map(decodeInstance);
  if (new Set(instances.map(instance => instance.id)).size !== instances.length) throw invalid();
  return instances;
}

export interface Registry {
  list(): Promise<Instance[]>;
  add(instance: Instance): Promise<void>;
}

/** A successful write records the requested launch, not a confirmed native tab or provider session. */
export function registry(appHome: string, read: (path: string) => Promise<string | null>,
  write: (path: string, text: string, expected: string | null) => Promise<unknown>): Registry {
  const path = `${appHome}/astro-agent/instances.json`;
  async function load() {
    let raw: string | null;
    try { raw = await read(path); }
    catch { throw new Error("Could not read the Astro Agent registry. It was not changed."); }
    return { raw, instances: decode(raw) };
  }
  return {
    async list() { return (await load()).instances; },
    async add(instance: Instance) {
      const { raw, instances } = await load();
      if (instances.some(saved => saved.id === instance.id)) throw new Error("This Astro instance ID already exists. Start a new request.");
      instances.push(decodeInstance(instance));
      try { await write(path, `${JSON.stringify({ schema, instances }, null, 2)}\n`, raw); }
      catch { throw new Error("Could not save the Astro Agent registry; it may have just changed. Try launching again."); }
    },
  };
}
