import { describe, expect, it } from 'vitest';
import type { Account, Someone } from '../../plug/protected';
import { limitOf, long } from '../../base/protected-said';
import { endsOf } from '../../ui/you/kept/ends';
import { problemOf } from './check';
import { meaning, refusalOf, resting, toldTo } from './words';

const friends = (many: number): Someone[] =>
  Array.from({ length: many }, (_, i) => ({ address: `0x${String(i + 1).padStart(40, '0')}`, name: null }));
const partial = <T>(one: Partial<T>): T => one as T;
const hands = { key: `0x${'a'.repeat(40)}`, wallet: `0x${'b'.repeat(40)}`, silence: 0 };

// Catches: "until 13 Jan 2027 at the latest" beside waits of one minute (30 Dec 2026): the day a forgotten claim lapses, told as the wait that counts.
it('says which time ends what while nothing leaves', () => {
  const at = (minute: number) => Date.UTC(2026, 11, 30, 10, minute),
    lapses = Date.UTC(2027, 0, 13, 10, 5),
    next = { key: '0xnew', by: 'guardians' as const, from: at(5), until: lapses, overrules: false, yours: false },
    said = (minute: number) => resting({ now: at(minute), next, restsUntil: lapses }).words;
  expect(said(3)).toMatch(/Withdrawals are blocked\. The new key can take over the account from 30 Dec.*:05\./);
  expect(said(3)).toMatch(/the claim expires on 13 Jan/);
  expect(said(6)).toMatch(/It can now\./);
  expect(said(6)).not.toContain('30 Dec');
  const stopped = resting({ now: at(3), next: null, restsUntil: at(4) }).words;
  expect(stopped).toMatch(/The claim was stopped\. No withdrawals until 30 Dec/);
  expect(stopped).not.toContain('lapses');
  // the network knows of a claim that this page hasn't read yet: then no date is said
  expect(resting({ now: at(3), next: null, restsUntil: null }).words).toMatch(/^Friends just claimed this account\D*moment\.$/);
});

// Catches: whoever has an allowance reading what its owner froze, when our service only says it at the hand-in.
it('keeps the owner’s freeze from whoever takes an allowance, and says it to the owner', () => {
  for (const code of ['protocol.protected_account_frozen', 'protocol.protected_account_freeze_unread']) {
    const refused = refusalOf({ ok: false, code, reason: 'unauthorized', message: '' } as Parameters<typeof refusalOf>[0]);
    expect(toldTo({ do: 'pay' }, refused)).toBe(refused);
    expect(toldTo({ do: 'draw' }, refused)).toMatchObject({ refused: 'protected.not_now' });
  }
});

