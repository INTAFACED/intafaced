import { ButtonLink, Stat, StateBlock, Tag } from '@intafaced/ui/lit';
import { KeyValue, Table, type Column } from '@intafaced/ui/lit/templates';
import type { Position } from '@intafaced/exchange-contract/schemas';
import type { ScreenProps } from '../../../app/screen-types';
import { useSession } from '../../../features/session/session';
import { UNKNOWN, fmtAmount, fmtPrice } from '../../../data/format';
import { useBalances } from '../desk/data';
import { useNow } from '../desk/hooks';
import { ModeStrip } from '../futures/ModeStrip';
import { PositionRowActions } from '../futures/PositionDialogs';
import { STALE_AFTER_MS, useFuturesRefresh, useMarginCalls, useOpenPositions } from '../futures/data';
import { bpsToPct, healthOf, isLive, liquidationDistancePct, stableOrder, stateOf, totalsOf, type Band } from '../futures/model';
import { isPlaneOff } from '../futures/refusals';
import { freeOf } from '../futures/RiskSummary';
import { navigate } from '../../../app/location';
import { marginCopy } from './margin-copy';

const BAND_TONE: Record<Band, 'accent' | 'warn' | 'error' | 'neutral'> = {
  ok: 'accent',
  watch: 'warn',
  danger: 'error',
  liquidation: 'error',
  unknown: 'neutral',
};

/** The settle asset of a derivative symbol ("BTC/USDT:USDT" -> "USDT"); the quote when the symbol names none. */
function settleOf(symbol: string): string {
  const after = symbol.split(':')[1];
  return after ?? symbol.split('/')[1] ?? 'USDT';
}

