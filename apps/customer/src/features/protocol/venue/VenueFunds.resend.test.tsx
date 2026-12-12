// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueFunds } from './VenueFunds';
import { protocolCopy } from '../copy';
import { parseReceipt } from '../wallet/receipt';

const ME = '0x1111111111111111111111111111111111111111';
const VENUE = '0x00000000000000000000000000000000000be4ce';
const TOKEN = { address: '0x00000000000000000000000000000000000a11ce', symbol: 'TESTA', decimals: 6, name: 'TEST A' };
const HASH = `0x${'a'.repeat(64)}`;
const APPROVAL = `0x${'b'.repeat(64)}`;
const wallet = { status: 'connected', address: ME, sendSequence: vi.fn(), receipt: vi.fn() };
vi.mock('../wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('../wallet/WalletProvider')>()),
  useWallet: () => wallet,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const asset = (side: 'base' | 'quote') => ({ side, token: TOKEN, total: '100', reserved: '0', free: '100' });
const api = {
  venueBalances: vi.fn(async () => ({
    ok: true,
    data: { venue: VENUE, chainId: 84532, blockNumber: '10', account: ME, assets: [asset('base'), asset('quote')] },
  })),
  networksList: vi.fn(async () => ({ ok: true, data: { networks: [] } })),
  venueBuildDeposit: vi.fn(async () => ({
    ok: true,
    data: {
      kind: 'deposit',
      venue: VENUE,
      chainId: 84532,
      account: ME,
      amount: '25',
      token: TOKEN,
      calls: [
        { to: TOKEN.address, data: '0x095ea7b3', summary: 'approve 25' },
        { to: VENUE, data: '0xdeadbeef', summary: 'deposit 25' },
      ],
    },
  })),
  venueBuildWithdraw: vi.fn(),
};
const { t } = protocolCopy.forLocale('en');
let host: HTMLDivElement, root: Root;
const button = (name: string) => {
  const found = [...host.ownerDocument.querySelectorAll('button')].find((node) => node.textContent?.trim() === name);
  if (!found) throw new Error(`no button "${name}"`);
  return found as HTMLButtonElement;
};
const press = (name: string) =>
  act(async () => {
    button(name).click();
  });

async function buildDeposit() {
  await act(async () => {
    root.render(<VenueFunds api={api as never} t={t} />);
  });
  const input = host.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '25');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(t('fundsBuild'));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  wallet.sendSequence.mockReset().mockResolvedValue({ status: 'sent', hashes: [APPROVAL, HASH], sent: [APPROVAL, HASH] });
  wallet.receipt.mockReset().mockResolvedValue(parseReceipt({ status: '0x1', blockNumber: '0x11' }));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('venue funds: a sent call is closed (#13165)', () => {
  it('after the deposit is sent and mined, one more press sends nothing and the panel says to build a new call', async () => {
    await buildDeposit();
    await press(t('fundsSend'));
    expect(host.textContent).toContain(`Done on chain: ${HASH}`);
    expect(button(t('fundsSend')).disabled).toBe(true);
    await press(t('fundsSend'));
    expect(wallet.sendSequence).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain(t('fundsSpent'));
  });

  it('two presses in the same tick send the call once', async () => {
    await buildDeposit();
    await act(async () => {
      const send = button(t('fundsSend'));
      send.click();
      send.click();
    });
    expect(wallet.sendSequence).toHaveBeenCalledTimes(1);
  });

  it('a wallet that failed after the approval was sent closes the call: the approval is never sent again', async () => {
    wallet.sendSequence.mockResolvedValueOnce({ status: 'failed', message: 'nonce too low', sent: [APPROVAL] });
    await buildDeposit();
    await press(t('fundsSend'));
    expect(host.textContent).toContain(`Not sent: nonce too low Already sent before this: ${APPROVAL}.`);
    expect(button(t('fundsSend')).disabled).toBe(true);
    await press(t('fundsSend'));
    expect(wallet.sendSequence).toHaveBeenCalledTimes(1);
  });

  it('a cancel in the wallet with nothing sent leaves the same call open to try again', async () => {
    wallet.sendSequence.mockResolvedValueOnce({ status: 'rejected', sent: [] });
    await buildDeposit();
    await press(t('fundsSend'));
    expect(host.textContent).toContain(t('fundsRejected'));
    expect(button(t('fundsSend')).disabled).toBe(false);
    expect(host.textContent).not.toContain(t('fundsSpent'));
    await press(t('fundsSend'));
    expect(wallet.sendSequence).toHaveBeenCalledTimes(2);
  });

  it('a new build after a sent call opens a new call', async () => {
    await buildDeposit();
    await press(t('fundsSend'));
    expect(button(t('fundsSend')).disabled).toBe(true);
    await press(t('fundsBuild'));
    expect(button(t('fundsSend')).disabled).toBe(false);
    await press(t('fundsSend'));
    expect(wallet.sendSequence).toHaveBeenCalledTimes(2);
  });
});
