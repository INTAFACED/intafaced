import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { askOverOpenLine } from './read-line.js';

const servers: http.Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function venue(answer: http.RequestListener): Promise<URL> {
  const server = http.createServer(answer);
  servers.push(server);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return new URL(`http://127.0.0.1:${address.port}/positions`);
}

const question = (signal = AbortSignal.timeout(5_000)) => ({
  method: 'POST' as const,
  headers: { 'content-type': 'application/json', 'if-none-match': '"a"' },
  body: '{"name":"ü"}',
  signal,
});

describe('a read over an open line', () => {
  it('says exactly what fetch says, for an answer, a refusal and an unchanged one', async () => {
    const euro = Buffer.from('{"price":"0.10000000000000000001","sign":"€"}');
    for (const status of [200, 304, 422, 500]) {
      const heard: unknown[] = [];
      const url = await venue((req, res) => {
        const parts: Buffer[] = [];
        req.on('data', (part: Buffer) => parts.push(part));
        req.on('end', () => {
          const { 'content-type': type, 'content-length': length, 'if-none-match': known } = req.headers;
          heard.push([req.method, req.url, type, length, known, Buffer.concat(parts).toString()]);
          res.writeHead(status, { etag: '"b"', 'x-venue-as-of': '2026-01-01T00:00:00.000Z' });
          if (status === 304) return res.end();
          // Cut in the middle of the euro sign.
          res.write(euro.subarray(0, -4));
          res.end(euro.subarray(-4));
        });
      });
      const said = [];
      for (const ask of [fetch, askOverOpenLine]) {
        const answer = await ask(url, question());
        const { headers } = answer;
        said.push([answer.status, answer.ok, headers.get('etag'), headers.get('x-venue-as-of'), headers.get('none'), await answer.text()]);
      }
      expect(said[1]).toEqual(said[0]);
      expect(heard[1]).toEqual(heard[0]);
    }
  });

  it('asks the next question on the same line', async () => {
    const lines = new Set<number | undefined>();
    const url = await venue((req, res) => {
      lines.add(req.socket.remotePort);
      req.resume().on('end', () => res.end('{}'));
    });
    for (let i = 0; i < 3; i += 1) await askOverOpenLine(url, question());
    expect(lines.size).toBe(1);
  });

  it('never takes half an answer for a whole one, and tells a late one from a broken one as fetch does', async () => {
    const half = await venue((req, res) => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('{"value":[]}', () => req.socket.destroy());
    });
    await expect(askOverOpenLine(half, question())).rejects.toMatchObject({ code: 'ECONNRESET' });

    const late = new AbortController();
    const begun = await venue((_req, res) => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('{', () => late.abort(new DOMException('late', 'TimeoutError')));
    });
    await expect(askOverOpenLine(begun, question(late.signal))).rejects.toMatchObject({ name: 'TimeoutError' });

    const gone = await venue(() => {});
    servers.splice(0).forEach((server) => server.close());
    await expect(askOverOpenLine(gone, question())).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });
});
