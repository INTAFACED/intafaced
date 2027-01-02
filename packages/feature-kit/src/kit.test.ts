import { readdirSync, readFileSync } from 'node:fs';
import { defineProcedure } from '@intafaced/contracts/procedure';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  callerOf,
  endsPlainly,
  exchangeAddress,
  exchangeShare,
  frontDoor,
  hostOnly,
  logged,
  logLine,
  personKey,
  Refusal,
  writtenCalls,
  type Serve,
} from './index.js';

const asked = (from: string, said?: string | string[]) => ({
  headers: said === undefined ? {} : ({ 'x-forwarded-for': said } as Record<string, string>),
  socket: { remoteAddress: from },
});

describe('who asks', () => {
  const door = frontDoor('10.0.0.7, 172.18.0.0/16');
  it('behind the front door it is who the door says', () => {
    expect(callerOf(asked('10.0.0.7', '203.0.113.5'), door)).toBe('203.0.113.5');
    expect(callerOf(asked('::ffff:172.18.4.2', '203.0.113.5'), door)).toBe('203.0.113.5');
  });
  it('what stood in the header before the door added its part came from outside and does not count', () => {
    expect(callerOf(asked('10.0.0.7', '1.1.1.1, 203.0.113.5'), door)).toBe('203.0.113.5');
    expect(callerOf(asked('10.0.0.7', '1.1.1.1, 203.0.113.5, 172.18.0.9'), door)).toBe('203.0.113.5');
  });
  it.each([
    ['from anybody else', '198.51.100.9', door],
    ['without a front door in the settings', '10.0.0.7', frontDoor('')],
    ['without a front door in the settings', '10.0.0.7', frontDoor(undefined)],
  ])('%s the header is ignored, so nobody can name a new address each time', (_, from, set) => {
    expect(callerOf(asked(from, '203.0.113.5'), set)).toBe(from);
  });
  it('a door that says nothing, or nonsense, is itself the caller', () => {
    for (const said of [undefined, '', 'unknown', 'a, b']) expect(callerOf(asked('10.0.0.7', said), door)).toBe('10.0.0.7');
  });
  it('an IPv6 household is one caller, with and without the front door, however its address is written', () => {
    const six = frontDoor('2001:db8:ffff::7');
    const ways = [(from: string) => callerOf(asked(from), null), (from: string) => callerOf(asked('2001:DB8:FFFF:0::7', from), six)];
    for (const who of ways) {
      expect(who('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
      for (const same of [
        '2001:db8:1:2:aaaa:bbbb:cccc:dddd',
        '2001:0DB8:0001:0002:0:0:0:1',
        '2001:db8:1:2::203.0.113.5',
        '2001:db8:1:2::1%eth0',
      ])
        expect(who(same), same).toBe('2001:db8:1:2::/64');
      for (const other of ['2001:db8:1:3::1', '2001:db8::1', '2001:db8:0:2::1']) expect(who(other), other).not.toBe('2001:db8:1:2::/64');
      for (const four of ['203.0.113.5', '::ffff:203.0.113.5', '::FFFF:cb00:7105', '0:0:0:0:0:ffff:203.0.113.5'])
        expect(who(four), four).toBe('203.0.113.5');
      expect(who('203.0.113.6')).toBe('203.0.113.6');
    }
    // A neighbour of the door, in the same /64, is not the door.
    expect(callerOf(asked('2001:db8:ffff::8', '203.0.113.5'), six)).toBe('2001:db8:ffff:0::/64');
  });
  it.each(['nowhere', '10.0.0.0/33', '10.0.0.0/x', '10.0.0'])('a setting like %s stops the start', (bad) => {
    expect(() => frontDoor(bad)).toThrow('is neither an address nor a range');
  });
});

describe('the exchange', () => {
  const real = 'https://exchange.example';
  it('blank means its own address, and a stand-in has to be on this computer', () => {
    expect(exchangeAddress('', real, 'x.y')).toBe(real);
    expect(exchangeAddress('http://127.0.0.1:4050/', real, 'x.y')).toBe('http://127.0.0.1:4050');
    expect(exchangeAddress(`${real}/rpc/`, `${real}/rpc`, 'x.y')).toBe(`${real}/rpc`);
    for (const other of [`${real}/elsewhere`, 'https://example.com', 'http://api.example.com', 'https://127.0.0.1:1'])
      expect(() => exchangeAddress(other, real, 'x.y')).toThrow('x.y');
  });
  it('a share that is blank is none, and never a number somebody made up', () => {
    for (const blank of ['', '  ', undefined]) expect(exchangeShare(blank, { address: real, real, refusal: 'x.y' })).toBeNull();
    expect(exchangeShare('400', { address: real, real, refusal: 'x.y' })).toBe(400);
    for (const bad of ['0', '1201', 'many', '-5', '1.5'])
      expect(() => exchangeShare(bad, { address: real, real, refusal: 'x.y' })).toThrow('x.y');
    expect(exchangeShare('1000000', { address: 'http://127.0.0.1:4050', real, refusal: 'x.y' })).toBe(1_000_000);
  });
  /** Whoever loads this package for something else must not get a way to a real exchange with it. */
  it('no real address stands anywhere in this package, also not in its tests or its README', () => {
    const root = new URL('..', import.meta.url);
    const files = readdirSync(root)
      .filter((name) => !['dist', 'node_modules', '.turbo'].includes(name))
      .flatMap((name) => (name.includes('.') ? [name] : readdirSync(new URL(`${name}/`, root)).map((inner) => `${name}/${inner}`)));
    expect(files.length).toBeGreaterThan(8);
    const real = files.flatMap((name) =>
      [
        ...readFileSync(new URL(name, root), 'utf8').matchAll(
          /\b([a-z0-9-]+\.)+(com|net|org|io|xyz|network|exchange|trade|finance|foundation)\b/gi,
        ),
      ]
        .map(([host]) => host)
        .filter((host) => !/(^|\.)example\.com$/i.test(host))
        .map((host) => `${name}: ${host}`),
    );
    expect(real).toEqual([]);
  });
});

it("a person's key comes in its own header or as a bearer, and two different ones are none", () => {
  expect(personKey({ 'x-payout-desk-key': 'abc' }, 'payout-desk')).toBe('abc');
  expect(personKey({ authorization: 'Bearer abc' }, 'payout-desk')).toBe('abc');
  expect(personKey({ authorization: 'Bearer abc', 'x-payout-desk-key': 'abc' }, 'payout-desk')).toBe('abc');
  expect(personKey({ authorization: 'Bearer abc', 'x-payout-desk-key': 'def' }, 'payout-desk')).toBeUndefined();
  expect(personKey({ 'x-other-key': 'abc', authorization: 'Basic abc' }, 'payout-desk')).toBeUndefined();
});

describe('a written call', () => {
  const record = defineProcedure({
    name: 'demo.add',
    service: 'svc-demo' as never,
    transport: 'http',
    method: 'POST',
    path: '/v1/add',
    access: { caller: 'public' },
    refusals: { 'demo.input_invalid': 'BAD_REQUEST', 'demo.too_much': 'CONFLICT' },
    input: z.object({ n: z.number() }),
    output: z.object({ sum: z.number() }),
    samples: [
      { verdict: 'accept', input: { n: 1 } },
      { verdict: 'refuse', input: { n: 'one' } },
    ],
  });
  const nothing = defineProcedure({
    ...record,
    name: 'demo.nothing',
    path: '/v1/nothing',
    input: z.undefined(),
    samples: [
      { verdict: 'accept', input: undefined },
      { verdict: 'refuse', input: { n: 1 } },
    ],
  });
  const maybe = defineProcedure({
    ...record,
    name: 'demo.maybe',
    path: '/v1/maybe',
    input: z.object({ n: z.number().default(1) }).optional(),
  });
  const server = Fastify();
  let serve: Serve;
  beforeAll(async () => {
    serve = writtenCalls(server, 'demo');
    serve(nothing, async ({ input }) => ({ sum: input === undefined ? 0 : 1 }));
    serve(maybe, async ({ input }) => ({ sum: input === undefined ? 0 : input.n }));
    serve(record, async ({ input }, reply) => {
      if (input.n === 1) return { sum: 2, secret: 'not in the record' } as { sum: number };
      if (input.n === 2) throw new Refusal('demo.too_much', 'That is too much.');
      if (input.n === 3) throw new Refusal('demo.never_written', 'Nobody wrote this down.');
      if (input.n === 4) return reply.type('text/plain').send('a file');
      return { sum: 'no number' } as never;
    });
    await server.ready();
  });
  afterAll(() => server.close());
  const post = async (payload: unknown, url = '/v1/add') => {
    const { statusCode, body } = await server.inject({
      method: 'POST',
      url,
      headers: { 'content-type': 'application/json' },
      payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
    });
    return [statusCode, body.startsWith('{') ? JSON.parse(body) : body];
  };
  const refusal = (code: string, message: unknown = expect.any(String)) => ({ code, error: { code, message } });

  it('gives out what its record says, and nothing else', async () => {
    expect(await post({ n: 1 })).toEqual([200, { sum: 2 }]);
    expect(await post({ n: 4 })).toEqual([200, 'a file']);
  });
  it('a call that takes nothing is served with an empty body too, as the app sends it, and with no other', async () => {
    for (const none of ['null', {}]) expect(await post(none, '/v1/nothing')).toEqual([200, { sum: 0 }]);
    for (const some of [{ n: 1 }, [], '""', 0]) expect(await post(some, '/v1/nothing')).toEqual([400, refusal('demo.input_invalid')]);
    // Where a body means something, an empty one stays what it is, and what is missing in it is named.
    expect(await post({}, '/v1/maybe')).toEqual([200, { sum: 1 }]);
    expect(await post({})).toEqual([400, refusal('demo.input_invalid')]);
  });
  it('a call that takes something has to name the refusal of what it cannot read', () => {
    const { refusals: _, ...rest } = record;
    expect(() => serve({ ...rest, refusals: {} }, async () => ({ sum: 1 }))).toThrow('has to name');
  });
  it('a refusal has its name at the top as well', async () => {
    expect(await post({ n: 2 })).toEqual([409, refusal('demo.too_much', 'That is too much.')]);
    expect(await post({ n: 'one' })).toEqual([400, refusal('demo.input_invalid')]);
    expect(await post('{')).toEqual([400, refusal('demo.input_invalid')]);
    const missing = await server.inject('/nowhere');
    expect([missing.statusCode, missing.json()]).toEqual([404, refusal('demo.not_found')]);
  });
  it('a refusal or an answer that its record does not name is our own fault, and says nothing about it', async () => {
    for (const n of [3, 5]) expect(await post({ n })).toEqual([500, refusal('demo.internal', 'Something went wrong on our side.')]);
  });
});

// Catches: the whole address of a network's node, which is the key to it, in the log of a service that couldn't read the network.
describe('what a log keeps of an error', () => {
  const key = 'made-up-key';
  const lines = async (error: unknown): Promise<string> => {
    const all: string[] = [];
    const server = Fastify({ logger: { level: 'warn', serializers: logged, stream: { write: (line: string) => all.push(line) } } });
    server.log.warn({ err: error }, 'the network could not be read');
    await server.close();
    return all.join('');
  };
  it('the host of an address and nothing else of it, wherever the error carries it', async () => {
    const url = `https://node.example.test/v2/${key}`;
    const request = Object.assign(new Error(`HTTP request failed.\n\nURL: ${url}\nDetails: 429`), {
      url,
      metaMessages: [`URL: ${url}`],
      code: -32_000,
    });
    const log = await lines(new Error('the block could not be read', { cause: request }));
    expect(log).not.toContain(key);
    expect(log).toContain('https://node.example.test');
    expect(log).toContain('the block could not be read: HTTP request failed.');
    expect(await lines(request)).toContain('"code":-32000');
    expect(await lines(request)).not.toContain(key);
  });
  it('an error that was already cut down to its parts keeps them, and an address in them is its host', async () => {
    const url = `https://node.example.test/v2/${key}`;
    const log = await lines({
      name: 'HttpRequestError',
      message: `asked ${url}`,
      stack: `HttpRequestError: asked ${url}\n    at one`,
      url,
    });
    expect(JSON.parse(log).err).toEqual({
      type: 'HttpRequestError',
      message: 'asked https://node.example.test',
      stack: 'HttpRequestError: asked https://node.example.test\n    at one',
    });
  });
  it('a line past the log stays one line of JSON with everything in it, only an address in it is its host', () => {
    const url = `https://node.example.test/v2/${key}"\n`;
    const line = logLine({ level: 'warn', message: `asked "${url}"`, runs: [{ why: url }], after: 3, at: null });
    expect(line.endsWith('}\n')).toBe(true);
    expect(JSON.parse(line)).toEqual({
      level: 'warn',
      message: 'asked "https://node.example.test"\n"',
      runs: [{ why: 'https://node.example.test"\n' }],
      after: 3,
      at: null,
    });
  });
  it('no more than that when an error that nobody caught ends the service, and it still ends with 1', () => {
    const before = process.listeners('uncaughtException');
    endsPlainly();
    endsPlainly();
    const [mine, ...more] = process.listeners('uncaughtException').filter((one) => !before.includes(one));
    expect(more).toEqual([]);
    const said = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const ended = vi.spyOn(process, 'exit').mockReturnValue(undefined as never);
    try {
      const url = `https://node.example.test/v2/${key}`;
      mine?.(
        new Error(`the chain could not be read: ${url}`, { cause: Object.assign(new Error(`asked ${url}`), { url }) }),
        'uncaughtException',
      );
      expect(String(said.mock.calls[0]?.[0])).toContain('https://node.example.test: asked https://node.example.test');
      expect(String(said.mock.calls[0]?.[0])).not.toContain(key);
      expect(ended).toHaveBeenCalledWith(1);
    } finally {
      vi.restoreAllMocks();
      if (mine) process.off('uncaughtException', mine);
    }
  });
  it.each([
    [`postgres://pay:${key}@db:5432/pay?x=${key}`, 'postgres://db:5432'],
    [`postgres://pay:a'b)c]${key}@db:5432/pay`, 'postgres://db:5432'],
    [`https://node.example.test/v2/a'b)c]${key}, again`, 'https://node.example.test again'],
    [`postgres://pay:${key}/b@db/pay`, 'postgres://pay'],
    [`(wss://node.example.test?key=${key})`, '(wss://node.example.test'],
    [`_https://[::1]:8545/${key}`, '_https://[::1]:8545'],
    ['it was late', 'it was late'],
    ['at file:///app/src/watch.js:10:2', 'at file:///app/src/watch.js:10:2'],
  ])('%s', (text, kept) => expect(hostOnly(text)).toBe(kept));
  // Catches: a whole service that stands still over one long text. A contract or a server can put any words into an error.
  it('a very long text costs milliseconds', () => {
    const long = `${'a.'.repeat(100_000)}${'a'.repeat(100_000)}${'a://'.repeat(25_000)}`;
    const began = performance.now();
    hostOnly(long);
    expect(performance.now() - began).toBeLessThan(1_000);
  });
});
