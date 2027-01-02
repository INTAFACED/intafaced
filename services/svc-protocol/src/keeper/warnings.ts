import { PROTECTED_ACCOUNTS_FOLLOWED, type ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { Payload } from '@intafaced/events';
import {
  createPublicClient,
  decodeFunctionData,
  getAddress,
  http,
  parseAbiItem,
  recoverTypedDataAddress,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { OWN_AFTER_HOURS, type OwnAccounts } from './own-account.js';

export type Warning = Payload<'protocolProtectedAccountWarned'>;
type Ready = Extract<ProtectedAccountPlace, { state: 'ready' }>;

export interface Followed {
  readonly userId: string;
  readonly chainId: number;
  readonly account: Address;
  /** The last block whose events this person was told. */
  readonly seenBlock: bigint;
  readonly silenceSaid: string | null;
  readonly createdAt: Date;
  /** Keys that this person showed they hold, by a signature. A main key stands nowhere else with them. */
  readonly keys: readonly Address[];
  /** The key that owns it and that they showed for this very account, so it is theirs. Null: they never said so, or another key owns it by now. */
  readonly own: Address | null;
  /** The one before it: an account stops being theirs at once, and that it was taken is told only some blocks later. For nothing but the warnings. */
  readonly ownWas: Address | null;
  /** How often it was theirs and then wasn't any more. */
  readonly ownEnded: number;
}

export interface FollowStore {
  /** False when the person follows as many as they may. Followed already: true, and only a key they hadn't shown yet is added. */
  add(
    row: Pick<Followed, 'userId' | 'chainId' | 'account' | 'seenBlock'> & { readonly sinceBlock: bigint; readonly key: Address | null },
    most: number,
  ): Promise<boolean>;
  /** The first block that anybody who follows this account knows of. */
  since(chainId: number, account: Address): Promise<bigint | null>;
  remove(row: Pick<Followed, 'userId' | 'chainId' | 'account'>): Promise<void>;
  of(userId: string): Promise<readonly Followed[]>;
  on(chainId: number): Promise<readonly Followed[]>;
  /** Moves on only those who were told, never back. */
  told(rows: readonly Followed[], block: bigint): Promise<void>;
  saidSilence(row: Followed, said: string): Promise<void>;
}

export interface KeeperLog {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly block: bigint;
  readonly key: string;
}
const isHexText = (value: unknown): value is Hex => typeof value === 'string' && /^0x[0-9a-fA-F]*$/.test(value);
const address = z.string().transform((value) => getAddress(value));
const accountState = z.object({
  owner: address,
  daily: address,
  next: address,
  guardians: z.array(address),
  heir: address,
  lastSeen: z.coerce.number().int(),
  silence: z.coerce.number().int(),
  heirFrom: z.coerce.number().int(),
  /** Goes up with every new owner, and never down. */
  claims: z.coerce.string(),
});
export type AccountState = Readonly<z.infer<typeof accountState>> & {
  /** Who has an allowance. They keep it on their list and hear nothing about it: what its owner does there is none of their business. */
  readonly allowed?: readonly Address[];
};
const allowedSchema = z.array(z.object({ who: address }));
const args = z.record(z.string(), z.unknown());
export interface WatchedChain {
  head(): Promise<{ block: bigint; at: number }>;
  logs(keeper: Address, from: bigint, to: bigint): Promise<readonly KeeperLog[]>;
  /** `block`: as it was then. Without one, as it is now. */
  account(keeper: Address, account: Address, block?: bigint): Promise<AccountState>;
  /** In which of the newest blocks it was made. Null: it is older. */
  madeIn(keeper: Address, account: Address): Promise<bigint | null>;
}

/** The most blocks a public node gives the events of in one answer. */
const BLOCKS = 2_000n;
/** The app follows an account right after it was made. */
const MADE_READS = 5;
const MADE = parseAbiItem('event Made(address indexed safe, address indexed owner)');
const { abi } = loadArtifact('AccountKeeper');
const TOLD = ['Asked', 'Agreed', 'DailySet', 'Allowed', 'StoppedAll', 'OwnerNamed', 'Stopped', 'OwnerChanged', 'HeirWaits'];
/** Nothing is said about these, but they begin or end that somebody is in it. */
const CHANGES_WHO = ['Made', 'GuardiansSet', 'HeirSet', 'Cleared', 'Left'];
const events = abi.filter((one) => one.type === 'event' && [...TOLD, ...CHANGES_WHO].includes(one.name));

/** Whether an account names one of these: its key, the next one, the wallet for every day, a friend or the heir. */
export function isIn(
  { owner, daily, next, heir, guardians }: Pick<AccountState, 'owner' | 'daily' | 'next' | 'heir' | 'guardians'>,
  who: readonly string[],
): boolean {
  const named = new Set([owner, daily, next, heir, ...guardians].filter((one) => one !== zeroAddress).map((one) => one.toLowerCase()));
  return who.some((one) => named.has(one.toLowerCase()));
}

/** The same, or it gives one of them an allowance. That keeps it on their list, and is no reason to tell them anything. */
const namesAny = (state: AccountState, who: readonly string[]): boolean =>
  isIn(state, who) || (state.allowed ?? []).some((one) => who.some((x) => x.toLowerCase() === one.toLowerCase()));

/**
 * Whether it is their own, by the key that they showed for this very account and by nothing that the account says: its owner can name anybody's wallet as
 * the everyday one, a friend or the next owner. `state` null: an older node can't say any more, and then what they showed counts.
 */
export const ownedBy = (
  { own, ownWas }: Pick<Followed, 'own' | 'ownWas'>,
  state: Pick<AccountState, 'owner'> | null,
): Pick<Warning, 'own'> => ((state === null ? own !== null : state.owner === own || state.owner === ownWas) ? { own: true } : {});

/** What a key signs so that whoever is signed in as this person hears about its accounts. It can do nothing else, and for nobody else. */
export const keyIsTyped = ({ chainId, keeper, person }: { chainId: number; keeper: Address; person: string }) =>
  ({
    domain: { name: 'INTAFACED protected account', version: '1', chainId, verifyingContract: keeper },
    types: { Warn: [{ name: 'person', type: 'string' }] },
    primaryType: 'Warn',
    message: { person },
  }) as const;
export interface KeyShown {
  readonly key: string;
  readonly signature: string;
}

export function watchedChain(url: string): WatchedChain {
  const client = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 1 }) });
  return {
    async head() {
      const { number, timestamp } = await client.getBlock();
      return { block: number, at: Number(timestamp) };
    },
    async logs(at, fromBlock, toBlock) {
      const logs = await client.getLogs({ address: at, events, fromBlock, toBlock });
      return logs.map((log) => ({
        name: String(log.eventName),
        args: args.parse(log.args),
        block: log.blockNumber,
        key: `${log.transactionHash}:${log.logIndex}`,
      }));
    },
    async account(at, account, blockNumber) {
      const read = (functionName: string) =>
          client.readContract({ address: at, abi, functionName, args: [account], ...(blockNumber === undefined ? {} : { blockNumber }) }),
        [state, allowed] = await Promise.all([read('accountOf'), read('allowancesOf')]);
      return { ...accountState.parse(state), allowed: allowedSchema.parse(allowed).map(({ who }) => who) };
    },
    async madeIn(at, account) {
      let toBlock = await client.getBlockNumber();
      for (let read = 0; read < MADE_READS; read++) {
        const fromBlock = toBlock >= BLOCKS ? toBlock - BLOCKS + 1n : 0n;
        const [made] = await client.getLogs({ address: at, event: MADE, args: { safe: account }, fromBlock, toBlock });
        if (made) return made.blockNumber;
        if (fromBlock === 0n) return null;
        toBlock = fromBlock - 1n;
      }
      return null;
    },
  };
}

