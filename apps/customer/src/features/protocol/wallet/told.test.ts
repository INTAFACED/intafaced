// What a person hears when a wallet doesn't send: of ours for certain, of any other wallet as before.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { embeddedProvider } from '../embedded-wallet/embedded-provider';
import type { SendResult, EmbeddedWalletClient } from '../embedded-wallet/provider-client';
import { runSignRequest, type Eip1193Provider, type SignRequest } from './eip1193';

const CHAIN = 11155111;
const ME = '0x1111111111111111111111111111111111111111';
const SEND: SignRequest = { kind: 'transaction', to: '0x3333333333333333333333333333333333333333', value: '0x1', nonce: '0x0' };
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
      'The wallet has too little ETH there for the network’s fee. Nothing was sent.',
    ]);
    expect(await why({ failure: 'down' })).toEqual(['not_sent', 'The wallet provider is not answering. Nothing was sent.']);
    expect(await why({ failure: 'replaced' })).toEqual(['not_sent', expect.stringContaining('never sent')]);
    expect(await why({ failure: 'share_used' })).toEqual([
      'busy',
      expect.stringMatching(/starts again on 1 [\w ]+\. Stopping an order .* still work\./),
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
