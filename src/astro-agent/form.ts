import { div, type Color, type Context, type NativeElement } from "gpui-kit";
import { Button, Input, type InputState, h_flex, v_flex } from "gpui-base";
import { skillLimit, type Capability, type Choices } from "./launch";

export type Theme = Record<string, Color>;
type Action = (cx: Context) => void;

export function button(t: Theme, id: string, label: string, action: Action, { disabled = false, selected = false, primary = false } = {}) {
  return Button.new(id).tab_index(0).disabled(disabled).selected(selected).accessibility_label(label)
    .h(30).px(10).rounded(6).border_1().border_color(selected ? t.accent : t.border)
    .bg(disabled ? t.popover : primary ? t.solid : selected ? t.selected : t.raised)
    .text_color(disabled ? t.dim : primary ? t.solid_foreground : t.foreground)
    .when(!disabled, el => el.focus(s => s.border_color(t.accent)))
    .when(!disabled && !primary, el => el.hover(s => s.bg(t.hover)))
    .on_click((_, cx) => action(cx)).child(label);
}

export function note(t: Theme, text: string) {
  return div().text_size(12).text_color(t.muted).whitespace_normal().child(text);
}

export function field(title: string, body: NativeElement) {
  return v_flex().gap(5).child(div().font_semibold().child(title)).child(body);
}

export function input(t: Theme, state: InputState, label: string, disabled: boolean) {
  return Input.new(state).accessibility_label(label).disabled(disabled).tab_index(0).w_full()
    .h(32).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_color(t.foreground);
}

interface Fields {
  options: Choices;
  skillName: InputState;
  busy: boolean;
  update: (patch: Partial<Choices>, cx: Context) => void;
  pickSkill: Action;
  pickRole: Action;
}

export function form(t: Theme, profile: Capability, f: Fields) {
  const { options, busy, update } = f;
  const missing = (reason: string) => note(t, profile.reason || reason);
  const skill = profile.skill;
  const atLimit = options.skills.length >= skillLimit;
  return v_flex().gap(12)
    .child(field("Model", profile.model
      ? v_flex().gap(4).child(h_flex().flex_wrap().gap(5).children([{ value: "", label: "Provider default", provider: undefined }, ...profile.model.choices].map(({ value, label, provider }) =>
        button(t, `model:${value}`, label, cx => update({ model: value, modelProvider: provider }, cx), { disabled: busy, selected: options.model === value }))))
        .child(note(t, profile.model.note))
      : missing(profile.modelReason ?? "No verified model flag for this launcher.")))
    .child(field("Effort", profile.effort
      ? v_flex().gap(4).child(h_flex().flex_wrap().gap(5).children(["", ...profile.effort.values].map(effort =>
        button(t, `effort:${effort}`, effort || "Default", cx => update({ effort }, cx), { disabled: busy, selected: options.effort === effort }))))
        .child(note(t, "Available levels depend on the selected model and provider settings."))
      : missing("No verified per-launch effort flag.")))
    .child(field("Skills", skill
      ? v_flex().gap(5)
        .when(skill.kind === "name", el => el.child(input(t, f.skillName, "Installed skill name", busy || atLimit)))
        .child(h_flex().flex_wrap().gap(5).child(button(t, "skill-add", skill.kind === "name" ? "Add installed skill" : skill.kind === "plugin" ? "Choose skill plugin folder" : "Choose skill files",
          f.pickSkill, { disabled: busy || atLimit })))
        .children(options.skills.map((path, i) => button(t, `skill:${i}`, `Remove ${path}`, cx => update({ skills: options.skills.filter((_, n) => n !== i) }, cx), { disabled: busy }).truncate()))
        .child(note(t, atLimit ? `Limit: ${skillLimit} skills.` : skill.kind === "plugin"
          ? "Choose trusted Claude plugin folders containing skills. A plugin can supply more than skills."
          : skill.kind === "file" ? "Select trusted SKILL.md files." : "Enter the name of a skill already installed in Hermes."))
      : missing("No verified per-launch skill selector. Provider skill discovery is unchanged.")))
    .child(field("Role / instructions", profile.role
      ? v_flex().gap(5)
        .child(h_flex().flex_wrap().gap(5)
          .child(button(t, "role-pick", "Choose instructions file", f.pickRole, { disabled: busy }))
          .when(options.roleRef, el => el.child(button(t, "role-clear", "Clear", cx => update({ roleRef: "" }, cx), { disabled: busy }))))
        .child(note(t, options.roleRef || "The provider reads the selected file. Astro saves only its path."))
      : missing("No verified additive instructions-file flag. Astro does not pass inline instructions through terminal argv.")))
    .child(field("Provider memory", v_flex().gap(5).child(note(t, profile.memory))
      .when(profile.memories, el => el.child(h_flex().flex_wrap().gap(5)
        .child(button(t, "memory-default", "Provider settings", cx => update({ memories: false }, cx), { disabled: busy, selected: !options.memories }))
        .child(button(t, "memory-enable", "Enable memories for launch", cx => update({ memories: true }, cx), { disabled: busy, selected: options.memories }))))))
    .child(field("Conversation resume", note(t, profile.conversation)));
}
