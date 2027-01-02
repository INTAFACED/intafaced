// @vitest-environment happy-dom
/** Paying people on both faces, with a service that is held in the hand. TEST people and TEST figures. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, Fragment, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { repeats } from '@intafaced/personal-pay-contract/examples';
import { ofRepeat } from '../../live/pay/items.ts';
import type { Known, Live, Plug } from '../../plug.ts';
import type { Money, Move } from '../../plug/money.ts';
import type { Me } from '../../plug/person.ts';
import type { AskDraft, Pay, PayCame, Payee, PayItem, PayNow, PayOutcome, PayReviewed } from '../../plug/pay.ts';
import { ColIs, HouseIs, type House } from '../columns/kit.tsx';
import { People } from '../columns/money.tsx';
import type { Page } from '../columns/trail.ts';
import type { Asset } from '../../plug/markets.ts';
import { formsOf } from '../glass/stage-ask.ts';
import { Presses } from '../phone/home.tsx';
import { Opens } from '../phone/opens.ts';
import { useCollects } from './here.ts';
import { useGlassStand } from '../glass/way-back.ts';
import type { Visit } from '../../base/house.ts';
import { Lately, useOpenOnes } from '../rooms/pay/open.tsx';
import { GlassCollect, GlassPaid, GlassPay, GlassSurePay } from './glass.tsx';
import { BetweenYou } from './between.tsx';
import { putAs } from './elsewhere.ts';
import { MyCode } from './my-code.tsx';
import { PayLine, PhoneAsks } from './lines.tsx';
import { fullDay } from './words.ts';
import { meansOf, openSays } from './more-words.ts';
import { GoOnPaying, PhoneCollect, PhonePaid, PhonePay, PhonePeople, PhoneSurePay } from './phone.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => now, watch: () => () => undefined };
  },
  ana: Payee = { handle: 'test_ana', was: null, lastPaid: 1 },
  ben: Payee = { handle: 'test_ben', was: null, lastPaid: 1 },
  item = (some: Partial<PayItem>): PayItem => ({
    id: 'a1',
    kind: 'ask',
    way: 'in',
    who: ana,
    amount: '18.50',
    note: 'Taxi',
    at: 0,
    state: 'asked',
    final: false,
    waits: null,
    ends: null,
    may: ['yes', 'no', 'no for good'],
    proof: null,
    ...some,
  });

/** As the service says it: its first time was paid, and the other two were stopped. */
const stoppedAfterOne = ofRepeat(repeats.find((r) => r.state === 'stopped')!)!;

let box: HTMLElement, root: Root, opened: (Page | null)[];
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  opened = [];
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
});
const payOf = (some: Partial<Pay>): Pay =>
  partial<Pay>({
    here: live(true),
    now: live({ most: '620.40', off: null, links: true }),
    people: live([ana, ben]),
    items: live([]),
    elsewhere: live([]),
    came: live(null),
    look: () => [],
    find: async () => null,
    forget: () => undefined,
    leave: () => undefined,
    shown: () => undefined,
    ...some,
  });
const plugOf = (pay: Pay | undefined): Plug =>
  partial<Plug>({
    markets: live([]),
    holdings: live([]),
    positions: live([]),
    who: live({ as: 'person', name: 'TEST', next: null } as never),
    account: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    money: partial<Money>({ ways: live([]), people: live([]), preview: () => partial<ReturnType<Money['preview']>>({ problems: [] }) }),
    ...(pay ? { pay } : {}),
  });
async function show(plug: Plug, what: JSX.Element): Promise<void> {
  const house = partial<House>({ plug, open: (_lane, _at, _id, page) => void opened.push(page) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <Opens.Provider value={(page) => void opened.push(page as Page | null)}>{what}</Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
}
const button = (words: string | RegExp): HTMLButtonElement => {
  const all = [...box.querySelectorAll('button')],
    one = all.find((b) => (typeof words === 'string' ? b.textContent!.startsWith(words) : words.test(b.textContent!)));
  if (!one) throw new Error(`no button ${String(words)} among ${all.map((b) => b.textContent).join(' | ')}`);
  return one;
};
const press = (words: string | RegExp): Promise<void> => act(async () => button(words).click());
/** Held until it is full, as a hand does it. */
const hold = async (words: string): Promise<void> => {
  const on = button(words)!;
  on.setPointerCapture = () => undefined;
  await act(async () => void on.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 1 })));
};
const FACES = [
  [
    'the phone',
    (asked: object) => <PhonePay asked={asked} at={0} />,
    (id: string) => <PhonePaid id={id} at={0} />,
    () => <PhoneCollect at={0} />,
  ],
  [
    'the Mac',
    (asked: object) => <GlassPay asked={asked} address={() => undefined} flows={() => undefined} />,
    (id: string) => <GlassPaid id={id} leave={() => undefined} />,
    () => <GlassCollect />,
  ],
] as const;

// Catches: a press that leads nowhere, or an empty place, while its service is off.
test('nothing of it stands anywhere while its service does not run', async () => {
  for (const pay of [undefined, payOf({ here: live(false), items: live([item({})]) })]) {
    const plug = plugOf(pay);
    await show(
      plug,
      <>
        <Presses />
        <PhoneAsks />
      </>,
    );
    expect(box.textContent).not.toMatch(/Pay|asks you/);
    expect(formsOf(plug, 'split 120 with ana and ben').some((f) => f.page.k === 'pay')).toBe(false);
  }
});

test.each(FACES)('a bill is asked for once on %s, and after a lost answer as the same bill', async (_face, form) => {
  const asked: AskDraft[] = [],
    answers: ((o: PayOutcome) => void)[] = [];
  const pay = payOf({ ask: (d) => (asked.push(d), new Promise<PayOutcome>((ok) => answers.push(ok))) });
  await show(plugOf(pay), form({ way: 'split', amount: '90', who: [ana, ben], note: 'Dinner' }));
  const go = button('Ask 2 people for $30 each');
  await act(async () => {
    go.click();
    go.click();
  });
  expect(asked).toHaveLength(1);
  expect(asked[0]!.from.map((x) => x.amount)).toEqual(['30', '30']);
  // No answer: nothing opens, the form stays, and the next press says the very same.
  await act(async () => answers[0]!({ result: 'unanswered', item: 'b1', words: 'TEST no answer' }));
  expect(box.textContent).toContain('TEST no answer');
  expect(opened).toEqual([]);
  await press('Ask 2 people');
  expect(asked[1]).toEqual(asked[0]);
  await act(async () => answers[1]!({ result: 'accepted', item: 'b1' }));
  await vi.waitFor(() => expect(opened).toEqual([{ k: 'paid', id: 'b1' }]));
});

// Catches: a button that asks "for $0" while the amount typed can't be asked for (#20329).
test.each(FACES)('part of a cent is no figure on the button of an ask on %s, and nothing is asked', async (_face, form) => {
  const ask = vi.fn();
  for (const way of ['ask', 'split'] as const) {
    await show(plugOf(payOf({ ask })), <Fragment key={way}>{form({ way, amount: '12.3456', who: [ana] })}</Fragment>);
    expect(box.textContent).toContain('A payment has no part of a cent.');
    expect(button('Ask @test_ana').textContent!.replace(/Enter$/, '')).toBe('Ask @test_ana');
    await press('Ask @test_ana');
    expect(ask).not.toHaveBeenCalled();
    await show(plugOf(payOf({ ask })), <Fragment key={`${way} whole`}>{form({ way, amount: '12.34', who: [ana] })}</Fragment>);
    expect(button('Ask @test_ana').textContent).toContain(way === 'ask' ? 'for $12.34' : 'for $6.17');
  }
});

test.each(FACES)('whoever is asked can say no on %s, and nothing is paid by looking', async (_face, _form, page) => {
  const act_ = vi.fn(async () => ({ ok: true as const })),
    send = vi.fn();
  await show(plugOf(payOf({ items: live([item({})]), act: act_, send })), page('a1'));
  await press('Say no');
  expect(act_).not.toHaveBeenCalled();
  expect(box.textContent).toContain('You don’t have to say why');
  await press('Say no');
  expect(act_.mock.calls).toEqual([['a1', 'no']]);
  await press('Pay $18.50');
  expect(opened).toEqual([{ k: 'surepay', draft: { do: 'answer', item: 'a1' } }]);
  expect(send).not.toHaveBeenCalled();
});

// Catches: a link that takes the money, or answers for somebody, because it was opened.
test.each(FACES)('a link that came opens its page on %s, and collects only when it is pressed', async (_face, _form, _page, link) => {
  const collect = vi.fn(async (): Promise<PayOutcome> => ({ result: 'accepted', item: 'c1' })),
    came: PayCame = { item: item({ id: 'c1', kind: 'link', state: 'waits', amount: '20', may: [] }), from: ana, words: null, can: true },
    plug = plugOf(payOf({ came: live(came), collect })),
    Opener = (): null => (useCollects(plug, false, false, () => opened.push({ k: 'collect' })), null);
  await show(
    plug,
    <>
      <Opener />
      {link()}
    </>,
  );
  expect(opened).toEqual([{ k: 'collect' }]);
  expect(collect).not.toHaveBeenCalled();
  await press('Take $20');
  expect(collect).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(opened.at(-1)).toEqual({ k: 'paid', id: 'c1' }));
});

