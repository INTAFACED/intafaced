// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';

const at = vi.hoisted(() => ({
  user: 'TEST-user' as string | null,
  /** What our service said about the wallet it made; null: nothing yet. */
  said: null as { wallet: object | null; provider: object | null; first?: object; second?: 'offered' } | null,
  wallets: [] as { info: object; provider: object }[],
  opens: true,
  held: null as { provider: object } | null,
  problem: null as string | null,
  /** The wallets that say no when they are asked. */
  no: new Set<object>(),
  /** The wallets that were given a way to ask what lies on the chain. */
  asks: new Set<object>(),
  choice: null as string | null,
  passkeyHere: false,
  address: null as string | null,
  connect: vi.fn(async (wallet: { provider: object }) => {
    const no = at.no.has(wallet);
    Object.assign(at, { held: no ? null : wallet, problem: no ? 'connectRejected' : null });
  }),
}));
const wallet = (name: string, rdns: string, lets: boolean) => ({
  info: { uuid: `TEST-${name}`, name, rdns },
  provider: { TEST: name, request: async () => (lets ? ['0x1111111111111111111111111111111111111111'] : []) },
});
const OURS = wallet('INTAFACED wallet', 'com.intafaced.wallet', true);
/** The one they had before, which opens only with its passkey. */
const FIRST = wallet('INTAFACED wallet with a passkey', 'com.intafaced.wallet.first', false);
const METAMASK = wallet('MetaMask', 'io.metamask', false);
const RABBY = wallet('Rabby', 'io.rabby', true);
const store = (read: () => unknown) => ({ read, watch: () => () => undefined });

vi.mock('./services', () => ({
  userId: store(() => at.user),
  madeWallet: () => store(() => ({ data: at.said && { value: at.said }, failure: null, at: 0 })),
  made: store(() => at.said),
  walletNow: store(() => ({
    status: at.held ? 'connected' : 'disconnected',
    connected: at.held,
    problem: at.problem,
    wallets: at.wallets,
    address: at.held && at.address,
  })),
  choice: { ...store(() => at.choice), set: (next: string | null) => void (at.choice = next) },
  passkeyHere: { is: () => at.passkeyHere, set: () => void (at.passkeyHere = true) },
  signIn: store(() => ({ session: at.user && { userId: at.user }, restoring: false, restoreFailed: false })),
  wallet: {
    connect: at.connect,
    start: () => undefined,
    stop: () => undefined,
    startAfresh: () => void Object.assign(at, { held: null, wallets: [] }),
    switchNetwork: async () => undefined,
  },
}));
vi.mock('../../features/protocol/embedded-wallet/embedded-provider', () => ({
  EMBEDDED_WALLET_RDNS: 'com.intafaced.wallet',
  FIRST_WALLET_RDNS: 'com.intafaced.wallet.first',
  announce: (_target: unknown, one: typeof OURS) => {
    if (!at.wallets.includes(one)) at.wallets = [...at.wallets, one];
  },
}));
vi.mock('../../features/protocol/embedded-wallet/announced-wallet', () => ({
  announcedWallet: (_provider: object, _wallet: object, _name: string, _client: unknown, rdns?: string, read?: unknown) => {
    if (read) at.asks.add(rdns ? FIRST : OURS);
    return rdns ? FIRST : at.opens ? OURS : null;
  },
}));

beforeEach(() => {
  vi.resetModules();
  at.connect.mockClear();
  at.no.clear();
  at.asks.clear();
  Object.assign(at, {
    user: 'TEST-user',
    said: null,
    wallets: [METAMASK],
    opens: true,
    held: null,
    problem: null,
    choice: null,
    passkeyHere: false,
    address: null,
  });
});
const HAS_OURS = { wallet: {}, provider: {} };
const HAS_NONE = { wallet: null, provider: null };
const CAN_HAVE_ONE = { wallet: null, provider: {} };

