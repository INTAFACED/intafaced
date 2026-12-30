import {
  PROTECTED_ACCOUNTS_FOLLOWED,
  PROTOCOL_PROTECTED_ACCOUNT_FOLLOW,
  PROTOCOL_PROTECTED_ACCOUNT_FOLLOWED,
  PROTOCOL_PROTECTED_ACCOUNT_UNFOLLOW,
  PROTOCOL_PROTECTED_ACCOUNT_WHERE,
  type ProtectedAccountPlace,
} from '@intafaced/contracts/protocol-protected-account-procedures';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { Payload } from '@intafaced/events';
import { createPublicClient, decodeFunctionData, getAddress, http, zeroAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { mountProtocolRecord } from '../record-mount.js';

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
}

export interface FollowStore {
  /** False when the person follows as many as they may. Followed already: true, and nothing changes. */
  add(row: Pick<Followed, 'userId' | 'chainId' | 'account' | 'seenBlock'>, most: number): Promise<boolean>;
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
  heir: address,
  lastSeen: z.coerce.number().int(),
  silence: z.coerce.number().int(),
  heirFrom: z.coerce.number().int(),
});
export type AccountState = Readonly<z.infer<typeof accountState>>;
const args = z.record(z.string(), z.unknown());
export interface WatchedChain {
  head(): Promise<{ block: bigint; at: number }>;
  logs(keeper: Address, from: bigint, to: bigint): Promise<readonly KeeperLog[]>;
  account(keeper: Address, account: Address): Promise<AccountState>;
}

const { abi } = loadArtifact('AccountKeeper');
const TOLD = ['Asked', 'DailySet', 'OwnerNamed', 'OwnerChanged', 'HeirWaits'];
const events = abi.filter((one) => one.type === 'event' && TOLD.includes(one.name));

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
    account: async (at, account) =>
      accountState.parse(await client.readContract({ address: at, abi, functionName: 'accountOf', args: [account] })),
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
  const from = () => new Date(Number(told.from) * 1000).toISOString();
  switch (name) {
    case 'Asked':
      return { warning: askedFor(told.call), from: from() };
    case 'OwnerNamed':
      return { warning: 'owner_named', from: from() };
    case 'HeirWaits':
      return { warning: 'heir_waits', from: from() };
    case 'OwnerChanged':
      return { warning: 'owner_changed', from: null };
    case 'DailySet':
      return { warning: 'daily_changed', from: null };
    default:
      return null;
  }
}

/** How much of the silence has to pass before each word about it, in percent, the last one first. */
const SILENCE_WORDS = [90, 75, 50];

/** What to say about a silence, named by when it began, so that the same word is said once and a new silence starts over. */
export function silenceWord(state: AccountState, now: number): { said: string; from: string } | null {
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
  /** Has to throw when the word wasn't taken: then it is said again. */
  readonly publish: (warning: Warning) => Promise<void>;
  readonly onError: (err: unknown, chainId: number) => void;
  /** Stays this many blocks behind, so that a block the network takes back is not told. */
  readonly behind?: bigint;
}

/** The most blocks a public node gives the events of in one answer, and how many such answers one round takes. */
const BLOCKS = 2_000n;
const READS = 100;
const HOUR = 3_600;

export class ProtectedAccountWarnings {
  private readonly silenceAt = new Map<number, number>();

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

  private say(row: Pick<Followed, 'userId' | 'chainId' | 'account'>, key: string, word: Pick<Warning, 'warning' | 'from'>) {
    const { userId, chainId, account } = row;
    const warningKey = `protected-account:${chainId}:${account.toLowerCase()}:${key}:${userId}`;
    return this.deps.publish({ userId, chainId, account, ...word, warningKey });
  }

  private async look({ chainId, keeper: at, waits }: Ready): Promise<void> {
    const keeper = getAddress(at);
    const rows = await this.deps.store.on(chainId);
    if (rows.length === 0) return;
    const chain = this.deps.open(chainId);
    const head = await chain.head();
    await this.events(rows, head.block - (this.deps.behind ?? 0n), (from, to) => chain.logs(keeper, from, to));

    // A silence lasts months on a real account and minutes on a test one: look often enough for either.
    if (head.at < (this.silenceAt.get(chainId) ?? 0)) return;
    for (const row of rows) {
      const word = silenceWord(await chain.account(keeper, row.account), head.at);
      if (!word || word.said === row.silenceSaid) continue;
      await this.say(row, word.said, { warning: 'silence', from: word.from });
      await this.deps.store.saidSilence(row, word.said);
    }
    this.silenceAt.set(chainId, head.at + Math.min(HOUR, Math.floor(waits.silence / 20)));
  }

