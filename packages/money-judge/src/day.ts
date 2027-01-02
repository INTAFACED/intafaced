import { freePort } from '@intafaced/feature-test-kit';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { CALM, Dice, ORDINARY, Provider, RARE, RpcError, secondOf, Usdc, World, type ProviderOptions } from '@intafaced/pretend-chain';
import { hexOf, messageOf } from '@intafaced/feature-kit';
import { keccak256 } from 'viem';
import { by, type DayClock } from './clock.js';
import { Book, usd, type Complaint } from './book.js';
import { LinkVault } from './link-vault.js';
import { whoPays } from './leaves.js';
import type { Act, Part, PartKind, Town } from './part.js';
import { betweenServices, People, type Human } from './people.js';
import { Station, type Cut } from './power.js';

export interface DayOptions {
  readonly seed: number;
  readonly steps: number;
  /** What everybody of this day tells the time by. */
  readonly clock: DayClock;
  readonly parts: readonly {
    readonly kind: PartKind;
    /** The folder of the service, built. A planted mistake is a copy of it. */
    readonly folder: string;
    /** An empty database with its tables. */
    readonly database: string;
  }[];
  readonly live?: (line: string) => void;
  /** How bad the network is. `any`: by the seed, never worse than on a usual day. */
  readonly network?: 'any' | 'calm' | 'ordinary' | 'rare';
  /** One of the scenes of a part, in place of the random steps. Nothing goes wrong in it but what it does itself. */
  readonly scene?: string | undefined;
  /** More than the four of an ordinary day. */
  readonly people?: number;
  /** So many days in a row, each with `steps` of its own. In the evening nothing goes wrong, and the night is a day long. */
  readonly nights?: number;
  readonly evening?: (one: NetworkEvening) => void;
}
/** What the network holds in one evening, in millionths of a dollar. */
export interface NetworkEvening {
  readonly day: number;
  readonly date: string;
  /** In the wallets of everybody here. */
  readonly have: string;
  /** In links that nobody has collected yet. */
  readonly waits: string;
  /** Everything that anybody was ever given. The two before it are as much. */
  readonly came: string;
  readonly payments: number;
  /** Still under way, or planned. */
  readonly open: number;
  readonly starts: number;
  readonly wrong: number;
  readonly ms: number;
}
export interface Day {
  readonly seed: number;
  readonly complaints: readonly Complaint[];
  readonly log: readonly string[];
  /** What the network was asked last, when something was wrong. */
  readonly told: string;
  readonly deals: number;
  readonly moved: number;
  /** Of each part: how many payments were meant, and how many of them a block ever held. */
  readonly went: Readonly<Record<string, readonly [meant: number, went: number]>>;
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
export const playDay = (options: DayOptions): Promise<Day> => by(options.clock, () => play(options));
async function play(options: DayOptions): Promise<Day> {
  const began = performance.now();
  const { seed, clock, scene } = options;
  const steps = scene === undefined ? options.steps : 0;
  const dice = new Dice(`day ${seed}`);
  const world = new World({ chainId: 84532, speed: 'brisk', seed, start: Math.floor(clock.now / 1000) });
  world.onTime = (ms) => clock.reaches(ms);
  const usdc = new Usdc(world, TOKEN);
  const vault = world.add(new LinkVault(world.chainId, usdc.address));
  const book = new Book(world, usdc, vault);
  book.live = options.live ?? null;
  const people = new People(String(seed), betweenServices(seed));
  const names =
    options.people === undefined ? ['ada', 'ben', 'cleo', 'dan'] : Array.from({ length: options.people }, (_, i) => `p${i + 1}`);
  const all = names.map((name) => people.add(name));
  /** So many do something at the same moment. */
  const busy = Math.max(1, Math.round(all.length / 8));
  await people.listen();
  const folder = mkdtempSync(join(tmpdir(), 'money-judge-'));
  const services = new Map<string, string>();
  const town: Town = {
    seed,
    dice,
    world,
    usdc,
    book,
    people,
    services,
    folder,
    power: (service) => power(service),
    rounds: () => rounds(),
    turn: async () => {
      await world.blocks(2);
      await rounds();
      await Promise.all(parts.map((part) => part.unsettled()));
    },
  };
  book.power = (): { on: boolean; starts: number } => power('svc-money');

  const { network: how = 'any' } = options;
  const kind = scene !== undefined ? 'calm' : how === 'any' ? dice.one(['calm', 'ordinary'] as const) : how;
  const providers: Provider[] = [];
  const stations: Station[] = [];
  const heads: number[] = [];
  /** Those that ask for the last final block with each look. They also ask for the newest one between two looks, whenever somebody buys. */
  const asksFinal = new Set<number>();
  const parts: Part[] = [];
  /** Parts by which people pay nothing themselves today. */
  const quiet = new Set<string>();
  const asksOf = ({ kind: { asks = [] } }: (typeof options.parts)[number]): number => asks.length;
  // Each knows from the beginning which of the others are there.
  for (const { kind: part } of options.parts) services.set(part.service, `http://127.0.0.1:${await freePort()}`);
  for (const { kind: part, folder: home, database } of [...options.parts].sort((a, b) => asksOf(a) - asksOf(b))) {
    const own: Station[] = [];
    for (let left = scene === undefined && dice.chance(0.3) ? 2 : 1; left > 0; left--) {
      const i = stations.length;
      const first = own.length === 0 ? services.get(part.service) : undefined;
      const url = first ?? `http://127.0.0.1:${await freePort()}`;
      const provider = new Provider(world, { ...MIXES[kind], seed: `${seed} ${i}` });
      const station = new Station({
        name: `${part.service} ${own.length + 1}`,
        folder: home,
        command: [process.execPath, ...clock.words, 'dist/index.js'],
        database,
        ready: '/ready',
        url,
        env: {
          JUDGE_CLOCK: clock.file,
          APP_ENV: 'test',
          NODE_ENV: 'test',
          LOG_LEVEL: 'error',
          ...part.settings(town, await provider.listen()),
        },
      });
      heads.push(0);
      provider.onQuestion = ({ method, params }) => {
        if (method === 'eth_getBlockByNumber') {
          if (params[0] === 'finalized') asksFinal.add(i);
          if (params[0] === (asksFinal.has(i) ? 'finalized' : 'latest')) heads[i] = (heads[i] ?? 0) + 1;
        }
        // With two of them the other one can have been told something newer.
        const pays = method === 'eth_sendRawTransaction' && own.length === 1 ? whoPays(params[0], book) : undefined;
        if (pays !== undefined) {
          for (const part of parts) part.handsIn?.(pays);
          book.must(
            '5 off',
            !pays.who.hasAccount || people.told.get(`${part.service} ${pays.who.key}`) === false,
            () => `${pays.name} was sent, and nobody had just said that ${pays.who.key} hasn't frozen everything`,
          );
        }
        if (!station.asks(method === 'eth_sendRawTransaction')) throw new RpcError(-32000, 'nobody is there to hear it');
      };
      providers.push(provider);
      stations.push(station);
      own.push(station);
    }
    const opened = part.open(town, own);
    parts.push(opened);
    if (opened.isQuiet === true) quiet.add(part.name);
  }
  const everyPart = (does: (part: Part) => Promise<unknown>) => Promise.all(parts.map(does));

  /** When the last round began. A service goes by the earlier of its two newest looks, so only the round after that one shows it this time for sure. */
  let before = 0;
  /** Every service that runs has looked at the network from beginning to end since now. */
  const rounds = async (most = 5_000): Promise<boolean> => {
    const from = [...heads];
    const final = secondOf(world.final);
    for (const end = performance.now() + most; performance.now() < end; await sleep(4))
      if (stations.every((s, i) => !s.on || (heads[i] ?? 0) >= (from[i] ?? 0) + 2)) {
        [book.seen, before] = [before, final];
        return true;
      }
    return false;
  };
  const power = (service: string): { on: boolean; starts: number } => {
    const own = stations.filter((s) => s.name.startsWith(`${service} `));
    return { on: own.some((s) => s.on), starts: own.reduce((sum, s) => sum + s.starts, 0) };
  };
  /** Whoever asks another service is ready only once that one answers. */
  const starts = async (station: Station): Promise<void> => {
    for (const other of stations.slice(0, stations.indexOf(station))) {
      other.plan(null);
      await other.start();
    }
    // The network goes on meanwhile. A service that comes back waits until its node has seen what it had seen itself, and one that is some blocks late needs new ones.
    const goes = setInterval(() => void world.blocks(1).catch(() => undefined), 3_000);
    await station.start().finally(() => clearInterval(goes));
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
  const who = (): Human => dice.one(all);
  const acts: readonly Act[] = [
    ...parts.flatMap((part) => part.acts),
    {
      weight: 3,
      does: async () => {
        const [from, to] = [who(), who()];
        const units = (usdc.units(from.address) * BigInt(dice.whole(1, 90))) / 100n;
        if (from === to || units === 0n) return;
        book.elsewhere.add(usdc.pay(from.address, to.address, units));
        book.say(`${from.key} pays ${to.key} ${usd(units)} from another app`);
      },
    },
    { weight: 2, does: async () => book.gives(who(), BigInt(dice.whole(1, 50_000_000))) },
    {
      weight: 3,
      does: async () => {
        const frozen = all.filter((h) => h.frozen.now);
        const one = frozen.length > 0 && dice.chance(0.75) ? dice.one(frozen) : who();
        people.freeze(one, !one.frozen.now);
        book.say(`${one.key} ${one.frozen.now ? 'freezes' : 'thaws'} everything`);
      },
    },
    {
      weight: 2,
      does: async () => {
        people.freezes = people.freezes !== 'fine' ? 'fine' : dice.chance(0.75) ? 'broken' : 'silent';
        book.say(`whoever knows about a freeze is ${people.freezes}`);
      },
    },
  ];
  const act = () => dice.byWeight(acts, ({ weight }) => weight).does();
  const network = async (): Promise<void> => {
    if (dice.chance(0.65)) await world.blocks(dice.whole(1, 3));
    if (dice.chance(0.08) && world.replaceable > 1) {
      // Others make blocks at the same moment, so how many can still be replaced is only known when it happens.
      const upTo = dice.whole(1, Math.min(6, world.replaceable - 1));
      const keep = dice.one(['all', 'none', 0.5] as const);
      await world.replace({ blocks: { upTo }, keep });
      book.replaced = world.seconds;
      book.say(`the network replaces up to ${upTo} blocks and keeps ${keep}`);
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
    for (const h of all) book.gives(h, BigInt(dice.whole(5_000_000, 120_000_000)));
    await world.blocks(16);
    await Promise.all(stations.map((s) => s.start()));
    book.live?.('the service runs');
    if (scene === undefined) await everyPart((part) => part.begins());
    else {
      const plays = parts.flatMap((part) => part.scenes?.[scene] ?? []);
      if (plays.length !== 1) throw new Error(`${plays.length} parts of this day have a scene called ${scene}`);
      for (const part of parts) part.front.faults = false;
      // The others begin as on any day: whoever keeps the promises says nothing before every part has told it of its own.
      for (const part of parts) if (part.scenes?.[scene] === undefined) await part.begins();
      for (const play of plays) await play();
      await everyPart((part) => part.looks());
      book.look();
    }
    const step = async (i: number): Promise<void> => {
      book.step = i;
      book.live?.(`step ${i}`);
      const station = dice.one(stations);
      if (dice.chance(0.16) && station.on) {
        const planned = cut();
        station.plan(planned);
        book.say(`(the ${planned.what} goes at ${planned.at} ${planned.nth}, ${planned.side})`);
      }
      const at = busy * (dice.chance(0.3) ? dice.whole(2, 4) : 1);
      await Promise.all([...Array.from({ length: at }, act), dice.chance(0.25) ? network() : null]);
      if (dice.chance(0.4)) await everyPart((part) => part.front.arrive(2));
      // Nobody changes their name while somebody is writing to them: what they meant then would be anybody's guess.
      if (dice.chance(0.05) && parts.every((part) => part.front.late.length === 0)) book.say(people.rename(dice));
      if (dice.chance(0.7)) await network();
      if (dice.chance(0.6)) await rounds(400);
      // It comes back by itself after a while: a day in which nobody can say that nothing is frozen is a day in which hardly anything is paid.
      if (people.freezes !== 'fine' && dice.chance(0.25)) {
        people.freezes = 'fine';
        book.say('whoever knows about a freeze is fine');
      }
      for (const s of stations) {
        if (dice.chance(0.5)) s.plan(null);
        if (!s.on && dice.chance(0.7)) await starts(s);
      }
      await everyPart((part) => part.looks());
      book.look();
    };
    const calms = async (): Promise<void> => {
      book.say('nothing goes wrong any more');
      for (const part of parts) part.front.faults = false;
      world.full = false;
      people.freezes = 'fine';
      for (const provider of providers) provider.calm = true;
      for (const s of stations) s.plan(null);
      for (const s of stations) await starts(s);
      await everyPart((part) => part.front.arrive());
    };
    /** Whatever is under way has its time. What still is then goes on tomorrow: it has to end by the last day, and not by tonight. */
    const evening = async (day: number, began: number, wrong: number): Promise<void> => {
      await calms();
      await everyPart(async (part) => part.finishes?.());
      let open: string[] = [];
      for (const end = performance.now() + 20_000; performance.now() < end;) {
        await world.blocks(16);
        await rounds();
        open = (await Promise.all(parts.map((part) => part.unsettled()))).flat();
        if (open.every((what) => what.includes(' is planned'))) break;
      }
      book.isStill = (await rounds()) && (await rounds()) && (await rounds());
      if (book.isStill) await everyPart(async (part) => part.reads?.());
      book.isStill = false;
      book.look();
      const sum = (some: readonly bigint[]): bigint => some.reduce((a, b) => a + b, 0n);
      const have = sum([...all, ...people.guests].map((h) => usdc.units(h.address)));
      const waits = usdc.units(vault.address);
      const came = book.given;
      book.must('1 once', have + waits === came, () => `people have ${usd(have)} and ${usd(waits)} waits in links: ${usd(came)} came in`);
      options.evening?.({
        day,
        date: new Date(clock.now).toISOString().slice(0, 10),
        have: `${have}`,
        waits: `${waits}`,
        came: `${came}`,
        payments: book.deals.filter((deal) => book.moved(deal).length > 0).length,
        open: open.length,
        starts: stations.reduce((n, s) => n + s.starts, 0),
        wrong: book.complaints.length - wrong,
        ms: Math.round(performance.now() - began),
      });
      for (const part of parts) part.front.faults = true;
      for (const provider of providers) provider.calm = false;
      await world.jump(86_400 + 47 * 60);
      book.say('a night goes by');
    };
    const nights = options.nights ?? 1;
    for (let day = 1; day <= nights; day++) {
      const [began, wrong] = [performance.now(), book.complaints.length];
      for (let i = 1; i <= steps; i++) await step((day - 1) * steps + i);
      if (options.nights !== undefined) await evening(day, began, wrong);
    }

    book.step = nights * steps + 1;
    for (const one of all) if (one.frozen.now) people.freeze(one, false);
    await calms();
    // Blocks are taken back once more, and then the network stands still. Whatever arrived in one of them has to be said anew by now.
    const end = new Dice(`day ${seed} end`);
    if (world.replaceable > 1) {
      const keep = end.one(['none', 'all', 0.5] as const);
      await world.replace({ blocks: { upTo: end.whole(1, Math.min(6, world.replaceable - 1)) }, keep });
      book.replaced = world.seconds;
    }
    book.isStill = (await rounds()) && (await rounds()) && (await rounds());
    if (book.isStill) await everyPart(async (part) => part.reads?.());
    book.isStill = false;
    // What has less time left than this needn't make it any more: a try that the network turned down a moment ago has to be made again first.
    const soon = BigInt(world.seconds) + 600n;
    const late = new Set(book.deals.filter((d) => d.validBefore <= soon));
    for (const h of [...all, ...people.guests]) book.gives(h, 1_000_000_000_000n);
    book.calmAt = soon;
    await everyPart(async (part) => part.catchesUp?.());
    await settles(book, { parts, rounds });
    book.look();
    // They had the money by then, so it left, whatever anybody says about it. `late`: its time was over before that. What may rightly stay is only what was
    // over before: the part names what ended it, the book holds that against what people did and what the network has, and nobody is left waiting for it.
    for (const deal of book.deals) {
      if (!deal.yes || deal.stopping || late.has(deal)) continue;
      const ending = parts.map((part) => part.endedBy?.(deal)).find((one) => one !== undefined);
      book.must(
        '7 settles',
        book.moved(deal).length > 0 || (ending !== undefined && book.isOver(deal, ending)),
        () =>
          `${deal.name} was taken and never left${ending ? `, and it isn't so that ${ending.why}` : ''}: ${deal.said ?? 'nothing was said of it'}. ` +
          `Its wallet was short for ${book.wasShort(deal)} seconds on end`,
      );
    }
    await everyPart((part) => part.last());
  } catch (err) {
    failure = err;
    book.complain('7 settles', `the day ended with ${messageOf(err).slice(0, 600)}`);
  } finally {
    await Promise.all(stations.map((s) => s.stop()));
    await Promise.all(providers.map((p) => p.close()));
    people.close();
    rmSync(folder, { recursive: true, force: true });
  }
  const red = book.complaints.length > 0;
  return {
    seed,
    complaints: book.complaints,
    log: [`${kind} network, ${stations.map((one) => one.name).join(', ')}`, ...book.log],
    told: red
      ? `${failure instanceof Error ? `${failure.stack}\n` : ''}${stations.map((s) => s.said.slice(-15).join('')).join('\n')}\n${providers.map((p) => p.told(40)).join('\n')}\n${handed(providers)}`
      : '',
    deals: book.deals.length,
    moved: usdc.movements().length,
    went: Object.fromEntries(
      options.parts
        .filter(({ kind }) => !quiet.has(kind.name))
        .flatMap(({ kind: { name, givesBack } }) =>
          [false, ...(givesBack === true ? [true] : [])].map((isBack) => {
            const own = book.deals.filter((d) => d.part === name && d.isBack === isBack && !d.isTry);
            return [isBack ? `${name}, what goes back` : name, [own.length, own.filter(book.everPaid).length]];
          }),
        ),
    ),
    calls: parts.reduce((sum, part) => sum + part.front.calls, 0),
    starts: stations.reduce((sum, s) => sum + s.starts, 0),
    ms: Math.round(performance.now() - began),
  };
}

/** Everything that our services gave to the network, and what they asked about it afterwards. */
const handed = (providers: readonly Provider[]): string =>
  providers
    .flatMap((p, i) =>
      p.transcript
        .filter((l) => /^eth_(sendRawTransaction|getTransactionByHash|getTransactionReceipt)$/.test(l.method))
        .map((l) => {
          const raw = l.method === 'eth_sendRawTransaction' ? String(l.params[0]) : null;
          const what = raw === null ? String(l.params[0]) : `${keccak256(hexOf(raw))} ${raw.slice(0, 700)}`;
          return `handed ${i + 1}: ${l.n} [${l.second}, block ${l.newest}] ${l.node}${l.fault ? ` (${l.fault})` : ''} ${l.method} ${what} -> ${l.answer}`;
        }),
    )
    .join('\n');

/** So long, and so often looked at from beginning to end, before something that doesn't move is called stuck: on a full machine one look can take many seconds. */
const [QUIET_MS, QUIET_LOOKS, MOST_MS] = [15_000, 10, 180_000];
/** And so long altogether: where always something more is planned, that never ends by itself. */
const LAST_MS = 1_800_000;
/** Time goes on until nothing is under way any more. It may take the service as long as it says it does, and not for ever. */
async function settles(book: Book, { parts, rounds }: { parts: readonly Part[]; rounds: () => Promise<boolean> }): Promise<void> {
  const { world } = book;
  let left: string[] = [];
  const began = performance.now();
  let [since, looks] = [began, 0];
  const isStuck = (): boolean => {
    const ms = performance.now() - since;
    return performance.now() - began > LAST_MS || ms > MOST_MS || (ms > QUIET_MS && looks >= QUIET_LOOKS);
  };
  while (!isStuck()) {
    await world.blocks(16);
    // One that goes by the earlier of two looks, so that a node can't run ahead, needs another two to see the new time.
    const isSeen = (await rounds()) && (await rounds());
    const before = left.join();
    left = (await Promise.all(parts.map((part) => part.unsettled()))).flat();
    // Only looks after which nothing had changed count, and only whole ones.
    looks = left.join() !== before ? 0 : isSeen ? looks + 1 : looks;
    if (left.some((what) => !what.includes(' is planned'))) {
      await sleep(100);
      continue;
    }
    const next = book.nextTime();
    if (next === null && left.length === 0) return;
    // Something is said to come later, and nothing is due any more: that has to change by itself, or it hangs.
    if (next === null) {
      await sleep(100);
      continue;
    }
    book.say(`nothing is under way, and ${next - world.seconds + 5} seconds later the next one is due`);
    await world.jump(next - world.seconds + 5);
    [since, looks] = [performance.now(), 0];
  }
  book.complain(
    '7 settles',
    `after ${looks} looks and ${Math.round((performance.now() - since) / 1000)} quiet seconds: ${[...left]
      .sort((a, b) => Number(a.includes(' is planned')) - Number(b.includes(' is planned')))
      .slice(0, 6)
      .join(' | ')}`,
  );
}
