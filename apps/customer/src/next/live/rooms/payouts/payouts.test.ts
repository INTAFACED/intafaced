import type { DeskRoom, RoomPayout as Served } from '@intafaced/payout-desk-contract/room';
import { partial } from '../../../ui/desk/hundred-person.testkit.ts';
import { expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { RoomPayout } from '../../../plug/rooms/payouts';
import { leaveAsked } from '../../pay/asked';
import { paidOutIn } from '../../pay/payouts-moved';
import { betweenIn, type Moved } from '../../money/moved';
import type { RoomDeps } from '../index';
import { createPayouts, payoutOf, waitsSays } from './index';
import { wrongPayout, wrongStop } from './may-sign';

/** Worked out by the service's own code (`src/chain/desk.ts`), for these two people and until this moment. */
const OWNER = '0x2222222222222222222222222222222222222222',
  SECOND = '0x3333333333333333333333333333333333333333',
  EVE = '0x4444444444444444444444444444444444444444',
  DESK = '0x205BC900d90740b48C8Bd42fF941BED4682c6f09',
  DOLLAR = '0x000000000000000000000000000000000000d011',
  PAYOUT = `0x${'0b'.repeat(32)}`,
  NUMBER = '0xb3cae0c6e335ff0310a78cfd3d0d544bfa6cece3e83615fe232007269bc7b719',
  ENDS = 1_900_000_000,
  ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const field = (all: string) => all.split(' ').map((one) => ({ name: one.split(':')[0]!, type: one.split(':')[1]! }));
const DOMAIN = field('name:string version:string chainId:uint256 verifyingContract:address');
const owners = {
  domain: { name: 'USD Coin', version: '1', chainId: 84532, verifyingContract: DOLLAR },
  types: {
    EIP712Domain: DOMAIN,
    ReceiveWithAuthorization: field('from:address to:address value:uint256 validAfter:uint256 validBefore:uint256 nonce:bytes32'),
  },
  primaryType: 'ReceiveWithAuthorization',
  message: { from: OWNER, to: DESK, value: '12500001', validAfter: '0', validBefore: String(ENDS), nonce: NUMBER },
};
const seconds = {
  domain: { name: 'INTAFACED payout desk', version: '1', chainId: 84532, verifyingContract: DESK },
  types: {
    EIP712Domain: DOMAIN,
    SecondApproval: field('firm:address payout:bytes32 people:uint256 total:uint256 validBefore:uint256 authorization:bytes32'),
  },
  primaryType: 'SecondApproval',
  message: { firm: OWNER, payout: PAYOUT, people: '2', total: '12500001', validBefore: String(ENDS), authorization: NUMBER },
};
const line = (n: number, address: string, amount: string, name: string | null = null) =>
  ({ line: n, name, reference: null, address, amount, newAddress: false, lately: null, state: 'waiting' }) as const;
/** What the service answers, and with nothing wrong in it also what the page holds. */
type Both = Omit<Served, 'problems'> & { readonly problems: never[] };
const asked = (more: Partial<Both> = {}): Both => ({
  id: ID,
  title: 'January',
  state: 'awaiting_approval',
  final: false,
  version: 1,
  createdAt: '2030-03-17T10:00:00.000Z',
  people: 2,
  total: '12.500001',
  errors: 0,
  warnings: 0,
  noteCode: null,
  result: null,
  firm: 'North Studio',
  role: 'owner',
  waitsForMe: true,
  counted: false,
  problems: [],
  paysAgainFor: null,
  approval: null,
  lines: [line(1, `0x${'1'.repeat(40)}`, '12.5', 'Ada'), line(2, '0xABCDEFabcdefabcdefabcdefabcdefabcdefabcd', '0.000001')],
  toSign: owners,
  terms: { payout: PAYOUT, firm: OWNER, second: SECOND },
  newer: [],
  stoppedBy: null,
  held: [],
  transaction: null,
  ...more,
});
const forSecond = (more: Partial<Both> = {}): Both => asked({ role: 'approver', toSign: seconds, ...more });
/** A moment at which that approval has less than a day to go. */
const during = (): void => void vi.useFakeTimers({ now: (ENDS - 3_600) * 1000, toFake: ['Date'] });

// Catches: a wallet that signs for another list, amount or person than the one on the screen, also when our own service asks for it.
it('signs exactly the list that was read, and nothing that differs by a cent, a person or an address', () => {
  during();
  expect(wrongPayout(asked(), OWNER)).toBeNull();
  expect(wrongPayout(forSecond(), SECOND)).toBeNull();
  const [ada, sam] = asked().lines as [Both['lines'][0], Both['lines'][0]];
  for (const make of [asked, forSecond]) {
    const who = make === asked ? OWNER : SECOND,
      message = make().toSign!.message,
      but = (change: Record<string, string>): Both => make({ toSign: { ...make().toSign!, message: { ...message, ...change } } });
    const wrong: readonly RoomPayout[] = [
      // Somebody else on it, two amounts that changed places, another order, one person less.
      make({ lines: [{ ...ada, address: EVE }, sam] }),
      make({
        lines: [
          { ...ada, amount: '0.000001' },
          { ...sam, amount: '12.5' },
        ],
      }),
      make({ lines: [sam, ada] }),
      make({ lines: [ada], people: 1, total: '12.5' }),
      make({ total: '12.5' }),
      make({ terms: { payout: PAYOUT, firm: OWNER, second: make === asked ? null : SECOND }, ...(make === asked ? {} : { people: 3 }) }),
      but({ validBefore: String(ENDS - 1) }),
      but(make === asked ? { to: EVE } : { firm: EVE }),
      but(make === asked ? { value: '12500002' } : { total: '12500002' }),
      but({ [make === asked ? 'nonce' : 'authorization']: `0x${'1'.repeat(64)}` }),
      make({ toSign: { ...make().toSign!, domain: { ...make().toSign!.domain, chainId: 8453 } } }),
      make({ toSign: { ...make().toSign!, domain: { ...make().toSign!.domain, verifyingContract: EVE } } }),
      make({ toSign: make === asked ? seconds : owners }),
      make({ toSign: null }),
    ];
    wrong.forEach((one, i) => expect(wrongPayout(one, who), `${make === asked ? 'owner' : 'second'} ${i}`).toMatch(/Nothing was signed/));
    expect(wrongPayout(make(), EVE)).toMatch(/another wallet/);
  }
  vi.setSystemTime((ENDS - 3 * 86_400) * 1000);
  expect(wrongPayout(asked(), OWNER)).toMatch(/longer than a day/);
  vi.useRealTimers();
});

type Answers = Record<string, (body: unknown) => ApiResult<unknown>>;
function desk(
  answers: Answers,
  { user = 'me', wallet = OWNER, brought = null }: { user?: string; wallet?: string; brought?: string | null } = {},
) {
  let [who, open]: [string | null, string | null] = [user, wallet];
  const calls: [string, unknown][] = [];
  const sign = vi.fn<(request: unknown, chainId: number) => Promise<unknown>>(async () => ({ status: 'signed', signature: '0x11' }));
  const store = (read: () => string | null) => ({ read, watch: () => () => undefined });
  const scopedRest = async (module: string, path: string, _schema: unknown, { body }: { body?: unknown } = {}) => {
    expect(module).toBe('firm-payouts');
    calls.push([path, body]);
    return answers[path]!(body);
  };
  const deps = {
    brought: store(() => brought),
    api: () => partial<ApiClient>({ scopedRest: scopedRest as ApiClient['scopedRest'] }),
    userId: store(() => who),
    address: store(() => open),
    made: store(() => OWNER),
    sign: sign as RoomDeps['sign'],
    alone: async <T>(_: string, work: () => Promise<T>) => ({ done: await work() }),
    read: (() => store(() => null)) as never,
    again: () => undefined,
    moved: () => undefined,
    wait: async () => undefined,
  };
  return { engine: createPayouts(deps), calls, sign, becomes: (to: string | null, at: string | null = open) => ([who, open] = [to, at]) };
}
const ok = (data: unknown): ApiResult<unknown> => ({ ok: true, data }) as ApiResult<unknown>;
const lost: ApiResult<unknown> = { ok: false, reason: 'unreachable', message: '' } as ApiResult<unknown>;
const AT = `/v1/room/payouts/${ID}`;

// Catches: a yes for a list that somebody changed on another device after it was read, and a yes that the next person signed in gives for the one before.
it('approves only what was read, and only for whoever read it', async () => {
  during();
  const draft = asked({ state: 'draft', toSign: null, terms: null, waitsForMe: false, warnings: 1 }),
    other = asked({ lines: [line(1, EVE, '12.5', 'Ada'), asked().lines[1]!] });
  const fine = desk({ [`${AT}/ask`]: () => ok(asked()), [`${AT}/sign`]: () => ok(asked({ waitsForMe: false })) });
  expect(await fine.engine.approve(draft)).toMatchObject({ is: { id: ID } });
  expect(fine.calls).toEqual([
    [`${AT}/ask`, { version: 1, acceptWarnings: 1 }],
    [`${AT}/sign`, { version: 1, signature: '0x11' }],
  ]);
  for (const answer of [other, asked({ version: 2 }), asked({ total: '12.5' })]) {
    const one = desk({ [`${AT}/ask`]: () => ok(answer) });
    expect(await one.engine.approve(draft)).toMatchObject({ refused: 'next.payout_differs' });
    expect(one.sign).not.toHaveBeenCalled();
  }
  // Somebody else signs in, or another wallet opens, while the first answer is on its way.
  for (const [user, wallet] of [
    ['somebody else', OWNER],
    ['me', EVE],
    [null, null],
  ] as const) {
    const one = desk({ [`${AT}/ask`]: () => (one.becomes(user, wallet), ok(asked())) });
    expect(await one.engine.approve(draft)).toMatchObject({ refused: 'next.other_account' });
    expect(one.sign).not.toHaveBeenCalled();
  }
  // Or while the wallet asks.
  const late = desk({});
  late.sign.mockImplementation(async () => (late.becomes('somebody else'), { status: 'signed', signature: '0x11' }));
  expect(await late.engine.approve(asked())).toMatchObject({ refused: 'next.other_account' });
  expect(late.calls).toEqual([]);
  vi.useRealTimers();
});

// Catches: a list that is paid, or dollars that are released, by whichever wallet happens to be open instead of the one the desk pays from.
it('asks no other wallet than the one the desk pays from, and tells which both are', async () => {
  during();
  const draft = asked({ state: 'draft', toSign: null, terms: null, waitsForMe: false }),
    answers = { [`${AT}/ask`]: () => ok(asked()), [`${AT}/withdraw`]: () => ok(cancelled()) },
    one = desk(answers, { wallet: EVE, brought: 'MetaMask' });
  expect(await one.engine.approve(draft)).toMatchObject({ words: expect.stringContaining('another wallet') });
  expect(await one.engine.approve(forSecond())).toMatchObject({ words: expect.stringContaining('another wallet') });
  expect(await one.engine.release(cancelled())).toMatchObject({ refused: 'next.payout_differs' });
  // The cancel itself stands, and its dollars wait for the right wallet.
  expect(await one.engine.takeBack(ID)).toMatchObject({ is: { state: 'withdrawn', held: [{ version: 1 }] } });
  expect(one.sign).not.toHaveBeenCalled();
  expect(one.engine.wallets?.open.read()).toBe(EVE);
  expect(one.engine.wallets?.made?.read()).toBe(OWNER);
  vi.useRealTimers();
});

// Catches: a whole list paid by a late yes in MetaMask, after they had gone back from it.
it('a yes in MetaMask after they went back approves nothing', async () => {
  during();
  const one = desk({ [`${AT}/sign`]: () => ok(asked({ waitsForMe: false })) }, { brought: 'MetaMask' });
  one.sign.mockImplementationOnce(async () => (leaveAsked(), { status: 'signed', signature: '0x11' }));
  expect(await one.engine.approve(asked())).toMatchObject({ refused: 'next.left' });
  expect(one.calls).toEqual([]);
  expect(await one.engine.approve(asked())).toMatchObject({ is: { id: ID } });
  expect(one.calls).toHaveLength(1);
  vi.useRealTimers();
});

// Catches: "nothing was sent" after a yes whose answer got lost, and a list that is made twice because the first answer was.
it('after a lost answer the same call goes out again, and a yes nobody confirmed is never called unsent', async () => {
  during();
  let tries = 0;
  const made = desk({ '/v1/room/payouts': () => (++tries < 3 ? lost : ok(asked({ state: 'draft' }))) });
  expect(await made.engine.make(ID, 'January', { csv: 'address,amount\n' })).toMatchObject({ is: { id: ID } });
  expect(new Set(made.calls.map(([, body]) => JSON.stringify(body))).size).toBe(1);
  const silent = desk({ [`${AT}/sign`]: () => lost });
  const answer = await silent.engine.approve(asked());
  expect(answer).toMatchObject({ refused: 'next.unreachable' });
  expect((answer as { words: string }).words).toMatch(/only once/);
  expect(silent.sign).toHaveBeenCalledOnce();
  vi.useRealTimers();
});

const LIST = '0xc27201ce5480bd874e83624e32e8a6f929b5b57ef4fdfb147cb09e6f2183fc1a',
  stop = {
    domain: owners.domain,
    types: { EIP712Domain: DOMAIN, CancelAuthorization: field('authorizer:address nonce:bytes32') },
    primaryType: 'CancelAuthorization',
    message: { authorizer: OWNER, nonce: NUMBER },
  };
const held = (more: Partial<Both['held'][0]> = {}): Both['held'][0] => ({
  version: 1,
  amount: '12.500001',
  until: '2030-03-17T17:46:40.000Z',
  stopping: false,
  toStop: stop,
  terms: { payout: PAYOUT, second: SECOND, ends: String(ENDS), list: LIST },
  ...more,
});
const cancelled = (more: Partial<Both> = {}): Both =>
  asked({ state: 'withdrawn', waitsForMe: false, toSign: null, terms: null, held: [held()], ...more });

// Catches: a wallet that ends another payment of theirs, or pays something, where it should only end the payout they cancelled.
it('a cancelled payout is ended by its own number, and the wallet signs nothing else for it', () => {
  expect(wrongStop(held(), cancelled(), OWNER)).toBeNull();
  const but = (change: object) => held({ toStop: { ...stop, ...change } as never });
  const wrong = [
    but({ message: { authorizer: OWNER, nonce: `0x${'1'.repeat(64)}` } }),
    but({ message: { authorizer: EVE, nonce: NUMBER } }),
    but({ domain: { ...stop.domain, verifyingContract: EVE } }),
    but({ domain: { ...stop.domain, chainId: 8453 } }),
    held({ toStop: owners }),
    held({ toStop: null }),
    held({ terms: { ...held().terms, ends: String(ENDS + 1) } }),
    held({ terms: { ...held().terms, list: `0x${'1'.repeat(64)}` } }),
  ];
  wrong.forEach((one, i) => expect(wrongStop(one, cancelled(), OWNER), String(i)).toMatch(/Nothing was signed/));
  expect(wrongStop(held(), cancelled(), EVE)).toMatch(/Nothing was signed/);
  // The list it is said to be is the one on the screen.
  expect(wrongStop(held(), cancelled({ lines: [asked().lines[0]!] }), OWNER)).toMatch(/Nothing was signed/);
});

// Catches: a cancel that the page calls failed because the wallet declined, or dollars of it that nobody can have back before tomorrow.
it('a cancel stands whatever the wallet says, and its dollars can be released again after it', async () => {
  const back = cancelled({ held: [] }),
    answers = { [`${AT}/withdraw`]: () => ok(cancelled()), [`${AT}/stop`]: () => ok(back) };
  const fine = desk(answers);
  expect(await fine.engine.takeBack(ID)).toMatchObject({ is: { state: 'withdrawn', held: [] } });
  expect(fine.calls).toEqual([
    [`${AT}/withdraw`, {}],
    [`${AT}/stop`, { version: 1, signature: '0x11' }],
  ]);
  const declined = desk(answers);
  declined.sign.mockImplementation(async () => ({ status: 'rejected' }));
  const kept = await declined.engine.takeBack(ID);
  expect(kept).toMatchObject({ is: { state: 'withdrawn', held: [{ amount: '12.500001' }] } });
  expect(declined.calls).toHaveLength(1);
  const { is: page } = kept as { is: RoomPayout };
  expect(await declined.engine.release(page)).toMatchObject({ refused: 'next.wallet_rejected' });
  declined.sign.mockImplementation(async () => ({ status: 'signed', signature: '0x11' }));
  expect(await declined.engine.release(page)).toMatchObject({ is: { held: [] } });
  // One that nobody had signed asks the wallet for nothing.
  const unsigned = desk({ [`${AT}/withdraw`]: () => ok(back) });
  await unsigned.engine.takeBack(ID);
  expect(unsigned.sign).not.toHaveBeenCalled();
});

// Catches: an answer for the person before, shown to whoever is signed in by now.
it('what comes back after somebody else signed in is shown to nobody', async () => {
  // While the wallet gives the dollars of a cancelled one free.
  for (const act of ['takeBack', 'release'] as const) {
    const back = desk({
      [`${AT}/withdraw`]: () => ok(cancelled()),
      [`${AT}/stop`]: () => (back.becomes('somebody else'), ok(cancelled({ held: [] }))),
    });
    const answer = act === 'takeBack' ? back.engine.takeBack(ID) : back.engine.release(cancelled());
    expect(await answer, act).toMatchObject({ refused: 'next.other_account' });
  }
  const signing = desk({ [`${AT}/withdraw`]: () => ok(cancelled()) });
  signing.sign.mockImplementation(async () => (signing.becomes('somebody else'), { status: 'signed', signature: '0x11' }));
  expect(await signing.engine.takeBack(ID)).toMatchObject({ refused: 'next.other_account' });
  const one = desk({
    [AT]: () => (one.becomes('somebody else'), ok(asked())),
    '/v1/room/join/abc': () => (one.becomes('a third'), ok({})),
  });
  expect(await one.engine.look(ID)).toBeNull();
  expect(await one.engine.invitation('abc')).toMatchObject({ refused: 'next.other_account' });
});

it('says what waits for them, by name while it is one', () => {
  const room = (...waits: boolean[]): DeskRoom => ({
    limits: { people: 400, perPerson: '10000', perPayout: '250000', twoApproversFrom: '1000' },
    desk: null,
    approvesFor: [],
    payouts: waits.map((waitsForMe) => asked({ waitsForMe })),
  });
  expect(waitsSays(room())).toBeNull();
  expect(waitsSays(room(false))).toBeNull();
  expect(waitsSays(room(true, false))).toBe('January waits for your approval.');
  expect(waitsSays(room(true, true))).toBe('2 payouts wait for your approval.');
});

// Catches: a payout that Activity calls money sent to an unknown address, or that it lists beside itself under a second name.
it('names a payout in the list of what moved, for whoever paid it and for whoever got it, and adds no line', () => {
  const [mine, theirs] = [`0x${'a1'.repeat(32)}`, `0x${'b2'.repeat(32)}`];
  const by = paidOutIn({
    paid: [{ id: ID, transaction: mine, title: 'January', people: 10 }],
    received: [{ id: `84532:${theirs}:7`, firm: 'North Studio', title: 'January', amount: '250', at: '2027-01-02T00:00:00.000Z' }],
  });
  const move = (id: string, kind: 'in' | 'out', hash: string): Moved =>
    partial<Moved>({
      id,
      kind,
      asset: 'USDC',
      amount: '250',
      words: 'USDC',
      more: null,
      other: DESK.toLowerCase(),
      proof: { words: 'On Base', value: hash, link: null },
    });
  const all = betweenIn([move('out', 'out', mine), move('back', 'in', mine), move('in', 'in', theirs)], by);
  expect(all.map(({ id, words, more, opens }) => [id, words, more, opens])).toEqual([
    ['out', 'Paid 10 people', 'January', `payouts/${ID}`],
    ['back', 'Came back from a payout', 'January', undefined],
    ['in', 'Got paid by North Studio', 'January', undefined],
  ]);
});

// Catches: a payout to the payer's own second wallet that is called "Came back from a payout", as if it had failed (#23792).
it('calls a payout into another wallet of their own paid, and only what nobody could take came back', () => {
  const mine = `0x${'a1'.repeat(32)}`,
    said = (back: string | null, amount: string): string => {
      const by = paidOutIn({
          paid: [{ id: ID, transaction: mine, title: 'January', people: 2, firm: 'North Studio', back }],
          received: [],
        }),
        came = partial<Moved>({
          id: 'in',
          kind: 'in',
          asset: 'USDC',
          amount,
          other: DESK.toLowerCase(),
          proof: { words: '', value: mine, link: null },
        });
      return betweenIn([came], by)[0]!.words;
    };
  expect(said(null, '12.5')).toBe('Got paid by North Studio');
  expect(said('20.00', '12.5')).toBe('Got paid by North Studio');
  expect(said('20.00', '20')).toBe('Came back from a payout');
});

// Catches: "58.068" that the service has read, asked again as if it could be a thousand times as much.
it('says of an amount with parts of a cent that it was read', () => {
  const says = { level: 'error' as const, message: 'Write it so.' },
    { problems } = payoutOf({
      ...asked(),
      problems: [
        { ...says, line: 1, code: 'amount_too_fine' },
        { ...says, line: 2, code: 'amount_two_ways' },
      ],
    });
  expect(problems.map((one) => one.isTooFine === true)).toEqual([true, false]);
});
