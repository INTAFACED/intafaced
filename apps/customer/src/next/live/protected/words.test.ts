import { describe, expect, it } from 'vitest';
import type { Someone } from '../../plug/protected';
import { problemOf } from './check';
import { meaning, resting } from './words';

const friends = (many: number): Someone[] =>
  Array.from({ length: many }, (_, i) => ({ address: `0x${String(i + 1).padStart(40, '0')}`, name: null }));
const hands = { key: `0x${'a'.repeat(40)}`, wallet: `0x${'b'.repeat(40)}`, silence: 0 };

// Catches: "until 13 Jan 2027 at the latest" beside waits of one minute (30 Dec 2026): the day a forgotten claim lapses, told as the wait that counts.
it('says which time ends what while nothing leaves', () => {
  const at = (minute: number) => Date.UTC(2026, 11, 30, 10, minute),
    lapses = Date.UTC(2027, 0, 13, 10, 5),
    next = { key: '0xnew', by: 'guardians' as const, from: at(5), until: lapses, overrules: false, yours: false },
    said = (minute: number) => resting({ now: at(minute), next, restsUntil: lapses }).words;
  expect(said(3)).toMatch(/Nothing leaves now\. The new key can take the account over from 30 Dec.*:05\./);
  expect(said(3)).toMatch(/a claim that nobody finishes lapses on 13 Jan/);
  expect(said(6)).toMatch(/It can now\./);
  expect(said(6)).not.toContain('30 Dec');
  const stopped = resting({ now: at(3), next: null, restsUntil: at(4) }).words;
  expect(stopped).toMatch(/The claim was stopped\. Nothing leaves until 30 Dec/);
  expect(stopped).not.toContain('lapses');
  // the network knows of a claim that this page hasn't read yet: then no date is said
  expect(resting({ now: at(3), next: null, restsUntil: null }).words).toMatch(/^Friends have just claimed this account\D*moment\.$/);
});

describe('what a choice of guardians means', () => {
  it('says how many of how many, for them and against them', () => {
    const said = meaning({ guardians: friends(5), need: 2, overrule: 4 }, 3 * 86_400);
    expect(said).toContain(
      '4 of your 5 friends together do, and that key can’t stop them. They have 3 days for it: after that everything can be gone.',
    );
    expect(said).toContain('The same 4 could also take your account.');
    expect(said).toContain('you and 2 of your friends stop it');
    expect(meaning({ guardians: friends(3), need: 2, overrule: 3 }, 86_400)).toContain('you and one of your friends stop it');
  });
  it('says that nobody gets out of a copied key that has the last word', () => {
    expect(meaning({ guardians: friends(3), need: 2, overrule: 0 }, 86_400)).toContain(
      'If somebody copies it, neither of you gets the money out.',
    );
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
