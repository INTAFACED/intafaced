/**
 * A live feed kept in step with a room: a WebSocket that reconnects, and a clock that starts again with it. Each knows
 * no screen (garden/no-effect-in-product). Both start again whenever `restart` changes (see `useRestart` in
 * chart-binding.ts) and stop when the room goes; the handlers of the render that started them are the ones called,
 * so a room's handlers read the values that started the feed.
 *
 * - `useLiveSocket`, and `openLiveStream` for a module that keeps one socket for many rooms: the app's only live streams;
 *   no other file opens a socket (garden/no-raw-stream). Opens `url`
 *   (none while `null`); after a close it reports `reconnecting` and opens it again `retryMs` later, and a socket that
 *   cannot be opened is tried again `retryMs` later. Every event is dropped while `admit()` is false, and a message or
 *   close after the feed stopped is dropped too; an error is still reported while `admit()` holds.
 * - `useRestartingClock`: calls `start` when it starts, then `tick` every `ms`.
 */
import { useEffect, useRef } from 'react';

/** The part of a WebSocket the stream uses; a test hands in its own. */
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
  /** The socket opened; `connection` counts from 0 for each start, and `send` writes to this socket. */
  open: (connection: number, send: (data: string) => void) => void;
  message: (data: unknown) => void;
  error: () => void;
  reconnecting: () => void;
}

/** Opens `url` while it is not `null`, reconnecting `retryMs` after a close; starts again whenever `restart` changes. */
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

/**
 * The stream `useLiveSocket` keeps, for a module that keeps one socket for many rooms (the venue's live market data,
 * `features/trade/venue/live-market.ts`): opens `url` now, reconnects `retryMs` after a close, and returns the stop.
 */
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

/** Calls `start` when it starts (and whenever `restart` changes), then `tick` every `ms`. */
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