function askedFor(call: unknown): Warning['warning'] {
  if (!isHexText(call)) return 'change_asked';
  try {
    const { functionName } = decodeFunctionData({ abi, data: call });
    return functionName === 'paySlowly' ? 'payment_asked' : functionName === 'leave' ? 'leave_asked' : 'change_asked';
  } catch {
    return 'change_asked';
  }
}

export function warningOf({ name, args: told }: Pick<KeeperLog, 'name' | 'args'>): Pick<Warning, 'warning' | 'from'> | null {
  const at = (time: unknown) => new Date(Number(time) * 1000).toISOString();
  const from = () => at(told.from);
  switch (name) {
    case 'Asked':
      return { warning: askedFor(told.call), from: from() };
    case 'Agreed':
      return { warning: 'friend_agreed', from: from() };
    case 'OwnerNamed':
      return { warning: told.overrules === true ? 'owner_overruled' : 'owner_named', from: from() };
    case 'Stopped':
      // Only while it is open whose the account is. Otherwise a stop is the end of the matter.
      return Number(told.until) > 0 ? { warning: 'claim_stopped', from: at(told.until) } : null;
    case 'HeirWaits':
      return { warning: 'heir_waits', from: from() };
    case 'OwnerChanged':
      return { warning: 'owner_changed', from: null };
    case 'DailySet':
      return { warning: 'daily_changed', from: null };
    case 'Allowed':
      // One that ended takes nothing any more.
      return BigInt(String(told.perDay)) > 0n ? { warning: 'allowance_given', from: null } : null;
    case 'StoppedAll':
      return { warning: 'all_stopped', from: null };
    default:
      return null;
  }
}

