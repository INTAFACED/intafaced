import { expect, it } from 'vitest';
import { asksSpend, canSpend } from './can-spend.ts';
import type { Known, Live, Plug, Who } from '../plug.ts';
import type { Standing } from '../plug/person.ts';
import type { SpendNow } from '../plug/spend.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const AT = 1_000_000;
const of = <T>(now: Known<T>): Live<T> => ({ read: () => now, watch: () => () => undefined });
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: AT });
const HAS: SpendNow = {
  now: '1516.4',
  atShop: '312.4',
  stillComing: '0',
  bills: null,
  parts: [
    { pocket: 'spending', amount: '312.4' },
    { pocket: 'wallet', amount: '1204' },
  ],
};
const says = (now: Known<SpendNow | null>, is: Standing['is'] = 'open', as: Who['as'] = 'visitor') =>
  canSpend(
    partial<Plug>({
      who: of(known<Who>({ as, name: null, blocked: null })),
      spend: partial<NonNullable<Plug['spend']>>({ now: of(now) }),
      person: partial<NonNullable<Plug['person']>>({ standing: of(known(partial<Standing>({ is }))) }),
    }),
    (v) => `$${v}`,
    AT,
  );

// Catches: a sum promised to somebody whose account is frozen, whose limit keeps most of it, or whose reading is old or missing.
it('says what can be spent now, and no sum that can’t', () => {
  expect(says(known(HAS))).toEqual({
    title: 'You can spend $1516.4',
    words: '$312.4 in Spending, $1204 in your wallet.',
    sum: '1516.4',
  });
  expect(says(known(HAS), 'frozen')).toMatchObject({ title: 'You can spend $0', sum: '0' });
  expect(says(known({ ...HAS, today: '100' }))).toMatchObject({ title: 'You can spend $100 now', sum: '100' });
  expect(says({ is: 'loading' })).not.toHaveProperty('sum');
  expect(says({ is: 'unknown', why: 'The wallet didn’t answer.' })).not.toHaveProperty('sum');
  expect(says({ is: 'old', value: HAS, at: AT - 100_000 })).not.toHaveProperty('sum');
  expect(says(known({ ...HAS, parts: [HAS.parts[0]!, { pocket: 'wallet', amount: null }] }))!.words).toContain(
    'in your wallet can’t be read',
  );
  expect(says(known(null))).toBeNull();
  // Somebody signed in hears that there is none, and no sum.
  expect(says(known(null), 'open', 'person')).toEqual({
    title: 'What you can spend isn’t known right now',
    words: 'Money in Trading can’t pay a shop or a friend directly.',
  });
});

// Catches: "No spendable balance outside Trading." to somebody whose $149.00 lies in MetaMask, which is outside Trading.
it('names the dollars in a wallet they brought, and the next step', () => {
  const words = (brought: SpendNow['brought'], amount: string | null = '0') =>
    says(known({ ...HAS, now: '0', parts: [{ pocket: 'wallet', amount }], ...(brought ? { brought } : {}) }))?.words;
  const MM = { name: 'MetaMask', amount: '149' };
  expect(words(MM)).toBe('$149 in MetaMask. Pay only uses your INTAFACED wallet.');
  expect(words({ ...MM, move: '149' })).toBe('$149 in MetaMask. Move it to Spending to pay.');
  expect(words({ ...MM, home: { to: '0xmade', amount: '149' } })).toBe('$149 in MetaMask. Move it to your INTAFACED wallet to pay.');
  expect(words({ ...MM, ours: '50' })).toBe('$149 in MetaMask, $50 in your INTAFACED wallet. Open it to pay.');
  // It pays by itself, so its dollars are in the figure and go by its name.
  expect(words({ ...MM, pays: true, ours: '50' }, '149')).toBe('$149 in MetaMask. $50 in your INTAFACED wallet. Open it to pay with that.');
  expect(words({ ...MM, amount: null }, null)).toBe('MetaMask can’t be read right now');
  // With nothing anywhere, and with Trading alone, it is true.
  expect(words({ ...MM, amount: '0' })).toBe('No spendable balance outside Trading.');
  expect(words(undefined)).toBe('No spendable balance outside Trading.');
});

it('hears only the question about themselves', () => {
  for (const yes of ['what can i spend', 'How much can I spend?', 'how much money can i spend today']) expect(asksSpend(yes)).toBe(true);
  for (const no of ['how much can i spend on btc', 'what did i spend', 'you can spend']) expect(asksSpend(no)).toBe(false);
});
