#!/usr/bin/env bash
set -euo pipefail

if [ "$(uname -s)" != "Linux" ]; then
  echo "RemotePad2 Linux installer requires Linux." >&2
  exit 1
fi

ARCH="$(uname -m)"
if [ "$ARCH" != "x86_64" ]; then
  echo "Standalone Linux bundle currently supports x86_64 (found ${ARCH})." >&2
  exit 1
fi

# Prefer system Node 22+ when an older shim appears earlier in PATH.
NODE_BIN=""
for candidate in "$(command -v node 2>/dev/null || true)" /usr/bin/node /usr/local/bin/node; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    if "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; then
      NODE_BIN="$candidate"
      break
    fi
  fi
done
if [ -z "$NODE_BIN" ]; then
  echo "Node.js 22+ is required. Install Node.js 22+ first." >&2
  exit 1
fi

REPO="${REMOTEPAD2_GITHUB_REPO:-fkwai/remotePad2}"
TAG="${REMOTEPAD2_RELEASE_TAG:-dev-linux}"
BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"
APP_DIR="$HOME/.remotepad2/app"
RUN_DIR="$HOME/.remotepad2/run"
BIN_DIR="$HOME/.local/bin"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/rp2-install.XXXXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$APP_DIR" "$RUN_DIR" "$BIN_DIR"
chmod 700 "$RUN_DIR"

echo "Fetching RemotePad2 release manifest (${TAG})…"
curl -fsSL "$BASE_URL/manifest.json" -o "$TMP_DIR/manifest.json"

read_field() {
  "$NODE_BIN" -e 'const m=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); console.log(m[process.argv[2]]||"")' "$TMP_DIR/manifest.json" "$1"
}

COMMIT="$(read_field commit)"
RUNTIME_ASSET="$(read_field runtimeAsset)"
RUNTIME_SHA="$(read_field runtimeSha256)"

test -n "$COMMIT" && test -n "$RUNTIME_ASSET" && test -n "$RUNTIME_SHA"

OLD_COMMIT=""
if [ -f "$APP_DIR/current/release.json" ]; then
  OLD_COMMIT="$("$NODE_BIN" -e 'try{console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")).commit||"")}catch{}' "$APP_DIR/current/release.json")"
fi

echo "Downloading runtime (${COMMIT})…"
curl -fsSL "$BASE_URL/$RUNTIME_ASSET" -o "$TMP_DIR/$RUNTIME_ASSET"
printf '%s  %s\n' "$RUNTIME_SHA" "$TMP_DIR/$RUNTIME_ASSET" | sha256sum -c - >/dev/null

STAGE="$TMP_DIR/runtime"
mkdir -p "$STAGE"
tar -xzf "$TMP_DIR/$RUNTIME_ASSET" -C "$STAGE"
rm -rf "$APP_DIR/$COMMIT"
mv "$STAGE" "$APP_DIR/$COMMIT"
ln -sfn "$APP_DIR/$COMMIT" "$APP_DIR/current"

# Keep current + previous 1 release for rollback
for dir in "$APP_DIR"/*; do
  base="$(basename "$dir")"
  if [ "$base" != "current" ] && [ "$base" != "$COMMIT" ] && [ "$base" != "$OLD_COMMIT" ]; then
    rm -rf "$dir"
  fi
done

cat > "$BIN_DIR/remotepad2" <<EOF
#!/usr/bin/env bash
set -euo pipefail
NODE_BIN="$NODE_BIN"
APP_ROOT="$APP_DIR/current"
case "\${1:-open}" in
  open)
    URL="http://127.0.0.1:\${REMOTEPAD2_PORT:-6020}/dev/"
    echo "Opening \$URL"
    if command -v google-chrome >/dev/null 2>&1; then
      nohup google-chrome --app="\$URL" >/dev/null 2>&1 &
    elif command -v chromium >/dev/null 2>&1; then
      nohup chromium --app="\$URL" >/dev/null 2>&1 &
    elif command -v chromium-browser >/dev/null 2>&1; then
      nohup chromium-browser --app="\$URL" >/dev/null 2>&1 &
    else
      xdg-open "\$URL" >/dev/null 2>&1 || true
    fi
    ;;
  update)
    curl -fsSL "https://raw.githubusercontent.com/${REPO}/dev/scripts/install-linux.sh" | bash
    ;;
  install|start|stop|status|restart|restart-backend)
    REMOTEPAD2_APP_ROOT="\$APP_ROOT" "\$NODE_BIN" "\$APP_ROOT/scripts/service.mjs" "\$1"
    ;;
  logs)
    tail -n 60 -f "$RUN_DIR/service.log" "$RUN_DIR/service-error.log"
    ;;
  *)
    echo "Usage: remotepad2 [open|update|status|start|stop|restart|restart-backend|logs]"
    exit 1
    ;;
esac
EOF
chmod 755 "$BIN_DIR/remotepad2"

if [ -d "$HOME/.local/share/applications" ] || [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  mkdir -p "$HOME/.local/share/applications"
  cat > "$HOME/.local/share/applications/remotepad2.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=RemotePad2
Comment=Terminal-first web workbench
Exec=$BIN_DIR/remotepad2 open
Icon=utilities-terminal
Terminal=false
Categories=Development;Utility;
EOF
fi

if command -v systemctl >/dev/null 2>&1 && systemctl --user status >/dev/null 2>&1 || [ -n "${XDG_RUNTIME_DIR:-}" ]; then
  echo "Installing systemd user service…"
  REMOTEPAD2_APP_ROOT="$APP_DIR/current" "$NODE_BIN" "$APP_DIR/current/scripts/service.mjs" install
else
  echo "systemd --user not detected; start manually with: $BIN_DIR/remotepad2 start"
fi

echo "Done! RemotePad2 (${COMMIT}) is installed at $APP_DIR/current."
echo "Open http://127.0.0.1:6020/dev/ or run: remotepad2 open | update | restart-backend"
