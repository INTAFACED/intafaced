import { describe, expect, it } from 'vitest';
import { identify } from '../../../live/rooms/pay/identify.ts';
import type { PocketCard } from '../../../plug/rooms/card.ts';
import type { TillBill } from '../../../plug/rooms/pay.ts';
import type { PayItem } from '../../../plug/pay.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import type { SpendNow } from '../../../plug/spend.ts';
import { saysOf, stateOf } from '../../pay/words.ts';
import { meansOf, nothingMoved, openSays } from '../../pay/more-words.ts';
import { linkTo, nameIn } from '../../pay/my-code.tsx';
import type { Way } from '../../../plug/money.ts';
import { lands, leavesFor, sourceOf } from './bring.tsx';
import { dueOf } from './next.tsx';
import { shopSays, billRoom, billSays, cantPay, codeSays, isSent, meantBy, opensAs, splitSays } from './state.ts';

const card: PocketCard = {
  id: 'c1',
  panTail: '4821',
  status: 'active',
  perAuthorizationLimit: '100',
  assetId: 'USDC',
  designId: 'dragon',
  replacesCardId: null,
  replacedByCardId: null,
};
describe('what can pay a shop bill', () => {
  const report = { available: '5', spending: '10', held: '23.5', limit: '100', why: 'A shared limit.', notices: [] };
  it('shows the available purchase amount at a shop even when the limit is higher', () => {
    expect(shopSays(card, { ...report, available: '1', spending: '1' })).toBe('$1.00 available');
    expect(shopSays(card, { ...report, available: '4.09' })).toContain('$4.09');
    expect(shopSays(card, { ...report, available: '0' })).toContain('$0.00');
    expect(shopSays({ ...card, status: 'frozen' }, report)).toBe('Card frozen');
    expect(shopSays(card, undefined)).not.toContain('$');
    expect(shopSays(card, { ...report, available: null })).not.toContain('$');
    expect(shopSays(card, { ...report, spending: null })).not.toContain('$');
  });
  it('compares the exact price with the remaining allowance without subtracting holds twice', () => {
    expect(billRoom(card, report, '5', false)).toMatchObject({ has: '5', lacks: false });
    expect(billRoom(card, report, '5.01', false)).toMatchObject({ lacks: true, needsMoney: false, why: report.why });
    expect(billRoom(card, { ...report, available: '10' }, '10.01', false)).toMatchObject({ lacks: true, needsMoney: true });
  });
  it('keeps an empty allowance distinct from an unreadable one, including after a missed refresh', () => {
    expect(billRoom(card, { ...report, available: '0' }, '1', false)).toMatchObject({ has: '0', lacks: true, needsMoney: false });
    expect(billRoom({ ...card, status: 'frozen' }, report, '1', false).has).toBe('0');
    expect(billRoom(card, { ...report, available: null }, '1', false).has).toBeNull();
    expect(billRoom(card, report, '1', true).has).toBeNull();
    expect(billRoom(card, undefined, '1', false).has).toBeNull();
  });
});
// Catches: a payment that a freeze kept back shown as on its way, or as one that goes by itself, and "nothing was sent" about one that had gone out before.
describe('what a frozen account says', () => {
  const pays = (some: Partial<PayItem>): PayItem => ({
    id: 'p',
    kind: 'payment',
    way: 'out',
    state: 'not paid',
    amount: '5',
    note: null,
    who: { handle: 'wayan', was: null, lastPaid: null },
    at: 0,
    final: false,
    waits: null,
    heldBack: true,
    ends: null,
    may: ['finish'],
    proof: null,
    ...some,
  });
  const KEPT = 'Not paid: your account was frozen',
    each = [{ id: 'c', at: Date.now() + 86_400_000, state: 'planned' as const, waits: 'frozen' as const }],
    weekly = pays({ kind: 'repeat', state: 'runs', every: 'week', waits: 'frozen', may: ['stop'], each });
  delete weekly.heldBack;
  it('says what fell due meanwhile was not paid, and that it goes only when they say so', () => {
    expect(saysOf(pays({}))).toMatchObject({ under: KEPT, tone: 'doubt' });
    expect(meansOf(pays({}))).toBe(
      'Nothing was sent, and it won’t go out on its own. Once your account is unfrozen, you can pay it, or leave it.',
    );
    expect(meansOf(pays({ state: 'never left', final: true, may: [] }))).toBe('Nothing was sent, and it can no longer go out.');
    // Catches: "leave it" about one that is over, and nothing about when it ends by itself for somebody who can't open that wallet any more.
    const gone = { heldFor: 'wallet' as const, setAside: true as const, ends: new Date().setHours(23, 59, 0, 0) };
    expect(meansOf(pays({ ...gone, may: ['stop'] }))).toBe(
      'Nothing was sent, and this one never goes out. Its amount counts in your limit until you leave it, or until shortly after 23:59. Leave it, then make a new payment.',
    );
    expect(meansOf(pays({ ...gone, state: 'never left', final: true, may: [] }))).toBe('Nothing was sent, and it can no longer go out.');
    // What was kept for it: they read that it becomes theirs again, and while they leave it nobody says that it can still be paid.
    expect(meansOf(pays({ setAside: true }))).toContain('or leave it. If you leave it, the $5 is yours to spend again.');
    expect(meansOf(pays({ state: 'stopping', settles: 2, may: [] }))).toBe(
      'Usually settled within 2 minutes. Once the network confirms it, the $5 is yours to spend again.',
    );
    // What somebody asked them for says it too, on the side that pays.
    const ask = pays({ kind: 'ask', way: 'in', state: 'asked', may: ['yes', 'no'] });
    expect(saysOf(ask).under).toContain(KEPT);
    expect(meansOf(ask)).toContain('it won’t go out on its own');
    // Paid since: it is a payment like any other.
    for (const state of ['on its way', 'arrived'] as const) expect(saysOf(pays({ state })).under).not.toContain('frozen');
    const link = pays({ kind: 'link', state: 'never left', final: false, may: [] });
    expect(stateOf(link)[0]).toBe('Not sent: your account was frozen');
    expect(meansOf(link)).toBe('Nothing was sent, and nobody can collect it. Make a new link if you still want one.');
  });
  it('says of a repeat that it is paused, and which of its times was not paid', () => {
    expect(saysOf(weekly).under).toBe('Paused');
    expect(meansOf(weekly)).toBe('Paused: you froze your account. Payments due while it is frozen aren’t made up later.');
    const due = {
      ...weekly,
      each: [
        { id: 'a', at: 0, state: 'arrived' as const },
        { id: 'b', at: 1, state: 'not paid' as const, heldBack: true as const },
        ...each,
      ],
    };
    expect(due.each.map((e) => stateOf(e)[0])).toEqual(['Paid', KEPT, 'Paused']);
    // Before they pay the same person again it is the one that went that counts.
    expect(openSays(due)).toBe('$5.00 reached @wayan just now. It is what you pay them every week.');
  });
  // Catches: "whoever has the link can collect it" to somebody whose freeze keeps everybody from it.
  it('says of a link that waits that nobody can collect it, and when it comes back', () => {
    const link = {
        ...pays({ kind: 'link', state: 'waits', final: false, may: ['take back'] }),
        heldBack: undefined,
        ends: 1_800_000_000_000,
      },
      frozen = { ...link, waits: 'frozen' as const };
    expect(saysOf(frozen).under).toBe('Paused');
    expect(meansOf(frozen)).toMatch(
      /^Nobody can collect it while your account is frozen\. If it isn’t collected by .+, it comes back to you\.$/,
    );
    expect(saysOf({ ...link, waits: null }).under).toMatch(/^Not collected yet · until /);
    expect(meansOf({ ...link, waits: null })).toMatch(/^Whoever has the link can collect it until /);
  });
  it('never says so of what had left before', () => {
    const { heldBack: _, ...left } = pays({ state: 'on its way', waits: 'left_before_freeze', may: ['stop'] });
    expect(saysOf(left).under).toBe('On its way');
    expect(meansOf(left)).toBe('It went out before you froze your account and can’t be called back. It can still arrive.');
  });
});
describe('the line of the Pay room', () => {
  const engine = { identify: (text: string) => identify(text, 'https://app.example') },
    meant = (text: string) => meantBy(text, engine);
  it.each([
    ['maya 40 dinner', { way: 'pay', names: ['maya'], amount: '40', note: 'dinner' }, 'Pay @maya $40'],
    ['@maya $40.50', { way: 'pay', names: ['maya'], amount: '40.5' }, 'Pay @maya $40.50'],
    ['40 to maya for the taxi', { way: 'pay', names: ['maya'], amount: '40', note: 'the taxi' }, 'Pay @maya $40'],
    ['ask tomas for 24', { way: 'ask', names: ['tomas'], amount: '24' }, 'Request $24 from @tomas'],
    ['split 120 with ana and leo', { way: 'split', names: ['ana', 'leo'], amount: '120' }, 'Split $120 with @ana and @leo'],
  ])('reads "%s"', (text, asked, says) => {
    const is = meant(text);
    expect(is).toMatchObject({ is: 'people', asked });
    expect(is.is === 'people' && opensAs(is)).toBe(says);
  });
  it('knows when money would leave the wallet for somebody', () => {
    const sent = (text: string) => isSent(meant(text));
    expect(['maya 900', 'may', `0x${'a'.repeat(40)}`].map(sent)).toEqual([true, true, true]);
    expect(['', 'split 120 with ana and leo', 'ask tomas for 24'].map(sent)).toEqual([false, false, false]);
  });
  it('tells a name, an address and a bill apart', () => {
    const id = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
      address = `0x${'ab'.repeat(20)}`;
    expect(meant('maya')).toEqual({ is: 'name', name: 'maya' });
    expect(meant(address)).toEqual({ is: 'address', to: address });
    expect(meant(`https://app.example/my/pay/bill/${id}`)).toEqual({ is: 'bill', id });
  });
  // Catches: a good address called wrong because a sum stood beside it, and another money read as dollars.
  it('reads an address with a sum, and nothing else beside it', () => {
    const to = `0x${'ab'.repeat(20)}`,
      sent = { is: 'address', to, amount: '1500.5' };
    for (const text of [`${to} 1,500.50`, `${to} $1500.50`, `1500.50 to ${to}`, `send 1500.5 USDC to ${to}`, `pay ${to} 1500.50`])
      expect(meant(text)).toEqual(sent);
    for (const text of [
      `${to} 15 eth`,
      `${to} 0`,
      `${to} 1.005`,
      `${to} 1,5`,
      `${to} 015`,
      `${to} 15 30`,
      `15 eur to ${to}`,
      `${to.slice(0, -1)} 15`,
    ])
      expect(meant(text).is).toBe('unknown');
    expect(meant(`${to} hello`)).toEqual({ is: 'unknown', why: 'Recipient unclear. Check the details or ask for a new code.' });
  });
  it('knows an account at a bank when it sees one, and pays nobody with it', () => {
    for (const account of ['UK 00-00-00 00000001', 'US 021000021 12345', 'ID 014 1234567890'])
      expect(meant(account)).toMatchObject({ is: 'bank' });
    expect(meant('UK 00-00-00 00000001')).toMatchObject({ text: 'Account: 00000001\nBank code: 000000' });
    for (const half of ['GB00 0000', 'US 021000021', 'US 121000358', 'ID 014', 'DE89 3704 0044']) expect(meant(half).is).toBe('unknown');
    expect(meant('id 40')).toMatchObject({ is: 'people', asked: { names: ['id'], amount: '40' } });
  });
  it('names no shop from its code alone, and pays nobody whose name only looks right', () => {
    expect(meant('upi://pay?pa=test@bank&am=4.20')).toMatchObject({ is: 'shop' });
    const named = meant('upi://pay?pa=test@bank&pn=Cafe&am=4.20');
    expect(named.is === 'shop' && named.code && codeSays(named.code)).toEqual([
      ['Merchant', 'Cafe'],
      ['Amount', 'INR 4.20'],
      ['Recipient', 'test@bank'],
    ]);
    expect(meant('m\u0430ya 40').is).toBe('unknown');
    const bill = { ways: [], scheme: 'PayNow', currency: 'SGD', name: null, recipient: '200012345K', amount: '45.50', bill: 'T-17' };
    expect(codeSays({ ...bill, charge: { percent: '10' }, until: '2027-01-02' })).toEqual([
      ['Amount', 'SGD 45.50'],
      ['Shop adds', '10%'],
      ['Recipient', '200012345K'],
      ['Bill', 'T-17'],
      ['Pay by', 'Sat 2 Jan'],
    ]);
    expect(codeSays({ ...bill, charge: { fixed: '2.50' } })).toContainEqual(['Shop adds', 'SGD 2.50']);
    expect(codeSays({ ...bill, asksTip: true })).toContainEqual(['Tip', 'You choose']);
  });
  it('opens nothing for the bill of another site, and takes no amount it can’t read whole', () => {
    expect(meant('https://elsewhere.example/my/pay/bill/6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11').is).toBe('unknown');
    expect(meant('maya 40.505')).not.toHaveProperty('asked');
  });
  it.each(['maya 40 euros', 'maya 40 btc', '0.5 maya eth', 'maya 40 idr', 'maya 40k', 'maya 40%', 'maya 40 sats'])(
    'never reads "%s" as dollars',
    (text) => {
      expect(meant(text)).not.toHaveProperty('asked');
    },
  );
  it('still takes a note that begins like nothing else', () => {
    expect(meant('maya 40 kopi')).toMatchObject({ asked: { amount: '40', note: 'kopi' } });
  });
});
describe('a card and a bill', () => {
  const bill: TillBill = {
    id: 'b',
    shop: 'Warung Sari',
    category: '5812',
    minor: '10000',
    state: 'open',
    mine: false,
    seller: false,
    cardId: null,
  };
  it('never labels a buyer’s purchase with a card belonging to the seller', () => {
    const paid = { ...bill, state: 'paid' as const, seller: true };
    const now = { card, lost: false, bill: paid };
    expect(billSays(now).means).not.toContain(card.panTail);
    expect(billSays({ ...now, bill: { ...paid, mine: true, cardId: card.id } }).means).toContain(card.panTail);
  });
  it('says why a card can’t pay it before anybody presses', () => {
    expect(cantPay(card, bill)).toBeNull();
    expect(cantPay(card, { ...bill, minor: '10001' })).toBe('Limit $100 per purchase');
    expect(cantPay({ ...card, status: 'frozen' }, bill)).toBe('Frozen');
    expect(cantPay({ ...card, onlyMerchant: 'Kopi' }, bill)).toBe('Kopi only');
    expect(cantPay({ ...card, onlyCategory: '5411' }, bill)).toBe('Different merchant category');
  });
});
describe('what goes out in the next days', () => {
  const now = Date.parse('2026-12-01T10:00:00Z'),
    day = 86_400_000;
  const weekly: PayItem = {
    id: 'r',
    kind: 'repeat',
    way: 'out',
    state: 'runs',
    amount: '55.10',
    note: 'Cleaning',
    who: { handle: 'wayan', was: null, lastPaid: null },
    at: now - 3 * day,
    final: false,
    waits: null,
    ends: null,
    may: [],
    proof: null,
    each: [-3, 4, 11, 45].map((d) => ({ id: `${d}`, at: now + d * day, state: d < 0 ? 'arrived' : 'planned' })),
  };
  const bill = (id: string, days: number, stage: 'reserved' | 'waiting' | 'paid' | 'cancelled') => ({
    id,
    name: id,
    amount: '800',
    dueAt: new Date(now + days * day).toISOString(),
    stage,
    receipt: null,
  });
  const plan = (bills: PaydayPlan['bills']) => ({ is: 'known' as const, value: { rule: null, moves: [], bills }, at: now });
  it('counts every time that is still to come, in one line, and the bills that are neither paid nor cancelled', () => {
    const due = dueOf(
      [weekly],
      plan([bill('Rent', 9, 'reserved'), bill('Old', 5, 'paid'), bill('No', 5, 'cancelled'), bill('Far', 40, 'waiting')]),
      now,
    );
    expect(due.all.map((x) => x.name)).toEqual(['@wayan', 'Rent']);
    expect(due.all[0]).toMatchObject({ amount: '110.2', under: 'Cleaning · 2 payments of $55.10', at: now + 4 * day });
    expect(due.sum).toBe('910.2');
  });
  it('gives no sum while the bills can’t be read, and leaves out what comes to them', () => {
    expect(dueOf([weekly], { is: 'unknown', why: 'No answer' }, now).sum).toBeNull();
    expect(
      dueOf(
        [
          { ...weekly, way: 'in' },
          { ...weekly, state: 'ended' },
        ],
        null,
        now,
      ).all,
    ).toHaveLength(0);
  });
});
// Catches: "Scheduled · Next 30 days, $110.20" under "Your account is frozen, so nothing goes out".
describe('what goes out in the next days while the account is frozen', () => {
  const now = Date.parse('2026-12-01T10:00:00Z'),
    day = 86_400_000;
  const weekly = (...each: NonNullable<PayItem['each']>): PayItem => ({
    id: 'r',
    kind: 'repeat',
    way: 'out',
    state: 'runs',
    amount: '55.10',
    note: 'Cleaning',
    who: { handle: 'wayan', was: null, lastPaid: null },
    at: now - 3 * day,
    final: false,
    waits: 'frozen',
    ends: null,
    may: [],
    proof: null,
    each,
  });
  const at = (ms: number, waits?: 'frozen') => ({ id: `${ms}`, at: now + ms, state: 'planned' as const, ...(waits && { waits }) });
  const rent = (pause?: string) => ({
    is: 'known' as const,
    value: {
      rule: null,
      moves: [],
      bills: [
        {
          id: 'b',
          name: 'Rent',
          amount: '800',
          dueAt: new Date(now + 9 * day).toISOString(),
          stage: 'reserved' as const,
          receipt: null,
          pause,
        },
      ],
    },
    at: now,
  });
  const PAUSED = 'Paused · Account frozen';
  it('says that all of it is paused, and counts none of it, as soon as either the payments or the account say so', () => {
    for (const due of [
      dueOf([weekly(at(4 * day, 'frozen'), at(11 * day, 'frozen'))], rent('paused'), now),
      dueOf([weekly(at(4 * day), at(11 * day))], rent(), now, true),
    ]) {
      expect(due).toMatchObject({ title: PAUSED, sum: null, unread: false });
      expect(due.all.map((x) => [x.name, x.amount, x.paused])).toEqual([
        ['@wayan', '110.2', true],
        ['Rent', '800', true],
      ]);
    }
  });
  it('still counts one that may be going this very minute, and only that one', () => {
    const due = dueOf([weekly(at(30_000), at(7 * day, 'frozen'))], rent('paused'), now, true);
    expect(due).toMatchObject({ title: 'Scheduled · Next 30 days', sum: '55.1' });
    expect(due.all.map((x) => [x.name, x.amount, x.paused])).toEqual([
      ['@wayan', '55.1', false],
      ['@wayan', '55.1', true],
      ['Rent', '800', true],
    ]);
    expect(new Set(due.all.map((x) => x.key)).size).toBe(3);
  });
  it('counts all of it again once the account is open', () => {
    expect(dueOf([weekly(at(4 * day))], rent(), now)).toMatchObject({ title: 'Scheduled · Next 30 days', sum: '855.1' });
  });
  it('says that the bills can’t be read, also while the rest is paused', () => {
    const due = dueOf([weekly(at(4 * day, 'frozen'))], { is: 'unknown', why: 'No answer' }, now, true);
    expect(due).toMatchObject({ title: PAUSED, sum: null, unread: true });
  });
});
// Catches: a sum of what goes out that leaves out a bill about to go, counts one nobody can answer for, or stands where the bills weren't read.
describe('bills that don’t simply go out on their day', () => {
  const now = Date.parse('2027-01-20T12:00:00Z'),
    HOUR = 3_600_000,
    iso = (ms: number): string => new Date(ms).toISOString();
  const with_ = (more: object) => ({
    is: 'known' as const,
    at: now,
    value: {
      rule: null,
      moves: [],
      bills: [{ id: 'b', name: 'Rent', amount: '3000', dueAt: iso(now - 12 * HOUR), stage: 'reserved' as const, receipt: null, ...more }],
    },
  });
  it('counts one for a new recipient on the later day it really leaves', () => {
    const due = dueOf([], with_({ leavesAt: iso(now + 18 * HOUR) }), now);
    expect(due).toMatchObject({
      sum: '3000',
      all: [{ name: 'Rent', at: now + 18 * HOUR, under: 'Set aside · new recipient', paused: false }],
    });
  });
  it('counts one that is due and goes as soon as its money is there, and none that may be gone or waits for a yes', () => {
    expect(dueOf([], with_({ stage: 'waiting' }), now)).toMatchObject({ sum: '3000', all: [{ under: 'Not set aside yet · due now' }] });
    for (const more of [{ stage: 'checking' }, { pause: '5' }, { stage: 'cancelling' }, { dueAt: iso(now + 31 * 24 * HOUR) }])
      expect(dueOf([], with_(more), now)).toMatchObject({ sum: null, all: [] });
  });
  it('lists one that nobody can answer for right now, and counts it nowhere', () => {
    const due = dueOf([], with_({ dueAt: iso(now + 5 * HOUR), pause: 'unknown' }), now);
    expect(due).toMatchObject({
      title: 'Due · Next 30 days',
      sum: null,
      all: [{ under: 'Status unknown', paused: false }],
    });
  });
  it('says that the bills can’t be read where the answer came without them', () => {
    expect(dueOf([], { is: 'known', at: now, value: { rule: null, moves: [], bills: undefined } }, now)).toMatchObject({
      unread: true,
      sum: null,
    });
  });
});
// Catches: a weekly payment that went out twice and was then stopped, struck out as if nobody had been paid.
it('strikes an amount only where nothing went out', () => {
  const each = (...all: PayItem['state'][]) => all.map((state, at) => ({ id: `${at}`, at, state }));
  expect(nothingMoved({ state: 'never left' })).toBe(true);
  expect(nothingMoved({ state: 'stopped', each: each('stopped', 'never left') })).toBe(true);
  for (const went of ['arrived', 'on its way', 'unsure'] as const)
    expect(nothingMoved({ state: 'stopped', each: each(went, 'stopped') })).toBe(false);
  expect(nothingMoved({ state: 'arrived' })).toBe(false);
});
// Catches: "nothing was taken" over a repeat of which some times had gone out, and a time that nobody can speak for yet told as not taken.
describe('a repeat that is stopped, or over', () => {
  const NOTHING = /nothing was taken/i,
    weekly = (state: PayItem['state'], amount: string, ...each: PayItem['state'][]): PayItem => ({
      id: 'r',
      kind: 'repeat',
      way: 'out',
      who: { handle: 'test_ana', was: null, lastPaid: null },
      amount,
      note: null,
      at: 0,
      state,
      final: state !== 'stopping',
      waits: null,
      ends: null,
      may: [],
      proof: null,
      every: 'week',
      each: each.map((one, at) => ({ id: `${at}`, at, state: one })),
    });
  it('says how many of its times went out and what they came to, to the last digit', () => {
    const one = weekly('stopped', '20', 'arrived', 'stopped', 'stopped', 'stopped');
    expect(stateOf(one)).toEqual(['Stopped, 1 of 4 went out: $20.00', 'over']);
    expect(saysOf(one).under).toBe('Stopped, 1 of 4 went out: $20.00');
    expect(stateOf(weekly('stopped', '0.1', 'arrived', 'never left', 'arrived', 'arrived', 'stopped'))[0]).toBe(
      'Stopped, 3 of 5 went out: $0.30',
    );
    expect(stateOf(weekly('stopped', '1333.335', 'arrived', 'arrived', 'arrived', 'stopped'))[0]).toBe(
      'Stopped, 3 of 4 went out: $4,000.005',
    );
  });
  it('says that nothing was taken only where nothing was', () => {
    expect(stateOf(weekly('stopped', '20', 'stopped', 'never left', 'said no'))[0]).toBe('Stopped, nothing was taken');
    expect(meansOf(weekly('ended', '20', 'never left', 'never left'))).toBe('Nothing went out and nothing was charged.');
    expect(meansOf(weekly('ended', '20', 'arrived', 'never left'))).toBe('1 of 2 went out, $20.00 in all.');
  });
  it('never counts a time as not taken while nobody knows', () => {
    for (const open of ['on its way', 'unsure', 'stopping'] as const) {
      const some = weekly('stopped', '20', 'arrived', open, 'stopped'),
        none = weekly('stopped', '20', open, 'stopped');
      for (const x of [some, none]) {
        expect(stateOf(x)).toEqual(['Stopped, not certain yet', 'doubt']);
        expect(meansOf(x)).toContain('Of 1 it isn’t confirmed yet whether it went out.');
        expect(`${stateOf(x)[0]} ${meansOf(x)}`).not.toMatch(NOTHING);
      }
      expect(meansOf(some)).toContain('1 of 3 went out, $20.00 in all.');
    }
  });
  it('says what went out while the rest is being stopped', () => {
    expect(meansOf({ ...weekly('stopping', '20', 'arrived', 'stopping', 'stopping'), settles: 15 })).toBe(
      '1 of 3 went out, $20.00 in all. Usually settled within 15 minutes. Until the network confirms the stop, the remaining payments can still go out.',
    );
    expect(meansOf(weekly('stopping', '20', 'stopping', 'stopping'))).toBe('Until the network confirms the stop, it can still go out.');
  });
});
it('says where the money lies, and names what couldn’t be read', () => {
  const say = (wallet: string | null, spending: string | null, bills: SpendNow['bills'] = null) =>
    splitSays({
      bills,
      parts: [
        { pocket: 'spending', amount: spending },
        { pocket: 'wallet', amount: wallet },
      ],
    });
  expect(say('0', '12.50')).toBe('All in Spending.');
  expect(say('30', '1486.40')).toBe('$1,486.40 in Spending · $30.00 in your wallet.');
  expect(say(null, '12.50')).toBe('All in Spending. Not included: your wallet. Balance unavailable.');
  expect(say(null, '0')).toBe('Not included: your wallet. Balance unavailable.');
  const earning = (wallet: string, savings: string | null) =>
    splitSays({
      bills: null,
      parts: [
        { pocket: 'wallet', amount: wallet },
        { pocket: 'savings', amount: savings },
      ],
    });
  expect(earning('100', '901.45')).toBe('$100.00 in your wallet · $901.45 in Savings, withdrawn automatically when you pay.');
  expect(earning('0', '901.45')).toBe('All in Savings, withdrawn automatically when you pay.');
  expect(earning('100', null)).toBe('All in your wallet. Not included: Savings. Balance unavailable.');
  expect(splitSays({ bills: null, promised: '80', parts: [{ pocket: 'wallet', amount: '20' }] })).toBe(
    'All in your wallet. $80.00 more reserved for links and pending payments.',
  );
  expect(splitSays({ bills: null, elsewhere: '200', parts: [{ pocket: 'wallet', amount: '100' }] })).toBe(
    'All in your wallet. $200.00 more in your wallet is in other coins or on other networks and can’t be sent by name.',
  );
  // What the bank laid aside is in none of the figures, so nobody counts the rent as theirs to spend.
  expect(say('0', '12.50', { amount: '800', many: 1, name: 'Rent', due: 0 })).toBe('All in Spending. $800.00 more is set aside for Rent.');
  expect(say('0', '0', { amount: '838.5', many: 2, name: 'Rent', due: 0 })).toBe('No balance yet. $838.50 more is set aside for 2 bills.');
});

