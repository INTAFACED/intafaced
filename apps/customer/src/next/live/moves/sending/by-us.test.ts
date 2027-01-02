import { paymentSchema, type Payment } from '@intafaced/personal-pay-contract';
import { beforeEach, expect, it, vi } from 'vitest';
import { ofPayment } from '../../pay/items';
import { leaveAsked } from '../../pay/asked';
import { byUs } from './by-us';
import { DOLLAR, FRIEND, into, KNOWS, OWNER, pressBrought, reviewed, T0, TILL, toFriend, world } from './sending.testkit';

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  return () => void vi.useRealTimers();
});
const MINUTE = 60_000;
const CUT = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
const says = (status: number, code: string, message: string) => ({ ok: false as const, reason: 'refused' as const, status, code, message });

interface Row {
  readonly to: string;
  /** The wallet it is asked to leave, where that isn't the one we made. */
  readonly from: string | undefined;
  readonly amount: string;
  readonly until: number;
  state: Payment['state'];
  tx: string | null;
  signatures: number;
}
/** People pay as the page meets it: one payment for one id, whose answers can get lost. */
function service() {
  const rows = new Map<string, Row>();
  const state = {
    lose: null as null | 'sends' | 'sign' | 'sign before',
    pays: null as null | string,
    lasts: 10 * MINUTE,
    prompts: 0,
    wallet: 'signs' as 'signs' | 'turns down',
    no: null as null | ReturnType<typeof says>,
    onWallet: null as null | (() => void),
  };
  const payment = (id: string, row: Row): Payment =>
    paymentSchema.parse({
      id,
      kind: 'send',
      state: row.state,
      final: ['paid', 'missed'].includes(row.state),
      amount: row.amount,
      note: '',
      from: { handle: 'ada', handleThen: null, me: true },
      to: { handle: null, handleThen: null, me: false },
      toAddress: row.to,
      changed: null,
      waitsFor: null,
      reminders: null,
      bill: null,
      repeatId: null,
      payBefore: new Date(row.until).toISOString(),
      transaction: row.tx === null ? null : { hash: row.tx, url: null },
      can: [],
      createdAt: new Date(T0).toISOString(),
    });
  const toSign = (id: string, row: Row) => ({
    id,
    typedData: {
      domain: { name: 'TEST USD', version: '2', chainId: 84_532, verifyingContract: DOLLAR },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'version', type: 'string' },
          { name: 'chainId', type: 'uint256' },
          { name: 'verifyingContract', type: 'address' },
        ],
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      primaryType: 'TransferWithAuthorization',
      message: {
        from: OWNER,
        to: state.pays ?? row.to,
        value: String(Number(row.amount) * 1_000_000),
        validAfter: '0',
        validBefore: String(row.until / 1000),
        nonce: `0x${id.replaceAll('-', '').padStart(64, '0')}`,
      },
    },
  });
  const cut = (at: NonNullable<typeof state.lose>): boolean => {
    if (state.lose !== at) return false;
    state.lose = null;
    return true;
  };
  function answer(path: string, body: Record<string, string>) {
    const [, , of, id = '', act] = path.split('/');
    if (of === 'sends') {
      if (state.no) return state.no;
      const row = rows.get(body['id']!) ?? {
        to: body['to']!,
        from: body['from'],
        amount: body['amount']!,
        until: Date.now() + state.lasts,
        state: 'to_sign' as const,
        tx: null,
        signatures: 0,
      };
      rows.set(body['id']!, row);
      if (cut('sends')) return CUT;
      return {
        ok: true,
        data: { payment: payment(body['id']!, row), paidTo: row.to, toSign: row.state === 'to_sign' ? [toSign(body['id']!, row)] : [] },
      };
    }
    const row = rows.get(id);
    if (of === 'outcomes') {
      const is = row && ['arrived', 'paid'].includes(row.state) ? 'paid' : row?.state === 'sending' ? 'not_certain_yet' : 'not_paid';
      return { ok: true, data: { id, what: row ? 'payment' : null, answer: is, final: row?.state === 'missed', code: null } };
    }
    if (!row) return says(404, 'personal_pay.not_found', 'There is nothing of yours here.');
    if (act === 'sign') {
      if (cut('sign before')) return CUT;
      if (row.state === 'to_sign') Object.assign(row, { state: 'sending', signatures: row.signatures + 1 });
      if (cut('sign')) return CUT;
    }
    return { ok: true, data: payment(id, row) };
  }
  const api = {
    scopedRest: async (_: string, path: string, __: unknown, { body = {} }: { body?: Record<string, string> } = {}) => answer(path, body),
  };
  const sign = async () => {
    state.prompts += 1;
    state.onWallet?.();
    return state.wallet === 'signs' ? { status: 'signed', signature: `0x${'ab'.repeat(65)}` } : { status: 'rejected' };
  };
  const by = byUs({ api: () => api as never, sign: sign as never, wait: async () => undefined });
  const only = () => [...rows.values()][0]!;
  return {
    state,
    rows,
    by,
    only,
    payment,
    comes: (state: 'arrived' | 'paid' = 'paid') => Object.assign(only(), { state, tx: `0x${'cd'.repeat(32)}` }),
  };
}
function here() {
  const [w, s] = [world({ wallet: '80' }), service()];
  // Not one coin of the network's own.
  w.state.gas = 0n;
  return { w, s, tab: w.byUsTab(s.by) };
}

