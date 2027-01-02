// @vitest-environment happy-dom
/** The room itself, on the laptop and on the phone, with real presses: what stands on the page, what a paste does, and what no button does. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import { lookOf, rowOf, type Listed } from '../../live/follow/shape.ts';
import type { Live, Plug, Who } from '../../plug.ts';
import type { FollowDrawn, FollowLook, FollowPart, FollowRow } from '../../plug/follow.ts';
import { followLook } from '../../base/follow-of.ts';
import { tint } from '../glass/tone.ts';
import { FollowPhone } from './phone.tsx';
import { FollowRoom } from './index.tsx';
import { DRAWN, QUIET } from './words.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const live = <T,>(value: T): Live<T> => {
  const now = { is: 'known', value, at: 0 } as const;
  return { read: () => now, watch: () => () => undefined };
};
/** One that changes, as whoever is signed in does. */
const changing = <T,>(value: T): Live<T> & { set(next: T): void } => {
  const all = new Set<() => void>();
  let now = { is: 'known', value, at: 0 } as const;
  return {
    read: () => now,
    watch: (one) => (all.add(one), () => void all.delete(one)),
    set(next) {
      now = { is: 'known', value: next, at: 0 };
      all.forEach((one) => one());
    },
  };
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
    short: answer && {
      verdict: answer.verdict,
      money: answer.money,
      between: answer.between,
      few: answer.unknown.some((one) => one.what === 'few_trades'),
    },
  } satisfies Listed);

