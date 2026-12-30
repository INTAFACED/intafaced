// @vitest-environment happy-dom
/** The room itself, on the laptop and on the phone, with real presses: what stands on the page, what a paste does, and what no button does. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { lookOf, rowOf, type Listed } from '../../live/follow/shape.ts';
import type { Live, Plug } from '../../plug.ts';
import type { FollowLook, FollowPart, FollowRow } from '../../plug/follow.ts';
import { FollowPhone } from './phone.tsx';
import { FollowRoom } from './index.tsx';
import { QUIET } from './words.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const live = <T,>(value: T): Live<T> => {
  const now = { is: 'known', value, at: 0 } as const;
  return { read: () => now, watch: () => () => undefined };
};
const LOADING = { is: 'loading' } as const;
const partial = <T,>(some: Partial<T>): T => some as T;
const WHOM = `0x${'ab'.repeat(20)}`;
const own = (id: string, look: FollowLook): FollowLook => ({ ...look, id, address: WHOM });

/** As the list has it: the answer in short. */
const listed = ({ answer, ...look }: (typeof EXAMPLES)['holder'], id: string): FollowRow =>
  rowOf({
    ...look,
    id,
    address: WHOM,
    short: answer && { verdict: answer.verdict, money: answer.money, between: answer.between },
  } satisfies Listed);

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});
function open(
  phone: boolean,
  {
    as = 'person',
    looks = [],
    rows = [],
    late = false,
  }: { as?: 'person' | 'visitor'; looks?: FollowLook[]; rows?: FollowRow[]; late?: boolean },
) {
  const ask = vi.fn<FollowPart['ask']>(async () => ({ ok: true, value: 'new' })),
    door = vi.fn(),
    all = new Map(looks.map((one) => [one.id, live(one)])),
    examples = { holder: live(lookOf(EXAMPLES.holder)), scalper: live(lookOf(EXAMPLES.scalper)), machine: live(lookOf(EXAMPLES.machine)) },
    list = live(rows);
  const plug = partial<Plug>({
    who: live({ as, name: null, blocked: null }) as Plug['who'],
    nextDoor: live([{ name: 'follow' }]) as NonNullable<Plug['nextDoor']>,
    follow: {
      looks: list,
      look: (id) => (late ? { read: () => LOADING, watch: () => () => undefined } : (all.get(id) ?? examples.holder)),
      example: (one) => examples[one],
      ask,
      forget: async () => ({ ok: true, value: 1 }),
    },
  });
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  act(() => root!.render(phone ? <FollowPhone plug={plug} back={() => undefined} door={door} /> : <FollowRoom plug={plug} door={door} />));
  const press = (name: string): Promise<void> =>
    act(async () => {
      const one = [...at.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim().startsWith(name));
      if (!one) throw new Error(`no button says ${name}`);
      one.click();
    });
  const paste = (words: string): Promise<void> =>
    act(async () => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { getData: () => words } });
      at.querySelector('.fo-field input')!.dispatchEvent(event);
    });
  return { at, ask, door, press, paste, says: () => at.textContent ?? '' };
}