// Catches: "One moment" for good over a press that ended without an answer, and nothing that can be pressed again.
test.each(FACES)('a press that ends without an answer says so on %s, and can be pressed again', async (_face, form, _page, link) => {
  const collect = vi
      .fn<Pay['collect']>()
      .mockRejectedValueOnce(new Error('TEST'))
      .mockResolvedValueOnce({ result: 'accepted', item: 'c1' }),
    ask = vi.fn<Pay['ask']>().mockRejectedValueOnce(new Error('TEST')).mockResolvedValueOnce({ result: 'accepted', item: 'b1' }),
    came: PayCame = { item: item({ id: 'c1', kind: 'link', state: 'waits', amount: '20', may: [] }), from: ana, words: null, can: true };
  for (const [face, words, sent, id] of [
    [link(), 'Take $20', collect, 'c1'],
    [form({ way: 'ask', amount: '18.50', who: [ana] }), 'Ask @test_ana', ask, 'b1'],
  ] as const) {
    await show(plugOf(payOf({ came: live(came), collect, ask })), <Fragment key={id}>{face}</Fragment>);
    await press(words);
    expect(box.textContent).toContain('No response yet.');
    expect(opened.at(-1)).not.toEqual({ k: 'paid', id });
    await press(words);
    expect(sent).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(opened.at(-1)).toEqual({ k: 'paid', id }));
  }
});
// Catches: "Being sent" for good over a payment whose press ended without an answer.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('a payment whose press ends without an answer says that it may be on its way, on %s', async (_face, Sure) => {
  const draft = { do: 'pay', to: ana, amount: '20', note: 'Taxi', opened: 1 } as const,
    review = partial<PayReviewed>({
      id: 'p1',
      draft,
      to: ana,
      amount: '20',
      note: null,
      fee: '0',
      have: { before: '50', after: '30' },
      must: [],
      open: [],
      runs: [],
      asks: 0,
      ends: Date.now() + 1e6,
      until: Date.now() + 60_000,
    }),
    send = vi.fn<Pay['send']>().mockRejectedValue(new Error('TEST')),
    heard = new Set<() => void>();
  let now: Known<PayNow> = { is: 'known', value: { most: '620.40', off: null, links: true }, at: 1 };
  const wallet: Pay['now'] = { read: () => now, watch: (tell) => (heard.add(tell), () => void heard.delete(tell)) };
  await show(plugOf(payOf({ now: wallet, review: async () => review, send })), <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(button('Hold to pay').disabled).toBe(false));
  await hold('Hold to pay');
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1), { timeout: 4000 });
  await act(async () => undefined);
  expect(box.textContent).toContain('No response yet. It may be on its way');
  expect(box.textContent).not.toMatch(/Being sent|Not sent/);
  expect(opened).toEqual([]);
  // The wallet is cut off after that: still nobody knows, and "nothing was sent" are the words after which somebody pays twice.
  const cant = 'MetaMask isn’t connected.';
  now = { is: 'known', value: { most: null, off: null, links: true, brought: 'MetaMask', shut: true, cant }, at: 2 };
  await act(async () => heard.forEach((tell) => tell()));
  expect(box.textContent).toContain(cant);
  expect(box.textContent).toContain('No response yet. It may be on its way');
  expect(box.textContent).not.toMatch(/Nothing was sent|Not sent/);
});

// Catches: "@test_ana sends you $20" to whoever made the link that @test_ana collected (#20681).
test.each(FACES)('their own link never reads as money for them on %s, and says who collected it', async (_face, _form, _page, link) => {
  const collectedAt = new Date(2026, 0, 5, 18, 24).getTime(),
    ends = new Date(2026, 0, 7).getTime(),
    reads = async (some: Partial<PayItem>): Promise<string> => {
      const mine = item({ id: 'c1', kind: 'link', way: 'out', who: null, amount: '20', may: [], ends, ...some }),
        came: PayCame = { item: mine, from: null, words: 'This is your own link.', can: false, over: true };
      await show(plugOf(payOf({ came: live(came) })), link());
      expect(box.textContent).toContain('This is your own link.');
      expect(box.textContent).toContain('$20.00');
      expect(box.textContent).not.toMatch(/sends you|Money for you/);
      // Nothing to press but the language it is read in.
      expect(box.querySelector('button:not(.speech-switch)')).toBeNull();
      return box.textContent!;
    };
  const collected = await reads({ state: 'collected', who: ana, collectedAt });
  expect(collected).toContain('@test_ana collected your link');
  expect(collected).toMatch(/Collected (5 Jan|Jan 5)\./);
  expect(await reads({ state: 'collecting', who: ana })).toContain('@test_ana collects your link');
  // Whoever collected it has no name that can be read: that it was collected still stands there.
  expect(await reads({ state: 'collected' })).toMatch(/Your link.*This is your own link\. Collected\./);
  expect(await reads({ state: 'waits' })).toContain(`Not collected yet. Whoever has the link can collect it until ${fullDay(ends)}.`);
  expect(await reads({ state: 'back' })).toContain('Back with you.');
});

// Catches: "Sign in to collect it" without a way to do that, on a page whose closing puts the link away.
test.each(FACES)('whoever looks around with a link has the sign-in to press on %s', async (_face, _form, _page, link) => {
  const leave = vi.fn(),
    collect = vi.fn(),
    came: PayCame = { item: null, from: null, words: 'TEST sign in', can: false },
    plug = partial<Plug>({
      ...plugOf(payOf({ came: live(came), collect })),
      who: live({ as: 'visitor', name: null, next: null } as never),
    });
  await act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug, leave })}>{link()}</HouseIs.Provider>));
  await press('Sign in');
  expect(leave.mock.calls).toEqual([[{ room: 'door' }]]);
  expect(collect).not.toHaveBeenCalled();
});

// Catches: a request and what it says for whoever has a friend's old name now, sent without a word about it, also in a bill.
test.each(FACES)('who has a known name now stands in the form before anybody is asked, on %s', async (_face, form) => {
  const SAYS = '@test_ana now belongs to someone else, not the person you know by that name.',
    now: Payee = { ...ana, other: true, saw: 'seen' };
  for (const way of ['ask', 'split'] as const) {
    const asked: AskDraft[] = [],
      ask = async (d: AskDraft): Promise<PayOutcome> => {
        asked.push(d);
        return d.from.some((x) => x.who.saw === 'seen')
          ? { result: 'accepted', item: 'b1' }
          : { result: 'refused', code: 'personal_pay.name_changed', words: 'TEST nobody was asked yet' };
      },
      find = vi.fn(async (handle: string) => (handle === ana.handle ? now : ben));
    await show(
      plugOf(payOf({ ask, find })),
      <Fragment key={way}>{form({ way, amount: '90', who: way === 'ask' ? [ana] : [ben, ana] })}</Fragment>,
    );
    expect(box.textContent).not.toContain(SAYS);
    await press(way === 'ask' ? 'Ask @test_ana' : 'Ask 2 people');
    await vi.waitFor(() => expect(box.textContent).toContain(SAYS));
    expect(box.textContent).toContain('TEST nobody was asked yet');
    expect(asked).toHaveLength(1);
    await press(way === 'ask' ? 'Ask @test_ana' : 'Ask 2 people');
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    expect(asked[1]!.from.map((x) => x.who.saw)).toEqual(way === 'ask' ? ['seen'] : [undefined, 'seen']);
  }
});

// Catches: "You asked Somebody", or the name alone, which is the wrong person's by now.
test.each(FACES)('whoever asked reads that the name is somebody else’s now, on %s', async (_face, _form, page) => {
  const NOW = '@test_ana belongs to someone else now. This stays with the previous owner of the name, and nobody else sees it.',
    gone = { way: 'out', who: null, once: 'test_ana', state: 'asked', may: ['take back'] } as const,
    all = [
      item({ ...gone, id: 'o1' }),
      item({
        ...gone,
        id: 'b1',
        kind: 'bill',
        once: undefined,
        parts: [item({ ...gone, id: 'p1' }), item({ ...gone, id: 'p2', who: ben, once: undefined })],
      }),
      item({ ...gone, id: 'r1', who: { ...ana, was: 'test_old' }, once: undefined }),
    ].map((x) => JSON.parse(JSON.stringify(x)) as PayItem),
    plug = plugOf(payOf({ items: live(all) }));
  await show(plug, page('o1'));
  expect(box.textContent).toContain('You asked the former @test_ana');
  expect(box.textContent).toContain(NOW);
  await show(plug, page('b1'));
  expect(box.textContent).toContain('the former @test_ana');
  expect(box.textContent!.split(NOW)).toHaveLength(2);
  // Somebody who only changed their own name is the same person, and that is said.
  await show(plug, page('r1'));
  expect(box.textContent).toContain('You asked @test_ana');
  expect(box.textContent).toContain('@test_old is called @test_ana now. It is the same person.');
  expect(box.textContent).not.toContain('somebody else');
});

