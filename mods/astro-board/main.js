// Astro Board: a read-only kanban of firstmate-config workflow runs in one FirstMate home.
// Cards move when bin/fm-workflow rewrites a run's workflow.json; nothing here polls,
// runs programs, writes to the FirstMate home or controls a task.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { watchFolder, readTextFile, theme, settings, home, pickFolder, checking } from "herdr";
import * as fs from "fs/promises";
import { createBoardSync } from "./sync.js";

const HOME_KEY = "astro-board.home";

const io = {
  watch: (dir) => watchFolder(dir),
  readText: (path) => readTextFile(path),
  listDirs: async (dir) => (await fs.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name),
  exists: (path) => fs.exists(path),
};

function clock(at) {
  if (!at) return "";
  const d = new Date(at * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export default class Board extends View {
  init(_props, cx) {
    this.home = localStorage.getItem(HOME_KEY) ?? "";
    this.filter = "all";
    this.query = "";
    this.sync = null;
    this.search = InputState.new({ placeholder: "Find a task…" });
    this.search.on("change", (_e, cx) => {
      this.query = this.search.value().trim().toLowerCase();
      cx.notify();
    });
    if (checking()) return;
    if (this.home) this.follow(cx);
  }

  /** (Re)starts following the chosen home; the previous run's watches are cancelled first. */
  follow(cx) {
    this.sync?.stop();
    const sync = createBoardSync({ home: this.home, io });
    this.sync = sync;
    cx.spawn(async (cx) => {
      await sync.run(() => cx.notify());
      cx.notify();
    });
  }

  useHome(dir, cx) {
    this.home = dir;
    localStorage.setItem(HOME_KEY, dir);
    this.follow(cx);
    cx.notify();
  }

  choose(cx) {
    cx.spawn(async (cx) => {
      const dir = await pickFolder({ prompt: "Choose the FirstMate home this board follows" });
      if (dir) this.useHome(dir, cx);
    });
  }

  async close(_cx) {
    this.sync?.stop();
    this.search.release?.();
  }

  render(cx) {
    const t = theme();
    const mono = settings().font_family ?? "JetBrains Mono";
    const tone = (name) => (name === "review" ? t.ansi5 : t[name]) ?? t.accent;

    const button = (id, label, onClick) =>
      div()
        .id(id)
        .px(10)
        .py(5)
        .rounded(7)
        .border_1()
        .border_color(t.border)
        .bg(t.surface)
        .text_size(12)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => onClick(cx))
        .child(label);
    const pill = (text, color = t.muted, bg = t.hover) =>
      div().px(6).py(1).rounded(6).bg(bg).text_size(11).text_color(color).font_family(mono).child(text);
    const dot = (color, size = 7) => div().w(size).h(size).rounded(size).bg(color).flex_none();

    if (!this.home) {
      const fallback = `${home()}/.firstmate`;
      return v_flex()
        .id("astro-board")
        .size_full()
        .items_center()
        .justify_center()
        .gap(10)
        .bg(t.background)
        .text_color(t.foreground)
        .text_size(13)
        .child(div().text_size(20).font_semibold().child("Board"))
        .child(div().text_color(t.dim).child("Choose the FirstMate home whose workflow runs this board follows."))
        .child(
          h_flex()
            .gap(8)
            .child(button("choose-home", "Choose folder…", (cx) => this.choose(cx)))
            .child(button("default-home", `Use ${fallback}`, (cx) => this.useHome(fallback, cx))),
        );
    }

    const board = this.sync?.board() ?? { columns: [], live: "starting", error: "", open: 0, attention: 0 };
    const matches = (c) =>
      (this.filter === "all" || c.column === "blocked") &&
      (!this.query || [c.title, c.id, c.workflow, c.step].some((s) => s.toLowerCase().includes(this.query)));

    const status = {
      live: [t.done, "Live"],
      starting: [t.dim, "Loading"],
      paused: [t.blocked, "Paused"],
      error: [t.blocked, "Not connected"],
      stopped: [t.dim, "Stopped"],
    }[board.live] ?? [t.dim, board.live];

    const segment = (id, label, value, count) =>
      h_flex()
        .id(id)
        .px(10)
        .py(5)
        .gap(6)
        .items_center()
        .rounded(6)
        .text_size(12)
        .cursor_pointer()
        .when(this.filter === value, (el) => el.bg(t.selected ?? t.hover).text_color(t.foreground))
        .when(this.filter !== value, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => {
          this.filter = value;
          cx.notify();
        })
        .child(label)
        .when(count !== undefined, (el) => el.child(pill(String(count), t.blocked)));

    const card = (c) => {
      const color = tone(board.columns.find((col) => col.id === c.column)?.tone ?? "dim");
      const last = c.lastTransition;
      return v_flex()
        .p(8)
        .gap(6)
        .rounded(7)
        .border_1()
        .border_color(t.border)
        .bg(t.raised ?? t.surface)
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(div().flex_1().min_w(0).truncate().font_family(mono).text_size(11).text_color(t.dim).child(c.id))
            .when(Boolean(c.workflow), (el) => el.child(pill(c.workflow))),
        )
        .child(div().font_medium().text_color(t.foreground).child(c.title))
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(h_flex().gap(5).items_center().child(dot(color, 6)).child(div().font_family(mono).text_size(11).text_color(t.muted).child(c.round)))
            .children(c.badges.map((b) => pill(b.text, tone(b.tone)))),
        )
        .when(Boolean(c.reason), (el) => el.child(div().text_size(12).text_color(t.blocked).child(c.reason)))
        .when(c.members.length > 0, (el) =>
          el.child(h_flex().gap(6).children(c.members.map((m) => pill(`${m.step} · ${m.state}`, m.state === "fail" ? t.blocked : m.state === "running" ? t.working : t.muted)))),
        )
        .when(Boolean(last), (el) =>
          el.child(
            div()
              .border_t(1)
              .border_color(t.border)
              .pt(6)
              .font_family(mono)
              .text_size(11)
              .text_color(t.dim)
              .child(`${last.step}#${last.run ?? "?"} ${last.outcome} → ${last.to}  ${clock(last.at)}`),
          ),
        );
    };

    const lane = (col) => {
      const cards = col.cards.filter(matches);
      return v_flex()
        .flex_1()
        .min_w(200)
        .h_full()
        .min_h(0)
        .rounded(10)
        .border_1()
        .border_color(t.border)
        .bg(t.surface)
        .child(div().h(2).flex_none().bg(tone(col.tone)))
        .child(
          h_flex()
            .h(40)
            .px(10)
            .gap(8)
            .items_center()
            .flex_none()
            .child(dot(tone(col.tone)))
            .child(div().text_size(13).font_semibold().child(col.title))
            .child(div().flex_1())
            .child(pill(String(cards.length))),
        )
        .child(
          v_flex()
            .id(`lane-${col.id}`)
            .flex_1()
            .min_h(0)
            .px(8)
            .pb(8)
            .gap(8)
            .overflow_y_scrollbar()
            .children(cards.length ? cards.map(card) : [div().p(8).text_size(12).text_color(t.dim).child("No tasks")]),
        );
    };

    return v_flex()
      .id("astro-board")
      .size_full()
      .min_h(0)
      .p(16)
      .gap(12)
      .bg(t.background)
      .text_color(t.foreground)
      .text_size(13)
      .child(
        h_flex()
          .flex_none()
          .gap(12)
          .items_center()
          .justify_between()
          .child(
            v_flex()
              .gap(2)
              .child(div().text_size(22).font_semibold().child("Board"))
              .child(div().text_size(12).text_color(t.dim).child(`${board.open} open · ${board.attention} need attention`)),
          )
          .child(
            h_flex()
              .gap(8)
              .items_center()
              .min_w(0)
              .child(dot(status[0]))
              .child(div().text_size(12).text_color(t.muted).child(status[1]))
              .child(div().min_w(0).truncate().font_family(mono).text_size(11).text_color(t.dim).child(this.home))
              .when(board.live === "paused" || board.live === "error", (el) => el.child(button("retry", "Refresh", (cx) => this.follow(cx))))
              .child(button("change-home", "Change", (cx) => this.choose(cx))),
          ),
      )
      .when(Boolean(board.error), (el) => el.child(div().flex_none().text_size(12).text_color(t.blocked).child(board.error)))
      .child(
        h_flex()
          .flex_none()
          .gap(8)
          .items_center()
          .child(
            h_flex()
              .p(2)
              .gap(2)
              .rounded(8)
              .border_1()
              .border_color(t.border)
              .child(segment("filter-all", "All tasks", "all"))
              .child(segment("filter-attention", "Needs attention", "attention", board.attention)),
          )
          .child(div().flex_1())
          .child(Input.new(this.search).w(260).h(30).px(10).rounded(8).border_1().border_color(t.border).bg(t.surface).text_size(12)),
      )
      .child(h_flex().id("lanes").flex_1().min_h(0).gap(8).overflow_x_scrollbar().children(board.columns.map(lane)));
  }
}