/**
 * Whether it only says how the account was made: the everyday wallet it began with is no change of one. Only the first of that transaction is that:
 * a wallet can do several things in one, and whatever else came with it is told like any.
 */
export function isMade(log: KeeperLog, all: readonly KeeperLog[]): boolean {
  const of = ({ key, args: { safe } }: KeeperLog): string => `${key.split(':')[0]}:${String(safe).toLowerCase()}`,
    same = all.filter((one) => of(one) === of(log));
  return same.some((one) => one.name === 'Made') && ['DailySet', 'Allowed'].some((name) => same.find((one) => one.name === name) === log);
}

/**
 * Whoever takes an account over says all of it again, so the network names an everyday wallet that may be the one of before. That there is none any more
 * the word about the new main key says already, or the one that everything was stopped. Not known: false, because a word too many is better than none.
 */
async function isSaidAlready(
  log: KeeperLog,
  all: readonly KeeperLog[],
  before: () => Promise<AccountState | null | undefined>,
): Promise<boolean> {
  const { daily } = log.args;
  if (log.name !== 'Allowed' && (log.name !== 'DailySet' || typeof daily !== 'string')) return false;
  const here = all.filter((one) => one.block === log.block && String(one.args.safe).toLowerCase() === String(log.args.safe).toLowerCase()),
    tx = log.key.split(':')[0],
    beside = (name: string) => here.filter((one) => one.name === name && one.key.split(':')[0] === tx);
  // The terms of an everyday wallet come with its name, and that one is told.
  if (log.name === 'Allowed')
    return beside('DailySet').some((one) => String(one.args.daily).toLowerCase() === String(log.args.who).toLowerCase());
  if (daily === zeroAddress && (beside('OwnerChanged').length > 0 || beside('StoppedAll').length > 0)) return true;
  const last = here.slice(0, here.indexOf(log)).findLast((one) => one.name === 'DailySet'),
    was = last ? last.args.daily : (await before())?.daily;
  return typeof was === 'string' && was.toLowerCase() === String(daily).toLowerCase();
}

/** How much of the silence has to pass before each word about it, in percent, the last one first. */
const SILENCE_WORDS = [90, 75, 50];

/** What to say about a silence, named by when it began, so that the same word is said once and a new silence starts over. */
export function silenceWord(
  state: Pick<AccountState, 'heir' | 'silence' | 'lastSeen' | 'heirFrom'>,
  now: number,
): { said: string; from: string } | null {
  const { heir, silence, lastSeen, heirFrom } = state;
  if (heir === zeroAddress || silence === 0 || heirFrom !== 0) return null;
  const percent = SILENCE_WORDS.find((part) => (now - lastSeen) * 100 >= silence * part);
  return percent === undefined
    ? null
    : { said: `silence:${lastSeen}:${percent}`, from: new Date((lastSeen + silence) * 1000).toISOString() };
}

export interface WarningDeps {
  readonly places: () => Promise<readonly ProtectedAccountPlace[]>;
  readonly store: FollowStore;
  readonly open: (chainId: number) => WatchedChain;
  /** The wallets this person is known to hold here. */
  readonly walletsOf: (userId: string) => Promise<readonly string[]>;
  /** Has to throw when the word wasn't taken: then it is said again. */
  readonly publish: (warning: Warning) => Promise<void>;
  readonly onError: (err: unknown, chainId: number) => void;
  /** Null: no account is taken for anybody's own, so nobody is told of one. */
  readonly own: Pick<OwnAccounts, 'note' | 'forget'> | null;
  /** Stays this many blocks behind, so that a block the network takes back is not told. */
  readonly behind?: bigint;
  /** Reads this many blocks again each round, and says what wasn't said yet: a node that lags gives no events and no error. */
  readonly again?: bigint;
}
/** About two minutes on Base. */
const AGAIN = 60n;