/** The big screen with its door, a link that came, and who is signed in. */
const arrival = () => {
  const signedOut = partial<PayCame>({ item: null, from: null, words: 'TEST sign in', can: false }),
    waits: PayCame = { item: item({ id: 'c1', kind: 'link', state: 'waits', amount: '20', may: [] }), from: ana, words: null, can: true },
    watchers = new Set<() => void>();
  let now: Known<PayCame | null> = { is: 'known', value: signedOut, at: 0 };
  const came: Live<PayCame | null> = { read: () => now, watch: (tell) => (watchers.add(tell), () => void watchers.delete(tell)) },
    say = (next: Known<PayCame | null>): void => {
      now = next;
      watchers.forEach((tell) => tell());
    },
    forget = vi.fn(() => say({ is: 'known', value: null, at: 0 })),
    plug = plugOf(payOf({ came, forget }));
  let set: ReturnType<typeof useGlassStand>['set'];
  const Big = ({ at, under }: { at: Visit; under: boolean }): JSX.Element => {
      const s = useGlassStand(at, under, (v) => `/${v.room}`);
      set = s.set;
      useCollects(
        plug,
        s.trail.some((p) => p.k === 'collect'),
        under,
        () => {
          s.go('home');
          s.set([{ k: 'collect' }]);
        },
      );
      return <i data-trail={s.trail.map((p) => p.k).join(' ')} />;
    },
    draw = (room: Visit['room'], under: boolean): Promise<void> => show(plug, <Big at={{ room }} under={under} />);
  return {
    draw,
    forget,
    asks: () => act(async () => say({ is: 'loading' })),
    read: () => act(async () => say({ is: 'known', value: waits, at: 0 })),
    close: () => act(async () => set([])),
    stands: () => box.querySelector('i')!.dataset['trail'],
  };
};
// Catches: a link opened signed out that was gone once its new owner had signed in (#20517).
test.each([
  ['read before the door has gone', true],
  ['read after it', false],
])('a link stands open for whoever signs in for it, %s, and goes once they close it', async (_when, before) => {
  history.replaceState(null, '', '/login?redirect=%2Fmoney');
  const a = arrival();
  await a.draw('home', true);
  // Half hidden behind the door it would say nothing to anybody.
  expect(a.stands()).toBe('');
  await a.asks();
  if (before) await a.read();
  history.replaceState(null, '', '/money');
  await a.draw('money', false);
  if (!before) await a.read();
  expect(a.forget).not.toHaveBeenCalled();
  expect(a.stands()).toBe('collect');
  await a.close();
  expect(a.forget).toHaveBeenCalledTimes(1);
  expect(a.stands()).toBe('');
});
// Catches: the same loss for whoever looks around first and goes to the door from the page of the link.
test.each(['home', 'money'] as const)('a link stays through a door that was opened over it and leads to %s', async (to) => {
  history.replaceState(null, '', '/login?redirect=%2Fmoney');
  const a = arrival();
  await a.draw('home', true);
  history.replaceState(null, '', '/home');
  await a.draw('home', false);
  expect(a.stands()).toBe('collect');
  history.pushState(null, '', `/login?redirect=%2F${to}`);
  await a.draw('home', true);
  await a.asks();
  history.replaceState(null, '', `/${to}`);
  await a.draw(to, false);
  await a.read();
  expect(a.forget).not.toHaveBeenCalled();
  expect(a.stands()).toBe('collect');
  await a.close();
  expect(a.forget).toHaveBeenCalledTimes(1);
});

// Catches: a used link that opens its dialog at every page load.
test('a link with nothing left to do is shown once, and one that can be collected stays', async () => {
  for (const over of [true, undefined]) {
    const shown = vi.fn(),
      came = partial<PayCame>({ item: null, from: ana, words: 'TEST', can: !over, ...(over ? { over } : {}) }),
      plug = plugOf(payOf({ came: live(came), shown }));
    opened = [];
    const Opener = ({ stands }: { stands: boolean }): null => (useCollects(plug, stands, false, () => opened.push({ k: 'collect' })), null);
    await show(plug, <Opener key={String(over)} stands={false} />);
    expect(opened).toEqual([{ k: 'collect' }]);
    expect(shown).not.toHaveBeenCalled();
    await show(plug, <Opener key={String(over)} stands />);
    expect(shown).toHaveBeenCalledTimes(over ? 1 : 0);
  }
});

// Catches: a review that somebody only looked at, still open on their other device an hour later.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('going back from a review lets go of it once on %s, and standing on it doesn’t', async (_face, Sure) => {
  const draft = { do: 'pay', to: ana, amount: '20', opened: 1 } as const,
    leave = vi.fn(),
    r = partial<PayReviewed>({
      draft,
      to: ana,
      amount: '20',
      note: null,
      fee: '0',
      have: null,
      must: [],
      open: [],
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    }),
    plug = plugOf(payOf({ review: async () => r, leave }));
  await show(plug, <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('You allow one payment of $20.00 to @test_ana'));
  await show(plug, <Sure draft={{ ...draft }} at={0} />);
  expect(leave).not.toHaveBeenCalled();
  await show(plug, <p>TEST back in the form</p>);
  expect(leave.mock.calls).toEqual([[draft]]);
});

test('stopping says how long it usually takes, and never that it is done', () => {
  const stops = (settles?: number) => meansOf(item({ kind: 'repeat', state: 'stopping', ...(settles ? { settles } : {}) }));
  expect(stops(6)).toBe('Usually settled within 6 minutes. Until the network confirms the stop, it can still go out.');
  expect(stops(1)).toBe('Usually settled within a minute. Until the network confirms the stop, it can still go out.');
  expect(stops()).toBe('Until the network confirms the stop, it can still go out.');
});

// Catches: "aside for whoever opens the link first" over the money that a friend asked for.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('paying what somebody without a name of their own asked for says whom it is for, on %s', async (_face, Sure) => {
  const draft = { do: 'answer', item: 'a1' } as const,
    r = partial<PayReviewed>({
      draft,
      to: null,
      once: 'test_ana',
      amount: '20',
      note: null,
      fee: '0',
      have: null,
      must: [],
      open: [],
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    });
  await show(plugOf(payOf({ review: async () => r })), <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('You allow one payment of $20.00 to the former @test_ana, and nothing else.'));
  expect(box.textContent).toContain('Pay the former @test_ana $20');
  expect(box.textContent).toContain('The former @test_ana gets$20.00');
  expect(box.textContent).not.toContain('link');
});

// Catches: a payment to a name that means somebody else by now, sent before that was read.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('a name that changed is agreed to before the payment can be held on %s', async (_face, Sure) => {
  const to: Payee = { ...ana, was: 'test_old' },
    draft = { do: 'pay', to: { ...ana, handle: 'test_old' }, amount: '20', opened: 1 } as const,
    r = partial<PayReviewed>({
      draft,
      to,
      amount: '20',
      note: null,
      fee: null,
      have: null,
      must: [{ id: 'name', words: 'TEST I mean this person' }],
      open: [],
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    });
  await show(plugOf(payOf({ now: live({ most: null, off: null, links: true }), review: async () => r })), <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('You allow one payment of $20.00 to @test_ana'));
  // The title too: it carries the name the money goes to, and not the one they came with.
  expect(box.textContent).toContain('Pay @test_ana $20');
  expect(box.textContent).not.toContain('Pay @test_old');
  // What nobody knows says so, and is no zero.
  expect(box.textContent).toContain('Not known');
  expect(box.textContent).toContain('Not read right now');
  expect(button('Hold to pay').getAttribute('aria-disabled')).toBe('true');
  await act(async () => box.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  expect(button('Hold to pay').getAttribute('aria-disabled')).toBeNull();
});

// Catches: the same 5 paid twice, because the first one gave no answer and somebody started over.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('a payment to the same person that may still go out stands before the press on %s', async (_face, Sure) => {
  const draft = { do: 'pay', to: ana, amount: '20', opened: 1 } as const,
    first = partial<PayItem>({
      id: 'first',
      kind: 'payment',
      way: 'out',
      who: ana,
      amount: '5',
      state: 'not there',
      ends: Date.now() + 1e6,
      may: ['finish'],
    }),
    r = partial<PayReviewed>({
      draft,
      to: ana,
      amount: '20',
      note: null,
      fee: '0',
      have: null,
      must: [],
      open: [first],
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    });
  await show(plugOf(payOf({ review: async () => r })), <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.querySelector('[role=alert]')?.textContent).toMatch(/^\$5\.00 to @test_ana can still go out until /));
  const says = (): string[] => [...box.querySelectorAll('button')].map((b) => b.textContent ?? '');
  expect(says().map((w) => w.replace(/Enter$/, ''))).toEqual(['Check it', 'Pay again anyway']);
  await act(async () => button('Pay again anyway').click());
  expect(says()).toHaveLength(1);
  expect(says()[0]).toMatch(/^Hold to pay/);
});

