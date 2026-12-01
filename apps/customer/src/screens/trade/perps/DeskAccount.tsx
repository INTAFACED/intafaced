import { useState } from 'react';
import { Keyboard, UserRound, X } from 'lucide-react';
import { Button, ButtonLink, Segmented } from '@intafaced/ui/lit';
import { Dialog, TimeLine, subtractDecimals, type TimePoint } from '@intafaced/ui/lit/templates';
import { dateTimeFormatter } from '@intafaced/i18n/display';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import type { VenueUp } from '../../../features/trade/venue-api';
import { ReadProblem, TestMark, VENUE_POLL_MS, useVenueApi } from '../../../features/trade/venue/VenueKit';
import { displayAmount } from '../../../shared/money';
import { deskMarketsCopy } from './markets-copy';

type Range = 'day' | 'week' | 'month' | 'all';
/** A venue that publishes no account history: the chart says so in its empty line, not as a read problem. */
const NOT_OFFERED = 'trade.venue.not_offered';
const RANGES: readonly Range[] = ['day', 'week', 'month', 'all'];
const RANGE_WORD = { day: 'Range day', week: 'Range week', month: 'Range month', all: 'Range all' } as const;
const RANGE_NAME = { day: 'Range day name', week: 'Range week name', month: 'Range month name', all: 'Range all name' } as const;

/**
 * The top bar's account chip: with a wallet, the venue account's equity on the chip, which opens the account summary in
 * the redesign's account panel style (the equity large, today's change, the value over a range with 1D, 1W, 1M and All).
 * Every figure is the venue's own (its account summary and its account history); one it doesn't publish says so. With no
 * wallet the chip opens the same panel, saying what would show.
 */
export function AccountChip({ status, owner }: { status: VenueUp; owner: string | null }) {
  const { t } = deskMarketsCopy.useCopy();
  const venue = useVenueApi();
  const [open, setOpen] = useState(false);
  const summary = useVenueRead(
    (signal) => (owner ? venue.accountSummary(owner, signal) : Promise.resolve(null)),
    `perps-account-summary:${owner ?? ''}`,
    VENUE_POLL_MS,
  );
  const equity = summary.data?.value ?? null;
  return (
    <div className="pdx-anchor">
      <Button
        tone="secondary"
        size="sm"
        className="pdx-chip"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={equity ? t('Account chip', { value: displayAmount(equity.equity, 2), asset: equity.asset }) : t('Account')}
        onClick={() => setOpen((was) => !was)}
        data-testid="perps-account-chip"
      >
        <UserRound aria-hidden="true" />
        {equity ? (
          <>
            <span className="lt-num">{displayAmount(equity.equity, 2)}</span> <span>{equity.asset}</span>
          </>
        ) : null}
      </Button>
      {open ? (
        <section
          className="pdx-panel"
          role="dialog"
          aria-label={t('Venue account')}
          data-testid="perps-account-panel"
          tabIndex={-1}
          ref={(el) => el?.focus({ preventScroll: true })}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            setOpen(false);
          }}
        >
          <header className="pdx-head">
            <h2 className="pdx-title">
              {t('Venue account')} <TestMark test={status.test} />
            </h2>
            <Button tone="quiet" size="sm" aria-label={t('Close')} onClick={() => setOpen(false)}>
              <X aria-hidden="true" />
            </Button>
          </header>
          {owner ? (
            <Summary status={status} owner={owner} equity={equity} failure={summary.failure} />
          ) : (
            <p className="pdx-note">{t('No wallet')}</p>
          )}
          <ButtonLink tone="quiet" size="sm" href="/uc/account">
            {t('Account settings')}
          </ButtonLink>
        </section>
      ) : null}
    </div>
  );
}

