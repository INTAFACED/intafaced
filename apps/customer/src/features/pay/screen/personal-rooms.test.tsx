import { renderToString } from 'react-dom/server';
import { beforeAll, expect, it, vi } from 'vitest';
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('@intafaced/ui/lit', async (original) => {
  const real = await original<typeof import('@intafaced/ui/lit')>();
  return { ...real, useToast: () => ({ add: () => '', close: () => {} }) };
});
const USER = '00000000-0000-4000-8000-000000000001';
vi.mock('../../session/session', () => ({
  useSession: () => ({
    userId: USER,
    session: { accessToken: 'x', expiresAt: '2099-01-01T00:00:00Z', userId: USER },
    api: {
      canWrite: () => true,
      query: () => new Promise(() => {}),
      mutate: () => new Promise(() => {}),
      call(
        this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
        record: { kind: string; module: string; path: string; output: unknown },
        input?: unknown,
        opts?: unknown,
      ) {
        return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
          record.module,
          record.path,
          input,
          record.output,
          opts,
        ]);
      },
    },
    profiles: { status: 'ready', businesses: [], active: 'personal', business: null, notice: null, reload: () => {} },
  }),
}));
import { GlobalCard } from './GlobalCard';
import { ReceiveCard } from './ReceiveCard';
import { receivableAssets } from './RequestCard';

beforeAll(() => {
  Object.defineProperty(globalThis, 'location', {
    value: { origin: 'https://app.test', pathname: '/pay/receive', search: '' },
    configurable: true,
  });
});

it('shows no rate, fee or arrival abroad until the service gives a quote, and sends nothing before then', () => {
  const out = renderToString(<GlobalCard />);
  expect(out).toContain('No rate. A rate appears here only when a live source is connected.');
  const quote = out.slice(out.indexOf('data-testid="global-quote"'), out.indexOf('</dl>', out.indexOf('data-testid="global-quote"')));
  expect(quote.match(/<dd>—<\/dd>/g)).toHaveLength(4);
  expect(out).toMatch(/<button[^>]*disabled[^>]*data-testid="global-review"|<button[^>]*data-testid="global-review"[^>]*disabled/);
  expect(out).toMatch(/<button[^>]*disabled[^>]*data-testid="global-get-quote"|<button[^>]*data-testid="global-get-quote"[^>]*disabled/);
  expect(out).not.toContain('data-testid="global-confirm"');
});

const SIGNED = { kind: 'ok', payload: 'v1.00000000-0000-4000-8000-000000000001.signature_part' } as const;

it('shows a QR code and a payment link for the customer’s handle, carrying the signed pay code', () => {
  const out = renderToString(<ReceiveCard identity={{ status: 'handles', handle: 'maya_test' }} payQr={SIGNED} />);
  expect(out).toContain('@maya_test');
  expect(out).toContain('data-testid="pay-qr"');
  expect(out).toContain(`https://app.test/pay/send?to=maya_test&amp;qr=${SIGNED.payload}`);
});

it('shows no link to copy or scan until the signed pay code is read', () => {
  const out = renderToString(<ReceiveCard identity={{ status: 'handles', handle: 'maya_test' }} />);
  expect(out).toContain('data-testid="receive-qr-loading"');
  expect(out).not.toContain('data-testid="pay-qr"');
  expect(out).not.toContain('data-testid="receive-link-value"');
});

it('refuses the QR code with its code when no signing key is set, and keeps the plain link', () => {
  const out = renderToString(<ReceiveCard identity={{ status: 'handles', handle: 'maya_test' }} payQr={{ kind: 'unset' }} />);
  expect(out).toContain('Your QR code isn’t set up');
  expect(out).toContain('identity.qr_key_unset');
  expect(out).not.toContain('data-testid="pay-qr"');
  expect(out).toMatch(/data-testid="receive-link-value"[^>]*>https:\/\/app\.test\/pay\/send\?to=maya_test</);
});

it('uses the Account ID in the link when the server has no handles', () => {
  const out = renderToString(<ReceiveCard identity={{ status: 'accountId' }} payQr={SIGNED} />);
  expect(out).toContain(`https://app.test/pay/send?to=${USER}&amp;qr=`);
});

it('lets a customer request only assets they have a main space for, dollar coins first', () => {
  expect(
    receivableAssets([
      { assetId: 'ETH', kind: 'primary' },
      { assetId: 'USDT', kind: 'primary' },
      { assetId: 'BTC', kind: 'named' },
      { assetId: 'ETH', kind: 'primary' },
      { assetId: 'BTC', kind: 'primary' },
    ]),
  ).toEqual(['USDT', 'BTC', 'ETH']);
  expect(receivableAssets([])).toEqual([]);
});
