import { randomUUID } from "crypto";
import { exists } from "fs/promises";
import { View, div, type AsyncContext, type Context, type FocusHandle } from "gpui-kit";
import { InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, home, knownAgents, machines, panes, pickFiles, pickFolder, props, readTextFile, run, spaces, terminals, theme, writeTextFile, type SpaceInfo } from "herdr";
import { button, field, form, input, note, type Theme } from "./form";
import { inboxFiles } from "./inbox";
import { boundLaunchers, capabilities, inboxBinding, namedRun, newLaunch, resumeLaunch, validateChoices, validId, validName, type Choices, type Instance, type Launcher, type Target } from "./launch";
import { registry, type Registry } from "./registry";

const defaults: Choices = { model: "", effort: "", skills: [], roleRef: "", memories: false };
const ready = (space: SpaceInfo) => machines().some(machine => machine.name === space.machine && machine.layout === "ready");
/** Live, named Astro Agents on this computer, each labelled with its identity; another machine's addresses carry a `machine/` prefix. */
const astroAgents = () => terminals().filter(terminal => terminal.state === "live" && typeof terminal.name === "string"
  && validId(String(terminal.labels?.["astro-agent"] ?? "")) && !String(terminal.address).includes("/"));
// The inbox command waits while herdr-core holds its notice for a person's draft, up to 60 s after their last key by default.
const sendLimit = 120_000;
const messageId = /^\d{10,}-\d+-[0-9a-f]{8}$/;
function hcFailure({ code, stderr }: { code: number; stderr: string }) {
  try {
    const error = JSON.parse(stderr)?.error;
    if (typeof error?.message === "string") return { kind: String(error.kind ?? ""), message: error.message as string };
  } catch {}
  return { kind: "", message: stderr.trim() || `hc exited with code ${code}.` };
}

export default class AstroAgent extends View {
  private handle!: FocusHandle;
  /** SpaceInfo.folder: where the workspace starts new terminals. */
  private workspaceFolder = "";
  private launcherCheck = 0;
  private skillName!: InputState;
  private agentName!: InputState;
  private messageText!: InputState;
  private recipient?: { address: string; name: string; id: string };
  private sentNote = "";
  private target?: Target;
  private launchers?: Launcher[];
  private agent?: Launcher;
  private choices = defaults;
  private instances?: Instance[];
  private store?: Registry;
  private mode: "new" | "resume" | "message" = "new";
  private acting = false;
  private pendingTab?: { id: string; name: string; space: string };
  private get busy() { return this.acting || this.pendingTab !== undefined; }
  private closed = false;
  /** Opened by the dialog's Dock button as `pane.split {mod, props: {mode: "message", source}}`: only the composer, closed like any pane. */
  private docked = false;
  /** Docked: the chat terminal it was opened from; without one it offers no recipient. */
  private source: string | null = null;
  /** Dialog: the chat that had pane focus when it opened, if a split can target its pane. */
  private origin: { pane: string; address: string } | null = null;
  private loadingError = "";
  private storeError = "";
  private actionError = "";

