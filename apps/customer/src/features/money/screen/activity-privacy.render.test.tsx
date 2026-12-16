import { TestSessionProvider } from '../../session';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import { ActivityTable } from './ActivityTable';
import { EntryPanel } from './ActivityEntry';
import { activityPageCopy } from './activity-page-copy';
import { moneyCopy } from './copy';
import { sourceEntries } from './activity-entries';
import { venueLines } from './activity-sources';
import { ActivityView } from './ActivityViews';

function FilledActivity({ hidden }: { hidden: boolean }) {
  const lines = venueLines(
    [
      {
        fillId: 'close',
        venueClientOrderId: null,
        symbol: 'BTC-PERP',
        side: 'sell',
        price: '43063',
        amount: '0.001',
        venueFee: '0.05',
        builderFee: '0',
        feeAsset: 'USDC',
        filledAt: '2026-11-14T00:00:00.000Z',
        positionBefore: '0.001',
        realisedPnl: '7.89',
      },
    ],
    [],
    'Venue',
  );
  const entries = sourceEntries(lines, {
    owner: null,
    orders: [],
    notes: new Map(),
    t: activityPageCopy.useCopy().t,
    bank: moneyCopy.useCopy().t,
  });
  const when = { day: 'Today', time: '12:00', key: 'today' };
  return (
    <>
      <ActivityTable
        entries={entries}
        sections={null}
        chosen={null}
        show={null}
        unit="USD"
        hidden={hidden}
        whenOf={() => when}
        onOpen={() => undefined}
      />
      <EntryPanel entry={entries[0]!} when={when} zone="UTC" tax={null} test={false} hidden={hidden} onNote={() => undefined} />
    </>
  );
}
// Catches: masking that depends on a second amount leaks perp terms and gain colours in the rendered row and receipt, which types cannot check.
it('masks a perp fill with no secondary amount in the row and the selected receipt', () => {
  const visible = renderToStaticMarkup(
    <TestSessionProvider value={{ userId: 'u-1' }}>
      <FilledActivity hidden={false} />
    </TestSessionProvider>,
  );
  expect(visible).toContain('43,063');
  expect(visible).toContain('app-gain');
  const hidden = renderToStaticMarkup(
    <TestSessionProvider value={{ userId: 'u-1' }}>
      <FilledActivity hidden />
    </TestSessionProvider>,
  );
  expect(hidden).not.toMatch(/43,?063|0\.001|7\.89|app-gain|data-direction=/);
});
// Catches: separate activity views can mount private tables behind a masked summary. Tests of the summary never visit them.
it.each(['orders', 'trades'] as const)('keeps the private %s tables out of the document until reveal', (view) => {
  savePreferences({ hideBalances: true });
  try {
    const html = renderToStaticMarkup(
      <TestSessionProvider value={{ userId: 'u-1' }}>
        <ActivityView view={view} search={'?view=' + view} status={null} />
      </TestSessionProvider>,
    );
    expect(html).toContain('Show balances');
    expect(html).not.toMatch(/money-trade-tab|money-venue-|<table/);
  } finally {
    savePreferences({ hideBalances: false });
  }
});
