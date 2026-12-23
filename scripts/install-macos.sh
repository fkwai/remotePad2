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

CHANNEL="${REMOTEPAD2_CHANNEL:-dev}"
REPO="${REMOTEPAD2_GITHUB_REPO:-fkwai/remotePad2}"

if [ "$CHANNEL" = "main" ]; then
  APP_NAME="RemotePad2"
  EXEC_NAME="RemotePad2"
  TAG="${REMOTEPAD2_RELEASE_TAG:-latest}"
  BASE_DIR="$HOME/.remotepad2"
  PORT="${REMOTEPAD2_GATEWAY_PORT:-6020}"
  SERVICE_LABEL="cc.remotepad2.main"
  AGENT_LABEL="cc.remotepad2.main.menubar"
else
  CHANNEL="dev"
  APP_NAME="RemotePad2 Dev"
  EXEC_NAME="RemotePad2Dev"
  TAG="${REMOTEPAD2_RELEASE_TAG:-dev-macos}"
  BASE_DIR="$HOME/.remotepad2-dev"
  PORT="${REMOTEPAD2_GATEWAY_PORT:-6022}"
  SERVICE_LABEL="cc.remotepad2.dev"
  AGENT_LABEL="cc.remotepad2.dev.menubar"
fi

if [ "$TAG" = "latest" ]; then
  BASE_URL="https://github.com/${REPO}/releases/latest/download"
else
  BASE_URL="https://github.com/${REPO}/releases/download/${TAG}"
fi

APP_DIR="$BASE_DIR/app"
RUN_DIR="$BASE_DIR/run"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/rp2-install.XXXXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

mkdir -p "$APP_DIR" "$HOME/Applications" "$HOME/Library/LaunchAgents" "$RUN_DIR"
chmod 700 "$RUN_DIR"

echo "Fetching ${APP_NAME} release manifest (${TAG})…"
curl -fsSL "$BASE_URL/manifest.json" -o "$TMP_DIR/manifest.json"

read_field() {
  node -e 'const m=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); console.log(m[process.argv[2]]||"")' "$TMP_DIR/manifest.json" "$1"
}

COMMIT="$(read_field commit)"
RUNTIME_ASSET="$(read_field runtimeAsset)"
RUNTIME_SHA="$(read_field runtimeSha256)"
APP_ASSET="$(read_field appAsset)"
APP_SHA="$(read_field appSha256)"
BUNDLE_NAME="$(read_field appBundleName)"
if [ -z "$BUNDLE_NAME" ]; then
  BUNDLE_NAME="${APP_NAME}.app"
fi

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
JOB="${DOMAIN}/${AGENT_LABEL}"
launchctl bootout "$JOB" 2>/dev/null || true
pkill -x "$EXEC_NAME" 2>/dev/null || true

# Clean up legacy single-app dev menubar agent if migrating to RemotePad2 Dev
if [ "$CHANNEL" = "dev" ] && [ -f "$HOME/Library/LaunchAgents/cc.remotepad2.menubar.plist" ]; then
  launchctl bootout "${DOMAIN}/cc.remotepad2.menubar" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/cc.remotepad2.menubar.plist"
fi

for _ in $(seq 1 50); do
  launchctl print "$JOB" >/dev/null 2>&1 || break
  sleep 0.1
done

TARGET_APP="$HOME/Applications/${APP_NAME}.app"
rm -rf "$TARGET_APP"
mv "$APP_STAGE/$BUNDLE_NAME" "$TARGET_APP"
NODE_DIR="$(dirname "$(command -v node)")"
plutil -replace RemotePadPath -string "${NODE_DIR}:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
  "$TARGET_APP/Contents/Info.plist"
xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true
codesign --force --deep --sign - "$TARGET_APP" >/dev/null 2>&1 || true
printf '%s\n' "$APP_SHA" > "$APP_DIR/.app-sha256"

PLIST="$HOME/Library/LaunchAgents/${AGENT_LABEL}.plist"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${AGENT_LABEL}</string>
  <key>ProgramArguments</key><array><string>${TARGET_APP}/Contents/MacOS/${EXEC_NAME}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
  <key>StandardOutPath</key><string>${RUN_DIR}/menubar.log</string>
  <key>StandardErrorPath</key><string>${RUN_DIR}/menubar-error.log</string>
</dict></plist>
EOF
chmod 600 "$PLIST"
plutil -lint "$PLIST" >/dev/null

echo "Installing resident service (${SERVICE_LABEL} on port ${PORT})…"
REMOTEPAD2_APP_ROOT="$APP_DIR/current" \
REMOTEPAD2_CHANNEL="$CHANNEL" \
REMOTEPAD2_GATEWAY_PORT="$PORT" \
REMOTEPAD2_RUN_DIR="$RUN_DIR" \
REMOTEPAD2_SERVICE_LABEL="$SERVICE_LABEL" \
  node "$APP_DIR/current/scripts/service.mjs" install
launchctl bootstrap "$DOMAIN" "$PLIST"

echo "Done! ${APP_NAME} (${COMMIT}) is installed on port ${PORT} with no local git repo required."
echo "Click the menu bar icon anytime to open or update."
