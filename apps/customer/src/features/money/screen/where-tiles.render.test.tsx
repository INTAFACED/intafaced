import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { standing } from './standing';
import type { VenueRead } from './standing-data';
import { whereCopy } from './where-it-sits-copy';
import { venueRows } from './where-it-sits';
import { WhereTiles } from './WhereTiles';

const AS_OF = '2026-11-28T12:00:00.000Z';
const PRICES = { published: true, source: 'TEST prices', asOf: AS_OF, test: true, prices: [{ asset: 'USDT', usd: '1' }] } as never;
const VENUE: VenueRead = { asOf: AS_OF, rows: [], vaults: { read: false, notOffered: false }, staking: { read: false, detail: '' } };

type Tiles = Parameters<typeof WhereTiles>[0];
function Draw({
  partner,
  account = { state: 'none' },
  rows = [],
}: {
  partner: Tiles['partner'];
  account?: Tiles['partnerAccount'];
  rows?: VenueRead['rows'];
}) {
  const { t } = whereCopy.useCopy();
  const held = partner.state === 'read' ? partner.rows.map((r) => ({ asset: r.asset, amount: r.amount ?? '0' })) : [];
  return (
    <WhereTiles
      standing={standing(
        [
          { id: 'wallet', label: 'TEST chain', read: { state: 'unread' } },
          { id: 'venue', label: 'TEST venue', read: { state: 'read', asOf: AS_OF, rows: [] } },
          { id: 'partner', label: 'TEST partner bank', read: { state: 'read', asOf: AS_OF, rows: held } },
        ],
        PRICES,
        'USD',
      )}
      venue={{ data: { ...VENUE, rows }, failure: null }}
      wallet={[{ chainId: 421614, name: 'TEST chain', data: { ok: false }, unlisted: false, asked: true }]}
      partner={partner}
      partnerAccount={account}
      deposits={{ status: 'ready', data: { value: [] } }}
      withdrawals={{ data: null, failure: null }}
      hidden={false}
      t={t}
    />
  );
}

const withdrawable = (html: string) => {
  const start = html.indexOf('data-tile="withdrawable"');
  return html.slice(start, html.indexOf('data-tile="locked"'));
};

describe('Withdrawable now agrees with the partner’s Withdraw, and a source that did not answer is not known, never zero', () => {
  it('shows the partner’s 1,000 USDT and names the wallet as not known', () => {
    const html = withdrawable(
      renderToString(<Draw partner={{ state: 'read', label: 'TEST partner bank', rows: [{ asset: 'USDT', amount: '1000' }] }} />),
    );
    expect(html).toContain('data-value-usd="1000"');
    expect(html).not.toContain('Nothing is free to withdraw');
    expect(html).toContain('What your wallet holds is not known');
  });
});

describe('Withdrawable now names the perp account’s USDC as USDC (#12908)', () => {
  it('the venue’s recorded USDC and USDC-PERP read as one USDC, never the venue’s raw name', async () => {
    const { t } = whereCopy.forLocale('en');
    const rows = venueRows((await recordedVenueAccount('J-derivatives-01-hl-venue')).balances, []);
    const html = withdrawable(
      renderToString(
        <WhereTiles
          standing={standing(
            [
              {
                id: 'venue',
                label: 'TEST venue',
                read: { state: 'read', asOf: AS_OF, rows: rows.map((r) => ({ asset: r.asset, amount: r.total })) },
              },
            ],
            PRICES,
            'USD',
          )}
          venue={{ data: { ...VENUE, rows }, failure: null }}
          wallet={[{ chainId: 421614, name: 'TEST chain', data: { ok: false }, unlisted: false, asked: true }]}
          partner={{ state: 'none' }}
          partnerAccount={{ state: 'none' }}
          deposits={{ status: 'ready', data: { value: [] } }}
          withdrawals={{ data: null, failure: null }}
          hidden={false}
          t={t}
        />,
      ),
    );
    expect(html).toContain('Free to withdraw now: USDC.');
    expect(html).not.toContain('PERP');
    expect(html).toContain('data-value-usd="99.94879"');
  });
});

// Catches: telling a customer about a partner account they never opened, or hiding that a real one did not answer.
it('names a partner account only to the customer who has one', () => {
  const draw = (account: Tiles['partnerAccount']) => withdrawable(renderToString(<Draw partner={{ state: 'unread' }} account={account} />));
  for (const account of [{ state: 'none' }, { state: 'unread', verify: true }] as const) {
    expect(draw(account)).not.toMatch(/partner|unavailable/i);
  }
  expect(draw({ state: 'unread' })).toContain('Some balances are unavailable and excluded.');
  expect(draw({ state: 'unread' })).not.toMatch(/partner/i);
  expect(draw({ state: 'read', label: 'TEST bank', asOf: AS_OF, rows: [] })).toContain('What TEST bank lets you withdraw now is not known');
});

// Catches: "1 USDC locked; the venue does not say by what" over the customer's own resting order.
it('says an open order holds the lock and links to the orders', () => {
  const row = { asset: 'USDC-PERP', free: '24', locked: '1', total: '25', withdrawable: '24', split: null };
  const orders = [{ id: 'a', symbol: 'BTC-PERP', side: 'buy' as const, locked: '1' }];
  const html = renderToString(<Draw partner={{ state: 'none' }} rows={[{ ...row, orders }]} />);
  expect(html).toContain('1 USDC set aside for 1 open order.');
  expect(html).toContain('href="/trade/orders"');
  expect(html).not.toContain('does not say');
  expect(renderToString(<Draw partner={{ state: 'none' }} rows={[{ ...row, orders: [] }]} />)).toContain('does not say by what');
  const two = [
    { ...row, orders: [] },
    { ...row, asset: 'ETH', locked: '2', orders: [] },
  ];
  expect(renderToString(<Draw partner={{ state: 'none' }} rows={two} />)).toContain(
    '1 USDC and 2 ETH locked; the venue does not say by what.',
  );
});

// Catches: "2.42 USDC locked; the venue does not say by what" over the margin of the customer's own open position (#16668).
it('names the recorded position whose margin is the lock, and links to Positions', async () => {
  const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  const [position] = venue.positions;
  const perp = venue.balances.find((row) => row.asset === 'USDC-PERP')!;
  expect(perp.marginFor).toEqual({
    amount: perp.locked,
    positions: [{ symbol: position!.symbol, side: position!.side, margin: perp.locked }],
  });
  const html = renderToString(<Draw partner={{ state: 'none' }} rows={venueRows([perp], [])} />);
  expect(html).toContain(`USDC as margin for your ${position!.symbol} ${position!.side}.`);
  expect(html).toContain('href="/trade/positions"');
  expect(html).not.toContain('does not say');
});