/** A node keeps at least so many blocks as they were. */
const KEPT_BLOCKS = 100n;
/** How many answers of that size one round takes. */
const READS = 100;
const HOUR = 3_600;

export class ProtectedAccountWarnings {
  private readonly silenceAt = new Map<number, number>();
  /** Whose silence couldn't be looked at or said, on each network. They are asked again at the next round, and nobody waits for them. */
  private readonly silenceLeft = new Map<number, ReadonlySet<string>>();
  /** Accounts to which something happened, on each network, until everybody who follows them was looked at. Absent at first: it is all of them. */
  private readonly unchecked = new Map<number, Set<string>>();

  /** The words that were taken, and those that were nobody's, with their block. It is only to say less: after a restart a word goes out again under its key. */
  private readonly handed = new Map<number, Map<string, bigint>>();

  constructor(private readonly deps: WarningDeps) {}

  /** One chain that doesn't answer keeps nobody on another one waiting. */
  async tick(): Promise<void> {
    for (const place of await this.deps.places()) {
      if (place.state !== 'ready') continue;
      try {
        await this.look(place);
      } catch (err) {
        this.deps.onError(err, place.chainId);
      }
    }
  }

  private say(row: Pick<Followed, 'userId' | 'chainId' | 'account'>, key: string, word: Pick<Warning, 'warning' | 'from' | 'own'>) {
    const { userId, chainId, account } = row;
    const warningKey = `protected-account:${chainId}:${account.toLowerCase()}:${key}:${userId}`;
    return this.deps.publish({ userId, chainId, account, ...word, warningKey });
  }

  private async look({ chainId, keeper: at, waits }: Ready): Promise<void> {
    const keeper = getAddress(at);
    const rows = withAllKeys(await this.deps.store.on(chainId));
    if (rows.length === 0) return;
    const chain = this.deps.open(chainId);
    const head = await chain.head();
    const last = head.block - (this.deps.behind ?? 0n);
    const back = last - (this.deps.again ?? AGAIN);
    /** Up to here nothing can come any more. Only this much is noted as told, and only then does anybody go. */
    const settled = back > 0n ? back : 0n;
    const changed = this.unchecked.get(chainId) ?? new Set(rows.map((row) => row.account.toLowerCase()));
    this.unchecked.set(chainId, changed);
    const handed = this.handed.get(chainId) ?? new Map<string, bigint>();
    this.handed.set(chainId, handed);
    const failed = await this.events(
      { rows, changed, handed },
      { last, settled },
      {
        logs: (from, to) => chain.logs(keeper, from, to),
        // An older node may not know any more how it was that long ago, and then they rather hear a word too many.
        stood: (account, block) =>
          chain.account(keeper, account, block).catch((err: unknown) => {
            if (last - block < KEPT_BLOCKS) throw err;
            return null;
          }),
        stands: (account) => chain.account(keeper, account),
      },
      // No events now is no reason to keep a word about a silence back.
    ).catch((why: unknown) => ({ why }));
    let broke: { readonly why: unknown } | null = failed;

    /** Something happened there a moment ago, so whose it is gets looked at now, and not at the next round about a silence. */
    const moved = new Set(changed);
    // Whoever an event took out of the account has heard of it, and hears no more. As it was at that block, so that nobody goes before their last word.
    const out = new Set<Followed>();
    for (const account of new Set(rows.map((row) => row.account))) {
      if (!changed.has(account.toLowerCase())) continue;
      // Who began to follow after that block may have been named after it too, or the account is that new: they are looked at once the block is theirs.
      const old = failed ? [] : rows.filter((row) => row.account === account && row.seenBlock <= settled);
      try {
        const left = await this.without(old, () => chain.account(keeper, account, settled));
        // Out at that block, and back since: the heir who takes it over right after they lost it. They stay, and are looked at again. So does whoever
        // came and went since, until they were told.
        const away = await this.without(left, () => chain.account(keeper, account, last));
        const gone = await this.without(away, () => chain.account(keeper, account, head.block));
        for (const row of gone) out.add(row);
        if (gone.length === left.length && rows.every((row) => row.account !== account || old.includes(row)))
          changed.delete(account.toLowerCase());
      } catch (why) {
        // It stays among the changed ones, and keeps nobody at another account waiting.
        broke ??= { why };
      }
    }
    // Nobody goes without a word: a key of theirs that we don't know may hold it now, and then only they can tell us.
    for (const row of out)
      try {
        // Whoever showed a key while this round was running is looked at with it, in the next one.
        const now = withAllKeys(await this.deps.store.of(row.userId)).find((one) => one.chainId === chainId && one.account === row.account);
        if (now?.keys.some((key) => !row.keys.includes(key))) {
          out.delete(row);
          changed.add(row.account.toLowerCase());
        } else if (now) await this.leave(row, 'left_out');
      } catch (why) {
        out.delete(row);
        changed.add(row.account.toLowerCase());
        broke ??= { why };
      }

    // A silence lasts months on a real account and minutes on a test one: look often enough for either.
    const due = head.at >= (this.silenceAt.get(chainId) ?? 0),
      again = this.silenceLeft.get(chainId),
      left = new Set<string>();
    for (const row of rows) {
      const one = `${row.userId}:${row.account}`;
      if (out.has(row) || !(due || again?.has(one) || moved.has(row.account.toLowerCase()))) continue;
      try {
        const now = await chain.account(keeper, row.account);
        if (row.own !== null && row.own !== now.owner) await this.deps.own?.forget(row, row.own);
        const word = isIn(now, await this.held(row)) ? silenceWord(now, head.at) : null;
        if (!word || word.said === row.silenceSaid) continue;
        await this.say(row, word.said, { warning: 'silence', from: word.from, ...ownedBy(row, now) });
        await this.deps.store.saidSilence(row, word.said);
      } catch (why) {
        left.add(one);
        broke ??= { why };
      }
    }
    this.silenceLeft.set(chainId, left);
    if (due) this.silenceAt.set(chainId, head.at + Math.min(HOUR, Math.floor(waits.silence / 20)));
    if (broke) throw broke.why;
  }

