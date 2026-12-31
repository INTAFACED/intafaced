import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { pageRooms, registerRoomsDoor } from './rooms-door.js';

const ends: (() => Promise<unknown>)[] = [];
afterEach(() => Promise.all(ends.splice(0).map((end) => end())));

async function room(status: number) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url ?? '');
    res.writeHead(status).end('{}');
  });
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up));
  ends.push(() => new Promise((down) => server.close(down)));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

function door(deps: Parameters<typeof registerRoomsDoor>[1]) {
  const app = Fastify();
  ends.push(() => app.close());
  registerRoomsDoor(app, deps);
  return async () => (await app.inject('/api/rooms')).json<{ rooms: unknown }>().rooms;
}

describe('which rooms run', () => {
  it('offers bank screens only while the configured bank is ready and enabled', async () => {
    const bank = await room(200);
    const quiet = await room(503);
    let active = bank.url;
    let killed = false;
    const rooms = door({
      pages: [],
      envLookup: (name) => (name === 'BANK_URL' ? active : undefined),
      appEnv: 'prod',
      isKilled: (name) => killed && name === 'bank',
    });
    expect(await rooms()).toEqual([{ name: 'bank' }]);
    killed = true;
    expect(await rooms()).toEqual([]);
    killed = false;
    active = quiet.url;
    expect(await rooms()).toEqual([]);
    expect(bank.asked).toEqual(['/ready']);
  });

  // Catches: a room the operator switched off that is still offered, and one that says itself that it isn't ready.
  it('leaves out what the operator switched off and what is not ready', async () => {
    const [ready, not] = [await room(200), await room(503)];
    const url: Record<string, string> = { LAB_URL: ready.url, FOLLOW_URL: ready.url, ONCHAIN_DESK_URL: not.url };
    const killed = new Set<string>();
    const rooms = door({ pages: [], envLookup: (name) => url[name], appEnv: 'prod', isKilled: (module) => killed.has(module) });
    expect(await rooms()).toEqual([{ name: 'lab' }, { name: 'follow' }]);
    killed.add('lab');
    expect(await rooms()).toEqual([{ name: 'follow' }]);
  });

  // Catches: somebody's money in a room that is down, and an app that takes it for a room that was never here.
  it('names what belongs here and doesn’t answer, and nothing that isn’t set up', async () => {
    const [ready, not] = [await room(200), await room(503)];
    const url: Record<string, string> = { LAB_URL: ready.url, SAVINGS_URL: not.url };
    const killed = new Set<string>();
    const app = Fastify();
    ends.push(() => app.close());
    registerRoomsDoor(app, { pages: [], envLookup: (name) => url[name], appEnv: 'prod', isKilled: (module) => killed.has(module) });
    const said = async () => (await app.inject('/api/rooms')).json<unknown>();
    expect(await said()).toEqual({ rooms: [{ name: 'lab' }], away: ['savings'] });
    killed.add('lab');
    expect(await said()).toEqual({ rooms: [], away: ['lab', 'savings'] });
  });

  // Catches: every open app of every person asking every room.
  it('asks a room once, however many people look at the same time', async () => {
    const one = await room(200);
    const rooms = door({
      pages: [{ name: 'record', page: 'https://record.test', asks: one.url }],
      envLookup: () => undefined,
      appEnv: 'prod',
      isKilled: () => false,
    });
    await Promise.all(Array.from({ length: 20 }, rooms));
    expect(one.asked).toEqual(['/ready']);
  });

  // Catches: a public link used as the readiness destination, or a probe that leaves this machine.
  it('derives sibling links from the app and only probes local ports', async () => {
    const local = await room(200);
    const pages = pageRooms(`https://app.local-test.invalid,record=${local.url}`);
    expect(pages).toEqual([{ name: 'record', page: 'https://record.local-test.invalid', asks: local.url }]);
    if (!pages) throw Error('Missing page configuration');
    const rooms = door({ pages, envLookup: () => undefined, appEnv: 'prod', isKilled: () => false });
    expect(await rooms()).toEqual([{ name: 'record', page: 'https://record.local-test.invalid' }]);
    expect(local.asked).toEqual(['/ready']);
    expect(pageRooms('https://app.local-test.invalid')).toBeNull();
    for (const bad of ['http://app.local-test.invalid', 'https://app.local-test.invalid/path', 'https://user@app.local-test.invalid']) {
      expect(pageRooms(bad + ',record=' + local.url)).toBeNull();
    }
    for (const bad of [
      'record=http://elsewhere.test:6230',
      'record=http://127.0.0.1:65536',
      'record=' + local.url + '/x',
      'record=' + local.url + ',record=' + local.url,
      'x.y=' + local.url,
    ]) {
      expect(pageRooms('https://app.local-test.invalid,' + bad)).toBeNull();
    }
  });

  // Catches: a page on an open line or with more than a name, where people would be sent.
  it('takes a page by its safe name alone', () => {
    expect(pageRooms('')).toEqual([]);
    expect(pageRooms('a=https://a.test|http://svc-a:1, b=https://b.test|http://svc-b:2')).toHaveLength(2);
    for (const wrong of [
      'a=http://a.test|http://svc-a:1',
      'a=https://a.test/x|http://svc-a:1',
      'a=https://me@a.test|http://svc-a:1',
      'a=javascript:alert(1)|http://svc-a:1',
      'a=https://a.test',
      'a=https://a.test|http://svc-a:1,a=https://b.test|http://svc-b:1',
    ])
      expect(pageRooms(wrong), wrong).toBeNull();
  });
});
