#!/usr/bin/env bash
set -euo pipefail

if [ "$(uname -s)" != "Darwin" ]; then
  echo "RemotePad2 macOS installer requires macOS." >&2
  exit 1
fi

command -v node >/dev/null 2>&1 || { echo "Node.js 22+ is required. Install Node.js first." >&2; exit 1; }
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' || {
  echo "Node.js 22+ is required (found $(node -v))." >&2
  exit 1
}

REPO="${REMOTEPAD2_GITHUB_REPO:-fkwai/remotePad2}"
TAG="${REMOTEPAD2_RELEASE_TAG:-dev-macos}"
BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"
APP_DIR="$HOME/.remotepad2/app"
RUN_DIR="$HOME/.remotepad2/run"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/rp2-install.XXXXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$APP_DIR" "$HOME/Applications" "$HOME/Library/LaunchAgents" "$RUN_DIR"
chmod 700 "$RUN_DIR"

echo "Fetching RemotePad2 release manifest (${TAG})…"
curl -fsSL "$BASE_URL/manifest.json" -o "$TMP_DIR/manifest.json"

read_field() {
  node -e 'const m=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); console.log(m[process.argv[2]]||"")' "$TMP_DIR/manifest.json" "$1"
}

COMMIT="$(read_field commit)"
RUNTIME_ASSET="$(read_field runtimeAsset)"
RUNTIME_SHA="$(read_field runtimeSha256)"
APP_ASSET="$(read_field appAsset)"
APP_SHA="$(read_field appSha256)"

test -n "$COMMIT" && test -n "$RUNTIME_ASSET" && test -n "$RUNTIME_SHA" && test -n "$APP_ASSET" && test -n "$APP_SHA"

echo "Downloading runtime (${COMMIT})…"
curl -fsSL "$BASE_URL/$RUNTIME_ASSET" -o "$TMP_DIR/$RUNTIME_ASSET"
printf '%s  %s\n' "$RUNTIME_SHA" "$TMP_DIR/$RUNTIME_ASSET" | shasum -a 256 -c - >/dev/null

STAGE="$TMP_DIR/runtime"
mkdir -p "$STAGE"
tar -xzf "$TMP_DIR/$RUNTIME_ASSET" -C "$STAGE"
rm -rf "$APP_DIR/$COMMIT"
mv "$STAGE" "$APP_DIR/$COMMIT"
ln -sfn "$APP_DIR/$COMMIT" "$APP_DIR/current"

echo "Downloading menu bar icon…"
curl -fsSL "$BASE_URL/$APP_ASSET" -o "$TMP_DIR/$APP_ASSET"
printf '%s  %s\n' "$APP_SHA" "$TMP_DIR/$APP_ASSET" | shasum -a 256 -c - >/dev/null

APP_STAGE="$TMP_DIR/app"
mkdir -p "$APP_STAGE"
ditto -xk "$TMP_DIR/$APP_ASSET" "$APP_STAGE"

DOMAIN="gui/$(id -u)"
JOB="${DOMAIN}/cc.remotepad2.menubar"
launchctl bootout "$JOB" 2>/dev/null || true
pkill -x RemotePad2 2>/dev/null || true
for _ in $(seq 1 50); do
  launchctl print "$JOB" >/dev/null 2>&1 || break
  sleep 0.1
done

rm -rf "$HOME/Applications/RemotePad2.app"
mv "$APP_STAGE/RemotePad2.app" "$HOME/Applications/RemotePad2.app"
NODE_DIR="$(dirname "$(command -v node)")"
plutil -replace RemotePadPath -string "${NODE_DIR}:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  "$HOME/Applications/RemotePad2.app/Contents/Info.plist"
xattr -dr com.apple.quarantine "$HOME/Applications/RemotePad2.app" 2>/dev/null || true
codesign --force --deep --sign - "$HOME/Applications/RemotePad2.app" >/dev/null 2>&1 || true
printf '%s\n' "$APP_SHA" > "$APP_DIR/.app-sha256"

PLIST="$HOME/Library/LaunchAgents/cc.remotepad2.menubar.plist"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>cc.remotepad2.menubar</string>
  <key>ProgramArguments</key><array><string>$HOME/Applications/RemotePad2.app/Contents/MacOS/RemotePad2</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
  <key>StandardOutPath</key><string>$RUN_DIR/menubar.log</string>
  <key>StandardErrorPath</key><string>$RUN_DIR/menubar-error.log</string>
</dict></plist>
EOF
chmod 600 "$PLIST"
plutil -lint "$PLIST" >/dev/null

echo "Installing resident service…"
REMOTEPAD2_APP_ROOT="$APP_DIR/current" node "$APP_DIR/current/scripts/service.mjs" install
launchctl bootstrap "$DOMAIN" "$PLIST"

echo "Done! RemotePad2 (${COMMIT}) is installed with no local git repo required."
echo "Click the menu bar icon anytime to open or update."