  private held = async ({ userId, keys }: Pick<Followed, 'userId' | 'keys'>): Promise<readonly string[]> => [
    ...keys,
    ...(await this.deps.walletsOf(userId)),
  ];

  /** Those of them whom the account doesn't name as it stood then. */
  private async without(rows: readonly Followed[], read: () => Promise<AccountState>): Promise<readonly Followed[]> {
    if (rows.length === 0) return rows;
    const state = await read();
    const inIt = await Promise.all(rows.map(async (row) => namesAny(state, await this.held(row))));
    return rows.filter((_, i) => !inIt[i]);
  }

  /** `changed` gets every account to which something happened, in small letters. Answers with what kept a word from being taken: that word comes again. */
  private async events(
    { rows, changed, handed }: { readonly rows: readonly Followed[]; readonly changed: Set<string>; readonly handed: Map<string, bigint> },
    { last, settled }: { readonly last: bigint; readonly settled: bigint },
    {
      logs,
      stood,
      stands,
    }: {
      readonly logs: (from: bigint, to: bigint) => Promise<readonly KeeperLog[]>;
      readonly stood: (account: Address, block: bigint) => Promise<AccountState | null>;
      readonly stands: (account: Address) => Promise<AccountState>;
    },
  ): Promise<{ readonly why: unknown } | null> {
    /** As it was before that block and as it was after it. Somebody whom neither names has nothing to do with what happened in it. */
    const about = new Map<string, Promise<readonly (AccountState | null)[]>>();
    const around = (account: Address, block: bigint) => {
      const known = about.get(`${account}:${block}`) ?? Promise.all([stood(account, block - 1n), stood(account, block)]);
      about.set(`${account}:${block}`, known);
      return known;
    };
    const nows = new Map<string, Promise<AccountState>>();
    const standsNow = (account: Address) => {
      const known = nows.get(account) ?? stands(account);
      nows.set(account, known);
      return known;
    };
    /**
     * A node that no longer knows how it was: then a word too many is better than none, but not to whoever only has an allowance there, and never showed
     * that it is theirs. What its owner does is none of their business.
     */
    const onlyAllowed = async (row: Followed, held: readonly string[]): Promise<boolean> => {
      if (row.own !== null || row.ownWas !== null) return false;
      const now = await standsNow(row.account);
      return namesAny(now, held) && !isIn(now, held);
    };
    /** Null: it was nobody's business of theirs. */
    const wasIn = async (row: Followed, block: bigint): Promise<Pick<Warning, 'own'> | null> => {
      const [states, held] = await Promise.all([around(row.account, block), this.held(row)]);
      if (!states.some((state) => state !== null && isIn(state, held)) && (!states.includes(null) || (await onlyAllowed(row, held))))
        return null;
      // Whoever owned it until that very block lost it there, and it is their word more than anybody's.
      return states.map((state) => ownedBy(row, state)).find((one) => one.own) ?? {};
    };
    let failed: { readonly why: unknown; readonly block: bigint } | null = null;
    let from = rows.reduce((least, row) => (row.seenBlock < least ? row.seenBlock : least), rows[0]?.seenBlock ?? last) + 1n;
    for (let read = 0; read < READS && from <= last; read++) {
      const to = from + BLOCKS - 1n < last ? from + BLOCKS - 1n : last;
      const all = await logs(from, to);
      for (const log of all) {
        const safe = String(log.args.safe).toLowerCase();
        changed.add(safe);
        const word = isMade(log, all) ? null : warningOf(log);
        if (!word) continue;
        for (const row of rows) {
          const key = `${log.key}:${safe}:${row.userId}`,
            // Nobody's by the keys they had then. With one they showed since, it is looked at again.
            nobodys = `${key}:${row.keys.join()}`;
          if (row.account.toLowerCase() !== safe || row.seenBlock >= log.block || handed.has(key) || handed.has(nobodys)) continue;
          try {
            const theirs = await wasIn(row, log.block);
            const news = theirs && !(await isSaidAlready(log, all, async () => (await around(row.account, log.block))[0]));
            if (news) await this.say(row, log.key, { ...word, ...theirs });
            handed.set(theirs ? key : nobodys, log.block);
          } catch (why) {
            // One word that isn't taken keeps nobody else's back.
            failed ??= { why, block: log.block };
          }
        }
      }
      // Said first, noted after: stopped in between, the same words go out again under the same keys.
      const upTo = [to, settled, ...(failed ? [failed.block - 1n] : [])].reduce((least, one) => (one < least ? one : least));
      await this.deps.store.told(rows, upTo);
      from = to + 1n;
    }
    if (!failed) for (const [key, block] of handed) if (block <= settled) handed.delete(key);
    return failed;
  }

