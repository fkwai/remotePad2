import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));

export const xmlEscape = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export function appDefaults(channel = 'dev') {
  if (channel === 'main') {
    return {
      appName: 'RemotePad2',
      executableName: 'RemotePad2',
      bundleId: 'cc.remotepad2.app',
      agentLabel: 'cc.remotepad2.main.menubar',
      serviceLabel: 'cc.remotepad2.main',
      port: 6020,
      appDir: '~/.remotepad2/app',
      runDir: '~/.remotepad2/run',
      releaseTag: 'latest',
    };
  }
  return {
    appName: 'RemotePad2 Dev',
    executableName: 'RemotePad2Dev',
    bundleId: 'cc.remotepad2.dev.app',
    agentLabel: 'cc.remotepad2.dev.menubar',
    serviceLabel: 'cc.remotepad2.dev',
    port: 6022,
    appDir: '~/.remotepad2-dev/app',
    runDir: '~/.remotepad2-dev/run',
    releaseTag: 'dev-macos',
  };
}

export function renderInfoPlist({
  mode = 'repo',
  channel = 'dev',
  appName,
  executableName,
  bundleId,
  repoPath = '',
  githubRepo = 'fkwai/remotePad2',
  releaseTag,
  envPath,
  port,
  appDir,
  runDir,
  serviceLabel,
  version = '0.1.0',
}) {
  const defaults = appDefaults(channel);
  const name = appName || defaults.appName;
  const exec = executableName || defaults.executableName;
  const bid = bundleId || defaults.bundleId;
  const tag = releaseTag || defaults.releaseTag;
  const resolvedPort = port ?? defaults.port;
  const resolvedAppDir = appDir || defaults.appDir;
  const resolvedRunDir = runDir || defaults.runDir;
  const resolvedServiceLabel = serviceLabel || defaults.serviceLabel;
  const repoKey = mode === 'repo' && repoPath
    ? `\n  <key>RemotePadRepoPath</key><string>${xmlEscape(repoPath)}</string>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>${xmlEscape(name)}</string>
  <key>CFBundleDisplayName</key><string>${xmlEscape(name)}</string>
  <key>CFBundleIdentifier</key><string>${xmlEscape(bid)}</string>
  <key>CFBundleVersion</key><string>${xmlEscape(version)}</string>
  <key>CFBundleShortVersionString</key><string>${xmlEscape(version)}</string>
  <key>CFBundleExecutable</key><string>${xmlEscape(exec)}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>RemotePadAppName</key><string>${xmlEscape(name)}</string>
  <key>RemotePadMode</key><string>${xmlEscape(mode)}</string>${repoKey}
  <key>RemotePadChannel</key><string>${xmlEscape(channel)}</string>
  <key>RemotePadGitHubRepo</key><string>${xmlEscape(githubRepo)}</string>
  <key>RemotePadReleaseTag</key><string>${xmlEscape(tag)}</string>
  <key>RemotePadPath</key><string>${xmlEscape(envPath)}</string>
  <key>RemotePadPort</key><string>${xmlEscape(String(resolvedPort))}</string>
  <key>RemotePadAppDir</key><string>${xmlEscape(resolvedAppDir)}</string>
  <key>RemotePadRunDir</key><string>${xmlEscape(resolvedRunDir)}</string>
  <key>RemotePadServiceLabel</key><string>${xmlEscape(resolvedServiceLabel)}</string>
</dict></plist>
`;
}

export function renderLoginAgentPlist({ label = 'cc.remotepad2.dev.menubar', executablePath, logDir }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${xmlEscape(label)}</string>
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
  const channel = process.env.REMOTEPAD2_CHANNEL === 'main' ? 'main' : 'dev';
  const defaults = appDefaults(channel);
  const home = os.homedir();
  const appBundle = path.join(home, 'Applications', `${defaults.appName}.app`);
  const contentsDir = path.join(appBundle, 'Contents');
  const macosDir = path.join(contentsDir, 'MacOS');
  const binary = path.join(macosDir, defaults.executableName);
  const launchAgent = path.join(home, 'Library', 'LaunchAgents', `${defaults.agentLabel}.plist`);
  const logDir = defaults.runDir.replace(/^~(?=\/|$)/, home);
  const domain = `gui/${process.getuid()}`;
  const job = `${domain}/${defaults.agentLabel}`;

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
    try { await run('pkill', ['-x', defaults.executableName]); } catch {}
    if (channel === 'dev') {
      const legacyPlist = path.join(home, 'Library', 'LaunchAgents', 'cc.remotepad2.menubar.plist');
      if (existsSync(legacyPlist)) {
        try { await run('launchctl', ['bootout', `${domain}/cc.remotepad2.menubar`]); } catch {}
        await rm(legacyPlist, { force: true });
      }
    }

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
    await writeFile(infoPlist, renderInfoPlist({ channel, repoPath: root, envPath }), { mode: 0o644 });
    await run('plutil', ['-lint', infoPlist]);

    await writeFile(launchAgent, renderLoginAgentPlist({ label: defaults.agentLabel, executablePath: binary, logDir }), { mode: 0o600 });
    await run('plutil', ['-lint', launchAgent]);
    await run('launchctl', ['bootstrap', domain, launchAgent]);

    const servicePlist = path.join(home, 'Library', 'LaunchAgents', `${defaults.serviceLabel}.plist`);
    if (!existsSync(servicePlist)) {
      await run(process.execPath, [path.join(root, 'scripts', 'service.mjs'), 'install'], {
        cwd: root,
        env: {
          ...process.env,
          REMOTEPAD2_CHANNEL: channel,
          REMOTEPAD2_GATEWAY_PORT: String(defaults.port),
          REMOTEPAD2_RUN_DIR: logDir,
          REMOTEPAD2_SERVICE_LABEL: defaults.serviceLabel,
        },
      });
    }

    console.log(`Installed menu bar app: ${appBundle}`);
    console.log(`The ${defaults.appName} icon is now running in your macOS menu bar (port ${defaults.port}) and will start at login.`);
  } else if (command === 'uninstall') {
    await unload();
    try { await run('pkill', ['-x', defaults.executableName]); } catch {}
    if (channel === 'dev') {
      const legacyPlist = path.join(home, 'Library', 'LaunchAgents', 'cc.remotepad2.menubar.plist');
      if (existsSync(legacyPlist)) {
        try { await run('launchctl', ['bootout', `${domain}/cc.remotepad2.menubar`]); } catch {}
        await rm(legacyPlist, { force: true });
      }
    }
    await rm(launchAgent, { force: true });
    await rm(appBundle, { recursive: true, force: true });
    console.log(`Removed ${defaults.appName} menu bar app. Background service and shells were left untouched.`);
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
