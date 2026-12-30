import { describe, expect, it } from 'vitest';
import type { Someone } from '../../plug/protected';
import { problemOf } from './check';
import { meaning } from './words';

const friends = (many: number): Someone[] =>
  Array.from({ length: many }, (_, i) => ({ address: `0x${String(i + 1).padStart(40, '0')}`, name: null }));
const hands = { key: `0x${'a'.repeat(40)}`, wallet: `0x${'b'.repeat(40)}`, silence: 0 };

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
            limits: [{ asset: 'ETH', perDay: '1', perPayee: '1' }],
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