// Catches: "Open your wallet" opening somebody's MetaMask, which signs from another address, while their own wallet was still loading.
it.each([
  ['nobody has said yet whether they have one of ours', null, true, null],
  ['they have one of ours', HAS_OURS, true, OURS],
  ['they have none of ours', HAS_NONE, true, METAMASK],
  ['they have one of ours that cannot be opened here', HAS_OURS, false, METAMASK],
])('opens the right wallet when %s', async (_what, said, opens, opened) => {
  Object.assign(at, { said, opens });
  const { connect } = await import('./wallet');
  const refused = await connect();
  if (!opened) expect(refused).toMatchObject({ refused: 'next.wallet_unread' });
  expect(at.connect.mock.calls.every(([one]) => one === opened)).toBe(true);
  expect(at.held).toBe(opened);
});

it('offers none before theirs has arrived', async () => {
  at.said = HAS_OURS;
  const { suggested } = await import('./wallet');
  expect(suggested()).toBe('unread');
  at.said = HAS_NONE;
  expect(suggested()).toBe(METAMASK);
});

// Catches: whoever just signed up read "You have no wallet yet. Create a wallet" for four seconds (seen on the beta), while theirs was being made.
it('asks nobody to create a wallet while theirs is being made, and asks again when none came of it', async () => {
  Object.assign(at, { said: CAN_HAVE_ONE, wallets: [] });
  const { isMaking, suggested, whileMaking } = await import('./wallet');
  const get = <T>(one: { read(): T }): T => one.read();
  let over = (): void => undefined;
  const work = whileMaking(() => new Promise<void>((done) => (over = done)));
  expect([suggested(), isMaking(get)]).toEqual(['unread', true]);
  // Somebody else at the same browser meanwhile isn't told of it.
  at.user = 'TEST-other';
  expect([suggested(), isMaking(get)]).toEqual(['choose', false]);
  at.user = 'TEST-user';
  over();
  await work;
  expect([suggested(), isMaking(get)]).toEqual(['choose', false]);
  await expect(whileMaking(() => Promise.reject(new Error('TEST')))).rejects.toThrow('TEST');
  expect(isMaking(get)).toBe(false);
});

const isPicking = async () => (await import('./wallet')).picking.read();
// Catches: with several wallets in the browser and none of ours, "Open your wallet" did nothing at all.
it.each([
  ['two others are here and none can be made', HAS_NONE, [METAMASK, RABBY]],
  ['one other is here and ours can be made', CAN_HAVE_ONE, [METAMASK]],
  ['none is here', HAS_NONE, []],
])('asks which one when %s', async (_what, said, wallets) => {
  Object.assign(at, { said, wallets });
  const { connect, suggested } = await import('./wallet');
  expect(suggested()).toBe('choose');
  expect(await isPicking()).toMatchObject({ value: false });
  expect(await connect()).toBeNull();
  expect(await isPicking()).toMatchObject({ value: true });
  expect(at.connect).not.toHaveBeenCalled();
});

it('goes on with the wallet they chose, on this device and at the next visit', async () => {
  Object.assign(at, { said: HAS_OURS, wallets: [METAMASK, RABBY] });
  const { connect, use } = await import('./wallet');
  await connect();
  expect(at.held).toBe(OURS);
  expect(await use(RABBY as never)).toBe('used');
  expect(at.choice).toBe('io.rabby');

  // the page opens again: it lets us in without a question, so nobody has to press
  vi.resetModules();
  at.held = null;
  const again = await import('./wallet');
  await again.connect();
  expect(at.held).toBe(RABBY);
  expect(await again.use(OURS as never)).toBe('used');
  expect(at.choice).toBeNull();
});

// Catches: a small file of its own for this last step. Everybody who is signed in waited for it, and only then the desk asked what this browser may do.
it('opens ours as soon as it is known, without another file', async () => {
  at.said = HAS_OURS;
  const { startWallet } = await import('./wallet');
  vi.stubGlobal('window', new EventTarget());
  startWallet();
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  expect(at.held).toBe(OURS);
});

