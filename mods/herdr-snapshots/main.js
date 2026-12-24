// Herdr mod: Herdr Snapshots
// Save and restore full or space-scoped Herdr layouts with exact Antigravity (agy)
// conversation IDs, zero-latency live status summary, Space Hibernate (Save & Close),
// multi-agent / allowlisted commands, external volume safety, and auto-save.

import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  checking,
  closeOverlay,
  exec,
  home,
  notify,
  panes,
  props,
  run,
  spaces,
  terminals,
  theme,
} from "herdr";

function formatTime(iso) {
  if (!iso) return "";
  return iso.replace("T", " ").slice(0, 16);
}

function sanitizeName(raw) {
  return (raw || "")
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "") || "snapshot";
}

function groupBySpace(list) {
  const groups = [];
  const map = new Map();
  for (const term of list || []) {
    const sp = term.space || (term.where && term.where.includes(" / ") ? term.where.split(" / ")[0] : "Other");
    if (!map.has(sp)) {
      const g = { space: sp, items: [] };
      map.set(sp, g);
      groups.push(g);
    }
    map.get(sp).items.push(term);
  }
  return groups;
}

function paneLiveKey(p) {
  return p.terminal || p.pane || "";
}

function getTermLiveStateFromPane(term, p) {
  if (!p) return "missing";
  if (term.kind === "shell") return "running";
  if (term.kind === "agy") {
    return p.app === "antigravity" || p.program?.key === "antigravity" || p.program?.key === "agy"
      ? "running"
      : "ready";
  }
  return !p.program?.shell ? "running" : "ready";
}

function paneMatchesKind(term, p) {
  if (term.kind === "shell") return Boolean(p.program?.shell);
  if (term.kind === "agy") {
    return p.app === "antigravity" || p.program?.key === "antigravity" || p.program?.key === "agy";
  }
  return !p.program?.shell;
}

function resolveSnapshotLiveStates(snap, livePanes) {
  const terms = snap.terminals || [];
  const panesList = livePanes || [];
  const snapTabCounts = new Map();
  for (const term of terms) {
    if (term.tab_id) {
      snapTabCounts.set(term.tab_id, (snapTabCounts.get(term.tab_id) || 0) + 1);
    }
  }
  const liveTabCounts = new Map();
  for (const p of panesList) {
    if (p.tab) {
      liveTabCounts.set(p.tab, (liveTabCounts.get(p.tab) || 0) + 1);
    }
  }

  const usedLiveIds = new Set();
  const reservedLiveIds = new Set();
  for (const term of terms) {
    for (const p of panesList) {
      if ((term.address && p.terminal === term.address) || (term.pane_id && p.pane === term.pane_id)) {
        reservedLiveIds.add(paneLiveKey(p));
      }
    }
  }

  const matchedPaneByTerm = new Map();

  // Pass 1: exact terminal address, then exact pane_id
  for (const term of terms) {
    let p = null;
    if (term.address) {
      p = panesList.find((x) => !usedLiveIds.has(paneLiveKey(x)) && x.terminal === term.address) || null;
    }
    if (!p && term.pane_id) {
      p = panesList.find((x) => !usedLiveIds.has(paneLiveKey(x)) && x.pane === term.pane_id) || null;
    }
    if (p) {
      usedLiveIds.add(paneLiveKey(p));
      matchedPaneByTerm.set(term, p);
    }
  }

  // Pass 2: safe fallback for single-pane tabs or unambiguous (tab_id + cwd + kind)
  for (const term of terms) {
    if (matchedPaneByTerm.has(term)) continue;
    let p = null;
    if (term.tab_id) {
      const tabCandidates = panesList.filter(
        (x) => !usedLiveIds.has(paneLiveKey(x)) && !reservedLiveIds.has(paneLiveKey(x)) && x.tab === term.tab_id,
      );
      const entryTabCount = Math.max(term.tab_pane_count || 1, snapTabCounts.get(term.tab_id) || 1);
      const liveTabCount = liveTabCounts.get(term.tab_id) || 0;
      if (entryTabCount <= 1 && liveTabCount === 1 && tabCandidates.length === 1) {
        p = tabCandidates[0];
      } else if (tabCandidates.length > 0 && term.cwd) {
        const narrowed = tabCandidates.filter((x) => x.cwd === term.cwd && paneMatchesKind(term, x));
        if (narrowed.length === 1) {
          p = narrowed[0];
        }
      }
    }
    if (p) {
      usedLiveIds.add(paneLiveKey(p));
      matchedPaneByTerm.set(term, p);
    }
  }

  const statesByTerm = new Map();
  let running = 0;
  let ready = 0;
  let missing = 0;
  for (const term of terms) {
    const st = getTermLiveStateFromPane(term, matchedPaneByTerm.get(term) || null);
    statesByTerm.set(term, st);
    if (st === "running") running++;
    else if (st === "ready") ready++;
    else missing++;
  }
  return { statesByTerm, snapTabCounts, running, ready, missing, actionable: ready + missing };
}

