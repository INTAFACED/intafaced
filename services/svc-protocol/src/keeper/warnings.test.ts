import { describe, expect, it, vi } from 'vitest';
import { encodeFunctionData, hashTypedData, zeroAddress, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadArtifact } from '../chain/artifacts.js';
import {
  keyIsTyped,
  ProtectedAccountWarnings,
  silenceWord,
  warningOf,
  type AccountState,
  type KeeperLog,
  type WatchedChain,
  type Warning,
} from './warnings.js';
import { MemoryFollowStore } from './warnings.testkit.js';

const { abi } = loadArtifact('AccountKeeper');
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const at = (n: number): Address => `0x${String(n).padStart(40, '0')}`;
const [KEEPER, MINE, THEIRS, HEIR] = [at(1), at(2), at(3), at(4)];
const CHAIN = 84_532;
const DAY = 86_400;
const T0 = 1_800_000_000;
const waits = { slow: DAY, recovery: 3 * DAY, appeal: 7 * DAY, overrule: 14 * DAY, silence: 90 * DAY, notice: 30 * DAY };

function setup() {
  /** What stood in the account, and from which block on. */
  const stood: { from: bigint; state: AccountState }[] = [];
  const world = {
    get state(): AccountState {
      return stood.at(-1)!.state;
    },
    /** It changes with the next block. */
    set state(state) {
      stood.push({ from: this.block + 1n, state });
    },
    block: 100n,
    now: T0,
    logs: [] as KeeperLog[],
    down: false,
    /** Only what stands in the account can't be read. */ away: false,
    /** From before this block the node doesn't know any more what stood in an account. */ lost: 0n,
    refuse: false,
    behind: 0n,
    /** So many blocks each round reads again. */ again: 0n,
    /** The node that is asked for events is this many blocks behind, and doesn't say so. */ lags: 0n,
    /** The one account that can't be read. */ unread: null as Address | null,
    /** The node gives no events, and says so. */ noLogs: false,
    /** Every account whose state was asked for. */ asked: [] as Address[],
    /** An account that by now stands apart from what `state` says of all. */ others: {} as Record<string, AccountState>,
    /** Whose words aren't taken. */ stuck: null as string | null,
    /** The block that made the account. */ made: 0n,
    /** What happens while a word is being handed over. */ onSay: null as (() => Promise<void>) | null,
    said: [] as Warning[],
    errors: [] as number[],
    reads: [] as string[],
    wallets: { [ALICE]: [at(21)], [BOB]: [at(22)] } as Record<string, Address[]>,
    /** Whether any account counts as somebody's own. */ own: false,
  };
  stood.push({
    from: 0n,
    state: {
      owner: at(9),
      daily: at(8),
      next: zeroAddress,
      guardians: [at(21), at(22), at(23)],
      heir: zeroAddress,
      lastSeen: T0,
      silence: 0,
      heirFrom: 0,
      claims: '0',
    },
  });
  const store = new MemoryFollowStore();
  const chain: WatchedChain = {
    head: async () => {
      if (world.down) throw new Error('down');
      return { block: world.block, at: world.now };
    },
    logs: async (_, from, to) => {
      if (world.noLogs) throw new Error('no events');
      world.reads.push(`${from}-${to}`);
      return world.logs.filter((log) => log.block >= from && log.block <= to && log.block <= world.block - world.lags);
    },
    madeIn: async () => 90n,
    account: async (_, account, block = world.block + 1n) => {
      if (world.away || account === world.unread || block < world.lost) throw new Error('away');
      world.asked.push(account);
      const { state } = stood.findLast((one) => one.from <= block)!;
      if (world.others[account]) return world.others[account];
      return (account === MINE || account === THEIRS) && block >= world.made ? state : { ...state, owner: zeroAddress };
    },
  };
  const warnings = () =>
    new ProtectedAccountWarnings({
      places: async () => [
        { state: 'unread', chainId: 421_614 },
        { state: 'ready', chainId: CHAIN, keeper: KEEPER, waits, dollars: [] },
      ],
      store,
      open: () => chain,
      walletsOf: async (userId) => world.wallets[userId] ?? [],
      publish: async (warning) => {
        if (world.refuse || warning.userId === world.stuck) throw new Error('the bus is down');
        world.said.push(warning);
        await world.onSay?.();
      },
      onError: (_, chainId) => world.errors.push(chainId),
      own: world.own ? store : null,
      behind: world.behind,
      again: world.again,
    });
  const happens = (name: string, args: Record<string, unknown>, block: bigint) =>
    world.logs.push({ name, args, block, key: `0x${block}:0` });
  return { world, store, warnings, happens };
}

describe('what each event says', () => {
  const asked = (functionName: string, args: readonly unknown[]) =>
    warningOf({ name: 'Asked', args: { from: 1_800_086_400, call: encodeFunctionData({ abi, functionName, args }) } });

  it('tells a payment, the end of the protection and a change apart, and when it can happen', () => {
    const from = '2027-01-16T08:00:00.000Z';
    expect(asked('paySlowly', [MINE, at(5), at(6), 1n])).toEqual({ warning: 'payment_asked', from });
    expect(asked('leave', [MINE, at(6)])).toEqual({ warning: 'leave_asked', from });
    expect(asked('setOwner', [MINE, at(6)])).toEqual({ warning: 'change_asked', from });
    expect(warningOf({ name: 'Asked', args: { from: 1_800_086_400, call: '0xdeadbeef' } })).toEqual({ warning: 'change_asked', from });
    expect(warningOf({ name: 'Paid', args: {} })).toBeNull();
    // Catches: an owner who believes they have a week, while a friend's yes made it a day.
    expect(warningOf({ name: 'Agreed', args: { from: 1_800_086_400, guardian: at(5) } })).toEqual({ warning: 'friend_agreed', from });
  });

  // Catches: friends who never hear that somebody stopped them, while the account waits for them; or an owner told to stop what the key alone can't.
  it('tells a claim the main key can stop from one it can’t, and calls the friends when it was stopped', () => {
    const from = 1_800_086_400;
    const time = '2027-01-16T08:00:00.000Z';
    const named = (overrules: boolean) => warningOf({ name: 'OwnerNamed', args: { from: BigInt(from), byGuardians: true, overrules } });
    expect(named(false)).toEqual({ warning: 'owner_named', from: time });
    expect(named(true)).toEqual({ warning: 'owner_overruled', from: time });
    expect(warningOf({ name: 'Stopped', args: { until: BigInt(from) } })).toEqual({ warning: 'claim_stopped', from: time });
    expect(warningOf({ name: 'Stopped', args: { until: 0n } })).toBeNull();
  });

  it('speaks up three times on the way through a silence, and starts over after a sign of life', () => {
    const state = { owner: at(9), heir: HEIR, lastSeen: T0, silence: 100 * DAY, heirFrom: 0 };
    const word = (days: number, over: Partial<AccountState> = {}) => silenceWord({ ...state, ...over }, T0 + days * DAY)?.said ?? null;
    expect([0, 49, 50, 74, 75, 89, 90, 400].map((days) => word(days))).toEqual([
      null,
      null,
      `silence:${T0}:50`,
      `silence:${T0}:50`,
      `silence:${T0}:75`,
      `silence:${T0}:75`,
      `silence:${T0}:90`,
      `silence:${T0}:90`,
    ]);
    expect(word(95, { lastSeen: T0 + 94 * DAY })).toBeNull();
    expect(word(95, { heir: zeroAddress })).toBeNull();
    // The heir has come forward: that has its own warning.
    expect(word(101, { heirFrom: T0 + 130 * DAY })).toBeNull();
  });
});

