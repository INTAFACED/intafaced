import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as call from '@intafaced/personal-pay-contract';
import { until } from '@intafaced/feature-test-kit';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { signWith, usd, World, type Human } from './support/world.js';

let w: World;
let people: Human[];
beforeAll(async () => {
  w = await World.create();
  await w.start();
  people = [await w.person('ada', { dollars: 100 }), await w.person('ben', { dollars: 10 }), await w.person('cleo', { dollars: 50 })];
});
afterAll(() => w?.stop());

/** The service in a process of its own, until it is dead or this test ends it. */
function run(...words: string[]) {
  const child = spawn(process.execPath, ['--import', 'tsx', ...words], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, ...w.env },
    stdio: 'ignore',
  });
  const gone = new Promise<string | null>((resolve) => child.once('exit', (_, signal) => resolve(signal)));
  return { gone, end: () => child.kill('SIGKILL') };
}
const ready = () =>
  until(
    'the service to be ready',
    () =>
      fetch(`${w.url}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
        (r) => r.status,
        () => 0,
      ),
    { good: (s) => s === 200, seconds: 60 },
  );

it.each(['written', 'sent'])(
  'killed right after something was %s, it goes on where it was, and every dollar is where it belongs',
  async (point) => {
    const [ada, ben, cleo] = people;
    if (!ada || !ben || !cleo) throw new Error('nobody there');
    const before = await Promise.all(people.map((p) => w.balance(p)));
    await w.running?.close();
    const first = run('test/support/killed-at.ts', point);
    await ready();
    const [a, b] = [randomUUID(), randomUUID()];
    const made = await w.ok(ada, call.SENDS_CREATE, { body: { id: a, to: 'ben', amount: '10', note: '' } });
    const claimKey = privateKeyToAccount(generatePrivateKey());
    const link = await w.ok(cleo, call.LINKS_CREATE, {
      body: { id: b, claimKey: claimKey.address, amount: '20', note: '', openForDays: 3 },
    });
    const { code } = link.link;
    const [paySigned, linkSigned] = [await w.sign(ada, made.toSign), await w.sign(cleo, link.toSign)];
    // The answers may get lost with it. The same calls again have to be harmless.
    await Promise.allSettled([
      w.ask(ada, call.PAYMENT_SIGN, { at: { id: a }, body: paySigned }),
      w.ask(cleo, call.LINK_SIGN, { at: { code }, body: linkSigned }),
    ]);
    expect(await first.gone).toBe('SIGKILL');

    const second = run('src/index.ts');
    await ready();
    await w.ok(ada, call.PAYMENT_SIGN, { at: { id: a }, body: paySigned });
    await w.ok(cleo, call.LINK_SIGN, { at: { code }, body: linkSigned });
    await w.until('the link to be open', () => w.link(ben, code), 'open');
    const { claim } = await w.ok(ben, call.LINK_READ, { at: { code } });
    if (claim === null) throw new Error('it can’t be collected');
    await w.ok(ben, call.LINK_COLLECT, { at: { code }, body: { signature: await signWith(claimKey, claim) } });
    await until('all of it to arrive', () => w.balance(ben), { good: (x) => x >= (before[1] ?? 0n) + usd(30), seconds: 60 });
    await w.chain.finish();
    await w.until('the payment to be final', () => w.payment(ada, a), 'paid');
    await w.until('the link to be over', () => w.link(cleo, code), 'collected');
    await w.chain.mine(3);
    const after = await Promise.all(people.map((p) => w.balance(p)));
    expect(after.map((x, i) => x - (before[i] ?? 0n))).toEqual([-usd(10), usd(30), -usd(20)]);
    second.end();
    await second.gone;
    await w.start();
  },
);
