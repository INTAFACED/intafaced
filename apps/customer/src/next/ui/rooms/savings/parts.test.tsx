import { overviews } from '@intafaced/savings-contract/examples';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { still } from '../../../base/known.ts';
import type { SavingsNow, SavingsPart } from '../../../plug/rooms/savings.ts';
import type { ScreenProps } from '../screen.ts';
import { Savings as OnLaptop } from './laptop.tsx';
import { Level, type Savings } from './parts.tsx';
import { SavingsPhone } from './phone.tsx';

const is = { busy: null } as Savings,
  press = (now: SavingsNow): string =>
    /<button type="submit".*?<\/button>/.exec(renderToStaticMarkup(<Level is={is} engine={{} as SavingsPart} now={now} />))?.[0] ?? '';

// Catches: a press that can only be refused, while nobody can say whether the account is frozen.
it('is switched on only when nothing holds the account and that is known', () => {
  const now: SavingsNow = { ...overviews.off, offers: { ...overviews.off.offers, keep: '100.00' } };
  expect(press({ ...now, held: null })).toContain('Switch on');
  expect(press({ ...now, held: null })).not.toContain('disabled');
  expect(press({ ...now, held: 'frozen' })).toContain('disabled');
  expect(press({ ...now, held: 'unanswered' })).toContain('disabled');
});

// Catches: "switch it on again" on a page without a button for it, when they had switched it off after their last yes ran out.
it.each([
  ['laptop', OnLaptop],
  ['phone', SavingsPhone],
] as const)('switched off after the last yes ran out, there is a way to bring it back, on the %s', (_name, Room) => {
  const { stopping } = overviews;
  const page = (why: 'must_sign' | 'on_its_way'): string => {
    const now: SavingsNow = { ...stopping, held: null, savings: { ...stopping.savings!, canLeaveNow: '0', why } };
    const me = { read: () => 'me', watch: () => () => undefined };
    const engine: Partial<SavingsPart> = { owner: me, wallet: me, now: still({ is: 'known', value: now, at: 1 }) };
    return renderToStaticMarkup(<Room {...({ engine, door: () => undefined } as ScreenProps<SavingsPart>)} />);
  };
  expect(/<button type="submit".*?<\/button>/.exec(page('must_sign'))?.[0]).toMatch(/^(?!.*disabled).*Switch it on again/);
  expect(page('on_its_way')).not.toContain('type="submit"');
});
