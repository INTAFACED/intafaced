import type {
  ProtectedAccountAsk,
  ProtectedAccountChange,
  ProtectedAccountToken,
  ProtectedAccountView,
} from '@intafaced/contracts/protocol-protected-account-use-procedures';
import {
  createPublicClient,
  decodeEventLog,
  decodeFunctionData,
  encodeAbiParameters,
  erc20Abi,
  getAddress,
  http,
  isAddressEqual,
  keccak256,
  numberToHex,
  pad,
  parseAbiItem,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';

const { abi } = loadArtifact('AccountKeeper');

/** What the contract has fixed: how it counts a day, and how long something that waited can still be carried out. */
const PIECE = 10_800n;
const PIECES = 9;
export const OPEN = 14 * 86_400;
/** Where the contract keeps what was paid. Its code can't change, and `use.onchain.test.ts` holds this to what `leftToday` says. */
const SPENT_SLOT = 3n;

/** The most blocks a public node gives the events of in one answer, and how many such answers one look takes. */
const BLOCKS = 2_000n;
const READS = 60;
/** Blocks younger than this may still be taken back by the network, so they are read anew each time. */
const YOUNG = 10n;
/**
 * What the contract wrote down is kept for good only once it is so old, about half an hour on Base, and until then it is read anew each time. The node that
 * tells it can be behind the one that tells the newest block, and then it says nothing of it, only less. Kept like that, a payment would be missing for good.
 */
const SURE = 1_000n;
const KEPT_ACCOUNTS = 500;
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const MOST_CAME = 50;
const [MOST_CHANGES, MOST_PAID, MOST_WAITING, MOST_CAPS, MOST_TOKENS] = [150, 50, 30, 40, 20];

const address = z.string().transform((value) => getAddress(value));
const maybe = address.transform((value) => (value === zeroAddress ? null : value));
const hex = z.custom<Hex>((value) => typeof value === 'string' && /^0x[0-9a-fA-F]*$/.test(value));
const seconds = z.coerce.number().int().nonnegative();
const units = z.bigint().transform(String);
const accountSchema = z.object({
  owner: address,
  daily: maybe,
  guardians: z.array(address),
  threshold: z.number(),
  overrule: z.number(),
  frozenUntil: seconds,
  heir: maybe,
  silence: seconds,
  lastSeen: seconds,
  keySeen: seconds,
  heirFrom: seconds,
  next: maybe,
  nextFrom: seconds,
  byGuardians: z.boolean(),
  overrules: z.boolean(),
  claims: units,
});
const termsSchema = z.object({ token: address, perDay: units, total: units, until: seconds, payees: z.array(address) });
const allowancesSchema = z.array(z.object({ who: address, terms: termsSchema }));
const limitSchema = z.tuple([z.bigint(), z.bigint()]);
const capSchema = z.tuple([z.bigint(), z.boolean()]);

/** An address that nobody was ever paid at, to hear what is left for anybody. */
const NOBODY_ELSE: Address = '0x000000000000000000000000000000000000dEaD';

const ASKS = {
  paySlowly: z
    .tuple([address, address, address, units])
    .transform(([, token, to, amount]) => ({ what: 'pay' as const, token, to, amount })),
  setLimit: z
    .tuple([address, address, z.object({ perDay: units, perPayee: units })])
    .transform(([, token, limit]) => ({ what: 'limit' as const, token, ...limit })),
  setCap: z
    .tuple([address, address, address, units])
    .transform(([, token, payee, perDay]) => ({ what: 'cap' as const, token, payee, perDay })),
  setGuardians: z
    .tuple([address, z.array(address), z.number(), z.number()])
    .transform(([, guardians, threshold, overrule]) => ({ what: 'guardians' as const, guardians, threshold, overrule })),
  setHeir: z.tuple([address, maybe, seconds]).transform(([, heir, silence]) => ({ what: 'heir' as const, heir, silence })),
  setOwner: z.tuple([address, address]).transform(([, owner]) => ({ what: 'owner' as const, owner })),
  leave: z.tuple([address, address]).transform(([, to]) => ({ what: 'leave' as const, to })),
};
const isAsk = (name: string): name is keyof typeof ASKS => Object.hasOwn(ASKS, name);

/** What a call that waits would do. One that this build doesn't know is `unknown`, and never nothing. */
export function askOf(call: Hex): ProtectedAccountAsk {
  try {
    const { functionName, args } = decodeFunctionData({ abi, data: call });
    const read = isAsk(functionName) ? ASKS[functionName].safeParse(args) : null;
    return read?.success ? read.data : { what: 'unknown' };
  } catch {
    return { what: 'unknown' };
  }
}

const EVENTS = {
  Made: z.object({ owner: address }).transform((e) => ({ what: 'made' as const, ...e })),
  Asked: z.object({ from: seconds, call: hex }).transform(({ from, call }) => ({ what: 'asked' as const, from, asked: askOf(call) })),
  Stopped: z.object({ until: seconds }).transform(({ until }) => ({ what: 'stopped' as const, until: until || null })),
  Paid: z.object({ token: address, to: address, amount: units, by: address }).transform((e) => ({ what: 'paid' as const, ...e })),
  LimitSet: z.object({ token: address, perDay: units, perPayee: units }).transform((e) => ({ what: 'limit' as const, ...e })),
  CapSet: z.object({ token: address, payee: address, perDay: units }).transform((e) => ({ what: 'cap' as const, ...e })),
  DailySet: z.object({ daily: maybe }).transform((e) => ({ what: 'daily' as const, ...e })),
  GuardiansSet: z
    .object({ guardians: z.array(address), threshold: seconds, overrule: seconds })
    .transform((e) => ({ what: 'guardians' as const, ...e })),
  HeirSet: z.object({ heir: maybe, silence: seconds }).transform((e) => ({ what: 'heir' as const, ...e })),
  OwnerNamed: z
    .object({ newOwner: address, from: seconds, byGuardians: z.boolean(), overrules: z.boolean() })
    .transform(({ newOwner: owner, ...e }) => ({ what: 'named' as const, owner, ...e })),
  Cleared: z.object({}).transform(() => ({ what: 'cleared' as const })),
  HeirWaits: z.object({ heir: address, from: seconds }).transform((e) => ({ what: 'heir waits' as const, ...e })),
  OwnerChanged: z
    .object({ from: address, to: address })
    .transform(({ from: before, to: owner }) => ({ what: 'taken' as const, before, owner })),
  Allowed: termsSchema.extend({ who: address }).transform((e) => ({ what: 'allowed' as const, ...e })),
  StoppedAll: z.object({ by: address }).transform((e) => ({ what: 'stopped all' as const, ...e })),
  Left: z.object({ to: address }).transform((e) => ({ what: 'leave' as const, ...e })),
};
type Told = { [K in keyof typeof EVENTS]: z.output<(typeof EVENTS)[K]> }[keyof typeof EVENTS];
const READERS: ReadonlyMap<string, z.ZodType<Told>> = new Map(Object.entries(EVENTS));

export interface KeeperEvent {
  readonly block: bigint;
  readonly tx: Hex;
  readonly told: Told;
  /** Only of something that was asked for: under which name it waits, and what has to be sent again. */
  readonly asked: { readonly id: Hex; readonly call: Hex } | null;
}
const askedSchema = z.object({ id: hex, call: hex });
/** A guardian agreed to what waits under this name. */
const agreedSchema = z.object({ id: hex, guardian: address });
interface Agreed {
  readonly block: bigint;
  readonly agreed: z.output<typeof agreedSchema>;
}

/** What limits and caps the events have set so far, to tell a raise from what lowers one. */
function limitsSoFar() {
  const limits = new Map<Address, { perDay: bigint; perPayee: bigint }>();
  /** `waited`: it was once more than the limit for every payee, and somebody waited for that. No other cap is ever above that limit. */
  const caps = new Map<string, { perDay: bigint; waited: boolean }>();
  const of = (token: Address) => limits.get(token) ?? { perDay: 0n, perPayee: 0n };
  const most = (token: Address, payee: string, { perPayee } = of(token)) => {
    const cap = caps.get(`${token}${payee}`);
    return cap && (cap.waited || cap.perDay < perPayee) ? cap.perDay : perPayee;
  };
  return {
    clear: () => (limits.clear(), caps.clear()),
    /** Notes it, and says whether anything got less, and for which payees the most a day is still the same. */
    note(told: Extract<Told, { what: 'limit' | 'cap' }>) {
      const was = of(told.token);
      const perDay = BigInt(told.perDay);
      if (told.what === 'cap') {
        const before = most(told.token, told.payee);
        const waited = perDay > before || caps.get(`${told.token}${told.payee}`)?.waited === true;
        caps.set(`${told.token}${told.payee}`, { perDay, waited });
        return { lowers: perDay < before, same: (payee: string) => payee !== told.payee || perDay === before };
      }
      const perPayee = BigInt(told.perPayee);
      limits.set(told.token, { perDay, perPayee });
      return {
        lowers: perDay < was.perDay || perPayee < was.perPayee,
        same: (payee: string) => most(told.token, payee, was) === most(told.token, payee),
      };
    },
  };
}

/**
 * Which of the things that were asked for can still be carried out, as far as the events say. A claim, a stop and a new owner void all of them. What
 * lowers a limit or a cap voids every raise of that token that was asked for, and a raise voids those that were asked on top of the same one.
 * `readyAt` has the last word.
 */
export function stillAsked(events: readonly KeeperEvent[]): readonly KeeperEvent[] {
  let open: KeeperEvent[] = [];
  const set = limitsSoFar();
  for (const one of events) {
    const { told } = one;
    if (told.what === 'stopped' || told.what === 'taken' || told.what === 'leave' || (told.what === 'named' && told.byGuardians)) open = [];
    if (told.what === 'cleared') set.clear();
    if (told.what === 'limit' || told.what === 'cap') {
      const { lowers, same } = set.note(told);
      open = open.filter(({ told: { ...was } }) => {
        if (was.what !== 'asked' || (was.asked.what !== 'limit' && was.asked.what !== 'cap') || was.asked.token !== told.token) return true;
        if (lowers) return false;
        return was.asked.what === 'cap' ? same(was.asked.payee) : told.what === 'cap';
      });
    }
    if (told.what === 'asked') open.push(one);
  }
  // Asked for again after it ran out, it has one name and one time.
  return [...new Map(open.map((one) => [one.asked?.id ?? one.tx, one])).values()];
}

export type KeeperClient = ReturnType<typeof keeperClient>;
/** The contract on one network, and who answers for it. */
export interface Keeper {
  readonly client: KeeperClient;
  readonly keeper: Address;
}
interface At extends Keeper {
  readonly account: Address;
}
interface Looked {
  readonly chainId: number;
  readonly keeper: Address;
  readonly account: Address;
  /** Tokens the app knows, beside those the account itself has had something to do with. */
  readonly known: readonly Address[];
}
export const keeperClient = (url: string) => createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 1, batch: true }) });