  private async events(rows: readonly Followed[], last: bigint, logs: (from: bigint, to: bigint) => Promise<readonly KeeperLog[]>) {
    let from = rows.reduce((least, row) => (row.seenBlock < least ? row.seenBlock : least), rows[0]?.seenBlock ?? last) + 1n;
    for (let read = 0; read < READS && from <= last; read++) {
      const to = from + BLOCKS - 1n < last ? from + BLOCKS - 1n : last;
      for (const log of await logs(from, to)) {
        const word = warningOf(log);
        if (!word) continue;
        for (const row of rows)
          if (row.account.toLowerCase() === String(log.args.safe).toLowerCase() && row.seenBlock < log.block)
            await this.say(row, log.key, word);
      }
      // Said first, noted after: stopped in between, the same words go out again under the same keys.
      await this.deps.store.told(rows, to);
      from = to + 1n;
    }
  }

  followed = async (userId: string) => ({
    accounts: (await this.deps.store.of(userId)).map(({ chainId, account }) => ({ chainId, account })),
  });

  async follow(userId: string, chainId: number, account: Address): Promise<void> {
    const place = (await this.deps.places()).find((one): one is Ready => one.chainId === chainId && one.state === 'ready');
    if (!place)
      throw refusal('PRECONDITION_FAILED', 'protocol.protected_account_unavailable', 'protected accounts can’t be read there now.');
    const chain = this.deps.open(chainId);
    const [state, head] = await Promise.all([chain.account(getAddress(place.keeper), account), chain.head()]).catch(() => {
      throw refusal('PRECONDITION_FAILED', 'protocol.protected_account_unavailable', 'the network gave no answer.');
    });
    if (state.owner === zeroAddress)
      throw refusal('NOT_FOUND', 'protocol.protected_account_unknown', 'no protected account has that address.');
    // From now on: what happened before is on the account itself.
    if (!(await this.deps.store.add({ userId, chainId, account, seenBlock: head.block }, PROTECTED_ACCOUNTS_FOLLOWED)))
      throw refusal('PRECONDITION_FAILED', 'protocol.protected_accounts_full', 'you follow as many accounts as one person can.');
  }

  async unfollow(userId: string, chainId: number, account: Address): Promise<void> {
    const row = (await this.deps.store.of(userId)).find((one) => one.chainId === chainId && one.account === account);
    if (!row) return;
    await this.say(row, `unfollowed:${row.createdAt.getTime()}`, { warning: 'unfollowed', from: null });
    await this.deps.store.remove(row);
  }
}

const refusal = (code: TRPCError['code'], name: string, message: string) =>
  new TRPCError({ code, message: `${name}: ${message}`, cause: Object.assign(new Error(message), { code: name }) });

export function createProtectedAccountRouter(places: () => Promise<ProtectedAccountPlace[]>, warnings: ProtectedAccountWarnings) {
  return router({
    where: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_WHERE, async () => ({ places: await places() })),
    followed: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_FOLLOWED, ({ ctx }) => warnings.followed(ctx.principal.userId)),
    follow: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_FOLLOW, async ({ ctx, input }) => {
      await warnings.follow(ctx.principal.userId, input.chainId, getAddress(input.account));
      return warnings.followed(ctx.principal.userId);
    }),
    unfollow: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_UNFOLLOW, async ({ ctx, input }) => {
      await warnings.unfollow(ctx.principal.userId, input.chainId, getAddress(input.account));
      return warnings.followed(ctx.principal.userId);
    }),
  });
}

const nobody: FollowStore = {
  add: async () => false,
  remove: async () => undefined,
  of: async () => [],
  on: async () => [],
  told: async () => undefined,
  saidSilence: async () => undefined,
};
/** Switched off: no place, nobody followed, nothing said. */
export const NO_PROTECTED_ACCOUNTS = {
  places: async (): Promise<ProtectedAccountPlace[]> => [],
  warnings: new ProtectedAccountWarnings({
    places: async () => [],
    store: nobody,
    open: () => watchedChain('http://127.0.0.1:1'),
    publish: async () => undefined,
    onError: () => undefined,
  }),
};