// Catches: the money of the wallet we made shown to somebody who trades from another one that is still locked.
it('opens neither ours nor a locked one by itself when they chose the locked one', async () => {
  Object.assign(at, { said: HAS_OURS, choice: 'io.metamask' });
  const { startWallet, suggested } = await import('./wallet');
  vi.stubGlobal('window', new EventTarget());
  startWallet();
  await vi.waitFor(() => expect(at.wallets).toContain(OURS));
  vi.useFakeTimers();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.useRealTimers();
  expect(at.held).toBeNull();
  expect(suggested()).toBe(METAMASK);
  // it is gone from this browser: ours again
  at.wallets = [OURS];
  expect(suggested()).toBe(OURS);
});

it('keeps the wallet before it when the other one says no', async () => {
  Object.assign(at, { said: HAS_OURS });
  const { connect, use } = await import('./wallet');
  await connect();
  at.no.add(METAMASK);
  expect(await use(METAMASK as never)).toBe('declined');
  expect(at.held).toBe(OURS);
  expect(at.choice).toBeNull();
});

// Catches: a balance that loads for ever. They chose MetaMask once, it is locked, and nothing said so or led on.
it('says that the wallet they chose is closed, opens ours on a press, and opens theirs once it is unlocked', async () => {
  let unlock: (accounts: unknown) => void = () => {};
  const locked = {
    info: METAMASK.info,
    provider: {
      ...METAMASK.provider,
      on: (_: string, hear: typeof unlock) => void (unlock = hear),
      removeListener: () => void (unlock = () => {}),
    },
  };
  Object.assign(at, { said: HAS_OURS, wallets: [OURS, locked], choice: 'io.metamask' });
  const { shutNow, startWallet } = await import('./wallet');
  vi.stubGlobal('window', new EventTarget());
  expect(shutNow()).toBeNull();
  const stop = startWallet();
  await vi.waitFor(() => expect(shutNow()).not.toBeNull());
  expect(shutNow()).toMatchObject({
    name: 'MetaMask',
    line: 'MetaMask isn’t connected.',
    words: 'MetaMask isn’t connected, so your balance can’t be read.',
    other: { words: 'Use your INTAFACED wallet', ours: true },
    asks: false,
  });
  unlock([]);
  expect(at.held).toBeNull();
  unlock(['0x1111111111111111111111111111111111111111']);
  expect(at.held).toBe(locked);
  expect(shutNow()).toBeNull();
  // and without waiting for it: ours, from now on
  Object.assign(at, { held: null });
  await shutNow()!.other.start();
  expect([at.held, at.choice]).toEqual([OURS, null]);
  stop();
});

// Catches: "Connect it first" where the balance should stand, without a button. Theirs is open, and it was never allowed to trade.
it('has a way on beside a wallet that was never connected for trading', async () => {
  const { connect, neverConnected, use } = await import('./wallet');
  const { walletNow } = await import('./services');
  const get = ((one: { read(): unknown }) => one.read()) as never;
  Object.assign(at, { said: HAS_OURS });
  expect(walletNow.read()).toMatchObject({ status: 'disconnected' });
  expect(neverConnected(get)).toBeNull();
  await connect();
  expect(neverConnected(get)).toMatchObject({
    words: 'Your INTAFACED wallet isn’t connected for trading yet.',
    other: { words: 'Use another wallet' },
  });
  await use(RABBY as never);
  const shut = neverConnected(get)!;
  expect(shut).toMatchObject({ words: 'Rabby isn’t connected for trading yet.', other: { words: 'Use your INTAFACED wallet' } });
  // Why the last press changed nothing stands there, and not the same sentence as before it (seen with MetaMask on another network).
  expect(neverConnected(get, 'Rabby is on another network.')).toMatchObject({
    words: 'Rabby is on another network.',
    other: { words: 'Use your INTAFACED wallet' },
  });
  await shut.other.start();
  expect([at.held, at.choice]).toEqual([OURS, null]);
});