const spentSlot = (safe: Address, token: Address, piece: bigint): Hex => {
  const under = (key: Hex, slot: Hex) => keccak256(`${key}${slot.slice(2)}`);
  const word = (value: bigint) => encodeAbiParameters([{ type: 'uint256' }], [value]);
  const by = (who: Address) => word(BigInt(who));
  // Under the zero address the contract counts what went to everybody together.
  return under(word(piece), under(by(zeroAddress), under(by(token), under(by(safe), word(SPENT_SLOT)))));
};

/** So many guardians stop a claim to overrule the main key together with it: the rest are too few then. Zero: none can be made. */
export const standsNeeded = ({ guardians, overrule }: { readonly guardians: readonly unknown[]; readonly overrule: number }): number =>
  overrule === 0 ? 0 : guardians.length - overrule + 1;

export interface LookDeps {
  readonly open: (chainId: number) => KeeperClient;
  /** The first block that can hold something about this account. Null: nobody says, and then older changes may be missing. */
  readonly since: (chainId: number, account: Address) => Promise<bigint | null>;
}
interface Logs {
  readonly events: readonly KeeperEvent[];
  readonly agreed: readonly Agreed[];
}
interface Kept extends Logs {
  readonly from: bigint;
  to: bigint;
  events: readonly KeeperEvent[];
  agreed: readonly Agreed[];
}

