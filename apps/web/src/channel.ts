import type { ChannelEvent } from '@remotepad2/protocol';
import { sshTarget, workspaceSocket } from './connection';

export class EventChannel {
  private socket?: WebSocket;
  private listeners = new Set<(event: ChannelEvent) => void>();
  private stateListeners = new Set<(connected: boolean) => void>();
  private retryTimer?: number;
  private retryDelay = 500;
  private started = false;
  private connected = false;

  constructor(private local: boolean) {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.started && !this.connected) this.reconnectNow();
    });
    window.addEventListener('online', () => {
      if (this.started && !this.connected) this.reconnectNow();
    });
  }

  get isConnected() {
    return this.connected;
  }

  start() {
    if (this.started) {
      if (!this.connected) this.reconnectNow();
      return;
    }
    this.started = true;
    this.connect();
  }

  on(listener: (event: ChannelEvent) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  onState(listener: (connected: boolean) => void) {
    this.stateListeners.add(listener);
    return () => { this.stateListeners.delete(listener); };
  }

  reconnectNow() {
    clearTimeout(this.retryTimer);
    this.retryDelay = 500;
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;
    this.connect();
  }

  private setConnected(value: boolean) {
    if (this.connected === value) return;
    this.connected = value;
    for (const listener of this.stateListeners) listener(value);
  }

  private connect() {
    if (!this.started) return;
    clearTimeout(this.retryTimer);
    const socket = new WebSocket(workspaceSocket('/ws/channel', this.local));
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.retryDelay = 500;
      this.setConnected(true);
    };
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      try {
        const event = JSON.parse(String(data)) as ChannelEvent;
        for (const listener of this.listeners) listener(event);
      } catch { /* Ignore malformed frames. */ }
    };
    socket.onclose = ({ code }) => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.setConnected(false);
      if (code === 1008) return;
      const delay = this.retryDelay;
      this.retryDelay = Math.min(5000, this.retryDelay * 2);
      this.retryTimer = window.setTimeout(() => this.connect(), delay);
    };
    socket.onerror = () => {
      socket.close();
    };
  }
}

export const localChannel = new EventChannel(true);
export const workspaceChannel = sshTarget ? new EventChannel(false) : localChannel;
