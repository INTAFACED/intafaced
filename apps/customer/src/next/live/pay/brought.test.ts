// @vitest-environment happy-dom
/** A payment from a wallet somebody brought: it pays as itself and only as itself, and what it signed before counts for nothing once it was disconnected. */
import { emptyOverview, paidTo, payment, toSign } from '@intafaced/personal-pay-contract/examples';
import type { Overview, ToSign } from '@intafaced/personal-pay-contract';
import { nonceOf } from '@intafaced/personal-pay-vault';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runSignRequest, type SignRequest } from '../../../features/protocol/plain';
import type { Eip1193Provider } from '../../../shared/eip1193';
import type { ApiResult } from '../../../shared/api';
import type { PayDraft, PayReviewed } from '../../plug/pay';
import { cell } from '../cell';
import { derive, type Store } from '../store';
import type { Reading } from '../services';
import { createPay, type PayDeps } from './index';

const THEIRS = `0x${'a1'.repeat(20)}`,
  OURS = `0x${'11'.repeat(20)}`;
const NOW = Date.parse(payment(1, 'to_sign').createdAt) + 1_000;
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => void vi.useRealTimers());
type Call = { path: string; body: Record<string, unknown> };
const box = <T>(first: T): Store<T> & { set(x: T): void } => {
  const c = cell<{ v: T }>({ is: 'known', value: { v: first }, at: 0 });
  return {
    ...derive((get) => (get(c) as { value: { v: T } }).value.v),
    set: (v) => c.set({ is: 'known', value: { v }, at: Date.now() }),
  };
};
const keptOf = <T>(first: T) => {
  const c = cell<T>({ is: 'known', value: first, at: 0 });
  return { read: c.read, watch: c.watch, set: (value: T) => c.set({ is: 'known', value, at: Date.now() }) };
};
const word = (from: string): ToSign => {
  const one = toSign(1);
  return { ...one, typedData: { ...one.typedData, message: { ...one.typedData.message, from, value: '20000000' } } };
};
const partial = <T>(some: Partial<T>): T => some as T;
const no = (code: string): ApiResult<unknown> => ({ ok: false, reason: 'error', message: '', code: `personal_pay.${code}`, status: 409 });
function stand({
  cant,
  sent = [],
  day,
  free = '50',
  answers = () => null,
}: {
  cant?: 'contract';
  sent?: Overview['sent'];
  day?: Overview['day'];
  free?: string;
  answers?: (c: Call, nth: number) => ApiResult<unknown> | null;
} = {}) {
  const calls: Call[] = [],
    address = box<string | null>(THEIRS),
    name = box<string | null>('MetaMask'),
    shut = box<{ name: string; asks: boolean } | null>(null),
    live = { connected: true, knows: true },
    connect = vi.fn(async () => ((live.connected = true), { ok: true as const })),
    sign = vi.fn<PayDeps['sign']>(async () => ({ status: 'signed', signature: `0x${'22'.repeat(65)}` }));
  const overviewOf = (path: string): Overview => {
    const from = path.split('?from=')[1];
    if (from === undefined || !live.knows) return { ...emptyOverview, sent, free: '3' };
    const why = cant ?? (live.connected ? undefined : ('not_connected' as const));
    return {
      ...emptyOverview,
      sent,
      ...(day ? { day } : {}),
      free: why === 'contract' ? null : free,
      wallet: { address: from, ...(why ? { cant: why } : {}) },
    };
  };
  const usual = ({ path, body }: Call): ApiResult<unknown> => {
    if (path.startsWith('/v1/overview') || path.endsWith('/pressed'))
      return { ok: true, data: overviewOf(path.endsWith('/pressed') ? `?from=${String(body['from'])}` : path) };
    if (path === '/v1/sends') {
      if (body['from'] !== undefined && !live.connected) return no('not_your_wallet');
      const p = payment(1, 'to_sign', { id: body['id'] as string, amount: '20', note: '' });
      return {
        ok: true,
        data: { payment: { ...p, to: { ...p.to, handle: 'nina' } }, paidTo, toSign: [word((body['from'] as string) ?? OURS)] },
      };
    }
    if (path.endsWith('/sign')) return { ok: true, data: payment(1, 'sending', { id: path.split('/')[3]! }) };
    return no('not_found');
  };
  const api = partial<ReturnType<PayDeps['api']>>({
    scopedRest: async <T>(_: string, path: string, __: unknown, opts: { body?: unknown } = {}) => {
      const call = { path, body: (opts.body ?? {}) as Record<string, unknown> };
      calls.push(call);
      return (answers(call, calls.filter((c) => c.path === path).length) ?? usual(call)) as ApiResult<T>;
    },
  });
  const waits = keptOf<never[]>([]);
  const pay = createPay({
    api: () => api,
    userId: box<string | null>('sam'),
    address,
    sign,
    asksThem: () => name.read() !== null,
    brought: name,
    shut,
    connect,
    read: <T>(key: string) =>
      derive((): Reading<T> => ({
        data: (key.startsWith('next-people-pay:') ? overviewOf(key.includes(' ') ? `?from=${key.split(' ')[1]}` : '') : null) as T | null,
        failure: null,
        at: 1,
      })),
    again: () => undefined,
    secrets: keptOf({}),
    waits,
    made: keptOf([]),
    paidAt: keptOf([]),
    runs: box(true),
    wait: async () => undefined,
  } as PayDeps);
  return { pay, calls, address, name, shut, connect, sign, live, waits };
}
const draft: PayDraft = { do: 'pay', to: { handle: 'nina', was: null, lastPaid: null }, amount: '20', opened: 7 };
const reviewed = async (s: ReturnType<typeof stand>): Promise<PayReviewed> => {
  const r = await s.pay.review(draft);
  if ('refused' in r) throw new Error(`${r.refused}: ${r.words}`);
  return r;
};
const to = (s: ReturnType<typeof stand>, path: string) => s.calls.filter((c) => c.path.endsWith(path));
const now = (s: ReturnType<typeof stand>) => (s.pay.now.read() as { value: unknown }).value;