export default function MarginScreen(_props: ScreenProps) {
  const { t } = marginCopy.useCopy();
  const { userId } = useSession();
  const now = useNow(5_000);
  const refresh = useFuturesRefresh();
  const positions = useOpenPositions();
  const balances = useBalances();
  const rows = positions.status === 'ready' ? stableOrder(positions.data.filter(isLive)) : [];
  const calls = useMarginCalls(rows, positions.status === 'ready');
  const totals = positions.status === 'ready' ? totalsOf(positions.data) : null;
  const planeOff = positions.status === 'refused' && isPlaneOff(positions.code);
  const asset = rows[0] ? settleOf(rows[0].symbol) : 'USDT';
  const money = (v: string | null | undefined) => (v === null || v === undefined ? null : `${fmtAmount(v, { places: 4 })} ${asset}`);
  const asOf = positions.status === 'ready' ? positions.asOf : null;
  const stat = {
    asOf,
    now,
    staleAfterMs: STALE_AFTER_MS.positions,
    refused: positions.status === 'refused' || positions.status === 'error',
  } as const;
  const callCount = calls.status === 'ready' ? Object.values(calls.data).filter((c) => c !== null).length : null;
  const bandWord = {
    ok: t('Band ok'),
    watch: t('Band watch'),
    danger: t('Band danger'),
    liquidation: t('Band liquidation'),
    unknown: t('Band unknown'),
  } as const;

  const columns: Column<Position>[] = [
    {
      key: 'contract',
      label: t('Contract'),
      cell: (p) => (
        <span className="inline-flex items-center gap-2 whitespace-nowrap">
          {p.symbol} <Tag tone={p.side === 'long' ? 'up' : 'down'}>{p.side === 'long' ? 'Long' : 'Short'}</Tag>
        </span>
      ),
    },
    { key: 'margin', label: t('Margin'), align: 'end', cell: (p) => money(p.collateral) ?? UNKNOWN },
    {
      key: 'maintenance',
      label: t('Maintenance margin'),
      align: 'end',
      cell: (p) => money(p.maintenanceMargin) ?? UNKNOWN,
    },
    {
      key: 'ratio',
      label: t('Margin ratio'),
      align: 'end',
      cell: (p) => {
        const h = healthOf(p);
        return (
          <span
            className="inline-flex items-center justify-end gap-2"
            title={h.unknownWhy === 'maintenance' ? t('Maintenance not published') : undefined}
          >
            {h.marginRatioPct ? `${h.marginRatioPct}%` : UNKNOWN}
            <Tag className="whitespace-nowrap" tone={BAND_TONE[h.band]}>
              {bandWord[h.band]}
            </Tag>
          </span>
        );
      },
    },
    {
      key: 'liq',
      label: t('Liquidation price'),
      align: 'end',
      cell: (p) => fmtPrice(p.liquidationPrice, p.markPrice),
    },
    {
      key: 'distance',
      label: t('Distance'),
      align: 'end',
      cell: (p) => {
        const d = liquidationDistancePct(p);
        return d === null ? UNKNOWN : `${d}%`;
      },
    },
    {
      key: 'state',
      label: t('State'),
      cell: (p) => {
        const call = p.id && calls.status === 'ready' ? calls.data[p.id] : null;
        return (
          <span className="inline-flex flex-col">
            <span>{stateOf(p)}</span>
            {call ? (
              <span className="text-xs text-warn">
                {t('Margin call called', { n: String(call.sequence), health: `${bpsToPct(call.healthBps)}%` })}
              </span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: 'actions',
      label: t('Actions'),
      align: 'end',
      cell: (p) => (
        <PositionRowActions
          position={p}
          free={freeOf(balances, settleOf(p.symbol))}
          leverageCap={null}
          planeOff={planeOff}
          only={['add', 'reduce']}
          compact
          onChanged={refresh}
        />
      ),
    },
  ];

  return (
    <div className="flex min-w-0 flex-col [container:room/inline-size]" data-screen="margin">
      {/* The Trade bar sits in the content column below, under the title, so it lines up with the room. */}
      <div className="mx-auto flex w-full max-w-(--if-container-max) flex-col gap-8 px-(--if-gutter) py-6">
        <header className="lt-stack">
          <h1 className="text-xl font-semibold text-fg">{t('Margin account')}</h1>
          <p className="max-w-3xl text-base text-fg-2">{t('Margin intro')}</p>
        </header>
        <ModeStrip />

        {!userId ? (
          <StateBlock
            kind="refused"
            title={t('Sign in title')}
            body={t('Needs sign in')}
            action={{ label: t('Sign in'), href: `/login?redirect=${encodeURIComponent('/trade/margin')}` }}
          />
        ) : (
          <section aria-label={t('Margin account')} className="grid grid-cols-2 gap-6 md:grid-cols-5">
            <Stat
              label={t('Free balance')}
              money
              value={money(freeOf(balances, asset))}
              hint={t('Free balance hint', { asset })}
              asOf={balances.status === 'ready' ? balances.asOf : null}
              now={now}
              staleAfterMs={STALE_AFTER_MS.positions}
              refused={balances.status === 'refused' || balances.status === 'error'}
            />
            <Stat label={t('Margin posted')} money value={money(totals?.collateral)} {...stat} />
            <Stat label={t('Unrealised PnL')} money value={money(totals?.unrealizedPnl)} {...stat} />
            <Stat label={t('Open positions')} value={totals ? String(totals.count) : null} {...stat} />
            <Stat label={t('Margin calls')} value={callCount === null ? null : String(callCount)} />
          </section>
        )}

        {userId ? (
          <section aria-labelledby="margin-health" className="lt-stack">
            <h2 id="margin-health" className="text-md font-medium text-fg">
              {t('Position health')}
            </h2>
            <Table
              caption={t('Position health table')}
              dense
              scroll
              columns={columns}
              rows={rows}
              rowKey={(p) => p.id ?? p.symbol}
              empty={
                positions.status === 'loading' ? (
                  <StateBlock kind="loading" rows={3} label={t('Position health table')} />
                ) : positions.status === 'refused' ? (
                  <StateBlock kind="refused" title={t('Table error')} body={positions.code} code={positions.code} />
                ) : positions.status === 'error' ? (
                  <StateBlock kind="error" title={t('Table error')} onRetry={positions.retry} retryLabel={t('Try again')} />
                ) : (
                  <StateBlock
                    kind="empty"
                    title={t('No positions title')}
                    body={t('No positions body')}
                    action={{ label: t('Open futures desk'), onClick: () => navigate('/trade/futures') }}
                  />
                )
              }
            />
            <p className="text-xs text-fg-2">{t('Band note')}</p>
          </section>
        ) : null}

        <section aria-labelledby="margin-rules" className="grid gap-6 lg:grid-cols-2">
          <div className="lt-stack">
            <h2 id="margin-rules" className="text-md font-medium text-fg">
              {t('Margin rules')}
            </h2>
            <KeyValue
              label={t('Margin rules')}
              rows={[
                { label: t('Margin mode'), value: t('Isolated only') },
                { label: t('Cross margin'), value: t('Cross margin off') },
                { label: t('Portfolio margin'), value: t('Portfolio margin off') },
                { label: t('Hedge mode'), value: t('Hedge mode off') },
                { label: t('Collateral class'), value: `${t('Collateral cash')}. ${t('Collateral off')}` },
              ]}
            />
            <StateBlock kind="refused" title={t('Switch mode')} body={t('Switch mode reason')} />
          </div>
          <div className="lt-stack">
            <h2 className="text-md font-medium text-fg">{t('Spot margin')}</h2>
            <StateBlock
              kind="refused"
              title={t('Spot margin title')}
              body={t('Spot margin reason')}
              action={{ label: t('Trade spot'), href: '/trade/spot/BTC-USDT' }}
            />
            <ButtonLink tone="quiet" size="sm" href="/bank/loans">
              {t('Bank loans')}
            </ButtonLink>
            <h2 className="mt-4 text-md font-medium text-fg">{t('How liquidation works')}</h2>
            <ul className="flex list-disc flex-col gap-2 pl-5 text-sm text-fg-2">
              <li>{t('Liquidation point 1')}</li>
              <li>{t('Liquidation point 2')}</li>
              <li>{t('Liquidation point 3')}</li>
              <li>
                {t('Liquidation point 4')}{' '}
                <a className="text-accent-text underline" href="/trade/futures">
                  {t('ADL notice')}
                </a>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
