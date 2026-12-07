import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';
import { ENVIRONMENTS, PROTOCOLS, connectivityOptions, hostTable } from './developers-model';
import {
  DEVELOPER_DATA_TERMS_UNSET,
  DEVELOPER_HOSTS_UNSET,
  DEVELOPER_REGIONAL_RULE_UNSET,
  hostsView,
  regionalRuleView,
  termsView,
} from './developers-values';

describe('developer portal model', () => {
  it('shows a host only when the read returns one, and treats blank as unset', () => {
    const rows = hostTable((protocol, environment) => (protocol === 'rest' && environment === 'sandbox' ? 'host.example' : '  '));
    expect(rows.filter((row) => row.cell.state === 'set')).toEqual([
      { protocol: 'rest', environment: 'sandbox', cell: { state: 'set', host: 'host.example' } },
    ]);
  });
});

describe('developer portal pages', () => {
  const visible = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  it('hosts page reads the published hosts before it draws a row, and writes no address of its own', () => {
    const html = renderToString(
      <SessionProvider>
        <DevelopersRoutes path="/developers/hosts" />
      </SessionProvider>,
    );
    expect(html).toContain('Base addresses');
    expect(visible(html)).not.toContain('when the owner has set it');
    expect(html).not.toMatch(/data-host-state=/);
    expect(html).not.toMatch(/https?:\/\//);
  });
});

describe('connectivityOptions', () => {
  it('calls Internet available only once every protocol has a production host', () => {
    const only = hostTable((protocol, environment) => (protocol === 'fix' && environment === 'production' ? 'fix.example' : null));
    expect(connectivityOptions(only).find((o) => o.option === 'internet')?.state).toBe('host_unset');
    const all = hostTable((_, environment) => (environment === 'production' ? 'api.example' : null));
    expect(connectivityOptions(all).find((o) => o.option === 'internet')?.state).toBe('available');
    expect(connectivityOptions(all).find((o) => o.option === 'redundant')?.state).toBe('host_unset');
  });
});

describe('the published developer values', () => {
  const ready = <T,>(data: T) => ({ status: 'ready' as const, data });
  it('draws the hosts the service publishes and leaves the rest not set', () => {
    const view = hostsView(
      ready({
        hosts: [
          { protocol: 'rest' as const, environment: 'production' as const, host: 'api.a.test' },
          { protocol: 'fix' as const, environment: 'regional' as const, host: null },
        ],
      }),
    );
    expect(view.kind).toBe('table');
    if (view.kind !== 'table') throw new Error('unreachable');
    expect(view.unsetCode).toBeNull();
    const rows = hostTable(view.read);
    expect(rows.filter((row) => row.cell.state === 'set')).toEqual([
      { protocol: 'rest', environment: 'production', cell: { state: 'set', host: 'api.a.test' } },
    ]);
  });
  it('Internet is available once every production host is published; the redundant endpoint waits for every regional one', () => {
    const view = hostsView(
      ready({
        hosts: PROTOCOLS.flatMap((protocol) =>
          ENVIRONMENTS.map((environment) => ({
            protocol,
            environment,
            host: environment === 'regional' ? null : `${protocol}.${environment}.test`,
          })),
        ),
      }),
    );
    if (view.kind !== 'table') throw new Error('unreachable');
    const options = connectivityOptions(hostTable(view.read));
    expect(options.map(({ option, state }) => `${option} ${state}`)).toEqual([
      'internet available',
      'redundant host_unset',
      'low_latency parked_hardware',
      'colocation parked_hardware',
    ]);
    expect(options[0]!.hosts.map(({ cell }) => cell)).toEqual(
      PROTOCOLS.map((protocol) => ({ state: 'set', host: `${protocol}.production.test` })),
    );
  });
  it('the regional rule is the text the service publishes; blank is unset with its code; any other failure is not unset', () => {
    expect(regionalRuleView(ready({ rule: 'Regional hosts serve their region.' }))).toEqual({
      kind: 'set',
      rule: 'Regional hosts serve their region.',
    });
    expect(regionalRuleView({ status: 'failed', code: DEVELOPER_REGIONAL_RULE_UNSET })).toEqual({
      kind: 'unset',
      code: 'trade.developer_regional_rule_unset',
    });
    expect(regionalRuleView({ status: 'failed', code: 'edge.upstream_unwired' })).toEqual({ kind: 'failed' });
    expect(regionalRuleView({ status: 'loading' })).toEqual({ kind: 'loading' });
  });
  it('a blank setting draws every row not set with its code; any other failure draws no table', () => {
    const blank = hostsView({ status: 'failed', code: DEVELOPER_HOSTS_UNSET });
    expect(blank).toMatchObject({ kind: 'table', unsetCode: 'trade.developer_hosts_unset' });
    if (blank.kind !== 'table') throw new Error('unreachable');
    expect(hostTable(blank.read).every((row) => row.cell.state === 'unset')).toBe(true);
    expect(hostsView({ status: 'failed' })).toEqual({ kind: 'failed' });
    expect(hostsView({ status: 'failed', code: 'edge.upstream_unwired' })).toEqual({ kind: 'failed' });
    expect(hostsView({ status: 'loading' })).toEqual({ kind: 'loading' });
  });
  it('terms: a product the service publishes shows its terms, the rest not set; blank carries its code', () => {
    const terms = { entitlement: 'e', redistribution: 'r', retention: 'k', privacy: 'p', commercial: 'c' };
    const view = termsView(
      ready({
        products: [
          { product: 'ticker' as const, terms },
          { product: 'index' as const, terms: null },
        ],
      }),
    );
    if (view.kind !== 'table') throw new Error('unreachable');
    expect(view.termsOf('ticker')).toEqual(terms);
    expect(view.termsOf('index')).toBeNull();
    expect(view.termsOf('trades')).toBeNull();
    expect(termsView({ status: 'failed', code: DEVELOPER_DATA_TERMS_UNSET })).toMatchObject({
      kind: 'table',
      unsetCode: 'trade.developer_data_terms_unset',
    });
    expect(termsView({ status: 'failed', code: 'trade.developer_hosts_unset' })).toEqual({ kind: 'failed' });
  });
});
