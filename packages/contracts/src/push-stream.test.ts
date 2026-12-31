import { expect, it } from 'vitest';

import { readServerEvents, serverEventText, type ServerEvent } from './push-stream.js';

// Catches: a price or account event lost, joined or garbled where the network cut it (#19382); the reader keeps
// half a line and half a letter by hand, and the tests of the services send each event in one whole piece.
it('reads the same events wherever the network cuts the bytes', async () => {
  const events: ServerEvent[] = [
    { event: 'book', data: '{"px":"60000.10"}' },
    { event: 'message', data: 'é 漢 😀 \uFEFF' },
    { event: 'fill', data: 'one\n\ntwo' },
  ];
  const text = `\uFEFF: keepalive\n\n${events.map((e) => serverEventText(e.data, e.event)).join('')}data: cut off`;
  const bytes = new TextEncoder().encode(text);
  for (let size = 1; size <= bytes.length; size += 1) {
    const read: ServerEvent[] = [];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size));
        controller.close();
      },
    });
    await readServerEvents(body, (event) => read.push(event));
    expect(read).toEqual(events);
  }
});