// Catches: a second tab that calls an unlocked wallet closed, because they have none of ours and nothing else opened it.
it('opens the wallet they chose when it lets the page in and there is none of ours', async () => {
  vi.useFakeTimers();
  try {
    Object.assign(at, { said: { wallet: null, provider: null }, wallets: [RABBY], choice: 'io.rabby' });
    const { shutNow, startWallet } = await import('./wallet');
    vi.stubGlobal('window', new EventTarget());
    const stop = startWallet();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(at.held).toBe(RABBY);
    expect(at.connect).toHaveBeenCalledTimes(1);
    expect(shutNow()).toBeNull();
    stop();
  } finally {
    vi.useRealTimers();
  }
});

// Catches: a press that ends in "another network" without saying which, or any way on.
it('names the network a wallet has to go to, and shows the other wallets', async () => {
  const held = { info: RABBY.info, provider: { request: async () => '0x1' } };
  Object.assign(at, { said: HAS_OURS, held, wallets: [held], address: '0x1111111111111111111111111111111111111111' });
  const { sign } = await import('./wallet');
  expect(await sign({ kind: 'message', message: 'TEST' }, 421614)).toMatchObject({
    reason: 'chain_mismatch',
    message:
      'Rabby is on another network. Switch it to Arbitrum Sepolia, or choose another wallet, then press again. Nothing was signed or sent.',
  });
  expect(await isPicking()).toMatchObject({ value: true });
});

// Catches: a second wallet that takes the first one's place in the list, or a page that goes on trading from the one nobody can open here.
it('opens the second wallet at once, and keeps the first one in the list', async () => {
  Object.assign(at, { said: { ...HAS_OURS, first: HAS_OURS }, held: FIRST, wallets: [FIRST] });
  const { isOurs, use, useOurs } = await import('./wallet');
  await useOurs(true);
  expect(at.held).toBe(OURS);
  expect(at.wallets).toEqual(expect.arrayContaining([OURS, FIRST]));
  expect([isOurs(OURS as never), isOurs(FIRST as never)]).toEqual([true, false]);
  // without it Home says "Your wallet couldn't be read" to somebody who comes back with the first one
  expect([...at.asks]).toEqual(expect.arrayContaining([OURS, FIRST]));
  // they go back to the first by their own choice, and this device remembers it
  expect(await use(FIRST as never)).toBe('used');
  expect(at.choice).toBe('com.intafaced.wallet.first');
});

// Catches: savings at the wallet they had before that the open one signs for, a wallet that closes for it, or one of somebody else that is asked.
it('has the wallet before sign one thing while the open one stays open', async () => {
  const [now, before] = ['0x1111111111111111111111111111111111111111', `0x${'e1'.repeat(20)}`];
  Object.assign(at, { said: { ...HAS_OURS, first: { provider: {}, wallet: { address: before } } }, address: now });
  const { connect, sign } = await import('./wallet');
  await connect();
  const asks = (answer: string) => {
    const asked: string[] = [];
    const request = async ({ method }: { method: string }) => {
      asked.push(method);
      return method === 'eth_chainId' ? '0x1' : method === 'personal_sign' ? '0x5161' : [answer];
    };
    return { asked, request };
  };
  const [first, open] = [asks(before), asks(now)];
  FIRST.provider.request = first.request as never;
  OURS.provider.request = open.request as never;
  expect(await sign({ kind: 'message', message: 'TEST' }, 1, before)).toEqual({ status: 'signed', signature: '0x5161' });
  expect([first.asked.includes('personal_sign'), open.asked, at.held]).toEqual([true, [], OURS]);
  first.asked.length = 0;
  const other = `0x${'c'.repeat(40)}`;
  expect(await sign({ kind: 'message', message: 'TEST' }, 1, other)).toMatchObject({ status: 'failed', reason: 'not_connected' });
  expect([first.asked, open.asked]).toEqual([[], []]);
});

// Catches: "Rejected in your wallet" as the last word to somebody whose passkey is on another device.
it.each([
  ['a second one is offered', 'offered' as const, true],
  ['none is', undefined, false],
])('opens the card after a passkey that didn’t open it, when %s', async (_what, second, opened) => {
  Object.assign(at, {
    said: { ...HAS_OURS, ...(second && { second }) },
    address: '0x1111111111111111111111111111111111111111',
    passkeyHere: true,
  });
  const { connect, sign } = await import('./wallet');
  await connect();
  OURS.provider.request = async () => {
    throw Object.assign(new Error('TEST'), { code: 4001 });
  };
  expect(await sign({ kind: 'message', message: 'TEST' }, 1)).toMatchObject({ status: 'rejected' });
  expect(await isPicking()).toMatchObject({ value: opened });
});

