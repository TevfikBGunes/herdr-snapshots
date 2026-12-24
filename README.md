# herdr-snapshots

Herdr Desktop App (`Herdr.app`) mod and `hc-snapshot` CLI for saving, hibernating, and restoring full or space-scoped Herdr layouts with exact **Antigravity (`agy`)** conversation IDs — even when multiple `agy` sessions share the same working directory.

![Herdr Snapshots Preview](./preview.png)

## Features
- **Exact `agy` Conversation Matching:** Resolves each `agy` tab's UUID from `argv` or `status.title` and restores with `agy -r <UUID>` (never collides with `agy --c` in shared folders).
- **Zero-Latency Live Summary:** Computes live pane state directly from Herdr's in-memory `panes()` — cards show **`Restore (N)`** or **`All running`**, and Details dim already-running tabs while highlighting `ready` / `new` tabs.
- **Space-Scoped Snapshots & Hibernate (`Save & Close`):** Save just the active space (or any space via `--space`) and optionally close it in one click to free RAM, then restore it whenever needed.
- **In-Place & Multi-Pane Split Restore:** Matches live panes by terminal `address` → `pane_id` → single-pane `herdr.tab` fallback (never colliding across panes in a split tab), resumes `keep: true` panes in place via `herdr-core send`, and recreates nested `row`/`column` split trees and pane names from scratch via `herdr-app do` (`space.new` / `tab.new` / `pane.split` / `pane.rename`).
- **Version History & Single-Pane History Restore:** Every `save` and `auto` update archives up to 5 previous revisions under `~/.config/herdr-snapshots/.history/<name>/`. Browse `History (N)` in the UI or CLI and restore an entire revision or a single pane (`--rev`).
- **Promote & Rename:** Pin `auto` snapshots into permanent named snapshots (`Pin` / `hc-snapshot promote`) or rename existing snapshots inline (`Rename` / `hc-snapshot rename`).
- **Smart Filters & Pending-Only View:** Filter by `All`, `This Space`, `Full`, or `Spaces` (active space snapshots are prioritized), and toggle `Pending only` inside `Details` to focus on tabs that need waking.
- **Auto-Save (`auto` snapshot):** Optional macOS LaunchAgent (`hc-snapshot autosave enable` or header toggle) updates `auto.json` every 10 minutes only when layout changes.
- **External Volume Safety:** Detects unmounted `/Volumes/...` drives before restoring and warns in both CLI and UI instead of silently falling back to `$HOME`.
- **Multi-Agent & Allowlisted Commands:** Configurable via `~/.config/herdr-snapshots/config.json` (built-in defaults for `claude`, `codex`, `opencode`, `pi`, `lazygit`, `nvim`, `btop`, `k9s`).

## Install
```bash
./install.sh
```
See [RECIPE.md](./RECIPE.md) for Herdr agent installation instructions.

## Usage
- **Herdr UI:** Press `Cmd+Shift+S` (or `Cmd+Shift+P` → **Herdr Snapshots**).
- **CLI:**
  ```bash
  hc-snapshot save [name] [--space NAME_OR_ID]
  hc-snapshot list
  hc-snapshot show [name]
  hc-snapshot history [name]
  hc-snapshot rename <old_name> <new_name>
  hc-snapshot promote <source> <target> [--rev REV_ID]
  hc-snapshot restore [name] [--rev REV_ID] [--space NAME] [--tab ID] [--pane ID_OR_ADDR] [--dry-run] [--force] [--allow-missing-volumes]
  hc-snapshot delete <name>
  hc-snapshot auto
  hc-snapshot autosave enable|disable|status [--interval 600]
  ```
