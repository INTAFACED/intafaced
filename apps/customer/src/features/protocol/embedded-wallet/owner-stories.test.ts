/**
 * Stories that nobody wrote down: a node that forgets, lags, lies or says nothing, a service that loses answers or gets a request late, tabs, another device,
 * fees that rise, sign-outs, replaced blocks, all at once and in any order. Whatever happens: one press is never two transactions, "sent" and "nothing was
 * sent" are never wrong, and nobody is locked out for good.
 *   SEED=7 STORIES=5000 vitest run owner-stories
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CHAIN, network, ourService, TO, hex, type Raw } from './owner-transaction.testkit';
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { WAITS_MS } from './last-sent';
import type { ClientResult, NodeRead } from './provider-client';

type Sender = typeof import('./owner-transaction');
interface Page {
  readonly it: Sender;
  readonly walletOf: (who: string | null) => void;
}
const freshPage = async (): Promise<Page> => {
  vi.resetModules();
  const it = await import('./owner-transaction');
  return { it, walletOf: (await import('./leaving')).walletOf };
};

/** The same numbers for the same seed, on every machine. */
function dice(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, of: <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]! };
}

interface Press {
  readonly value: number;
  readonly nonce: number;
  on: number;
  /** What the person heard last. `lost`: nobody can say. */
  said: 'sent' | 'nothing sent' | 'lost' | null;
}

const account = privateKeyToAccount(generatePrivateKey());
let pages: Page[] = [];
const held = new Set<string>();
/** Two tabs of one browser share it, and another device doesn't. */
const locks = {
  async request(name: string, _how: object, work: (lock: object | null) => Promise<unknown>) {
    if (held.has(name)) return work(null);
    held.add(name);
    try {
      return await work({ name });
    } finally {
      held.delete(name);
    }
  },
};
const DEVICE = [0, 0, 1];
const callOf = (value: bigint) => viem.keccak256(viem.stringToHex(callWords({ chainId: CHAIN, to: TO, value, data: '0x' })));