// Catches: dollars that can’t leave because the network's own coin is missing, two questions for one payment, or a payment that goes twice.
it('sends dollars without the network’s own coin: asked once, handed in by our service, and there once', async () => {
  const { w, s, tab } = here();
  expect(tab.preview(toFriend('wallet')).problems.filter(({ weight }) => weight === 'stops')).toEqual([]);
  const made = await reviewed(tab, toFriend('wallet'));
  expect(made.preview).toMatchObject({ amount: '20', fee: '0', arrives: '20', way: { weSend: true } });
  expect(made.preview.gas ?? null).toBeNull();
  expect(made.steps.join(' ')).toMatch(/We send it on Base Sepolia and pay the network fee/);
  await Promise.all([tab.send(made, KNOWS), tab.send(made, KNOWS), tab.send(made, KNOWS)]);
  expect(await tab.send(made, KNOWS)).toEqual({ result: 'accepted', move: made.id });
  expect([s.state.prompts, s.rows.size, s.only()]).toMatchObject([1, 1, { to: FRIEND, amount: '20', signatures: 1 }]);
  // The wallet itself sent nothing.
  expect(w.chain.sent).toEqual([]);
  await tab.look();
  expect(w.row().move).toMatchObject({ kind: 'send', state: 'moving', weSend: true, late: false, expected: expect.any(Number) });
  s.comes();
  await tab.look();
  expect(w.row().move).toMatchObject({ state: 'arrived', words: 'Sent 20 USDC to 0x5aae…eaed' });
  expect(w.kept()[0]).toMatchObject({ tx: `0x${'cd'.repeat(32)}` });
});

// Catches: "It arrived" about a payment whose block the network takes back a moment later.
it('has arrived only once our service says that it is final', async () => {
  const { w, s, tab } = here();
  await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
  for (const _ of [1, 2]) {
    s.comes('arrived');
    await tab.look();
    expect(w.row().move).toMatchObject({
      state: 'moving',
      endedAt: null,
      inBlock: true,
      now: { words: 'Arrived. The network can still reverse it for a few minutes.' },
    });
    Object.assign(s.only(), { state: 'sending', tx: null });
    await tab.look();
    expect(w.row().move?.now.words, 'its block was taken back').not.toMatch(/there|arrived/);
  }
  // Or once the network itself says so, as for one that the wallet hands in.
  s.comes('arrived');
  const asked: unknown[][] = [];
  const stays = async (...of: unknown[]) => asked.push(of) > 0;
  await w.byUsTab(s.by, { stays }).look();
  expect(asked).toEqual([[OWNER, 84_532, `0x${'cd'.repeat(32)}`]]);
  expect(w.row().move).toMatchObject({ state: 'arrived', now: { where: 'somebody' } });
});