describe.each([
  ['laptop', false],
  ['phone', true],
] as const)('on the %s', (_, phone) => {
  // Catches: a button here that follows or trades, or the quiet line missing or said over and over.
  it('no button follows anybody, and the page says so once', () => {
    for (const one of ['holder', 'scalper', 'machine'] as const) {
      const look = own(one, lookOf(EXAMPLES[one])),
        { at, says } = open(phone, { looks: [look], rows: [listed(EXAMPLES[one], one)] });
      const buttons = [...at.querySelectorAll('button')].map((b) => b.textContent ?? '');
      expect(buttons.filter((b) => /^(follow|copy trad|start|buy|sell|long|short|trade|confirm|review)/i.test(b.trim()))).toEqual([]);
      expect(says().split(QUIET).length - 1, one).toBe(1);
      act(() => root?.unmount());
      document.body.replaceChildren();
    }
  });

  // Catches: the lower end smaller, paler or further down than the upper one.
  it('both ends stand in the same words of the first line', () => {
    const { at } = open(phone, { looks: [own('a', lookOf(EXAMPLES.scalper))], rows: [listed(EXAMPLES.scalper, 'a')] });
    const lit = [...at.querySelectorAll('.fo-answer *')].filter((one) => one.textContent === '$818.53 to $827.80');
    expect(lit.length).toBeGreaterThan(0);
    // Nothing inside sets one of the two apart.
    expect(lit.at(-1)!.children.length).toBe(0);
  });

  // Catches: a paste that waits for another press, or one that asks about something else than the address in it.
  it('a pasted address is read at once, also out of a link', async () => {
    const { ask, paste } = open(phone, {});
    await paste(`https://some.page/trader/${WHOM.toUpperCase().replace('0X', '0x')}?tab=1`);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]).toEqual([WHOM, expect.objectContaining({ money: '1000', days: 90 }), false]);
  });

  // Catches: a room that breaks on an empty field or on the point of 2500.50, and another amount that can't be sent without an Enter key.
  it('the amount can be emptied and typed anew, and Look sends it for the open trader', async () => {
    const mine = own('a', lookOf(EXAMPLES.holder)),
      { at, ask, press, says } = open(phone, { looks: [mine], rows: [listed(EXAMPLES.holder, 'a')] }),
      field = at.querySelector<HTMLInputElement>('.fo-money input')!,
      look = [...at.querySelectorAll('button')].find((b) => b.textContent === 'Look')!;
    expect(look.disabled).toBe(true);
    for (const [typed, line] of [
      ['', 'With no amount yet, 90 days'],
      ['.', 'With $., 90 days'],
      ['2500', 'With $2,500, 90 days'],
      ['2500.', 'With $2500., 90 days'],
      ['2500.5', 'With $2,500.50, 90 days'],
    ] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, typed);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(at.contains(field) && field.value, typed).toBe(typed);
      if (phone) expect(says(), typed).toContain(line);
    }
    expect(look.disabled).toBe(false);
    await press('Look');
    expect(ask.mock.calls).toEqual([[WHOM, expect.objectContaining({ money: '2500.5' }), false]]);
  });

  // Catches: a room that breaks between the list and the trader that lies open in it: the list always comes first.
  it('stands while the trader they looked at last is still on the way', () => {
    const { at, says } = open(phone, { rows: [listed(EXAMPLES.holder, 'a')], late: true });
    expect(at.querySelector('.fo-field input')).not.toBeNull();
    expect(says()).toContain('Opening what you looked at last.');
  });

  // Catches: a question that goes out for a visitor, or a door that opens before they asked for anything.
  it('a visitor sees the made-up traders, and the door only after a question', async () => {
    const { ask, door, paste, says } = open(phone, { as: 'visitor' });
    expect(says()).toContain('made-up trader');
    expect(door).not.toHaveBeenCalled();
    await paste(WHOM);
    expect(door).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  // Catches: a wait without its length, or an early figure that reads like the answer.
  it('says how long it takes, that they may leave, and what is certain already', () => {
    const { answer: _, ...look } = EXAMPLES.holder;
    const reading = {
      ...look,
      id: 'r',
      address: WHOM,
      answer: null,
      state: 'reading' as const,
      readAt: null,
      progress: { percent: 62, before: 0, words: '' },
      soFar: {
        from: '2026-10-01T00:00:00.000Z',
        trades: 1204,
        markets: 9,
        lastTradeAt: '2026-12-29T00:00:00.000Z',
        trader: { made: '-0.55', onYourMoney: '-550.09' },
      },
    };
    const { says } = open(phone, { looks: [lookOf(reading)], rows: [listed(reading, 'r')] });
    expect(says()).toMatch(/minutes/);
    expect(says()).toMatch(/leave/i);
    expect(says()).toContain('1,204');
    expect(says()).toContain('$550.09');
    expect(says()).not.toMatch(/would have left/i);
  });
});