it('connects the first time, and then pays from the wallet that is named, with what lies in that one', async () => {
  const s = stand();
  s.live.connected = false;
  expect(now(s)).toMatchObject({ brought: 'MetaMask', connects: true, most: '50', ours: '3' });
  const r = await reviewed(s);
  expect(s.connect.mock.calls).toEqual([[THEIRS]]);
  expect(r).toMatchObject({ from: 'MetaMask', have: { before: '50', after: '30' } });
  expect(await s.pay.send(r, [])).toMatchObject({ result: 'accepted' });
  expect(to(s, '/v1/sends').map((c) => c.body['from'])).toEqual([THEIRS, THEIRS]);
  expect(s.sign).toHaveBeenCalledTimes(1);
});
// Catches: dollars of the wallet we made shown as those of the one they brought, and a payment that goes from the one nobody looked at.
it('says what stands in the way before anybody types', () => {
  const contract = stand({ cant: 'contract' });
  expect(now(contract)).toMatchObject({ most: null, cant: expect.stringContaining('smart account') });
  expect(contract.pay.look(draft)).toMatchObject([{ field: 'account', weight: 'stops' }]);
  const old = stand();
  old.live.knows = false;
  expect(now(old)).toMatchObject({ most: null, cant: 'Pay only uses your INTAFACED wallet, and MetaMask is open.' });
  const fine = stand();
  expect(now(fine)).toMatchObject({ most: '50', links: false });
  expect(now(fine)).not.toHaveProperty('cant');
  expect(fine.pay.look({ ...draft, do: 'repeat', every: 'week', times: 4 } as PayDraft)).toMatchObject([
    { words: 'Repeating payments go from your INTAFACED wallet. Open it, or pay once.' },
  ]);
});
// Catches: the other account of MetaMask asked to sign what was read under the first one.
it('asks no wallet to sign that wasn’t open when it was read', async () => {
  const s = stand(),
    r = await reviewed(s);
  s.address.set(`0x${'b2'.repeat(20)}`);
  expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.other_wallet' });
  expect(s.sign).not.toHaveBeenCalled();
  expect(to(s, '/sign')).toHaveLength(0);
});
// Catches: a signature of an ended connection that is sent once more with the next press.
it('throws the signature away once the service says that the wallet isn’t theirs any more', async () => {
  const s = stand({ answers: (c, nth) => (c.path.endsWith('/sign') && nth === 1 ? no('not_your_wallet') : null) }),
    r = await reviewed(s);
  expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'personal_pay.not_your_wallet' });
  expect((s.waits.read() as { value: unknown[] }).value).toEqual([]);
  await s.pay.send(r, []);
  expect(s.sign).toHaveBeenCalledTimes(2);
});
// Catches: "accepted" about a payment that the service threw away since, so that somebody takes it for paid.
it('says that nothing went when what it signed was dropped after the press', async () => {
  const state = { kept: false },
    s = stand({
      answers: (c) => {
        const id = c.path.split('/')[3] ?? '';
        if (!state.kept) return null;
        if (c.path.startsWith('/v1/outcomes/'))
          return { ok: true, data: { id, what: 'payment', answer: 'not_paid', final: false, code: null, refused: null } };
        return /^\/v1\/payments\/[^/]+$/.test(c.path)
          ? { ok: true, data: payment(1, 'to_sign', { id, heldBack: true, heldFor: 'wallet' }) }
          : null;
      },
    }),
    r = await reviewed(s);
  expect(await s.pay.send(r, [])).toMatchObject({ result: 'accepted' });
  state.kept = true;
  expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'personal_pay.held_back' });
  expect([s.sign.mock.calls.length, to(s, '/sign').length]).toEqual([1, 1]);
});
// Catches: a wallet that pays for another account asked for a signature with every review.
it('asks for no second connection where another account pays from that wallet', async () => {
  const s = stand({ answers: (c) => (c.path === '/v1/sends' ? no('other_account') : null) });
  expect(await s.pay.review(draft)).toMatchObject({
    refused: 'personal_pay.other_account',
    words: expect.stringContaining('Another account'),
  });
  expect(s.connect).not.toHaveBeenCalled();
});
// Catches: one form paid by two wallets, because the second one got a number of its own.
it('shows the payment that another wallet signed in this form, and makes no second one', async () => {
  const s = stand({
    answers: (c) =>
      c.path === '/v1/sends' ? no('id_used') : /^\/v1\/payments\/[^/]+$/.test(c.path) ? { ok: true, data: payment(1, 'sending') } : null,
  });
  expect(await s.pay.review(draft)).toMatchObject({ refused: 'next.signed_before' });
  expect(to(s, '/v1/sends')).toHaveLength(1);
  expect(s.sign).not.toHaveBeenCalled();
});
// Catches: "You confirmed this payment before" about a form that was only looked at with the other wallet.
it('makes the form anew for the wallet that is open when nobody signed it with the first one', async () => {
  const left = (s: ReturnType<typeof stand>) => to(s, '/leave').length,
    s = stand({
      answers: (c, nth) =>
        c.path === '/v1/sends' && nth === 1
          ? no('id_used')
          : c.path.endsWith('/leave')
            ? { ok: true, data: {} }
            : /^\/v1\/payments\/[^/]+$/.test(c.path)
              ? { ok: true, data: payment(1, 'to_sign') }
              : null,
    });
  expect(await reviewed(s)).toMatchObject({ from: 'MetaMask', amount: '20' });
  expect(left(s)).toBe(1);
  const ids = to(s, '/v1/sends').map((c) => c.body['id']);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(1);
});
// Catches: "the signature request doesn't match" to somebody who only has the other wallet open.
it('says which wallet has to be open to stop what it pays', async () => {
  const sent = payment(2, 'sending'),
    { domain } = toSign(1).typedData,
    types = {
      CancelAuthorization: [
        { name: 'authorizer', type: 'address' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    message = { authorizer: `0x${'b2'.repeat(20)}`, nonce: nonceOf(sent.id) },
    cancel: ToSign = { id: sent.id, typedData: { domain, types, primaryType: 'CancelAuthorization', message } },
    s = stand({
      sent: [sent],
      answers: (c) => (c.path.endsWith('/stop-words') ? { ok: true, data: { toSign: [cancel] } } : null),
    });
  expect(await s.pay.act(sent.id, 'stop')).toMatchObject({
    words: '0xb2b2…b2b2 pays this one. Open that wallet to stop it. Nothing changed.',
  });
  expect(s.sign).not.toHaveBeenCalled();
});
// Catches: "Your wallet has Balance unavailable", and nothing that says whose connection was cut or leads on.
it('says that MetaMask isn’t connected any more, sends nothing, and pays the same review once it is back', async () => {
  const s = stand(),
    r = await reviewed(s),
    cut = (asks = false) => (s.address.set(null), s.name.set(null), s.shut.set({ name: 'MetaMask', asks }));
  cut();
  const shut = now(s);
  expect(shut).toMatchObject({ brought: 'MetaMask', shut: true, most: null, ours: '3', links: false });
  expect(shut).toMatchObject({ cant: 'MetaMask isn’t connected any more.' });
  const refused = { words: 'MetaMask isn’t connected any more. Nothing was sent.' };
  expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', ...refused });
  expect(await s.pay.review(draft)).toMatchObject(refused);
  expect(s.sign).not.toHaveBeenCalled();
  cut(true);
  expect(now(s)).toMatchObject({ cant: 'Waiting for MetaMask. Confirm there.' });
  s.shut.set(null);
  s.name.set('MetaMask');
  s.address.set(THEIRS);
  expect(now(s)).not.toHaveProperty('cant');
  expect(await s.pay.send(r, [])).toMatchObject({ result: 'accepted' });
  expect(to(s, '/sign')).toHaveLength(1);
});
// Catches: a second payment out of a question that stayed open in MetaMask after the page had said that nothing was sent.
it.each([
  ['before', 1],
  ['after', 2],
])('pays once when the yes comes after the page gave up, and they press again %s it', async (pressed, questions) => {
  vi.useFakeTimers({ now: NOW });
  const s = stand(),
    open: (() => void)[] = [],
    chain = toSign(1).typedData.domain.chainId,
    request = async ({ method }: { method: string }): Promise<unknown> =>
      method === 'eth_chainId'
        ? `0x${chain.toString(16)}`
        : method === 'eth_accounts'
          ? [THEIRS]
          : new Promise((yes) => open.push(() => yes(`0x${'22'.repeat(65)}`))),
    metamask = partial<Eip1193Provider>({ request: request as Eip1193Provider['request'] });
  s.sign.mockImplementation((asked: SignRequest, on: number) => runSignRequest(metamask, THEIRS, asked, 5_000, on));
  const r = await reviewed(s),
    first = s.pay.send(r, []);
  await vi.waitFor(() => expect(open).toHaveLength(1));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await first).toMatchObject({ result: 'refused', code: 'next.wallet_failed' });
  if (pressed === 'after') open[0]!();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(to(s, '/sign')).toHaveLength(0);
  const again = s.pay.send(r, []);
  await vi.waitFor(() => expect(s.sign).toHaveBeenCalledTimes(2));
  await vi.advanceTimersByTimeAsync(1_000);
  expect(open).toHaveLength(questions);
  for (const yes of open) yes();
  expect(await again).toMatchObject({ result: 'accepted' });
  await s.pay.send(r, []);
  expect(to(s, '/sign')).toHaveLength(1);
});

/** A wallet whose question is open until `yes`. */
const slow = (s: ReturnType<typeof stand>) => {
  let yes: () => void = () => undefined;
  s.sign.mockImplementationOnce(() => new Promise((go) => (yes = () => go({ status: 'signed', signature: `0x${'22'.repeat(65)}` }))));
  return () => yes();
};
// Catches: $7.77 paid by a yes to a question that they had gone back from, while they pay the same with the other wallet.
it('throws a yes away that comes after they went back, and pays once from the wallet they open then', async () => {
  const s = stand({ answers: (c) => (c.path.endsWith('/leave') ? { ok: true, data: {} } : null) }),
    yes = slow(s),
    r = await reviewed(s),
    first = s.pay.send(r, []);
  await vi.waitFor(() => expect(s.sign).toHaveBeenCalledTimes(1));
  s.pay.leave(draft);
  expect(s.sign.mock.calls[0]![3]!.aborted).toBe(true);
  yes();
  expect(await first).toMatchObject({ result: 'refused', code: 'next.left' });
  await vi.waitFor(() => expect(to(s, '/leave')).toHaveLength(1));
  expect(to(s, '/sign')).toHaveLength(0);
  expect((s.waits.read() as { value: unknown[] }).value).toEqual([]);
  s.address.set(OURS);
  s.name.set(null);
  expect(await s.pay.send(await reviewed(s), [])).toMatchObject({ result: 'accepted' });
  expect([s.sign.mock.calls.length, to(s, '/sign').length]).toEqual([2, 1]);
});
// Catches: the wallet switched beside the open review, and the first one's yes that pays all the same.
it('throws a yes away that comes when another wallet is open, or none, and says which', async () => {
  for (const [next, code, words] of [
    [OURS, 'next.other_wallet', 'Another wallet is open now. Nothing was sent. Review it again.'],
    [null, 'next.wallet_shut', 'MetaMask isn’t connected any more. Nothing was sent.'],
  ] as const) {
    const s = stand(),
      yes = slow(s),
      r = await reviewed(s),
      first = s.pay.send(r, []);
    await vi.waitFor(() => expect(s.sign).toHaveBeenCalledTimes(1));
    s.address.set(next);
    yes();
    expect(await first).toMatchObject({ result: 'refused', code, words });
    expect(to(s, '/sign')).toHaveLength(0);
  }
});

// Catches: a new payment refused for the limit without a word about the one that holds it, and that word about one that is over or was let go.
it('says which payment that was never sent holds the limit, and how to free it', () => {
  const ends = new Date(NOW + 30 * 60_000).toISOString(),
    day = { limited: true, left: '400', frees: [{ from: new Date(NOW + 86_400_000 + 30 * 60_000).toISOString(), amount: '600' }] },
    kept = (id: number, some: Partial<Overview['sent'][number]> = {}) =>
      payment(id, 'to_sign', { amount: '600', payBefore: ends, heldBack: true, heldFor: 'wallet', setAside: true, can: ['stop'], ...some }),
    saidOf = (...sent: Overview['sent']) => {
      const s = stand({ sent, day, free: '900' });
      expect(s.pay.look({ ...draft, amount: '400' } as PayDraft)).toEqual([]);
      return s.pay.look({ ...draft, amount: '600' } as PayDraft).map((x) => x.words);
    };
  expect(saidOf(kept(1, { amount: '20' }), kept(2))).toEqual([
    expect.stringMatching(
      /^Your limit lets \$400\.00 go now.+ \$600\.00 of your limit is held for a payment that wasn’t sent\. Leave that payment in Pay to free it sooner, or wait until shortly after (\d\d:\d\d today|tomorrow \d\d:\d\d)\.$/,
    ),
  ]);
  for (const over of [
    kept(1, { state: 'missed', final: true, can: [], setAside: undefined }),
    kept(1, { state: 'stopping', can: [] }),
    payment(1, 'sending'),
  ])
    expect(saidOf(over)).toEqual([expect.not.stringContaining('wasn’t sent')]);
});