// Catches: dollars handed in with a yes in MetaMask to a question that somebody had gone back from.
it('hands nothing in once they went back before the wallet they brought signed, and pressed again it goes once', async () => {
  const { w, s } = here(),
    tab = w.byUsTab(s.by, { press: pressBrought });
  s.state.onWallet = leaveAsked;
  expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'refused', code: 'next.left' });
  expect([s.state.prompts, s.only().signatures, w.kept()[0]!.is]).toEqual([1, 0, 'over']);
  s.state.onWallet = null;
  expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'accepted' });
  expect([...s.rows.values()].map(({ signatures }) => signatures)).toEqual([0, 1]);
});

// Catches: “nothing left” about a payment that can still go, and a second one beside it.
it.each(['sends', 'sign', 'sign before'] as const)('an answer lost at “%s” is asked for again, and it goes once', async (at) => {
  const { w, s, tab } = here();
  s.state.lose = at;
  const made = await reviewed(tab, toFriend('wallet'));
  expect(await tab.send(made, KNOWS)).toEqual({ result: 'accepted', move: made.id });
  expect([s.state.prompts, s.rows.size, s.only().signatures]).toEqual([1, 1, 1]);
  s.comes();
  await w.byUsTab(s.by).look();
  expect(w.row().move).toMatchObject({ state: 'arrived' });
});

it('while nobody answers it says so, and finds out afterwards what became of it, also in another tab', async () => {
  const { w, s } = here();
  const other = w.byUsTab({ ...s.by, pay: async () => ({ is: 'lost' }) });
  const again = await reviewed(other, toFriend('wallet'));
  expect(await other.send(again, KNOWS)).toMatchObject({ result: 'unanswered', move: again.id });
  // Our service never heard of it. As long as it could still hear of it nobody says that nothing left, and afterwards somebody does.
  await other.look();
  expect(w.row().move.state).not.toBe('arrived');
  expect(w.kept()[0]!.is).toBe('asking');
  vi.advanceTimersByTime(16 * MINUTE);
  await w.byUsTab(s.by).look();
  expect(w.kept()[0]).toMatchObject({ is: 'over', ended: 'never', why: 'It was never sent. The money is in your wallet.' });
});

// Catches: a payment that got stuck and stands as on its way for ever.
it('one that got stuck is over once its time is, and says that the money is in the wallet', async () => {
  const { w, s, tab } = here();
  const made = await reviewed(tab, toFriend('wallet'));
  await tab.send(made, KNOWS);
  Object.assign(s.only(), { state: 'missed' });
  await tab.look();
  expect(w.kept()[0]).toMatchObject({ is: 'over', ended: 'never', tx: null, why: 'It was never sent. The money is in your wallet.' });
});

// Catches: a signature for another payment than the one that was confirmed.
it('signs nothing but the payment that was confirmed', async () => {
  for (const spoil of [{ pays: `0x${'bb'.repeat(20)}` }, { lasts: 24 * 60 * MINUTE }]) {
    const { w, s, tab } = here();
    Object.assign(s.state, spoil);
    const made = await reviewed(tab, toFriend('wallet'));
    await tab.send(made, KNOWS);
    expect([s.state.prompts, s.only().signatures]).toEqual([0, 0]);
    expect(w.kept()[0]).toMatchObject({ is: 'sign', why: expect.stringContaining('Nothing was signed') });
  }
});

it('says what our service says when it takes nothing, and that nothing left when the person turns it down', async () => {
  const { w, s, tab } = here();
  s.state.no = says(409, 'personal_pay.over_day', 'That is more than can leave in 24 hours. Nothing was sent.');
  await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
  expect(w.kept()[0]).toMatchObject({ is: 'sign', why: expect.stringContaining('24 hours') });
  s.state.no = null;
  s.state.wallet = 'turns down';
  expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'refused', code: 'next.wallet_rejected' });
  expect(s.only().signatures).toBe(0);
});

