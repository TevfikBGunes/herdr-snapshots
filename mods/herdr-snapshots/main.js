// Herdr mod: Herdr Snapshots
// Save and restore full or space-scoped Herdr layouts with exact Antigravity (agy)
// conversation IDs, multi-pane split restore, version history with single-pane restore,
// promote/rename, active-space filtering, pending-only Details view, external volume safety,
// and auto-save.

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

function isSnapForActiveSpace(snap, activeSp) {
  if (!activeSp || snap.scope !== "space") return false;
  return (
    (Boolean(snap.space_id) && snap.space_id === activeSp.id) ||
    (Boolean(snap.space_name) && snap.space_name === activeSp.name)
  );
}

export default class HerdrSnapshots extends View {
  init(_props, cx) {
    this.snapshots = [];
    this.autosave = false;
    this.saveScope = "full"; // "full" | "space"
    this.listFilter = "all"; // "all" | "active-space" | "full" | "space"
    this.expanded = null; // snapshot name showing Details
    this.pendingOnly = false; // filter Details to ready/new panes only
    this.historyOpen = null; // snapshot name showing History
    this.historyBySnap = {}; // name -> revisions[]
    this.expandedRev = null; // `${name}@${rev_id}`
    this.inlineEdit = null; // { mode: "rename"|"promote", source, rev, value }
    this.inlineInput = null;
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

  closeInlineEdit() {
    if (this.inlineInput) {
      try { this.inlineInput.release(); } catch (_e) {}
      this.inlineInput = null;
    }
    this.inlineEdit = null;
  }

  openInlineEdit(mode, source, rev, defaultValue, cx) {
    this.closeInlineEdit();
    this.confirmDelete = null;
    this.inlineEdit = { mode, source, rev: rev || null };
    this.inlineInput = InputState.new({ value: defaultValue, placeholder: "New snapshot name" });
    this.inlineInput.on("submit", (_e, cx) => this.submitInlineEdit(cx));
    this.inlineInput.focus();
    cx.notify();
  }

  submitInlineEdit(cx) {
    if (!this.inlineEdit || !this.inlineInput || this.busy) return;
    const target = (this.inlineInput.value() || "").trim();
    if (!target) {
      this.error = "Snapshot name cannot be empty.";
      cx.notify();
      return;
    }
    const { mode, source, rev } = this.inlineEdit;
    this.busy = true;
    this.error = "";
    this.status = mode === "rename" ? `Renaming '${source}' → '${target}'…` : `Saving '${target}'…`;
    cx.notify();

    const argv =
      mode === "rename"
        ? ["rename", source, target, "--json"]
        : ["promote", source, target, "--json", ...(rev ? ["--rev", rev] : [])];

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), argv);
        const info = JSON.parse(res.stdout || "{}");
        if (res.code !== 0) {
          this.error = info.error || (res.stderr || "Operation failed").trim();
          this.status = "";
        } else {
          this.closeInlineEdit();
          if (mode === "rename") {
            if (this.expanded === source) this.expanded = target;
            if (this.historyOpen === source) this.historyOpen = target;
            this.status = `Renamed '${source}' → '${target}'`;
          } else {
            this.status = `Saved permanent snapshot '${target}'`;
            notify({ title: "Snapshot Pinned", body: `'${target}' created`, level: "info" });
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

  toggleHistory(name, cx) {
    if (this.historyOpen === name) {
      this.historyOpen = null;
      this.expandedRev = null;
      cx.notify();
      return;
    }
    this.historyOpen = name;
    this.expanded = null;
    this.expandedRev = null;
    cx.notify();

    cx.spawn(async (cx) => {
      try {
        const res = await exec(this.binPath(), ["history", name, "--json"]);
        const data = JSON.parse(res.stdout || "{}");
        this.historyBySnap[name] = Array.isArray(data.revisions) ? data.revisions : [];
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
    this.closeInlineEdit();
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
          if (this.historyOpen === name) {
            const hRes = await exec(this.binPath(), ["history", name, "--json"]);
            const hData = JSON.parse(hRes.stdout || "{}");
            this.historyBySnap[name] = Array.isArray(hData.revisions) ? hData.revisions : [];
          }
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
    const { space = null, tab = null, pane = null, rev = null, allowMissingVolumes = false } = opts || {};
    this.busy = true;
    this.confirmDelete = null;
    this.pendingVolumeRestore = null;
    const revSuffix = rev ? `@${rev}` : "";
    const scopeLabel = pane ? `pane${revSuffix}` : (tab ? `tab${revSuffix}` : (space ? `space '${space}'${revSuffix}` : `'${name}${revSuffix}'`));
    this.status = `Restoring ${scopeLabel}…`;
    this.error = "";
    cx.notify();

    const argv = ["restore", name, "--json"];
    if (rev) argv.push("--rev", rev);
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
            opts: { space, tab, pane, rev },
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
    this.closeInlineEdit();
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
          if (this.historyOpen === name) this.historyOpen = null;
          delete this.historyBySnap[name];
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

  renderTerminalRows(snapName, terms, live, opts, t) {
    const { rev = null, pendingOnly = false, idPrefix = "snap" } = opts || {};
    const groups = groupBySpace(terms);
    const renderedGroups = [];

    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const grp = groups[gIdx];
      const visibleItems = pendingOnly
        ? grp.items.filter((it) => (live.statesByTerm.get(it) || "missing") !== "running")
        : grp.items;
      if (visibleItems.length === 0) continue;

      const grpActionable = grp.items.filter(
        (it) => (live.statesByTerm.get(it) || "missing") !== "running",
      ).length;

      renderedGroups.push(
        v_flex()
          .id(`${idPrefix}-grp-${snapName}-${gIdx}`)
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
                  .child(`${grp.space} (${visibleItems.length}${pendingOnly ? `/${grp.items.length}` : ""})`),
              )
              .child(
                div()
                  .id(`${idPrefix}-restore-sp-${snapName}-${gIdx}`)
                  .px(7)
                  .py(2)
                  .rounded(4)
                  .bg(t.raised)
                  .text_size(10.5)
                  .text_color(grpActionable > 0 ? t.accent : t.dim)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .on_click((_e, cx) =>
                    this.restoreSnapshot(snapName, { space: grp.space, rev }, cx),
                  )
                  .child(grpActionable > 0 ? `Restore Space (${grpActionable})` : "Running"),
              ),
          )
          .children(
            visibleItems.map((term, idx) => {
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
                .id(`${idPrefix}-term-${snapName}-${gIdx}-${idx}`)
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
                        .id(`${idPrefix}-run-tab-${snapName}-${gIdx}-${idx}`)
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
                            snapName,
                            paneKey ? { pane: paneKey, rev } : { tab: tabKey, rev },
                            cx,
                          ),
                        )
                        .child("▶"),
                    ),
                );
            }),
          ),
      );
    }

