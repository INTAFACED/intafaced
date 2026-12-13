import { renderToString } from 'react-dom/server';
import { beforeAll, expect, it, vi } from 'vitest';
vi.mock('@intafaced/ui/lit', async (original) => {
  const real = await original<typeof import('@intafaced/ui/lit')>();
  return { ...real, useToast: () => ({ add: () => '', close: () => {} }) };
});
const USER = '00000000-0000-4000-8000-000000000001';
import { BillsCard } from './BillsCard';
import { GlobalCard } from './GlobalCard';
import { ReceiveCard } from './ReceiveCard';
import { receivableAssets } from './RequestCard';
import { TestSessionProvider } from '../../session';

beforeAll(() => {
  Object.defineProperty(globalThis, 'location', {
    value: { origin: 'https://app.test', pathname: '/pay/receive', search: '' },
    configurable: true,
  });
});

it('shows every bill step with the set-up controls off until a biller is found', () => {
  const out = renderToString(
    <TestSessionProvider
      value={{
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
      }}
    >
      <BillsCard />
    </TestSessionProvider>,
  );
  expect(out).not.toContain('Bill pay isn’t connected');
  for (const step of ['Choose a biller', 'Enter the bill reference', 'Enter the amount', 'Review and pay', 'Follow the status'])
    expect(out).toContain(step);
  expect(out).toMatch(/<fieldset[^>]*\sdisabled=""/);
  expect(out).toMatch(/<button[^>]*disabled[^>]*data-testid="bills-review"|<button[^>]*data-testid="bills-review"[^>]*disabled/);
  expect(out).not.toContain('No bills paid yet.');
  expect(out).not.toMatch(/coming soon/i);
});

it('shows no rate, fee or arrival abroad until the service gives a quote, and sends nothing before then', () => {
  const out = renderToString(
    <TestSessionProvider
      value={{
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
      }}
    >
      <GlobalCard />
    </TestSessionProvider>,
  );
  expect(out).toContain('No rate. A rate appears here only when a live source is connected.');
  const quote = out.slice(out.indexOf('data-testid="global-quote"'), out.indexOf('</dl>', out.indexOf('data-testid="global-quote"')));
  expect(quote.match(/<dd>—<\/dd>/g)).toHaveLength(4);
  expect(out).toMatch(/<button[^>]*disabled[^>]*data-testid="global-review"|<button[^>]*data-testid="global-review"[^>]*disabled/);
  expect(out).toMatch(/<button[^>]*disabled[^>]*data-testid="global-get-quote"|<button[^>]*data-testid="global-get-quote"[^>]*disabled/);
  expect(out).not.toContain('data-testid="global-confirm"');
});

const SIGNED = { kind: 'ok', payload: 'v1.00000000-0000-4000-8000-000000000001.signature_part' } as const;

it('shows a QR code and a payment link for the customer’s handle, carrying the signed pay code', () => {
  const out = renderToString(
    <TestSessionProvider
      value={{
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
      }}
    >
      <ReceiveCard identity={{ status: 'handles', handle: 'maya_test' }} payQr={SIGNED} />
    </TestSessionProvider>,
  );
  expect(out).toContain('@maya_test');
  expect(out).toContain('data-testid="pay-qr"');
  expect(out).toContain(`https://app.test/pay/send?to=maya_test&amp;qr=${SIGNED.payload}`);
});

it('shows no link to copy or scan until the signed pay code is read', () => {
  const out = renderToString(
    <TestSessionProvider
      value={{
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
      }}
    >
      <ReceiveCard identity={{ status: 'handles', handle: 'maya_test' }} />
    </TestSessionProvider>,
  );
  expect(out).toContain('data-testid="receive-qr-loading"');
  expect(out).not.toContain('data-testid="pay-qr"');
  expect(out).not.toContain('data-testid="receive-link-value"');
});

it('shows the handle change and the find-me switch, the switch off and disabled until the settings load', () => {
  const out = renderToString(
    <TestSessionProvider
      value={{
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
      }}
    >
      <ReceiveCard identity={{ status: 'handles', handle: 'maya_test' }} />
    </TestSessionProvider>,
  );
  expect(out).toContain('data-testid="handle-settings"');
  expect(out).toContain('Let people find me by my handle');
  expect(out).toMatch(/role="switch"[^>]*aria-checked="false"|aria-checked="false"[^>]*role="switch"/);
  expect(out).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>)[\s\S])*Change handle/);
});

it('uses the Account ID in the link when the server has no handles', () => {
  const out = renderToString(
    <TestSessionProvider
      value={{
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
      }}
    >
      <ReceiveCard identity={{ status: 'accountId' }} payQr={SIGNED} />
    </TestSessionProvider>,
  );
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