// Catches: a window of the browser about a passkey this device never had, before anybody says that there is a way without it.
it('shows the card before it asks for a passkey that never opened here, and asks once they say it is here', async () => {
  Object.assign(at, { said: { ...HAS_OURS, second: 'offered' }, address: '0x1111111111111111111111111111111111111111' });
  const { connect, pick, sign, use } = await import('./wallet');
  await connect();
  const asked = vi.fn(async () => {
    throw Object.assign(new Error('TEST'), { code: 4001 });
  });
  OURS.provider.request = asked;
  expect(await sign({ kind: 'message', message: 'TEST' }, 1)).toMatchObject({ status: 'failed', reason: 'not_connected' });
  expect(asked).not.toHaveBeenCalled();
  expect(await isPicking()).toMatchObject({ value: true });
  pick(false);
  await use(OURS as never);
  expect(await sign({ kind: 'message', message: 'TEST' }, 1)).toMatchObject({ status: 'rejected' });
  expect(asked).toHaveBeenCalled();
});

// Catches: a press that needs a signature and leads nowhere, because another wallet was chosen on this device and stays shut.
it('shows the card when a signature is needed and no wallet is open, and goes on once ours was opened there', async () => {
  Object.assign(at, { said: HAS_OURS, choice: 'io.metamask', address: '0x1111111111111111111111111111111111111111' });
  const { pick, sign, use } = await import('./wallet');
  expect(await sign({ kind: 'message', message: 'TEST' }, 1)).toMatchObject({
    reason: 'not_connected',
    message: 'Your wallet isn’t open here. Open it on the card, then press again.',
  });
  expect(await isPicking()).toMatchObject({ value: true });
  const asked = vi.fn(async () => {
    throw Object.assign(new Error('TEST'), { code: 4001 });
  });
  OURS.provider.request = asked;
  await use(OURS as never);
  expect(await sign({ kind: 'message', message: 'TEST' }, 1)).toMatchObject({ status: 'rejected' });
  expect(asked).toHaveBeenCalled();
  // Nobody is signed in: there is no card to show.
  pick(false);
  Object.assign(at, { user: null, held: null });
  expect(await sign({ kind: 'message', message: 'TEST' }, 1)).toMatchObject({ message: 'No wallet is connected.' });
  expect(await isPicking()).toMatchObject({ value: false });
});

// Catches: "Show my trades" that asks a visitor's wallet before the press, wants a signature from it, or takes it as the wallet of this tab.
it('gets a visitor their own address and nothing else from a wallet', async () => {
  const address = `0x${'a'.repeat(40)}`,
    asked: string[] = [],
    one = (name: string, answer: () => unknown) => ({
      info: { uuid: name, name, rdns: name },
      provider: { request: async ({ method }: { method: string }) => (asked.push(method), answer()) },
    }),
    says = [
      one('  Yes  ', () => [address]),
      one('Empty', () => []),
      one('Wrong', () => ['bitcoin:abc']),
      one('No', () => {
        throw Object.assign(new Error('TEST'), { code: 4001 });
      }),
    ];
  Object.assign(at, { user: null, wallets: says });
  const { ownWallets } = await import('./wallet');
  const all = ownWallets();
  expect([all.map((x) => x.name), asked]).toEqual([['Yes', 'Empty', 'Wrong', 'No'], []]);
  expect(await Promise.all(all.map((x) => x.address()))).toEqual([address, null, null, null]);
  expect(new Set(asked)).toEqual(new Set(['eth_requestAccounts']));
  expect([at.connect.mock.calls, at.held]).toEqual([[], null]);
  at.user = 'TEST-user';
  expect(ownWallets()).toEqual([]);
});

