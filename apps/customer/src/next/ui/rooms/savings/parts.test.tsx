import { overviews } from '@intafaced/savings-contract/examples';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { SavingsNow, SavingsPart } from '../../../plug/rooms/savings.ts';
import { Level, type Savings } from './parts.tsx';

const is = { busy: null } as Savings,
  press = (now: SavingsNow): string =>
    /<button type="submit".*?<\/button>/.exec(renderToStaticMarkup(<Level is={is} engine={{} as SavingsPart} now={now} />))?.[0] ?? '';

// Catches: a press that can only be refused, while nobody can say whether the account is frozen.
it('is switched on only when nothing holds the account and that is known', () => {
  const now: SavingsNow = { ...overviews.off, offers: { ...overviews.off.offers, keep: '100.00' } };
  expect(press({ ...now, held: null })).toContain('Turn on savings');
  expect(press({ ...now, held: null })).not.toContain('disabled');
  expect(press({ ...now, held: 'frozen' })).toContain('disabled');
  expect(press({ ...now, held: 'unanswered' })).toContain('disabled');
});