// Catches: "it didn't get through, try that one again" about a repeat whose payment is on its way or has just arrived.
test.each([
  ['on its way', '$20.00 to @test_ana is already on its way. It is what you pay them every week.'],
  ['unsure', '$20.00 to @test_ana may be on its way. Not confirmed yet. It is what you pay them every week.'],
  ['arrived', '$20.00 reached @test_ana just now. It is what you pay them every week.'],
] as const)('a time of a repeat that is %s is told as what it is before the same person is paid again', (state, words) => {
  const [now, week] = [Date.now(), 7 * 86_400_000];
  expect(
    openSays(
      item({
        kind: 'repeat',
        way: 'out',
        amount: '20',
        note: null,
        state: 'runs',
        every: 'week',
        each: [
          { id: 'a', at: now - week, state: 'arrived' },
          { id: 'b', at: now - 1000, state },
          { id: 'c', at: now + week, state: 'planned' },
        ],
      }),
    ),
  ).toBe(words);
});

// Catches: "may still go out" about a payment that is there, because the repeat it belongs to was stopped right after it.
test.each(['stopping', 'stopped', 'ended'] as const)('what went a moment ago by a repeat that is %s is told as there', (state) => {
  const now = Date.now(),
    rest = state === 'ended' ? 'arrived' : state;
  expect(
    openSays(
      item({
        kind: 'repeat',
        way: 'out',
        amount: '20',
        note: null,
        state,
        every: 'week',
        each: [
          { id: 'a', at: now - 1000, state: 'arrived' },
          { id: 'b', at: now - 500, state: rest },
        ],
      }),
    ),
  ).toBe('$20.00 reached @test_ana just now. It was part of what you paid them every week.');
});

// Catches: 20 more to somebody who gets the same 20 every week by itself, and no word about it. And a press more for what is only good to know.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)(
  'a repeat of the same amount to the same person is named before the press, which stays one press, on %s',
  async (_face, Sure) => {
    const draft = { do: 'pay', to: ana, amount: '20', opened: 1 } as const,
      next = Date.now() + 3 * 86_400_000,
      r = partial<PayReviewed>({
        draft,
        to: ana,
        amount: '20',
        note: null,
        fee: '0',
        have: null,
        must: [],
        open: [],
        runs: [
          item({
            id: 'r1',
            kind: 'repeat',
            way: 'out',
            amount: '20',
            state: 'runs',
            every: 'week',
            each: [
              { id: 'a', at: Date.now() - 4 * 86_400_000, state: 'arrived' },
              { id: 'b', at: next, state: 'planned' },
            ],
          }),
        ],
        ends: Date.now() + 1e6,
        asks: 0,
        until: Date.now() + 60_000,
      });
    await show(plugOf(payOf({ review: async () => r })), <Sure draft={draft} at={0} />);
    await vi.waitFor(() =>
      expect(box.textContent).toContain(
        `You pay @test_ana $20.00 every week already, next on ${fullDay(next)}. This one goes on top of that.`,
      ),
    );
    expect([...box.querySelectorAll('button')].map((b) => b.textContent ?? '')).toEqual([expect.stringMatching(/^Hold to pay/)]);
  },
);

// Catches: a payment to a wallet that somebody put in a friend's place, and the same money sent twice, without a word before the yes.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('another wallet and what they were sent already are said before the yes, which stays one press, on %s', async (_face, Sure) => {
  const draft = { do: 'answer', item: 'p1' } as const,
    plain = { id: 'p1', draft, to: ana, amount: '20', note: null, fee: '0', have: null, must: [], open: [], asks: 0 },
    r = (more: Partial<PayReviewed>) => partial<PayReviewed>({ ...plain, ends: Date.now() + 1e6, until: Date.now() + 60_000, ...more }),
    sentAlready = { amount: '20', at: new Date(2027, 0, 2, 14, 3).getTime() },
    lines = () => [...box.querySelectorAll('.pay-tells p')].map((p) => p.textContent ?? ''),
    sees = async (is: PayReviewed) => {
      await show(plugOf(payOf({ review: async () => is })), <Sure draft={draft} at={0} key={JSON.stringify(is)} />);
      await vi.waitFor(() =>
        expect([...box.querySelectorAll('button')].map((b) => b.textContent ?? '')).toEqual([expect.stringMatching(/^Hold to pay/)]),
      );
      return lines();
    };
  expect(await sees(r({}))).toEqual([]);
  const both = await sees(r({ otherWallet: { was: '9f3a', is: '77b1' }, sentAlready }));
  expect(both).toEqual([
    'Different wallet: …\u206077b1. You last paid @test_ana at …\u20609f3a. Check with them by phone or in person first.',
    'You already sent them $20.00 on 2 Jan, 14:03.',
  ]);
  const [here] = await sees(r({ otherWallet: { was: '9f3a', is: '77b1', here: true } }));
  expect(here).toBe(
    'Different wallet: …\u206077b1. From this device you last paid @test_ana at …\u20609f3a. Check with them by phone or in person first.',
  );
  const [{ said: spanish }, { said: indonesian }] = await Promise.all([
    import('../../speech/app/spanish/said.ts'),
    import('../../speech/app/indonesian/index.ts'),
  ]);
  for (const [say, wallet, sent, device] of [
    [
      spanish,
      'Otra billetera: …\u206077b1. La última vez le pagaste a @test_ana en …\u20609f3a.',
      'Ya le enviaste $20.00 el 2 ene, 14:03.',
      'dispositivo',
    ],
    [
      indonesian,
      'Dompetnya berbeda: …\u206077b1. Terakhir kali Anda membayar @test_ana ke …\u20609f3a.',
      'Anda sudah mengirim $20.00 kepadanya pada 2 Jan, 14:03.',
      'perangkat',
    ],
  ] as const) {
    expect(say(both[0]!)).toContain(wallet);
    expect(say(both[1]!)).toBe(sent);
    expect(say(here!)).toContain(device);
  }
});

// Catches: the missed time of a repeat, paid by hand, called a payment on top of that repeat.
test.each([
  ['the phone', PhoneSurePay, true],
  ['the phone', PhoneSurePay, false],
  ['the Mac', GlassSurePay, true],
  ['the Mac', GlassSurePay, false],
] as const)('a time of a repeat that was kept back is named as that one, and as no payment beside it, on %s', async (_face, Sure, more) => {
  const [missed, next] = [Date.now() - 86_400_000, Date.now() + 6 * 86_400_000],
    draft = { do: 'answer', item: 'p1' } as const,
    r = partial<PayReviewed>({
      id: 'p1',
      draft,
      to: ana,
      amount: '20',
      note: null,
      fee: '0',
      have: null,
      must: [],
      open: [],
      runs: [
        item({
          id: 'r1',
          kind: 'repeat',
          way: 'out',
          amount: '20',
          state: 'runs',
          every: 'week',
          each: [
            { id: 'p1', at: missed, state: 'not paid', heldBack: true },
            ...(more ? [{ id: 'p2', at: next, state: 'planned' as const }] : []),
          ],
        }),
      ],
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    });
  await show(plugOf(payOf({ review: async () => r })), <Sure draft={draft} at={0} />);
  const after = more ? `The next one goes out automatically on ${fullDay(next)}.` : 'No other one follows.';
  await vi.waitFor(() => expect(box.textContent).toContain(`This is the missed payment of ${fullDay(missed)}. ${after}`));
  expect(box.textContent).not.toContain('on top of that');
});