// Catches: "Paying…" for minutes, while the question stands in MetaMask behind another window and nobody says so.
it('says at once that a wallet they brought waits for their yes, and after no answer that its question may still stand there', async () => {
  const ME = '0x1111111111111111111111111111111111111111',
    open: ((signature: string) => void)[] = [],
    theirs = {
      info: METAMASK.info,
      provider: {
        request: async ({ method }: { method: string }) =>
          method === 'eth_chainId' ? '0x14a34' : method === 'eth_accounts' ? [ME] : new Promise((yes) => open.push(yes)),
      },
    };
  Object.assign(at, { held: theirs, address: ME });
  const { askingThem, sign } = await import('./wallet'),
    asks = (message: string) => sign({ kind: 'message', message }, 84532);
  vi.useFakeTimers();
  try {
    const first = asks('one');
    expect(askingThem.read()).toMatchObject({ value: { name: 'MetaMask', older: false } });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(await first).toMatchObject({
      reason: 'timeout',
      message: expect.stringContaining('MetaMask didn’t answer in time. Nothing was sent. The question may still be open there'),
    });
    expect(askingThem.read()).toMatchObject({ value: null });
    const next = asks('two');
    expect(askingThem.read()).toMatchObject({ value: { older: true } });
    await vi.advanceTimersByTimeAsync(1);
    open[1]!('0x22');
    expect(await next).toEqual({ status: 'signed', signature: '0x22' });
    expect(askingThem.read()).toMatchObject({ value: null });
  } finally {
    vi.useRealTimers();
  }
});

// Catches: a question they went back from that goes on holding the page, and "Waiting for MetaMask" over a payment from the other wallet.
it('waits no more for a wallet they went back from, and says that its question counts for nothing', async () => {
  const ME = '0x1111111111111111111111111111111111111111',
    answers: ((signature: string) => void)[] = [],
    provider = {
      request: async ({ method }: { method: string }) =>
        method === 'eth_chainId' ? '0x14a34' : method === 'eth_accounts' ? [ME] : new Promise((yes) => answers.push(yes)),
    };
  Object.assign(at, { held: { info: METAMASK.info, provider }, address: ME });
  const { askingThem, sign } = await import('./wallet'),
    gone = new AbortController(),
    first = sign({ kind: 'message', message: 'one' }, 84532, undefined, gone.signal);
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  expect(askingThem.read()).not.toMatchObject({ value: { stays: true } });
  gone.abort();
  expect(await first).toEqual({ status: 'rejected' });
  expect(askingThem.read()).toMatchObject({ value: { name: 'MetaMask', left: true } });
  answers[0]!('0x11');
  await vi.waitFor(() => expect(askingThem.read()).toMatchObject({ value: null }));
  // Asked without a way back, as for what it sends by itself: every page hears that.
  const sends = sign({ kind: 'transaction', to: ME, value: '0x0' }, 84532);
  expect(askingThem.read()).toMatchObject({ value: { name: 'MetaMask', stays: true } });
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]!(`0x${'22'.repeat(32)}`);
  expect(await sends).toMatchObject({ status: 'sent' });
});
// Catches: "Rejected in your wallet" to somebody who rejected nothing.
it('tells a wallet that was cut off from one in which they said no', async () => {
  const ME = '0x1111111111111111111111111111111111111111';
  for (const [left, said] of [
    [[ME], { status: 'rejected' }],
    [[], { status: 'failed', message: 'MetaMask isn’t connected any more. Nothing was sent.' }],
  ] as const) {
    let accounts: readonly string[] = [ME];
    const provider = {
      request: async ({ method }: { method: string }) => {
        if (method === 'eth_chainId') return '0x14a34';
        if (method === 'eth_accounts') return accounts;
        accounts = left;
        throw Object.assign(new Error('TEST'), { code: 4001 });
      },
    };
    Object.assign(at, { held: { info: METAMASK.info, provider }, address: ME });
    const { sign } = await import('./wallet');
    expect(await sign({ kind: 'message', message: 'one' }, 84532)).toMatchObject(said);
  }
});
