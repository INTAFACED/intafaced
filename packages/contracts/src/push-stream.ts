export interface ServerEvent {
  readonly event: string;
  readonly data: string;
}

export function serverEventText(data: string, event = 'message'): string {
  const lines = data.split('\n').map((line) => `data: ${line}`);
  return `${event === 'message' ? '' : `event: ${event}\n`}${lines.join('\n')}\n\n`;
}

export const SERVER_EVENT_KEEPALIVE = ': keepalive\n\n';

/** Reads line by line, so text that has been read is never searched or copied again. */
export class ServerEventParser {
  /** The start of a line whose end hasn't come yet. */
  #line = '';
  #event = 'message';
  /** The `data` lines of the event being read, joined; undefined until the first one. */
  #data: string | undefined;

  push(chunk: string): ServerEvent[] {
    const out: ServerEvent[] = [];
    let at = 0;
    let feed = chunk.indexOf('\n');
    let carriage = chunk.indexOf('\r');
    while (feed !== -1 || carriage !== -1) {
      const byCarriage = carriage !== -1 && (feed === -1 || carriage < feed);
      const end = byCarriage ? carriage : feed;
      if (this.#line !== '') {
        const line = this.#line + chunk.slice(at, end);
        this.#line = '';
        this.#readLine(line, 0, line.length);
      } else if (end !== at) this.#readLine(chunk, at, end);
      else {
        if (this.#data !== undefined) out.push({ event: this.#event, data: this.#data });
        this.#event = 'message';
        this.#data = undefined;
      }
      // `\r\n` is one line end, but two when the chunk is cut between them.
      at = byCarriage && feed === end + 1 ? end + 2 : end + 1;
      if (feed !== -1 && feed < at) feed = chunk.indexOf('\n', at);
      if (byCarriage) carriage = chunk.indexOf('\r', at);
    }
    if (at < chunk.length) this.#line += chunk.slice(at);
    return out;
  }

  #readLine(text: string, from: number, to: number): void {
    if (text.startsWith('data:', from)) this.#addData(valueAt(text, from + 5, to));
    else if (text.startsWith('event:', from)) this.#event = valueAt(text, from + 6, to);
    else if (to - from === 4 && text.startsWith('data', from)) this.#addData('');
    else if (to - from === 5 && text.startsWith('event', from)) this.#event = '';
  }

  #addData(value: string): void {
    this.#data = this.#data === undefined ? value : `${this.#data}\n${value}`;
  }
}

function valueAt(text: string, from: number, to: number): string {
  return text.slice(text.startsWith(' ', from) ? from + 1 : from, to);
}

/**
 * The same text as `decode(chunk, { stream: true })`, which costs several times as much as decoding whole
 * letters: a letter cut at the end of a chunk waits here for the rest of it.
 */
class ChunkDecoder {
  readonly #decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  #cut: Uint8Array | undefined;
  #started = false;

  decode(chunk: Uint8Array): string {
    let bytes = chunk;
    if (this.#cut !== undefined) {
      bytes = new Uint8Array(this.#cut.length + chunk.length);
      bytes.set(this.#cut);
      bytes.set(chunk, this.#cut.length);
    }
    const whole = wholeLetters(bytes);
    // A copy, because the chunk's memory belongs to whoever sent it.
    this.#cut = whole < bytes.length ? bytes.slice(whole) : undefined;
    const text = this.#decoder.decode(whole < bytes.length ? bytes.subarray(0, whole) : bytes);
    if (this.#started || text === '') return text;
    this.#started = true;
    return text.startsWith('\uFEFF') ? text.slice(1) : text;
  }
}

/** How many bytes come before a letter that is cut off at the end; all of them when none is. */
function wholeLetters(bytes: Uint8Array): number {
  for (let back = 1; back <= 3 && back <= bytes.length; back += 1) {
    const byte = bytes[bytes.length - back] ?? 0;
    if (byte < 0x80) break;
    if (byte < 0xc0) continue;
    const letter = byte < 0xe0 ? 2 : byte < 0xf0 ? 3 : 4;
    return letter > back ? bytes.length - back : bytes.length;
  }
  return bytes.length;
}

export async function readServerEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ServerEvent) => void,
  onHeard?: () => void,
): Promise<void> {
  const parser = new ServerEventParser();
  const text = new ChunkDecoder();
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      onHeard?.();
      for (const event of parser.push(text.decode(value))) onEvent(event);
    }
  } finally {
    reader.releaseLock();
  }
}
