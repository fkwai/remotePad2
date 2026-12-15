import os from 'node:os';
import path from 'node:path';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { ChannelEvent, CodexSession, SessionInfo } from '@remotepad2/protocol';

export interface EventProviders {
  sessions: () => SessionInfo[];
  history: () => CodexSession[];
  connectedHosts?: () => string[];
}

export class EventBus {
  private clients = new Set<WebSocket>();
  private codexWatcher?: FSWatcher;
  private historyTimer?: NodeJS.Timeout;
  private lastHistory = '';

  publish(event: ChannelEvent) {
    if (!this.clients.size) return;
    const payload = JSON.stringify(event);
    for (const socket of this.clients) {
      if (socket.readyState !== 1) continue;
      if (socket.bufferedAmount > 2 * 1024 * 1024) {
        socket.close(1013, 'Viewer too slow');
        continue;
      }
      socket.send(payload);
    }
  }

  private sendOne(socket: WebSocket, event: ChannelEvent) {
    if (socket.readyState !== 1) return;
    socket.send(JSON.stringify(event));
  }

  register(app: FastifyInstance, providers: EventProviders) {
    const pushHistory = () => {
      try {
        const sessions = providers.history();
        const serialized = JSON.stringify(sessions);
        if (serialized === this.lastHistory) return;
        this.lastHistory = serialized;
        this.publish({ type: 'history.updated', sessions });
      } catch { /* Codex history is optional. */ }
    };

    const startWatch = () => {
      if (this.codexWatcher) return;
      const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
      if (!existsSync(home)) return;
      try {
        this.codexWatcher = watch(home, () => {
          clearTimeout(this.historyTimer);
          this.historyTimer = setTimeout(pushHistory, 400);
          this.historyTimer.unref();
        });
        this.codexWatcher.on('error', () => {
          this.codexWatcher?.close();
          this.codexWatcher = undefined;
        });
      } catch { /* Ignore unsupported watch platforms. */ }
    };

    const ping = setInterval(() => {
      for (const socket of this.clients) {
        if (socket.readyState === 1) socket.ping();
      }
    }, 15000);
    ping.unref();

    app.addHook('onClose', async () => {
      clearInterval(ping);
      clearTimeout(this.historyTimer);
      this.codexWatcher?.close();
      this.codexWatcher = undefined;
      for (const socket of this.clients) socket.close(1001, 'Server closing');
      this.clients.clear();
    });

    app.get('/ws/channel', { websocket: true }, (socket, req) => {
      if (!req.headers.origin && !process.env.REMOTEPAD2_WORKER_SOCKET) {
        socket.close(1008, 'Browser origin required');
        return;
      }
      this.clients.add(socket);
      startWatch();
      this.sendOne(socket, { type: 'sessions.snapshot', sessions: providers.sessions() });
      try {
        const sessions = providers.history();
        this.lastHistory = JSON.stringify(sessions);
        this.sendOne(socket, { type: 'history.updated', sessions });
      } catch { /* Codex history is optional. */ }
      if (providers.connectedHosts) {
        this.sendOne(socket, { type: 'ssh.hosts', connected: providers.connectedHosts() });
      }
      socket.on('close', () => this.clients.delete(socket));
      socket.on('error', () => socket.close());
    });
  }
}