// Catches: somebody with an allowance who loses it from their list after a round, and one who reads what its owner does there.
it('keeps an account on the list of whoever has an allowance there, tells them nothing, and says it once when it ends', async () => {
  const { world, store, warnings, happens } = setup();
  world.wallets[BOB] = [at(77)];
  const w = warnings();
  await expect(w.follow(BOB, { chainId: CHAIN, account: MINE })).rejects.toThrow('not_in_it');
  world.state = { ...world.state, allowed: [at(77)] };
  world.block += 1n;
  await w.follow(BOB, { chainId: CHAIN, account: MINE });
  world.block += 1n;
  happens('DailySet', { safe: MINE, daily: at(5) }, world.block);
  happens('Asked', { safe: MINE, from: T0, call: '0xdeadbeef' }, world.block);
  world.block += 1n;
  await w.tick();
  await w.tick();
  expect([world.said, (await store.of(BOB)).length]).toEqual([[], 1]);
  world.state = { ...world.state, allowed: [] };
  world.block += 1n;
  happens('StoppedAll', { safe: MINE, by: at(9) }, world.block);
  world.block += 1n;
  await w.tick();
  await w.tick();
  expect(world.said.map(({ userId, warning }) => [userId, warning])).toEqual([[BOB, 'left_out']]);
  expect(await store.of(BOB)).toEqual([]);
});

