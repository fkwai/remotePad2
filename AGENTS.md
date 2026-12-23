# RemotePad2

Terminal-first web workbench, developed in this repository on dev.

## Development location (updated 2026-12-04)

- The user resumed local development on 2026-11-27 and requested a single
  dev working tree on 2026-12-04. Use `/Users/kuaifang/git/remotePad2` on dev
  for normal development. Do not create per-feature/per-task worktrees unless
  explicitly requested. Tests still use isolated HOME, state and ports; never
  restart the running user install for development. xtia remains available.
- The main/nightly directories under `~/work/remotepad2-lanes` are managed
  runtime installs, not additional development worktrees. Keep running ones
  intact when cleaning development worktrees; do not stop their sessions.
- Canonical repository: https://github.com/fkwai/remotePad2, branch **dev**.
  The older https://github.com/fkwai/remotePad is reference material; its final
  local SSH changes were preserved on its dev branch at a54d0db.
- Start on xtia by reading this file and [the development handoff](docs/XTIA_DEVELOPMENT.md).
  [The standalone handoff prompt](docs/XTIA_HANDOFF_PROMPT.md) can seed a new chat.
- For agent-made dev changes, passing PR CI authorizes merging into **dev**
  without another user confirmation. Publishing **main** needs an explicit
  release request. Merging/pulling does not authorize restarting live processes.
- The frontend, local backend and gateway use **TypeScript/Node**. The remote
  worker in `apps/worker` uses Go on Linux amd64 and arm64. Preserve the
  browser/API/PTY contract and keep agent runtimes external.
- Build independent Docker test environments on xtia. Never stop or repurpose
  existing CatsCo containers, use real credentials as fixtures, or expose this
  unauthenticated workbench publicly. CI and Docker tests need isolated HOME,
  session state and ports. Existing user shells must keep running.

## Product map

- Browser UI lives in apps/web. PTY and process ownership live in apps/server.
- Shared transport types live in packages/protocol.
- Default local ports are 6020 (built app/API) and 6021 (Vite development).
- Keep the default screen focused on the terminal. Add capabilities incrementally.
- Four component types live in apps/web/src/components: Files Index, Sessions
  Index, Editor and Terminal. The workbench in main.ts composes their instances.
- Fixed layout: Files Index on the left, Sessions Index on the right, Editor
  above Terminal in the center. Right-header Layout popover uses a spatial grid: left Files, right Sessions,
  center-top Editor, center-bottom Terminal; grey bottom cells are inactive.
  Its four buttons toggle panel visibility. Layout and reset use compact icon
  buttons with accessible labels/tooltips; tree and Explorer refresh do too. Editor
  and Terminal have their own tabs. Drag the three separators to resize; hiding
  a panel preserves its geometry, including across reloads.
- Editor defaults to rendered Markdown/HTML, images, JSON/JSONL, CSV/TSV, logs,
  and syntax-highlighted Go, JS/TS, Python, and R code files (.go, .js/.ts/.jsx/.tsx,
  .py, .r/.R) with line numbers. A compact top path bar displays the full file path
  with one-click copy. The bottom-left </> status button switches source/rendered
  (Ctrl/⌘+L); Save exists only in context menus / Ctrl/⌘+S. Code uses a 12px font.
  The tab-strip ◫ opens an independent draggable second editor pane (VS Code style:
  each pane owns its own tab list, focused pane receives new opens, closing the last
  tab in a pane collapses the split, and closing split merges remaining tabs into
  left), while shared dirty buffers and saves stay synced whenever the same file is
  open in both panes; split state, per-pane tabs, and ratio are restored. Editor
  tab context menus include Open/Move to other pane, Close, Close Others, and Close
  to the Right.
  Markdown/HTML use opaque sandbox frames. Preview capability paths preserve
  relative assets locally and through SSH without allowing sandbox access to
  normal APIs.
- File tree address input lives in the Go to path popover beside Refresh;
  .* toggles dotfiles in both tree and Explorer and persists per window.
  File tree is its own scroll container. Parent row plus every expanded folder
  in the scrolled subtree stick consecutively at 28px intervals, independent of
  selection. Nested .tree-branch containers bound stickiness to each subtree;
  there is no top padding/margin gap or sticky bleed into sibling branches.
