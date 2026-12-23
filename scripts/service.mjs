import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const systemdQuote = (s) => '"' + String(s).replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';

export function renderSystemdUnit({ node, root, home, envPath, logs, appRoot, port, channel, runDir }) {
  const extra = [
    appRoot ? `Environment=${systemdQuote('REMOTEPAD2_APP_ROOT=' + appRoot)}` : '',
    port ? `Environment=${systemdQuote('REMOTEPAD2_GATEWAY_PORT=' + port)}` : '',
    channel ? `Environment=${systemdQuote('REMOTEPAD2_CHANNEL=' + channel)}` : '',
    runDir ? `Environment=${systemdQuote('REMOTEPAD2_RUN_DIR=' + runDir)}` : '',
  ].filter(Boolean).join('\n');
  const extraBlock = extra ? '\n' + extra : '';
  return `[Unit]
Description=RemotePad2 local gateway service
After=network.target

[Service]
Type=simple
WorkingDirectory=${path.join(root, 'apps/server')}
ExecStart=${systemdQuote(node)} --import tsx src/service.ts
Environment=${systemdQuote('HOME=' + home)}
Environment=${systemdQuote('PATH=' + envPath)}${extraBlock}
Restart=always
RestartSec=5
StandardOutput=append:${path.join(logs, 'service.log')}
StandardError=append:${path.join(logs, 'service-error.log')}

[Install]
WantedBy=default.target
`;
}

