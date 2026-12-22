// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountModeState } from './AccountMode';
import { TestVenueProvider } from '../venue/venue.testkit';

const OWNER = '0x1111111111111111111111111111111111111111';
const run = vi.fn();
const resend = vi.fn();
const usdc = (free: string) => [{ asset: 'USDC', free, locked: '0', total: free }];
const accountMode = vi.fn(async () => ({
  ok: true as const,
  data: {
    asOf: '2026-11-29T00:00:10.000Z',
    value: { mode: 'standard' as const, spot: usdc('0'), perps: usdc('100'), actions: null },
  },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { SpotShortOffer, AccountModePanel } = await import('./AccountMode');

const standard: AccountModeState = {
  state: 'known',
  asOf: '2026-11-29T00:00:00.000Z',
  read: { mode: 'standard', spot: usdc('0'), perps: usdc('100'), actions: null },
};
const accepted = {
  kind: 'outcome' as const,
  outcome: { definite: true as const, accepted: true as const, venueRef: null, order: null, asOf: '2026-11-29T00:00:05.000Z' },
  reused: false,
  clientOrderId: null,
  nonce: '1',
};
const unknown = { kind: 'unknown' as const, clientOrderId: null, nonce: '1' };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  run.mockReset();
  resend.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () =>
  act(async () => {
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
  });
const offer = () =>
  act(async () =>
    root.render(
      <TestVenueProvider api={{ accountMode }} actions={{ run, resend }}>
        <SpotShortOffer owner={OWNER} venueName="TEST venue" mode={standard} lock="46.023" onLanded={() => {}} />
      </TestVenueProvider>,
    ),
  );
const reviewKey = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[data-testid="spot-move-review"] button')].find((b) => b.textContent === name);
const askForMove = () => act(async () => q('spot-short-move')!.click());
const confirmMove = async () => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
  await act(async () => {
    reviewKey('Confirm move')!.click();
    reviewKey('Confirm move')?.click();
  });
};
const askAndConfirm = async () => {
  await askForMove();
  await confirmMove();
};
const keyOf = (call: unknown[]) => (call[0] as { moveKey: string }).moveKey;

describe('a perps-to-spot move asked for on the spot ticket', () => {
  // Catches: USDC leaving the margin side on the first press, or a double press on Confirm moving it twice; the press and the send are run-time order no type or lint sees.
  it('shows what it moves and what stays in perps, and sends once, only after Confirm', async () => {
    run.mockResolvedValue(accepted);
    await offer();
    await askForMove();
    expect(run).not.toHaveBeenCalled();
    const review = document.querySelector('[data-testid="spot-move-review"]')!;
    expect(review.querySelector('[data-line="amount"]')?.textContent).toBe('46.023 USDC');
    expect(review.querySelector('[data-line="perps"]')?.textContent).toBe('53.977 USDC');
    expect(review.textContent).toContain('no longer counts as margin for the positions you hold there');
    await confirmMove();
    await settle();
    expect(run.mock.calls.map(([intent]) => intent)).toMatchObject([
      { kind: 'spot_perps_transfer', direction: 'perps_to_spot', asset: 'USDC', amount: '46.023' },
    ]);
    expect(resend).not.toHaveBeenCalled();
  });

  // Catches: going back from the review sending the move or leaving the key dead.
  it('moves nothing when the person goes back, and can be asked for again', async () => {
    await offer();
    await askForMove();
    await act(async () => reviewKey('Cancel')!.click());
    expect(reviewKey('Confirm move')).toBeUndefined();
    await askForMove();
    expect(reviewKey('Confirm move')).toBeDefined();
    expect(run).not.toHaveBeenCalled();
  });

  // Catches: a review drawn from figures nobody read, so the person confirms a guess of what stays in perps.
  it('says so and opens no review when the balances can’t be read', async () => {
    accountMode.mockRejectedValueOnce(new Error('TEST gone'));
    await offer();
    await askForMove();
    expect(q('spot-short-unread')?.textContent).toBe(
      'TEST venue didn’t give your spot and perps balances, so there is nothing to confirm. Nothing was signed.',
    );
    expect(reviewKey('Confirm move')).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });
});

describe('a perps-to-spot move the wallet never signed', () => {
  it('never says it was sent', async () => {
    run.mockResolvedValue({ kind: 'wallet_failed', message: 'the wallet provider is not answering' });
    await offer();
    await askAndConfirm();
    const line = q('spot-short-result')?.textContent ?? '';
    expect(line).not.toMatch(/Sent/);
    expect(line).toBe('Your wallet couldn’t sign: the wallet provider is not answering. Nothing was signed or sent.');
  });

  it('is offered again as the same move, under the same key', async () => {
    run.mockResolvedValue({ kind: 'wallet_failed', message: '' });
    resend.mockResolvedValue(accepted);
    await offer();
    await askAndConfirm();
    expect(q('spot-short-result')?.textContent).toBe('Your wallet couldn’t sign. Nothing was signed or sent.');
    await askAndConfirm();
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(resend).toHaveBeenCalledTimes(1);
    expect(keyOf(resend.mock.calls[0]!)).toBe(keyOf(run.mock.calls[0]!));
    expect(q('spot-short')?.dataset.state).toBe('landed');
  });

  it('waiting on another wallet prompt says nothing has been sent', async () => {
    run.mockResolvedValue({ kind: 'waiting' });
    await offer();
    await askAndConfirm();
    expect(q('spot-short-result')?.textContent).toBe(
      'Your wallet is already asking you to sign this move elsewhere. Nothing is sent until you sign there.',
    );
  });
});

describe('a perps-to-spot move whose answer was lost', () => {
  it('is followed by its own key until the venue answers', async () => {
    run.mockResolvedValue(unknown);
    resend.mockResolvedValue(accepted);
    await offer();
    await askAndConfirm();
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(resend).toHaveBeenCalled();
    for (const call of resend.mock.calls) expect(keyOf(call)).toBe(keyOf(run.mock.calls[0]!));
    expect(q('spot-short')?.dataset.state).toBe('landed');
  });

  it('says the venue has not answered, and its button asks about the same move', async () => {
    run.mockResolvedValue(unknown);
    resend.mockResolvedValue(unknown);
    await offer();
    await askAndConfirm();
    await settle();
    expect(q('spot-short-result')?.textContent).toBe(
      'Sent, with no answer from TEST venue so far. We keep asking it about this same move; nothing new is signed, and Review stays off until it answers.',
    );
    expect(q('spot-short-move')?.textContent).toBe('Ask TEST venue about this move again');
    await askForMove();
    expect(reviewKey('Confirm move')).toBeUndefined();
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    for (const call of resend.mock.calls) expect(keyOf(call)).toBe(keyOf(run.mock.calls[0]!));
  });
});

describe('the trading account’s move whose answer was lost', () => {
  const panel = () =>
    act(async () =>
      root.render(
        <TestVenueProvider api={{ accountMode }} actions={{ run, resend }}>
          <AccountModePanel owner={OWNER} venue={{ id: 'test', name: 'TEST venue' }} balances={null} onChanged={() => {}} />
        </TestVenueProvider>,
      ),
    );
  const enter = async (value: string) => {
    const input = (q('mode-move-amount')!.querySelector('input') ?? q('mode-move-amount')) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('offers no new Review, only the same move, until the venue answers', async () => {
    run.mockResolvedValue(unknown);
    resend.mockResolvedValue(unknown);
    await panel();
    await settle();
    await enter('1');
    await act(async () => q('mode-move-review')!.click());
    await act(async () => q('mode-move-sign')!.click());
    await settle();
    expect(q('mode-move-result')?.textContent).toContain('no answer from TEST venue so far');
    expect(q('mode-move-result')?.textContent).not.toContain('waiting for');
    const review = (q('mode-move-review')!.closest('button') ?? q('mode-move-review')) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    expect(q('mode-move-again')?.textContent).toBe('Ask TEST venue about this move again');
    await act(async () => q('mode-move-again')!.click());
    await settle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(resend).toHaveBeenCalled();
    for (const call of resend.mock.calls) expect(keyOf(call)).toBe(keyOf(run.mock.calls[0]!));
  });

  it('shows the venue’s answer once the follow reads it', async () => {
    run.mockResolvedValue(unknown);
    resend.mockResolvedValue(accepted);
    await panel();
    await settle();
    await enter('1');
    await act(async () => q('mode-move-review')!.click());
    await act(async () => q('mode-move-sign')!.click());
    await settle();
    expect(q('mode-move-result')?.dataset.accepted).toBe('true');
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('sent again after the venue accepted, reads the first answer back and says nothing more moved', async () => {
    run.mockResolvedValueOnce(accepted).mockResolvedValueOnce({ ...accepted, reused: true });
    await panel();
    await settle();
    await enter('1');
    await act(async () => q('mode-move-review')!.click());
    await act(async () => q('mode-move-sign')!.click());
    await settle();
    expect(q('mode-move-again')?.textContent).toBe('Send this move again');
    await act(async () => q('mode-move-again')!.click());
    await settle();
    expect(resend).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(2);
    expect(keyOf(run.mock.calls[1]!)).toBe(keyOf(run.mock.calls[0]!));
    expect(q('mode-move-again-same')?.textContent).toBe('Already sent: nothing more moved. This is the first move’s result.');
  });
});
