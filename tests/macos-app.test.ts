import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderInfoPlist, renderLoginAgentPlist, xmlEscape } from '../scripts/macos-app.mjs';
import { renderSystemdUnit } from '../scripts/service.mjs';

test('macOS menu bar plist renderers escape XML and configure LSUIElement', () => {
  assert.equal(xmlEscape('a&b<c>"d"'), 'a&amp;b&lt;c&gt;&quot;d&quot;');
  const info = renderInfoPlist({
    repoPath: '/Users/test/git/remotePad&2',
    envPath: '/opt/homebrew/bin:/usr/bin',
    port: 6020,
    lane: 'dev',
    version: '0.1.0',
  });
  assert.match(info, /<key>LSUIElement<\/key><true\/>/);
  assert.match(info, /<key>RemotePadRepoPath<\/key><string>\/Users\/test\/git\/remotePad&amp;2<\/string>/);
  assert.match(info, /<key>RemotePadPort<\/key><string>6020<\/string>/);

  const agent = renderLoginAgentPlist({
    executablePath: '/Users/test/Applications/RemotePad2.app/Contents/MacOS/RemotePad2',
    logDir: '/Users/test/.remotepad2/run',
  });
  assert.match(agent, /<key>Label<\/key><string>cc\.remotepad2\.menubar<\/string>/);
  assert.match(agent, /<key>RunAtLoad<\/key><true\/>/);
  assert.match(agent, /<key>KeepAlive<\/key><false\/>/);

  const standalone = renderInfoPlist({
    mode: 'standalone',
    githubRepo: 'fkwai/remotePad2',
    releaseTag: 'dev-macos',
    envPath: '/opt/homebrew/bin:/usr/bin',
  });
  assert.match(standalone, /<key>RemotePadMode<\/key><string>standalone<\/string>/);
  assert.doesNotMatch(standalone, /RemotePadRepoPath/);
  assert.match(standalone, /<key>RemotePadReleaseTag<\/key><string>dev-macos<\/string>/);
});

test('Linux systemd user unit renders WorkingDirectory, ExecStart and environment cleanly', () => {
  const unit = renderSystemdUnit({
    node: '/usr/bin/node',
    root: '/home/kuai/.remotepad2/app/current',
    home: '/home/kuai',
    envPath: '/usr/bin:/bin',
    logs: '/home/kuai/.remotepad2/run',
  });
  assert.match(unit, /WorkingDirectory=\/home\/kuai\/\.remotepad2\/app\/current\/apps\/server/);
  assert.match(unit, /ExecStart="\/usr\/bin\/node" --import tsx src\/service\.ts/);
  assert.match(unit, /Environment="HOME=\/home\/kuai"/);
  assert.match(unit, /WantedBy=default\.target/);
});