async function stopBackendAndWait(node, root, logs, channel, port, runDir) {
  await run(node, ['--import', 'tsx', 'src/lane-cli.ts', 'stop', channel], {
    cwd: path.join(root, 'apps/server'),
    env: { ...process.env, REMOTEPAD2_GATEWAY_PORT: String(port), REMOTEPAD2_RUN_DIR: runDir, REMOTEPAD2_CHANNEL: channel },
  });
  let meta = {};
  try { meta = JSON.parse(await readFile(path.join(logs, `${channel}.json`), 'utf8')); } catch {}
  if (meta.pid) {
    for (let n = 0; n < 100; n++) {
      let alive = true;
      try { process.kill(meta.pid, 0); } catch { alive = false; }
      if (!alive) break;
      if (n === 99) throw new Error('Backend has not stopped; service left stopped.');
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

async function main() {
  const root = process.env.REMOTEPAD2_APP_ROOT || fileURLToPath(new URL('../', import.meta.url));
  const home = os.homedir();
  const channel = process.env.REMOTEPAD2_CHANNEL === 'main' ? 'main' : 'dev';
  const port = Number(process.env.REMOTEPAD2_GATEWAY_PORT || 6020);
  const logs = process.env.REMOTEPAD2_RUN_DIR || path.join(home, '.remotepad2/run');
  const node = process.execPath;
  const command = process.argv[2] || 'status';

  if (process.platform === 'darwin') {
    const label = process.env.REMOTEPAD2_SERVICE_LABEL || (channel === 'main' ? 'cc.remotepad2.main' : 'cc.remotepad2.dev');
    const domain = 'gui/' + process.getuid();
    const job = domain + '/' + label;
    const plist = path.join(home, 'Library/LaunchAgents', label + '.plist');
    const loaded = async () => { try { await run('launchctl', ['print', job]); return true; } catch { return false; } };
    const unload = async () => {
      if (!await loaded()) return;
      await run('launchctl', ['bootout', job]);
      for (let n = 0; n < 100; n++) {
        if (!await loaded()) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error('launchd has not finished unloading the service.');
    };
    const load = async () => { if (!await loaded()) await run('launchctl', ['bootstrap', domain, plist]); };

    if (command === 'install') {
      await mkdir(path.dirname(plist), { recursive: true });
      await mkdir(logs, { recursive: true, mode: 0o700 });
      const envPath = [path.dirname(node), path.join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
      const args = [node, '--import', 'tsx', 'src/service.ts'];
      const extraEnv = [
        process.env.REMOTEPAD2_APP_ROOT ? `<key>REMOTEPAD2_APP_ROOT</key><string>${xml(process.env.REMOTEPAD2_APP_ROOT)}</string>` : '',
        `<key>REMOTEPAD2_GATEWAY_PORT</key><string>${xml(String(port))}</string>`,
        `<key>REMOTEPAD2_CHANNEL</key><string>${xml(channel)}</string>`,
        `<key>REMOTEPAD2_RUN_DIR</key><string>${xml(logs)}</string>`,
      ].join('');
      const doc = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array>${args.map((s) => '<string>' + xml(s) + '</string>').join('')}</array>
<key>WorkingDirectory</key><string>${xml(path.join(root, 'apps/server'))}</string>
<key>EnvironmentVariables</key><dict><key>HOME</key><string>${xml(home)}</string><key>PATH</key><string>${xml(envPath)}</string>${extraEnv}</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>${xml(path.join(logs, 'service.log'))}</string>
<key>StandardErrorPath</key><string>${xml(path.join(logs, 'service-error.log'))}</string>
</dict></plist>\n`;
      await writeFile(plist, doc, { mode: 0o600 });
      await run('plutil', ['-lint', plist]);
      await unload();
      await load();
      console.log('Installed: ' + plist);
    } else if (command === 'start') {
      await load();
    } else if (command === 'stop') {
      await unload();
      console.log('Gateway stopped; existing backend shells remain alive.');
    } else if (command === 'restart') {
      await unload();
      await load();
    } else if (command === 'restart-backend') {
      await unload();
      await stopBackendAndWait(node, root, logs, channel, port, logs);
      await load();
      console.log('Restart requested; local backend shells ended.');
    } else if (command === 'status') {
      try { console.log((await run('launchctl', ['print', job])).stdout); } catch { console.log('Service not loaded.'); }
    } else {
      throw new Error('Usage: pnpm service install|start|stop|status|restart|restart-backend');
    }
    return;
  }

  if (process.platform === 'linux') {
    const unitName = process.env.REMOTEPAD2_SERVICE_LABEL || (channel === 'main' ? 'remotepad2.service' : 'remotepad2-dev.service');
    const unitPath = path.join(home, '.config/systemd/user', unitName);
    if (command === 'install') {
      await mkdir(path.dirname(unitPath), { recursive: true });
      await mkdir(logs, { recursive: true, mode: 0o700 });
      const envPath = [path.dirname(node), path.join(home, '.local/bin'), '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
      await writeFile(unitPath, renderSystemdUnit({ node, root, home, envPath, logs, appRoot: process.env.REMOTEPAD2_APP_ROOT, port, channel, runDir: logs }), { mode: 0o600 });
      await run('systemctl', ['--user', 'daemon-reload']);
      await run('systemctl', ['--user', 'enable', '--now', unitName]);
      console.log('Installed: ' + unitPath);
    } else if (command === 'start') {
      await run('systemctl', ['--user', 'start', unitName]);
    } else if (command === 'stop') {
      await run('systemctl', ['--user', 'stop', unitName]);
      console.log('Gateway stopped; existing backend shells remain alive.');
    } else if (command === 'restart') {
      await run('systemctl', ['--user', 'restart', unitName]);
    } else if (command === 'restart-backend') {
      await run('systemctl', ['--user', 'stop', unitName]).catch(() => {});
      await stopBackendAndWait(node, root, logs, channel, port, logs);
      await run('systemctl', ['--user', 'start', unitName]);
      console.log('Restart requested; local backend shells ended.');
    } else if (command === 'status') {
      try { console.log((await run('systemctl', ['--user', 'status', '--no-pager', unitName])).stdout); }
      catch (error) { console.log(error.stdout || 'Service not running.'); }
    } else {
      throw new Error('Usage: pnpm service install|start|stop|status|restart|restart-backend');
    }
    return;
  }

  throw new Error('This service supports macOS (launchd) and Linux (systemd --user).');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
