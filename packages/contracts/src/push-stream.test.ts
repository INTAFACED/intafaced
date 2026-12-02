import { describe, expect, it } from 'vitest';
import { ServerEventParser, readServerEvents, serverEventText } from './push-stream.js';

describe('server-sent events', () => {
  it('round-trips an event, named or not, split across any chunks, and skips keepalives', () => {
    const text = `${serverEventText('{"a":1}')}: keepalive\n\n${serverEventText('{"code":"venue_down"}', 'refusal')}${serverEventText('two\nlines')}`;
    for (const size of [1, 3, 7, text.length]) {
      const parser = new ServerEventParser();
      const events = [];
      for (let i = 0; i < text.length; i += size) events.push(...parser.push(text.slice(i, i + size)));
      expect(events).toEqual([
        { event: 'message', data: '{"a":1}' },
        { event: 'refusal', data: '{"code":"venue_down"}' },
        { event: 'message', data: 'two\nlines' },
      ]);
    }
  });

  it('holds an event until its blank line, and reads CRLF', () => {
    const parser = new ServerEventParser();
    expect(parser.push('data: x\r\n')).toEqual([]);
    expect(parser.push('\r\n')).toEqual([{ event: 'message', data: 'x' }]);
  });

  it('reads a body to its end, hearing every chunk', async () => {
    const body = new Response(`${serverEventText('1')}: keepalive\n\n${serverEventText('2')}`).body!;
    const seen: string[] = [];
    let heard = 0;
    await readServerEvents(
      body,
      (e) => seen.push(e.data),
      () => (heard += 1),
    );
    expect(seen).toEqual(['1', '2']);
    expect(heard).toBeGreaterThan(0);
  });
});