describe('who is told', () => {
  it('tells everybody who follows the account, once each, and nobody else', async () => {
    const { world, warnings, happens } = setup();
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: THEIRS });
    happens('OwnerNamed', { safe: MINE, from: T0 + 3 * DAY }, 101n);
    world.block = 101n;
    await w.tick();
    await w.tick();
    expect(world.said.map(({ userId, account, warning }) => [userId, account, warning])).toEqual([
      [ALICE, MINE, 'owner_named'],
      [BOB, MINE, 'owner_named'],
    ]);
    expect(new Set(world.said.map((one) => one.warningKey)).size).toBe(2);
  });

  it('misses nothing while it was stopped, and says it again when the word was not taken', async () => {
    const { world, warnings, happens } = setup();
    await warnings().follow(ALICE, { chainId: CHAIN, account: MINE });
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 101n);
    happens('HeirWaits', { safe: MINE, from: T0 + DAY }, 4_500n);
    world.block = 5_000n;
    world.refuse = true;
    await warnings().tick();
    expect(world.said).toEqual([]);
    expect(world.errors).toEqual([CHAIN]);
    world.refuse = false;
    await warnings().tick();
    expect(world.said.map((one) => one.warning)).toEqual(['change_asked', 'heir_waits']);
    expect(world.reads.slice(-3)).toEqual(['101-2100', '2101-4100', '4101-5000']);
    world.down = true;
    await warnings().tick();
    expect(world.errors).toEqual([CHAIN, CHAIN]);
  });

  // Catches: a theft nobody hears of, because the node that was asked for events was a little behind the one that knew the newest block.
  it('looks again at the last blocks, so that a word which was lost arrives with the next round, once', async () => {
    const { world, store, warnings, happens } = setup();
    world.wallets[BOB] = [at(9)];
    world.again = 10n;
    let w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    // Somebody takes it from Bob, and the node keeps that to itself.
    world.state = { ...world.state, owner: at(66) };
    happens('OwnerChanged', { safe: MINE, from: at(9), to: at(66) }, 101n);
    [world.block, world.lags] = [104n, 5n];
    await w.tick();
    expect(world.said).toEqual([]);
    world.lags = 0n;
    await w.tick();
    await w.tick();
    const heard = world.said.map((one) => [one.userId, one.warning]);
    expect(heard).toEqual([
      [ALICE, 'owner_changed'],
      [BOB, 'owner_changed'],
    ]);
    // After a restart it is said again under the same key, by which nobody hears it twice.
    w = warnings();
    await w.tick();
    expect(world.said).toHaveLength(4);
    expect(new Set(world.said.map((one) => one.warningKey)).size).toBe(2);
    // Bob goes once nothing can come any more, and is told so. Alice stays.
    expect(await store.of(BOB)).toHaveLength(1);
    world.block = 120n;
    await w.tick();
    expect([await store.of(BOB), await store.of(ALICE)].map((one) => one.length)).toEqual([0, 1]);
    expect(world.said.slice(4).map((one) => [one.userId, one.warning])).toEqual([[BOB, 'left_out']]);
  });
  // Catches: one person whose word can't be taken, because of whom nobody else hears of a theft.
  it('tells everybody else when the word of one isn’t taken, and that one as soon as it is', async () => {
    const { world, warnings, happens } = setup();
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    happens('HeirWaits', { safe: MINE, from: T0 + DAY }, 101n);
    happens('DailySet', { safe: MINE }, 102n);
    [world.block, world.stuck] = [200n, ALICE];
    await w.tick();
    await w.tick();
    expect(world.said.map((one) => [one.userId, one.warning])).toEqual([
      [BOB, 'heir_waits'],
      [BOB, 'daily_changed'],
    ]);
    expect(world.errors).toEqual([CHAIN, CHAIN]);
    world.stuck = null;
    await w.tick();
    expect(world.said.slice(2).map((one) => [one.userId, one.warning])).toEqual([
      [ALICE, 'heir_waits'],
      [ALICE, 'daily_changed'],
    ]);
  });

  // Catches: a theft nobody hears of, because it stood in a block that came in place of one that was there when they began to follow.
  it('tells whoever begins to follow what comes into the last blocks after that, and not how the account was made', async () => {
    const { world, store, warnings, happens } = setup();
    world.behind = 3n;
    // It was made in block 99, with an everyday wallet: that is no change of one.
    for (const [name, i] of [
      ['Made', 0],
      ['DailySet', 1],
    ] as const)
      world.logs.push({ name, args: { safe: MINE }, block: 99n, key: `0xmake:${i}` });
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    expect((await store.of(ALICE))[0]?.seenBlock).toBe(97n);
    // Blocks 98 to 100 are taken back, and others come in their place.
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 98n);
    happens('OwnerNamed', { safe: MINE, from: T0 + 3 * DAY }, 100n);
    world.block = 110n;
    await w.tick();
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['change_asked', 'owner_named']);
  });
  // Catches: a wallet that does several things in one transaction, and makes the account in the same one in which it asks to empty it (31 Dec 2026).
  it('tells what came in one transaction with the making, except the everyday wallet it began with', async () => {
    const { world, warnings } = setup();
    world.behind = 3n;
    const call = encodeFunctionData({ abi, functionName: 'leave', args: [MINE, at(6)] }),
      logs = [
        ['Made', {}],
        ['DailySet', { daily: at(8) }],
        ['Asked', { from: T0 + DAY, call }],
        ['DailySet', { daily: at(66) }],
      ] as const;
    logs.forEach(([name, args], i) => world.logs.push({ name, args: { safe: MINE, ...args }, block: 99n, key: `0xmake:${i}` }));
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    world.block = 110n;
    await w.tick();
    expect(world.said.map((one) => [one.warning, one.warningKey.includes('0xmake:3')])).toEqual([
      ['leave_asked', false],
      ['daily_changed', true],
    ]);
  });
  // Catches: "Everyday wallet changed" after a recovery that named the same one again, and a second alarm for what the new main key did (1 Jan 2027).
  it('tells of another everyday wallet only when it is another one', async () => {
    const { world, warnings, happens } = setup();
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    const taken = (block: bigint, daily: Address) =>
      (['OwnerChanged', 'DailySet'] as const).forEach((name, i) =>
        world.logs.push({ name, args: { safe: MINE, daily }, block, key: `0xtake${block}:${i}` }),
      );
    // The account has at(8) all the while, as far as this chain tells.
    taken(110n, at(8));
    taken(120n, zeroAddress);
    world.block = 130n;
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['owner_changed', 'owner_changed']);
    // Another one is told, also when it goes back within one block, and so is none at all outside a recovery.
    happens('DailySet', { safe: MINE, daily: at(66) }, 140n);
    world.logs.push({ name: 'DailySet', args: { safe: MINE, daily: at(8) }, block: 140n, key: '0xback:0' });
    happens('DailySet', { safe: MINE, daily: zeroAddress }, 150n);
    taken(160n, at(67));
    world.block = 170n;
    await w.tick();
    expect(world.said.slice(2).map((one) => one.warning)).toEqual([
      'daily_changed',
      'daily_changed',
      'daily_changed',
      'owner_changed',
      'daily_changed',
    ]);
  });
  // Catches: a thief who gives an allowance and nobody hears of it, and two alarms for one press of the stop.
  it('tells of an allowance and of the stop of everything, once each, and not of an allowance that ended', async () => {
    const { world, warnings, happens } = setup();
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    const at_ = (key: string, block: bigint, ...logs: readonly (readonly [string, Record<string, unknown>])[]) =>
      logs.forEach(([name, args], i) => world.logs.push({ name, args: { safe: MINE, ...args }, block, key: `${key}:${i}` }));
    happens('Allowed', { safe: MINE, who: at(5), perDay: 7n }, 140n);
    happens('Allowed', { safe: MINE, who: at(5), perDay: 0n }, 141n);
    at_('0xnamed', 142n, ['DailySet', { daily: at(66) }], ['Allowed', { who: at(66), perDay: 7n }]);
    at_('0xstop', 143n, ['DailySet', { daily: zeroAddress }], ['StoppedAll', {}], ['Stopped', { until: 0n }]);
    world.block = 150n;
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['allowance_given', 'daily_changed', 'all_stopped']);
  });
  it('says nothing about what happened before somebody began to follow', async () => {
    const { world, store, warnings, happens } = setup();
    happens('DailySet', { safe: MINE }, 100n);
    await warnings().follow(ALICE, { chainId: CHAIN, account: MINE });
    world.block = 200n;
    await warnings().tick();
    expect(world.said).toEqual([]);
    expect((await store.of(ALICE))[0]?.seenBlock).toBe(200n);
  });

  it('says each word about a silence once, also after a restart', async () => {
    const { world, warnings } = setup();
    world.state = { ...world.state, heir: HEIR, silence: 100 * DAY };
    await warnings().follow(ALICE, { chainId: CHAIN, account: MINE });
    for (const days of [10, 50, 51, 76, 91, 92]) {
      world.now = T0 + days * DAY;
      await warnings().tick();
      await warnings().tick();
    }
    expect(world.said.map((one) => [one.warning, one.from])).toEqual(
      Array.from({ length: 3 }, () => ['silence', new Date((T0 + 100 * DAY) * 1000).toISOString()]),
    );
  });

  // Catches: heirs who never hear that a silence runs out, because another account couldn't be read, or because one word before theirs wasn't taken.
  it('says each account’s silence by itself, and asks again only for the one that failed', async () => {
    const { world, warnings } = setup();
    world.state = { ...world.state, heir: HEIR, silence: 100 * DAY };
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: THEIRS });
    await w.tick();
    world.now = T0 + 51 * DAY;
    for (const break_ of [() => (world.unread = MINE), () => ((world.unread = null), (world.stuck = ALICE))]) {
      break_();
      await w.tick();
      expect(world.said.map(({ userId, warning }) => [userId, warning])).toEqual([[BOB, 'silence']]);
    }
    expect(world.errors).toEqual([CHAIN, CHAIN]);
    world.stuck = null;
    const asked = world.asked.length;
    await w.tick();
    expect(world.said.map(({ userId, warning }) => [userId, warning])).toEqual([
      [BOB, 'silence'],
      [ALICE, 'silence'],
    ]);
    // The other one isn't due for a while.
    expect(new Set(world.asked.slice(asked))).toEqual(new Set([MINE]));
    await w.tick();
    expect(world.said).toHaveLength(2);
  });
  // Catches: the same, when something happened to the account that can't be read, or when the node gives no events at all.
  it('says a silence also while events or another account can’t be read', async () => {
    const { world, warnings, happens } = setup();
    world.state = { ...world.state, heir: HEIR, silence: 100 * DAY };
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: THEIRS });
    await w.tick();
    world.now = T0 + 51 * DAY;
    happens('GuardiansSet', { safe: MINE }, 101n);
    [world.block, world.unread] = [102n, MINE];
    await w.tick();
    expect(world.said.map((one) => one.userId)).toEqual([BOB]);
    [world.unread, world.noLogs, world.now, world.block] = [null, true, T0 + 76 * DAY, 110n];
    await w.tick();
    expect(world.said.map((one) => one.userId)).toEqual([BOB, ALICE, BOB]);
    expect(world.errors).toEqual([CHAIN, CHAIN]);
  });

  it('can’t be switched off in silence', async () => {
    const { world, store, warnings } = setup();
    await warnings().follow(ALICE, { chainId: CHAIN, account: MINE });
    world.refuse = true;
    await expect(warnings().unfollow(ALICE, CHAIN, MINE)).rejects.toThrow();
    expect(await store.of(ALICE)).toHaveLength(1);
    world.refuse = false;
    await warnings().unfollow(BOB, CHAIN, MINE);
    expect(world.said).toEqual([]);
    await warnings().unfollow(ALICE, CHAIN, MINE);
    expect(world.said.map((one) => [one.userId, one.warning])).toEqual([[ALICE, 'unfollowed']]);
    expect(await store.of(ALICE)).toEqual([]);
  });

  it('follows only an account that is there, on a network that answers, and not without end', async () => {
    const { world, warnings } = setup();
    const w = warnings();
    const code = (done: Promise<void>) =>
      done.then(
        () => 'followed',
        (err: { cause?: { code?: string } }) => err.cause?.code,
      );
    expect(await code(w.follow(ALICE, { chainId: CHAIN, account: at(77) }))).toBe('protocol.protected_account_unknown');
    expect(await code(w.follow(ALICE, { chainId: 421_614, account: MINE }))).toBe('protocol.protected_account_unavailable');
    expect(await code(w.follow(ALICE, { chainId: 1, account: MINE }))).toBe('protocol.protected_account_unavailable');
    world.down = true;
    expect(await code(w.follow(ALICE, { chainId: CHAIN, account: MINE }))).toBe('protocol.protected_account_unavailable');
    world.down = false;
    expect(await code(w.follow(ALICE, { chainId: CHAIN, account: MINE }))).toBe('followed');
    expect(await code(w.follow(ALICE, { chainId: CHAIN, account: MINE }))).toBe('followed');
    expect(await w.followed(ALICE)).toEqual({ accounts: [{ chainId: CHAIN, account: MINE, keys: [], own: null }] });
  });
});

