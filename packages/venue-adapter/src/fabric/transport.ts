/**
 * External: TRANSPORT PORTS — the seam that makes a venue adapter testable.
 *
 * An adapter that calls `fetch` and `new WebSocket` directly can only be tested
 * against the real venue. That sounds rigorous and is the opposite: the cases
 * worth testing are the ones a healthy venue never produces on demand — a
 * dropped depth update, a 429 with a Retry-After, a socket that closes
 * mid-stream, a payload that starts arriving as JSON numbers. You cannot ask
 * Binance to drop a sequence for you.
 *
 * So the venue is behind two tiny interfaces, and the tests drive them. The real
 * implementations are at the bottom of this file and are the only place in the
 * fabric that touches the network.
 *
 * `webSocketStreamPort` uses the platform's global `WebSocket` (Node 22+) rather
 * than pulling in a client library. Doctrine 5, and one fewer package in the
 * money path. On a runtime without it, the factory throws with the actual
 * requirement named — it does NOT fall back to polling, because a polled book is
 * exactly the thing §27 is built to avoid and a silent downgrade to it would be
 * invisible in every metric we have.
 *
 * STRING FRAMES — a heartbeat is not JSON. Some venues (OKX) heartbeat with the
 * raw text `ping` and reply `pong`. `JSON.stringify('ping')` is the six-character
 * `"ping"`, which the venue does not recognise, and `JSON.parse('pong')` throws.
 * A `string` therefore goes out as-is, and a non-JSON inbound frame is yielded
 * as the raw text.
 */

export interface HttpResponse {
  readonly status: number;
  readonly body: unknown;
  header(name: string): string | null;
}

export interface HttpRequestInit {
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly jsonBody?: unknown;
}

export interface HttpPort {
  get(url: string, init?: HttpRequestInit): Promise<HttpResponse>;
  post?(url: string, init?: HttpRequestInit): Promise<HttpResponse>;
  delete?(url: string, init?: HttpRequestInit): Promise<HttpResponse>;
}

export interface StreamHandle {
  readonly messages: AsyncIterable<unknown>;
  send?(payload: unknown): Promise<void>;
  close(): Promise<void>;
}

export interface StreamPort {
  open(url: string): Promise<StreamHandle>;
}

export class AsyncFrameQueue<T> {
  readonly #buffer: T[] = [];
  readonly #waiting: ((result: IteratorResult<T>) => void)[] = [];
  readonly #capacity: number;
  #closed = false;
  #error: Error | null = null;

  constructor(capacity = 4_096) {
    this.#capacity = capacity;
  }

  push(value: T): void {
    if (this.#closed) return;
    const waiter = this.#waiting.shift();
    if (waiter) {
      waiter({ value, done: false });
      return;
    }
    if (this.#buffer.length >= this.#capacity) {
      this.fail(
        new Error(
          `stream backlog exceeded ${this.#capacity} frames — the consumer cannot keep up. ` +
            'Failing rather than dropping frames: a silently dropped frame is a sequence gap ' +
            'that would be blamed on the venue.',
        ),
      );
      return;
    }
    this.#buffer.push(value);
  }

  fail(error: Error): void {
    if (this.#closed) return;
    this.#error = error;
    this.close();
  }

  close(): void {
    this.#closed = true;
    while (this.#waiting.length > 0) {
      this.#waiting.shift()?.({ value: undefined as never, done: true });
    }
  }

  get closed(): boolean {
    return this.#closed;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<T> {
    for (;;) {
      if (this.#buffer.length > 0) {
        yield this.#buffer.shift() as T;
        continue;
      }
      if (this.#closed) {
        if (this.#error) throw this.#error;
        return;
      }
      const next = await new Promise<IteratorResult<T>>((resolve) => this.#waiting.push(resolve));
      if (next.done) {
        if (this.#error) throw this.#error;
        return;
      }
      yield next.value;
    }
  }
}

export function fetchHttpPort(): HttpPort {
  async function send(method: string, url: string, init?: HttpRequestInit): Promise<HttpResponse> {
    const headers: Record<string, string> = init?.headers ? { ...init.headers } : {};
    let body: string | undefined;
    if (init?.jsonBody !== undefined) {
      headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
      body = JSON.stringify(init.jsonBody);
    }
    const response = await fetch(url, { method, headers, body, signal: init?.signal });
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
    return {
      status: response.status,
      body: parsed,
      header: (name) => response.headers.get(name),
    };
  }

  return {
    get: (url, init) => send('GET', url, init),
    post: (url, init) => send('POST', url, init),
    delete: (url, init) => send('DELETE', url, init),
  };
}

/** External: The real WS port. Requires a runtime with a global `WebSocket` (Node 22+). */
export function webSocketStreamPort(capacity = 4_096): StreamPort {
  return {
    async open(url) {
      const Ctor = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
      if (!Ctor) {
        throw new Error(
          'no global WebSocket in this runtime (Node 22+ required). ' +
            'The fabric will NOT fall back to polling a book — a polled book has an invisible age ' +
            'and no sequence numbers to gap-check (§27).',
        );
      }

      const queue = new AsyncFrameQueue<unknown>(capacity);
      const socket = new Ctor(url);

      socket.onmessage = (event: MessageEvent) => {
        const text = String(event.data);
        try {
          queue.push(JSON.parse(text));
        } catch {
          queue.push(text);
        }
      };
      socket.onerror = () => queue.fail(new Error(`websocket error on ${url}`));
      socket.onclose = () => queue.close();

      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve();
        socket.onclose = () => {
          queue.close();
          reject(new Error(`websocket to ${url} closed before it opened`));
        };
      });
      socket.onclose = () => queue.close();

      return {
        messages: queue,
        async send(payload: unknown) {
          socket.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
        },
        async close() {
          queue.close();
          socket.close();
        },
      };
    },
  };
}
