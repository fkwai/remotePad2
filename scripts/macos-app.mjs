import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const appLabel = 'cc.remotepad2.menubar';

export const xmlEscape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export function renderInfoPlist({
  mode = 'repo',
  repoPath = '',
  githubRepo = 'fkwai/remotePad2',
  releaseTag = 'dev-macos',
  envPath,
  port = 6020,
  lane = 'dev',
  version = '0.1.0',
}) {
  const repoKey = mode === 'repo' && repoPath
    ? `\n  <key>RemotePadRepoPath</key><string>${xmlEscape(repoPath)}</string>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>RemotePad2</string>
  <key>CFBundleDisplayName</key><string>RemotePad2</string>
  <key>CFBundleIdentifier</key><string>${xmlEscape(appLabel)}</string>
  <key>CFBundleVersion</key><string>${xmlEscape(version)}</string>
  <key>CFBundleShortVersionString</key><string>${xmlEscape(version)}</string>
  <key>CFBundleExecutable</key><string>RemotePad2</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>RemotePadMode</key><string>${xmlEscape(mode)}</string>${repoKey}
  <key>RemotePadGitHubRepo</key><string>${xmlEscape(githubRepo)}</string>
  <key>RemotePadReleaseTag</key><string>${xmlEscape(releaseTag)}</string>
  <key>RemotePadPath</key><string>${xmlEscape(envPath)}</string>
  <key>RemotePadPort</key><string>${xmlEscape(String(port))}</string>
  <key>RemotePadLane</key><string>${xmlEscape(lane)}</string>
</dict></plist>
`;
}

export function renderLoginAgentPlist({ executablePath, logDir }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${xmlEscape(appLabel)}</string>
  <key>ProgramArguments</key><array><string>${xmlEscape(executablePath)}</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
  <key>StandardOutPath</key><string>${xmlEscape(path.join(logDir, 'menubar.log'))}</string>
  <key>StandardErrorPath</key><string>${xmlEscape(path.join(logDir, 'menubar-error.log'))}</string>
</dict></plist>
`;
}

async function main() {
  if (process.platform !== 'darwin') {
    throw new Error('The RemotePad2 menu bar app is only supported on macOS.');
  }
  const command = process.argv[2] || 'install';
  const home = os.homedir();
  const appBundle = path.join(home, 'Applications', 'RemotePad2.app');
  const contentsDir = path.join(appBundle, 'Contents');
  const macosDir = path.join(contentsDir, 'MacOS');
  const binary = path.join(macosDir, 'RemotePad2');
  const launchAgent = path.join(home, 'Library', 'LaunchAgents', `${appLabel}.plist`);
  const logDir = path.join(home, '.remotepad2', 'run');
  const domain = `gui/${process.getuid()}`;
  const job = `${domain}/${appLabel}`;

  const loaded = async () => {
    try { await run('launchctl', ['print', job]); return true; } catch { return false; }
  };

  const unload = async () => {
    if (!await loaded()) return;
    try { await run('launchctl', ['bootout', job]); } catch {}
    for (let n = 0; n < 100; n++) {
      if (!await loaded()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('launchd has not finished unloading the menu bar app.');
  };

  if (command === 'install') {
    try {
      await run('swiftc', ['--version']);
    } catch {
      throw new Error('swiftc is required to build the menu bar app. Install Xcode Command Line Tools with: xcode-select --install');
    }

    await unload();
    try { await run('pkill', ['-x', 'RemotePad2']); } catch {}

    await mkdir(macosDir, { recursive: true });
    await mkdir(path.dirname(launchAgent), { recursive: true });
    await mkdir(logDir, { recursive: true, mode: 0o700 });

    const source = path.join(root, 'apps', 'macos', 'MenuBar.swift');
    await run('swiftc', ['-O', '-framework', 'AppKit', source, '-o', binary], { timeout: 60000 });

    const envPath = [
      path.dirname(process.execPath),
      path.join(home, '.local/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ].join(':');

    const infoPlist = path.join(contentsDir, 'Info.plist');
    await writeFile(infoPlist, renderInfoPlist({ repoPath: root, envPath }), { mode: 0o644 });
    await run('plutil', ['-lint', infoPlist]);

    await writeFile(launchAgent, renderLoginAgentPlist({ executablePath: binary, logDir }), { mode: 0o600 });
    await run('plutil', ['-lint', launchAgent]);
    await run('launchctl', ['bootstrap', domain, launchAgent]);

    const servicePlist = path.join(home, 'Library', 'LaunchAgents', 'cc.remotepad2.dev.plist');
    if (!existsSync(servicePlist)) {
      await run(process.execPath, [path.join(root, 'scripts', 'service.mjs'), 'install'], { cwd: root });
    }

    console.log(`Installed menu bar app: ${appBundle}`);
    console.log('The RemotePad2 icon is now running in your macOS menu bar and will start at login.');
  } else if (command === 'uninstall') {
    await unload();
    try { await run('pkill', ['-x', 'RemotePad2']); } catch {}
    await rm(launchAgent, { force: true });
    await rm(appBundle, { recursive: true, force: true });
    console.log('Removed RemotePad2 menu bar app. Background service and shells were left untouched.');
  } else if (command === 'open') {
    await run('open', [appBundle]);
  } else {
    throw new Error('Usage: pnpm macos install|uninstall|open');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