  /** All of it, whoever owns what by now: what no page shows, nobody takes off their list. */
  followed = async (userId: string) => ({
    accounts: (await this.deps.store.of(userId)).map(({ chainId, account, keys, own }) => ({ chainId, account, keys: [...keys], own })),
  });

  /** `shown`: a key of theirs that nothing else here knows of, such as the main key. What it signed names this person, so nobody else can bring it. */
  async follow(
    userId: string,
    { chainId, account, shown = null }: { chainId: number; account: Address; shown?: KeyShown | null },
  ): Promise<void> {
    const place = (await this.deps.places()).find((one): one is Ready => one.chainId === chainId && one.state === 'ready');
    if (!place)
      throw refusal('PRECONDITION_FAILED', 'protocol.protected_account_unavailable', 'protected accounts can’t be read there now.');
    const chain = this.deps.open(chainId);
    const keeper = getAddress(place.keeper);
    const [state, head, made] = await Promise.all([chain.account(keeper, account), chain.head(), chain.madeIn(keeper, account)]).catch(
      () => {
        throw refusal('PRECONDITION_FAILED', 'protocol.protected_account_unavailable', 'the network gave no answer.');
      },
    );
    if (state.owner === zeroAddress)
      throw refusal('NOT_FOUND', 'protocol.protected_account_unknown', 'no protected account has that address.');
    const known = withAllKeys(await this.deps.store.of(userId)).find((one) => one.chainId === chainId)?.keys ?? [];
    const proven = shown && (await keyOf(shown, { chainId, keeper, person: userId }));
    // Kept only with the account they showed it for, and only if that one names it: anywhere else it would pass for theirs on somebody else's word.
    const key = proven && namesAny(state, [proven]) ? proven : null;
    // Everybody may read what stands on the chain. Being warned of it, day by day, is for those whose account it is and for those it names.
    if (!namesAny(state, await this.held({ userId, keys: known })) && key === null)
      throw refusal('FORBIDDEN', 'protocol.protected_account_not_in_it', 'this account names no wallet and no key of theirs.');
    // From now on: what happened before is on the account itself. Others can still come in place of the newest blocks, so these are told like any.
    const behind = this.deps.behind ?? 0n;
    const seenBlock = head.block > behind ? head.block - behind : 0n;
    const row = { userId, chainId, account, seenBlock, sinceBlock: made ?? head.block, key };
    if (!(await this.deps.store.add(row, PROTECTED_ACCOUNTS_FOLLOWED)))
      throw refusal('PRECONDITION_FAILED', 'protocol.protected_accounts_full', 'you follow as many accounts as one person can.');
    if (key !== null && key === state.owner)
      // Following stands without it. Until they could be told, what they send there counts as a payment, and their page asks for the key again.
      await this.nowOwn(row, state).catch((err: unknown) => {
        this.deps.onError(err, chainId);
      });
  }

