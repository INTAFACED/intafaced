import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { VenueRead } from './standing-data';
import { whereCopy } from './where-it-sits-copy';
import { LockedCell } from './WhereItSits';

type Row = VenueRead['rows'][number];

function renderCell(row: Row) {
  function Draw() {
    const { t } = whereCopy.useCopy();
    return (
      <table>
        <tbody>
          <tr>
            <LockedCell row={row} t={t} />
          </tr>
        </tbody>
      </table>
    );
  }
  const win = new Window();
  win.document.body.innerHTML = renderToString(<Draw />);
  const td = win.document.querySelector('td[data-cell="locked"]');
  if (!td) throw new Error('expected locked cell');
  return td;
}

describe('Venue locked cell on a phone (#12569)', () => {
  it('keeps the locked figure and its split list inside one block so the kit never column-stacks Locked under Free', () => {
    const td = renderCell({
      asset: 'USDC-PERP',
      free: '22976.9',
      locked: '2466.52',
      total: '25443.42',
      withdrawable: '22976.9',
      split: { inOrders: '0', collateral: '2466.52', stake: '0' },
      orders: [],
    });

    // The kit stacks `td[data-label]:has(> ul)` vertically (`flex-direction: column`), which under `data-align="end"`
    // pushes the "Locked" label to the end edge under Free's figure and puts item gaps between Locked, the figure and
    // the breakdown. A single block child keeps "Locked" at the start edge beside the figure and the breakdown right
    // underneath it (the same structure ValueCells uses).
    expect(td.querySelector(':scope > ul')).toBeNull();
    expect(td.childNodes).toHaveLength(1);
    expect(td.children).toHaveLength(1);
    expect(td.textContent).toContain('2,466.52');
    expect(td.querySelector('[data-testid="source-venue-split"] [data-part="collateral"]')?.textContent).toBe('Collateral 2,466.52');
  });

  it('keeps open-order lock notes and unknown-split notes inside the same single block', () => {
    const withOrders = renderCell({
      asset: 'USDC',
      free: '480',
      locked: '20',
      total: '500',
      withdrawable: '480',
      split: null,
      orders: [{ id: 'order:0xaa:btc-usdc:abc', symbol: 'BTC-USDC', side: 'buy', locked: '20' }],
    });

    expect(withOrders.querySelector(':scope > ul')).toBeNull();
    expect(withOrders.querySelector(':scope > p')).toBeNull();
    expect(withOrders.childNodes).toHaveLength(1);
    expect(withOrders.querySelector('[data-testid="source-venue-split-unknown"]')?.textContent).toBe(
      'The venue does not say what holds this lock.',
    );
    expect(withOrders.querySelectorAll('[data-testid="source-venue-locks"] li')).toHaveLength(1);
  });
});