describe('who may hear of an account', () => {
  // Catches: a phone that rings for somebody else's account (only the owner's own may), also where a stranger names your wallet as
  // the everyday one or the next owner of theirs, and one that stays silent when your own is taken.
  it('says that an account is theirs only to whoever showed the key that owns it', async () => {
    const { world, warnings, happens } = setup();
    const main = privateKeyToAccount(generatePrivateKey());
    world.own = true;
    // Bob's own wallet is the everyday one, the next owner, a friend and the heir, and he never showed the key.
    const [bobs] = world.wallets[BOB]!;
    world.state = { ...world.state, owner: main.address, daily: bobs!, next: bobs!, heir: bobs!, silence: 100 * DAY };
    world.block = 101n;
    const w = warnings();
    const signature = await main.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }));
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: { key: main.address, signature } });
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 102n);
    world.block = 103n;
    await w.tick();
    // Bob takes it over: that is still Alice's to hear, and it isn't Bob's own before he shows the key that has it now.
    world.state = { ...world.state, owner: bobs! };
    world.block = 104n;
    happens('OwnerChanged', { safe: MINE }, 104n);
    await w.tick();
    world.block = 106n;
    happens('DailySet', { safe: MINE }, 106n);
    await w.tick();
    const heard = (who: string) => world.said.filter((one) => one.userId === who).map((one) => [one.warning, one.own ?? false]);
    // She is among its friends too, so she goes on hearing of it, and no longer as its owner.
    expect(heard(ALICE)).toEqual([
      ['own_account', true],
      ['change_asked', true],
      ['owner_changed', true],
      ['daily_changed', false],
    ]);
    expect(heard(BOB)).toEqual([
      ['change_asked', false],
      ['owner_changed', false],
      ['daily_changed', false],
    ]);
  });

  // Catches: a phone that stays silent when the account is taken, because a round looked at it between that block and the one in which it is told.
  it('tells the owner’s own devices that it was taken, also when it stopped being theirs before it was told', async () => {
    const { world, store, warnings, happens } = setup();
    const main = privateKeyToAccount(generatePrivateKey());
    [world.own, world.behind] = [true, 3n];
    world.state = { ...world.state, owner: main.address };
    world.block = 110n;
    const w = warnings();
    const signature = await main.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }));
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: { key: main.address, signature } });
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    await w.tick();
    world.state = { ...world.state, owner: at(50) };
    world.block = 111n;
    happens('OwnerChanged', { safe: MINE }, 111n);
    [world.block, world.now] = [112n, world.now + 2 * 3_600];
    await w.tick();
    // Not told yet, and no longer theirs: money that goes there is a payment from here on.
    expect(world.said.some((one) => one.warning === 'owner_changed')).toBe(false);
    expect((await store.of(ALICE))[0]?.own).toBeNull();
    happens('DailySet', { safe: MINE }, 113n);
    world.block = 120n;
    await w.tick();
    const heard = world.said.filter((one) => one.warning !== 'own_account').map((one) => [one.userId, one.warning, one.own ?? false]);
    expect(heard).toEqual([
      [ALICE, 'owner_changed', true],
      [BOB, 'owner_changed', false],
      [ALICE, 'daily_changed', false],
      [BOB, 'daily_changed', false],
    ]);
  });
  const code = (done: Promise<void>) =>
    done.then(
      () => 'followed',
      (err: { cause?: { code?: string } }) => err.cause?.code,
    );
  const NOT_IN_IT = 'protocol.protected_account_not_in_it';

  // Catches: anybody who is signed in being told of every payment and every silence of somebody else, whose address is public.
  it('is whoever it names, and nobody else', async () => {
    const { world, store, warnings } = setup();
    world.wallets[ALICE] = [at(77)];
    expect(await code(warnings().follow(ALICE, { chainId: CHAIN, account: MINE }))).toBe(NOT_IN_IT);
    // Somebody without a wallet has nothing in common with an account that names no heir and no next key.
    world.wallets[ALICE] = [zeroAddress];
    expect(await code(warnings().follow(ALICE, { chainId: CHAIN, account: MINE }))).toBe(NOT_IN_IT);
    expect(await store.of(ALICE)).toEqual([]);
    world.wallets[ALICE] = [at(77)];
    const plain = world.state;
    for (const named of [{ owner: at(77) }, { daily: at(77) }, { next: at(77) }, { heir: at(77) }, { guardians: [at(77)] }]) {
      world.state = { ...plain, ...named };
      const w = warnings();
      expect(await code(w.follow(ALICE, { chainId: CHAIN, account: MINE }))).toBe('followed');
      await store.remove({ userId: ALICE, chainId: CHAIN, account: MINE });
    }
  });

  // Catches: somebody who shows a signature that the key gave for another person, another contract or another network, or an address without one.
  it('is whoever shows its main key, by a signature that names this person', async () => {
    const { world, warnings } = setup();
    world.wallets[BOB] = [];
    const main = privateKeyToAccount(generatePrivateKey());
    world.state = { ...world.state, owner: main.address };
    const shown = async (of = { chainId: CHAIN, keeper: KEEPER, person: BOB }) => ({
      key: main.address,
      signature: await main.signTypedData(keyIsTyped(of)),
    });
    // The app works out the same (`features/protocol/protected-account/keeper-viem.test.ts`), or nobody's key would ever be known here.
    expect(hashTypedData(keyIsTyped({ chainId: 84_532, keeper: at(1), person: 'person-1' }))).toBe(
      '0x4ff3b54b1eec5e9b49ceb041405780c11cb2cccdf1641edd7e9fba49fc1f4164',
    );
    const w = warnings();
    for (const wrong of [
      await shown({ chainId: CHAIN, keeper: KEEPER, person: ALICE }),
      await shown({ chainId: 1, keeper: KEEPER, person: BOB }),
      await shown({ chainId: CHAIN, keeper: MINE, person: BOB }),
      { ...(await shown()), key: at(9) },
      { key: main.address, signature: '0x00' },
    ])
      expect(await code(w.follow(BOB, { chainId: CHAIN, account: MINE, shown: wrong }))).toBe(NOT_IN_IT);
    expect(await code(w.follow(BOB, { chainId: CHAIN, account: MINE, shown: await shown() }))).toBe('followed');
    expect((await w.followed(BOB)).accounts).toEqual([{ chainId: CHAIN, account: MINE, keys: [main.address], own: null }]);
    // Their other device asks without the key, and what was shown once stays.
    expect(await code(w.follow(BOB, { chainId: CHAIN, account: MINE }))).toBe('followed');
    expect((await w.followed(BOB)).accounts[0]?.keys).toEqual([main.address]);
  });

  // Catches: an account that somebody else put onto a person's list and that counts as theirs without their knowing.
  it('tells whoever shows the main key that the account counts as theirs now, before it does, and tells nobody else', async () => {
    const { world, store, warnings } = setup();
    const main = privateKeyToAccount(generatePrivateKey());
    const own = async () => (await store.of(ALICE)).flatMap((one) => (one.own ? [[one.account, one.own]] : []));
    world.own = true;
    world.state = { ...world.state, owner: main.address };
    const shown = {
      key: main.address,
      signature: await main.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE })),
    };
    const w = warnings();
    // A friend of whose account it is.
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    await w.tick();
    expect(world.said).toEqual([]);
    // Nobody takes the word: they follow it all the same, and it doesn't count.
    world.refuse = true;
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown });
    expect([(await w.followed(ALICE)).accounts.length, await own()]).toEqual([1, []]);
    world.refuse = false;
    world.now += 3_601;
    world.onSay = async () => void expect(await own()).toEqual([]);
    // That its owner is a key of theirs makes it nobody's by itself: they say so, by showing it for this account.
    await w.tick();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    expect([world.said, await own()]).toEqual([[], []]);
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown });
    expect(world.said).toMatchObject([{ userId: ALICE, account: MINE, warning: 'own_account' }]);
    const wait = Date.parse(world.said[0]!.from!) - Date.now();
    expect(wait).toBeGreaterThan(23 * 3_600_000);
    expect(wait).toBeLessThanOrEqual(24 * 3_600_000);
    expect(await own()).toEqual([[MINE, main.address]]);
    // Once, however often it is shown and looked at.
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown });
    world.now += 3_601;
    await w.tick();
    expect(world.said).toHaveLength(1);
  });

  // Catches: a key that somebody else showed in front of an open app. It stood with the person's real account for good, and made another account count as
  // theirs that their page showed nowhere, so nothing took it off their list (1 Jan 2027).
  it('leaves no key of an account that they took off their list with one that doesn’t name it', async () => {
    const { world, store, warnings } = setup();
    const [main, other] = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())],
      shown = async (key: typeof main) => ({
        key: key.address,
        signature: await key.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE })),
      }),
      THIRD = at(5),
      keys = async () => Object.fromEntries((await store.of(ALICE)).map((one) => [one.account, one.keys]));
    world.own = true;
    world.others = {
      [MINE]: { ...world.state, owner: main.address, daily: at(21), guardians: [] },
      [THIRD]: { ...world.state, owner: other.address, guardians: [] },
    };
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: await shown(main) });
    // Theirs names their wallet, and that key has nothing to do with it.
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: await shown(other) });
    // This one names them as a friend.
    await w.follow(ALICE, { chainId: CHAIN, account: THEIRS });
    await w.follow(ALICE, { chainId: CHAIN, account: THIRD, shown: await shown(other) });
    expect(await keys()).toEqual({ [MINE]: [main.address], [THEIRS]: [], [THIRD]: [other.address] });
    // Friends named that key as the next owner of theirs, and that alone makes it nobody's.
    world.others[MINE] = { ...world.others[MINE]!, next: other.address };
    // It can name it for every day, too, and the way off the list waits for no network.
    world.others[THEIRS] = { ...world.state, daily: other.address };
    world.away = true;
    await w.unfollow(ALICE, CHAIN, THIRD);
    world.away = false;
    expect(await keys()).toEqual({ [MINE]: [main.address], [THEIRS]: [] });
    world.said.length = 0;
    world.others[THEIRS] = { ...world.state, owner: other.address, guardians: [] };
    world.now += 3_601;
    world.logs.push({ name: 'OwnerChanged', args: { safe: THEIRS }, block: 101n, key: '0x101:0' });
    world.block = 101n;
    await w.tick();
    expect(world.said.map((one) => [one.account, one.warning])).toEqual([[THEIRS, 'left_out']]);
    expect(await keys()).toEqual({ [MINE]: [main.address] });
  });

  // Catches: the same while the other one is still on the list. What an account names is its owner's to choose, so it makes nothing anybody's.
  it('takes no account for theirs by what it names, nor by a key they showed for another one', async () => {
    const { world, store, warnings } = setup();
    const main = privateKeyToAccount(generatePrivateKey()),
      typed = keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }),
      shown = { key: main.address, signature: await main.signTypedData(typed) },
      own = async () => Object.fromEntries((await w.followed(ALICE)).accounts.map((one) => [one.account, [one.keys, one.own]]));
    world.own = true;
    world.others[MINE] = { ...world.state, owner: main.address };
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: THEIRS });
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown });
    world.said.length = 0;
    for (const names of [{ daily: main.address }, { next: main.address }, { heir: main.address }, { owner: main.address, guardians: [] }]) {
      world.others[THEIRS] = { ...world.state, ...names };
      world.now += 3_601;
      await w.tick();
      await w.follow(ALICE, { chainId: CHAIN, account: THEIRS });
      expect([world.said, await own()]).toEqual([[], { [THEIRS]: [[], null], [MINE]: [[main.address], main.address] }]);
    }
    // One that only names the key they show isn't theirs either, and one that it owns is.
    world.others[at(5)] = { ...world.state, daily: main.address };
    await w.follow(ALICE, { chainId: CHAIN, account: at(5), shown });
    await w.follow(ALICE, { chainId: CHAIN, account: THEIRS, shown });
    expect(await own()).toEqual({
      [THEIRS]: [[main.address], main.address],
      [MINE]: [[main.address], main.address],
      [at(5)]: [[main.address], null],
    });
    // Taken off the list it counts no more, also when nobody can be told, and then it stays where they see it.
    world.refuse = true;
    await expect(w.unfollow(ALICE, CHAIN, THEIRS)).rejects.toThrow('the bus is down');
    expect((await own())[THEIRS]).toEqual([[main.address], null]);
    world.refuse = false;
    await w.tick();
    expect((await own())[THEIRS]).toEqual([[main.address], null]);
    await w.unfollow(ALICE, CHAIN, THEIRS);
    expect(store.rows.map((one) => one.account)).toEqual([MINE, at(5)]);
  });

  // Catches: an account that counts as theirs by a key which newer ones pushed out, and that their page therefore shows nowhere.
  it('names the key by which an account counts as theirs, however many came after it', async () => {
    const { world, store, warnings } = setup();
    const row = { userId: ALICE, chainId: CHAIN, account: MINE, seenBlock: 100n, sinceBlock: 1n };
    world.wallets[ALICE] = [];
    world.state = { ...world.state, owner: at(31), guardians: [] };
    await store.add({ ...row, key: at(31) }, 9);
    await store.note(row, at(31));
    for (const n of [32, 33, 34, 35, 36]) await store.add({ ...row, key: at(n) }, 9);
    const w = warnings();
    world.block = 101n;
    await w.tick();
    expect(world.said).toEqual([]);
    expect((await w.followed(ALICE)).accounts).toMatchObject([{ own: at(31) }]);
  });

  // Catches: a word that nobody hears, because it goes out under the name of an old one, while the account counts as theirs again.
  it('tells them again when an account goes back to a key it had before', async () => {
    const { world, warnings } = setup();
    const [one, two] = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())];
    world.own = true;
    const w = warnings();
    for (const [i, key] of [one, two, one, two].entries()) {
      world.state = { ...world.state, owner: key.address, claims: String(i) };
      const signature = await key.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }));
      await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: { key: key.address, signature } });
    }
    expect(world.said.map((said) => said.warning)).toEqual(Array(4).fill('own_account'));
    expect(new Set(world.said.map((said) => said.warningKey)).size).toBe(4);
  });

  // Catches: an account that counts as theirs again without a word, because they took it off their list just when nobody could be told.
  it('tells them again when they show the key after taking the account off failed halfway', async () => {
    const { world, store, warnings } = setup();
    const main = privateKeyToAccount(generatePrivateKey());
    world.own = true;
    world.state = { ...world.state, owner: main.address };
    const signature = await main.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }));
    const w = warnings(),
      shows = () => w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: { key: main.address, signature } }),
      own = async () => (await w.followed(ALICE)).accounts.map((one) => one.own);
    // Told, and then it couldn't be noted: the same word once more, and nobody hears it twice.
    vi.spyOn(store, 'note').mockRejectedValueOnce(new Error('the store is away'));
    await shows();
    expect(await own()).toEqual([null]);
    await shows();
    expect(await own()).toEqual([main.address]);
    expect(new Set(world.said.map((said) => said.warningKey)).size).toBe(1);
    world.refuse = true;
    await expect(w.unfollow(ALICE, CHAIN, MINE)).rejects.toThrow('the bus is down');
    expect(await own()).toEqual([null]);
    world.refuse = false;
    await shows();
    expect(await own()).toEqual([main.address]);
    expect(world.said.map((said) => said.warning)).toEqual(Array(3).fill('own_account'));
    expect(new Set(world.said.map((said) => said.warningKey)).size).toBe(2);
  });

  // Catches: an account that goes to another key while their page still has to show it, and back a day later, when it counts at once and nobody says a word.
  it('begins anew when another key owned it meanwhile, with a new word and a new day', async () => {
    const { world, store, warnings } = setup();
    const main = privateKeyToAccount(generatePrivateKey()),
      typed = keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }),
      own = async () => (await store.of(ALICE))[0]?.own;
    world.own = true;
    world.state = { ...world.state, owner: main.address, guardians: [], claims: '1' };
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: { key: main.address, signature: await main.signTypedData(typed) } });
    await w.tick();
    expect([world.said.length, await own()]).toEqual([1, main.address]);
    // It names that key still, for every day, so it stays on the list. No round about a silence is due.
    for (const [state, block] of [
      [{ owner: at(66), daily: main.address, claims: '2' }, 101n],
      [{ owner: main.address, daily: zeroAddress, claims: '3' }, 102n],
    ] as const) {
      world.state = { ...world.state, ...state };
      world.logs.push({ name: 'Cleared', args: { safe: MINE }, block, key: `0x${block}:0` });
      world.block = block;
      await w.tick();
      expect([(await w.followed(ALICE)).accounts[0]?.keys, await own()]).toEqual([[main.address], null]);
    }
    expect(world.said).toHaveLength(1);
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: { key: main.address, signature: await main.signTypedData(typed) } });
    expect(await own()).toBe(main.address);
    // Another key that they showed since is not forgotten with the one from before.
    await store.forget({ userId: ALICE, chainId: CHAIN, account: MINE }, at(66));
    expect(await own()).toBe(main.address);
    expect(world.said.map((one) => one.warning)).toEqual(['own_account', 'own_account']);
    expect(new Set(world.said.map((one) => one.warningKey)).size).toBe(2);
  });

  // Catches: a thief who has the everyday wallet switched off, or the main key, after which the owner hears nothing more.
  it('hears on by the key it showed once its wallet is no longer named', async () => {
    const { world, warnings, happens } = setup();
    const main = privateKeyToAccount(generatePrivateKey());
    world.wallets[ALICE] = [at(8)];
    world.state = { ...world.state, owner: main.address };
    const w = warnings();
    const signature = await main.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }));
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: { key: main.address, signature } });
    world.state = { ...world.state, daily: zeroAddress };
    happens('DailySet', { safe: MINE }, 101n);
    world.block = 101n;
    await w.tick();
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 102n);
    world.block = 102n;
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['daily_changed', 'change_asked']);
  });

  // Catches: a former friend who is told of a life they left long ago, and an owner who isn't told that somebody else has the account now.
  it('hears what ends their part in it, and nothing after that', async () => {
    const { world, store, warnings, happens } = setup();
    world.wallets[BOB] = [at(9)];
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    await w.tick();
    // Bob was its owner until now, and Alice stays a friend.
    world.state = { ...world.state, owner: at(66) };
    happens('OwnerChanged', { safe: MINE, from: at(9), to: at(66) }, 101n);
    world.block = 101n;
    await w.tick();
    expect(world.said.map((one) => [one.userId, one.warning])).toEqual([
      [ALICE, 'owner_changed'],
      [BOB, 'owner_changed'],
      [BOB, 'left_out'],
    ]);
    expect(await store.of(BOB)).toEqual([]);
    world.state = { ...world.state, guardians: [] };
    happens('GuardiansSet', { safe: MINE }, 102n);
    world.block = 102n;
    await w.tick();
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 103n);
    world.block = 103n;
    await w.tick();
    expect(world.said.slice(3).map((one) => [one.userId, one.warning])).toEqual([[ALICE, 'left_out']]);
    expect(await store.of(ALICE)).toEqual([]);
  });

  // Catches: an owner whose new main key we were never shown, because that one request got lost. Their row went in silence, and with it every later
  // warning about their own account (31 Dec 2026).
  it('lets nobody go without a word, and says it again when it isn’t taken', async () => {
    const { world, store, warnings, happens } = setup();
    world.wallets[ALICE] = [at(9)];
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    world.state = { ...world.state, owner: at(66), guardians: [] };
    happens('OwnerChanged', { safe: MINE, from: at(9), to: at(66) }, 101n);
    [world.block, world.refuse] = [101n, true];
    await w.tick();
    expect(await store.of(ALICE)).toHaveLength(1);
    world.refuse = false;
    await w.tick();
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['owner_changed', 'left_out']);
    expect(await store.of(ALICE)).toEqual([]);
  });
  // Catches: the same, although that key was shown for another account of theirs, or is shown while the round is still running.
  it('keeps whoever is known by the new key from elsewhere, or shows it this very moment', async () => {
    const [main, other] = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())],
      shown = async (key: typeof main) => ({
        key: key.address,
        signature: await key.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE })),
      });
    for (const how of ['at another account', 'in the middle', 'in the middle, at another account']) {
      const { world, store, warnings, happens } = setup();
      world.wallets[ALICE] = [];
      const w = warnings();
      world.block = 99n;
      world.state = { ...world.state, owner: main.address, guardians: [other.address] };
      world.block = 100n;
      await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: await shown(main) });
      if (how === 'at another account') await w.follow(ALICE, { chainId: CHAIN, account: THEIRS, shown: await shown(other) });
      world.state = { ...world.state, owner: other.address, guardians: [] };
      happens('OwnerChanged', { safe: MINE, from: main.address, to: other.address }, 101n);
      world.block = 101n;
      if (how !== 'at another account') {
        const key = await shown(other);
        world.onSay = async () => {
          world.onSay = null;
          await w.follow(ALICE, { chainId: CHAIN, account: how === 'in the middle' ? MINE : THEIRS, shown: key });
        };
      }
      await w.tick();
      happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 102n);
      world.block = 102n;
      await w.tick();
      expect([how, ...world.said.filter((one) => one.account === MINE).map((one) => one.warning)]).toEqual([
        how,
        'owner_changed',
        'change_asked',
      ]);
      expect((await store.of(ALICE)).some((one) => one.account === MINE)).toBe(true);
    }
  });

  // Catches: a person's second account that goes silent with the first one, or goes without a word where only the first one's key was known.
  it.each(['they stop following the first', 'the first names them no more'])('hears on of the second account when %s', async (how) => {
    const { world, store, warnings, happens } = setup();
    world.wallets[ALICE] = [];
    const main = privateKeyToAccount(generatePrivateKey()),
      typed = keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE }),
      shown = { key: main.address, signature: await main.signTypedData(typed) },
      gone = async (block: bigint) => {
        if (how === 'they stop following the first') await w.unfollow(ALICE, CHAIN, MINE);
        else {
          world.others[MINE] = { ...world.state, owner: at(66) };
          happens('OwnerChanged', { safe: MINE, from: main.address, to: at(66) }, block);
        }
        world.block = block;
        await w.tick();
        await w.tick();
      };
    world.block = 99n;
    world.state = { ...world.state, owner: main.address, heir: HEIR, silence: 90 * DAY };
    world.block = 100n;
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown });
    // Without the key they hear of it as long as the first one says whose it is, and are told when that ends.
    await w.follow(ALICE, { chainId: CHAIN, account: THEIRS });
    expect((await store.of(ALICE)).map((one) => one.keys)).toEqual([[main.address], []]);
    await gone(101n);
    expect(world.said.at(-1)).toMatchObject({ account: THEIRS, warning: 'left_out' });
    expect(await store.of(ALICE)).toEqual([]);
    // With it the second one stands by itself.
    delete world.others[MINE];
    for (const account of [MINE, THEIRS]) await w.follow(ALICE, { chainId: CHAIN, account, shown });
    await gone(102n);
    expect((await store.of(ALICE)).map((one) => one.account)).toEqual([THEIRS]);
    world.said.length = 0;
    happens(
      'Asked',
      { safe: THEIRS, from: T0 + DAY, call: encodeFunctionData({ abi, functionName: 'leave', args: [THEIRS, at(6)] }) },
      103n,
    );
    happens('HeirWaits', { safe: THEIRS, from: T0 + DAY }, 104n);
    [world.block, world.now] = [104n, T0 + 50 * DAY];
    await w.tick();
    expect(world.said.map((one) => [one.account, one.warning])).toEqual([
      [THEIRS, 'leave_asked'],
      [THEIRS, 'heir_waits'],
      [THEIRS, 'silence'],
    ]);
    // And it is told that this one is gone too.
    world.state = { ...world.state, owner: at(66) };
    happens('OwnerChanged', { safe: THEIRS, from: main.address, to: at(66) }, 105n);
    world.block = 105n;
    await w.tick();
    expect(world.said.slice(3).map((one) => one.warning)).toEqual(['owner_changed', 'left_out']);
    expect(await store.of(ALICE)).toEqual([]);
  });

  // Catches: a word of the very round in which somebody shows the new key, taken for nobody's because their service knew only the old one when it began.
  it('hears what was nobody’s by the keys they had, once they showed the one it is about', async () => {
    const { world, warnings, happens } = setup();
    [world.wallets[ALICE], world.again] = [[], 10n];
    const [main, other] = [privateKeyToAccount(generatePrivateKey()), privateKeyToAccount(generatePrivateKey())],
      shown = async (key: typeof main) => ({
        key: key.address,
        signature: await key.signTypedData(keyIsTyped({ chainId: CHAIN, keeper: KEEPER, person: ALICE })),
      });
    world.block = 99n;
    world.state = { ...world.state, owner: main.address };
    world.block = 100n;
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: await shown(main) });
    world.state = { ...world.state, owner: other.address };
    happens('OwnerChanged', { safe: MINE, from: main.address, to: other.address }, 101n);
    world.block = 101n;
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 102n);
    world.block = 102n;
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['owner_changed']);
    await w.follow(ALICE, { chainId: CHAIN, account: MINE, shown: await shown(other) });
    for (let n = 0; n < 2; n += 1) {
      world.block += 1n;
      await w.tick();
    }
    expect(world.said.map((one) => one.warning)).toEqual(['owner_changed', 'change_asked']);
  });

  // Catches: one round over several blocks that tells a former owner what the new one does.
  it('hears nothing after that in the same round either', async () => {
    const { world, warnings, happens } = setup();
    world.wallets[BOB] = [at(9)];
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.follow(BOB, { chainId: CHAIN, account: MINE });
    world.state = { ...world.state, owner: at(66) };
    happens('OwnerChanged', { safe: MINE, from: at(9), to: at(66) }, 101n);
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 102n);
    world.block = 102n;
    await w.tick();
    const heard = (who: string) => world.said.filter((one) => one.userId === who).map((one) => one.warning);
    expect(heard(BOB)).toEqual(['owner_changed', 'left_out']);
    expect(heard(ALICE)).toEqual(['owner_changed', 'change_asked']);
  });

  // Catches: an owner who set it up a moment ago and is taken for a stranger, because the round looks at a block from before their account was there.
  it('is still in it when the account is newer than the block that is looked at', async () => {
    const { world, store, warnings, happens } = setup();
    [world.behind, world.made] = [3n, 99n];
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.tick();
    expect(await store.of(ALICE)).toHaveLength(1);
    // Somebody who was taken off right after they began is looked at too, once their block is far enough behind.
    world.state = { ...world.state, guardians: [] };
    happens('GuardiansSet', { safe: MINE }, 101n);
    world.block = 102n;
    await w.tick();
    expect(await store.of(ALICE)).toHaveLength(1);
    world.block = 104n;
    await w.tick();
    expect(await store.of(ALICE)).toEqual([]);
  });

  // Catches: an heir who loses the account, takes it back within minutes, and never hears of anything in it again. Seed 62230290059 of the random stories.
  it('goes on for whoever was out for a moment and is back, and ends once they are out for good', async () => {
    const { world, store, warnings, happens } = setup();
    [world.behind, world.again] = [3n, 10n];
    const w = warnings();
    const { state } = world;
    const names = (guardians: Address[], block: bigint) => {
      world.block = block - 1n;
      world.state = { ...state, guardians };
      happens('GuardiansSet', { safe: MINE }, block);
      world.block = block;
    };
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    names([], 101n);
    names([at(21)], 110n);
    // The block up to which nothing can come any more lies between the two: 104.
    world.block = 117n;
    await w.tick();
    expect(await store.of(ALICE)).toHaveLength(1);
    happens('Asked', { safe: MINE, from: T0 + DAY, call: '0x' }, 118n);
    world.block = 121n;
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['change_asked']);
    names([], 130n);
    // Out since 130, and what happened up to there isn't told yet.
    happens('OwnerNamed', { safe: MINE, from: T0 + DAY, overrules: false }, 130n);
    world.block = 131n;
    await w.tick();
    expect(await store.of(ALICE)).toHaveLength(1);
    world.block = 143n;
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['change_asked', 'owner_named', 'left_out']);
    expect(await store.of(ALICE)).toEqual([]);
  });

  // Catches: somebody who came and went within minutes, and is taken off before they heard why.
  it('ends only after the last word, also for whoever came and went since', async () => {
    const { world, store, warnings, happens } = setup();
    [world.behind, world.again] = [3n, 10n];
    const w = warnings();
    const { state } = world;
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    for (const [block, guardians] of [
      [101n, []],
      [110n, [at(21)]],
      [116n, []],
    ] as const) {
      world.block = block - 1n;
      world.state = { ...state, guardians: [...guardians] };
      happens('GuardiansSet', { safe: MINE }, block);
    }
    happens('OwnerChanged', { safe: MINE, from: at(9), to: at(66) }, 116n);
    // Told up to 114, and out again since 116.
    world.block = 117n;
    await w.tick();
    expect(await store.of(ALICE)).toHaveLength(1);
    world.block = 130n;
    await w.tick();
    expect(world.said.map((one) => one.warning)).toEqual(['owner_changed', 'left_out']);
    expect(await store.of(ALICE)).toEqual([]);
  });

  // Catches: a network that didn't answer in between, after which nobody looks any more at who is still in it.
  it('is looked at again when the network was away, and after a restart', async () => {
    const { world, store, warnings, happens } = setup();
    const w = warnings();
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    await w.tick();
    world.state = { ...world.state, guardians: [] };
    happens('GuardiansSet', { safe: MINE }, 101n);
    world.block = 101n;
    world.away = true;
    await w.tick();
    world.away = false;
    expect(await store.of(ALICE)).toHaveLength(1);
    await w.tick();
    expect(await store.of(ALICE)).toEqual([]);
    world.state = { ...world.state, guardians: [at(21)] };
    await w.follow(ALICE, { chainId: CHAIN, account: MINE });
    world.state = { ...world.state, guardians: [] };
    world.block = 102n;
    await warnings().tick();
    expect(await store.of(ALICE)).toEqual([]);
  });
});

// Catches: an app that may take ten dollars a day hearing that its giver asked for a payment, because the service was away and the node forgot that block.
it('tells whoever only has an allowance nothing after a long outage, and everybody else a word too many', async () => {
  const { world, warnings, happens } = setup(),
    w = warnings();
  world.wallets[BOB] = [at(77)];
  world.state = { ...world.state, allowed: [at(77)] };
  world.block += 1n;
  for (const who of [ALICE, BOB]) await w.follow(who, { chainId: CHAIN, account: MINE });
  world.block += 2n;
  happens('Asked', { safe: MINE, from: T0, call: '0xdeadbeef' }, world.block);
  world.lost = world.block + 50n;
  world.block += 300n;
  await w.tick();
  expect(world.said.map(({ userId, warning }) => [userId, warning])).toEqual([[ALICE, 'change_asked']]);
  expect(world.errors).toEqual([]);
});