  /**
   * They showed the key that owns it, for this very account, so it is their own. That alone makes it so: whatever an account names by itself is its
   * owner's to choose. Said first and noted after, so nothing counts as theirs that they never heard of. Once another key owns it that ends (`look`), and
   * whoever gets it back shows their key again: a new word and a new day.
   */
  private async nowOwn(at: Pick<Followed, 'userId' | 'chainId' | 'account'>, { owner, claims }: AccountState): Promise<void> {
    const followed = (await this.deps.store.of(at.userId)).find((one) => one.chainId === at.chainId && one.account === at.account);
    if (!followed || this.deps.own === null || followed.own === owner) return;
    const from = new Date(Date.now() + OWN_AFTER_HOURS * HOUR * 1000).toISOString();
    // A key that comes back after another one, or after they said that it isn't theirs, is a new word: under the old name nobody would hear it.
    const { createdAt, ownEnded } = followed;
    await this.say(at, `own:${owner.toLowerCase()}:${createdAt.getTime()}:${claims}:${ownEnded}`, {
      warning: 'own_account',
      from,
      own: true,
    });
    await this.deps.own.note(at, owner);
  }

  /** Whoever takes it off their list says that it isn't theirs, so that ends first, whatever else fails. No network has to answer. */
  async unfollow(userId: string, chainId: number, account: Address): Promise<void> {
    const row = (await this.deps.store.of(userId)).find((one) => one.chainId === chainId && one.account === account);
    if (!row) return;
    if (row.own !== null) await this.deps.own?.forget(row, row.own);
    await this.leave(row, 'unfollowed');
  }
  /** Said first and done after: whoever isn't warned any more knows it. What they showed for this one goes with it, and to no other. */
  private async leave(row: Followed, warning: 'left_out' | 'unfollowed'): Promise<void> {
    // No network is asked here. What they last showed is enough: somebody who got in could silence the warnings before taking the money.
    await this.say(row, `${warning}:${row.createdAt.getTime()}`, { warning, from: null, ...(row.own === null ? {} : { own: true }) });
    await this.deps.store.remove(row);
    // Their others on that network leaned on what they showed for this one, so somebody looks whether each still names them.
    for (const { chainId, account } of await this.deps.store.of(row.userId))
      if (chainId === row.chainId) this.unchecked.get(chainId)?.add(account.toLowerCase());
  }
}

/** Who hears of an account: a key that somebody showed for one is looked for in their others there too, while that one is on their list. It gives nothing. */
const withAllKeys = (rows: readonly Followed[]): readonly Followed[] => {
  const of = ({ userId, chainId }: Followed): string => `${chainId}:${userId}`,
    all = new Map<string, Set<Address>>();
  for (const row of rows) all.set(of(row), new Set([...(all.get(of(row)) ?? []), ...row.keys, ...(row.own ? [row.own] : [])]));
  return rows.map((row) => ({ ...row, keys: [...(all.get(of(row)) ?? [])] }));
};

/** The key that signed this for that person. Null: it is another one, or signed something else. */
export async function keyOf({ key, signature }: KeyShown, of: Parameters<typeof keyIsTyped>[0]): Promise<Address | null> {
  if (!isHexText(signature)) return null;
  const by = await recoverTypedDataAddress({ ...keyIsTyped(of), signature }).catch(() => null);
  return by !== null && by.toLowerCase() === key.toLowerCase() ? by : null;
}

export const refusal = (code: TRPCError['code'], name: string, message: string) =>
  new TRPCError({ code, message: `${name}: ${message}`, cause: Object.assign(new Error(message), { code: name }) });