describe('what a choice of guardians means', () => {
  it('says how many of how many, for them and against them', () => {
    const said = meaning({ guardians: friends(5), need: 2, overrule: 4 }, { slow: 3 * 86_400 });
    expect(said).toContain(
      '4 of 5 friends recover it, and that key can’t stop them. They have 3 days. After that, everything can be gone.',
    );
    expect(said).toContain('The same 4 could also take your account.');
    expect(said).toContain('you and 2 of your friends can stop it');
    expect(meaning({ guardians: friends(3), need: 2, overrule: 3 }, { slow: 86_400 })).toContain('you and one of your friends can stop it');
  });
  // Catches: "2 minutes" and "one minute" on one page, for one wait of 90 seconds (31 Dec 2026).
  it('says one wait the same everywhere, and as long as it is', () => {
    const waits = { slow: 90, recovery: 90, appeal: 90, overrule: 90, silence: 90, notice: 90 },
      taken = endsOf({ dollarsADay: '500', friends: 3, need: 2, overrule: 3 }, waits).find((one) => one.id === 'taken')!;
    expect(taken.who).toContain('within 90 seconds');
    expect(meaning({ guardians: friends(3), need: 2, overrule: 3 }, { slow: 90 })).toContain('They have 90 seconds.');
    const some = [1, 60, 100, 3600, 5400, 86_400, 90_000, 172_800, 100_000];
    expect(some.map(long)).toEqual([
      '1 second',
      '1 minute',
      '100 seconds',
      '1 hour',
      '90 minutes',
      '1 day',
      '25 hours',
      '2 days',
      '1 day 3 hours 46 minutes 40 seconds',
    ]);
  });
  it('says that nobody gets out of a copied key that has the last word', () => {
    expect(meaning({ guardians: friends(3), need: 2, overrule: 0 }, { slow: 86_400 })).toContain(
      'Main key copied: neither of you can withdraw.',
    );
  });
  // Catches: a second coin with a limit of its own, which comes on top of the one somebody chose for a day.
  it('gives one coin a daily limit, and always lets somebody lower one', () => {
    const coin = (asset: string, aDay: string) => ({ asset, holds: '5', worth: '5', left: aDay, aDay, perPayee: aDay, caps: [] });
    const account = (usdc: string, eth: string, asked?: string) => ({
      address: `0x${'9'.repeat(40)}`,
      everyday: null,
      coins: [coin('USDC', usdc), coin('ETH', eth)],
      waiting: asked ? [{ id: '1', from: 0, until: 9, deed: { what: 'limit', asset: asked, aDay: '5', perPayee: '5' } as const }] : [],
    });
    const says = (of: ReturnType<typeof account>, asset: string, aDay: string, perPayee = aDay) =>
      problemOf({ do: 'limit', account: of.address, asset, aDay, perPayee }, partial<Account>(of), hands)?.refused ?? null;
    const one = 'protected.one_limit';
    expect(says(account('200', '0'), 'ETH', '1')).toBe(one);
    expect(says(account('200', '0'), 'ETH', '0', '1')).toBe(one);
    expect(says(account('200', '0'), 'USDC', '300')).toBeNull();
    expect(says(account('0', '0'), 'ETH', '1')).toBeNull();
    // One that was asked for and waits counts already.
    expect(says(account('0', '0', 'USDC'), 'ETH', '1')).toBe(one);
    expect(says(account('0', '0', 'USDC'), 'USDC', '6')).toBeNull();
    // What somebody types to lower it never raises what one address can get, and so is never refused for the other coin.
    const now = { aDay: '1000', perPayee: '400' };
    expect(['500', '300', '0', '1000', '1200'].map((to) => limitOf(now, to).perPayee)).toEqual(['400', '300', '0', '1000', '1200']);
    expect(limitOf(undefined, '5')).toEqual({ aDay: '5', perPayee: '5' });
    // An older account with two: each of them only goes down.
    expect(says(account('200', '2'), 'ETH', '3')).toBe(one);
    expect(says(account('200', '2'), 'USDC', '201')).toBe(one);
    expect(says(account('200', '2'), 'ETH', '1')).toBeNull();
    expect(says(account('200', '2'), 'USDC', '0')).toBeNull();
    const limits = ['USDC', 'ETH'].map((asset) => ({ asset, aDay: '1', perPayee: '1' }));
    const settings = { everyday: hands.wallet, limits, guardians: friends(5), need: 3, overrule: 4, heir: null, silence: 0 };
    expect(problemOf({ do: 'protect', ...settings }, null, hands)).toMatchObject({ refused: one });
  });
  it('takes only a number that two groups can’t both reach, as the contract does', () => {
    for (let many = 3; many <= 10; many += 1)
      for (let overrule = 1; overrule <= many + 1; overrule += 1) {
        const good = overrule > 2 && overrule <= many && 2 + overrule > many;
        const problem = problemOf(
          {
            do: 'protect',
            everyday: hands.wallet,
            limits: [{ asset: 'ETH', aDay: '1', perPayee: '1' }],
            guardians: friends(many),
            need: 2,
            overrule,
            heir: null,
            silence: 0,
          },
          null,
          hands,
        );
        expect(problem === null, `${overrule} of ${many}`).toBe(good);
      }
  });
});
