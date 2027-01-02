export interface SocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}
export type OpenSocket = (url: string) => SocketLike;
type Heard = Record<'onopen' | 'onmessage' | 'onerror' | 'onclose', unknown>;
/** A browser keeps a socket, and all that its listeners reach, until nobody listens any more. */
const unhear = (one: Heard): void => void (one.onopen = one.onmessage = one.onerror = one.onclose = null);
const openWebSocket: OpenSocket = (url) => {
  const ws = new WebSocket(url);
  const socket: SocketLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => ws.send(data),
    close: () => {
      unhear(ws);
      ws.close();
    },
  };
  ws.onopen = (event) => socket.onopen?.(event);
  ws.onmessage = (event) => socket.onmessage?.(event);
  ws.onerror = (event) => socket.onerror?.(event);
  ws.onclose = (event) => {
    unhear(ws);
    socket.onclose?.(event);
  };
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
    lost = 0,
    connections = 0;
  const schedule = () => {
    // All pages lost the line in the same moment. Whoever spreads the first try spreads the later ones too: else they knock together until it is back.
    const early = firstRetry && lost > 1 ? Math.floor((Math.random() * retryMs) / 2) : 0;
    const delay = quick && firstRetry ? firstRetry() : retryMs - early;
    lost = quick ? 1 : lost + 1;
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
      const counts = current();
      unhear(mine);
      if (socket === mine) socket = null;
      if (!counts) return;
      // A greeting followed by an immediate close must not start a tight retry loop.
      if (openedAt !== undefined && Date.now() - openedAt >= retryMs) quick = true;
      started.reconnecting();
      if (!closed) schedule();
    };
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(retry);
    const last = socket;
    socket = null;
    if (!last) return;
    unhear(last);
    last.close();
  };
}
