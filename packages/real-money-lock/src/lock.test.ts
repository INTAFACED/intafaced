import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, parseAmount, ZERO } from '@intafaced/money-math';
import { parseRelease, RealMoneyLock, RealMoneyRefusedError, releaseText, TallyFile, type RealMoneyLockOptions } from './index.js';

const made = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST founder ${name}`)));
const [one, other, stranger] = [made('one'), made('other'), made('stranger')];
const COMMIT = 'a'.repeat(40);
const ACCOUNT = `0x${'1'.repeat(40)}`;
const NOW = new Date('2027-01-10T12:00:00Z');
const RELEASE = {
  commit: COMMIT,
  network: 'mainnet' as const,
  allows: ['trade' as const],
  accounts: [ACCOUNT],
  largest: parseAmount('50'),
  largestPerDay: parseAmount('120'),
  endsAt: new Date('2027-01-11T12:00:00Z'),
};
const TEXT = releaseText(RELEASE);
const sign = (who: typeof one, text = TEXT) => who.signMessage({ message: text });
const both = async (text = TEXT) => ({ text, signatures: [await sign(one, text), await sign(other, text)] });
const ENV = { APP_ENV: 'prod', REAL_MONEY_RELEASE_FILE: '/release.json', REAL_MONEY_FOUNDERS: `${one.address},${other.address}` };

const folder = mkdtempSync(join(tmpdir(), 'real-money-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

interface Case {
  readonly env?: Record<string, string>;
  readonly file?: unknown;
  readonly builtFrom?: string | null;
  readonly now?: Date;
  readonly evenIfEnded?: boolean;
  readonly tally?: TallyFile;
}
async function options({ env = {}, file, builtFrom = COMMIT, now = NOW, evenIfEnded, tally }: Case = {}): Promise<RealMoneyLockOptions> {
  const held = file === undefined ? await both() : file;
  return {
    tally: tally ?? new TallyFile(':memory:'),
    env: { ...ENV, ...env },
    clock: () => now,
    builtFrom: () => builtFrom,
    readRelease: () => (held === null ? null : typeof held === 'string' ? held : JSON.stringify(held)),
    ...(evenIfEnded === undefined ? {} : { evenIfEnded }),
  };
}
const reasonOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof RealMoneyRefusedError) return error.reason;
    throw error;
  }
  return 'let through';
};
const trade = (key: string, usd: string, account = ACCOUNT) => ({ purpose: 'trade' as const, key, account, usd: parseAmount(usd) });

describe('the lock on real money', () => {
  it('opens for a release both founders signed, in either order, and shows what they signed', async () => {
    const { text, signatures } = await both();
    for (const order of [signatures, [...signatures].reverse()])
      await expect((await RealMoneyLock.open(await options({ file: { text, signatures: order } }))).release()).resolves.toMatchObject({
        commit: COMMIT,
        accounts: [ACCOUNT],
      });
    expect(text).toBe(
      `INTAFACED: this build may move real money\nCommit: ${COMMIT}\nNetwork: mainnet\nAllows: trade\nAccounts: ${ACCOUNT}\n` +
        'Largest single amount: 50 USD\nLargest total in 24 hours: 120 USD\n' +
        'The total for trading counts every order that opens or grows a trade. Closing one is never held back.\nEnds: 2027-01-11T12:00:00Z',
    );
  });

  // Catches: any way around the two signatures, the one build, the limits as signed, or production only.
  it('each planted mistake is refused under its own name, at the start', async () => {
    const good = await both();
    const planted: [string, Case][] = [
      ...['dev', 'test', 'staging', 'production', 'PROD', ''].map((APP_ENV): [string, Case] => ['not_production', { env: { APP_ENV } }]),
      ['not_production', { env: { INTAFACED_BETA_POSTURE: 'test-networks' } }],
      ['build_unknown', { builtFrom: null }],
      ['build_unknown', { builtFrom: '' }],
      ['founders_unset', { env: { REAL_MONEY_FOUNDERS: ' ' } }],
      ['founders_invalid', { env: { REAL_MONEY_FOUNDERS: one.address } }],
      ['founders_invalid', { env: { REAL_MONEY_FOUNDERS: `${one.address},${one.address.toLowerCase()}` } }],
      ['founders_invalid', { env: { REAL_MONEY_FOUNDERS: `${one.address},${other.address},${stranger.address}` } }],
      ['release_missing', { env: { REAL_MONEY_RELEASE_FILE: '' } }],
      ['release_missing', { file: null }],
      ['release_missing', { file: '\n' }],
      ['release_unreadable', { file: '{' }],
      ['release_unreadable', { file: { text: TEXT } }],
      ['signature_missing', { file: { text: TEXT, signatures: [good.signatures[0]] } }],
      ['signature_missing', { file: { text: TEXT, signatures: [good.signatures[0], ''] } }],
      ['signature_missing', { file: { text: TEXT, signatures: [...good.signatures, await sign(stranger)] } }],
      ['signed_twice_by_one', { file: { text: TEXT, signatures: [good.signatures[0], good.signatures[0]] } }],
      ['signature_not_a_founders', { file: { text: TEXT, signatures: [good.signatures[0], await sign(stranger)] } }],
      ['signature_not_a_founders', { file: { text: TEXT, signatures: [good.signatures[0], '0x12'] } }],
      ['signature_not_a_founders', { file: { ...good, text: TEXT.replace('50 USD', '5000 USD') } }],
      ['signature_not_a_founders', { file: { ...good, text: TEXT.replace('120 USD', '121 USD') } }],
      ['signature_not_a_founders', { file: { ...good, text: TEXT.replace('2027-01-11', '2028-01-11') } }],
      ['signature_not_a_founders', { file: { ...good, text: TEXT.replace(ACCOUNT, `0x${'2'.repeat(40)}`) } }],
      ['other_build', { builtFrom: 'b'.repeat(40) }],
      ['other_build', { file: await both(TEXT.replace(COMMIT, 'b'.repeat(40))) }],
      ['other_network', { file: await both(releaseText({ ...RELEASE, network: 'testnet' as 'mainnet' })) }],
      ['release_ended', { now: new Date('2027-01-11T12:00:00Z') }],
    ];
    for (const [reason, mistake] of planted)
      expect([reason, await reasonOf(RealMoneyLock.open(await options(mistake)))]).toEqual([reason, reason]);
  });

  it('takes the one way of writing a release and no other, so nobody signs one figure and gets another', () => {
    for (const [from, to] of [
      ['Largest single amount: 50 USD', 'Largest single amount: 050 USD'],
      ['Largest single amount: 50 USD', 'Largest single amount: 5e1 USD'],
      ['Largest single amount: 50 USD', 'Largest single amount: 0 USD'],
      ['Largest single amount: 50 USD', 'Largest single amount: -50 USD'],
      ['Allows: trade', 'Allows: trade, everything'],
      ['Allows: trade', 'Allows: '],
      ['12:00:00Z', '12:00:00+08:00'],
      ['Ends: ', 'Ends:  '],
      ['Closing one is never held back.', 'Closing one is held back.'],
      ['The total for trading counts every order that opens or grows a trade. Closing one is never held back.\n', ''],
      ['Network', 'network'],
      [ACCOUNT, `${ACCOUNT}, ${ACCOUNT}`],
    ] as const)
      expect(() => parseRelease(TEXT.replace(from, to)), to).toThrow(RealMoneyRefusedError);
    for (const text of [`${TEXT}\n`, ` ${TEXT}`, `${TEXT}\nx: 1`]) expect(() => parseRelease(text)).toThrow(RealMoneyRefusedError);
  });

  it('holds who, how much at once and what kind, again before every move', async () => {
    const lock = await RealMoneyLock.open(await options());
    await expect(lock.take(trade('a', '50'))).resolves.toBe(true);
    expect(await reasonOf(lock.take(trade('b', '50.000000000000000001')))).toBe('above_largest');
    expect(await reasonOf(lock.take(trade('b', '1', `0x${'2'.repeat(40)}`)))).toBe('account_not_allowed');
    expect(await reasonOf(lock.take({ ...trade('b', '1'), purpose: 'send' }))).toBe('not_allowed');
    expect(await reasonOf(lock.take({ ...trade('b', '1'), usd: null }))).toBe('amount_unknown');
    expect(await reasonOf(lock.take({ ...trade('b', '1'), usd: ZERO }))).toBe('amount_unknown');
  });

  // Catches: a release that was taken away or ended while the program runs, and still lets orders out.
  it('a release that is taken away or ends shuts at once, and one that has ended can still start for closing', async () => {
    let held: string | null = JSON.stringify(await both());
    let now = NOW;
    const lock = await RealMoneyLock.open({ ...(await options()), readRelease: () => held, clock: () => now });
    await lock.check(trade('a', '1'));
    held = null;
    expect(await reasonOf(lock.check(trade('a', '1')))).toBe('release_missing');
    held = JSON.stringify(await both());
    now = new Date('2027-01-12T00:00:00Z');
    expect(await reasonOf(lock.take(trade('a', '1')))).toBe('release_ended');
    const late = await RealMoneyLock.open(await options({ now, evenIfEnded: true }));
    expect(await reasonOf(late.take(trade('a', '1')))).toBe('release_ended');
    expect(await reasonOf(RealMoneyLock.open(await options({ now, evenIfEnded: true, builtFrom: 'b'.repeat(40) })))).toBe('other_build');
  });
});

describe('what went out in 24 hours', () => {
  const at = (ms: number) => new Date(NOW.getTime() + ms);
  const day = 24 * 60 * 60 * 1000;

  // Catches: a lost answer that gives its room back, a retry that counts twice, and a restart that forgets.
  it('a lost answer and a restart stay counted, a retry counts once, and only a definite no gives room back', async () => {
    const path = join(folder, 'tally.sqlite');
    const before = new TallyFile(path);
    const lock = await RealMoneyLock.open(await options({ tally: before }));
    expect(await lock.take(trade('lost', '50'))).toBe(true);
    expect(await lock.take(trade('lost', '50'))).toBe(false);
    expect(await reasonOf(lock.take(trade('lost', '49')))).toBe('key_reused');
    await lock.take(trade('second', '50'));
    before.close();

    const again = await RealMoneyLock.open(await options({ tally: new TallyFile(path) }));
    expect(await reasonOf(again.take(trade('third', '20.000000000000000001')))).toBe('day_total_reached');
    await again.giveBack({ purpose: 'trade', key: 'second' });
    await again.take(trade('third', '50'));
    expect(await reasonOf(again.check(trade('fourth', '20.01')))).toBe('day_total_reached');
    await again.take(trade('fourth', '20'));
  });

  it('counts any 24 hours, not a calendar day', async () => {
    const tally = new TallyFile(':memory:');
    const entry = (key: string, ms: number) => ({ ...trade(key, '50'), atMs: at(ms).getTime() });
    const most = parseAmount('120');
    await tally.take(entry('a', 0), most);
    await tally.take(entry('b', day / 2), most);
    await expect(tally.take(entry('c', day - 1), most)).rejects.toThrow(/24 hours/);
    await expect(tally.take(entry('c', day), most)).resolves.toBe(true);
  });

  // Catches: a second signature under a name that was counted, in a day or long after it.
  it('another signature under the same name is let through only once the first was given back', async () => {
    const tally = new TallyFile(':memory:');
    const signed = (by: string, ms: number) => ({ ...trade('a', '50'), atMs: at(ms).getTime(), signed: by });
    const most = parseAmount('120');
    expect([await tally.take(signed('1', 0), most), await tally.take(signed('1', 0), most)]).toEqual([true, false]);
    for (const ms of [0, 3 * day]) expect(await reasonOf(tally.take(signed('2', ms), most))).toBe('key_reused');
    await tally.giveBack({ purpose: 'trade', key: 'a' });
    expect(await tally.take(signed('2', 0), most)).toBe(true);
  });

  // Catches: a move tried again days later that goes out beside a full day, because its name was counted once.
  it('a move tried again after its 24 hours needs room again', async () => {
    const tally = new TallyFile(':memory:');
    const entry = (key: string, ms: number) => ({ ...trade(key, '50'), atMs: at(ms).getTime() });
    const most = parseAmount('120');
    await tally.take(entry('old', 0), most);
    await tally.take(entry('b', day), most);
    await tally.take(entry('c', day), most);
    await expect(tally.fits(entry('old', day), most)).rejects.toThrow(/24 hours/);
    await expect(tally.take(entry('old', day), most)).rejects.toThrow(/24 hours/);
    await tally.giveBack({ purpose: 'trade', key: 'c' });
    await expect(tally.take(entry('old', day), most)).resolves.toBe(false);
    await expect(tally.take(entry('d', day), most)).rejects.toThrow(/24 hours/);
  });

  // Catches: two programs that each see the last room and both take it.
  it('two at once never pass the total together', async () => {
    const path = join(folder, 'two.sqlite');
    const pair = [new TallyFile(path), new TallyFile(path)];
    const most = parseAmount('120');
    const taken = await Promise.all(
      Array.from({ length: 200 }, async (_, i) => {
        const usd = parseAmount(`${(i % 7) + 1}.37`);
        const entry = { purpose: 'trade' as const, key: `k${i}`, account: ACCOUNT, usd, atMs: NOW.getTime() };
        return (await reasonOf(pair[i % 2]!.take(entry, most))) === 'let through' ? usd : ZERO;
      }),
    );
    const total = taken.reduce(add, ZERO);
    expect(total <= most).toBe(true);
    expect(total > parseAmount('110')).toBe(true);
  });

  // Catches: a day's total that a restart forgets, because its path names no file.
  it('whatever a path is called, the tally is a file that the next start finds', async () => {
    const name = `file:TEST-${process.pid}?mode=memory`;
    const entry = { ...trade('a', '50'), atMs: NOW.getTime() };
    try {
      const [before, after] = [new TallyFile(name), new TallyFile(name)];
      expect([await before.take(entry, parseAmount('60')), await after.take(entry, parseAmount('60'))]).toEqual([true, false]);
      expect(existsSync(name)).toBe(true);
    } finally {
      rmSync(name, { force: true });
    }
  });

  it('a tally that cannot be written lets nothing out', async () => {
    const tally = new TallyFile(join(folder, 'gone.sqlite'));
    const lock = await RealMoneyLock.open(await options({ tally }));
    tally.close();
    expect(await reasonOf(lock.take(trade('a', '1')))).toBe('tally_unreadable');
    expect(await reasonOf(Promise.resolve().then(() => new TallyFile(folder)))).toBe('tally_unreadable');
  });
});