  init(_: unknown, cx: AsyncContext) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.skillName = InputState.new({ placeholder: "e.g. code-review" });
    this.skillName.on("submit", (_, cx) => this.pickSkill(cx));
    this.agentName = InputState.new({ placeholder: "e.g. reviewer" });
    this.messageText = InputState.new({ placeholder: "Message text" });
    this.messageText.on("submit", (_, cx) => this.send(cx));
    const given = props();
    this.docked = given?.mode === "message";
    if (this.docked) {
      this.mode = "message";
      this.source = typeof given.source === "string" ? given.source : null;
    } else {
      // An overlay leaves pane focus on the chat; a layout terminal block has no pane to split beside.
      const focus = focused();
      const address = focus?.shown ?? focus?.terminal;
      if (focus?.pane && address) this.origin = { pane: focus.pane, address };
    }
    if (checking()) return;
    const store = this.store = registry(appHome(), readTextFile, writeTextFile);
    const space = spaces().find(space => space.active);
    if (space && ready(space)) this.selectSpace(space, cx);
    cx.spawn(async cx => {
      try { this.instances = await store.list(); }
      catch (error) { this.storeError = (error as Error).message; }
      cx.notify();
    });
  }

  close() { this.closed = true; }

  private dismiss() {
    this.closed = true;
    const id = props()?.overlay;
    if (typeof id === "string") closeOverlay(id);
  }

  /** A local workspace starts in the focused terminal's folder when it has focus, else in its own folder. */
  private selectSpace(space: SpaceInfo, cx: Context) {
    const focus = focused();
    const reload = this.target?.machine !== space.machine || this.loadingError !== "";
    this.workspaceFolder = space.folder;
    const focusFolder = space.machine === null && focus?.space === space.id ? focus.cwd : null;
    this.target = { space: space.id, machine: space.machine, cwd: focusFolder ?? space.folder };
    this.actionError = "";
    if (reload) {
      // Launchers and their options belong to the workspace's machine.
      this.launchers = undefined;
      this.agent = undefined;
      this.choices = defaults;
      this.loadingError = "";
      const machine = space.machine;
      const check = ++this.launcherCheck;
      cx.spawn(async cx => {
        let launchers: Launcher[] | undefined;
        let error = "";
        try { launchers = await knownAgents({ on: machine }); }
        catch { error = "Could not check launchers on this machine. Choose the workspace again to retry."; }
        if (check !== this.launcherCheck) return;
        this.launchers = launchers;
        this.loadingError = error;
        if (!this.closed) cx.notify();
      });
    }
    cx.notify();
  }

  private select(agent: Launcher, cx: Context) {
    if (this.agent === agent) return;
    this.agent = agent;
    this.choices = defaults;
    this.skillName.set_value("");
    this.actionError = "";
    cx.notify();
  }

  private updateChoices(patch: Partial<Choices>, cx: Context) {
    this.choices = { ...this.choices, ...patch };
    this.actionError = "";
    cx.notify();
  }

  private action(cx: Context, perform: () => void | Promise<void>) {
    if (this.busy || this.closed || checking()) return;
    this.acting = true;
    this.actionError = "";
    cx.notify();
    cx.spawn(async cx => {
      try { await perform(); }
      catch (error) { this.actionError = error instanceof Error ? error.message : "Herdr could not complete the request."; }
      finally {
        this.acting = false;
        if (!this.closed) cx.notify();
      }
    });
  }

  private pickSkill(cx: Context) {
    const profile = this.agent && this.target && capabilities(this.agent, this.target.machine);
    if (!profile?.skill) return;
    const skill = profile.skill;
    this.action(cx, async () => {
      const name = this.skillName.value().trim();
      const picked = skill.kind === "name" ? [name] : skill.kind === "plugin" ? [await pickFolder({ prompt: "Choose skill plugin" })]
        : await pickFiles({ prompt: "Choose SKILL.md files", multiple: true });
      if (!picked || this.closed) return;
      if (skill.kind === "file" && picked.some(path => !path || !/(^|[\\/])SKILL\.md$/.test(path))) throw new Error("Choose files named SKILL.md.");
      const skills = [...new Set([...this.choices.skills, ...picked.filter((path): path is string => path !== null)])];
      const next = { ...this.choices, skills };
      validateChoices(profile, next);
      this.choices = next;
      if (skill.kind === "name") this.skillName.set_value("");
    });
  }

  private async checkFiles(agent: Launcher, target: Target, choices: Choices) {
    const kind = capabilities(agent, target.machine).skill?.kind;
    const paths = kind === "file" || kind === "plugin" ? choices.skills : [];
    for (const path of choices.roleRef ? [...paths, choices.roleRef] : paths) {
      let found = false;
      try { found = await exists(path); } catch {}
      if (!found) throw new Error(`Cannot access ${path}. Choose an existing skill or instructions file inside your home folder.`);
    }
  }

  private launch(agent: Launcher, cx: Context, instance?: Instance) {
    const target = this.target;
    if (!target || !this.store) return;
    const store = this.store;
    this.action(cx, async () => {
      if (!instance && this.skillName.value().trim()) throw new Error("Add or clear the typed skill name before launching.");
      const name = instance ? "" : this.agentName.value().trim();
      const binding = name ? inboxBinding(agent, target.machine) : null;
      if (name) {
        if (target.machine !== null) throw new Error("Names are available only for workspaces on this computer.");
        validName(name);
        if (!binding) {
          throw new Error(`Astro has no verified inbox binding for the ${agent.name} launcher, so it cannot name it. Leave the name empty to start it unnamed.`);
        }
        if (terminals().some(terminal => terminal.state === "live" && terminal.name === name && !String(terminal.address).includes("/"))) {
          throw new Error(`An agent named ${name} is already running. Choose another name.`);
        }
      }
      const choices = instance?.choices ?? this.choices;
      const launch = instance
        ? { args: resumeLaunch(instance, agent, target), instance: null }
        : newLaunch(agent, target, choices, `aa-${randomUUID()}`);
      let named: { id: string; argv: string[] } | undefined;
      if (binding && launch.instance) {
        // herdr-core resolves the launcher where it starts terminals and then spawns that path directly; a shell function or alias is no program.
        const launcher = launch.args.argv[0];
        const found = await exec("hc", ["exec", "--", "sh", "-c", 'command -v -- "$1"', "astro", launcher]);
        const program = found.stdout.trim();
        if (found.code !== 0 || !program.startsWith("/") || program.includes("\n")) {
          throw new Error(`Astro can name only a launcher that is a program on herdr-core's PATH, and ${launcher} is not one there.`);
        }
        const inbox = await this.writeInbox();
        const id = launch.instance.id;
        const argv = namedRun({ ...launch.args, folder: launch.args.folder || home(),
          argv: binding.extend([program, ...launch.args.argv.slice(1)], inbox) }, name, id);
        named = { id, argv };
      }
      await this.checkFiles(agent, target, choices);
      if (this.closed) return;
      if (launch.instance?.resume) {
        try { await store.add(launch.instance); }
        catch (error) { throw new Error(`${(error as Error).message} No launch was sent.`); }
      }
      if (this.closed) return;
      if (!spaces().some(space => space.id === target.space && space.machine === target.machine)) throw new Error("The chosen workspace closed. Choose another workspace.");
      if (named) {
        const result = await exec("hc", named.argv);
        if (result.code !== 0) throw new Error(`Herdr could not start ${name}: ${hcFailure(result).message}`);
        if (!this.closed) this.pendingTab = { id: named.id, name, space: target.space };
        return;
      }
      // `run` only queues this command. No returned tab ID, confirmation or retry.
      run("tab.new", launch.args);
      this.dismiss();
    });
  }

  /** Core starts the terminal before Herdr adopts it. Live snapshots re-render this view when the pane arrives. */
  private nameAdoptedTab() {
    const pending = this.pendingTab;
    if (!pending || this.closed) return;
    const { id, name, space } = pending;
    const terminal = terminals().find(t => t.labels?.["astro-agent"] === id && typeof t.address === "string" && !t.address.includes("/"));
    if (!terminal) return;
    const pane = panes().find(p => p.terminal === terminal.address);
    if (terminal.state !== "live" || terminal.labels["herdr.tab"] !== id || terminal.labels["herdr.space"] !== space || (pane && pane.tab !== id)) {
      this.pendingTab = undefined;
      this.actionError = `Herdr could not name ${name}'s tab: the original terminal ended or left its tab.`;
      return;
    }
    const tab = spaces().find(s => s.id === space)?.tabs.find(t => t.id === id);
    if (!pane || !tab) return;
    this.pendingTab = undefined;
    if (!tab.named) run("tab.rename", { id, name });
    this.dismiss();
  }

  /** Astro's inbox command and the contract that teaches named agents to use it, rewritten only when they changed. */
  private async writeInbox() {
    const inbox = inboxFiles(`${appHome()}/astro-agent`);
    for (const [path, text] of inbox.files) {
      const current = await readTextFile(path);
      if (current !== text) await writeTextFile(path, text, current);
    }
    return inbox;
  }

  /** The message goes to the agent's own inbox through a private draft file; Astro's inbox command types at most a fixed notice. */
  private send(cx: Context) {
    const to = this.recipient;
    if (!to) return;
    this.sentNote = "";
    this.action(cx, async () => {
      const text = this.messageText.value().trim();
      if (!text) throw new Error("Write a message first.");
      if (!astroAgents().some(agent => agent.address === to.address && agent.name === to.name && agent.labels["astro-agent"] === to.id)) {
        throw new Error(`${to.name} is no longer running. Choose a live agent.`);
      }
      const inbox = await this.writeInbox();
      const why = (result: { code: number; stderr: string }) => hcFailure(result).message.replace(/^astro-msg: /, "").replace(/\.$/, "");
      // The message is written only to a private file; process arguments carry that draft's name, never the text or a path.
      // The name comes from the inbox command's answer; Astro writes into its own drafts folder, where the command reads that name back.
      let draft: string;
      try {
        const answer = await exec("hc", ["exec", "--", "sh", inbox.script, "draft"]);
        if (answer.code !== 0) throw new Error(why(answer));
        draft = answer.stdout.trim().split("/").pop() ?? "";
        if (!messageId.test(draft)) throw new Error("the inbox command gave no private draft");
        await writeTextFile(`${inbox.drafts}/${draft}`, text, null);
      } catch (error) {
        throw new Error(`Not queued for ${to.name}: ${(error as Error).message}`);
      }
      const unconfirmed = (reason: string) => new Error(`Delivery to ${to.name} not confirmed: ${reason}. Check ${to.name}'s inbox before sending again.`);
      let result: { code: number; stdout: string; stderr: string };
      try {
        result = await exec("hc", ["exec", "--timeout", "115", "--", "sh", inbox.script, "send", "--id", to.id, "--draft", draft, "--", to.name], { timeout: sendLimit });
      } catch (error) {
        throw unconfirmed((error as Error).message);
      }
      // Only the inbox command's own receipt lines decide: `queued` is in the inbox, `refused` never got there, anything else is unknown.
      const lines = result.stdout.split("\n");
      const queued = lines.some(line => line.startsWith("queued ") && line.endsWith(` for ${to.name}`) && messageId.test(line.slice(7, -to.name.length - 5)));
      if (!queued) {
        const refused = result.code === 2 ? lines.find(line => line.startsWith("refused: ")) : undefined;
        if (refused) throw new Error(`Not queued for ${to.name}: ${refused.slice(9)}`);
        throw unconfirmed(why(result));
      }
      this.messageText.set_value("");
      const notice = lines.find(line => line === `notified ${to.name}` || line.startsWith("not notified: ") || line.startsWith("notice unconfirmed: "));
      this.sentNote = notice === `notified ${to.name}` ? `Queued for ${to.name} and notified.`
        : `Queued for ${to.name}; ${notice ?? "notice unconfirmed"}. It stays in ${to.name}'s inbox.`;
    });
  }

  /** The composer docks below the chat the dialog opened from, bound to that chat's terminal. */
  private dock(cx: Context) {
    const origin = this.origin;
    if (!origin || this.busy) return;
    // The docked composer starts empty, so docking would drop an unsent message.
    if (this.messageText.value() !== "") {
      this.actionError = "Send or clear your message before docking; the docked composer starts empty.";
      cx.notify();
      return;
    }
    run("pane.split", { direction: "down", pane: origin.pane, mod: "astro-agent", props: { mode: "message", source: origin.address } });
    this.dismiss();
  }

  private messageView(t: Theme) {
    const agents = this.docked && !this.source ? [] : astroAgents().filter(agent => agent.address !== this.source);
    const origin = this.origin;
    return v_flex().gap(12)
      .child(field("To", agents.length
        ? h_flex().flex_wrap().gap(5).children(agents.map(agent => button(t, `to:${agent.address}`, `${agent.name} · ${agent.status ?? "no status"}`, cx => {
          this.recipient = { address: agent.address, name: agent.name, id: agent.labels["astro-agent"] };
          this.sentNote = ""; this.actionError = ""; cx.notify();
        }, { disabled: this.busy, selected: this.recipient?.address === agent.address })))
        : note(t, this.docked && !this.source
          ? "This composer does not know which chat it was opened from, so it offers no one. Close it and dock it again from Astro Agent: Message an agent."
          : "No named Astro Agent is running on this computer. Give an agent a name when you create it.")))
      .child(field("Message", v_flex().gap(5).child(input(t, this.messageText, "Message text", this.busy))
        .child(note(t, "Astro queues it in that agent's inbox and types only a short notice into its conversation, after any draft you are typing there."))))
      .when(this.sentNote, el => el.child(note(t, this.sentNote)))
      .when(!this.docked && origin, el => el.child(h_flex().child(button(t, "dock",
        `Dock below ${terminals().find(terminal => terminal.address === origin!.address)?.name ?? origin!.address}`, cx => this.dock(cx), { disabled: this.busy }))));
  }

  private pickProject(cx: Context) {
    this.action(cx, async () => {
      const folder = await pickFolder({ prompt: "Use folder" });
      if (folder && !this.closed && this.target) this.target = { ...this.target, cwd: folder };
    });
  }

  private placeView(t: Theme, target: Target | undefined) {
    const eligible = spaces().filter(ready);
    const view = v_flex().gap(12).child(field("Workspace", eligible.length
      ? h_flex().flex_wrap().gap(5).children(eligible.map(space => button(t, `space:${space.id}`,
        space.machine ? `${space.name} · ${space.machine}` : space.name, cx => this.selectSpace(space, cx),
        { disabled: this.busy, selected: target?.space === space.id })))
      : note(t, "No workspace is ready. Open a Herdr space first.")));
    if (!target) return view;
    return view.child(field("Project folder", this.mode === "resume"
      ? note(t, "A saved conversation reopens in its original folder.")
      : v_flex().gap(5).child(note(t, target.cwd || "Home folder"))
        .child(target.machine
          ? note(t, "Folders can be chosen only on this computer. Agents on another machine start in the workspace folder.")
          : h_flex().flex_wrap().gap(5)
            .child(button(t, "folder-pick", "Choose folder…", cx => this.pickProject(cx), { disabled: this.busy }))
            .when(target.cwd !== this.workspaceFolder, el => el.child(button(t, "folder-reset", "Use workspace folder", cx => {
              this.target = { ...target, cwd: this.workspaceFolder }; cx.notify();
            }, { disabled: this.busy }))))));
  }

  private newView(t: Theme, target: Target) {
    const agent = this.agent;
    const view = v_flex().gap(12)
      .child(field("Name", target.machine
        ? note(t, "Names are available only for workspaces on this computer.")
        : v_flex().gap(5).child(input(t, this.agentName, "Agent name", this.busy))
          .child(note(t, this.agent && !inboxBinding(this.agent, null)
            ? `Astro has no verified inbox binding for ${this.agent.name}, so it starts unnamed. Verified: ${boundLaunchers().join(", ")}.`
            : "Optional. People and other named agents then message it by this name through its Astro inbox."))))
      .child(div().font_semibold().child("Launcher"))
      .child(this.loadingError ? note(t, this.loadingError) : !this.launchers ? note(t, "Checking launchers…")
        : this.launchers.length === 0 ? note(t, "Herdr has no configured agent launchers on this machine.")
        : h_flex().flex_wrap().gap(5).children(this.launchers.map(agent => button(t, `agent:${agent.key}`,
          agent.installed ? agent.name : `${agent.name} · not installed`, cx => this.select(agent, cx),
          { disabled: this.busy || !agent.installed, selected: this.agent === agent }))));
    return agent ? view.child(form(t, capabilities(agent, target.machine), {
      options: this.choices, skillName: this.skillName, busy: this.busy,
      update: (patch, cx) => this.updateChoices(patch, cx), pickSkill: cx => this.pickSkill(cx),
      pickRole: cx => this.action(cx, async () => {
        const paths = await pickFiles({ prompt: "Choose instructions file" });
        if (paths?.[0] && !this.closed) this.choices = { ...this.choices, roleRef: paths[0] };
      }),
    })) : view;
  }

  private savedView(t: Theme, target: Target) {
    const saved = this.instances?.filter(instance => instance.resume).reverse();
    const view = v_flex().gap(10).child(note(t, "Close the original agent before reopening its conversation. A saved entry does not confirm that the original launch created a session."));
    if (this.storeError || this.loadingError) return view.child(note(t, this.storeError || this.loadingError));
    if (!saved || !this.launchers) return view.child(note(t, "Loading saved conversations…"));
    if (!saved.length) return view.child(note(t, "No exact-ID conversations saved by Astro Agent."));
    const launchers = this.launchers;
    return view.children(saved.map(instance => {
      const agent = launchers.find(agent => agent.key === instance.provider);
      const usable = agent?.installed && capabilities(agent, target.machine).resume === instance.resume;
      return v_flex().gap(4).p(8).rounded(6).border_1().border_color(t.border)
        .child(div().font_semibold().child(`${agent?.name ?? instance.provider} · ${instance.id}`))
        .child(note(t, instance.cwd || "Home folder"))
        .when(instance.choices.roleRef, el => el.child(note(t, `Instructions: ${instance.choices.roleRef}`)))
        .when(instance.choices.skills.length, el => el.child(note(t, `Skills: ${instance.choices.skills.join(", ")}`)))
        .child(usable ? h_flex().child(button(t, `resume:${instance.id}`, "Resume in a new tab", cx => this.launch(agent, cx, instance), { disabled: this.busy }))
          : note(t, "Resume requires the original stock launcher installed and a local space."));
    }));
  }

  render() {
    this.nameAdoptedTab();
    const t = theme() as Theme;
    const target = this.target;
    const agent = this.agent;
    const mode = this.mode;
    return v_flex().id("astro-agent").size_full().p(16).gap(10).bg(t.popover).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).role("dialog").accessibility_label("Astro Agent")
      .child(div().font_semibold().text_size(17).child(this.docked ? "Message an Astro Agent" : "Astro Agent"))
      .when(!this.docked, el => el.child(h_flex().flex_wrap().gap(5).children((["new", "resume", "message"] as const).map(next =>
        button(t, `mode:${next}`, next === "new" ? "New agent" : next === "resume" ? "Saved conversations" : "Message an agent", cx => {
          this.mode = next; this.actionError = ""; this.sentNote = ""; cx.notify();
        }, { disabled: this.busy, selected: mode === next })))))
      .child(v_flex().id("astro-agent-fields").flex_1().min_h(0).overflow_y_scrollbar().pb(5).gap(12)
        .when(mode === "message", el => el.child(this.messageView(t)))
        .when(mode !== "message", el => el.child(this.placeView(t, target)))
        .when(mode !== "message" && target, el => el.child(mode === "new" ? this.newView(t, target!) : this.savedView(t, target!))))
      .when(this.actionError, el => el.child(div().text_color(t.blocked).child(this.actionError)))
      .when(this.pendingTab, el => el.child(note(t, `Waiting for Herdr to open ${this.pendingTab!.name}'s tab…`)))
      .child(h_flex().gap(8).justify_end()
        .when(!this.docked, el => el.child(button(t, "cancel", "Close", () => this.dismiss())))
        .when(mode === "new" && target, el => el.child(button(t, "launch", this.busy ? "Please wait…" : "Launch agent",
          cx => { if (agent) this.launch(agent, cx); }, { primary: true, disabled: !agent || this.busy })))
        .when(mode === "message", el => el.child(button(t, "send", this.busy ? "Sending…" : "Send",
          cx => this.send(cx), { primary: true, disabled: !this.recipient || this.busy }))));
  }
}
