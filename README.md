# herdr-agy-snapshot

Herdr Desktop App (`Herdr.app`) mod and `hc-snapshot` CLI for saving and restoring Herdr layouts with exact **Antigravity (`agy`)** conversation IDs — even when multiple `agy` sessions share the same working directory.

## Features
- **Exact `agy` Conversation Matching:** Resolves each `agy` tab's UUID from `argv` or `status.title` and restores with `agy -r <UUID>` (never collides with `agy --c` in shared folders).
- **In-Place Restore:** Matches tabs reopened by Herdr's `keep: true` via `herdr.tab` ID and resumes them in place with `herdr-core send` — zero duplicate tabs.
- **Space & Single-Tab Restore:** Restore an entire snapshot, a single space (`--space`), or a single tab (`--tab` / `▶` button).
- **Auto-Save (`auto` snapshot):** Optional macOS LaunchAgent (`hc-snapshot autosave enable` or header toggle) updates `auto.json` every 10 minutes only when layout changes, keeping a rotating history in `~/.config/herdr-snapshots/.auto-history/`.
- **External Volume Safety:** Detects unmounted `/Volumes/...` drives before restoring and warns in both CLI and UI instead of silently falling back to `$HOME`.
- **Multi-Agent & Allowlisted Commands:** Configurable via `~/.config/herdr-snapshots/config.json` (built-in defaults for `claude`, `codex`, `opencode`, `pi`, `lazygit`, `nvim`, `btop`, `k9s`).
- **UX Polish:** `Enter` in the name input saves immediately; 2-step delete confirmation prevents accidental snapshot removal.

## Install
```bash
./install.sh
```
See [RECIPE.md](./RECIPE.md) for Herdr agent installation instructions.

## Usage
- **Herdr UI:** Press `Cmd+Shift+S` (or `Cmd+Shift+P` → **AGY Snapshots**).
- **CLI:**
  ```bash
  hc-snapshot save [name]
  hc-snapshot list
  hc-snapshot show [name]
  hc-snapshot restore [name] [--space NAME] [--tab ID] [--dry-run] [--force] [--allow-missing-volumes]
  hc-snapshot delete <name>
  hc-snapshot auto
  hc-snapshot autosave enable|disable|status [--interval 600]
  ```