// Catches: one of our own contracts refused only after the last four, the tick and the hold, and the payment then standing as one that waits for a signature.
it('refuses one of our own contracts as soon as it is read, and nothing waits for a signature when only our service knew it', async () => {
  const WORDS = 'This isn’t the address of a wallet. Nothing was sent.';
  const { w, s, tab } = here();
  w.state.nobodys = [FRIEND];
  for (const from of ['wallet', 'trading'] as const) {
    expect(tab.preview(toFriend(from)).problems[0]).toEqual({ field: 'to', words: WORDS, weight: 'stops' });
    expect(await tab.review(toFriend(from))).toMatchObject({ refused: 'next.stopped', words: WORDS });
  }
  expect([w.kept(), s.rows.size]).toEqual([[], 0]);

  w.state.nobodys = null;
  s.state.no = says(400, 'personal_pay.address_wrong', WORDS);
  expect(await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS)).toMatchObject({ result: 'refused', words: WORDS });
  expect(w.row().move).toMatchObject({ state: 'stopped', needs: null, problem: WORDS });
  expect([w.kept()[0]!.is, s.state.prompts]).toEqual(['over', 0]);
});

it('leaves the network’s own coin to the wallet itself', async () => {
  const [w, s] = [world({ wallet: '80' }), service()];
  const tab = w.byUsTab(s.by);
  await tab.send(await reviewed(tab, toFriend('wallet', '0.5', 'ETH')), KNOWS);
  expect([s.rows.size, w.chain.sent.length]).toEqual([0, 1]);
});

// Catches: one payment that stands twice, once among those of the wallet and once, without a name, among those between people.
it('isn’t listed a second time among payments between people', async () => {
  const { s, tab } = here();
  await tab.send(await reviewed(tab, toFriend('wallet')), KNOWS);
  const [[id, row]] = [...s.rows] as [[string, Row]];
  const { toAddress: _, ...named } = s.payment(id, row);
  expect([ofPayment(s.payment(id, row)), ofPayment(named)]).toMatchObject([null, { id, way: 'out' }]);
});

/** A wallet that they brought, which would send on another network than the one its dollars lie on. */
function brought(start: Parameters<typeof world>[0] = { wallet: '150' }) {
  const [w, s] = [world(start), service()];
  Object.assign(w.state, { ours: false, gas: 0n, asksWho: false });
  const more = { onlyByUs: () => true };
  return { w, s, tab: w.byUsTab(s.by, more), again: () => w.byUsTab(s.by, more) };
}
/** The exchange lists what came in by the network's own word. */
const arrives = ({ w, s }: ReturnType<typeof brought>, status: 'confirming' | 'credited') => {
  const row = {
    depositRef: s.only().tx!,
    txHash: s.only().tx!,
    asset: 'USDC-PERP',
    amount: s.only().amount,
    status,
    confirmations: 1,
    required: 1,
  };
  w.seen.splice(0, w.seen.length, { ...row, reason: null, seenAt: new Date().toISOString(), explorerUrl: null } as never);
};

// Catches: dollars that can't come back from MetaMask, a payment it sends where they don't lie, one that goes twice, or "arrived" before trading has it.
it('brings dollars back to trading from a wallet of their own: signed once, handed in by us, and there once', async () => {
  const at = brought();
  const { w, s, tab } = at;
  const made = await reviewed(tab, into('150'));
  expect(made.preview).toMatchObject({ amount: '150', fee: '0', arrives: '150', problems: [], way: { weSend: true, off: null } });
  expect(made.preview.gas ?? null).toBeNull();
  expect(made.steps.join(' ')).toMatch(/We send it on Base Sepolia and pay the network fee.*It arrives in trading/);
  await Promise.all([tab.send(made), tab.send(made), at.again().send(made), tab.send(made)]);
  expect([s.state.prompts, s.rows.size, w.chain.sent]).toEqual([1, 1, []]);
  expect(s.only()).toMatchObject({ from: OWNER.toLowerCase(), to: w.state.door, amount: '150', signatures: 1 });
  // Until it is through nobody can bring it back a second time.
  expect(tab.preview(into('150')).problems).toMatchObject([{ weight: 'stops' }]);
  s.comes('arrived');
  await tab.look();
  expect(w.row().move).toMatchObject({ kind: 'deposit', state: 'moving', weSend: true });
  arrives(at, 'confirming');
  s.comes();
  await tab.look();
  expect(w.row().move.state).toBe('moving');
  arrives(at, 'credited');
  expect(w.row()).toMatchObject({ listed: `deposit:${s.only().tx}`, move: { state: 'arrived', words: 'Moved 150 USDC to trading' } });
  expect(s.rows.size).toBe(1);
});

