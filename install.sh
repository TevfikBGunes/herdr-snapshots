#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
BIN_TARGET="$HOME/.local/bin/hc-snapshot"
MOD_TARGET="$HOME/.config/herdr-app/mods/herdr-snapshots"

mkdir -p "$HOME/.local/bin" "$HOME/.config/herdr-app/mods"
chmod +x "$REPO_DIR/bin/hc-snapshot"

ln -sfn "$REPO_DIR/bin/hc-snapshot" "$BIN_TARGET"
ln -sfn "$REPO_DIR/mods/herdr-snapshots" "$MOD_TARGET"

echo "Installed:"
echo "  CLI -> $BIN_TARGET -> $REPO_DIR/bin/hc-snapshot"
echo "  Mod -> $MOD_TARGET -> $REPO_DIR/mods/herdr-snapshots"
echo ""
echo "Open in Herdr via Command Palette (Cmd+Shift+P -> 'Herdr Snapshots')"
echo "or bind a key in ~/.config/herdr-app/keys.json, e.g.:"
echo '  "cmd-shift-s": "mod.open:herdr-snapshots"'
