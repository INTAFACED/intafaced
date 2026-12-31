import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { CALM, Dice, ORDINARY, Provider, RARE, RpcError, Usdc, World, type ProviderOptions } from '@intafaced/pretend-chain';
import { messageOf } from '@intafaced/feature-kit';
import { Book, usd, type Complaint } from './book.js';
import { LinkVault } from './link-vault.js';
import { PeoplePay } from './parts/people-pay.js';
import { People, pretendKey, type Human } from './people.js';
import { Station, type Cut } from './power.js';

export interface DayOptions {
  readonly seed: number;
  readonly steps: number;
  /** The folder of the service, built. A planted mistake is a copy of it. */
  readonly folder: string;
  /** An empty database with its tables. */
  readonly database: string;
  /** How bad the network is. `any`: by the seed, never worse than on a usual day. */
  readonly live?: (line: string) => void;
  readonly network?: 'any' | 'calm' | 'ordinary' | 'rare';
}
export interface Day {
  readonly seed: number;
  readonly complaints: readonly Complaint[];
  readonly log: readonly string[];
  /** What the network was asked last, when something was wrong. */
  readonly told: string;
  readonly deals: number;
  readonly moved: number;
  readonly calls: number;
  readonly starts: number;
  readonly ms: number;
}

const TOKEN = '0x000000000000000000000000000000000000d011';
const MIXES: Readonly<Record<'calm' | 'ordinary' | 'rare', Omit<ProviderOptions, 'seed' | 'again'>>> = {
  calm: CALM,
  ordinary: { ...ORDINARY, late: { chance: 0.05, ms: 60 } },
  rare: { ...RARE, late: { chance: 0.05, ms: 60 } },
};

/**
 * One day of four people who pay each other, on a network that can change its mind, with a service that can lose its power between any two steps, and
 * sometimes with two of it at once. After every step the judge looks. In the end nothing goes wrong any more, and then everything has to be settled.
 */
