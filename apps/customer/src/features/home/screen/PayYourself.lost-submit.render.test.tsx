// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';

const OWNER = '0x1111111111111111111111111111111111111111';
const PAY_IN = '0x2222222222222222222222222222222222222222';
const SUMMARY = {
  payIn: {
    label: 'TEST',
    chainId: 84532,
    token: '0x3333333333333333333333333333333333333333',
    tokenDecimals: 6,
    address: PAY_IN,
    asset: 'USDC',
    confirmations: 3,
  },
  partnerFee: null,
  realised: { since: '2026-12-01T00:00:00.000Z', asOf: '2026-12-04T00:00:00.000Z', amount: '10', owner: OWNER },
  moves: [],
  credits: [],
  rule: null,
};
const rest = vi.fn(async (path: string, _schema?: unknown, _opts?: unknown) => {
  if (path === '/venue/status') return { ok: true, data: { enabled: false } };
  if (path === '/venue/account-summary') return { ok: true, data: { asOf: '2026-12-04T00:00:00.000Z', value: { asset: 'USDC' } } };
  if (path === '/venue/withdrawal-terms')
    return {
      ok: true,
      data: {
        asOf: '2026-12-04T00:00:00.000Z',
        value: { asset: 'USDC', fee: { known: true, value: '1' }, networkFee: { known: false }, arrivalSeconds: null },
      },
    };
  if (path === '/venue/prepare')
    return {
      ok: true,
      data: {
        actionKey: 'action-1',
        prepared: {
          nonce: '1764806400000',
          digest: '0xd1',
          typedData: { domain: { name: 'TEST', chainId: 1 }, types: {}, primaryType: 'X', message: {} },
        },
      },
    };
  if (path === '/venue/submit') return { ok: false, reason: 'uncertain', message: 'the answer was lost' };
  throw new Error(`unexpected ${path}`);
});
const call = vi.fn(async () => ({ ok: true, data: {} }));
vi.mock('../../money', async (actual) => ({
  ...(await actual<typeof import('../../money')>()),
  StepUpConfirm: (p: { onApproved: (id: string) => void }) => (
    <button type="button" data-testid="stepped-up" onClick={() => p.onApproved('approval-1')}>
      stepped up
    </button>
  ),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { default: PayYourself } = await import('./PayYourself');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const press = async (text: RegExp) => {
  const button = [...host.querySelectorAll('button')].find((b) => text.test(b.textContent ?? ''));
  if (!button) throw new Error(`no button ${text}: ${host.textContent}`);
  await act(async () => button.click());
};

describe('Pay yourself when the signed withdrawal’s answer is lost', () => {
  it('never says nothing was sent, and keeps the move so it is followed, not asked again', async () => {
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api: { rest, call }, userId: 'u1' }}>
          <TestWalletProvider value={{ sign: async () => ({ status: 'signed', signature: '0xsig' }) }}>
            <TestPolledProvider value={() => ({ data: SUMMARY as never, failure: null, reload: () => {} })}>
              <PayYourself
                owner={OWNER}
                status={{ venue: { displayName: 'TEST venue' } } as never}
                partner={{ state: 'read', label: 'TEST partner', asOf: '2026-12-04T00:00:00.000Z', rows: [] } as never}
                venue={{
                  data: {
                    asOf: '2026-12-04T00:00:00.000Z',
                    rows: [{ asset: 'USDC', free: '100', locked: '0', total: '100', withdrawable: '100' }] as never,
                  },
                  failure: null,
                }}
                networks={[{ chainId: 421614, name: 'TEST chain', data: null, unlisted: false, asked: true }]}
              />
            </TestPolledProvider>
          </TestWalletProvider>
        </TestSessionProvider>,
      ),
    );
    await press(/Pay yourself/);
    await press(/^Continue/i);
    await press(/stepped up/);
    expect(rest).toHaveBeenCalledWith('/venue/submit', expect.anything(), expect.anything());
    const said = host.querySelector('[data-testid="pay-refusal"]')?.textContent ?? '';
    expect(said).not.toMatch(/Nothing was sent/);
    expect(call).toHaveBeenCalled();
    const preparedKeys = () =>
      rest.mock.calls
        .filter(([p]) => p === '/venue/prepare')
        .map(([, , opts]) => (opts as { body: { intent: { withdrawalKey: string } } }).body.intent.withdrawalKey);
    const [firstKey] = preparedKeys();
    await press(/Pay yourself/);
    await press(/^Continue/i);
    await press(/stepped up/);
    const keys = preparedKeys();
    expect(keys).toEqual([firstKey, firstKey]);
  });
});
