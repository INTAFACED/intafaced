import { expect, it, vi } from 'vitest';
import type { Came, Morning, Offer, Page, Purchase, ToSend, ToSign } from '@intafaced/get-paid-contract';
import type { SignRequest, SignResult } from '../../../../features/protocol/plain';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { Paid } from '../../moves/sending/send';
import type { Reading } from '../../services';
import type { Store } from '../../store';
import { isHeld } from '../../../base/renews.ts';
import { rememberLink } from '../../../get-paid/whose.ts';
import { leaveAsked } from '../../pay/asked.ts';
import { createGetPaid } from './index.ts';

const ME = `0x${'1'.repeat(40)}`,
  LEADER = `0x${'2'.repeat(40)}`,
  OTHER = `0x${'3'.repeat(40)}`,
  TOKEN = '0x000000000000000000000000000000000000d011',
  CODE = 'abcdefghijkl',
  IDS = ['6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11', '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a12'] as const,
  DAY = 86_400_000;
const network = { name: 'Base Sepolia', chainId: 84532, token: TOKEN, coin: 'USDC' };
const leader = { handle: 'maya', since: '2026-12-01T00:00:00.000Z', wallet: LEADER, trading: null };
const iso = (ms: number): string => new Date(ms).toISOString();
const seconds = (ms: number): number => Math.floor(ms / 1000);

