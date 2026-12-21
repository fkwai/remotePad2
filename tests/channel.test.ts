import { tempRoot } from './temp.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import Fastify from '../apps/server/node_modules/fastify/fastify.js';
import websocket from '../apps/server/node_modules/@fastify/websocket/index.js';
import WebSocket from '../apps/server/node_modules/ws/index.js';
import { EventBus } from '../apps/server/src/events.ts';
import { registerFiles } from '../apps/server/src/files.ts';
import { registerTerminal } from '../apps/server/src/terminal.ts';
import type { ChannelEvent } from '@remotepad2/protocol';

test('/ws/channel pushes session lifecycle, bell activity, and fs.changed without polling', async () => {
  const root = await mkdtemp(path.join(tempRoot, 'rp2-channel-'));
  const app = Fastify();
  await app.register(websocket);
  const events = new EventBus();
  const terminals = await registerTerminal(app, events);
  await registerFiles(app, events);
  events.register(app, { sessions: () => terminals.list(), history: () => [] });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws/channel`, { origin: baseUrl });
  const received: ChannelEvent[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (raw) => {
    received.push(JSON.parse(String(raw)));
    for (const wake of waiters.splice(0)) wake();
  });
  const waitFor = async (predicate: (ev: ChannelEvent) => boolean) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const hit = received.find(predicate);
      if (hit) return hit;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
        waiters.push(() => { clearTimeout(timer); resolve(); });
      });
    }
    throw new Error('Timed out waiting for channel event. Received: ' + JSON.stringify(received));
  };

  try {
    await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    const snapshot = await waitFor((ev) => ev.type === 'sessions.snapshot');
    assert.equal(snapshot.type, 'sessions.snapshot');

    const created = await fetch(baseUrl + '/api/files', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ directory: root, name: 'pushed.txt', kind: 'file' }),
    });
    assert.equal(created.status, 201);
    const fsEvent = await waitFor((ev) => ev.type === 'fs.changed' && ev.directory === root);
    assert.equal(fsEvent.type, 'fs.changed');

    const sessionRes = await fetch(baseUrl + '/api/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ agent: 'custom', cwd: root, command: '/bin/sh -c "printf \\"hi\\\\a\\"; sleep 0.2"' }),
    });
    assert.equal(sessionRes.status, 200);
    const info = await sessionRes.json();
    await waitFor((ev) => ev.type === 'sessions.upsert' && ev.session.id === info.id);
    const bell = await waitFor((ev) => ev.type === 'session.activity' && ev.id === info.id && ev.bell === true);
    assert.equal(bell.type, 'session.activity');

    const del = await fetch(baseUrl + '/api/sessions/' + encodeURIComponent(info.id), { method: 'DELETE' });
    assert.equal(del.status, 200);
    const removed = await waitFor((ev) => ev.type === 'sessions.removed' && ev.id === info.id);
    assert.equal(removed.type, 'sessions.removed');
  } finally {
    ws.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
