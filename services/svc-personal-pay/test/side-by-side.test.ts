import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as call from '@intafaced/personal-pay-contract';
import { hexOf } from '@intafaced/feature-kit';
import { throughout } from '@intafaced/feature-test-kit';
import { parseTransaction } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it, onTestFinished } from 'vitest';
import type { Running } from '../src/server.js';
import { Watch } from '../src/watch.js';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** Two services of ours on one database and with one key for the fees, as while a new version takes over from the old one. */
let w: World;
let other: { running: Running; url: string };
beforeAll(async () => {
  w = await World.create(2);
  w.env.DATABASE_POOL_MAX = '2';
  await w.start();
  other = await w.another();
});
afterAll(async () => {
  await other?.running.close();
  await w?.stop();
});

const words = async (from: Human, to: string, amount: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(from, call.SENDS_CREATE, { body: { id, to, amount, note: '' } });
  return { at: { id }, body: await w.sign(from, toSign) };
};
const link = async (from: Human, amount: string) => {
  const key = privateKeyToAccount(generatePrivateKey());
  const made = await w.ok(from, call.LINKS_CREATE, { body: { id: randomUUID(), claimKey: key.address, amount, note: '', openForDays: 7 } });
  return { key, at: { code: made.link.code }, body: await w.sign(from, made.toSign) };
};
/** Four of them, one after the other: whoever hands out the test dollars sends from one wallet. */
const some = async (name: string): Promise<Human[]> => {
  const all: Human[] = [];
  for (const n of [1, 2, 3, 4]) all.push(await w.person(`${name}_${n}`, { dollars: 30 }));
  return all;
};

// These tests share two running services. Restore inherited methods as well as own ones, even on a test timeout.
function preserve<T extends object>(target: T, ...keys: (keyof T)[]) {
  const saved = keys.map((key) => [key, Object.getOwnPropertyDescriptor(target, key)] as const);
  const restore = () => {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    }
  };
  onTestFinished(restore);
  return restore;
}