export async function playDay(options: DayOptions): Promise<Day> {
  const began = Date.now();
  const { seed, steps } = options;
  const dice = new Dice(`day ${seed}`);
  const world = new World({ chainId: 84532, speed: 'brisk', seed, start: Math.floor(began / 1000) });
  const usdc = new Usdc(world, TOKEN);
  const vault = world.add(new LinkVault(world.chainId, usdc.address));
  const book = new Book(world, usdc, vault);
  book.live = options.live ?? null;
  const people = new People(String(seed));
  const all = ['ada', 'ben', 'cleo', 'dan'].map((name) => people.add(name));
  await people.listen();
  const dir = mkdtempSync(join(tmpdir(), 'money-judge-'));
  const keyFile = join(dir, 'relayer.json');
  writeFileSync(keyFile, JSON.stringify({ relayer: pretendKey(`${seed} relayer`) }), { mode: 0o600 });

  const kind = options.network === undefined || options.network === 'any' ? dice.one(['calm', 'ordinary'] as const) : options.network;
  const count = dice.chance(0.3) ? 2 : 1;
  const providers: Provider[] = [];
  const stations: Station[] = [];
  const heads: number[] = [];
  for (let i = 0; i < count; i++) {
    const provider = new Provider(world, { ...MIXES[kind], seed: `${seed} ${i}` });
    const station = new Station({
      name: `svc-personal-pay ${i + 1}`,
      folder: options.folder,
      command: [process.execPath, 'dist/index.js'],
      database: options.database,
      ready: '/ready',
      env: {
        ...people.door.settings,
        APP_ENV: 'test',
        NODE_ENV: 'test',
        LOG_LEVEL: 'error',
        PERSONAL_PAY_RPC_URL: await provider.listen(),
        PERSONAL_PAY_TOKEN: TOKEN,
        PERSONAL_PAY_RELAYER_KEY_FILE: keyFile,
        PERSONAL_PAY_POLL_MS: '20',
        PERSONAL_PAY_RETRY_SECONDS: '1',
        IDENTITY_URL: people.url,
        PROTOCOL_URL: people.url,
      },
    });
    heads.push(0);
    provider.onQuestion = ({ method, params }) => {
      if (method === 'eth_getBlockByNumber' && params[0] === 'latest') heads[i] = (heads[i] ?? 0) + 1;
      if (!station.asks(method === 'eth_sendRawTransaction')) throw new RpcError(-32000, 'nobody is there to hear it');
    };
    providers.push(provider);
    stations.push(station);
  }
  const pay = new PeoplePay({ book, people, dice, token: TOKEN }, stations);

  /** Every service that runs has looked at the network from beginning to end since now. */
  const rounds = async (most = 5_000): Promise<boolean> => {
    const from = [...heads];
    for (const end = Date.now() + most; Date.now() < end; await sleep(4))
      if (stations.every((s, i) => !s.on || (heads[i] ?? 0) >= (from[i] ?? 0) + 2)) return true;
    return false;
  };
  const cut = (): Cut => {
    const at = dice.one(['database', 'database', 'commit', 'commit', 'network', 'sending'] as const);
    return {
      at,
      nth: at === 'database' ? dice.whole(1, 60) : at === 'network' ? dice.whole(1, 30) : at === 'commit' ? dice.whole(1, 8) : 1,
      side: dice.one(['before', 'after'] as const),
      what: dice.chance(0.75) ? 'service' : 'line',
    };
  };
  const some =
    <T>(list: readonly T[], work: (one: T) => Promise<unknown>) =>
    async (): Promise<unknown> =>
      list.length === 0 ? undefined : work(dice.one(list));
  const who = (): Human => dice.one(all);
  /** Mostly what is new: an old one has had its turns. */
  const recent = <T>(list: readonly T[]): readonly T[] => (dice.chance(0.8) ? list.slice(-4) : list);
  const acts: readonly (readonly [number, () => Promise<unknown>])[] = [
    [20, () => pay.send(who())],
    [6, () => pay.ask(who())],
    [3, () => pay.bill(who())],
    [4, () => pay.repeat(who())],
    [6, () => pay.makeLink(who())],
    [8, () => some(recent(pay.pays), (p) => pay.goesOn(p))()],
    [12, () => some(recent(pay.pays.filter((p) => p.asked !== null)), (p) => pay.goesOn(p))()],
    [4, () => some(recent(pay.repeats), (r) => pay.repeatGoesOn(r))()],
    [3, () => some(recent(pay.links), (l) => pay.linkGoesOn(l))()],
    [9, () => some(recent(pay.links), (l) => pay.collect(who(), l))()],
    [4, () => some(recent(pay.links), (l) => pay.takeBack(l))()],
    [7, () => some(recent(pay.pays), (p) => pay.stop(p))()],
    [3, () => some(recent(pay.repeats), (r) => pay.stopRepeat(r))()],
    [4, () => some(recent(pay.pays), (p) => pay.ends(p))()],
    [3, () => some(recent(pay.pays), (p) => pay.otherTerms(p))()],
    [4, () => pay.snoop()],
    [5, () => pay.outcomes(3)],
    [
      3,
      async () => {
        const [from, to] = [who(), who()];
        const units = (usdc.units(from.address) * BigInt(dice.whole(1, 90))) / 100n;
        if (from === to || units === 0n) return;
        book.elsewhere.add(usdc.pay(from.address, to.address, units));
        book.say(`${from.key} pays ${to.key} ${usd(units)} from another app`);
      },
    ],
    [2, async () => usdc.give(who().address, BigInt(dice.whole(1, 50_000_000)))],
  ];
  const act = () => dice.byWeight(acts, ([weight]) => weight)[1]();
  const network = async (): Promise<void> => {
    if (dice.chance(0.65)) await world.blocks(dice.whole(1, 3));
    if (dice.chance(0.08) && world.replaceable > 1) {
      const blocks = dice.whole(1, Math.min(6, world.replaceable - 1));
      const keep = dice.one(['all', 'none', 0.5] as const);
      await world.replace({ blocks, keep });
      book.replaced = world.seconds;
      book.say(`the network replaces ${blocks} blocks and keeps ${keep}`);
    }
    if (dice.chance(0.04)) {
      const seconds = dice.one([60, 1_800, 3_700, 90_000, 260_000]);
      await world.jump(seconds);
      book.say(`${seconds} seconds later`);
    }
    if (dice.chance(0.03)) world.full = !world.full;
  };

  let failure: unknown = null;
  try {
    for (const h of all) usdc.give(h.address, BigInt(dice.whole(5_000_000, 120_000_000)));
    await world.blocks(16);
    await Promise.all(stations.map((s) => s.start()));
    book.live?.('the service runs');
    await Promise.all(all.map((h) => pay.overview(h)));
    for (let i = 1; i <= steps; i++) {
      book.step = i;
      book.live?.(`step ${i}`);
      const station = dice.one(stations);
      if (dice.chance(0.16) && station.on) {
        const planned = cut();
        station.plan(planned);
        book.say(`(the ${planned.what} goes at ${planned.at} ${planned.nth}, ${planned.side})`);
      }
      const at = dice.chance(0.3) ? dice.whole(2, 4) : 1;
      await Promise.all([...Array.from({ length: at }, act), dice.chance(0.25) ? network() : null]);
      if (dice.chance(0.4)) await pay.front.arrive(2);
      // Nobody changes their name while somebody is writing to them: what they meant then would be anybody's guess.
      if (dice.chance(0.05) && pay.front.late.length === 0) book.say(people.rename(dice));
      if (dice.chance(0.7)) await network();
      if (dice.chance(0.6)) await rounds(400);
      for (const s of stations) {
        if (dice.chance(0.5)) s.plan(null);
        if (!s.on && dice.chance(0.7)) await s.start();
      }
      await Promise.all(all.filter(() => dice.chance(0.5)).map((h) => pay.overview(h)));
      book.look();
    }

    book.step = steps + 1;
    book.say('nothing goes wrong any more');
    pay.front.faults = false;
    world.full = false;
    for (const provider of providers) provider.calm = true;
    for (const s of stations) {
      s.plan(null);
      await s.start();
    }
    await pay.front.arrive();
    const late = new Set(book.deals.filter((d) => d.validBefore <= BigInt(world.seconds) + 60n));
    for (const h of all) usdc.give(h.address, 1_000_000_000_000n);
    await settles(book, { pay, rounds });
    book.look();
    await pay.last(late);
  } catch (err) {
    failure = err;
    book.complain('8 settles', `the day ended with ${messageOf(err).slice(0, 600)}`);
  } finally {
    await Promise.all(stations.map((s) => s.stop()));
    await Promise.all(providers.map((p) => p.close()));
    people.close();
    rmSync(dir, { recursive: true, force: true });
  }
  const red = book.complaints.length > 0;
  return {
    seed,
    complaints: book.complaints,
    log: [`${kind} network, ${count} of the service`, ...book.log],
    told: red
      ? `${failure instanceof Error ? `${failure.stack}\n` : ''}${stations.map((s) => s.said.slice(-15).join('')).join('\n')}\n${providers.map((p) => p.told(40)).join('\n')}`
      : '',
    deals: book.deals.length,
    moved: usdc.movements().length,
    calls: pay.front.calls,
    starts: stations.reduce((sum, s) => sum + s.starts, 0),
    ms: Date.now() - began,
  };
}

/** Time goes on until nothing is under way any more. It may take the service as long as it says it does, and not for ever. */
async function settles(book: Book, { pay, rounds }: { pay: PeoplePay; rounds: () => Promise<boolean> }): Promise<void> {
  const { world } = book;
  let left: string[] = [];
  for (let end = Date.now() + 15_000; Date.now() < end;) {
    await world.blocks(16);
    await rounds();
    left = await pay.unsettled();
    if (left.some((what) => !what.includes(' is planned'))) {
      await sleep(100);
      continue;
    }
    const next = pay.nextTime();
    if (next === null && left.length === 0) return;
    if (next !== null) await world.jump(next - world.seconds + 5);
    end = Date.now() + 15_000;
  }
  book.complain('8 settles', `after 15 quiet seconds: ${left.slice(0, 6).join(' | ')}`);
}