// Catches: "you opened it on another device" to somebody who only signed out and in, and "try it again" where nothing can be tried again.
test.each([
  ['the phone', PhonePaid],
  ['the Mac', GlassPaid],
] as const)('what nobody here knows the end of says until when it may still go, on %s', async (_face, Paid) => {
  const loose = { way: 'out', state: 'not there', ends: Date.now() + 1e6 } as const,
    paid = item({ ...loose, id: 'p1', kind: 'payment', may: ['finish', 'drop'] }),
    link = item({ ...loose, id: 'l2', kind: 'link', who: null, may: ['drop'] }),
    weekly = item({ ...loose, id: 'r3', kind: 'repeat', every: 'week', each: [], may: ['drop'] });
  await show(plugOf(payOf({ items: live([paid, link]) })), <Paid id="p1" at={0} leave={() => void opened.push(null)} />);
  expect(box.textContent).toMatch(
    /opened in another tab, on another device, or here before you signed out.* until .* Finish this one instead of starting a new one.* Or leave it, and it never goes out\./,
  );
  await show(plugOf(payOf({ items: live([paid, link]) })), <Paid id="l2" at={0} leave={() => void opened.push(null)} />);
  expect(box.textContent).toMatch(/can still go out until .* Leave it, and it never goes out\./);
  expect(box.textContent).not.toMatch(/try it again|Finish/);
  // One that repeats and was never confirmed says so, and can be put away.
  const act_ = vi.fn(async () => ({ ok: true as const }));
  await show(plugOf(payOf({ items: live([weekly]), act: act_ })), <Paid id="r3" at={0} leave={() => void opened.push(null)} />);
  expect(box.textContent).toContain('Hasn’t started yet');
  expect(box.textContent).toMatch(/can still go out until .* Leave it, and it never goes out\./);
  await press('Leave it');
  expect(act_).toHaveBeenCalledWith('r3', 'drop');
  // Catches: "This isn't here any more." left over the form that pays, to be closed by hand.
  expect(opened).toEqual([null]);
  // What was refused is still here, and so is its page.
  const no = vi.fn(async () => ({ refused: 'next.no_answer', words: 'TEST no answer' }));
  await show(plugOf(payOf({ items: live([weekly]), act: no })), <Paid id="r3" at={0} leave={() => void opened.push(null)} />);
  await press('Leave it');
  expect(box.textContent).toContain('TEST no answer');
  expect(opened).toEqual([null]);
});
// Catches: the page of a payment that was left on the phone, open again over the form at the next visit on the laptop.
test('the page of what is gone says so, and is not opened again where they come back to', async () => {
  const page: Page = { k: 'paid', id: 'p1' },
    stand = (trail: readonly Page[]) => ({ glass: 1, s: { room: 'more', part: 'pay', trail } }),
    paid = <GlassPaid id="p1" leave={() => undefined} />;
  history.replaceState(stand([page]), '');
  // Nobody has read yet what was made on another device.
  await show(plugOf(payOf({ elsewhere: { read: () => ({ is: 'loading' }), watch: () => () => undefined } })), paid);
  expect(box.textContent).toBe('Reading it.');
  expect(history.state).toEqual(stand([page]));
  await show(plugOf(payOf({})), paid);
  expect(box.textContent).toBe('This isn’t here any more.');
  expect(history.state).toEqual(stand([]));
  history.replaceState(null, '');
});
// Catches: "No payments yet." to somebody whose weekly payment went twice, and both of them on the day it was made.
test('each time of a running repeat that arrived stands among the recent payments, on its own day, and opens', async () => {
  const day = (n: number): number => Date.UTC(2027, 0, n, 12),
    weekly = item({
      ...{ id: 'w', kind: 'repeat', way: 'out', note: 'Window', amount: '10', every: 'week', state: 'runs', at: day(2), may: ['stop'] },
      each: [
        { id: 'w1', at: day(2), came: day(2), state: 'arrived', final: true },
        { id: 'w2', at: day(9), state: 'stopped', final: true },
        { id: 'w3', at: day(16), came: day(17), state: 'arrived', proof: 'https://scan.test/tx/3' },
        { id: 'w4', at: day(23), state: 'planned' },
      ],
    }),
    plug = plugOf(payOf({ items: live([weekly]) })),
    Recent = (): JSX.Element => <Lately all={useOpenOnes().all} shops={{ all: [], lost: false }} to={() => undefined} />;
  vi.useFakeTimers({ toFake: ['Date'], now: day(18) });
  await show(plug, <Recent />);
  expect([...box.querySelectorAll('.py-row')].map((x) => x.textContent)).toEqual([
    expect.stringMatching(/To @test_ana.*Window.*\$10\.00.*17 Jan|To @test_ana.*Window.*\$10\.00.*Jan 17/),
    expect.stringMatching(/To @test_ana.*Window.*\$10\.00.*2 Jan|To @test_ana.*Window.*\$10\.00.*Jan 2/),
  ]);
  expect(box.textContent).not.toContain('No payments yet');
  await act(async () => box.querySelector<HTMLButtonElement>('.py-row')!.click());
  expect(opened).toEqual([{ k: 'paid', id: 'w3' }]);
  for (const page of [<GlassPaid key="mac" id="w3" leave={() => undefined} />, <PhonePaid key="phone" id="w3" at={0} />]) {
    await show(plug, page);
    expect(box.textContent).toMatch(/17 Jan|Jan 17/);
    expect(box.querySelector('a')?.href).toBe('https://scan.test/tx/3');
  }
  // Over, its own line counts its times, so that nobody reads another payment there.
  await show(plugOf(payOf({ items: live([{ ...weekly, state: 'ended', final: true, may: [] }]) })), <Recent />);
  expect([...box.querySelectorAll('.py-row')].map((x) => x.textContent!.includes('2 of 4')).filter(Boolean)).toHaveLength(1);
});

// Catches: "nothing was taken" over a repeat whose first time had arrived, on its own page and in the lists.
test.each([
  ['the phone', PhonePaid, () => <PayLine x={stoppedAfterOne} />],
  ['the Mac', GlassPaid, () => <BetweenYou />],
] as const)('a repeat stopped after one of its times says what went out, on %s', async (_face, Paid, List) => {
  const plug = plugOf(payOf({ items: live([stoppedAfterOne]) }));
  for (const face of [<Paid key="page" id={stoppedAfterOne.id} at={0} leave={() => void opened.push(null)} />, <List key="list" />]) {
    await show(plug, face);
    expect(box.textContent).toContain('Stopped, 1 of 3 went out: $10.00');
    // Each time that was stopped still says it of itself on the page, and nothing says it of all of them.
    expect(box.textContent!.split('Stopped, nothing was taken')).toHaveLength(face.key === 'page' ? 3 : 1);
  }
});

// Catches: the same 20 paid twice, because they asked twice and the first one was there at once. And "First: Now" over days that begin another time.
test.each([
  ['the phone', PhoneSurePay, PhonePaid],
  ['the Mac', GlassSurePay, GlassPaid],
] as const)('what has just reached them, the days that are signed and a link that is over are said on %s', async (_face, Sure, Paid) => {
  const draft = { do: 'repeat', to: ana, amount: '20', every: 'week', times: 2, opened: 1 } as const,
    days = [Date.UTC(2026, 11, 28, 12), Date.UTC(2027, 0, 4, 12)],
    r = partial<PayReviewed>({
      draft,
      to: ana,
      amount: '20',
      note: null,
      fee: '0',
      have: null,
      must: [],
      open: [partial<PayItem>({ id: 'first', kind: 'ask', way: 'in', who: ana, amount: '20', note: 'Taxi', state: 'arrived', may: [] })],
      times: days,
      total: '40',
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    });
  await show(plugOf(payOf({ review: async () => r })), <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.querySelector('[role=alert]')?.textContent).toBe('$20.00 for Taxi reached @test_ana just now.'));
  expect(box.textContent).toContain(`First${fullDay(days[0]!)}`);
  expect(box.textContent).toContain(`Last${fullDay(days[1]!)}`);
  const over = item({ id: 'l1', kind: 'link', state: 'ended', note: null, may: [] });
  await show(plugOf(payOf({ items: live([over]) })), <Paid id="l1" at={0} leave={() => void opened.push(null)} />);
  expect(box.textContent).toContain('No longer available: someone else collected it, or it went back to @test_ana.');
  expect(box.textContent).not.toMatch(/Back with you|on its way/);
});

// Catches: "nothing was signed" beside figures and a hold that look as if it could still go, and a second press on what nobody read again.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('a refusal is the whole answer on %s: its words, and one way to look again', async (_face, Sure) => {
  const draft = { do: 'pay', to: ana, amount: '20', opened: 1 } as const,
    NO = 'TEST What has to be signed would pay somebody else. Nothing was signed.',
    r = partial<PayReviewed>({
      id: 'r1',
      draft,
      to: ana,
      amount: '20',
      note: null,
      fee: '0',
      have: null,
      must: [],
      open: [],
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    }),
    says = (): string[] => [...box.querySelectorAll('button')].map((b) => (b.textContent ?? '').replace(/Enter$/, '')),
    send = vi.fn(async (): Promise<PayOutcome> => ({ result: 'refused', code: 'next.pay_differs', words: NO }));
  /** A button that takes the place of the hold waits until its words were seen. */
  const lookAgain = (): Promise<void> =>
    vi.waitFor(async () => {
      if (box.textContent!.includes(NO)) await press('Look at it again');
      expect(box.textContent).not.toContain(NO);
    }, 5000);
  let answer: PayReviewed | { refused: string; words: string } = { refused: 'next.pay_differs', words: NO };
  await show(plugOf(payOf({ review: async () => answer, send })), <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain(NO));
  expect(says()).toEqual(['Look at it again']);
  answer = r;
  await lookAgain();
  await vi.waitFor(() => expect(button('Hold to pay').getAttribute('aria-disabled')).toBeNull());
  await hold('Hold to pay');
  await vi.waitFor(() => expect(box.textContent).toContain(NO), 5000);
  expect(send).toHaveBeenCalledTimes(1);
  expect(says()).toEqual(['Look at it again']);
  expect(box.textContent).not.toContain('You allow');
  await lookAgain();
  await vi.waitFor(() => expect(box.textContent).toContain('You allow one payment of $20.00'));
  expect(box.textContent).not.toContain(NO);
});

// Catches: a shop says "press Scan in Pay", and the Pay a guest finds in Money can't scan.
test('Pay on the phone opens the room with the scanner, and asking stays the form', async () => {
  const leave = vi.fn(),
    plug = { ...plugOf(payOf({})), more: { rooms: live([{ name: 'pay' }]), holds: live([]) } as never };
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug, leave })}>
        <Opens.Provider value={(page) => void opened.push(page as Page | null)}>
          <PhonePeople address={null} />
        </Opens.Provider>
      </HouseIs.Provider>,
    ),
  );
  opened = [];
  await press('Pay');
  expect(leave).toHaveBeenCalledWith({ room: 'more', part: 'pay' });
  expect(opened).toEqual([]);
  await press('Ask');
  expect(opened).toEqual([{ k: 'pay', way: 'ask' }]);
});

