# Herdr Snapshots

A native Herdr overlay dialog (`660×560`) that saves, hibernates, and restores full or space-scoped terminal layouts—preserving exact Antigravity (`agy`) conversation IDs even when multiple `agy` sessions share the same folder, and resuming empty `keep: true` shells in place after a reboot without creating duplicate tabs.

![Herdr Snapshots](preview.png)

## What you see

The overlay (`bg(t.popover)`, `18px` padding, `11px` vertical gap) is stacked top to bottom in four regions:

1. **Header (`26px` tall):** Left side shows `Herdr Snapshots` (`15px` semibold, `t.foreground`) beside a live pill (`<N> live`, `11px`, `t.muted` on `t.raised`). Right side shows an **`Auto-save: ON / OFF`** toggle pill (`t.done` border and text when ON, `t.border`/`t.dim` when OFF) and an `Esc` close pill (`11px`, `t.dim`).
2. **Save bar:** A scope toggle row with **`All Spaces`** and **`This Space: <active space name>`** pills (`t.selected` + `t.accent` border when active), followed by a `34px`-tall text input (`Snapshot name (default) — Enter to save`), a primary **`Save` / `Save Space`** button (`t.solid` / `t.solid_foreground`), and—when `This Space` is active—a secondary **`Save & Close`** (hibernate) button (`t.raised`, `t.border`).
3. **Banners (conditional):**
   - **External volume warning:** Shown when a restore targets an unmounted `/Volumes/<name>` path; displays missing volume paths with `Cancel` and `Restore Anyway` (`t.blocked`) buttons.
   - **Status / Error strip:** `11.5px` feedback bar in `t.done` (success) or `t.blocked` (error).
4. **Scrollable snapshot list (`flex_1`, `overflow_y_scrollbar`):** One card per saved snapshot (`t.surface`, `8px` radius, `1px` `t.border`), ordered `default`, `auto`, other full snapshots, then space snapshots. Each card shows:
   - Name (`13px` semibold), optional `space` (`t.accent`) or `auto` (`t.done`) badge, `<N> tabs · <M> agy` count pill, optional `unmounted: /Volumes/...` badge (`t.blocked`), and saved timestamp (`YYYY-MM-DD HH:MM`, `11px`, `t.dim`).
   - Action row: **`Details` / `Hide`** toggle, smart **`Restore (N)`** button (`t.accent` when `N > 0` tabs need waking/creating; softens to **`All running`** in `t.done` on `t.raised` when `N === 0`), and a `×` delete trigger that expands into a two-step **`Delete?` / `No`** confirmation.
   - **Expanded Details:** Grouped by space, each with a **`Restore Space (N)`** / `Running` button. Each terminal row (`11px`) shows its kind (`agy` in `t.accent`, `agent` in `t.done`, `cmd` in `t.working`, `shell` in `t.dim`), an optional `split` badge for multi-pane tabs, `where` label (plus `· <pane_name>` when named), conversation title or command, live status (`running` dimmed, `ready` in `t.working`, `new` in `t.accent`), and a single-pane **`▶`** restore button.

## How it behaves

- **Opening / closing:** `Cmd+Shift+S` (from `keys.json`) or Command Palette → **Herdr Snapshots** opens the overlay via `mod.open { name: "herdr-snapshots" }`. Pressing `Esc` or clicking `Esc` calls `closeOverlay(props().overlay)`.
- **Zero-latency live diff:** On every render, each snapshot entry is matched against Herdr's live `panes()` in priority order: exact terminal `address`, exact `pane_id`, then single-pane `herdr.tab` fallback, consuming matched panes so split-tab panes never collide. A pane already running its target program is `running` (dimmed in Details); a live empty shell whose snapshot expects `agy`/agent/command is `ready` (will resume in place); a closed pane is `new`. The card button reflects the exact actionable count (`Restore (N)` vs `All running`).
- **Saving:** Pressing `Enter` in the input or clicking `Save` / `Save Space` runs `hc-snapshot save <name> [--space <space.id>] --json`, recursively capturing nested split trees (`row`/`column`/`block`), pane IDs, and pane names, posts a `notify()` toast, and refreshes the list. Clicking **`Save & Close`** saves the active space snapshot and then closes that space via `run("space.close", { id, confirmed: true })`.
- **Restoring:** Clicking `Restore (N)`, `Restore Space`, or `▶` runs `hc-snapshot restore <name> [--space ...] [--tab ...] [--pane ...] --json`.
  - If an existing `keep: true` pane is an empty `zsh` shell, it injects `cd <cwd> && <restore_argv>` directly into that pane via `herdr-core send` (in-place, zero duplicate tabs).
  - If a multi-pane split tab is missing (or partially missing), it recreates the nested split layout and pane names via `herdr-app do` (`space.new` / `tab.new` / `pane.split` / `pane.rename`), falling back cleanly to `herdr-core run` if `herdr-app` is unavailable.
  - If a single-pane tab is missing, it spawns one via `herdr-core run --bg --keep --no-parent --cwd <cwd> --label ...`.
  - If any target `cwd` lives under an unmounted `/Volumes/...` drive, restore exits with `blocked_by_missing_volumes: true` and shows the warning banner until the user mounts the drive or clicks `Restore Anyway` (`--allow-missing-volumes`).