export function protectedAccountLook({ open, since }: LookDeps) {
  /** Old events don't change, so each is read once for everybody who looks. */
  const kept = new Map<string, Kept>();
  const times = new Map<string, number>();

  async function logs({ client, ...at }: At, fromBlock: bigint, toBlock: bigint): Promise<Logs> {
    const range = { fromBlock: numberToHex(fromBlock), toBlock: numberToHex(toBlock) };
    // Every event of the contract names its account first, so the node sends only this one's.
    const topics = [null, pad(at.account, { size: 32 })];
    const found = await client.request({ method: 'eth_getLogs', params: [{ address: at.keeper, topics, ...range }] });
    const [events, agreed]: [KeeperEvent[], Agreed[]] = [[], []];
    for (const log of found) {
      const { eventName: name, args } = decodeEventLog({ abi, data: log.data, topics: log.topics });
      const reader = READERS.get(name ?? '');
      if (log.blockNumber === null || log.transactionHash === null) continue;
      const block = BigInt(log.blockNumber);
      if (name === 'Agreed') agreed.push({ block, agreed: agreedSchema.parse(args) });
      if (!reader) continue;
      const asked = name === 'Asked' ? askedSchema.parse(args) : null;
      events.push({ block, tx: log.transactionHash, told: reader.parse(args), asked });
    }
    return { events, agreed };
  }

  async function history(at: At, chainId: number, head: bigint) {
    const key = `${chainId}:${at.account}`;
    let mine = kept.get(key);
    if (!mine) {
      const first = await since(chainId, at.account);
      const from = first ?? (head > BLOCKS ? head - BLOCKS : 0n);
      mine = { from, to: from - 1n, events: [], agreed: [] };
      if (kept.size >= KEPT_ACCOUNTS) for (const oldest of [...kept.keys()].slice(0, 1)) kept.delete(oldest);
      kept.set(key, mine);
    }
    const settled = head > SURE ? head - SURE : 0n;
    for (let read = 0; read < READS && mine.to < settled; read++) {
      const [from, to] = [mine.to + 1n, mine.to + BLOCKS < settled ? mine.to + BLOCKS : settled];
      const more = await logs(at, from, to);
      // Two looks at once read the same blocks: only the one that comes first counts them.
      if (mine.to + 1n !== from) continue;
      mine.events = [...mine.events, ...more.events];
      mine.agreed = [...mine.agreed, ...more.agreed];
      mine.to = to;
    }
    if (mine.to < settled) return { events: mine.events, agreed: mine.agreed, whole: false };
    const young = mine.to < head ? await logs(at, mine.to + 1n, head) : { events: [], agreed: [] };
    const all = [...mine.events, ...young.events];
    return { events: all, agreed: [...mine.agreed, ...young.agreed], whole: all[0]?.told.what === 'made' };
  }

  /** `head`: the newest block. One that can still be taken back is asked for each time, because another one with another time can take its place. */
  async function timeOf(client: KeeperClient, { chainId, block, head }: { chainId: number; block: bigint; head: bigint }): Promise<number> {
    const key = `${chainId}:${block}`;
    const known = times.get(key);
    if (known !== undefined) return known;
    const { timestamp } = await client.getBlock({ blockNumber: block });
    if (times.size > 5_000) times.clear();
    if (block + YOUNG <= head) times.set(key, Number(timestamp));
    return Number(timestamp);
  }

  /** What was paid in during the last blocks that one answer holds. Left out where it can't be read whole: then nobody takes silence for "nothing came". */
  async function cameTo(
    { client, account }: At,
    tokens: readonly Address[],
    chainId: number,
    head: bigint,
  ): Promise<Pick<ProtectedAccountView, 'came'>> {
    const from = head >= BLOCKS ? head - BLOCKS + 1n : 0n;
    try {
      const [since, logs] = await Promise.all([
        timeOf(client, { chainId, block: from, head }),
        client.getLogs({ address: [...tokens], event: TRANSFER, args: { to: account }, fromBlock: from, toBlock: head, strict: true }),
      ]);
      const some = logs.filter(({ args }) => args.value > 0n && !isAddressEqual(args.from, account));
      if (some.length > MOST_CAME) return {};
      const all = await Promise.all(
        some.map(async ({ address: token, args, blockNumber: block, transactionHash: tx }) => ({
          token: getAddress(token),
          from: args.from,
          amount: String(args.value),
          at: await timeOf(client, { chainId, block, head }),
          tx,
          block: Number(block),
        })),
      );
      return { came: { since, tokens: [...tokens], all } };
    } catch {
      return {};
    }
  }

  const look = async ({ chainId, keeper, account, known }: Looked): Promise<ProtectedAccountView> => {
    const client = open(chainId);
    const { number: blockNumber, timestamp } = await client.getBlock();
    const now = Number(timestamp);
    // Everything of one look is of one block, so no figure is from before a payment and another from after it.
    const read = (functionName: string, args: readonly unknown[]) =>
      client.readContract({ address: keeper, abi, functionName, args, blockNumber });
    const raw = accountSchema.parse(await read('accountOf', [account]));
    const given = raw.owner === zeroAddress ? [] : allowancesSchema.parse(await read('allowancesOf', [account]));
    const { events: all, agreed, whole } = await history({ client, keeper, account }, chainId, blockNumber);

    const paid = all.filter((one) => one.told.what === 'paid').slice(-MOST_PAID);
    const other = all.filter((one) => one.told.what !== 'paid').slice(-MOST_CHANGES);
    const changes = await Promise.all(
      [...paid, ...other]
        .sort((a, b) => all.indexOf(b) - all.indexOf(a))
        .map(async ({ told, block, tx }): Promise<ProtectedAccountChange> => ({
          ...told,
          at: await timeOf(client, { chainId, block, head: blockNumber }),
          tx,
          block: Number(block),
        })),
    );
    const of = { now, block: Number(blockNumber) };
    if (raw.owner === zeroAddress) return { ...of, state: null, tokens: [], waiting: [], changes, whole };

    const { heirFrom, next, nextFrom, byGuardians, overrules, frozenUntil, claims, keySeen, ...state } = raw;
    const until = nextFrom + OPEN;
    const waiting = (
      await Promise.all(
        stillAsked(all)
          .slice(-MOST_WAITING)
          .map(async ({ asked, block }) => {
            if (!asked) return [];
            const from = Number(await read('readyAt', [asked.id]));
            // Done already, it is zero there, and that is long over.
            if (now >= from + OPEN) return [];
            // Asked for again later it has the same name, and a word from before that was for the one that is over.
            const by = agreed.findLast((one) => one.agreed.id === asked.id && one.block >= block)?.agreed.guardian;
            const since = await timeOf(client, { chainId, block, head: blockNumber });
            const what = { id: asked.id, from, until: from + OPEN, call: asked.call, asked: askOf(asked.call), since };
            return [by === undefined ? what : { ...what, agreedBy: by }];
          }),
      )
    ).flat();

    const named = all.flatMap(({ told }) => ('token' in told ? [told.token] : []));
    const every = [...new Set([zeroAddress, ...known.map((one) => getAddress(one)), ...named])];
    const looked = every.slice(0, MOST_TOKENS);
    const came = cameTo(
      { client, keeper, account },
      looked.filter((one) => one !== zeroAddress),
      chainId,
      blockNumber,
    );
    const tokens = await Promise.all(
      looked.map(async (token): Promise<ProtectedAccountToken> => {
        const native = isAddressEqual(token, zeroAddress);
        const ask = { address: token, abi: erc20Abi, blockNumber } as const;
        const [holds, symbol, decimals, limit, ...spent] = await Promise.all([
          (native
            ? client.getBalance({ address: account, blockNumber })
            : client.readContract({ ...ask, functionName: 'balanceOf', args: [account] })
          ).catch(() => null),
          native ? null : client.readContract({ ...ask, functionName: 'symbol' }).catch(() => null),
          native ? 18 : client.readContract({ ...ask, functionName: 'decimals' }).catch(() => null),
          read('limitOf', [account, token]),
          ...Array.from({ length: PIECES }, (_, i) =>
            client.getStorageAt({ address: keeper, slot: spentSlot(account, token, timestamp / PIECE - BigInt(i)), blockNumber }),
          ),
        ]);
        const [perDay, perPayee] = limitSchema.parse(limit);
        const gone = spent.reduce((sum, word) => sum + BigInt(word ?? '0x0'), 0n);
        const payees = [...new Set(all.flatMap(({ told }) => (told.what === 'cap' && told.token === token ? [told.payee] : [])))].slice(
          -MOST_CAPS,
        );
        const caps = await Promise.all(
          payees.map(async (payee) => {
            const [cap, set] = capSchema.parse(await read('capOf', [account, token, payee]));
            return set ? [{ payee, perDay: String(cap) }] : [];
          }),
        );
        return {
          token,
          symbol: symbol?.replace(/[^\x20-\x7e]/g, '').slice(0, 24) || null,
          decimals: decimals !== null && decimals <= 36 ? decimals : null,
          holds: holds === null ? null : String(holds),
          perDay: String(perDay),
          perPayee: String(perPayee),
          left: String(gone < perDay ? perDay - gone : 0n),
          caps: caps.flat(),
        };
      }),
    );
    return {
      ...of,
      state: {
        ...state,
        ...(keySeen === 0 ? {} : { keySeen }),
        heirFrom: heirFrom === 0 ? null : heirFrom,
        next: next && now < until ? { owner: next, from: nextFrom, until, byGuardians, overrules } : null,
        stand: standsNeeded(state),
        disputedUntil: now < frozenUntil ? frozenUntil : null,
        claim: claims,
        allowances: await Promise.all(
          given.map(async ({ who, terms }) => ({
            who,
            ...terms,
            // To one of those it may pay. What an address alone may get is its own limit, and the contract has the last word.
            left: units.parse(await read('leftFor', [account, who, terms.token, terms.payees[0] ?? NOBODY_ELSE])),
          })),
        ),
      },
      tokens,
      waiting,
      changes,
      whole: whole && every.length <= MOST_TOKENS && paid.length + other.length === all.length,
      ...(await came),
    };
  };

  /** Every payment like this one, out of everything that the contract ever wrote down about the account. */
  const paidBy = async ({
    chainId,
    keeper,
    account,
    of,
  }: Omit<Looked, 'known'> & { readonly of: Readonly<Record<'by' | 'token' | 'to' | 'amount', string>> }) => {
    const client = open(chainId);
    const { number: head } = await client.getBlock();
    const { events, whole } = await history({ client, keeper, account }, chainId, head);
    const like = events.filter(
      ({ told }) => told.what === 'paid' && told.by === of.by && told.token === of.token && told.to === of.to && told.amount === of.amount,
    );
    return { block: Number(head), whole, txs: [...new Set(like.map(({ tx }) => tx))].toReversed().slice(0, MOST_PAID) };
  };
  return { look, paidBy };
}