it.each(['sends', 'sign', 'sign before'] as const)('an answer lost at “%s” on the way back to trading is the same payment', async (at) => {
  const { w, s, tab, again } = brought();
  s.state.lose = at;
  const made = await reviewed(tab, into('150'));
  expect(await tab.send(made)).toEqual({ result: 'accepted', move: made.id });
  await again().look();
  expect([s.state.prompts, s.rows.size, s.only().signatures, w.chain.sent.length]).toEqual([1, 1, 1, 0]);
});

it('leaves everything in their wallet when they turn it down', async () => {
  const { w, s, tab } = brought();
  s.state.wallet = 'turns down';
  expect(await tab.send(await reviewed(tab, into('150')))).toMatchObject({ result: 'refused', code: 'next.wallet_rejected' });
  expect([s.only().signatures, w.kept()[0]!.is]).toEqual([0, 'over']);
});

it('takes it into Spending the same way, where it has arrived once Spending says so', async () => {
  const { w, s, tab } = brought({ wallet: '150', spending: '20' });
  const draft = { do: 'move', asset: 'USDC', amount: '50', from: 'wallet', to: 'spending' } as const;
  expect(tab.preview(draft)).toMatchObject({ problems: [], way: { weSend: true } });
  await tab.send(await reviewed(tab, draft));
  expect(s.only()).toMatchObject({ from: OWNER.toLowerCase(), to: TILL, amount: '50', signatures: 1 });
  s.comes();
  await tab.look();
  expect([w.row().move.state, w.chain.sent.length]).toEqual(['moving', 0]);
  w.fill(s.only().tx!, 50n * 10n ** 18n, 'available');
  await tab.look();
  expect(w.row().move).toMatchObject({ state: 'arrived', words: 'Moved 50 USDC to Spending' });
});

// Catches: money out of Spending that stays halfway, because the wallet it passes through can't pay the network.
it('goes on from Spending to trading through their wallet, and waits for them if they turn it down', async () => {
  const at = brought({ wallet: '0', spending: '200' });
  const { w, s, tab } = at;
  s.state.wallet = 'turns down';
  const made = await reviewed(tab, { do: 'move', asset: 'USDC', amount: '80', from: 'spending', to: 'trading' });
  await tab.send(made);
  expect([w.kept()[0]!.kind, w.row().move.state, s.only().signatures]).toEqual(['deposit', 'needs you', 0]);
  s.state.wallet = 'signs';
  expect(await tab.reply(made.id, 'sign' as never)).toEqual({ ok: true });
  expect([s.rows.size, s.only().signatures, w.chain.sent.length]).toEqual([1, 1, 0]);
  s.comes();
  await tab.look();
  arrives(at, 'credited');
  expect(w.row()).toMatchObject({ first: { listed: expect.stringMatching(/^spending:/) }, move: { state: 'arrived' } });
});

it('asks such a wallet for no payment of its own, and every other one as before', async () => {
  const { w, s, tab } = brought();
  w.state.gas = 10n ** 18n;
  expect(await tab.send(await reviewed(tab, toFriend('wallet', '0.5', 'ETH')), KNOWS)).toMatchObject({ result: 'refused' });
  expect([w.chain.sent.length, s.rows.size, w.state.prompts]).toEqual([0, 0, 0]);
  // On every other network our service hands in nothing for it, and the one we made says itself which account its money is for.
  for (const ours of [false, true]) {
    const other = world({ wallet: '150' });
    other.state.ours = ours;
    const plain = ours ? other.byUsTab(s.by) : other.tab();
    await plain.send(await reviewed(plain, into('150')));
    expect([other.chain.sent.length, s.rows.size]).toEqual([1, 0]);
  }
});