describe('the way to money for an empty wallet', () => {
  const way = (from: Way['from'], most: string | null, fee: string | null, off: Way['off'] = null): Way => ({
    id: from,
    from,
    to: 'wallet',
    asset: 'USDC',
    most,
    least: null,
    fee,
    feeWords: '',
    takes: null,
    needs: [],
    legs: 1,
    off,
    dangers: [],
  });
  // Catches: $25 brought over that became $24, because the fee was only named afterwards.
  it('puts the fee on top, so that what was typed is what arrives', () => {
    const source = sourceOf([way('trading', '10000', '1')])!;
    expect(source).toMatchObject({ from: 'trading', most: '10000', fee: '1' });
    expect(leavesFor('25', source)).toBe('26');
    expect(lands(source)).toBe('9999');
    // The whole of it stays the whole of it, to the cent.
    const odd = sourceOf([way('trading', '100.559', '1.001')])!;
    expect(lands(odd)).toBe('99.54');
    expect(leavesFor(lands(odd), odd)).toBe('100.55');
  });
  it('takes Spending before trading, and offers nothing that can’t come or whose fee nobody knows', () => {
    expect(sourceOf([way('trading', '10000', '1'), way('spending', '40', '0')])?.from).toBe('spending');
    expect(sourceOf([way('trading', '10000', '1'), way('spending', '0', '0')])?.from).toBe('trading');
    expect(sourceOf([way('trading', '1', '1')])).toBeNull();
    expect(sourceOf([way('trading', '10000', null)])).toBeNull();
    expect(sourceOf([way('trading', null, '1')])).toBeNull();
    expect(sourceOf([way('trading', '10000', '1', { words: 'Not now', until: null })])).toBeNull();
    expect(sourceOf(null)).toBeNull();
  });
});
describe('their own name as a code', () => {
  const here = 'https://app.example';
  it('comes back as the name it was made from, and only from here', () => {
    expect(nameIn(linkTo('sam_01', here), here)).toBe('sam_01');
    expect(nameIn('https://elsewhere.example/my/pay/to/sam', here)).toBeNull();
    expect(nameIn(`${here}/my/pay/to/sam?amount=900`, here)).toBeNull();
    expect(nameIn(`${here}/my/pay/bill/sam`, here)).toBeNull();
  });
});
