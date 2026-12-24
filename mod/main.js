// Herdr mod: AGY Snapshots
// Save and restore Herdr layouts with exact Antigravity (agy) conversation IDs,
// resuming empty keep:true shells in place after reboot.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  home,
  notify,
  props,
  terminals,
  theme,
} from "herdr";

function formatTime(iso) {
  if (!iso) return "";
  return iso.replace("T", " ").slice(0, 16);
}

export default class AgySnapshot extends View {
  init(_props, cx) {
    this.snapshots = [];
    this.expanded = null;
    this.busy = false;
    this.status = "";
    this.error = "";
    this.input = InputState.new({ placeholder: "Snapshot name (default)" });
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.refresh(cx);
  }

  binPath() {
    return `${home()}/.local/bin/hc-snapshot`;
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), ["list", "--json"]);
        const data = JSON.parse(res.stdout || "{}");
        this.snapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
        this.error = "";
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  saveSnapshot(cx) {
    if (this.busy) return;
    const name = (this.input.value() || "").trim() || "default";
    this.busy = true;
    this.status = `Saving '${name}'…`;
    this.error = "";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), ["save", name, "--json"]);
        if (res.code !== 0) {
          this.error = (res.stderr || res.stdout || "Save failed").trim();
          this.status = "";
        } else {
          const info = JSON.parse(res.stdout || "{}");
          const msg = `'${info.name}' saved (${info.count} terminals, ${info.agy_count} agy)`;
          this.status = msg;
          notify({ title: "AGY Snapshot Saved", body: msg, level: "info" });
          const listRes = await exec(this.binPath(), ["list", "--json"]);
          const data = JSON.parse(listRes.stdout || "{}");
          this.snapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.status = "";
      }
      this.busy = false;
      cx.notify();
    });
  }

  restoreSnapshot(name, cx) {
    if (this.busy) return;
    this.busy = true;
    this.status = `Restoring '${name}'…`;
    this.error = "";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), ["restore", name, "--json"], { timeout: 60000 });
        const info = JSON.parse(res.stdout || "{}");
        const msg = `${info.resumed_in_place ?? 0} in-place, ${info.started_new ?? 0} new, ${info.skipped ?? 0} skipped`;
        if (res.code !== 0) {
          this.error = (info.errors?.join("; ") || res.stderr || "Restore had errors").trim();
        }
        this.status = `Restored '${name}': ${msg}`;
        notify({ title: "AGY Snapshot Restored", body: msg, level: res.code === 0 ? "info" : "warning" });
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.status = "";
      }
      this.busy = false;
      cx.notify();
    });
  }

  deleteSnapshot(name, cx) {
    if (this.busy) return;
    this.busy = true;
    this.status = `Deleting '${name}'…`;
    this.error = "";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), ["delete", name, "--json"]);
        if (res.code !== 0) {
          this.error = (res.stderr || "Delete failed").trim();
        } else {
          if (this.expanded === name) this.expanded = null;
          this.status = `Deleted '${name}'`;
          const listRes = await exec(this.binPath(), ["list", "--json"]);
          const data = JSON.parse(listRes.stdout || "{}");
          this.snapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.busy = false;
      cx.notify();
    });
  }

  render(cx) {
    const t = theme();
    const liveCount = terminals().length;

    return v_flex()
      .id("agy-snapshot")
      .track_focus(this.handle)
      .on_key_down((e) => {
        if (e.key === "escape") closeOverlay(props().overlay);
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .bg(t.popover)
      .text_size(12)
      .child(
        h_flex()
          .h(24)
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .items_center()
              .gap(8)
              .child(div().text_size(15).font_semibold().text_color(t.foreground).child("AGY Snapshots"))
              .child(
                div()
                  .px(7)
                  .py(2)
                  .rounded(5)
                  .bg(t.raised)
                  .text_size(11)
                  .text_color(t.muted)
                  .child(`${liveCount} live`),
              ),
          )
          .child(
            div()
              .id("agy-snap-esc")
              .px(6)
              .py(2)
              .rounded(5)
              .text_size(11)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => closeOverlay(props().overlay))
              .child("Esc"),
          ),
      )
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(
            Input.new(this.input)
              .flex_1()
              .h(34)
              .px(10)
              .rounded(8)
              .border_1()
              .border_color(t.border)
              .bg(t.background)
              .text_size(12.5)
              .text_color(t.foreground),
          )
          .child(
            div()
              .id("agy-snap-save")
              .h(34)
              .px(14)
              .rounded(8)
              .bg(t.solid)
              .text_color(t.solid_foreground)
              .font_semibold()
              .flex()
              .items_center()
              .cursor_pointer()
              .hover((s) => s.bg(t.accent).text_color(t.accent_foreground))
              .on_click((_e, cx) => this.saveSnapshot(cx))
              .child(this.busy ? "Working…" : "Save Snapshot"),
          ),
      )
      .when(Boolean(this.error), (el) =>
        el.child(
          div()
            .px(10)
            .py(6)
            .rounded(6)
            .bg(t.raised)
            .border_1()
            .border_color(t.blocked)
            .text_size(11.5)
            .text_color(t.blocked)
            .child(this.error),
        ),
      )
      .when(Boolean(this.status) && !this.error, (el) =>
        el.child(
          div()
            .px(10)
            .py(6)
            .rounded(6)
            .bg(t.raised)
            .text_size(11.5)
            .text_color(t.done)
            .child(this.status),
        ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .gap(8)
          .children(
            this.snapshots.length === 0
              ? [
                  div()
                    .p(16)
                    .rounded(8)
                    .bg(t.surface)
                    .text_color(t.muted)
                    .child("No saved snapshots yet. Click 'Save Snapshot' to capture your current layout."),
                ]
              : this.snapshots.map((snap) => {
                  const isOpen = this.expanded === snap.name;
                  return v_flex()
                    .id(`snap-card-${snap.name}`)
                    .rounded(8)
                    .border_1()
                    .border_color(t.border)
                    .bg(t.surface)
                    .p(10)
                    .gap(8)
                    .child(
                      h_flex()
                        .items_center()
                        .justify_between()
                        .gap(8)
                        .child(
                          v_flex()
                            .flex_1()
                            .min_w(0)
                            .gap(2)
                            .child(
                              h_flex()
                                .items_center()
                                .gap(6)
                                .child(div().font_semibold().text_size(13).text_color(t.foreground).child(snap.name))
                                .child(
                                  div()
                                    .px(6)
                                    .py(1)
                                    .rounded(4)
                                    .bg(t.raised)
                                    .text_size(10.5)
                                    .text_color(t.muted)
                                    .child(`${snap.count} tabs · ${snap.agy_count} agy`),
                                ),
                            )
                            .child(div().text_size(11).text_color(t.dim).child(formatTime(snap.saved_at))),
                        )
                        .child(
                          h_flex()
                            .items_center()
                            .gap(6)
                            .child(
                              div()
                                .id(`snap-preview-${snap.name}`)
                                .px(8)
                                .py(4)
                                .rounded(6)
                                .bg(t.raised)
                                .text_size(11)
                                .text_color(t.muted)
                                .cursor_pointer()
                                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                                .on_click((_e, cx) => {
                                  this.expanded = isOpen ? null : snap.name;
                                  cx.notify();
                                })
                                .child(isOpen ? "Hide" : "Details"),
                            )
                            .child(
                              div()
                                .id(`snap-restore-${snap.name}`)
                                .px(10)
                                .py(4)
                                .rounded(6)
                                .bg(t.accent)
                                .text_size(11)
                                .font_semibold()
                                .text_color(t.accent_foreground)
                                .cursor_pointer()
                                .hover((s) => s.bg(t.solid).text_color(t.solid_foreground))
                                .on_click((_e, cx) => this.restoreSnapshot(snap.name, cx))
                                .child("Restore"),
                            )
                            .child(
                              div()
                                .id(`snap-del-${snap.name}`)
                                .px(7)
                                .py(4)
                                .rounded(6)
                                .text_size(11)
                                .text_color(t.dim)
                                .cursor_pointer()
                                .hover((s) => s.bg(t.hover).text_color(t.blocked))
                                .on_click((_e, cx) => this.deleteSnapshot(snap.name, cx))
                                .child("×"),
                            ),
                        ),
                    )
                    .when(isOpen, (el) =>
                      el.child(
                        v_flex()
                          .pt(6)
                          .border_t_1()
                          .border_color(t.border)
                          .gap(3)
                          .children(
                            (snap.terminals || []).map((term, idx) =>
                              h_flex()
                                .id(`snap-term-${snap.name}-${idx}`)
                                .items_center()
                                .justify_between()
                                .gap(8)
                                .text_size(11)
                                .child(
                                  h_flex()
                                    .items_center()
                                    .gap(6)
                                    .min_w(0)
                                    .child(
                                      div()
                                        .w(34)
                                        .text_color(term.kind === "agy" ? t.accent : t.dim)
                                        .child(term.kind),
                                    )
                                    .child(
                                      div()
                                        .truncate()
                                        .text_color(t.foreground)
                                        .child(term.where || term.address),
                                    ),
                                )
                                .child(
                                  div()
                                    .truncate()
                                    .text_color(t.dim)
                                    .child(term.conversation_title || term.conversation_id || term.cwd),
                                ),
                            ),
                          ),
                      ),
                    );
                }),
          ),
      );
  }
}
