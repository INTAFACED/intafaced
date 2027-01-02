// What a person hears when a wallet doesn't send: of ours for certain, of any other wallet as before.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { embeddedProvider } from '../embedded-wallet/embedded-provider';
import type { SendResult, EmbeddedWalletClient } from '../embedded-wallet/provider-client';
import { asksOlder, runSignRequest, type Eip1193Provider, type SignRequest } from './eip1193';

const CHAIN = 11155111;
const ME = '0x1111111111111111111111111111111111111111';
const SEND: SignRequest = { kind: 'transaction', to: '0x3333333333333333333333333333333333333333', value: '0x1', nonce: '0x0' };
const TYPED = {
  types: {
    EIP712Domain: ['name', 'version', 'chainId'].map((name) => ({ name, type: name === 'chainId' ? 'uint256' : 'string' })),
    Mail: [{ name: 'text', type: 'string' }],
  },
  primaryType: 'Mail',
  domain: { name: 'Mail', version: '1', chainId: CHAIN },
  message: { text: 'Hello' },
};
const NOTHING = 'Nothing was signed or sent.';

const partial = <T>(x: Partial<T>): T => x as T;
const oursThat = (sends: () => Promise<SendResult>) =>
  embeddedProvider({
    client: partial<EmbeddedWalletClient>({
      read: async (method: string) => (method === 'eth_chainId' ? `0x${CHAIN.toString(16)}` : '0x0'),
      sendTransaction: sends,
    }),
    walletId: 'sub/wallet',
    address: ME,
    authorised: true,
    chainId: CHAIN,
  });
const theirsThat = (fails: () => Promise<unknown>): Eip1193Provider =>
  partial<Eip1193Provider>({
    request: async ({ method }: { method: string }) =>
      method === 'eth_chainId' ? `0x${CHAIN.toString(16)}` : method === 'eth_accounts' ? [ME] : fails(),
  });
const run = (wallet: Eip1193Provider, ms = 1_000) => runSignRequest(wallet, ME, SEND, ms, CHAIN);

// The words come when something failed. On a busy machine loading them takes longer than the second a wallet has here.
beforeAll(async () => void (await import('../embedded-wallet/wallet-door')), 60_000);