- File tools are icon-only Search / Favorites / Repos, followed by Refresh,
  Go to path and hidden-files. The first three toggle independent docked
  sections (all enabled initially), persisted per window as sidebar-panels.
  Favorites/Repos are no longer mutually exclusive tabs. SVG icons share one
  stroke style; directory pin toggles remain independent, and Repo pins/actions
  only appear for directories containing `.git` (or already pinned).
  POST /api/files (local Node and Linux Go worker) creates new files or folders
  atomically (409 on conflict) and pushes fs.changed over /ws/channel. New file,
  New folder, Download (GET/HEAD /api/download up to 256 MB, proxied over SSH
  with automatic fallback to /api/preview for older pinned workers), and Copy
  full path are available in Files Index and Folder Explorer context menus
  (Folder Explorer also keeps toolbar icons); creating a file opens it in the
  Editor immediately.
- Filename search: /api/search (local or SSH) returns bounded nested file/dir
  matches, respecting hidden files and skipping dependency/cache directories.
  Search input debounces requests and cancels stale responses; it never delays
  folder clicks. Pending listings for the same directory share one request,
  so double-click does not send duplicate tree loads. Sidebar panel visibility is in the server window snapshot.
- Folder Explorer opens from directory-popup Enter or tree right-click Open in
  Explorer (double-click / Enter shortcuts). No Open folder toolbar button.
  Tree rows keep their DOM identity: click toggles immediately; the second
  click ensures expansion and opens Explorer without any click-delay timer.
  Each directory, including the root, has independent ◆ Repo / ★ Favorite toggles.
- Explorer defaults to Details list view (with Icons toggle), selects on click
  (Ctrl/Cmd toggles, Shift selects a range), opens on double-click / right-click
  Open / Enter, and supports toolbar + right-click Download (including multi-file
  selection), New file, New folder, Copy full path, and Refresh.
- Terminal readiness/reconnection never steals focus from file/editor inputs.
- Event channel (/ws/channel, proxied via /ws/ssh/:host/channel for remote
  targets): replaces periodic frontend polling with push events for session
  snapshots/upserts/removals, throttled PTY output activity and BEL/OSC 9/99
  attention notifications (highlighted in Sessions Index and browser tab title),
  Codex history updates (fs.watch), SSH status/host changes, and fs.changed
  directory refreshes. Window snapshots save on debounced UI mutations and
  pagehide instead of a 1-second poll.
- Binary previews allow 32 MB; the editable UTF-8 limit remains 2 MB.
- Backend PTYs survive browser closure and reconnect via stable session IDs.
  Closing a Terminal tab explicitly deletes that session and ends its process.
  Backend shutdown ends all sessions; server-restart persistence is not provided.
- Files are local UTF-8 text up to 2 MB. Saves check a content revision, then
  replace the file atomically. Unsaved buffers remain in browser memory.
- Agent CLIs run in terminal sessions. Agent runtime remains external.
- Preserve working terminal input, sizing, shutdown and connection feedback.
- Update this map after UI or interaction changes.
- Verify with pnpm build and an actual shell input/output check.

- Files Index uses expandable folders, Favorites and Repos. Initial pins are
  imported from ~/.remotepad; subsequent edits live in ~/.remotepad2/navigation.json.
- Sessions Index is the agent session manager. Its + opens a launcher for
  Shell, Codex, Claude Code or Custom CLI with name, working directory and
  project label. The terminal icon creates a shell in the selected directory.
  Search and agent/process filters cover managed sessions; Codex history
  remains a separate resumable section. Rows show agent/project/machine and
  process liveness (not inferred thinking/approval state). Newest sessions sort
  first; unchanged polls preserve row DOM. Right-click session or Terminal tab
  offers Open / Rename / Close (Codex App offers Detach, retains native title).
  Rename uses PATCH /api/sessions/:id and survives browser refresh; custom
  names must not be overwritten by Codex metadata refresh.
- POST /api/sessions accepts agent/name/cwd/project/command plus legacy codexId.
  Local Node and Linux Go worker share the launch/rename metadata contract.
  Custom commands parse quoted argv without shell expansion; use an explicit
  shell when needed. Agents are installed/authenticated externally; do not
  change agent approval settings or install CLIs automatically.
- Sessions Index reads Codex metadata using read-only SQLite with the JSONL
  index as fallback. Prefer the custom name and show its project name (cwd
  folder as fallback).
- For an App-owned local conversation, Terminal uses the Codex App follower
  adapter in codex-app.ts. It subscribes to the same thread and routes input to
  its owner without another resume process. Closing its view detaches; it never
  terminates the App's conversation. Approval prompts remain in Codex App.
