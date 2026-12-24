# AGY Snapshots — Herdr Mod Recipe

Save and restore Herdr layouts with exact **Antigravity (`agy`)** conversation IDs (including multiple `agy` sessions sharing the same folder), multi-agent / allowlisted command support, space and single-tab restore, external `/Volumes/...` mount safety checks, and optional macOS auto-save.

## What This Mod Adds
- **Mod:** `~/.config/herdr-app/mods/agy-snapshot/` (`mod.json`, `main.js`) — native GPUI-kit overlay dialog (`640×540`) registered in the Command Palette as **AGY Snapshots**.
- **CLI:** `~/.local/bin/hc-snapshot` — Python 3 (stdlib only) tool that reads `~/.local/state/herdr-core/default/terminals.json` and `docs.json`, resolves exact Antigravity conversation UUIDs, and restores empty `keep: true` tabs **in place** via `herdr-core send`.
- **Keybinding (optional):** `"cmd-shift-s": "mod.open:agy-snapshot"` in `~/.config/herdr-app/keys.json`.
- **Auto-save (optional, macOS):** `~/Library/LaunchAgents/com.herdr.agy-snapshot.plist` managed via `hc-snapshot autosave enable|disable` or the UI toggle.

## Agent Install Instructions
1. Read `~/.config/herdr-app/AGENTS.md`.
2. Clone or copy this repository to a local folder (for example `~/Developer/herdr-agy-snapshot`).
3. Run `./install.sh` to symlink `bin/hc-snapshot` → `~/.local/bin/hc-snapshot` and `mod/` → `~/.config/herdr-app/mods/agy-snapshot`.
4. Add `"cmd-shift-s": "mod.open:agy-snapshot"` under `"global"` in `~/.config/herdr-app/keys.json` (if not already bound).
5. Verify with:
   ```sh
   herdr-app check ~/.config/herdr-app/mods/agy-snapshot
   ```
6. Open in Herdr with `Cmd+Shift+S` or `Cmd+Shift+P` → **AGY Snapshots**.

## Optional Configuration (`~/.config/herdr-snapshots/config.json`)
```json
{
  "auto_keep_history": 5,
  "auto_interval_seconds": 600,
  "agents": {
    "claude": { "resume_argv": ["claude", "--continue"] },
    "codex": { "resume_argv": ["codex"] }
  },
  "allowlist_commands": ["lazygit", "nvim", "btop", "k9s"]
}
```
