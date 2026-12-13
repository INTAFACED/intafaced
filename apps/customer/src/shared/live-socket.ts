import { useEffect, useRef } from 'react';

export interface SocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}
export type OpenSocket = (url: string) => SocketLike;
const openWebSocket: OpenSocket = (url) => {
  const ws = new WebSocket(url);
  const socket: SocketLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => ws.send(data),
    close: () => ws.close(),
  };
  ws.onopen = (event) => socket.onopen?.(event);
  ws.onmessage = (event) => socket.onmessage?.(event);
  ws.onerror = (event) => socket.onerror?.(event);
  ws.onclose = (event) => socket.onclose?.(event);
  return socket;
};

export interface LiveSocketHandlers {
  admit: () => boolean;
  open: (connection: number, send: (data: string) => void) => void;
  message: (data: unknown) => void;
  error: () => void;
  reconnecting: () => void;
}

export function useLiveSocket(
  url: string | null,
  restart: unknown,
  handlers: LiveSocketHandlers,
  retryMs: number,
  openSocket: OpenSocket = openWebSocket,
): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  const opener = useRef(openSocket);
  opener.current = openSocket;
  useEffect(() => {
    if (url === null) return;
    return openLiveStream(url, latest.current, retryMs, (to) => opener.current(to));
  }, [url, restart, retryMs]);
}

export function openLiveStream(
  url: string,
  handlers: LiveSocketHandlers,
  retryMs: number,
  openSocket: OpenSocket = openWebSocket,
): () => void {
  const started = handlers;
  let socket: SocketLike | null = null,
    closed = false,
    retry: ReturnType<typeof setTimeout> | undefined,
    connections = 0;
  const connect = () => {
    if (closed || !started.admit()) return;
    try {
      socket = openSocket(url);
    } catch {
      retry = setTimeout(connect, retryMs);
      return;
    }
    const mine = socket;
    socket.onopen = () => {
      if (!started.admit()) return;
      started.open(connections++, (data) => mine.send(data));
    };
    socket.onmessage = (event) => {
      if (closed || !started.admit()) return;
      started.message(event.data);
    };
    socket.onerror = () => {
      if (started.admit()) started.error();
    };
    socket.onclose = () => {
      if (closed || !started.admit()) return;
      started.reconnecting();
      retry = setTimeout(connect, retryMs);
    };
  };
  connect();
  return () => {
    closed = true;
    socket?.close();
    clearTimeout(retry);
  };
}

export function useRestartingClock(clock: { start: () => void; tick: () => void }, ms: number, restart: number): void {
  const latest = useRef(clock);
  latest.current = clock;
  useEffect(() => {
    const started = latest.current;
    started.start();
    const timer = setInterval(() => started.tick(), ms);
    return () => clearInterval(timer);
  }, [ms, restart]);
}
