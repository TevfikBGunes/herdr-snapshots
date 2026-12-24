# herdr-agy-snapshot

Herdr Desktop App (`Herdr.app`) mod and `hc-snapshot` CLI for saving and restoring Herdr layouts with exact **Antigravity (`agy`)** conversation IDs — even when multiple `agy` sessions run in the same working directory.

## How It Works
- **Save:** Reads `~/.local/state/herdr-core/default/terminals.json` and `docs.json`, resolves each `agy` tab's exact conversation UUID (from `argv` or by matching `status.title` via `ConversationService` / `agy conversations list`), and writes a named snapshot to `~/.config/herdr-snapshots/<name>.json`.
- **Restore (In-Place):** Matches existing tabs reopened by Herdr's `keep: true` via `herdr.tab` ID. Empty `zsh` tabs are resumed **in place** using `herdr-core send <addr> 'cd <cwd> && agy -r <UUID>'` without creating duplicate tabs. Missing tabs are created via `herdr-core run`.

## Install
```bash
./install.sh
```

## Usage
- **Herdr UI:** Press `Cmd+Shift+S` (or `Cmd+Shift+P` → **AGY Snapshots**) to Save, Preview, Restore, or Delete snapshots directly inside Herdr.
- **CLI:**
  ```bash
  hc-snapshot save [name]
  hc-snapshot list
  hc-snapshot show [name]
  hc-snapshot restore [name] [--dry-run] [--force]
  hc-snapshot delete <name>
  ```