- **Auto-save:** Clicking `Auto-save: ON / OFF` runs `hc-snapshot autosave enable|disable --json`, managing a macOS LaunchAgent (`com.herdr.snapshots`) that runs `hc-snapshot auto` every 10 minutes and only writes `auto.json` (rotating up to 5 previous copies in `~/.config/herdr-snapshots/.auto-history/`) when the layout fingerprint changes.
- **Deleting:** Clicking `×` switches to `Delete?` / `No`; confirming runs `hc-snapshot delete <name> --json`.

## Built from

- **Mod folder:** `mods/herdr-snapshots/mod.json` (`place: "none"`, `overlay: { width: 660, height: 560 }`, Command Palette entry `Herdr Snapshots`) and `mods/herdr-snapshots/main.js` (default export `HerdrSnapshots extends View`).
- **Herdr imports used:** `View`, `div` from `"gpui-kit"`; `v_flex`, `h_flex`, `InputState`, `Input` from `"gpui-base"`; `checking`, `closeOverlay`, `exec`, `home`, `notify`, `panes`, `props`, `run`, `spaces`, `terminals`, `theme` from `"herdr"`.
- **Commands called:** `mod.open { name: "herdr-snapshots" }` (via `keys.json` and `palette`), `space.close { id, confirmed: true }` (on `Save & Close`).
- **External CLI (`bin/hc-snapshot`, installed to `~/.local/bin/hc-snapshot`):** Python 3 stdlib-only script (`save`, `list`, `show`, `restore`, `delete`, `auto`, `autosave`).
  - Reads `~/.local/state/herdr-core/default/terminals.json` and `docs.json`.
  - Resolves `agy` conversation UUIDs from `foreground.argv` (`-r` / `--conversation` / `--resume`) or by matching `status.title` against Antigravity's `ConversationService/ListConversations` (when `ANTIGRAVITY_LS_ADDRESS` is set) or `agy conversations list --limit 0 --sort age`.
  - Supports multi-agent (`claude`, `codex`, `opencode`, `pi`) and allowlisted commands (`lazygit`, `nvim`, `vim`, `htop`, `btop`, `k9s`), customizable in `~/.config/herdr-snapshots/config.json`.
  - Calls `~/.local/bin/herdr-core` (`send` and `run`) to restore terminals.
- **Keybinding snippet:** `keys.json` binds `"cmd-shift-s": "mod.open:herdr-snapshots"` under `"global"`.

## Watch out

- **Always guard `init()` with `if (checking()) return;`** before calling `exec(...)` so `herdr-app check` passes without side-effect warnings.
- **Same-directory `agy` collision:** Never restore `agy` tabs with `agy --c` when multiple `agy` sessions share a folder (for example four tabs in `~`)—all four would resume the same most recent conversation. Always resolve and store the exact conversation UUID and launch `agy -r <UUID>`.
- **Empty `keep: true` tabs after reboot:** Herdr reopens lost tabs as bare shells with the same `herdr.tab` ID and `where` label. Checking only whether `where` exists will skip every tab and leave them as empty shells; match by `herdr.tab` first and check whether the target program is actually running inside the tab before skipping or sending `herdr-core send`.
- **Assumptions:** macOS (`launchctl` for `autosave` LaunchAgent; `/Volumes/...` mount check), Python 3 on `PATH`, `herdr-core` at `~/.local/bin/herdr-core`, and `hc-snapshot` installed at `~/.local/bin/hc-snapshot` via `./install.sh`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/herdr-snapshots` exits `0` with `check passed`.
- Pressing `Cmd+Shift+S` (or `Cmd+Shift+P` → **Herdr Snapshots**) opens the `660×560` overlay with live terminal count, `Auto-save` pill, scope toggle, and snapshot cards.
- `hc-snapshot save default` resolves all live `agy` tabs to distinct conversation UUIDs (even when multiple `agy` tabs share the same `cwd`) and writes `~/.config/herdr-snapshots/default.json`.
- `hc-snapshot save <name> --space <space>` writes a `scope: "space"` snapshot containing only that space's terminals.
- After closing or rebooting into empty `zsh` tabs, `Restore (N)` resumes each `agy` tab in place via `herdr-core send` with `0` duplicate tabs created.
- `hc-snapshot restore` blocks with `blocked_by_missing_volumes: true` if a `/Volumes/...` path is unmounted and proceeds when `--allow-missing-volumes` / `Restore Anyway` is confirmed.