// Catches: "Nobody owes anybody anything." over a payment that may still go out, after a sign-out took this browser's own note of it: it is paid again.
test.each([
  ['the phone', () => <PhonePeople address={null} />],
  ['the Mac', () => <BetweenYou />],
] as const)('a payment that nobody has an answer for stands in the list on %s, and leads to its page', async (_face, list) => {
  const lost = item({
      id: 'lost',
      kind: 'payment',
      way: 'out',
      who: ben,
      amount: '20',
      note: null,
      state: 'not there',
      ends: Date.now() + 1e6,
      may: ['finish'],
    }),
    runs = [1, 2, 3, 4].map((n) =>
      item({ id: `r${n}`, kind: 'payment', way: 'out', who: ana, amount: `${n}`, at: n, state: 'on its way', may: [] }),
    ),
    over = item({ id: 'over', kind: 'payment', way: 'out', who: ana, amount: '7', at: 9, state: 'arrived', final: true, may: [] }),
    rows = (): string[] => [...box.querySelectorAll('.pay-line, .pay-list button')].map((x) => x.textContent ?? '');
  await show(plugOf(payOf({ items: live([over, ...runs]), elsewhere: live([lost]) })), list());
  expect(rows()[0]).toContain('To @test_ben');
  expect(rows()[0]).toContain('Nothing left so far');
  expect(rows()[0]).toContain('$20.00');
  await act(async () => box.querySelector<HTMLElement>('.pay-line, .pay-list button')!.click());
  expect(opened).toEqual([{ k: 'paid', id: 'lost' }]);
  // Alone in the list it is no "nothing". One that this browser knows more of stands there once.
  await show(plugOf(payOf({ items: live([]), elsewhere: live([lost]) })), list());
  expect(rows()).toHaveLength(1);
  expect(box.textContent).not.toContain('Nobody owes');
  await show(plugOf(payOf({ items: live([{ ...lost, state: 'unsure' as const }]), elsewhere: live([lost]) })), list());
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain('Not certain yet');
  // And with nothing open, nothing of it.
  await show(plugOf(payOf({ items: live([]), elsewhere: live([]) })), list());
  expect(rows()).toEqual([]);
});

// Catches: a payment that was pressed and never signed, because the page went, and a Home that says nothing of it.
test.each([
  ['the phone', () => <PhoneAsks />],
  ['the Mac', () => <BetweenYou mine />],
] as const)('what was pressed and never sent stands on Home on %s', async (_face, home) => {
  const one = item({
    id: 'cut',
    kind: 'payment',
    way: 'out',
    who: ben,
    amount: '20',
    note: null,
    state: 'not there',
    cut: true,
    may: ['finish', 'drop'],
  });
  await show(plugOf(payOf({ items: live([]), elsewhere: live([one]) })), home());
  expect(box.textContent).toContain('This wasn’t sent');
  expect(box.textContent).toContain('Nothing was sent');
  expect(box.textContent).toContain('To @test_ben');
  // One that may still go out isn't said to be over.
  await show(plugOf(payOf({ items: live([]), elsewhere: live([{ ...one, cut: undefined }]) as never })), home());
  expect(box.textContent).not.toContain('wasn’t sent');
});

// Catches: "send eth 0.5" read as fifty cents for whoever is called eth.
// Catches: a move between their own places read as a payment to somebody.
test('a sentence opens the filled-in form, and an address or a place of their own stays what it was', () => {
  const doge = partial<Asset>({
      id: 'DOGE',
      symbol: 'DOGE',
      name: 'Dogecoin',
      group: 'crypto',
      main: 'DOGE-PERP',
      markets: ['DOGE-PERP'],
      own: null,
    }),
    plug: Plug = {
      ...plugOf(payOf({})),
      daily: partial<NonNullable<Plug['daily']>>({ assets: live([doge]), asset: (id) => live(id === 'DOGE' ? doge : null) as never }),
    };
  expect(formsOf(plug, 'split 120 with ana, ben and leo')).toMatchObject([
    {
      title: 'Split $120 with @ana, @ben and @leo',
      page: { k: 'pay', way: 'split', amount: '120', names: ['ana', 'ben', 'leo'], me: true },
    },
  ]);
  expect(formsOf(plug, 'please pay leo 50 every month')[0]?.page).toMatchObject({ k: 'pay', way: 'pay', names: ['leo'], every: 'month' });
  // Whoever means a person of that name writes the @.
  expect(formsOf(plug, 'pay @sol 20')[0]?.page).toMatchObject({ k: 'pay', names: ['sol'], amount: '20' });
  expect(formsOf(plug, 'ask sol for 20')[0]?.page).toMatchObject({ k: 'pay', way: 'ask' });
  for (const other of [
    'send $100 to my wallet',
    'send 100 usdc to my wallet',
    'send 50 to trading account',
    'pay my wallet 50',
    'send eth 0.5',
    'send usdc 50',
    'give 2 to doge',
    'send dogecoin 5',
    'send 50 to savings',
    'pay trading 50',
    'send 20 to 0x00000000000000000000000000000000000000aa',
    'buy 50 of eth',
  ])
    expect(
      formsOf(plug, other).some((f) => f.page.k === 'pay'),
      other,
    ).toBe(false);
});

// Catches: a fee and a wait for money that lies in Spending, where it goes to the wallet for nothing, and a dead button when only that has it.
test.each([
  ['the phone', (asked: object) => <PhonePay asked={asked} at={0} />],
  ['the Mac', (asked: object) => <GlassPay asked={asked} address={() => undefined} flows={() => undefined} />],
] as const)('what the wallet lacks comes from Spending before trading, on %s', async (_face, form) => {
  const plug: Plug = {
    ...plugOf(payOf({ now: live({ most: '830', off: null, links: true }), people: live([ana]), find: async () => ana })),
    money: partial<Money>({
      ways: live([]),
      people: live([]),
      preview: (d) => partial<ReturnType<Money['preview']>>({ fee: d.from === 'spending' ? '0' : '1', problems: [] }),
    }),
  };
  await show(plug, form({ who: [ana], amount: '900' }));
  // They are looked up first, and a button that has just changed takes no press for a moment.
  await vi.waitFor(async () => {
    await press('Bring $70 from Spending first');
    expect(opened).toMatchObject([{ k: 'shift', from: 'spending', to: 'wallet', amount: '70' }]);
  });
});

// Catches: "$0.00 in your wallet" under the form while the wallet they brought holds dollars, and the reason said twice once the form is filled in.
test.each([
  ['the phone', (asked: object) => <PhonePay asked={asked} at={0} />],
  ['the Mac', (asked: object) => <GlassPay asked={asked} address={() => undefined} flows={() => undefined} />],
] as const)('a wallet they brought is named as the reason, once, on %s', async (_face, form) => {
  const why = 'Pay only uses your INTAFACED wallet, and MetaMask is open.',
    times = () => box.textContent!.split(why).length - 1,
    plug = (most: string | null, problems: ReturnType<Pay['look']> = []) =>
      plugOf(
        payOf({ now: live({ most, off: null, links: true, brought: 'MetaMask', cant: why }), look: () => problems, find: async () => ana }),
      );
  for (const most of ['0', null]) {
    await show(plug(most), <Fragment key={String(most)}>{form({})}</Fragment>);
    expect(times()).toBe(1);
    expect(box.textContent).not.toContain('in your wallet');
    expect(box.textContent).not.toContain('read right now');
  }
  await show(
    plug('0', [{ field: 'account', words: why, weight: 'stops' }]),
    <Fragment key="filled in">{form({ who: [ana], amount: '20' })}</Fragment>,
  );
  await vi.waitFor(() => expect(box.textContent).toContain(why));
  expect(times()).toBe(1);
  expect(box.textContent).not.toContain('Bring $');
});

// Catches: the wallet we made named over dollars that leave MetaMask, and a repeat offered that MetaMask can't sign.
test.each([
  ['the phone', (asked: object) => <PhonePay asked={asked} at={0} />],
  ['the Mac', (asked: object) => <GlassPay asked={asked} address={() => undefined} flows={() => undefined} />],
] as const)('a wallet they brought that pays says what lies in it, on %s', async (_face, form) => {
  const plug = (more: object) =>
    plugOf(payOf({ now: live({ most: '50', off: null, links: false, brought: 'MetaMask', ...more }), find: async () => ana }));
  await show(plug({}), form({}));
  expect(box.textContent).toContain('$50.00 in MetaMask');
  expect(box.textContent).not.toContain('Every week');
  await show(plug({ connects: true }), <Fragment key="first">{form({})}</Fragment>);
  expect(box.textContent).toContain('$50.00 in MetaMask. MetaMask asks twice the first time: to connect it, and to pay.');
});

