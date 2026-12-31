import os from 'node:os';
import { registerSearch } from './search.ts';
import { registerWindows } from './windows.ts';
import { registerVersion } from './version.ts';
import { previewKey, previewRequest } from './preview-access.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import staticFiles from '@fastify/static';
import { existsSync } from 'node:fs';
import { registerSshRoutes } from './ssh-routes.ts';
import { registerCodexApp } from './codex-app.ts';
import { registerNavigation } from './navigation.ts';
import { registerFiles } from './files.ts';
import { registerTerminal } from './terminal.ts';
import { EventBus } from './events.ts';
import { codexSessions } from './codex.ts';
import { connectedHosts, setSshEventPublisher } from './ssh.ts';

const workerSocket = process.env.REMOTEPAD2_WORKER_SOCKET;
const localSocket = process.env.REMOTEPAD2_LOCAL_SOCKET;
const gatewayPort = Number(process.env.REMOTEPAD2_GATEWAY_PORT || 6020);
const app = Fastify({ logger: true });
const port = Number(process.env.REMOTEPAD2_PORT || 6020);
await app.register(websocket);
app.addHook('onRequest', async (request, reply) => {
  if (workerSocket) return;
  const publicPort = localSocket ? gatewayPort : port;
  if (previewRequest(request) && [`127.0.0.1:${publicPort}`, `localhost:${publicPort}`].includes(request.headers.host || '')) return;
  const origin = request.headers.origin;
  const allowed = new Set([`http://127.0.0.1:${publicPort}`, `http://localhost:${publicPort}`,
    'http://127.0.0.1:6021', 'http://localhost:6021']);
  const isStaticAsset = (request.method === 'GET' || request.method === 'HEAD') && request.url.startsWith('/assets/');
  if (isStaticAsset && allowed.has(`http://${request.headers.host}`)) return;
  const site = request.headers['sec-fetch-site'];
  if (!allowed.has(`http://${request.headers.host}`) || (origin && !allowed.has(origin)) || site === 'cross-site') {
    return reply.code(403).send({ error: 'Open RemotePad2 from its local address.' });
  }
});
app.get('/api/preview-key', async () => ({ key: previewKey }));
if (!workerSocket) { registerVersion(app); registerWindows(app); }
app.get('/api/health', async () => ({ ok: true, hostname: os.hostname(), pid: process.pid, channel: process.env.REMOTEPAD2_CHANNEL || null }));
const events = new EventBus();
const terminals = await registerTerminal(app, events);
await registerCodexApp(app);
await registerFiles(app, events);
registerSearch(app);
await registerNavigation(app);
if (!workerSocket) {
  setSshEventPublisher((event) => events.publish(event));
  await registerSshRoutes(app, os.homedir(), terminals);
}
events.register(app, {
  sessions: () => terminals.list(),
  history: () => codexSessions(),
  ...(workerSocket ? {} : { connectedHosts }),
});
const web = process.env.REMOTEPAD2_APP_ROOT
  ? path.join(process.env.REMOTEPAD2_APP_ROOT, 'apps/web/dist')
  : fileURLToPath(new URL('../../web/dist/', import.meta.url));
if (!workerSocket && existsSync(path.join(web, 'index.html'))) await app.register(staticFiles, {
  root: web,
  setHeaders(res, filePath) {
    if (/\.(woff2?|ttf)$/i.test(filePath)) res.setHeader('Access-Control-Allow-Origin', '*');
  },
});
if (workerSocket) {
  const { unlink } = await import('node:fs/promises');
  await unlink(workerSocket).catch(() => {});
  await app.listen({ path: workerSocket });
} else if (localSocket) {
  await app.listen({ path: localSocket });
} else await app.listen({ host: '127.0.0.1', port });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void app.close().then(() => process.exit(0)); });
}