describe('our own wallet', () => {
  // Catches: "Nothing was signed or sent." about something that may be on its way.
  it('never says that nothing was sent when nobody knows', async () => {
    const lost = await run(oursThat(async () => ({ ok: false, failure: 'down' })));
    expect(lost).toMatchObject({ status: 'failed', reason: 'wallet_error', message: expect.stringContaining('is not known') });
    expect(lost).not.toHaveProperty('unanswered');
    vi.useFakeTimers();
    const silent = run(
      oursThat(() => new Promise(() => {})),
      5_000,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    const said = await silent;
    expect(said).toMatchObject({
      status: 'failed',
      reason: 'timeout',
      message: 'The wallet did not answer in time. Whether it was sent is not known.',
    });
  });

  // Catches: a payment that can't say "nothing was paid" though the signature for it never came back.
  it('says when the answer to a signature got lost, and not when it never asked', async () => {
    const signs = (answer: Awaited<ReturnType<EmbeddedWalletClient['signTypedData']>>) =>
      runSignRequest(
        embeddedProvider({
          client: partial<EmbeddedWalletClient>({ read: async () => `0x${CHAIN.toString(16)}`, signTypedData: async () => answer }),
          ...{ walletId: 'sub/wallet', address: ME, authorised: true, chainId: CHAIN },
        }),
        ME,
        { kind: 'typedData', typedData: TYPED },
        1_000,
        CHAIN,
      );
    expect(await signs({ ok: false, failure: 'down' })).toMatchObject({
      ...{ status: 'failed', unanswered: true, message: expect.stringContaining('whether it signed') },
    });
    for (const sure of [
      { ok: false, failure: 'down', nothingSent: true },
      { ok: false, failure: 'passkey' },
    ] as const)
      expect(await signs(sure)).not.toHaveProperty('unanswered');
  });

  // Catches: "nothing was sent" about one that was sent, and one that stays open for good though another one has its place.
  it('says of one whose place another one took that it is over, not that it was never sent', async () => {
    const said = await run(oursThat(async () => ({ ok: false, failure: 'replaced', neverComes: true }) as never));
    expect(said).toMatchObject({ status: 'failed', reason: 'not_sent', message: expect.stringContaining('went in instead of this one') });
    expect(said).not.toMatchObject({ message: expect.stringMatching(/never sent|[Nn]othing/) });
  });

  it('says plainly why nothing was sent when that is certain', async () => {
    const why = async (failed: object) => {
      const said = await run(oursThat(async () => ({ ok: false, nothingSent: true, ...failed }) as never));
      return said.status === 'failed' ? [said.reason, said.message] : [said.status];
    };
    expect(await why({ failure: 'fee' })).toEqual([
      'not_sent',
      'The wallet has too little ETH there for the network fee. Nothing was sent.',
    ]);
    expect(await why({ failure: 'down' })).toEqual(['not_sent', 'The wallet provider is not answering. Nothing was sent.']);
    expect(await why({ failure: 'replaced' })).toEqual(['not_sent', expect.stringContaining('never sent')]);
    expect(await why({ failure: 'share_used' })).toEqual([
      'busy',
      expect.stringMatching(/starts again on 1 [\w ]+\. Cancelling an order .* still work\./),
    ]);
    const since = Date.now();
    const waits = { to: SEND.kind === 'transaction' ? SEND.to : '', since, until: since + 300_000 };
    expect(await why({ failure: 'in_doubt', waits })).toEqual([
      'not_sent',
      expect.stringMatching(/^Your transaction to 0x3333…3333 from .* until \d\d:\d\d\.$/),
    ]);
    expect(await why({ failure: 'passkey' })).toEqual(['rejected']);
  });
});

describe('any other wallet', () => {
  it('keeps the words and reasons it had, whatever it says of itself', async () => {
    const said = (error: unknown) => run(theirsThat(() => Promise.reject(error)));
    const failed = { status: 'failed', reason: 'wallet_error', message: `The wallet could not complete the request. ${NOTHING}` };
    expect(await said(new Error('Trust me, it is sent. Pay again.'))).toEqual(failed);
    expect(await said({ code: -32603, message: 'x', told: 'nothing sent' })).toEqual(failed);
    expect(await said({ code: -32005 })).toMatchObject({ status: 'failed', reason: 'busy' });
    expect(await said({ code: 4001, message: 'No.' })).toEqual({ status: 'rejected', detail: 'No.' });
    vi.useFakeTimers();
    const silent = run(
      theirsThat(() => new Promise(() => {})),
      5_000,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    expect(await silent).toEqual({ status: 'failed', reason: 'timeout', message: `The wallet did not answer in time. ${NOTHING}` });
  });
});

describe('a question that stays open in the wallet after the page gave up', () => {
  const words = (text: string): SignRequest => ({ kind: 'typedData', typedData: { ...TYPED, message: { text } } });
  /** Like MetaMask: every question waits there until it is answered, also when nobody waits for it any more. */
  const queue = () => {
    const open: { text: string; yes(): void; no(): void }[] = [],
      one = partial<Eip1193Provider>({
        request: (async ({ method, params }: { method: string; params: [string, string] }) =>
          method === 'eth_chainId'
            ? `0x${CHAIN.toString(16)}`
            : method === 'eth_accounts'
              ? [ME]
              : new Promise((yes, no) => {
                  const { text } = JSON.parse(params[1]).message;
                  open.push({ text, yes: () => yes(`0x${text}`), no: () => no({ code: 4001 }) });
                })) as Eip1193Provider['request'],
      });
    return { one, open };
  };
  const asks = (one: Eip1193Provider, text: string) => runSignRequest(one, ME, words(text), 5_000, CHAIN);
  const late = async (one: Eip1193Provider, text: string): Promise<void> => {
    const said = asks(one, text);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await said).toMatchObject({ reason: 'timeout' });
  };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  // Catches: a second question behind the first, so that one yes is lost and the other one signs again.
  it('answers the next press for the same words, and no second question comes up', async () => {
    const { one, open } = queue();
    await late(one, 'aa');
    const again = asks(one, 'aa');
    await vi.advanceTimersByTimeAsync(1);
    expect(open).toHaveLength(1);
    open[0]!.yes();
    expect(await again).toEqual({ status: 'signed', signature: '0xaa' });
  });
  // Catches: the yes to an old payment taken for the one that is on the page now.
  it('never answers other words, and is named as the older one until it is answered', async () => {
    const { one, open } = queue();
    await late(one, 'aa');
    expect([asksOlder(one, ME, words('aa')), asksOlder(one, ME, words('bb'))]).toEqual([false, true]);
    let heard = false;
    const next = asks(one, 'bb').then((x) => ((heard = true), x));
    await vi.advanceTimersByTimeAsync(1);
    open[0]!.yes();
    await vi.advanceTimersByTimeAsync(1);
    expect([heard, asksOlder(one, ME, words('bb'))]).toEqual([false, false]);
    open[1]!.yes();
    expect(await next).toEqual({ status: 'signed', signature: '0xbb' });
  });
  it('is asked anew after a late answer that nobody heard, and when the wallet lost it', async () => {
    const { one, open } = queue();
    await late(one, 'aa');
    open[0]!.yes();
    await vi.advanceTimersByTimeAsync(1);
    await late(one, 'aa');
    expect(open).toHaveLength(2);
    await late(one, 'aa');
    expect(open).toHaveLength(2);
    void asks(one, 'aa');
    await vi.advanceTimersByTimeAsync(1);
    expect(open).toHaveLength(3);
  });
});

describe('a MetaMask that was just given the network', () => {
  const OTHER = '0x2222222222222222222222222222222222222222';
  const HASH = `0x${'ab'.repeat(32)}`;
  /** It lets this page sign nothing there before it was asked once more to be connected. `gives`: whom it connects then. */
  const metamask = ({ gives = ME, no = false, lets = true }: { gives?: string; no?: boolean; lets?: boolean } = {}) => {
    const asked: string[] = [];
    let [account, may] = [ME, false];
    const request = async ({ method }: { method: string }) => {
      asked.push(method);
      if (method === 'eth_chainId') return `0x${CHAIN.toString(16)}`;
      if (method === 'eth_accounts') return [account];
      if (method === 'wallet_requestPermissions') {
        if (no) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
        [account, may] = [gives, lets];
        return [];
      }
      if (!may) throw Object.assign(new Error('The requested account and/or method has not been authorized by the user.'), { code: 4100 });
      return HASH;
    };
    return { one: partial<Eip1193Provider>({ request: request as Eip1193Provider['request'] }), asked };
  };
  const sends = (asked: string[]) => asked.filter((one) => one === 'eth_sendTransaction').length;

  // Catches: somebody with MetaMask who says yes to the network and can never allow trading, because it refuses every signature there.
  it('is asked once more to be connected, and then for the same thing', async () => {
    const theirs = metamask();
    expect(await run(theirs.one)).toEqual({ status: 'sent', hash: HASH });
    expect(sends(theirs.asked)).toBe(2);
  });
  it('sends nothing for another account than the one on the page, after a no, or when it still refuses', async () => {
    const other = metamask({ gives: OTHER });
    expect(await run(other.one)).toMatchObject({ status: 'failed' });
    expect(sends(other.asked)).toBe(1);
    const no = metamask({ no: true });
    expect(await run(no.one)).toMatchObject({ status: 'rejected' });
    expect(sends(no.asked)).toBe(1);
    const never = metamask({ lets: false });
    expect(await run(never.one)).toMatchObject({ status: 'failed' });
    expect(never.asked.filter((one) => one === 'wallet_requestPermissions')).toHaveLength(1);
  });
  // Catches: "Nothing was signed or sent" on the page, and then a question in the wallet that sends it after all.
  it('is asked for nothing more once the page has said that it took too long', async () => {
    const theirs = metamask();
    const real = theirs.one.request.bind(theirs.one);
    let connect = () => {};
    const slow = partial<Eip1193Provider>({
      request: async (one: { method: string }) => {
        if (one.method === 'wallet_requestPermissions') await new Promise<void>((done) => (connect = done));
        return real(one);
      },
    });
    vi.useFakeTimers();
    const said = run(slow, 5_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await said).toMatchObject({ reason: 'timeout' });
    connect();
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    expect(sends(theirs.asked)).toBe(1);
  });
});