- The App follower uses the installed desktop IPC protocol (state stream v13,
  start-turn v2). It is version-dependent and must fail visibly on incompatibility.
- Unowned Codex histories use the installed CLI via codex resume. RemotePad2
  does not edit the Codex database. The owning App or CLI writes its history.
- Left RemotePad2 wordmark opens only the workbench Sessions list: count,
  names and machine hostname/SSH destination. The adjacent, separately clickable
  main/dev/nightly badge opens Versions with installed version and lane switching.
  Version information never belongs in the wordmark Sessions menu.
  + New and window rows open another browser window; right-click offers same-
  window open and rename. × forgets the saved layout (including default).
- Local /api/windows stores window snapshots in ~/.remotepad2/windows.json,
  keyed by machine + window id (?w=). Browser storage is the live cache; boot
  restores server state before constructing layout. Snapshots include geometry,
  visibility, directory, editor tabs/split, hidden-file filter and shell selection.
  Switching/forgetting does not end shells. Unsaved buffers stay memory-only.
  ?reset=1 skips restoration; forgetting current window cancels its save timer.
- Right header names the active SSH target while remote, the local hostname
  while local. Async local-host discovery must never overwrite the SSH label.
  Machine controls mount before workspace health checks so reconnect stays
  available if a remote backend is unavailable. Tooltip includes remote hostname.
  Its Computers menu is the SSH manager: local user/platform/home, saved machines
  with Connected / Not connected / Connecting / Disconnecting state. Open, Connect,
  Disconnect, Save and Remove use icon buttons with labels/tooltips.
  Refresh and a 3-second poll update states while open. Add SSH connection is
  collapsed until clicked and reveals config aliases (including Includes),
  command and optional name. Save machine adds without connecting; star pins a
  config alias or existing connection. Trash removes only the saved entry, never
  edits SSH config or disconnects a live transport. Destinations persist locally
  in ~/.remotepad2/ssh-machines.json, shared across lanes. GET /api/ssh/hosts
  includes saved rows; POST /api/ssh/machines and DELETE /api/ssh/machines/:id
  are local-only, validated with the same argument parser as Connect.
  Disconnect (POST /api/ssh/disconnect) stops only this lane’s private master
  for that destination, preserving saved entries, setup shell and remote PTYs.
  Disconnected remote windows stay on their target so users can reconnect.
  Config rows reserve a fixed 28px pin button; long aliases ellipsize and both
  SSH lists reserve scrollbar gutter plus right padding, including overlay bars.
- Connect creates an ordinary local PTY session (kind ssh-connect), opens it
  in Terminal and runs /bin/bash -x <private-script> for packaging and setup. Both local SSH
  invocations and remote bootstrap commands are traced where they execute;
  raw stdout/stderr and interactive /dev/tty authentication use that same PTY.
  POST /api/ssh/connect returns its terminal immediately; status polls only
  readiness/phase, never a transcript. SSH terminals always use local WS/API
  even when launched from a remote workbench. Shell returns after setup and
  remains usable; browser closure never ends it. Closing the tab ends the shell
  and cancels an unfinished command. A successful -fN ControlMaster transport
  is owned separately by SSH management, so closing its setup shell leaves
  remote workspaces/PTYs connected. Local backend shutdown explicitly stops
  masters via their private control sockets; remote workers remain alive.
  Success opens a new browser tab retaining lane, ?w= and setting ?ssh=; the
  original workspace stays open. Local windows restore the selected SSH setup
  terminal like any shell; remote windows keep their remote-shell selection. A ↗ link on the setup terminal tab supports
  popup-blocked browsers. No read-only connection-log component exists.
- Escape closes an open popover in capture phase and consumes the key before
  the underlying terminal receives it (avoids entering shell vi command mode).
- SSH parsing accepts a config alias, user@host, or ssh with -p/-i/-J.
  Arguments go directly to OpenSSH; arbitrary remote commands are rejected.
- ssh.ts installs a versioned API backend under ~/.remotepad2/backend/<channel>/<revision> on the
  target. On Linux amd64/arm64, it sends a CI-built Go worker that needs no
  Node or pnpm on the target. The Node fallback covers unsupported targets,
  active remote Codex App IPC, and unavailable Go artifacts. Missing or
  mismatched pnpm for the fallback is bootstrapped at the version in package.json into
  ~/.remotepad2/tools, without changing global tools or shell configuration.
  A persistent private Unix-socket backend owns remote PTYs; SSH is transport.
  Local health probes allow 5 seconds per request (jump RTT can exceed 500ms),
  with a 30-second total tunnel deadline. Connection progress/errors appear
  above the alias list and in the main status bar, even while the list is open.
  /api/ssh/:host/status reports terminal, phase and start time; the UI polls phases with elapsed
  seconds during connect. Bootstrap reports UID on its existing connection,
  avoiding another SSH handshake just to run id -u. New host confirmations and
  passphrase/password prompts appear in the real setup terminal.