// Catches: a fee for bringing money over, for a payment to somebody who can't be found by that name.
test.each([
  ['the phone', (asked: object) => <PhonePay asked={asked} at={0} />],
  ['the Mac', (asked: object) => <GlassPay asked={asked} address={() => undefined} flows={() => undefined} />],
] as const)('a name that can’t be found is said before money is brought over for it, on %s', async (_face, form) => {
  let answer: (is: Payee | null) => void = () => undefined;
  const find = vi.fn(() => new Promise<Payee | null>((ok) => (answer = ok))),
    plug = (most: string): Plug => ({
      ...plugOf(payOf({ now: live({ most, off: null, links: true }), people: live([ana]), find })),
      money: partial<Money>({
        ways: live([]),
        people: live([]),
        preview: () => partial<ReturnType<Money['preview']>>({ fee: '1', problems: [] }),
      }),
    }),
    asked = { supplier: 'simulated', note: 'INV-1', amount: '900' },
    short = plug('830'),
    says = 'Nobody can be found as @test_ana.';
  await show(short, form(asked));
  // From the list of those they know, as it stands there.
  await press(/test_ana/);
  expect(find).toHaveBeenCalledWith('test_ana');
  expect(box.textContent).not.toContain('Bring $');
  await act(async () => answer(null));
  expect(box.textContent).toContain(says);
  expect(box.textContent).not.toContain('Bring $');
  // Meanwhile they switched it on: choosing them again asks again.
  await act(async () => box.querySelector<HTMLButtonElement>('.pay-one')!.click());
  await press(/test_ana/);
  await act(async () => answer(ana));
  expect(box.textContent).not.toContain(says);
  expect(box.textContent).toContain('Bring $71 from Spending first');
  // With enough in the wallet nobody is looked up before the review, which does it: lookups are counted.
  find.mockClear();
  await show(plug('1000'), <Fragment key="enough">{form({ ...asked, who: [ana] })}</Fragment>);
  expect(find).not.toHaveBeenCalled();
});

// Catches: somebody with all their dollars in trading, as everybody begins, who is asked for money and finds a dead button.
test.each([
  ['the phone', PhoneSurePay],
  ['the Mac', GlassSurePay],
] as const)('what the wallet lacks is brought over from trading, its fee included, on %s', async (_face, Sure) => {
  const draft = { do: 'answer', item: 'a1' } as const,
    send = vi.fn(),
    r = partial<PayReviewed>({
      draft,
      to: ana,
      amount: '40',
      note: null,
      fee: '0',
      have: null,
      must: [],
      open: [],
      ends: Date.now() + 1e6,
      asks: 0,
      until: Date.now() + 60_000,
    }),
    plug = (stops: boolean): Plug => ({
      ...plugOf(payOf({ now: live({ most: '12.5', off: null, links: true }), review: async () => r, send })),
      money: partial<Money>({
        ways: live([]),
        people: live([]),
        // Nothing lies in Spending.
        preview: (d) =>
          partial<ReturnType<Money['preview']>>({
            fee: '1',
            problems: stops || d.from !== 'trading' ? ([{ weight: 'stops', words: 'TEST too little' }] as never) : [],
          }),
      }),
    });
  await show(plug(false), <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('Your wallet has $12.50, and this needs $40.00.'));
  await press('Bring $28.50 from trading first');
  expect(opened).toMatchObject([{ k: 'shift', from: 'trading', to: 'wallet', amount: '28.5' }]);
  expect(send).not.toHaveBeenCalled();
  // Trading hasn't got it either: it says what is missing and offers nothing that can't be done.
  await show(plug(true), <Sure draft={draft} at={0} />);
  expect(box.textContent).toContain('Your wallet has $12.50, and this needs $40.00.');
  expect(box.textContent).not.toContain('from trading first');
  // The service refuses a wallet with too little before there is a review. The way out stands there too, and once the money came, it looks again by itself.
  let has: Extract<Known<{ most: string; off: null; links: boolean }>, { is: 'known' }> = {
    is: 'known',
    value: { most: '12.5', off: null, links: true },
    at: 0,
  };
  const hears = new Set<() => void>(),
    review = async () => (has.value.most === '12.5' ? { refused: 'test.short', words: 'TEST not enough' } : r),
    short = plug(false);
  short.pay = payOf({
    now: { read: () => has, watch: (f) => (hears.add(f), () => hears.delete(f)) },
    items: live([item({ amount: '40' })]),
    review,
    send,
  });
  await show(short, <Sure draft={draft} at={0} />);
  await vi.waitFor(() => expect(box.textContent).toContain('Your wallet has $12.50, and this needs $40.00.'));
  expect(box.textContent).toContain('Bring $28.50 from trading first');
  // It is on its way: whoever comes back here isn't asked to bring it a second time.
  short.money = {
    ...short.money!,
    moves: live([
      partial<Move>({ id: 'w1', asset: 'USDC', state: 'moving', arrives: '40', from: { where: 'trading' }, to: { where: 'wallet' } }),
    ]),
  };
  await show({ ...short }, <Sure draft={draft} at={0} />);
  expect(box.textContent).toContain('$40.00 is on its way from trading.');
  expect(box.textContent).not.toContain('from trading first');
  // A button that has just changed takes no press for a moment.
  await vi.waitFor(async () => {
    await press('See it on its way');
    expect(opened.at(-1)).toMatchObject({ k: 'move', id: 'w1' });
  });
  has = { ...has, value: { ...has.value, most: '41' } };
  await act(async () => hears.forEach((f) => f()));
  await vi.waitFor(() => expect(box.textContent).toContain('$41.00 → $1.00'));
  expect(box.textContent).not.toContain('from trading first');
  expect(send).not.toHaveBeenCalled();
});

// Catches: "pay by name" where nobody knows their own: everybody begins with one that we made up.
test('says their own name where people pay each other, and offers to choose one as long as it is ours', async () => {
  const of = (handle: string, findable = true): Plug => ({
    ...plugOf(payOf({})),
    person: partial<NonNullable<Plug['person']>>({ me: live(partial<Me>({ handle, findable, handleChanges: null })) }),
  });
  for (const face of [<PhonePeople key="p" address={null} />, <BetweenYou key="m" />]) {
    await show(of('trader_0700d21fb8ba'), face);
    expect(box.textContent).toContain('You are @trader_0700d21fb8ba');
    await press('Choose a name');
    expect(opened.at(-1)).toEqual({ k: 'account', act: { do: 'change handle', id: 'first' } });
    await show(of('test_mia'), face);
    expect(box.textContent).toContain('You are @test_mia');
    expect(box.textContent).not.toContain('Choose a name');
    await show(of('test_mia', false), face);
    expect(box.textContent).toContain('Others can’t find @test_mia yet');
  }
});

// Catches: the line that stands in place of their code touching the border of its card, under a title that is inset.
test('whoever can’t be found yet reads it as far in as the title of the card, at both sizes', async () => {
  const look = document.head.appendChild(document.createElement('style'));
  // The glass takes every padding away first, and its sheet can come after this one.
  look.textContent =
    (readFileSync(join(import.meta.dirname, 'pay.css'), 'utf8')
      .match(/^[^\n{}]*\.pay-hidden \{[^{}]*\}/gm)
      ?.join('\n') ?? '') + '\n.glass * { padding: 0; }';
  const hidden: Plug = {
    ...plugOf(payOf({})),
    person: partial<NonNullable<Plug['person']>>({ me: live(partial<Me>({ handle: 'test_mia', findable: false, handleChanges: null })) }),
  };
  try {
    for (const [around, inset] of [
      ['glass', '18px'],
      ['ph', '16px'],
      ['glass m-form', '0px'],
    ] as const) {
      await show(
        hidden,
        <div key={around} className={around.split(' ')[0]}>
          <div className={around.split(' ')[1]}>
            <MyCode says="" go={() => undefined} />
          </div>
        </div>,
      );
      const line = [...box.querySelectorAll('p')].find((p) => p.textContent?.includes('Others can’t find @test_mia yet'))!;
      expect(Number.parseFloat(getComputedStyle(line).paddingLeft || '0'), around).toBe(Number.parseFloat(inset));
    }
  } finally {
    look.remove();
  }
});

// Catches: "@trader_0123456789ab, every we…": the words that say what a row is stand behind the name, and every new account has a long one (#23010).
test('a row on the phone goes on under a long name instead of cutting off what it is', async () => {
  const look = document.head.appendChild(document.createElement('style'));
  // The phone's rows stay on one line. What the payments say of their own comes after it.
  look.textContent = `.ph .ln-row { white-space: nowrap; }\n${
    readFileSync(join(import.meta.dirname, 'lines.css'), 'utf8')
      .match(/^\.ph \.pay-line:not[^{}]*\{[^{}]*\}/gm)
      ?.join('\n') ?? ''
  }`;
  const who: Payee = { handle: 'trader_0123456789ab', was: null, lastPaid: 1 },
    lineOf = async (some: Partial<PayItem>): Promise<HTMLElement> => {
      await show(
        plugOf(payOf({})),
        <div className="ph">
          <PayLine x={item({ who, way: 'out', may: [], note: null, ...some })} />
        </div>,
      );
      return box.querySelector<HTMLElement>('.ln b')!;
    };
  try {
    for (const [some, words, wraps] of [
      [{ kind: 'repeat', state: 'runs', every: 'week' }, '@trader_0123456789ab, every week', 'normal'],
      [{ kind: 'link', state: 'collected' }, '@trader_0123456789ab collected your link', 'normal'],
      [{ way: 'in', may: ['yes'] }, '@trader_0123456789ab asks you', 'normal'],
      // A bill is called by a note of any length, so it stays on one line.
      [{ kind: 'bill', who: null, note: 'Dinner', parts: [] }, 'Dinner', 'nowrap'],
    ] as const) {
      const line = await lineOf(some as Partial<PayItem>);
      expect(line.textContent).toBe(words);
      expect(getComputedStyle(line).whiteSpace, words).toBe(wraps);
    }
  } finally {
    look.remove();
  }
});