    if (renderedGroups.length === 0) {
      return [
        div()
          .px(8)
          .py(6)
          .text_size(11)
          .text_color(t.done)
          .child("All tabs in this snapshot are already running."),
      ];
    }
    return renderedGroups;
  }

  render(cx) {
    const t = theme();
    const livePanes = panes() || [];
    const liveCount = terminals().length;
    const activeSp = this.activeSpace();
    const isSpaceScope = this.saveScope === "space";

    // Filter & prioritize snapshots for active space
    const filteredSnaps = this.snapshots
      .filter((s) => {
        if (this.listFilter === "active-space") return isSnapForActiveSpace(s, activeSp);
        if (this.listFilter === "full") return s.scope !== "space";
        if (this.listFilter === "space") return s.scope === "space";
        return true;
      })
      .slice()
      .sort((a, b) => {
        const rank = (s) => {
          if (s.name === "default") return 0;
          if (s.name === "auto") return 1;
          if (isSnapForActiveSpace(s, activeSp)) return 2;
          return s.scope === "full" ? 3 : 4;
        };
        const d = rank(a) - rank(b);
        return d !== 0 ? d : a.name.localeCompare(b.name);
      });

    const filterPill = (id, key, label) => {
      const active = this.listFilter === key;
      return div()
        .id(id)
        .px(8)
        .py(2)
        .rounded(5)
        .bg(active ? t.selected : t.raised)
        .border_1()
        .border_color(active ? t.accent : t.border)
        .text_size(10.5)
        .font_semibold()
        .text_color(active ? t.foreground : t.muted)
        .cursor_pointer()
        .on_click((_e, cx) => {
          this.listFilter = key;
          cx.notify();
        })
        .child(label);
    };

    return v_flex()
      .id("herdr-snapshots")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          if (this.inlineEdit) {
            this.closeInlineEdit();
            cx.notify();
            return;
          }
          closeOverlay(props().overlay);
        }
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(10)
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
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .items_center()
              .gap(6)
              .child(filterPill("hs-f-all", "all", `All (${this.snapshots.length})`))
              .when(Boolean(activeSp), (el) =>
                el.child(filterPill("hs-f-cur", "active-space", `This Space`)),
              )
              .child(filterPill("hs-f-full", "full", "Full"))
              .child(filterPill("hs-f-sp", "space", "Spaces")),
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
            filteredSnaps.length === 0
              ? [
                  div()
                    .p(16)
                    .rounded(8)
                    .bg(t.surface)
                    .text_color(t.muted)
                    .child(
                      this.snapshots.length === 0
                        ? "No saved snapshots yet. Click 'Save' or press Enter to capture your layout."
                        : "No snapshots match this filter.",
                    ),
                ]
              : filteredSnaps.map((snap) => {
                  const isOpen = this.expanded === snap.name;
                  const isHistOpen = this.historyOpen === snap.name;
                  const isConfirming = this.confirmDelete === snap.name;
                  const isEditingThis =
                    Boolean(this.inlineEdit) && this.inlineEdit.source === snap.name && !this.inlineEdit.rev;
                  const missingVols = snap.missing_volumes || [];
                  const live = resolveSnapshotLiveStates(snap, livePanes);
                  const allRunning = live.actionable === 0 && (snap.count || 0) > 0;
                  const isActiveMatch = isSnapForActiveSpace(snap, activeSp);
                  const histCount = snap.history_count || 0;

                  const metaParts = [`${snap.count} tabs`, `${snap.agy_count} agy`];
                  if ((snap.cmd_count || 0) > 0) metaParts.push(`${snap.cmd_count} cmd`);

                  return v_flex()
                    .id(`snap-card-${snap.name}`)
                    .rounded(8)
                    .border_1()
                    .border_color(isActiveMatch ? t.accent : t.border)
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
                                .when(isActiveMatch, (el) =>
                                  el.child(
                                    div()
                                      .px(5)
                                      .py(1)
                                      .rounded(4)
                                      .bg(t.selected)
                                      .text_size(10)
                                      .text_color(t.accent)
                                      .child("active"),
                                  ),
                                )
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
                            .gap(5)
                            .when(histCount > 0, (el) =>
                              el.child(
                                div()
                                  .id(`snap-hist-${snap.name}`)
                                  .px(7)
                                  .py(4)
                                  .rounded(6)
                                  .bg(isHistOpen ? t.selected : t.raised)
                                  .text_size(11)
                                  .text_color(isHistOpen ? t.foreground : t.muted)
                                  .cursor_pointer()
                                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                                  .on_click((_e, cx) => this.toggleHistory(snap.name, cx))
                                  .child(`History (${histCount})`),
                              ),
                            )
                            .child(
                              div()
                                .id(`snap-preview-${snap.name}`)
                                .px(7)
                                .py(4)
                                .rounded(6)
                                .bg(isOpen ? t.selected : t.raised)
                                .text_size(11)
                                .text_color(isOpen ? t.foreground : t.muted)
                                .cursor_pointer()
                                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                                .on_click((_e, cx) => {
                                  this.expanded = isOpen ? null : snap.name;
                                  if (this.expanded) this.historyOpen = null;
                                  cx.notify();
                                })
                                .child(isOpen ? "Hide" : "Details"),
                            )
                            .child(
                              div()
                                .id(`snap-edit-${snap.name}`)
                                .px(7)
                                .py(4)
                                .rounded(6)
                                .bg(t.raised)
                                .text_size(11)
                                .text_color(t.muted)
                                .cursor_pointer()
                                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                                .on_click((_e, cx) => {
                                  if (snap.is_auto) {
                                    const stamp = (snap.saved_at || "").replace(/[^0-9]/g, "").slice(4, 12) || "pinned";
                                    this.openInlineEdit("promote", snap.name, null, `auto-${stamp}`, cx);
                                  } else {
                                    this.openInlineEdit("rename", snap.name, null, snap.name, cx);
                                  }
                                })
                                .child(snap.is_auto ? "Pin" : "Rename"),
                            )
                            .child(
                              div()
                                .id(`snap-restore-${snap.name}`)
                                .px(9)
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
                                  .px(6)
                                  .py(4)
                                  .rounded(6)
                                  .text_size(11)
                                  .text_color(t.dim)
                                  .cursor_pointer()
                                  .hover((s) => s.bg(t.hover).text_color(t.blocked))
                                  .on_click((_e, cx) => {
                                    this.confirmDelete = snap.name;
                                    this.closeInlineEdit();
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
                    .when(isEditingThis && Boolean(this.inlineInput), (el) =>
                      el.child(
                        h_flex()
                          .pt(6)
                          .border_t_1()
                          .border_color(t.border)
                          .gap(6)
                          .items_center()
                          .child(
                            div()
                              .text_size(11)
                              .text_color(t.muted)
                              .child(this.inlineEdit.mode === "promote" ? "Save copy as:" : "Rename to:"),
                          )
                          .child(
                            Input.new(this.inlineInput)
                              .flex_1()
                              .h(28)
                              .px(8)
                              .rounded(6)
                              .border_1()
                              .border_color(t.accent)
                              .bg(t.background)
                              .text_size(11.5)
                              .text_color(t.foreground),
                          )
                          .child(
                            div()
                              .id(`snap-inline-ok-${snap.name}`)
                              .px(9)
                              .py(4)
                              .rounded(6)
                              .bg(t.solid)
                              .text_size(11)
                              .font_semibold()
                              .text_color(t.solid_foreground)
                              .cursor_pointer()
                              .on_click((_e, cx) => this.submitInlineEdit(cx))
                              .child("Save"),
                          )
                          .child(
                            div()
                              .id(`snap-inline-cancel-${snap.name}`)
                              .px(7)
                              .py(4)
                              .rounded(6)
                              .bg(t.raised)
                              .text_size(11)
                              .text_color(t.muted)
                              .cursor_pointer()
                              .on_click((_e, cx) => {
                                this.closeInlineEdit();
                                cx.notify();
                              })
                              .child("Cancel"),
                          ),
                      ),
                    )
                    .when(isOpen, (el) =>
                      el.child(
                        v_flex()
                          .pt(8)
                          .border_t_1()
                          .border_color(t.border)
                          .gap(8)
                          .child(
                            h_flex()
                              .items_center()
                              .justify_between()
                              .child(
                                div()
                                  .text_size(10.5)
                                  .text_color(t.dim)
                                  .child(`${live.running} running · ${live.ready} ready · ${live.missing} new`),
                              )
                              .child(
                                div()
                                  .id(`snap-pending-toggle-${snap.name}`)
                                  .px(7)
                                  .py(2)
                                  .rounded(5)
                                  .bg(this.pendingOnly ? t.selected : t.raised)
                                  .border_1()
                                  .border_color(this.pendingOnly ? t.accent : t.border)
                                  .text_size(10.5)
                                  .text_color(this.pendingOnly ? t.foreground : t.muted)
                                  .cursor_pointer()
                                  .on_click((_e, cx) => {
                                    this.pendingOnly = !this.pendingOnly;
                                    cx.notify();
                                  })
                                  .child(
                                    this.pendingOnly
                                      ? `Pending only (${live.actionable})`
                                      : `Show pending (${live.actionable})`,
                                  ),
                              ),
                          )
                          .children(
                            this.renderTerminalRows(
                              snap.name,
                              snap.terminals,
                              live,
                              { rev: null, pendingOnly: this.pendingOnly, idPrefix: "det" },
                              t,
                            ),
                          ),
                      ),
                    )
                    .when(isHistOpen, (el) => {
                      const revs = this.historyBySnap[snap.name] || [];
                      return el.child(
                        v_flex()
                          .pt(8)
                          .border_t_1()
                          .border_color(t.border)
                          .gap(6)
                          .children(
                            revs.length === 0
                              ? [div().text_size(11).text_color(t.dim).child("Loading history…")]
                              : revs.map((r, rIdx) => {
                                  const revKey = `${snap.name}@${r.rev_id}`;
                                  const isRevOpen = this.expandedRev === revKey;
                                  const rLive = resolveSnapshotLiveStates(r, livePanes);
                                  return v_flex()
                                    .id(`hist-row-${snap.name}-${rIdx}`)
                                    .rounded(6)
                                    .bg(t.raised)
                                    .p(8)
                                    .gap(6)
                                    .child(
                                      h_flex()
                                        .items_center()
                                        .justify_between()
                                        .gap(8)
                                        .child(
                                          h_flex()
                                            .items_center()
                                            .gap(8)
                                            .child(
                                              div()
                                                .text_size(11.5)
                                                .font_semibold()
                                                .text_color(t.foreground)
                                                .child(formatTime(r.saved_at) || r.rev_id),
                                            )
                                            .child(
                                              div()
                                                .text_size(10.5)
                                                .text_color(t.muted)
                                                .child(`${r.count} tabs · ${r.agy_count} agy`),
                                            ),
                                        )
                                        .child(
                                          h_flex()
                                            .items_center()
                                            .gap(5)
                                            .child(
                                              div()
                                                .id(`hist-inspect-${snap.name}-${rIdx}`)
                                                .px(7)
                                                .py(3)
                                                .rounded(5)
                                                .bg(t.surface)
                                                .text_size(10.5)
                                                .text_color(t.muted)
                                                .cursor_pointer()
                                                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                                                .on_click((_e, cx) => {
                                                  this.expandedRev = isRevOpen ? null : revKey;
                                                  cx.notify();
                                                })
                                                .child(isRevOpen ? "Hide" : "Tabs"),
                                            )
                                            .child(
                                              div()
                                                .id(`hist-restore-${snap.name}-${rIdx}`)
                                                .px(8)
                                                .py(3)
                                                .rounded(5)
                                                .bg(t.accent)
                                                .text_size(10.5)
                                                .font_semibold()
                                                .text_color(t.accent_foreground)
                                                .cursor_pointer()
                                                .hover((s) => s.bg(t.solid).text_color(t.solid_foreground))
                                                .on_click((_e, cx) =>
                                                  this.restoreSnapshot(snap.name, { rev: r.rev_id }, cx),
                                                )
                                                .child(`Restore (${rLive.actionable})`),
                                            ),
                                        ),
                                    )
                                    .when(isRevOpen, (rel) =>
                                      rel.child(
                                        v_flex()
                                          .pt(6)
                                          .border_t_1()
                                          .border_color(t.border)
                                          .gap(6)
                                          .children(
                                            this.renderTerminalRows(
                                              snap.name,
                                              r.terminals,
                                              rLive,
                                              { rev: r.rev_id, pendingOnly: false, idPrefix: `rev-${rIdx}` },
                                              t,
                                            ),
                                          ),
                                      ),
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
