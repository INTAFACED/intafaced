import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { setImmediate as turn } from 'node:timers/promises';
import { ShortAway } from '@intafaced/contracts/short-away';
import Fastify from 'fastify';
import { afterEach, expect, it } from 'vitest';

const open: Server[] = [];
afterEach(() => {
  for (const server of open.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});
const listen = (server: Server, port = 0): Promise<number> =>
  new Promise((ready, fail) => {
    open.push(server);
    server.once('error', fail).listen(port, '127.0.0.1', () => ready((server.address() as AddressInfo).port));
  });
const shut = (server: Server) =>
  new Promise((done) => {
    server.closeAllConnections();
    server.close(done);
  });
/** A port on which nothing stands. */
async function shutPort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await shut(server);
  return port;
}
const pays = (port: number) => () =>
  fetch(`http://127.0.0.1:${port}/pay`, { method: 'POST', body: '$10', signal: AbortSignal.timeout(5_000) });
/** A room that writes down every payment it is asked for. */
const roomOf = (seen: string[], answers = true) =>
  createServer((req, res) => {
    let body = '';
    req.on('data', (more) => (body += more));
    req.on('end', () => {
      seen.push(body);
      if (answers) res.end('paid');
      else res.destroy();
    });
  });
/** Time passes only by its waits, and `each` happens in the one of that number. */
function holds(each: (wait: number) => unknown = () => undefined) {
  let [clock, waits] = [0, 0];
  const hold = new ShortAway({
    heldMs: 8_000,
    now: () => clock,
    rest: async (ms) => {
      clock += ms;
      await each((waits += 1));
    },
  });
  return { hold, pass: (ms: number) => (clock += ms) };
}

// Catches: "not available" on somebody's wallet because a new version is just starting, and a payment that goes out twice because it was held.
it('a payment asked for while its room changes over waits, and arrives once', async () => {
  const [port, seen] = [await shutPort(), [] as string[]];
  const { hold } = holds((wait) => (wait === 40 ? listen(roomOf(seen), port) : undefined));
  const answer = await hold.ask('room', pays(port));
  expect(await answer.text()).toBe('paid');
  expect(seen).toEqual(['$10']);
});

it('one that reached the room is never sent again, whatever became of its answer', async () => {
  const seen: string[] = [];
  const port = await listen(roomOf(seen, false));
  const { hold } = holds(() => expect.unreachable('it doesn’t wait to ask again'));
  await expect(hold.ask('room', pays(port))).rejects.toThrow();
  expect(seen).toEqual(['$10']);
});

it('whoever left is not sent after all, when the room is back', async () => {
  const [port, seen] = [await shutPort(), [] as string[]];
  let gone = false;
  const { hold } = holds(async () => {
    gone = true;
    await listen(roomOf(seen), port);
  });
  await expect(hold.ask('room', pays(port), () => gone)).rejects.toThrow();
  expect(seen).toEqual([]);
});

it('a room that is down says so: first after the wait, then at once, and it is waited for again once it was back', async () => {
  const port = await shutPort();
  const { hold, pass } = holds();
  /** How often it knocked before it gave up. */
  const knocks = async () => {
    let times = 0;
    const asks = () => {
      times++;
      return pays(port)();
    };
    await hold.ask('room', asks).catch(() => undefined);
    return times;
  };
  expect(await knocks()).toBe(81);
  pass(7_000);
  expect(await knocks()).toBe(1);
  const room = roomOf([]);
  await listen(room, port);
  expect(await knocks()).toBe(1);
  await shut(room);
  expect(await knocks()).toBe(81);
});

// Fastify's own words, so that another version of it which says them differently fails here and not in front of somebody.
it('a room that is just stopping turns a request away before any of its code, and that one waits for the next room', async () => {
  const seen: string[] = [];
  const old = Fastify();
  let letGo = () => undefined as void;
  old.get('/slow', () => new Promise((done) => (letGo = () => done('late'))));
  old.post('/pay', async () => seen.push('the old one'));
  await old.listen({ host: '127.0.0.1', port: 0 });
  const line = connect((old.server.address() as AddressInfo).port, '127.0.0.1');
  let heard = '';
  line.on('data', (more) => (heard += more.toString()));
  // Two questions on one line: the second is read only after the room began to stop.
  const first = once(old.server, 'request');
  line.write('GET /slow HTTP/1.1\r\nhost: a\r\n\r\n');
  await first;
  const closed = old.close();
  while (old.server.listening) await turn();
  const second = once(old.server, 'request');
  line.write('POST /pay HTTP/1.1\r\nhost: a\r\ncontent-length: 0\r\n\r\n');
  await second;
  letGo();
  await once(line, 'close');
  await closed;
  expect(heard).toContain('503 Service Unavailable');
  expect(seen).toEqual([]);
  const answers = [new Response(heard.slice(heard.lastIndexOf('\r\n\r\n') + 4), { status: 503 }), new Response('paid')];
  const answer = await holds().hold.ask('room', async () => answers.shift()!);
  expect(await answer.text()).toBe('paid');
});