// Catches: "Your wallet has $0, and this needs $10" over a payment whose $10 the wallet keeps for it.
test('what the wallet keeps for a payment is enough for that one', async () => {
  const review = partial<PayReviewed>({
    id: 'a1',
    draft: { do: 'answer', item: 'a1' },
    to: ana,
    amount: '18.50',
    fee: '0',
    have: { before: '18.50', after: '0' },
    must: [],
    open: [],
    runs: [],
    asks: 0,
    until: Date.now() + 60_000,
  });
  for (const [setAside, words] of [
    [true, null],
    [undefined, /Your wallet has \$0/],
  ] as const) {
    const plug = plugOf(
      payOf({
        now: live({ most: '0', off: null, links: true }),
        items: live([
          item({ heldBack: true, may: ['finish'], state: 'not paid', kind: 'payment', way: 'out', ...(setAside ? { setAside } : {}) }),
        ]),
        review: async () => review,
      }),
    );
    for (const face of [
      <PhoneSurePay key="p" draft={{ do: 'answer', item: 'a1' }} at={0} />,
      <GlassSurePay key="g" draft={{ do: 'answer', item: 'a1' }} />,
    ]) {
      await show(plug, face);
      await act(async () => undefined);
      if (words) expect(box.textContent).toMatch(words);
      else expect(box.textContent).not.toMatch(/Your wallet has/);
    }
  }
});
// Catches: money that was brought over for a payment, and nothing that says how to get back to it.
test.each([
  ['surepay', 'arrived', 'Go on with your payment'],
  ['pay', 'moving', 'Back to your payment'],
  ['place', 'arrived', null],
] as const)('under a move opened from %s that has %s stands the way back: %s', async (from, state, words) => {
  const plug = plugOf(undefined);
  await show(
    { ...plug, money: partial<Money>({ moves: live([partial<Move>({ id: 'm', state })]) }) },
    <ColIs.Provider value={{ lane: 'sheet', at: 2, pick: null, span: 1, rows: 34, next: null, from }}>
      <GoOnPaying id="m" at={2} />
    </ColIs.Provider>,
  );
  if (words === null) {
    expect(box.querySelector('button')).toBeNull();
    return;
  }
  await press(words);
  expect(opened).toEqual([null]);
});

// Catches: a second try of a payment that nobody has an answer for, after which the page says nothing and offers the same press again.
test.each(FACES)('a second try without an answer says so on %s', async (_face, _form, page) => {
  const stuck = item({ id: 'p7', kind: 'payment', way: 'out', who: ana, amount: '20', state: 'not there', may: ['again'] }),
    again = vi.fn<Pay['again']>(async () => ({ result: 'unanswered', item: 'p7', words: 'TEST don’t pay it a second time' }));
  await show(plugOf(payOf({ items: live([stuck]), again })), page('p7'));
  await hold('Hold to try it again');
  await vi.waitFor(() => expect(again).toHaveBeenCalledTimes(1), 5000);
  await vi.waitFor(() => expect(box.textContent).toContain('TEST don’t pay it a second time'));
});

// Catches: "Say who" for a wallet address, a code or a link in the field for a name, and an amount that is lost or asked for twice on the way (a cold walk of the beta, 1 Jan 2027).
describe('there is no wrong field', () => {
  const address = '0x52908400098527886E0F7030069857D2E4169EE7',
    went = vi.fn(),
    line = vi.fn();
  beforeEach(() => (went.mockClear(), line.mockClear()));
  const paste = (at: string, text: string): Promise<void> =>
    act(async () => {
      const field = box.querySelector<HTMLInputElement>(at)!,
        e = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { getData: () => text } });
      if (!field.dispatchEvent(e)) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
  const NAME = '[data-field="name"]';
  test.each([
    ['the phone', (asked: object) => <PhonePay asked={asked} at={0} />, () => opened.at(-1)],
    [
      'the Mac',
      (asked: object) => <GlassPay asked={asked} address={went} line={line} flows={() => undefined} />,
      () => went.mock.calls.at(-1)?.[0],
    ],
  ] as const)('an address goes on with the amount and the note, on %s', async (_face, form, led) => {
    await show(plugOf(payOf({})), form({ way: 'pay', amount: '25', note: 'Dinner' }));
    await paste(NAME, ` ${address} `);
    expect(led()).toMatchObject({ to: address, amount: '25', note: 'Dinner' });
    expect(box.querySelector<HTMLInputElement>(NAME)!.value).toBe('');
  });
  test('an address isn’t asked for money, and a repeat isn’t dropped in silence', async () => {
    const form = (asked: object) => (
      <GlassPay key={JSON.stringify(asked)} asked={asked} address={went} line={line} flows={() => undefined} />
    );
    await show(plugOf(payOf({})), form({ way: 'ask', amount: '25' }));
    await paste(NAME, address);
    expect(box.textContent).toContain('can’t be asked for money');
    await show(plugOf(payOf({})), form({ way: 'pay', amount: '25', every: 'week' }));
    await paste(NAME, address);
    expect(box.textContent).toContain('is paid once');
    expect(went).not.toHaveBeenCalled();
    await show(plugOf(payOf({})), form({ way: 'pay', amount: '26' }));
    await paste(NAME, address.slice(0, -1));
    expect(box.textContent).toContain('This one has 41');
    expect(went).not.toHaveBeenCalled();
  });
  test('their own link is the person, and a code, a link or an account goes to the line that reads it', async () => {
    const find = vi.fn(async () => null);
    await show(plugOf(payOf({ find })), <GlassPay asked={{}} address={went} line={line} flows={() => undefined} />);
    for (const text of [
      '00020101021126370009TEST5303702540550.005802TH6304ABCD',
      'https://elsewhere.test/pay/1',
      'DE89 3704 0044 0532 0130 00',
      'Pay to: A\nIBAN: B',
    ])
      await paste(NAME, text);
    expect(line.mock.calls.map(([x]) => x)).toEqual([
      '00020101021126370009TEST5303702540550.005802TH6304ABCD',
      'https://elsewhere.test/pay/1',
      'DE89 3704 0044 0532 0130 00',
      'Pay to: A\nIBAN: B',
    ]);
    // An amount is no code, however many digits it has.
    for (const sum of ['123456.00', '$1,250,000', 'IDR 1.250.000']) expect(putAs(sum)).toBe(null);
    // What something is for may say anything.
    await paste('[data-field="note"]', 'https://elsewhere.test/pay/1');
    expect(line).toHaveBeenCalledTimes(4);
    await paste(NAME, `${location.origin}/my/pay/to/test_zoe`);
    expect(box.querySelector<HTMLInputElement>(NAME)!.value).toBe('test_zoe');
    await vi.waitFor(() => expect(find).toHaveBeenCalledWith('test_zoe'));
  });
  // Catches: "Say who" under a name that is typed whole and found (a cold walk of the beta, 1 Jan 2027), and the wrong one of two that are called nearly the same.
  test.each([
    ['the phone', (asked: object) => <PhonePay asked={asked} at={0} />],
    ['the Mac', (asked: object) => <GlassPay asked={asked} address={went} line={line} flows={() => undefined} />],
  ] as const)('a whole name is who it goes to, and of two that are nearly the same they choose, on %s', async (_face, form) => {
    const zoe = { ...ana, handle: 'test_zoe' },
      known = (people: readonly (typeof ana)[]) =>
        plugOf(payOf({ people: live(people), find: async (handle) => (handle === zoe.handle ? zoe : null) }));
    const asks = { way: 'pay', amount: '25' };
    await show(known([ana]), form(asks));
    await paste(NAME, '@test_zoe');
    await vi.waitFor(() => expect(box.textContent).not.toContain('Say who'), 3000);
    expect(box.textContent).toContain('Review');
    await paste(NAME, '@test_zo');
    expect(box.textContent).toContain('Say who');
    // Somebody they know is called nearly that.
    await show(known([{ ...ana, handle: 'test_zoe_2' }]), form(asks));
    await paste(NAME, '@test_zoe');
    await vi.waitFor(() => expect(box.querySelectorAll('.pay-found button, .pay-hits button')).toHaveLength(2), 3000);
    expect(box.textContent).toContain('Say who');
  });
  // Catches: 0.5 ETH that becomes $0.50, or 500 of a cheap coin that becomes $500, because a name was written where an address is asked for.
  test.each([
    [undefined, { amount: '0.5' }],
    ['USDC', { amount: '0.5' }],
    ['ETH', {}],
  ])('a name in the field for an address is paid in dollars, and %s brings along %o', async (asset, brings) => {
    await show(plugOf(payOf({})), <People {...(asset ? { asset } : {})} amount="0.5" />);
    const to = box.querySelector<HTMLInputElement>('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(to, '@test_ana');
      to.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await press('Pay @test_ana');
    expect(opened.at(-1)).toEqual({ k: 'pay', names: ['test_ana'], ...brings });
  });
});