- The worker exposes files/navigation/sessions/Codex on the target. Browser
  URLs and localStorage are machine-scoped. Local SSH settings stay local.
- pnpm test checks IPC ownership/input routing/patching and SSH argument parsing.

- UI regressions: pnpm build && pnpm test:e2e (install Chromium with pnpm exec
  playwright install chromium, or E2E_CHANNEL=chrome for installed Chrome).
  Harness uses an isolated HOME, port 6220 (E2E_PORT overrides), and fixtures
  under ~/work/tmp/remotepad2-e2e (E2E_WORK_ROOT overrides). Never restart the
  existing instance to test UI changes.

## Release channels / gateway

- The standing branches are main (stable/default), dev (normal development),
  nightly (Actions publishes validated dev snapshots). Initial main creation
  was explicitly requested by the user. Future development stays on dev; main
  promotion needs a release request. Never force-push.
- .github/workflows/ci.yml gates main/dev pushes and PRs. nightly.yml runs daily
  00:00 UTC / 08:00 Asia/Shanghai and on manual dispatch. It stamps package.json,
  verifies build + unit + browser + gateway tests, then commit-tree publishes the
  validated dev tree with previous nightly as a parent (ordinary FF push). It
  leaves main and local runtimes unchanged. scripts/nightly-version.mjs owns stamps.
- One gateway entry defaults to 6020: /main/, /dev/, /nightly/. No more one-off
  public preview ports in the product flow. A port conflict refuses startup;
  never stop the occupied instance just to make the gateway bind.
- apps/server/src/gateway.ts proxies HTTP + WebSocket over private Unix sockets.
  lanes.ts / lane-cli.ts manage starts/status/explicit stops. pnpm gateway and
  pnpm lanes start|stop main|dev|nightly; status lists all. Only an explicit stop
  ends shells. Starting an already running lane never rebuilds/restarts it.
- Full local socket backends use REMOTEPAD2_LOCAL_SOCKET and keep SSH/version/
  windows/static routes. REMOTEPAD2_WORKER_SOCKET remains API-only remote mode;
  do not conflate them. REMOTEPAD2_GATEWAY_PORT is the public origin check.
- Runtime sockets/logs/metadata: ~/.remotepad2/run. Main/nightly use managed,
  detached worktrees in ~/work/remotepad2-lanes; dev uses this dev checkout.
  Starting a stopped managed lane fetches its published SHA and refuses dirty
  worktrees. No Git branch changes are made in the user's checkout.
- apps/web/src/base.ts preserves the lane path for local APIs/assets/windows;
  connection.ts preserves it for remote proxy calls and WebSockets. Raw fetch is
  only for gateway-global /_gateway management APIs or already-prefixed URLs.
- Version menu shows Start/Switch when opened through the gateway, preserving
  ?w= and SSH target. Window layout is shared, while selected shell keys are
  session.main/session.dev/session.nightly (legacy direct mode keeps session).
- Gateway tests: pnpm test:gateway. They start 3 throwaway full backends over
  Unix sockets behind one throwaway gateway on E2E_PORT; no live lane is touched.
  Tests use portable ~/work/tmp paths (REMOTEPAD2_TEST_TMP overrides unit temp root).

- A selected lane owns UI + local API + SSH worker. Remote installs and sockets
  include main/dev/nightly plus revision, preventing identical-code lanes from
  sharing PTYs. Worker health reports its channel. Changing a lane never kills
  another worker. Target project files remain shared, not sandboxed per lane.

- SSH packaging/setup scripts explicitly trap INT/TERM to exit 130/143 before
  recording EXIT status. Bash 5 can otherwise record zero after Ctrl+C and
  wrongly enter tunnel health polling. The PTY regression asserts code 130
  and a usable shell after cancellation; Linux PR CI must pass before merge.

