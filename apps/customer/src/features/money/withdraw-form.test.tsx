import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resource } from '../../shared/resource';
import type { Destination, WithdrawAsset } from './contracts';

type Held = { assets: { assetId: string; available: string }[]; spaces: never[]; holdings: never[] };
let resource: Resource<Held> = { status: 'loading' };
vi.mock('./holdings', () => ({ useHoldings: () => ({ resource, reload: () => undefined }) }));
let book: Resource<Destination[]> = { status: 'loading' };
let networks: Resource<WithdrawAsset[]> = { status: 'loading' };
vi.mock('./components', async (original) => {
  const real = await original<typeof import('./components')>();
  const useBankRead = (procedure: string) => ({
    resource: procedure === 'ramps.destinations.networks' ? networks : book,
    reload: () => undefined,
  });
  return { ...real, useBankRead, useBankRecord: (record: { path: string }) => useBankRead(record.path) };
});
vi.mock('../session', async (original) => ({
  ...(await original<typeof import('../session')>()),
  useSession: () => ({ userId: 'u1', api: {} }),
}));
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { WithdrawForm } from './WithdrawForm';
import { AddressBook, WithdrawalAddresses } from './WithdrawalAddresses';

const ready = (...assets: Held['assets']): Resource<Held> => ({ status: 'ready', data: { assets, spaces: [], holdings: [] } });

beforeEach(() => {
  resource = ready({ assetId: 'USDT', available: '569.015372' }, { assetId: 'BTC', available: '0.0010999' });
  book = { status: 'ready', data: [] };
  networks = {
    status: 'ready',
    data: [{ assetId: 'USDT', precision: 6, networks: [{ networkId: 'ethereum', label: 'TEST Ethereum' }], defaultNetworkId: 'ethereum' }],
  };
});


describe('Withdraw leads with the whole form, read from the real catalogue, address book and balances', () => {
  it('never invents a fee, a network or a saved address', () => {
    networks = { status: 'ready', data: [] };
    const html = renderToStaticMarkup(<WithdrawForm />);
    expect(html).toContain('Get the fee to see it');
    expect(html).toContain('No network is open for this asset');
    expect(html).toContain('No saved address for this asset and network');
    expect(html).toMatch(/<select[^>]*disabled[^>]*aria-describedby="withdraw-network-why"/);
    expect(html).toMatch(/<select[^>]*disabled[^>]*aria-describedby="withdraw-saved-why"/);
    expect(html).toMatch(/<input[^>]*aria-describedby="withdraw-amount-help"/);
    expect(html).toMatch(/<small id="withdraw-amount-help"/);
  });
});


describe('Withdrawal addresses: the bank address book, and saving to it with a confirmation', () => {

  it('shows a refusal through the shared refusal words, never a raw code, and keeps the add form', () => {
    book = {
      status: 'failed',
      failure: { ok: false, reason: 'error', status: 403, code: 'auth.forbidden', message: 'auth.forbidden' } as never,
    };
    const html = renderToStaticMarkup(<WithdrawalAddresses />);
    expect(html).toContain('class="lt-refusal"');
    expect(html).not.toContain('auth.forbidden</');
    expect(html).not.toContain('You have no saved withdrawal addresses.');
    expect(html).toContain('Add an address');
  });
  it('shows the service-unavailable answer in plain words when the read is not mounted', () => {
    const html = renderToStaticMarkup(
      <AddressBook
        resource={{
          status: 'failed',
          failure: { ok: false, reason: 'not_mounted', status: 404, code: 'not_mounted', message: 'x' } as never,
        }}
        reload={() => undefined}
      />,
    );
    expect(html).toContain('class="lt-refusal"');
    expect(html).not.toContain('You have no saved withdrawal addresses.');
  });
});