/** Every colour the charts are filled with from now on. */
function colours(): Set<string> {
  const said = new Set<string>();
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo(): void {}
      lineTo(): void {}
      closePath(): void {}
    },
  );
  const nothing = (): void => undefined;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(520);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(220);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      new Proxy({ createLinearGradient: () => ({ addColorStop: (_: number, one: string) => said.add(one) }) } as Record<string, unknown>, {
        get: (all, key) => all[String(key)] ?? nothing,
        set: (_, key, value) => (key === 'fillStyle' && said.add(String(value)), true),
      }) as never,
  );
  return said;
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function open(
  phone: boolean,
  {
    as = 'person',
    looks = [],
    rows = [],
    late = false,
    drawn,
  }: { as?: 'person' | 'visitor'; looks?: FollowLook[]; rows?: FollowRow[]; late?: boolean; drawn?: FollowDrawn },
) {
  const ask = vi.fn<FollowPart['ask']>(async () => ({ ok: true, value: 'new' })),
    door = vi.fn(),
    all = new Map(looks.map((one) => [one.id, live(one)])),
    examples = { holder: live(lookOf(EXAMPLES.holder)), scalper: live(lookOf(EXAMPLES.scalper)), machine: live(lookOf(EXAMPLES.machine)) },
    list = live(rows);
  const who = changing<Who>({ as, name: null, blocked: null }),
    whose = changing(as === 'person' ? 'anna' : ''),
    asked: string[] = [],
    /** Somebody else is signed in now, or nobody. */ become = (next: string): Promise<void> =>
      act(async () => {
        whose.set(next);
        who.set({ as: next ? 'person' : 'visitor', name: null, blocked: null });
      });
  const plug = partial<Plug>({
    who,
    nextDoor: live([{ name: 'follow' }]) as NonNullable<Plug['nextDoor']>,
    follow: {
      whose,
      looks: list,
      ...(drawn && { drawn: live(drawn) }),
      look: (id) => (asked.push(id), late ? { read: () => LOADING, watch: () => () => undefined } : (all.get(id) ?? examples.holder)),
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
  return { at, ask, door, press, paste, become, asked, says: () => at.textContent ?? '' };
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

  // Catches: a list of winners, a gain in it without the half that takes it back, and a copy that begins from a trader nobody looked at themselves.
  it('real traders stand in the order of the lot, open with one press, and nothing starts from them', async () => {
    const at = (id: string, least: string, most: string, worse: string | null): FollowDrawn['rows'][number] => ({
      id,
      address: `0x${id.repeat(40)}`,
      readAt: Date.UTC(2026, 11, 31),
      verdict: 'unclear',
      cannot: null,
      money: '1000',
      few: false,
      between: { least: '700', most: '1400' },
      atTheirs: { least, most, bears: worse ? { worse, more: false } : null },
      later: null,
      made: null,
    });
    const rows = [at('a', '793', '897', null), at('b', '1094', '1101', '0.0005'), at('c', '1324', '1330', '0.004')],
      look = { ...own('b', lookOf(EXAMPLES.holder)), address: rows[1]!.address, isDrawn: true },
      {
        at: page,
        press,
        ask,
        says,
      } = open(phone, { looks: [look], drawn: { from: 885, of: 50, rows, lot: rows.map(({ address }) => address) } });
    const title = [...page.querySelectorAll('h2')].find((one) => one.textContent === DRAWN),
      lines = [...page.querySelectorAll('.fo-both')].map((one) => one.textContent);
    expect(title).toBeDefined();
    const three = [
      '$793 to $897a loss even at their prices',
      '$1,094 to $1,101the gain is gone at 0.05% worse',
      '$1,324 to $1,330the gain is gone at 0.4% worse',
    ];
    // On the phone the first of them stand under the field as well, in the same words.
    expect(lines).toEqual(phone ? [...three, ...three] : three);
    if (phone) await press('All 50');
    await press('0xbbbb');
    const buttons = [...page.querySelectorAll('button')].map((one) => (one.textContent ?? '').trim());
    expect(buttons.filter((one) => /^(follow|copy trad|begin|start|delete|forget|yes)/i.test(one))).toEqual([]);
    expect(says()).toContain('View trader');
    expect(ask).not.toHaveBeenCalled();
    act(() => root?.unmount());
    document.body.replaceChildren();
    // Where nobody was drawn, nothing speaks of them.
    expect(open(phone, { drawn: { from: 0, of: 0, rows: [], lot: [] } }).says()).not.toContain(DRAWN);
  });

  // Catches: an empty room for somebody who knows no address, because none of them is read yet or nobody answers (beta, 1 Jan 2027).
  it('real traders stand there before anybody has read one, and a press reads them', async () => {
    const lot = Array.from({ length: 50 }, (_one, n) => `0x${String(n + 10).repeat(20)}`),
      drawn = { from: 885, of: 50, rows: [], lot };
    const { at, ask, press, says } = open(phone, { drawn });
    expect(says()).toContain('These aren’t recommendations.');
    expect(says()).toContain('0x1010');
    expect(says()).toContain('Select a trader to see their history.');
    if (phone) expect(at.querySelector('.fo-top')!.textContent).toMatch(/0x1010.*0x1111.*0x1212.*All 50/);
    await press('Show all 50');
    expect(says()).toContain('0x5959');
    // With what they chose beside the field, and not with the numbers of the made-up trader that lies open until then.
    await press('30 days');
    await press('0x1111');
    expect(ask.mock.calls).toEqual([[lot[1], expect.objectContaining({ money: '1000', days: 30 }), false]]);
    act(() => root?.unmount());
    document.body.replaceChildren();
    // Whoever isn't signed in finds the address in the field afterwards.
    const visitor = open(phone, { as: 'visitor', drawn });
    await visitor.press('0x1111');
    expect([visitor.door.mock.calls.length, visitor.ask.mock.calls.length]).toEqual([1, 0]);
  });

  // Catches: the lower end smaller, paler or further down than the upper one.
  it('both ends stand in the same words of the first line', () => {
    const { at } = open(phone, { looks: [own('a', lookOf(EXAMPLES.scalper))], rows: [listed(EXAMPLES.scalper, 'a')] });
    const lit = [...at.querySelectorAll('.fo-answer *')].filter((one) => one.textContent === '$629.74 to $985.94');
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

  // Catches: a pasted address with a wrong last letter that stands in the field without a word, as if it were being read.
  it('what is wrong with a pasted address is said at once, and nothing is asked', async () => {
    const { ask, paste, says } = open(phone, {});
    await paste(`${WHOM.slice(0, -1)}g`);
    expect(says()).toContain('only digits and the letters a to f');
    expect(ask).not.toHaveBeenCalled();
  });

  // Catches: a stop that is only drawn, or one that nobody can take away again.
  it('a stop is a question of its own about the open trader, and pressed again it is gone', async () => {
    const holder = lookOf(EXAMPLES.holder),
      ask = async (stop: string | null): Promise<unknown> => {
        const one = open(phone, {
          looks: [own('a', { ...holder, terms: { ...holder.terms, stop } })],
          rows: [listed(EXAMPLES.holder, 'a')],
        });
        if (stop) expect(one.says()).toContain('a stop loss 10% away');
        await one.press('Stop loss 10% away');
        act(() => root?.unmount());
        document.body.replaceChildren();
        return one.ask.mock.calls;
      };
    expect(await ask(null)).toEqual([[WHOM, { ...holder.terms, stop: '0.1' }, false]]);
    expect(await ask('0.1')).toEqual([[WHOM, { ...holder.terms, stop: null }, false]]);
  });

  // Catches: a room that breaks on an empty field or on the point of 2500.50, and another amount that can't be sent without an Enter key.
  it('the amount can be emptied and typed anew, and Look sends it for the open trader', async () => {
    const mine = own('a', lookOf(EXAMPLES.holder)),
      { at, ask, press, says } = open(phone, { looks: [mine], rows: [listed(EXAMPLES.holder, 'a')] }),
      field = at.querySelector<HTMLInputElement>('.fo-money input')!,
      look = [...at.querySelectorAll('button')].find((b) => b.textContent === 'View results')!;
    expect(look.disabled).toBe(true);
    for (const [typed, line] of [
      ['', 'With no amount yet, 90 days'],
      ['.', 'With no amount yet, 90 days'],
      ['2500', 'With $2,500, 90 days'],
      ['2500.', 'With $2,500, 90 days'],
      // The comma of half the world: fifty cents, and never 1,250.
      ['12,50', 'With $12.50, 90 days'],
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
    await press('View results');
    expect(ask.mock.calls).toEqual([[WHOM, expect.objectContaining({ money: '2500.5' }), false]]);
  });

  // Catches: a room that breaks between the list and the trader that lies open in it: the list always comes first.
  it('stands while the trader they looked at last is still on the way', () => {
    const { at, says } = open(phone, { rows: [listed(EXAMPLES.holder, 'a')], late: true });
    expect(at.querySelector('.fo-field input')).not.toBeNull();
    expect(says()).toContain('Loading recent traders…');
  });

  // Catches: a question that goes out for a visitor, or a door that opens before they asked for anything.
  it('a visitor sees the made-up traders, and the door only after a question', async () => {
    const { ask, door, paste, says } = open(phone, { as: 'visitor' });
    expect(says()).toContain('Fictional trader');
    expect(door).not.toHaveBeenCalled();
    await paste(WHOM);
    expect(door).toHaveBeenCalledTimes(1);
    expect(ask).not.toHaveBeenCalled();
  });

  // Catches: somebody who knows no trader yet and finds nothing here to do, or an address that this room recommends to them.
  it('somebody without an address learns where one stands, and has three made-up traders to play with', async () => {
    const { at, press, says } = open(phone, {});
    expect(says()).toContain('No address?');
    expect(says()).toContain('These aren’t recommendations.');
    expect(at.querySelector('.fo-top')!.textContent).not.toMatch(/0x[0-9a-f]{2}/i);
    const names = phone
        ? ['Copy gains', 'Copy loses', 'Can’t be copied']
        : ['Profitable trader, profitable copy', 'Profitable trader, losing copy', 'Too fast to copy'],
      heads: string[] = [];
    for (const name of names) {
      await press(name);
      heads.push(at.querySelector('.fo-answer h2')!.textContent!);
    }
    expect(new Set(heads).size).toBe(3);
    expect(at.querySelectorAll('.fo-example, .fo-where button')).toHaveLength(3);
    act(() => root?.unmount());
    // Whoever has looked at somebody knows where addresses are.
    const mine = own('a', lookOf(EXAMPLES.holder));
    expect(open(phone, { looks: [mine], rows: [listed(EXAMPLES.holder, 'a')] }).says()).not.toContain('No address?');
  });

  // Catches: whom the last person was looking at, with how much, in front of whoever signs in on the same laptop next.
  it('nothing of the last person stays when they sign out', async () => {
    const theirs = own('a', { ...lookOf(EXAMPLES.holder), terms: { ...lookOf(EXAMPLES.holder).terms, money: '250000', days: 180 } }),
      { at, become, asked, press } = open(phone, { looks: [theirs], rows: [listed(EXAMPLES.holder, 'a')] }),
      field = at.querySelector<HTMLInputElement>('.fo-field input')!,
      money = (): string => at.querySelector<HTMLInputElement>('.fo-money input')!.value;
    const type = (words: string): Promise<void> =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await press(`${WHOM.slice(0, 6)}`);
    await type(`${WHOM}ff`);
    expect([field.value, money()]).toEqual([`${WHOM}ff`, '250000']);
    await become('');
    expect([field.value, money()]).toEqual(['', '1000']);
    asked.length = 0;
    // The control: what a visitor pasted is theirs, and still there once they are in.
    await type('0x12');
    await become('boris');
    expect(field.value).toBe('0x12');
    await become('anna');
    expect(field.value).toBe('');
  });

  // Catches: an address that waits outside the room for the next one who comes in.
  it('what somebody pasted before their sign-in ran out waits for nobody', async () => {
    const mine = open(phone, {});
    mine.ask.mockResolvedValue({ ok: false, words: 'Sign in to read a trader.', door: true });
    await mine.paste(WHOM);
    expect(mine.door).toHaveBeenCalledTimes(1);
    act(() => root?.unmount());
    const field = (one: ReturnType<typeof open>): string => one.at.querySelector<HTMLInputElement>('.fo-field input')!.value;
    expect(field(open(phone, { as: 'visitor' }))).toBe('');
    act(() => root?.unmount());
    // The control: a visitor's own comes back to them.
    const visitor = open(phone, { as: 'visitor' });
    await visitor.paste(WHOM);
    act(() => root?.unmount());
    expect(field(open(phone, {}))).toBe(WHOM);
    act(() => root?.unmount());
    expect(field(open(phone, {}))).toBe('');
  });

  // Catches: a notice that opens the newest look instead of its own, or one that opens again over what they chose after it.
  it('a notice opens its own look, once, also after a sign-in', async () => {
    const both = [own('new', lookOf(EXAMPLES.holder)), own('told', lookOf(EXAMPLES.scalper))],
      rows = [listed(EXAMPLES.holder, 'new'), listed(EXAMPLES.scalper, 'told')],
      last = (all: string[]): string | undefined => all.at(-1);
    followLook.set('told');
    const first = open(phone, { looks: both, rows });
    expect([last(first.asked), followLook.read()]).toEqual(['told', null]);
    act(() => root?.unmount());
    expect(last(open(phone, { looks: both, rows }).asked)).toBe('new');
    // They stand in the room already.
    act(() => root?.unmount());
    const here = open(phone, { looks: both, rows });
    act(() => followLook.set('told'));
    expect(last(here.asked)).toBe('told');
    act(() => root?.unmount());
    followLook.set('told');
    const visitor = open(phone, { as: 'visitor', looks: both, rows });
    expect(visitor.asked).not.toContain('told');
    await visitor.become('anna');
    expect(last(visitor.asked)).toBe('told');
  });

  // Catches: "deepest fall: 40%" above a picture without one, because it fell on the first day.
  it('the picture marks a fall that began on the first day', () => {
    const look = lookOf(EXAMPLES.holder),
      worth = [600, 700, 1248].map((n, i) => ({ at: Date.UTC(2026, 9, 2 + i), dollars: String(n), bitcoin: null })),
      marks = (days: typeof worth): boolean => {
        if (look.state.is !== 'ready') throw new Error('no answer');
        const state = { ...look.state, answer: { ...look.state.answer, worth: days } },
          { at } = open(phone, { looks: [own('a', { ...look, state })], rows: [listed(EXAMPLES.holder, 'a')] }),
          is = at.querySelector('.fo-chart .k-fell') !== null;
        act(() => root?.unmount());
        document.body.replaceChildren();
        return is;
      };
    expect(marks(worth)).toBe(true);
    // The control: it only rose.
    expect(marks([{ ...worth[0]!, dollars: '1001' }, worth[2]!])).toBe(false);
  });

  // Catches: a day on which it won drawn as if it had lost, below the line and out of its pane, because nobody can be sure of it and it has no colour.
  it('a day that won goes up and one that lost goes down, whether anybody can be sure or not', () => {
    const look = lookOf(EXAMPLES.holder);
    if (look.state.is !== 'ready') throw new Error('no answer');
    const starts = ['1200', '800'].map((left, i) => ({ from: Date.UTC(2026, 9, 2 + i), left, least: '700', gain: false })),
      state = { ...look.state, answer: { ...look.state.answer, starts, verdict: 'unclear' as const, few: true } },
      { at } = open(phone, { looks: [own('a', { ...look, state })], rows: [listed(EXAMPLES.holder, 'a')] });
    expect([...at.querySelectorAll('.fo-starts button')].map((one) => [...one.classList])).toEqual([['rise'], ['down']]);
  });

  // Catches: "0 of 12 days surely ended above" and just below it "at worst $1,444.16", seen on the page of a real trader.
  it('says beside every worst end that it is only the worst that is known', () => {
    const look = lookOf(EXAMPLES.holder);
    if (look.state.is !== 'ready') throw new Error('no answer');
    const { answer } = look.state,
      worst = (is: typeof answer): readonly string[] => {
        const { at } = open(phone, {
            looks: [own('a', { ...look, state: { is: 'ready', answer: is, anyway: null } })],
            rows: [listed(EXAMPLES.holder, 'a')],
          }),
          day = at.querySelector<HTMLButtonElement>('.fo-starts button')!;
        act(() => day.click());
        const said = [
          at.querySelector('.fo-starts p')!.textContent!,
          day.getAttribute('aria-label')!,
          [...at.querySelectorAll('h2, h3, summary, button')].map((one) => one.textContent!).find((one) => /By delay/.test(one))!,
        ];
        act(() => root?.unmount());
        document.body.replaceChildren();
        return said;
      };
    const unsure = {
      ...answer,
      verdict: 'unclear' as const,
      unsure: ['their_money'] as const,
      starts: answer.starts.map((one) => ({ ...one, gain: false })),
    };
    for (const one of worst(unsure)) expect(one).toMatch(/at worst.* by what is known$/);
    // The control: everything is known.
    for (const one of worst(answer)) expect(one).toMatch(/at worst(?!.*known)/);
  });

  // Catches: a chart that glows green, or a green bar, under an answer that nobody can be sure of.
  it('neither the chart nor a bar is green unless the gain is sure', () => {
    const look = lookOf(EXAMPLES.holder);
    if (look.state.is !== 'ready') throw new Error('no answer');
    const { answer } = look.state,
      drawn = (is: typeof answer): { green: boolean; red: boolean } => {
        const said = colours(),
          { at } = open(phone, {
            looks: [own('a', { ...look, state: { is: 'ready', answer: is, anyway: null } })],
            rows: [{ ...listed(EXAMPLES.holder, 'a'), short: { verdict: is.verdict, between: is.between, cannot: null, few: is.few } }],
          }),
          has = {
            green: said.has(tint('u', 0.22)) || said.has(tint('u', 0.85)) || [...at.querySelectorAll('.up')].length > 0,
            red: said.has(tint('d', 0.85)),
          };
        act(() => root?.unmount());
        document.body.replaceChildren();
        return has;
      };
    expect(drawn({ ...answer, verdict: 'unclear', unsure: ['their_money'] })).toEqual({ green: false, red: true });
    expect(drawn({ ...answer, few: true })).toEqual({ green: false, red: true });
    // The control: the same answer, and it is sure.
    expect(drawn(answer)).toEqual({ green: true, red: true });
  });

  // Catches: an empty address that ends there, though the exchange shows where the same person trades; or a press that asks with other numbers.
  it('an address without trades leads to the accounts they trade from', async () => {
    const there = `0x${'c'.repeat(36)}beef`,
      from = lookOf(EXAMPLES.machine);
    if (from.state.is !== 'ready') throw new Error('the example is ready');
    const quiet: FollowLook = {
        ...from,
        terms: { ...from.terms, days: 30 },
        state: {
          ...from.state,
          answer: { ...from.state.answer, cannot: 'no_trades', elsewhere: [{ address: there, lastTradeAt: Date.now() - 3 * 3_600_000 }] },
        },
      },
      { ask, press, says } = open(phone, { looks: [own('a', quiet)], rows: [listed(EXAMPLES.machine, 'a')] });
    expect(says()).toContain('They trade from another account.');
    expect(says()).toContain('last trade 3 hours ago');
    await press('View 0xcccc…beef');
    expect(ask).toHaveBeenCalledWith(there, expect.objectContaining({ days: 30 }), false);
  });

  // Catches: the gain of a trader who doesn't exist as the only figure under "you can’t follow them".
  it('no made-up trader stands under an answer', () => {
    const { at, says } = open(phone, { looks: [own('a', lookOf(EXAMPLES.machine))], rows: [listed(EXAMPLES.machine, 'a')] });
    expect(says()).toContain('This trader can’t be copied.');
    expect(at.querySelector('.fo-sample')).toBeNull();
    expect(at.querySelector('.up')).toBeNull();
  });

  // Catches: a wait without its length, or an early figure that reads like the answer.
  it('says how long it takes, that they may leave, and what is certain already', () => {
    const { answer: _, ...look } = EXAMPLES.holder;
    const reading = {
      ...look,
      id: 'r',
      askedAt: new Date().toISOString(),
      address: WHOM,
      answer: null,
      state: 'reading' as const,
      readAt: null,
      progress: { percent: 62, before: 0, words: '', lately: { looks: 3, least: 130, most: 500 } },
      soFar: {
        from: '2026-10-01T00:00:00.000Z',
        trades: 1204,
        markets: 9,
        lastTradeAt: '2026-12-29T00:00:00.000Z',
        madeSince: '2026-10-01T00:00:00.000Z',
        trader: { made: '-0.55', onYourMoney: '-550.09' },
      },
    };
    const { at, says } = open(phone, { looks: [lookOf(reading)], rows: [listed(reading, 'r')] });
    expect(says()).toContain('The last 3 took 2 to 9 minutes each');
    expect(says()).toMatch(/leave/i);
    expect(says()).toContain('1,204');
    expect(says()).toContain('$550.09');
    // How far it is, is one figure, wherever it stands.
    const far = [...at.querySelectorAll('.fo-steps, .fo-looks')].flatMap((one) => (one.textContent ?? '').match(/\d+%/g) ?? []);
    expect(far).toEqual(['62%', '62%']);
    // Beside the wait a made-up trader may stand with an answer. In the wait itself there is none.
    expect(at.querySelector('.fo-hero')!.textContent).not.toMatch(/would have left/i);
    expect(at.querySelector('.fo-certain')!.textContent).toMatch(/lost 55%.* Trader’s own trades: 1,204 trades .*\. Your result/);
    // Catches: "All of that is theirs" after a result that was just said to be missing.
    const unknown = { ...reading, soFar: { ...reading.soFar, trader: { made: null, onYourMoney: null } } };
    act(() => root?.unmount());
    const line = open(phone, { looks: [lookOf(unknown)], rows: [listed(unknown, 'r')] }).at.querySelector('.fo-certain')!.textContent;
    expect(line).toMatch(/^Known so far: They made 1,204 trades on 9 markets since 1 Oct 2026, .* record\. Your result/);
    expect(line).not.toMatch(/Trader’s own trades/);
  });
});
