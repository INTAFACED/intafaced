/**
 * Server-sent events, read and written in one place: a book pushed from the TEST venue to svc-trade, and from
 * svc-trade to svc-ws, as it moves rather than on a reader's timer.
 *
 * Only what those streams use: an event is an optional `event:` name and one or more `data:` lines; a line starting
 * with `:` is a keepalive comment. No `id:` or `retry:`: a reader that loses the stream opens a new one, whose first
 * event is the whole state now.
 */

export interface ServerEvent {
  /** `message` when the event names none. */
  readonly event: string;
  readonly data: string;
}

/** One event as text: `event` left out when it is `message`. */
export function serverEventText(data: string, event = 'message'): string {
  const lines = data.split('\n').map((line) => `data: ${line}`);
  return `${event === 'message' ? '' : `event: ${event}\n`}${lines.join('\n')}\n\n`;
}

/** The keepalive comment a writer sends while nothing moves, so a dead link is noticed. */
export const SERVER_EVENT_KEEPALIVE = ': keepalive\n\n';

/** Parses a growing text into events; `push` takes the next chunk and answers every event it completed. */
export class ServerEventParser {
  #buffer = '';

  push(chunk: string): ServerEvent[] {
    this.#buffer += chunk.replace(/\r\n?/g, '\n');
    const out: ServerEvent[] = [];
    let end = this.#buffer.indexOf('\n\n');
    while (end !== -1) {
      const block = this.#buffer.slice(0, end);
      this.#buffer = this.#buffer.slice(end + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line === '' || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
      }
      if (data.length > 0) out.push({ event, data: data.join('\n') });
      end = this.#buffer.indexOf('\n\n');
    }
    return out;
  }
}

/**
 * Reads a response body as events until it ends, `signal` aborts, or `onEvent` throws. Resolves when the stream ends
 * (the writer closed it); rejects on a broken link. Every chunk read, a keepalive included, calls `onHeard`.
 */
export async function readServerEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ServerEvent) => void,
  onHeard?: () => void,
): Promise<void> {
  const parser = new ServerEventParser();
  const decoder = new TextDecoder();
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      onHeard?.();
      for (const event of parser.push(decoder.decode(value, { stream: true }))) onEvent(event);
    }
  } finally {
    reader.releaseLock();
  }
}
