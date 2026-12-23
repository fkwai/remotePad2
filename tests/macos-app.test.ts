import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderInfoPlist, renderLoginAgentPlist, xmlEscape } from '../scripts/macos-app.mjs';
import { renderSystemdUnit } from '../scripts/service.mjs';

test('macOS menu bar plist renderers support independent Release and Dev apps', () => {
  assert.equal(xmlEscape('a&b<c>"d"'), 'a&amp;b&lt;c&gt;&quot;d&quot;');

  const devRepo = renderInfoPlist({
    channel: 'dev',
    repoPath: '/Users/test/git/remotePad&2',
    envPath: '/opt/homebrew/bin:/usr/bin',
    version: '0.1.0',
  });
  assert.match(devRepo, /<key>LSUIElement<\/key><true\/>/);
  assert.match(devRepo, /<key>CFBundleName<\/key><string>RemotePad2 Dev<\/string>/);
  assert.match(devRepo, /<key>CFBundleIdentifier<\/key><string>cc\.remotepad2\.dev\.app<\/string>/);
  assert.match(devRepo, /<key>CFBundleExecutable<\/key><string>RemotePad2Dev<\/string>/);
  assert.match(devRepo, /<key>RemotePadRepoPath<\/key><string>\/Users\/test\/git\/remotePad&amp;2<\/string>/);
  assert.match(devRepo, /<key>RemotePadPort<\/key><string>6022<\/string>/);
  assert.match(devRepo, /<key>RemotePadAppDir<\/key><string>~\/\.remotepad2-dev\/app<\/string>/);
  assert.match(devRepo, /<key>RemotePadRunDir<\/key><string>~\/\.remotepad2-dev\/run<\/string>/);
  assert.match(devRepo, /<key>RemotePadServiceLabel<\/key><string>cc\.remotepad2\.dev<\/string>/);

  const releaseStandalone = renderInfoPlist({
    mode: 'standalone',
    channel: 'main',
    githubRepo: 'fkwai/remotePad2',
    envPath: '/opt/homebrew/bin:/usr/bin',
  });
  assert.match(releaseStandalone, /<key>RemotePadMode<\/key><string>standalone<\/string>/);
  assert.doesNotMatch(releaseStandalone, /RemotePadRepoPath/);
  assert.match(releaseStandalone, /<key>CFBundleName<\/key><string>RemotePad2<\/string>/);
  assert.match(releaseStandalone, /<key>CFBundleIdentifier<\/key><string>cc\.remotepad2\.app<\/string>/);
  assert.match(releaseStandalone, /<key>RemotePadPort<\/key><string>6020<\/string>/);
  assert.match(releaseStandalone, /<key>RemotePadReleaseTag<\/key><string>latest<\/string>/);
  assert.match(releaseStandalone, /<key>RemotePadAppDir<\/key><string>~\/\.remotepad2\/app<\/string>/);
  assert.match(releaseStandalone, /<key>RemotePadServiceLabel<\/key><string>cc\.remotepad2\.main<\/string>/);

  const agent = renderLoginAgentPlist({
    label: 'cc.remotepad2.dev.menubar',
    executablePath: '/Users/test/Applications/RemotePad2 Dev.app/Contents/MacOS/RemotePad2Dev',
    logDir: '/Users/test/.remotepad2-dev/run',
  });
  assert.match(agent, /<key>Label<\/key><string>cc\.remotepad2\.dev\.menubar<\/string>/);
  assert.match(agent, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(agent, /<key>KeepAlive<\/key><false\/>/);
});

test('Linux systemd user unit renders WorkingDirectory, ExecStart and channel environment cleanly', () => {
  const unit = renderSystemdUnit({
    node: '/usr/bin/node',
    root: '/home/kuai/.remotepad2-dev/app/current',
    home: '/home/kuai',
    envPath: '/usr/bin:/bin',
    logs: '/home/kuai/.remotepad2-dev/run',
    runDir: '/home/kuai/.remotepad2-dev/run',
    channel: 'dev',
    port: '6022',
  });
  assert.match(unit, /WorkingDirectory=\/home\/kuai\/\.remotepad2-dev\/app\/current\/apps\/server/);
  assert.match(unit, /ExecStart="\/usr\/bin\/node" --import tsx src\/service\.ts/);
  assert.match(unit, /Environment="HOME=\/home\/kuai"/);
  assert.match(unit, /Environment="REMOTEPAD2_CHANNEL=dev"/);
  assert.match(unit, /Environment="REMOTEPAD2_GATEWAY_PORT=6022"/);
  assert.match(unit, /Environment="REMOTEPAD2_RUN_DIR=\/home\/kuai\/\.remotepad2-dev\/run"/);
  assert.match(unit, /WantedBy=default\.target/);
});