async function story(seed: number, signed: Map<string, string>): Promise<string[]> {
  const d = dice(seed);
  const log: string[] = [];
  let clock = Date.UTC(2026, 11, 31);
  const chain = network();
  const ours = ourService(chain, account.address, () => clock);
  const { service } = ours;
  for (const { walletOf } of pages) {
    walletOf(null);
    walletOf('alice');
  }
  const events: Record<string, () => void> = {
    block: () => chain.mine(),
    'block and block': () => (chain.mine(), chain.mine()),
    'replaced block': () => chain.undo(),
    'forgets all that waits': () => chain.forget(),
    'falls behind': () => void (chain.at.behind = true),
    'catches up': () => void (chain.at.behind = false),
    'says nothing': () => void (chain.at.dead = true),
    'answers again': () => ((chain.at.dead = false), (chain.at.lies = undefined)),
    lies: () => void (chain.at.lies = d.of([false, true, '0x0', {}, [], { hash: `0x${'ab'.repeat(32)}` }])),
    'gets dearer': () => void (chain.at.price = (chain.at.price * d.of([11n, 15n, 40n])) / 10n),
    'gets cheaper': () => void (chain.at.price = 10n ** 9n),
    'service takes': () => ((service.does = 'takes'), (service.away = false)),
    'service loses answers': () => void (service.does = 'dies after'),
    'service loses requests': () => void (service.does = 'dies before'),
    'service gets it late': () => void (service.does = 'is late'),
    'service refuses': () => void (service.does = 'refuses'),
    'service is away': () => void (service.away = true),
    'no signature is left': () => void (service.may = 'share_used'),
    'there is one again': () => void (service.may = null),
    'the wallet is emptied': () => void (chain.at.has = 0n),
    'the wallet is filled': () => void (chain.at.has = 10n ** 18n),
    'what was late arrives': () => ours.arrives(),
    minutes: () => void (clock += d.of([1, 3, 6]) * 60_000),
  };
  const names = Object.keys(events);
  /** Most of the time nothing happens, or something mends. */
  let calm = false;
  const jolt = (p: number) => {
    if (calm || !d.chance(p)) return;
    const name = d.chance(0.35)
      ? d.of(['answers again', 'service takes', 'catches up', 'block', 'there is one again', 'the wallet is filled'])
      : d.of(names);
    log.push(`  ${name}`);
    events[name]!();
  };
  const read: NodeRead = async (...asked) => {
    jolt(0.03);
    return chain.read(...asked);
  };
  /** What each page was told is sent. It goes with a sign-out. */
  const sure = new Map<Page, Set<string>>();
  /** Whatever somebody may still be waiting for keeps its number for its time, and nothing is put behind it. */
  const begins = (page: Page, known: ReturnType<typeof ours.notes>, { nonce = 0, value = 0n }: { nonce?: number; value?: bigint }) => {
    if (known.some((one) => one.nonce === nonce && one.call === callOf(value))) return;
    for (const one of known) {
      if (one.nonce < chain.at.most || one.call === callOf(value)) continue;
      if (one.nonce < nonce && !sure.get(page)?.has(one.hash)) wrong(`${value} was begun behind one that nobody can say anything about`);
      if (one.nonce === nonce && clock < one.at + WAITS_MS) wrong(`${value} was begun in the place of one that may still arrive`);
    }
  };
  const deps = (page: Page, known = ours.notes()) => ({
    read: page.it.withNumberBack(read, ours.door.handedIn, () => clock),
    door: ours.door,
    viem: async () => viem as never,
    now: () => clock,
    async wait(ms: number) {
      clock += ms;
      jolt(0.2);
    },
    async sign(unsigned: string): Promise<ClientResult<unknown>> {
      jolt(0.1);
      if (!calm && d.chance(0.05)) return { ok: false, failure: 'passkey' };
      if (!calm && d.chance(0.03)) return { ok: false, failure: 'down' };
      begins(page, known, viem.parseTransaction(unsigned as Raw));
      const kept = signed.get(unsigned) ?? (await account.signTransaction(viem.parseTransaction(unsigned as Raw) as never));
      signed.set(unsigned, kept);
      return { ok: true, data: kept };
    },
  });
  const presses: Press[] = [];
  const wrong = (what: string): never => {
    throw new Error(`story ${seed}: ${what}\n${log.join('\n')}`);
  };
  const who = { address: account.address, walletId: 'sub/wallet' };
  const press = async (on: number, before?: Press): Promise<Press | null> => {
    const page = pages[on]!;
    const next =
      before?.nonce ?? Number((await deps(page).read('eth_getTransactionCount', [account.address, 'pending'], CHAIN)) ?? Number.NaN);
    if (Number.isNaN(next)) return null;
    const one: Press = before ?? { value: presses.length + 1, nonce: next, on, said: null };
    if (!before) presses.push(one);
    const said = await page.it.sendAsOwner(deps(page), who, { chainId: CHAIN, to: TO, data: '0x', value: hex(one.value), nonce: next });
    log.push(`page ${on} ${before ? 'again' : 'press'} ${one.value} at ${next}: ${JSON.stringify(said)}`);
    if (said.ok) {
      if (!chain.ever.has(said.data.hash)) wrong(`"sent" was said about ${one.value}, and no network ever had it`);
      one.said = 'sent';
      sure.set(page, new Set([...(sure.get(page) ?? []), said.data.hash]));
    } else if (said.nothingSent) one.said = 'nothing sent';
    else one.said = 'lost';
    return one;
  };

  for (let step = 0; step < 14; step += 1) {
    jolt(0.7);
    const on = d.of([0, 0, 1, 2]);
    const open = presses.filter((one) => one.said === 'lost' && one.on === on);
    if (d.chance(0.08)) {
      const [out, back] = [d.chance(0.5) ? 'bob' : null, 'alice'];
      log.push(`device ${DEVICE[on]} signs out`);
      pages.forEach(({ walletOf }, n) => DEVICE[n] === DEVICE[on] && (walletOf(out), walletOf(back)));
      // Whoever signs in again takes longer for it than a request on its way.
      ours.arrives();
      pages.forEach((page, n) => DEVICE[n] === DEVICE[on] && sure.delete(page));
      // An order that is half-way is found again, and most other things that were pressed aren't on the screen any more.
      for (const one of presses) if (DEVICE[one.on] === DEVICE[on] && d.chance(0.5)) one.on = -1;
    } else if (d.chance(0.12)) {
      const other = d.of([0, 1, 2].filter((n) => n !== on));
      vi.stubGlobal('navigator', DEVICE[other] === DEVICE[on] ? { locks } : {});
      await Promise.all([press(on), press(other)]);
      vi.stubGlobal('navigator', { locks });
    } else await press(on, open.length > 0 && d.chance(0.7) ? d.of(open) : undefined);
  }

  // Everything mends. Whoever is still waiting gets an answer, and whoever wants something new gets it through.
  for (const name of [
    'there is one again',
    'the wallet is filled',
    'answers again',
    'service takes',
    'catches up',
    'what was late arrives',
    'gets cheaper',
    'block',
    'block',
  ])
    events[name]!();
  calm = true;
  let last: Press | null = null;
  for (let n = 0; n < 8 && last?.said !== 'sent'; n += 1) {
    clock += 6 * 60_000;
    const page = pages[0]!;
    const next = Number(await deps(page).read('eth_getTransactionCount', [account.address, 'pending'], CHAIN));
    if (last?.said !== 'lost') last = { value: 10_000, nonce: next, on: 0, said: null };
    const said: ClientResult<{ hash: string }> = await page.it.sendAsOwner(deps(page), who, {
      chainId: CHAIN,
      to: TO,
      data: '0x',
      value: hex(last.value),
      nonce: last.nonce,
    });
    log.push(`at last: ${JSON.stringify(said)}`);
    last.said = said.ok ? 'sent' : said.nothingSent ? 'nothing sent' : 'lost';
  }
  for (let n = 0; n < 30 && chain.waiting.size > 0; n += 1) chain.mine();
  ours.arrives();
  chain.mine();
  const inBlocks = [...chain.mined.values()].map((raw) => Number(viem.parseTransaction(raw).value));
  if (last?.said !== 'sent' || !inBlocks.includes(10_000)) wrong('nothing new gets through any more, with everything mended');
  for (const one of presses) {
    const times = inBlocks.filter((value) => value === one.value).length;
    if (times > 1) wrong(`${one.value} was pressed once and went in ${times} times`);
    if (one.said === 'nothing sent' && times > 0) wrong(`"nothing was sent" was said about ${one.value}, and it is in a block`);
  }
  return log;
}

describe('whatever happens around a press', () => {
  beforeAll(async () => {
    vi.stubGlobal('navigator', { locks });
    pages = [await freshPage(), await freshPage(), await freshPage()];
  });
  afterAll(() => void vi.unstubAllGlobals());

  const [from, all] = [Number(process.env['SEED'] ?? 1), Number(process.env['STORIES'] ?? 400)];
  it(
    `one press is at most one transaction, and what is said of it is true, in ${all} stories from ${from}`,
    { timeout: 60_000 + all * 200 },
    async () => {
      const signed = new Map<string, string>();
      const met = new Set<string>();
      for (let seed = from; seed < from + all; seed += 1)
        for (const line of await story(seed, signed)) met.add(/"failure":"(\w+)"|"ok":true/.exec(line)?.[0] ?? '');
      // Stories in which nothing goes wrong would prove nothing.
      for (const what of ['"ok":true', '"failure":"in_doubt"', '"failure":"down"', '"failure":"replaced"'])
        expect([...met]).toContain(what);
    },
  );
});
