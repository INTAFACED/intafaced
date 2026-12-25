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

export function openLiveStream(
  url: string,
  handlers: LiveSocketHandlers,
  retryMs: number,
  openSocket: OpenSocket = openWebSocket,
  firstRetry?: () => number,
): () => void {
  const started = handlers;
  let socket: SocketLike | null = null,
    closed = false,
    retry: ReturnType<typeof setTimeout> | undefined,
    quick = true,
    connections = 0;
  const schedule = () => {
    const delay = quick && firstRetry ? firstRetry() : retryMs;
    quick = false;
    retry = setTimeout(connect, delay);
  };
  const connect = () => {
    if (closed || !started.admit()) return;
    try {
      socket = openSocket(url);
    } catch {
      schedule();
      return;
    }
    const mine = socket;
    let openedAt: number | undefined;
    const current = () => !closed && socket === mine && started.admit();
    socket.onopen = () => {
      if (!current()) return;
      openedAt = Date.now();
      started.open(connections++, (data) => mine.send(data));
    };
    socket.onmessage = (event) => {
      if (!current()) return;
      started.message(event.data);
    };
    socket.onerror = () => {
      if (current()) started.error();
    };
    socket.onclose = () => {
      if (!current()) return;
      socket = null;
      // A greeting followed by an immediate close must not start a tight retry loop.
      if (openedAt !== undefined && Date.now() - openedAt >= retryMs) quick = true;
      started.reconnecting();
      if (!closed) schedule();
    };
  };
  connect();
  return () => {
    closed = true;
    socket?.close();
    clearTimeout(retry);
  };
}