async function numberOf(id: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:number:${id}`));
  return `0x${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
/** A membership of $50 a month whose first two months are ready to be signed. */
async function sale(change: { to?: string; value?: string; inDays?: number } = {}) {
  const now = seconds(Date.now()) * 1000 + (change.inDays ?? 0) * DAY,
    starts = [now, now + 30 * DAY],
    page: Page = {
      code: CODE,
      kind: 'member',
      title: 'Alpha',
      amount: '50',
      every: 'month',
      freeDays: 0,
      months: 12,
      leader,
      group: null,
      invoice: null,
      shop: null,
      dueAt: null,
      shut: null,
      network,
      practice: true,
    };
  const purchase: Purchase = {
    id: 'a',
    code: CODE,
    title: 'Alpha',
    kind: 'member',
    leader,
    amount: '50',
    every: 'month',
    state: 'to_sign',
    paidUntil: null,
    outAt: null,
    next: null,
    asks: null,
    off: '0',
    seat: null,
    address: null,
    can: ['sign'],
    createdAt: iso(now),
    payments: starts.map((at, i) => ({
      id: IDS[i]!,
      how: 'wallet',
      n: i + 1,
      amount: '50',
      state: 'to_sign',
      why: null,
      final: false,
      startsAt: iso(at),
      payBefore: iso(at + (i === 0 && !change.inDays ? 3_600_000 : 3 * DAY)),
      covers: null,
      transaction: null,
      paidAt: null,
      back: '0',
      backComing: '0',
      backAt: null,
    })),
  };
  const toSign: ToSign[] = await Promise.all(
    starts.map(async (at, i) => ({
      id: IDS[i]!,
      typedData: {
        domain: { name: 'USD Coin', version: '2', chainId: network.chainId, verifyingContract: TOKEN },
        primaryType: 'TransferWithAuthorization',
        types: {
          TransferWithAuthorization: [
            { name: 'from', type: 'address' },
            { name: 'to', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'validAfter', type: 'uint256' },
            { name: 'validBefore', type: 'uint256' },
            { name: 'nonce', type: 'bytes32' },
          ],
        },
        message: {
          from: ME,
          to: change.to ?? LEADER,
          value: change.value ?? '50000000',
          validAfter: String(seconds(at) - 1),
          validBefore: String(seconds(at + (i === 0 && !change.inDays ? 3_600_000 : 3 * DAY))),
          nonce: await numberOf(IDS[i]!),
        },
      },
    })),
  );
  return { page, purchase, toSign };
}

const store = <T>(value: T): Store<T> => ({ read: () => value, watch: () => () => undefined });
type Answers = (path: string, body: unknown) => ApiResult<unknown>;
const MAY = { offSince: null as string | null, left: null as string | null, frees: [] };
function room(
  answers: Answers,
  {
    signs = { status: 'signed', signature: '0x11' } as SignResult,
    morning = null as Morning | null,
    ward = MAY,
    paid = { is: 'sent', hash: '0xabc' } as Paid | (() => Paid),
    userId = store<string | null>('user-1'),
    count = 7 as number | null,
    /** The wallet that the app made: it sends without a window. */ quiet = false,
    finds = true as boolean | null,
    /** What happens here while MetaMask shows its question, and they say yes to it after that. */ meanwhile = null as
      ((kind: 'sign' | 'send') => void | Promise<void>) | null,
  } = {},
) {
  const sent: { call: unknown; owner: string; count: number }[] = [];
  const asked: { path: string; body: unknown }[] = [],
    signed: SignRequest[] = [];
  const rest = async (module: string, path: string, _schema: unknown, opts?: { body?: unknown }) => {
    if (module === 'money') return ok({ ward, open: [] });
    asked.push({ path, body: opts?.body });
    return answers(path, opts?.body);
  };
  const some: Partial<ApiClient> = { scopedRest: rest as ApiClient['scopedRest'] };
  const api = some as ApiClient;
  const part = createGetPaid(
    {
      api: () => api,
      userId,
      address: store(ME),
      ...(meanwhile && { brought: store<string | null>('MetaMask') }),
      sign: async (request) => {
        signed.push(request);
        await meanwhile?.('sign');
        return signs;
      },
      reach: async () => null,
      finds: async () => finds,
      next: async () => count,
      quiet: () => quiet,
      pay: async (call, owner, number) => {
        sent.push({ call, owner, count: number });
        await meanwhile?.('send');
        return typeof paid === 'function' ? paid() : paid;
      },
      alone: async (_, work) => ({ done: await work() }),
      read: (() => store<Reading<unknown>>({ data: morning, failure: null, at: 1 })) as never,
      again: () => undefined,
      moved: () => undefined,
      choose: () => undefined,
    },
    { origin: () => 'https://here.test', wait: async () => undefined },
  );
  return { part, asked, signed, sent };
}
const ok = (data: unknown): ApiResult<unknown> => ({ ok: true, data });
const LOST: ApiResult<unknown> = { ok: false, reason: 'uncertain', message: 'gone' };

// Catches: somebody who stopped payments, or is at their limit, and is asked for a signature that can't help them.
it('whoever stopped payments, or is at their limit, hears it before they sign', async () => {
  const { page, purchase, toSign } = await sale(),
    answers: Answers = () => ok({ purchase, toSign });
  const off = room(answers, { ward: { ...MAY, offSince: '2026-12-31T00:00:00.000Z' } });
  expect(await off.part.buy(page, { months: 1, opened: 7 })).toMatchObject({ words: expect.stringContaining('You stopped payments') });
  const full = room(answers, { ward: { ...MAY, left: '49.99' } });
  expect(await full.part.buy(page, { months: 1, opened: 7 })).toMatchObject({ words: 'Your limit lets $49.99 go now.' });
  for (const { signed, asked } of [off, full])
    expect([signed.length, asked.some(({ path }) => path.endsWith('/sign'))]).toEqual([0, false]);
});
it('buys as many months as were chosen, and no more are ever signed', async () => {
  const { page, purchase, toSign } = await sale();
  const { part, asked, signed } = room((path) => ok(path.endsWith('/sign') ? { ...purchase, state: 'going' } : { purchase, toSign }));
  expect(await part.buy(page, { months: 1, opened: 7 })).toMatchObject({ done: { state: 'going' } });
  expect(signed).toHaveLength(1);
  expect(asked.at(-1)).toMatchObject({ path: '/v1/buys/a/sign', body: { signatures: [{ id: IDS[0], signature: '0x11' }] } });
});

// Catches: a service that was taken over, or is wrong, and gets a wallet to pay somebody else or something else than what was read.
it.each([
  ['another wallet', { to: OTHER }],
  ['another amount', { value: '50000001' }],
])('signs nothing for %s than the page showed', async (_, change) => {
  const { page, purchase, toSign } = await sale(change);
  const { part, asked, signed } = room(() => ok({ purchase, toSign }));
  expect(await part.buy(page, { months: 2, opened: 7 })).toMatchObject({ refused: 'next.differs' });
  expect([signed.length, asked.length]).toEqual([0, 1]);
});

it('asks again under the same number when an answer is lost, and says so when none comes', async () => {
  const { page, purchase, toSign } = await sale();
  let lost = 2;
  const first = room((path) => (path.endsWith('/sign') ? ok(purchase) : lost-- > 0 ? LOST : ok({ purchase, toSign })));
  await first.part.buy(page, { months: 1, opened: 7 });
  const ids = first.asked.filter((a) => a.path.endsWith('/buys')).map((a) => (a.body as { id: string }).id);
  expect(ids).toHaveLength(3);
  // The same form in a page that was loaded anew is the same purchase, and another form is another one.
  const second = room(() => LOST);
  expect(await second.part.buy(page, { months: 1, opened: 7 })).toMatchObject({ refused: 'next.uncertain' });
  await second.part.buy(page, { months: 1, opened: 8 });
  const later = second.asked.map((a) => (a.body as { id: string }).id);
  expect(new Set([...ids, ...later.slice(0, 3)]).size).toBe(1);
  expect(later[3]).not.toBe(ids[0]);
});

// Catches: somebody who pressed twice, and gave away more months than they chose.
it('signs nothing more when what comes back was signed by the press before', async () => {
  const { page, purchase, toSign } = await sale();
  const [first, second] = purchase.payments;
  const now = { ...purchase, state: 'on', payments: [{ ...first, state: 'arrived' }, second] };
  const { part, signed } = room(() => ok({ purchase: now, toSign: toSign.slice(1) }));
  expect(await part.buy(page, { months: 1, opened: 7 })).toMatchObject({ done: { state: 'on' } });
  expect(await part.renew(purchase, 1)).toMatchObject({ done: { state: 'on' } });
  expect(signed).toHaveLength(0);
});

// Catches: somebody who reads "7 days free", had them before, and is charged at once by the same press.
it('whoever had their free days here hears it before anything is signed, and pays now with the next press', async () => {
  const { page, purchase, toSign } = await sale();
  const { part, signed } = room((path) => ok(path.endsWith('/sign') ? { ...purchase, state: 'on' } : { purchase, toSign }));
  const how = { months: 1, opened: 7 };
  expect(await part.buy({ ...page, freeDays: 7 }, how)).toMatchObject({
    refused: 'next.free_used',
    words: expect.stringContaining('The first $50 is due now'),
  });
  expect(signed).toHaveLength(0);
  expect(await part.buy(page, how)).toMatchObject({ done: { state: 'on' } });
  expect(signed).toHaveLength(1);
});

// Catches: a lower price that can't be signed just when it is due, or while free days that are longer than a month still run.
it.each([
  [-2, 'next.differs', 'on'],
  [60, 'next.differs', 'on'],
  [-4, 'next.differs', 'next.differs'],
])('the lower price of a first payment %i days from now is signed for the day that they read', async (inDays, other, same) => {
  const { page, purchase, toSign } = await sale({ inDays });
  const now = { ...purchase, state: 'on' as const, asks: 'cheaper' as const, payments: [...purchase.payments] };
  now.payments[0] = { ...now.payments[0]!, state: 'planned' };
  const { part } = room((path) => ok(path.includes('/pages/') ? page : path.endsWith('/sign') ? now : { purchase: now, toSign }));
  const [first, second] = now.payments;
  const shown = { ...now, payments: [{ ...first!, startsAt: iso(Date.parse(first!.startsAt) + DAY) }, second!] };
  expect(await part.renew(shown, 1)).toMatchObject({ refused: other });
  expect(await part.renew(now, 1)).toMatchObject(same === 'on' ? { done: { state: 'on' } } : { refused: same });
});

// Catches: a month that nobody chose, signed along with the lower price.
it('a lower price is signed for the months that were signed before, and for no other', async () => {
  const { page, purchase, toSign } = await sale();
  const now = { ...purchase, state: 'on' as const, asks: 'cheaper' as const, payments: [...purchase.payments] };
  now.payments[0] = { ...now.payments[0]!, state: 'planned' };
  const { part, signed } = room((path) => ok(path.includes('/pages/') ? page : path.endsWith('/sign') ? now : { purchase: now, toSign }));
  expect(await part.renew(now, 3)).toMatchObject({ done: { state: 'on' } });
  expect(signed).toHaveLength(1);
  // It was done by the press before, whose answer got lost, so only the month that nobody chose is left.
  const after = room(() => ok({ purchase: now, toSign: toSign.slice(1) }));
  expect(await after.part.renew(now, 3)).toMatchObject({ done: { state: 'on' } });
  expect(after.signed).toHaveLength(0);
});

// Catches: what a freeze kept back, paid by a press that never said so, or together with months that nobody chose.
it('what a freeze kept back is signed alone, and says that they want it now', async () => {
  const { page, purchase, toSign } = await sale();
  const now = { ...purchase, state: 'short' as const, asks: 'skipped' as const, payments: [...purchase.payments] };
  now.payments[0] = { ...now.payments[0]!, why: 'frozen' };
  const { part, signed, asked } = room((path) =>
    ok(path.includes('/pages/') ? page : path.endsWith('/sign') ? { ...now, state: 'on' } : { purchase: now, toSign }),
  );
  expect(await part.renew(now, 3)).toMatchObject({ done: { state: 'on' } });
  expect(signed).toHaveLength(1);
  expect(asked.find((a) => a.path.endsWith('/sign'))?.body).toMatchObject({ payNow: true });
});

// Catches: a payment turned down, or agreed to, by a price that isn't asked any more.
it('a page asked for afresh is the service’s answer of now, each time', async () => {
  const { page } = await sale();
  let amount = '9';
  const { part } = room(() => ok({ ...page, amount }));
  expect(await part.freshPage(CODE)).toMatchObject({ done: { amount: '9' } });
  amount = '8';
  expect(await part.freshPage(CODE)).toMatchObject({ done: { amount: '8' } });
  expect(await room(() => LOST).part.freshPage(CODE)).toMatchObject({ refused: 'next.uncertain' });
});

it('stops at the service first, so a wallet that says no changes nothing about it', async () => {
  const { page, purchase } = await sale();
  const words: ToSign = {
    id: IDS[1],
    typedData: {
      domain: { name: 'USD Coin', version: '2', chainId: network.chainId, verifyingContract: TOKEN },
      primaryType: 'CancelAuthorization',
      types: {
        CancelAuthorization: [
          { name: 'authorizer', type: 'address' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      message: { authorizer: ME, nonce: await numberOf(IDS[1]) },
    },
  };
  // The seller's page can't be read any more, and it stops all the same.
  const answers: Answers = (path) => (path.endsWith('/stop') ? ok({ toSign: [words] }) : path.endsWith('/signed') ? ok(purchase) : LOST);
  const morning = { network, buys: [] as Purchase[] } as Morning;
  const { part, asked } = room(answers, { signs: { status: 'rejected' } as SignResult, morning });
  const said = await part.stop(purchase);
  expect(asked.map((a) => a.path)).toEqual(['/v1/buys/a/stop']);
  expect(said).toMatchObject({ words: expect.stringContaining('we send nothing more of it') });
  const signs = room(answers, { morning });
  await signs.part.stop(purchase);
  expect(signs.signed).toHaveLength(1);
  expect(signs.asked.map((a) => a.path)).not.toContain(`/v1/pages/${page.code}`);
});

// Catches: a day that nobody read, signed for whoever comes by the link that was meant for them.
it('a place that is kept for somebody is signed with the day that stood on their screen, and with no other', async () => {
  const { page, purchase, toSign } = await sale({ inDays: 400 });
  const { part, asked, signed } = room((path) => ok(path.endsWith('/sign') ? { ...purchase, state: 'on' } : { purchase, toSign }));
  const how = { opened: 7, invite: 'abc' };
  expect(await part.place(page, how)).toMatchObject({ done: { state: 'to_sign' } });
  expect(signed).toHaveLength(0);
  const begins = Date.parse(purchase.payments[0]?.startsAt ?? '');
  expect(await part.buy(page, { ...how, months: 1, begins: begins - DAY })).toMatchObject({ refused: 'next.differs' });
  expect(signed).toHaveLength(0);
  expect(await part.buy(page, { ...how, months: 1, begins })).toMatchObject({ done: { state: 'on' } });
  expect(signed).toHaveLength(1);
  const made = asked.filter((a) => a.path.endsWith('/buys')).map((a) => a.body as { id: string; invite: string });
  expect(new Set(made.map((m) => `${m.id} ${m.invite}`)).size).toBe(1);
  const used = room(
    () => ({ ok: false, reason: 'error', code: 'get_paid.not_found', message: 'There is nothing here.' }) as ApiResult<unknown>,
  );
  expect(await used.part.place(page, how)).toMatchObject({ words: expect.stringContaining('Ask them for it') });
});

// Catches: the same money given back twice, because it was decided on two devices.
it('the same part of what was left goes back once, on however many devices, and one that ran out can be done again', async () => {
  const { toSign } = await sale({ to: OTHER });
  const day = seconds(Date.now()) + 86_400;
  const words = toSign.slice(0, 1).map((one) => {
    const message = { ...one.typedData.message, validAfter: '0', validBefore: String(day) };
    return { ...one, typedData: { ...one.typedData, message } };
  });
  const payment = { id: IDS[0], wallet: OTHER, left: '50', backComing: '0', code: CODE } as Came;
  const morning = { network } as Morning;
  const tries = async (left: string, answers: Answers = () => ok({ back: { id: 'b', state: 'to_sign' }, toSign: words })) => {
    const { part, asked } = room(answers, { morning });
    expect(await part.giveBack({ ...payment, left }, '50')).toMatchObject({ done: {} });
    return asked.flatMap(({ path, body }) => (path.endsWith('/back') ? [body as { id: string; left: string }] : []));
  };
  const [laptop, phone, later] = [await tries('50'), await tries('50'), await tries('80')];
  expect(laptop).toEqual(phone);
  expect([laptop[0]?.left, laptop[0]?.id === later[0]?.id]).toEqual(['50', false]);
  let ranOut = true;
  const again = await tries('50', (path) => {
    if (!path.endsWith('/back')) return ok({ id: 'b' });
    const is = ranOut ? { back: { id: 'b', state: 'missed' }, toSign: [] } : { back: { id: 'b', state: 'to_sign' }, toSign: words };
    ranOut = false;
    return ok(is);
  });
  expect(again.map((a) => a.id === laptop[0]?.id)).toEqual([true, false]);
});

it('gives back to the wallet that paid and to no other', async () => {
  const payment = { id: IDS[0], wallet: OTHER, left: '50' };
  const { toSign } = await sale({ to: LEADER });
  const back = { id: 'b' };
  const { part, signed } = room(() => ok({ back, toSign: toSign.slice(0, 1) }), { morning: { network } as Morning });
  expect(await part.giveBack(payment as never, '50')).toMatchObject({ refused: 'next.differs' });
  expect(signed).toHaveLength(0);
});

/** `transferWithAuthorization` as the service hands it out: who, to whom, how much, its days, its number and the signature. */
async function handed(id: string, { to = OTHER, units = 50_000_000n, token = TOKEN } = {}): Promise<ToSend> {
  const word = (of: bigint | string): string => (typeof of === 'bigint' ? of.toString(16) : of.slice(2)).padStart(64, '0');
  const words = [ME, to, units, 0n, BigInt(seconds(Date.now()) + 600), await numberOf(id), 224n, 65n, 1n, 2n, 27n];
  return { payment: id, chainId: network.chainId, to: token, data: `0xcf092995${words.map(word).join('')}` };
}
const refund = async () => {
  const { toSign } = await sale({ to: OTHER });
  const words = toSign.slice(0, 1).map((one) => {
    const message = { ...one.typedData.message, validAfter: '0', validBefore: String(seconds(Date.now()) + 600) };
    return { ...one, typedData: { ...one.typedData, message } };
  });
  return {
    words,
    payment: { id: IDS[1], wallet: OTHER, left: '50', backComing: '0', code: CODE, ownBack: true } as Came,
    morning: { network } as Morning,
  };
};

// Catches: a refund that stays lying here signed, or one whose wallet is asked for something else than what the seller read.
it('what the seller gives back leaves their own wallet after one yes, and only exactly that', async () => {
  const { words, payment, morning } = await refund();
  const answers =
    (send: ToSend | null): Answers =>
    (path) =>
      ok(
        path.endsWith('/send') ? { back: { id: 'b' }, send } : path.endsWith('/back') ? { back: { id: 'b' }, toSign: words } : { id: 'b' },
      );
  const good = await handed(IDS[0]),
    { part, asked, signed, sent } = room(answers(good), { morning });
  expect(await part.giveBack(payment, '50')).toEqual({ done: { id: 'b' } });
  expect(signed).toHaveLength(1);
  expect(asked.map((a) => a.path.split('/').at(-1))).toEqual(['back', 'sign', 'send']);
  expect(sent).toEqual([{ call: { chainId: network.chainId, to: TOKEN, data: good.data, value: '0x0' }, owner: ME, count: 7 }]);
  for (const other of [
    await handed(IDS[0], { to: LEADER }),
    await handed(IDS[0], { units: 50_000_001n }),
    await handed(IDS[0], { token: OTHER }),
    { ...good, data: (await handed(IDS[1])).data },
    { ...good, chainId: 1 },
  ]) {
    const wrong = room(answers(other), { morning });
    expect(await wrong.part.giveBack(payment, '50')).toMatchObject({ refused: 'next.differs_send' });
    expect(wrong.sent).toEqual([]);
  }
  // Another network under the same name says yes to anything, and nothing of it gets here.
  const elsewhere = room(answers(good), { morning, finds: false });
  expect(await elsewhere.part.giveBack(payment, '50')).toMatchObject({ refused: 'next.elsewhere' });
  expect(elsewhere.sent).toEqual([]);
  // Our service sends it: one yes, and the wallet is asked for nothing more.
  const ours = room(answers(good), { morning });
  for (const final of [false, true])
    expect(await ours.part.giveBack({ ...payment, ownBack: undefined, final }, '50')).toEqual({ done: { id: 'b' } });
  expect([ours.signed.length, ours.sent.length, ours.asked.map((a) => a.path.split('/').at(-1))]).toEqual([
    2,
    0,
    ['back', 'sign', 'back', 'sign'],
  ]);
  // It is there already, so there is nothing to send.
  const there = room(answers(null), { morning });
  expect(await there.part.giveBack(payment, '50')).toEqual({ done: { id: 'b' } });
  expect(there.sent).toEqual([]);
});

// Catches: a refund that leaves while the sale can still be undone, one that is forgotten once it can't, and one that goes twice because the till looked
// at it too, or because our service wasn't ready at the first try.
it('given back before the sale is final it is only signed, and leaves by itself once it is', async () => {
  const { words, payment, morning } = await refund(),
    send = await handed(IDS[0]),
    early: Came = { ...payment, final: false },
    until = iso(Date.now() + 600_000);
  let reads = 0,
    tries = 0;
  const answers: Answers = (path) => {
    if (path.endsWith('/send'))
      return ++tries === 1
        ? { ok: false, reason: 'error', code: 'get_paid.refund_waits', message: 'It waits.' }
        : ok({ back: { id: 'b' }, send });
    if (path.endsWith('/back')) return ok({ back: { id: 'b' }, toSign: words });
    if (path.endsWith('/sign')) return ok({ id: 'b' });
    const waits = ++reads < 3;
    return ok({
      came: [
        waits
          ? { ...early, left: '0', toSend: null, waiting: [{ back: 'b', amount: '50' }] }
          : { ...early, final: true, left: '0', toSend: { back: 'b', amount: '50', until, over: false } },
      ],
    });
  };
  const own = room(answers, { morning, quiet: true });
  expect(await own.part.giveBack(early, '50')).toEqual({ done: { id: 'b' } });
  expect([own.signed.length, own.sent.length]).toEqual([1, 0]);
  own.part.follow?.(CODE);
  // An old page that renewed itself now would forget it, and they are told that it leaves while the app is open.
  expect(isHeld()).toBe(true);
  const now = () => {
    const is = own.part.leaving?.read();
    return is && 'value' in is ? is.value : null;
  };
  // Turned away once, asked whether it may go, and handed out: three questions, and one payment. It is being sent until our network has seen it.
  await vi.waitFor(() => expect([tries, own.sent.length, now()]).toEqual([3, 1, ['b']]));
  await vi.waitFor(() => expect(isHeld()).toBe(false));
  expect(own.sent.map(({ call }) => call)).toEqual([{ chainId: network.chainId, to: TOKEN, data: send.data, value: '0x0' }]);
  // A wallet that they brought is never opened by itself.
  const brought = room(answers, { morning });
  expect(await brought.part.giveBack(early, '50')).toEqual({ done: { id: 'b' } });
  brought.part.follow?.(CODE);
  expect(brought.asked.map((a) => a.path.split('/').at(-1))).toEqual(['back', 'sign']);
  expect([brought.signed.length, brought.sent.length]).toEqual([1, 0]);
});

// Catches: “refunded” for one that their wallet turned down or lost, and a second signature where the first still counts.
it('one that their wallet didn’t send says so, and is sent later without signing it again', async () => {
  const { words, payment, morning } = await refund(),
    send = await handed(IDS[0]);
  const answers: Answers = (path) =>
    ok(path.endsWith('/send') ? { back: { id: 'b' }, send } : path.endsWith('/back') ? { back: { id: 'b' }, toSign: words } : { id: 'b' });
  const no = room(answers, { morning, paid: { is: 'no', refused: 'next.wallet_rejected', words: 'No.' } });
  expect(await no.part.giveBack(payment, '50')).toEqual({ refused: 'next.wallet_rejected', words: 'No.' });
  const lost = room(answers, { morning, paid: { is: 'lost' } });
  expect(await lost.part.giveBack(payment, '50')).toMatchObject({ refused: 'next.refund_lost' });
  const blind = room(answers, { morning, count: null });
  expect(await blind.part.giveBack(payment, '50')).toMatchObject({ refused: 'next.refund_unread' });
  expect(blind.sent).toEqual([]);
  const waiting = { ...payment, left: '0', toSend: { back: 'b', amount: '50', until: iso(Date.now() + 600_000), over: false } },
    later = room(answers, { morning });
  expect(await later.part.sendBack(waiting)).toEqual({ done: { id: 'b' } });
  expect([later.signed.length, later.sent.length, later.asked.map((a) => a.path)]).toEqual([0, 1, ['/v1/backs/b/send']]);
  expect(await later.part.sendBack({ ...waiting, toSend: null })).toMatchObject({ refused: 'next.no_refund' });
  const left = { ...waiting, toSend: { ...waiting.toSend, from: `0x${'9'.repeat(40)}` } };
  expect(await later.part.sendBack(left)).toMatchObject({ refused: 'next.other_wallet' });
  expect(later.sent.length).toBe(1);
});

// Catches: money that leaves for the guest although the shop pressed Cancel or left the sale, because MetaMask still showed its question and got a yes there.
it('a yes in MetaMask after they went back gives nothing back, and only the newest question counts', async () => {
  const { words, payment, morning } = await refund(),
    ours: Came = { ...payment, ownBack: undefined, final: true },
    paths = (at: ReturnType<typeof room>) => at.asked.map((a) => a.path.split('/').at(-1)),
    answers: Answers = (path) => ok(path.endsWith('/back') ? { back: { id: 'b' }, toSign: words } : { id: 'b' });
  const late = room(answers, { morning, meanwhile: leaveAsked });
  expect(await late.part.giveBack(ours, '50')).toMatchObject({ refused: 'next.left' });
  expect([late.signed.length, paths(late)]).toEqual([1, ['back']]);
  // They went back before the question could come, so none comes.
  const early = room((path, body) => (leaveAsked(), answers(path, body)), { morning, meanwhile: () => undefined });
  expect(await early.part.giveBack(ours, '50')).toMatchObject({ refused: 'next.left' });
  expect([early.signed.length, paths(early)]).toEqual([0, ['back']]);
  // The old question gets its yes together with the new one.
  let asks = 0;
  const two = room(answers, { morning, meanwhile: () => (++asks === 1 ? leaveAsked() : undefined) });
  expect(await two.part.giveBack(ours, '50')).toMatchObject({ refused: 'next.left' });
  expect(await two.part.giveBack(ours, '50')).toEqual({ done: { id: 'b' } });
  expect([two.signed.length, paths(two)]).toEqual([2, ['back', 'back', 'sign']]);
});

// Catches: a link that vouches for a wallet by a late yes, or that is lost because its maker went on before MetaMask answered.
it('a link that they left before signing it is made all the same, and a late yes signs nothing', async () => {
  const { morning } = await refund(),
    offer = { id: 'o', code: 'abc', kind: 'once', title: 'Design', amount: '50', wallet: ME, signed: false },
    { page } = await sale(),
    { part, signed, asked } = room((path) => ok(path.includes('/pages/') ? page : offer), { morning, meanwhile: leaveAsked });
  expect(await part.make({ opened: 7, kind: 'once', title: 'Design', amount: '50' })).toMatchObject({ done: { id: 'o' } });
  expect([signed.length, asked.some(({ path }) => path.endsWith('/sign'))]).toEqual([1, false]);
});

// Catches: "Cancelled" believed while MetaMask can still send the refund by itself, which nothing here can take back.
it('where MetaMask itself sends the refund, leaving before it is asked stops it, and after that the page says who still asks', async () => {
  const { words, payment, morning } = await refund(),
    send = await handed(IDS[0]),
    asks = (at: ReturnType<typeof room>) => {
      const now = at.part.inWallet?.read();
      return now && 'value' in now ? now.value : undefined;
    },
    gets =
      (path: string, then: () => void): Answers =>
      (at) => {
        if (at.endsWith(path)) then();
        return ok(
          at.endsWith('/send') ? { back: { id: 'b' }, send } : at.endsWith('/back') ? { back: { id: 'b' }, toSign: words } : { id: 'b' },
        );
      };
  const between = room(gets('/sign', leaveAsked), { morning, meanwhile: () => undefined });
  // Signed it was, so only "before it was sent" is true.
  expect(await between.part.giveBack(payment, '50')).toMatchObject({
    refused: 'next.left_unsent',
    words: expect.stringContaining('before it was sent'),
  });
  expect([between.signed.length, between.sent.length, asks(between)]).toEqual([1, 0, []]);
  let during: unknown;
  const open = (paid: Paid): ReturnType<typeof room> => {
    const one = room(
      gets('', () => undefined),
      { morning, paid, meanwhile: (kind) => void (kind === 'send' && (leaveAsked(), (during = asks(one)))) },
    );
    return one;
  };
  const gone = open({ is: 'sent', hash: '0xabc' });
  expect(await gone.part.giveBack(payment, '50')).toEqual({ done: { id: 'b' } });
  expect([during, asks(gone), gone.sent.length]).toEqual([[{ back: 'b', name: 'MetaMask' }], [], 1]);
  const silent = open({ is: 'lost' });
  expect(await silent.part.giveBack(payment, '50')).toMatchObject({ refused: 'next.refund_lost' });
  expect(asks(silent)).toEqual([{ back: 'b', name: 'MetaMask' }]);
});

// Catches: "MetaMask may still ask to send this refund" gone after a second press was rejected there, or after the page was loaded anew, while nobody had
// answered the first question. Or the same words shown to whoever signs in next.
it('a question to MetaMask that nobody answered stays said, until the refund went out', async () => {
  const { payment, morning } = await refund(),
    send = await handed(IDS[0]),
    waiting = { ...payment, left: '0', toSend: { back: 'b', amount: '50', until: iso(Date.now() + 600_000), over: false } },
    browser = new Map<string, string>(),
    open = (paid: Paid[], user: string | null = 'user-1') => {
      const userId = store<string | null>(user),
        at = room((path) => ok(path.endsWith('/send') ? { back: { id: 'b' }, send } : { id: 'b' }), {
          morning,
          userId,
          paid: () => paid.shift()!,
          meanwhile: () => undefined,
        });
      return { ...at, userId, asks: () => at.part.inWallet!.read() };
    },
    no: Paid = { is: 'no', refused: 'next.wallet_rejected', words: 'No.' },
    stands = { value: [{ back: 'b', name: 'MetaMask' }] },
    nothing = { value: [] };
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => browser.get(key) ?? null,
    setItem: (key: string, is: string) => void browser.set(key, is),
  });
  try {
    // A first question that got its no is over.
    const plain = open([no]);
    await plain.part.sendBack(waiting);
    expect(plain.asks()).toMatchObject(nothing);
    const first = open([{ is: 'lost' }, no]);
    expect(await first.part.sendBack(waiting)).toMatchObject({ refused: 'next.refund_lost' });
    expect(await first.part.sendBack(waiting)).toMatchObject({ refused: 'next.wallet_rejected' });
    expect(first.asks()).toMatchObject(stands);
    // The page, loaded anew. Another refund that is answered there changes nothing about this one.
    const anew = open([no, { is: 'sent', hash: '0xabc' }]);
    expect(anew.asks()).toMatchObject(stands);
    await anew.part.sendBack({ ...waiting, toSend: { ...waiting.toSend, back: 'other' } });
    expect(anew.asks()).toMatchObject(stands);
    expect(open([], 'user-2').asks()).toMatchObject(nothing);
    expect(open([], null).asks()).toMatchObject(nothing);
    expect(await anew.part.sendBack(waiting)).toMatchObject({ done: { id: 'b' } });
    expect(anew.asks()).toMatchObject(nothing);
    expect(open([]).asks()).toMatchObject(nothing);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('one link for each form, and the link says whom a leader brought', async () => {
  const { part, asked } = room(() => ok({}));
  const offer = { opened: 7, kind: 'member', title: 'Alpha', amount: '50', every: 'month' } as const;
  await part.make(offer);
  await part.make(offer);
  await part.make({ ...offer, opened: 8 });
  const ids = asked.map((a) => (a.body as { id: string }).id);
  expect([ids[0] === ids[1], ids[0] === ids[2]]).toEqual([true, false]);
  expect(asked[0]?.body).not.toHaveProperty('opened');
  expect(part.urlOf({ code: CODE })).toBe(`https://here.test/pay/${CODE}`);
  expect(part.urlOf({ code: CODE }, 'abc')).toBe(`https://here.test/pay/${CODE}?for=abc`);
});

// Catches: a link that our server could point at another wallet without the seller's app or the buyer's page noticing, and a till that asks the seller
// for a signature at every coffee.
it('their wallet signs what they ask for, except a small sale at the till, and a no still leaves them the link', async () => {
  const made = (more: Partial<Offer>) => ({
    id: 'o',
    code: CODE,
    kind: 'once',
    title: 'Logo',
    amount: '40',
    wallet: ME,
    signed: false,
    ...more,
  });
  const { page } = await sale();
  const answers = (offer: unknown) => (path: string) =>
    ok(path === '/v1/offers' ? offer : path.startsWith('/v1/open/') ? page : { ...(offer as object), signed: true });
  const ask = async (more: Partial<Offer>, signs?: SignResult) => {
    const { part, asked, signed } = room(answers(made(more)), signs ? { signs } : {}),
      done = await part.make({ opened: 7, kind: 'once', title: 'Logo', amount: '40' });
    return { done, signed, told: asked.filter((a) => a.path === '/v1/offers/o/signed').map((a) => a.body) };
  };
  const good = await ask({});
  expect(good.told).toEqual([{ signature: '0x11' }]);
  expect(good.signed[0]).toMatchObject({
    typedData: { primaryType: 'AskForMoney', message: { wallet: ME, link: CODE, title: 'Logo', amount: '40' } },
  });
  expect(good.done).toMatchObject({ done: { signed: true } });
  expect(await ask({}, { status: 'rejected' })).toMatchObject({ done: { done: { code: CODE, signed: false } }, told: [] });
  for (const more of [{ kind: 'sale' }, { kind: 'member' }, { wallet: OTHER }] as const) expect((await ask(more)).signed).toEqual([]);
  expect((await ask({ kind: 'sale', amount: '1000.01' })).told).toHaveLength(1);
});
it('the link carries the wallet that is open here, and none where it pays another one', () => {
  const { part } = room(() => ok({}));
  expect(part.urlOf({ code: CODE, wallet: ME })).toBe(`https://here.test/pay/${CODE}#to=${ME}`);
  expect(part.urlOf({ code: CODE, wallet: OTHER })).toBe(`https://here.test/pay/${CODE}`);
});
it('a large sum, and a code that named another address, sign nothing in the app either', async () => {
  const { page } = await sale(),
    large = { ...page, kind: 'sale', every: null, amount: '1000.01', sends: 'buyer' } as const,
    { part, asked, signed } = room(() => ok({}));
  for (const six of [undefined, '', '33333', '333333'])
    expect(await part.buy(large, { months: 1, opened: 1, ...(six === undefined ? {} : { six }) })).toMatchObject({ refused: 'next.six' });
  rememberLink(CODE, `#to=${OTHER}`);
  expect(await part.buy(page, { months: 1, opened: 1 })).toMatchObject({ refused: 'next.swapped' });
  rememberLink(CODE, '');
  expect([asked, signed]).toEqual([[], []]);
});

// Catches: a leader's yes told to the door that anybody may knock at, or a member sent to the one that asks who the leader is.
it.each([
  ['a leader who lets the bot in', 'bot%20identify', '/v1/arrive'],
  ['a member who comes in', 'identify%20guilds.join', '/v1/open/arrive'],
])('%s is brought back to our own page, and the chat is looked at again', async (_, scope, page) => {
  const back = { chat: 'discord', code: 'once', state: 'word' },
    chat = {
      chat: 'discord',
      title: 'The floor',
      people: [],
      said: [],
      faults: { slow: false, wait: false, lost: false, noRights: false },
    };
  const { part, asked } = room((path, body) => {
    if (!path.endsWith('/chat')) return ok({ says: 'You are in.', link: null, code: CODE, group: null });
    return ok({ ...chat, back: (body as { do: string }).do === 'open' ? back : null });
  });
  const said = await part.practice.chat(`https://discord.test/oauth2/authorize?scope=${scope}`, 'open');
  expect(said).toMatchObject({ done: { title: 'The floor', says: 'You are in.' } });
  expect(asked.map((a) => a.path)).toEqual(['/v1/open/practice/chat', page, '/v1/open/practice/chat']);
  expect(asked[1]?.body).toEqual(back);
});

// Catches: a trading wallet that signs a word for somebody else's page, or one that says less than it does.
it('a trading wallet signs its own address and its leader’s name, and only then stands on their page', async () => {
  const mine = { state: 'none', leader: 'maya', address: null, says: null, minutesLeft: null, shown: null } as const,
    fields: Partial<Morning> = { network, trading: mine },
    morning = fields as Morning;
  const { part, asked, signed } = room(() => ok({ ...mine, state: 'reading', address: ME }), { morning });
  expect(await part.showTrading()).toMatchObject({ done: { state: 'reading' } });
  const [is] = signed;
  expect(is?.kind === 'typedData' ? is.typedData : null).toMatchObject({
    primaryType: 'ShowTrading',
    message: { wallet: ME, leader: '@maya', what: expect.stringContaining('This moves no money.') },
  });
  expect(asked).toEqual([{ path: '/v1/trading', body: { wallet: ME, at: expect.any(Number), signature: '0x11' } }]);
  const no = room(() => ok(mine), { morning, signs: { status: 'rejected' } as SignResult });
  expect(await no.part.showTrading()).toMatchObject({ refused: 'next.wallet_rejected' });
  expect(no.asked).toEqual([]);
});

// Catches: a wallet that signs to be paid for somebody else, and links that go on naming the old one without a word.
it('the wallet that is open here signs its own address and the seller’s name, and only then are they paid into it', async () => {
  const fields: Partial<Morning> = { network, paidInto: { wallet: OTHER, own: false, seller: 'maya' } },
    morning = fields as Morning,
    mine = { wallet: ME, own: true, seller: 'maya' };
  const { part, asked, signed } = room(() => ok(mine), { morning });
  expect(await part.payInto()).toEqual({ done: mine });
  const [is] = signed;
  expect(is?.kind === 'typedData' ? is.typedData : null).toMatchObject({
    primaryType: 'PayInto',
    message: { wallet: ME, seller: '@maya', what: expect.stringContaining('This moves no money.') },
  });
  expect(asked).toEqual([{ path: '/v1/paid-into', body: { wallet: ME, at: expect.any(Number), signature: '0x11' } }]);
  const no = room(() => ok(mine), { morning, signs: { status: 'rejected' } as SignResult });
  expect(await no.part.payInto()).toMatchObject({ refused: 'next.wallet_rejected' });
  expect(no.asked).toEqual([]);
});
it('a refund of what another wallet was paid names that wallet, and signs nothing with this one', async () => {
  const { toSign } = await sale({ to: OTHER });
  const words = toSign.slice(0, 1).map((one) => {
    const message = { ...one.typedData.message, from: LEADER };
    return { ...one, typedData: { ...one.typedData, message } };
  });
  const { part, signed } = room(() => ok({ back: { id: 'b' }, toSign: words }), { morning: { network } as Morning });
  expect(await part.giveBack({ id: IDS[0], wallet: OTHER, left: '50' } as never, '50')).toMatchObject({
    refused: 'next.other_wallet',
    words: expect.stringContaining('0x2222…2222'),
  });
  expect(signed).toEqual([]);
});