// Catches: two payments that are each as much as there is, both taken, and the second one eating the next money that comes in.
it('what is there is promised once, by a payment or a link, whichever service is asked', async () => {
  const [people, bob] = [await some('pair'), await w.person('bob')];
  let paused = true;
  onTestFinished(async () => {
    if (paused) await w.chain.automine(true);
  });
  await w.chain.automine(false);
  for (const [i, one] of people.entries()) {
    const [first, second] = [await words(one, 'bob', '30'), i % 2 === 0 ? await words(one, 'bob', '30') : await link(one, '30')];
    const answers = await Promise.all([
      w.ask(one, call.PAYMENT_SIGN, first),
      w.ask(one, 'key' in second ? call.LINK_SIGN : call.PAYMENT_SIGN, { ...second, by: i < 2 ? w.url : other.url }),
    ]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
    expect((await w.ok(one, call.OVERVIEW_READ)).held).toBe('30');
  }
  await w.chain.automine(true);
  paused = false;
  await w.chain.mine(1);
  await until('all of it to have left', () => Promise.all(people.map((p) => w.balance(p))), { good: (all) => all.every((x) => x === 0n) });
  expect((await w.balance(bob)) % usd(30)).toBe(0n);
});

// Catches: "there isn't enough" or "somebody was first" for what the same press has just done in the other service.
it('the same press at both services at once is answered twice with what came of it', async () => {
  const [people, cat] = [await some('twice'), await w.person('cat')];
  const both = async (who: Human, record: Parameters<World['ask']>[1], more: Parameters<World['ask']>[2]) =>
    (await Promise.all([w.url, other.url].map((by) => w.ask(who, record, { ...more, by })))).map((a) => a.status);
  for (const one of people) expect(await both(one, call.PAYMENT_SIGN, await words(one, 'cat', '30'))).toEqual([200, 200]);
  await until('it to arrive once from each', () => w.balance(cat), { good: (x) => x === usd(120) });
  for (const one of people) {
    const its = await link(cat, '30');
    expect(await both(cat, call.LINK_SIGN, its)).toEqual([200, 200]);
    await w.until('the link to be open', () => w.link(cat, its.at.code), 'open');
    const { claim } = await w.ok(one, call.LINK_READ, { at: its.at });
    if (claim === null) throw new Error('it can’t be collected');
    expect(await both(one, call.LINK_COLLECT, { at: its.at, body: { signature: await signWith(its.key, claim) } })).toEqual([200, 200]);
  }
  await until('each to have it back', () => Promise.all(people.map((p) => w.balance(p))), {
    good: (all) => all.every((x) => x === usd(30)),
  });
});

// Catches: two services that take the same number for two transactions, so that one of them pushes the other out.
it('only one of the two sends at a time', async () => {
  const [people, dan] = [await some('many'), await w.person('dan')];
  const numbers: number[] = [];
  for (const { network } of [w.app, other.running.app]) {
    const { client } = network;
    preserve(client, 'sendRawTransaction');
    const real = client.sendRawTransaction;
    Object.assign(client, {
      sendRawTransaction: async (what: Parameters<typeof real>[0]) => {
        const { nonce } = parseTransaction(what.serializedTransaction);
        numbers.push(nonce ?? -1);
        return real(what);
      },
    });
  }
  const all = await Promise.all(people.flatMap((p) => [1, 2, 3].map(async () => ({ p, more: await words(p, 'dan', '10') }))));
  await Promise.all(all.map(({ p, more }, i) => w.ask(p, call.PAYMENT_SIGN, { ...more, by: i % 2 ? w.url : other.url })));
  await until('all of it to arrive', () => w.balance(dan), { good: (x) => x === usd(120) });
  expect(numbers.length).toBeGreaterThanOrEqual(12);
  expect(new Set(numbers).size).toBe(numbers.length);
});

// Catches: a payment that has left already, and that we haven't seen leave, taken off a second time.
it('says that there isn’t enough only once it knows what has left already', async () => {
  const [eli, fred] = [await w.person('eli', { dollars: 30 }), await w.person('fred')];
  const [first, second] = [await words(eli, 'fred', '20'), await words(eli, 'fred', '10')];
  // Neither service hears of a block for a moment.
  let letGo: () => void = () => undefined;
  const later = new Promise<void>((resolve) => (letGo = resolve));
  onTestFinished(() => letGo());
  for (const { network } of [w.app, other.running.app]) {
    preserve(network, 'head');
    const real = network.head.bind(network);
    Object.assign(network, { head: () => later.then(real) });
  }
  const { network } = w.app;
  await w.ok(eli, call.PAYMENT_SIGN, first);
  const sig = hexOf(first.body.signatures[0]?.signature ?? '');
  const [row] = await w.app.sql<
    { valid_after: bigint; valid_before: bigint; nonce: `0x${string}` }[]
  >`SELECT * FROM payments WHERE given = ${first.at.id}`;
  if (!row) throw new Error('nothing was made');
  const terms = {
    from: eli.wallet.address,
    to: fred.wallet.address,
    units: usd(20),
    validAfter: row.valid_after,
    validBefore: row.valid_before,
    nonce: row.nonce,
  };
  // Whoever has the words can send them. When a round that had begun was faster, it is in a block all the same.
  await w.chain.stranger(network.at.token, network.payCall(terms, sig)).catch(() => undefined);
  await until('it to have left', () => w.balance(fred), { good: (x) => x === usd(20) });
  const answer = w.ask(eli, call.PAYMENT_SIGN, second);
  setTimeout(letGo, 500);
  expect((await answer).status).toBe(200);
  await until('the rest to arrive', () => w.balance(fred), { good: (x) => x === usd(30) });
});

// Catches: "all is well" from the service that isn't sending, or between two tries, while nothing that is signed gets out.
it('both say that payments wait while the one that sends can’t get anything out, and that it is over once they go again', async () => {
  const [gil, ann] = [await w.person('gil', { dollars: 30 }), await w.person('ann')];
  const apps = [w.app, other.running.app];
  const restore = apps.map(({ network }) => preserve(network.client, 'sendRawTransaction'));
  let tries = 0;
  const takesNothing = () => {
    tries++;
    return Promise.reject(new Error('the node takes nothing right now'));
  };
  for (const { network } of apps) Object.assign(network.client, { sendRawTransaction: takesNothing });
  await w.ok(gil, call.PAYMENT_SIGN, await words(gil, 'ann', '10'));
  const both = () => apps.map(({ sends }) => sends);
  await until('both to know it', both, { good: (say) => say.every((x) => x === 'waiting') });
  // From here to the third try after it, and all that is said in between.
  const [heard, enough] = [new Set<unknown>(), tries + 3];
  const listen = () => {
    both().forEach((x) => heard.add(x));
    return tries;
  };
  await until('three more tries', listen, { good: (n) => n >= enough });
  expect([...heard]).toEqual(['waiting']);
  for (const url of [w.url, other.url])
    expect((await w.ask(gil, call.OVERVIEW_READ, { by: url })).json).toMatchObject({ standing: { service: 'waiting' } });
  restore.forEach((undo) => undo());
  await until('it to arrive', () => w.balance(ann), { good: (x) => x === usd(10) });
  await until('both to say that it goes', both, { good: (say) => say.every((x) => x === 'on') });
});

// Catches: a service that lost its turn while the network was slow, and sends all the same beside the one that has it now.
it.each([
  ['with no other line', 'hana', 'ivo', 0],
  ['with new lines to the database by then', 'hugo', 'iris', 4],
])('sends nothing once another one has the turn, %s', async (_, from, to, asks) => {
  const [hana, ivo] = [await w.person(from, { dollars: 30 }), await w.person(to)];
  const apps = [w.app, other.running.app];
  let letGo: () => void = () => undefined;
  const later = new Promise<void>((resolve) => (letGo = resolve));
  onTestFinished(() => letGo());
  let held: number | null = null;
  const sent = [0, 0];
  const restore = apps.map(({ network }) => preserve(network.client, 'estimateGas', 'sendRawTransaction'));
  const real = apps.map(({ network: { client } }) => ({ estimateGas: client.estimateGas, sendRawTransaction: client.sendRawTransaction }));
  try {
    apps.forEach(({ network: { client } }, i) =>
      Object.assign(client, {
        estimateGas: async (what: Parameters<typeof client.estimateGas>[0]) => {
          if (held === null) {
            held = i;
            await later;
          }
          return real[i]!.estimateGas(what);
        },
        sendRawTransaction: (what: Parameters<typeof client.sendRawTransaction>[0]) => {
          sent[i] = (sent[i] ?? 0) + 1;
          return real[i]!.sendRawTransaction(what);
        },
      }),
    );
    await w.ok(hana, call.PAYMENT_SIGN, await words(hana, to, '10'));
    const first = await until('one of them to begin', () => held, { good: (i) => i !== null });
    // As when the line to the database breaks, or nothing was heard on it for too long.
    const cut = await w.app.sql`
      SELECT pg_terminate_backend(a.pid) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
      WHERE l.locktype = 'advisory' AND l.granted AND a.application_name = 'svc-personal-pay' AND a.state LIKE 'idle in transaction%'`;
    expect(cut).toHaveLength(1);
    await until('the other one to pay it', () => w.balance(ivo), { good: (x) => x === usd(10) });
    // A question that comes in meanwhile gets a new line, and the turn isn't on it.
    const by = [w.url, other.url][first ?? 0]!;
    await Promise.all(Array.from({ length: asks }, () => w.ok(hana, call.OVERVIEW_READ, { by })));
    letGo();
    const app = apps[first ?? 0]!;
    await until('the first one to go on', () => app.sawAt, { good: (at) => at > Date.now() - 100 });
    expect([sent[first ?? 0], sent[1 - (first ?? 0)]]).toEqual([0, 1]);
  } finally {
    letGo();
    restore.forEach((undo) => undo());
  }
  expect(await w.balance(hana)).toBe(usd(20));
});

// Catches: "on", and a try in every round, while the network that would have to take it can't even say what somebody has.
it('says that the network is away and waits a moment before it tries again, and sends once when it is back', async () => {
  const [lea, max] = [await w.person('lea', { dollars: 30 }), await w.person('max')];
  const apps = [w.app, other.running.app];
  const [pays, its] = [await words(lea, 'max', '10'), await link(lea, '5')];
  let goOn: () => void = () => undefined;
  const later = new Promise<void>((resolve) => (goOn = resolve));
  const away = () => Promise.reject(new Error('503 the node is away'));
  onTestFinished(() => goOn());
  const restore = apps.flatMap(({ network }) => [preserve(network.client, 'estimateGas'), preserve(network, 'balance')]);
  let tries = 0;
  try {
    for (const { network } of apps) Object.assign(network.client, { estimateGas: () => later.then(() => (tries++, away())) });
    await w.ok(lea, call.PAYMENT_SIGN, pays);
    await w.ok(lea, call.LINK_SIGN, its);
    for (const { network } of apps) Object.assign(network, { balance: away });
    goOn();
    await until('both to have been tried', () => tries, { good: (n) => n >= 2 });
    for (const by of [w.url, other.url]) {
      const says = () => w.ok(lea, call.OVERVIEW_READ, { by });
      const now = await until('it to say so', says, { good: ({ standing }) => standing.service === 'waiting', seconds: 10 });
      expect([now.sent[0]?.waitsFor, now.links[0]?.waitsFor]).toEqual(['service', 'service']);
    }
    // Two of them, each once a second, and a round every 40 milliseconds.
    const before = tries;
    await throughout(2_000, () => undefined);
    expect(tries - before).toBeGreaterThan(0);
    expect(tries - before).toBeLessThanOrEqual(6);
  } finally {
    goOn();
    restore.forEach((undo) => undo());
  }
  // The control: the same network, and now it answers again.
  await until('it to arrive', () => w.balance(max), { good: (x) => x === usd(10) });
  await w.until('the link to be open', () => w.link(lea, its.at.code), 'open');
  for (const by of [w.url, other.url])
    await until('it to say so', () => w.ok(lea, call.OVERVIEW_READ, { by }), { good: ({ standing }) => standing.service === 'on' });
  expect([await w.balance(lea), await w.balance(max)]).toEqual([usd(15), usd(10)]);
});

// Catches: a turn that is over in the middle, because each step of it took long and nothing was said meanwhile.
it('keeps its turn for as long as it sends, however slow the network is', async () => {
  const [jon, kai] = [await w.person('jon', { dollars: 30 }), await w.person('kai')];
  await Promise.all([w.running?.watch.stop(), other.running.watch.stop()]);
  const its = await words(jon, 'kai', '10');
  await w.ok(jon, call.PAYMENT_SIGN, its);
  const { client } = w.app.network;
  preserve(client, 'estimateGas', 'sendRawTransaction');
  const { estimateGas, sendRawTransaction } = client;
  const turns: number[][] = [];
  const whoHasTheTurn = async () =>
    (await w.app.sql`SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND granted`).map(({ pid }) => Number(pid));
  let sent = 0;
  Object.assign(client, {
    estimateGas: async (what: Parameters<typeof estimateGas>[0]) => {
      // Four times as long as a turn may be silent.
      turns.push(...(await throughout(2_500, whoHasTheTurn)));
      return estimateGas(what);
    },
    sendRawTransaction: (what: Parameters<typeof sendRawTransaction>[0]) => {
      sent++;
      return sendRawTransaction(what);
    },
  });
  const { relayer } = JSON.parse(readFileSync(w.env.PERSONAL_PAY_RELAYER_KEY_FILE ?? '', 'utf8'));
  await new Watch(w.app, privateKeyToAccount(relayer), { silence: 600 }).look();
  expect(turns[0]).toHaveLength(1);
  expect(new Set(turns.flat()).size).toBe(1);
  expect(turns.every((x) => x.length === 1)).toBe(true);
  expect(sent).toBe(1);
  expect(await w.balance(kai)).toBe(usd(10));
});