- Linux SSH reconnect probes the installed Go worker with empty stdin before any
  upload. Matching workers (and their PTYs) are reused; only probe exit 42
  (missing binary / unsupported target) falls back to uploading. Other SSH or
  startup failures stay visible. Never stream an archive just to discard it on
  a warm reconnect. Isolated SSH regression checks the same PID and no drain.

- Stable release approved 2026-11-30: v0.1.0. `worker-release.json` pins the
  default Linux worker release tag, source tree and SHA-256 independently of
  local HEAD. dev/nightly do not implicitly upgrade remote workers. Explicit
  REMOTEPAD2_WORKER_ARCHIVE remains the opt-in for a development worker.
  Cache stays source-tree keyed; promoting identical bytes preserves the remote
  revision/PID/PTYS. Tag v* CI runs verification then promotes the checked
  source-worker asset to a normal GitHub release. No runtime restarts on release.

- Remote window recovery: reload first ensures its saved ?ssh= transport is
  connected before file/session/restore requests. Left RemotePad2 menu's current
  row and icon-only Refresh workspace recover in this window; its context menu
  also offers Refresh workspace / reconnect. File-tree Refresh uses the same
  single-flight recovery. Other window rows still open a separate window.
  Matching-target Computers Open/Connect also recovers in place. Setup commands
  stay in a real local terminal; recovery never opens a new browser tab or
  reloads dirty editor buffers. SSH target, lane, ?w=, geometry and selected
  remote shell survive. Idle polling never undoes an explicit Disconnect.

- SSH connection terminals remain ordinary local PTYs with real command/output
  replay. Opening an already-connected remote window restores its live setup
  terminal tab in the background, retaining the selected remote shell and
  layout. Active setup still shows/selects its terminal tab while connecting.
  Computers menu's connected/current machine row has a terminal icon (Show SSH
  terminal) to reveal that exact local PTY, including after browser reload; it
  does not reconnect or start a replacement shell.

- macOS standalone dual-app architecture: RemotePad2 ships as two independent
  menu bar apps from the same repo (no in-app lane switching):
  - **RemotePad2** (Release, `main` channel): `~/Applications/RemotePad2.app`
    (`cc.remotepad2.app`), port `6020`, runtime `~/.remotepad2/{app,run}`,
    LaunchAgents `cc.remotepad2.main` + `cc.remotepad2.main.menubar`, updates
    from GitHub latest `v*` release, uses pinned `worker-release.json` Go worker.
  - **RemotePad2 Dev** (Dev, `dev` channel): `~/Applications/RemotePad2 Dev.app`
    (`cc.remotepad2.dev.app`), port `6022`, runtime `~/.remotepad2-dev/{app,run}`,
    LaunchAgents `cc.remotepad2.dev` + `cc.remotepad2.dev.menubar`, updates from
    rolling `dev-macos` prerelease, auto-syncs the CI-built `worker-<sourceTree>`
    Go worker embedded in `release.json` so remote SSH sessions pick up dev
    worker updates without affecting Release.
  Both apps share `~/.remotepad2/{ssh-machines.json,navigation.json,worker-downloads}`.
  `scripts/install-macos.sh` supports `REMOTEPAD2_CHANNEL=dev` (default) and
  `REMOTEPAD2_CHANNEL=main`. Menu bar dropdown stays minimal (`Open Local`,
  Tailscale-style `Remote Machines` list with live connected dots and `SSH Config`
  submenu opening `/?ssh=<target>`, `Update`, `Restart`, `Logs`, `Quit`); in
  repo mode `Update` also auto-recompiles and relaunches the menu bar binary
  whenever `apps/macos/` changes, and offers an immediate `Restart Now` button
  when backend code changed. Menu bar icons use a 3-pane
  bento workbench motif: Release shows solid filled tiles, while Dev shows hollow
  wireframe tiles with a corner dot so the two are immediately distinct. `pnpm macos install` / `uninstall`
  remains available for local repo development (`REMOTEPAD2_CHANNEL` selects target).
- Linux residency & standalone install: `pnpm service install` also supports
  Linux `systemd --user` (`~/.config/systemd/user/remotepad2.service`) with the
  same `start|stop|status|restart|restart-backend` semantics (gateway restarts
  keep shells; backend restarts end local PTYs). `scripts/install-linux.sh`
  installs the rolling `dev-linux` GitHub prerelease (`remotepad2-linux-x64.tar.gz`)
  into `~/.remotepad2/app/current`, creates `~/.local/bin/remotepad2` (`open`,
  `update`, `status`, `restart`, `restart-backend`, `logs`) and a `.desktop` entry.
