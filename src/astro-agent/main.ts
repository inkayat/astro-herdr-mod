import { randomUUID } from "crypto";
import { exists } from "fs/promises";
import { View, div, type AsyncContext, type Context, type FocusHandle } from "gpui-kit";
import { InputState, h_flex, v_flex } from "gpui-base";
import { appHome, checking, closeOverlay, focused, knownAgents, pickFiles, pickFolder, props, readTextFile, run, spaces, theme, writeTextFile } from "herdr";
import { button, form, note, type Theme } from "./form";
import { capabilities, newLaunch, resumeLaunch, validateChoices, type Choices, type Instance, type Launcher, type Target } from "./launch";
import { registry, type Registry } from "./registry";

const defaults: Choices = { model: "", effort: "", skills: [], roleRef: "", memories: false };

export default class AstroAgent extends View {
  private handle!: FocusHandle;
  private model!: InputState;
  private skillName!: InputState;
  private target?: Target;
  private launchers?: Launcher[];
  private agent?: Launcher;
  private choices = defaults;
  private instances?: Instance[];
  private store?: Registry;
  private mode: "new" | "resume" = "new";
  private busy = false;
  private closed = false;
  private loadingError = "";
  private storeError = "";
  private actionError = "";

  init(_: unknown, cx: AsyncContext) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.model = InputState.new({ placeholder: "Provider default" });
    this.skillName = InputState.new({ placeholder: "e.g. code-review" });
    this.skillName.on("submit", (_, cx) => this.pickSkill(cx));
    if (checking()) return;
    const space = spaces().find(space => space.active);
    if (!space) return;
    const focus = focused();
    this.target = { space: space.id, machine: space.machine, cwd: (focus?.space === space.id ? focus.cwd : null) ?? space.folder };
    const store = this.store = registry(appHome(), readTextFile, writeTextFile);
    cx.spawn(async cx => {
      try { this.launchers = await knownAgents({ on: space.machine }); }
      catch { this.loadingError = "Could not check launchers on this machine. Reopen this dialog to try again."; }
      cx.notify();
    });
    cx.spawn(async cx => {
      try { this.instances = await store.list(); }
      catch { this.storeError = "Could not read the Astro Agent registry. It has not been changed."; }
      cx.notify();
    });
  }

  close() { this.closed = true; }

  private dismiss() {
    this.closed = true;
    const id = props()?.overlay;
    if (typeof id === "string") closeOverlay(id);
  }

  private select(agent: Launcher, cx: Context) {
    if (this.agent === agent) return;
    this.agent = agent;
    this.choices = defaults;
    this.model.set_value("");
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
    this.busy = true;
    this.actionError = "";
    cx.notify();
    cx.spawn(async cx => {
      try { await perform(); }
      catch (error) { this.actionError = error instanceof Error ? error.message : "Herdr could not complete the request."; }
      finally {
        this.busy = false;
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
      if (!await exists(path).catch(() => false)) {
        throw new Error(`Cannot access ${path}. Choose an existing skill or instructions file inside your home folder.`);
      }
    }
  }

  private launch(agent: Launcher, cx: Context, instance?: Instance) {
    const target = this.target;
    if (!target || !this.store) return;
    const store = this.store;
    this.action(cx, async () => {
      if (!instance && this.skillName.value().trim()) throw new Error("Add or clear the typed skill name before launching.");
      const choices = instance?.choices ?? { ...this.choices, model: this.model.value().trim() };
      const launch = instance
        ? { args: resumeLaunch(instance, agent, target), instance: null }
        : newLaunch(agent, target, choices, `aa-${randomUUID()}`);
      await this.checkFiles(agent, target, choices);
      if (this.closed) return;
      if (launch.instance?.resume) {
        try { await store.add(launch.instance); }
        catch { throw new Error("Could not save an Astro instance. No launch was sent; reopen the dialog and try again."); }
      }
      if (this.closed) return;
      if (!spaces().some(space => space.id === target.space && space.machine === target.machine)) throw new Error("The original space closed. Reopen Astro Agent in another space.");
      // `run` only queues this command. No returned tab ID, confirmation or retry.
      run("tab.new", launch.args);
      this.dismiss();
    });
  }

  private newView(t: Theme, target: Target) {
    const agent = this.agent;
    const view = v_flex().gap(12)
      .child(div().font_semibold().child("Launcher"))
      .child(this.loadingError ? note(t, this.loadingError) : !this.launchers ? note(t, "Checking launchers…")
        : this.launchers.length === 0 ? note(t, "Herdr has no configured agent launchers on this machine.")
        : h_flex().flex_wrap().gap(5).children(this.launchers.map(agent => button(t, `agent:${agent.key}`,
          agent.installed ? agent.name : `${agent.name} · not installed`, cx => this.select(agent, cx),
          { disabled: this.busy || !agent.installed, selected: this.agent === agent }))));
    return agent ? view.child(form(t, capabilities(agent, target.machine), {
      options: this.choices, model: this.model, skillName: this.skillName, busy: this.busy,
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
    const t = theme() as Theme;
    const target = this.target;
    const agent = this.agent;
    const mode = this.mode;
    return v_flex().id("astro-agent").size_full().p(16).gap(10).bg(t.popover).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).role("dialog").accessibility_label("Astro Agent Oluştur")
      .child(div().font_semibold().text_size(17).child("Astro Agent Oluştur"))
      .child(note(t, target ? `Folder: ${target.cwd || "Home folder"}${target.machine ? ` · ${target.machine}` : ""}` : "Open a Herdr space first."))
      .when(target, el => el.child(h_flex().flex_wrap().gap(5).children((["new", "resume"] as const).map(next =>
        button(t, `mode:${next}`, next === "new" ? "New agent" : "Saved conversations", cx => {
          this.mode = next; this.actionError = ""; cx.notify();
        }, { disabled: this.busy, selected: mode === next })))))
      .child(v_flex().id("astro-agent-fields").flex_1().min_h(0).overflow_y_scrollbar().pb(5)
        .when(target, el => el.child(mode === "new" ? this.newView(t, target!) : this.savedView(t, target!))))
      .when(this.actionError, el => el.child(div().text_color(t.blocked).child(this.actionError)))
      .child(h_flex().gap(8).justify_end()
        .child(button(t, "cancel", "Close", () => this.dismiss()))
        .when(mode === "new" && target, el => el.child(button(t, "launch", this.busy ? "Please wait…" : "Launch agent",
          cx => { if (agent) this.launch(agent, cx); }, { primary: true, disabled: !agent || this.busy }))));
  }
}