function summarizeSnapshotLive(snap, livePanes) {
  return resolveSnapshotLiveStates(snap, livePanes);
}

export default class HerdrSnapshots extends View {
  init(_props, cx) {
    this.snapshots = [];
    this.autosave = false;
    this.saveScope = "full"; // "full" | "space"
    this.expanded = null;
    this.confirmDelete = null;
    this.pendingVolumeRestore = null; // { name, opts, missingVolumes }
    this.busy = false;
    this.status = "";
    this.error = "";
    this.inputFocused = false;
    this.input = InputState.new({ placeholder: "Snapshot name (default) — Enter to save" });
    this.input.on("submit", (_e, cx) => this.saveSnapshot({ closeSpace: false }, cx));
    this.input.on("focus", (_e, cx) => { this.inputFocused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.inputFocused = false; cx.notify(); });
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.refresh(cx);
  }

  binPath() {
    return `${home()}/.local/bin/hc-snapshot`;
  }

  activeSpace() {
    const list = spaces() || [];
    return list.find((s) => s.active) || list[0] || null;
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), ["list", "--json"]);
        const data = JSON.parse(res.stdout || "{}");
        this.snapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
        this.autosave = Boolean(data.autosave);
        this.error = "";
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      cx.notify();
    });
  }

  toggleAutosave(cx) {
    if (this.busy) return;
    const action = this.autosave ? "disable" : "enable";
    this.busy = true;
    this.status = action === "enable" ? "Enabling auto-save (10m)…" : "Disabling auto-save…";
    this.error = "";
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), ["autosave", action, "--json"]);
        const info = JSON.parse(res.stdout || "{}");
        this.autosave = Boolean(info.enabled);
        if (res.code !== 0) {
          this.error = info.error || (res.stderr || "Autosave toggle failed").trim();
          this.status = "";
        } else {
          this.status = this.autosave ? "Auto-save ON (every 10 min)" : "Auto-save OFF";
          notify({ title: "Herdr Snapshots", body: this.status, level: "info" });
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.status = "";
      }
      this.busy = false;
      cx.notify();
    });
  }

  saveSnapshot(opts, cx) {
    if (this.busy) return;
    const { closeSpace = false } = opts || {};
    const activeSp = this.activeSpace();
    const isSpaceScope = this.saveScope === "space" || closeSpace;

    if (isSpaceScope && !activeSp) {
      this.error = "No active space to save.";
      cx.notify();
      return;
    }

    const typed = (this.input.value() || "").trim();
    const name = typed || (isSpaceScope ? sanitizeName(activeSp.name) : "default");

    this.busy = true;
    this.confirmDelete = null;
    this.pendingVolumeRestore = null;
    this.status = isSpaceScope
      ? `Saving space '${activeSp.name}' as '${name}'…`
      : `Saving '${name}'…`;
    this.error = "";
    cx.notify();

    const argv = ["save", name, "--json"];
    if (isSpaceScope) argv.push("--space", activeSp.id);

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), argv);
        const info = JSON.parse(res.stdout || "{}");
        if (res.code !== 0) {
          this.error = info.error || (res.stderr || res.stdout || "Save failed").trim();
          this.status = "";
        } else {
          const scopeTag = info.scope === "space" ? `space '${info.space_name}'` : "full";
          const msg = `'${info.name}' saved (${scopeTag} · ${info.count} tabs · ${info.agy_count} agy)`;
          this.status = closeSpace ? `${msg} — closed space` : msg;
          notify({ title: closeSpace ? "Space Hibernated" : "Snapshot Saved", body: msg, level: "info" });
          if (closeSpace && activeSp) {
            run("space.close", { id: activeSp.id, confirmed: true });
          }
          const listRes = await exec(this.binPath(), ["list", "--json"]);
          const data = JSON.parse(listRes.stdout || "{}");
          this.snapshots = Array.isArray(data.snapshots) ? data.snapshots : [];
          this.autosave = Boolean(data.autosave);
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
        this.status = "";
      }
      this.busy = false;
      cx.notify();
    });
  }

  restoreSnapshot(name, opts, cx) {
    if (this.busy) return;
    const { space = null, tab = null, pane = null, allowMissingVolumes = false } = opts || {};
    this.busy = true;
    this.confirmDelete = null;
    this.pendingVolumeRestore = null;
    const scopeLabel = pane ? "pane" : (tab ? "tab" : (space ? `space '${space}'` : `'${name}'`));
    this.status = `Restoring ${scopeLabel}…`;
    this.error = "";
    cx.notify();

    const argv = ["restore", name, "--json"];
    if (space) argv.push("--space", space);
    if (tab) argv.push("--tab", tab);
    if (pane) argv.push("--pane", pane);
    if (allowMissingVolumes) argv.push("--allow-missing-volumes");

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), argv, { timeout: 60000 });
        const info = JSON.parse(res.stdout || "{}");
        if (info.blocked_by_missing_volumes) {
          this.pendingVolumeRestore = {
            name,
            opts: { space, tab, pane },
            missingVolumes: info.missing_volumes || [],
          };
          this.status = "";
          this.error = "";
        } else {
          const msg = `${info.resumed_in_place ?? 0} in-place, ${info.started_new ?? 0} new, ${info.skipped ?? 0} skipped`;
          if (res.code !== 0) {
            this.error = (info.errors?.join("; ") || res.stderr || "Restore had errors").trim();
          }
          this.status = `Restored ${scopeLabel}: ${msg}`;
          notify({ title: "Snapshot Restored", body: `${scopeLabel}: ${msg}`, level: res.code === 0 ? "info" : "warning" });
        }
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
    this.confirmDelete = null;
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
          this.autosave = Boolean(data.autosave);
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
    const livePanes = panes() || [];
    const liveCount = terminals().length;
    const activeSp = this.activeSpace();
    const isSpaceScope = this.saveScope === "space";

    return v_flex()
      .id("herdr-snapshots")
      .track_focus(this.handle)
      .on_key_down((e) => {
        if (e.key === "escape") closeOverlay(props().overlay);
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(11)
      .bg(t.popover)
      .text_size(12)
      .child(
        h_flex()
          .h(26)
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .items_center()
              .gap(8)
              .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Herdr Snapshots"))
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
            h_flex()
              .items_center()
              .gap(8)
              .child(
                div()
                  .id("hs-autosave")
                  .px(8)
                  .py(3)
                  .rounded(5)
                  .bg(t.raised)
                  .border_1()
                  .border_color(this.autosave ? t.done : t.border)
                  .text_size(11)
                  .text_color(this.autosave ? t.done : t.dim)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) => this.toggleAutosave(cx))
                  .child(this.autosave ? "Auto-save: ON" : "Auto-save: OFF"),
              )
              .child(
                div()
                  .id("hs-esc")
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
          ),
      )
      .child(
        v_flex()
          .gap(7)
          .child(
            h_flex()
              .items_center()
              .gap(6)
              .child(
                div()
                  .id("hs-scope-full")
                  .px(9)
                  .py(3)
                  .rounded(6)
                  .bg(!isSpaceScope ? t.selected : t.raised)
                  .border_1()
                  .border_color(!isSpaceScope ? t.accent : t.border)
                  .text_size(11)
                  .font_semibold()
                  .text_color(!isSpaceScope ? t.foreground : t.muted)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    this.saveScope = "full";
                    cx.notify();
                  })
                  .child("All Spaces"),
              )
              .when(Boolean(activeSp), (el) =>
                el.child(
                  div()
                    .id("hs-scope-space")
                    .px(9)
                    .py(3)
                    .rounded(6)
                    .bg(isSpaceScope ? t.selected : t.raised)
                    .border_1()
                    .border_color(isSpaceScope ? t.accent : t.border)
                    .text_size(11)
                    .font_semibold()
                    .text_color(isSpaceScope ? t.foreground : t.muted)
                    .cursor_pointer()
                    .on_click((_e, cx) => {
                      this.saveScope = "space";
                      cx.notify();
                    })
                    .child(`This Space: ${activeSp.name}`),
                ),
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
                  .border_color(this.inputFocused ? t.accent : t.border)
                  .bg(t.background)
                  .text_size(12.5)
                  .text_color(t.foreground),
              )
              .child(
                div()
                  .id("hs-save")
                  .h(34)
                  .px(13)
                  .rounded(8)
                  .bg(t.solid)
                  .text_color(t.solid_foreground)
                  .font_semibold()
                  .flex()
                  .items_center()
                  .cursor_pointer()
                  .hover((s) => s.bg(t.accent).text_color(t.accent_foreground))
                  .on_click((_e, cx) => this.saveSnapshot({ closeSpace: false }, cx))
                  .child(this.busy ? "Working…" : (isSpaceScope ? "Save Space" : "Save")),
              )
              .when(isSpaceScope && Boolean(activeSp), (el) =>
                el.child(
                  div()
                    .id("hs-hibernate")
                    .h(34)
                    .px(11)
                    .rounded(8)
                    .bg(t.raised)
                    .border_1()
                    .border_color(t.border)
                    .text_color(t.foreground)
                    .font_semibold()
                    .flex()
                    .items_center()
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover).border_color(t.accent))
                    .on_click((_e, cx) => this.saveSnapshot({ closeSpace: true }, cx))
                    .child("Save & Close"),
                ),
              ),
          ),
      )
      .when(Boolean(this.pendingVolumeRestore), (el) => {
        const p = this.pendingVolumeRestore;
        return el.child(
          v_flex()
            .p(10)
            .rounded(8)
            .bg(t.raised)
            .border_1()
            .border_color(t.blocked)
            .gap(8)
            .child(
              div()
                .text_size(11.5)
                .text_color(t.blocked)
                .child(`External drive not mounted: ${p.missingVolumes.join(", ")}. Plug it in first or restore into $HOME anyway.`),
            )
            .child(
              h_flex()
                .gap(8)
                .justify_end()
                .child(
                  div()
                    .id("hs-vol-cancel")
                    .px(10)
                    .py(4)
                    .rounded(6)
                    .bg(t.surface)
                    .text_size(11)
                    .text_color(t.muted)
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover).text_color(t.foreground))
                    .on_click((_e, cx) => {
                      this.pendingVolumeRestore = null;
                      cx.notify();
                    })
                    .child("Cancel"),
                )
                .child(
                  div()
                    .id("hs-vol-force")
                    .px(10)
                    .py(4)
                    .rounded(6)
                    .bg(t.blocked)
                    .text_size(11)
                    .font_semibold()
                    .text_color(t.solid_foreground)
                    .cursor_pointer()
                    .on_click((_e, cx) =>
                      this.restoreSnapshot(p.name, { ...p.opts, allowMissingVolumes: true }, cx),
                    )
                    .child("Restore Anyway"),
                ),
            ),
        );
      })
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
                    .child("No saved snapshots yet. Click 'Save' or press Enter to capture your layout."),
                ]
              : this.snapshots.map((snap) => {
                  const isOpen = this.expanded === snap.name;
                  const isConfirming = this.confirmDelete === snap.name;
                  const missingVols = snap.missing_volumes || [];
                  const live = summarizeSnapshotLive(snap, livePanes);
                  const allRunning = live.actionable === 0 && (snap.count || 0) > 0;

                  const metaParts = [`${snap.count} tabs`, `${snap.agy_count} agy`];
                  if ((snap.cmd_count || 0) > 0) metaParts.push(`${snap.cmd_count} cmd`);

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
                                .when(snap.scope === "space", (el) =>
                                  el.child(
                                    div()
                                      .px(5)
                                      .py(1)
                                      .rounded(4)
                                      .bg(t.raised)
                                      .text_size(10)
                                      .text_color(t.accent)
                                      .child("space"),
                                  ),
                                )
                                .when(Boolean(snap.is_auto), (el) =>
                                  el.child(
                                    div()
                                      .px(5)
                                      .py(1)
                                      .rounded(4)
                                      .bg(t.raised)
                                      .text_size(10)
                                      .text_color(t.done)
                                      .child("auto"),
                                  ),
                                )
                                .child(
                                  div()
                                    .px(6)
                                    .py(1)
                                    .rounded(4)
                                    .bg(t.raised)
                                    .text_size(10.5)
                                    .text_color(t.muted)
                                    .child(metaParts.join(" · ")),
                                )
                                .when(missingVols.length > 0, (el) =>
                                  el.child(
                                    div()
                                      .px(5)
                                      .py(1)
                                      .rounded(4)
                                      .bg(t.raised)
                                      .text_size(10)
                                      .text_color(t.blocked)
                                      .child(`unmounted: ${missingVols.join(", ")}`),
                                  ),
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
                                .bg(allRunning ? t.raised : t.accent)
                                .text_size(11)
                                .font_semibold()
                                .text_color(allRunning ? t.done : t.accent_foreground)
                                .cursor_pointer()
                                .hover((s) => s.bg(allRunning ? t.hover : t.solid).text_color(allRunning ? t.foreground : t.solid_foreground))
                                .on_click((_e, cx) => this.restoreSnapshot(snap.name, {}, cx))
                                .child(allRunning ? "All running" : `Restore (${live.actionable})`),
                            )
                            .when(!isConfirming, (el) =>
                              el.child(
                                div()
                                  .id(`snap-del-${snap.name}`)
                                  .px(7)
                                  .py(4)
                                  .rounded(6)
                                  .text_size(11)
                                  .text_color(t.dim)
                                  .cursor_pointer()
                                  .hover((s) => s.bg(t.hover).text_color(t.blocked))
                                  .on_click((_e, cx) => {
                                    this.confirmDelete = snap.name;
                                    cx.notify();
                                  })
                                  .child("×"),
                              ),
                            )
                            .when(isConfirming, (el) =>
                              el.child(
                                h_flex()
                                  .gap(4)
                                  .child(
                                    div()
                                      .id(`snap-del-confirm-${snap.name}`)
                                      .px(7)
                                      .py(4)
                                      .rounded(6)
                                      .bg(t.blocked)
                                      .text_size(10.5)
                                      .font_semibold()
                                      .text_color(t.solid_foreground)
                                      .cursor_pointer()
                                      .on_click((_e, cx) => this.deleteSnapshot(snap.name, cx))
                                      .child("Delete?"),
                                  )
                                  .child(
                                    div()
                                      .id(`snap-del-cancel-${snap.name}`)
                                      .px(6)
                                      .py(4)
                                      .rounded(6)
                                      .bg(t.raised)
                                      .text_size(10.5)
                                      .text_color(t.muted)
                                      .cursor_pointer()
                                      .on_click((_e, cx) => {
                                        this.confirmDelete = null;
                                        cx.notify();
                                      })
                                      .child("No"),
                                  ),
                              ),
                            ),
                        ),
                    )
                    .when(isOpen, (el) => {
                      const groups = groupBySpace(snap.terminals);
                      return el.child(
                        v_flex()
                          .pt(8)
                          .border_t_1()
                          .border_color(t.border)
                          .gap(8)
                          .children(
                            groups.map((grp, gIdx) => {
                              const grpActionable = grp.items.filter(
                                (it) => (live.statesByTerm.get(it) || "missing") !== "running",
                              ).length;
                              return v_flex()
                                .id(`snap-grp-${snap.name}-${gIdx}`)
                                .gap(4)
                                .child(
                                  h_flex()
                                    .items_center()
                                    .justify_between()
                                    .child(
                                      div()
                                        .text_size(11)
                                        .font_semibold()
                                        .text_color(t.muted)
                                        .child(`${grp.space} (${grp.items.length})`),
                                    )
                                    .child(
                                      div()
                                        .id(`snap-restore-sp-${snap.name}-${gIdx}`)
                                        .px(7)
                                        .py(2)
                                        .rounded(4)
                                        .bg(t.raised)
                                        .text_size(10.5)
                                        .text_color(grpActionable > 0 ? t.accent : t.dim)
                                        .cursor_pointer()
                                        .hover((s) => s.bg(t.hover).text_color(t.foreground))
                                        .on_click((_e, cx) =>
                                          this.restoreSnapshot(snap.name, { space: grp.space }, cx),
                                        )
                                        .child(grpActionable > 0 ? `Restore Space (${grpActionable})` : "Running"),
                                    ),
                                )
                                .children(
                                  grp.items.map((term, idx) => {
                                    const paneKey = term.pane_id || term.address || "";
                                    const tabKey = term.tab_id || term.where;
                                    const liveSt = live.statesByTerm.get(term) || "missing";
                                    const isRunning = liveSt === "running";
                                    const isSplit =
                                      (term.tab_pane_count || 1) > 1 ||
                                      (term.tab_id && (live.snapTabCounts.get(term.tab_id) || 1) > 1);
                                    const rowLocation = term.pane_name
                                      ? `${term.where || term.address} · ${term.pane_name}`
                                      : (term.where || term.address);
                                    const statusLabel = liveSt === "running" ? "running" : (liveSt === "ready" ? "ready" : "new");
                                    const statusColor = liveSt === "running" ? t.dim : (liveSt === "ready" ? t.working : t.accent);
                                    const kindColor = isRunning
                                      ? t.dim
                                      : term.kind === "agy"
                                        ? t.accent
                                        : term.kind === "agent"
                                          ? t.done
                                          : term.kind === "cmd"
                                            ? t.working
                                            : t.dim;

                                    return h_flex()
                                      .id(`snap-term-${snap.name}-${gIdx}-${idx}`)
                                      .items_center()
                                      .justify_between()
                                      .gap(8)
                                      .pl(6)
                                      .py(2)
                                      .rounded(4)
                                      .hover((s) => s.bg(t.raised))
                                      .text_size(11)
                                      .child(
                                        h_flex()
                                          .items_center()
                                          .gap(6)
                                          .min_w(0)
                                          .flex_1()
                                          .child(div().w(38).text_color(kindColor).child(term.kind))
                                          .when(Boolean(isSplit), (el) =>
                                            el.child(
                                              div()
                                                .px(4)
                                                .py(1)
                                                .rounded(3)
                                                .bg(t.raised)
                                                .text_size(9.5)
                                                .text_color(t.muted)
                                                .child("split"),
                                            ),
                                          )
                                          .child(
                                            div()
                                              .truncate()
                                              .text_color(isRunning ? t.dim : t.foreground)
                                              .child(rowLocation),
                                          )
                                          .child(
                                            div()
                                              .truncate()
                                              .text_color(t.dim)
                                              .child(
                                                term.conversation_title ||
                                                  (term.restore_argv && term.restore_argv.length > 0
                                                    ? term.restore_argv.join(" ")
                                                    : term.cwd),
                                              ),
                                          ),
                                      )
                                      .child(
                                        h_flex()
                                          .items_center()
                                          .gap(6)
                                          .child(div().text_size(10).text_color(statusColor).child(statusLabel))
                                          .child(
                                            div()
                                              .id(`snap-run-tab-${snap.name}-${gIdx}-${idx}`)
                                              .px(6)
                                              .py(1)
                                              .rounded(4)
                                              .bg(t.raised)
                                              .text_size(10.5)
                                              .text_color(isRunning ? t.dim : t.muted)
                                              .cursor_pointer()
                                              .hover((s) => s.bg(t.accent).text_color(t.accent_foreground))
                                              .on_click((_e, cx) =>
                                                this.restoreSnapshot(
                                                  snap.name,
                                                  paneKey ? { pane: paneKey } : { tab: tabKey },
                                                  cx,
                                                ),
                                              )
                                              .child("▶"),
                                          ),
                                      );
                                  }),
                                );
                            }),
                          ),
                      );
                    });
                }),
          ),
      );
  }
}
