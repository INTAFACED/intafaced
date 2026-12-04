import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { standing } from './standing';
import type { VenueRead } from './standing-data';
import { whereCopy } from './where-it-sits-copy';
import { venueRows } from './where-it-sits';
import { WhereTiles } from './WhereTiles';

// TEST figures: a wallet that did not answer, a venue holding nothing and a partner holding 1,000 USDT.
const AS_OF = '2026-11-28T12:00:00.000Z';
const PRICES = { published: true, source: 'TEST prices', asOf: AS_OF, test: true, prices: [{ asset: 'USDT', usd: '1' }] } as never;
const VENUE: VenueRead = { asOf: AS_OF, rows: [], vaults: { read: false, detail: '' }, staking: { read: false, detail: '' } };

function Draw({ partner }: { partner: Parameters<typeof WhereTiles>[0]['partner'] }) {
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
      venue={{ data: VENUE, failure: null }}
      wallet={{ data: null, failure: { message: 'no answer' } }}
      partner={partner}
      deposits={{ status: 'ready', data: { value: [] } }}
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

  it('with nothing free among the sources that answered, never says nothing is free while one is not known', () => {
    const html = withdrawable(renderToString(<Draw partner={{ state: 'none' }} />));
    expect(html).not.toContain('Nothing is free to withdraw.');
    expect(html).toContain('Nothing is free to withdraw in the accounts that answered.');
    expect(html).toContain('What your wallet holds is not known');
  });

  it('names the partner as not known when it does not report what can be withdrawn', () => {
    const html = withdrawable(
      renderToString(<Draw partner={{ state: 'read', label: 'TEST partner bank', rows: [{ asset: 'USDT', amount: null }] }} />),
    );
    expect(html).toContain('What TEST partner bank lets you withdraw now is not known');
  });
});

describe('Withdrawable now names the perp account’s USDC as USDC (#12908)', () => {
  it('the venue’s recorded USDC and USDC-PERP read as one USDC, never the venue’s raw name', async () => {
    const { t } = whereCopy.forLocale('en');
    const rows = venueRows((await recordedVenueAccount('frozen-2026-12-04-J-derivatives-01')).balances, []);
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
          wallet={{ data: null, failure: { message: 'no answer' } }}
          partner={{ state: 'none' }}
          deposits={{ status: 'ready', data: { value: [] } }}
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