function Summary({
  status,
  owner,
  equity,
  failure,
}: {
  status: VenueUp;
  owner: string;
  equity: { equity: string; asset: string } | null;
  failure: { message: string; code?: string } | null;
}) {
  const { t } = deskMarketsCopy.useCopy();
  const venue = useVenueApi();
  const [range, setRange] = useState<Range>('day');
  const day = useVenueRead((signal) => venue.accountHistory(owner, 'day', signal), `perps-account-history:${owner}:day`, VENUE_POLL_MS);
  const ranged = useVenueRead(
    (signal) => venue.accountHistory(owner, range, signal),
    `perps-account-history:${owner}:${range}`,
    VENUE_POLL_MS,
  );
  const today = todayChange(day.data?.value.pnl ?? null);
  const history = ranged.data?.value ?? null;
  const points: TimePoint[] = history?.accountValue.known ? history.accountValue.value.map((p) => ({ at: p.at, value: p.value })) : [];
  const asset = history?.asset ?? equity?.asset ?? '';
  return (
    <div className="pdx-body">
      <ReadProblem failure={failure} venueName={status.venue.displayName} />
      <p className="pdx-label">{t('Equity')}</p>
      <p className="pdx-equity lt-num" data-testid="perps-account-equity">
        {equity ? `${displayAmount(equity.equity, 2)} ${equity.asset}` : '—'}
      </p>
      {today === null ? (
        <p className="pdx-note" data-testid="perps-account-today">
          {t('Today unknown')}
        </p>
      ) : (
        <p className="pdx-today lt-num" data-testid="perps-account-today" data-sign={today.startsWith('-') ? 'down' : 'up'}>
          {today.startsWith('-') ? today : `+${today}`} {asset} {t('Today')}
        </p>
      )}
      <ReadProblem failure={ranged.failure?.code === NOT_OFFERED ? null : ranged.failure} venueName={status.venue.displayName} />
      <TimeLine
        label={t('Value chart', { range: t(RANGE_NAME[range]) })}
        points={points}
        keys={t('Value keys')}
        empty={t('Value empty')}
        readout={(p) => t('Value point', { value: p.value === null ? '—' : displayAmount(p.value, 2), asset, time: timeText(p.at) })}
        marks={{ 'data-testid': 'perps-account-chart' }}
      />
      <Segmented<Range>
        label={t('Ranges')}
        value={range}
        onChange={setRange}
        options={RANGES.map((r) => ({ value: r, label: t(RANGE_WORD[r]), name: t(RANGE_NAME[r]) }))}
      />
    </div>
  );
}

/** Today's change: the day's P&L series, its last point less its first, exact; null with fewer than two points or none published. */
export function todayChange(pnl: { known: true; value: readonly { value: string }[] } | { known: false } | null): string | null {
  if (!pnl?.known || pnl.value.length < 2) return null;
  return displayAmount(subtractDecimals(pnl.value[pnl.value.length - 1]!.value, pnl.value[0]!.value));
}

function timeText(iso: string): string {
  try {
    return dateTimeFormatter({ dateStyle: 'medium', timeStyle: 'short' }, 'en-GB').format(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * The top bar's Hotkeys entry: the keyboard shortcuts the desk has today, the chart's view keys (`chart-keys.ts`).
 */
export function HotkeysEntry() {
  const { t } = deskMarketsCopy.useCopy();
  const [open, setOpen] = useState(false);
  const keys = [
    { keys: ['←', '→'], what: t('Key pan') },
    { keys: ['+', '−'], what: t('Key zoom') },
    { keys: ['Home'], what: t('Key home') },
  ];
  return (
    <>
      <Button
        tone="quiet"
        size="sm"
        aria-label={t('Hotkeys')}
        title={t('Hotkeys')}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        data-testid="perps-hotkeys"
      >
        <Keyboard aria-hidden="true" />
      </Button>
      {open ? (
        <Dialog title={t('Keyboard shortcuts')} closeLabel={t('Close')} onClose={() => setOpen(false)} data-testid="perps-hotkeys-dialog">
          <h3 className="pdx-keys-title">{t('Chart keys')}</h3>
          <p className="pdx-note">{t('Chart keys note')}</p>
          <dl className="pdx-keys">
            {keys.map((k) => (
              <div key={k.what} className="pdx-key-row">
                <dt>
                  {k.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </dt>
                <dd>{k.what}</dd>
              </div>
            ))}
          </dl>
        </Dialog>
      ) : null}
    </>
  );
}
