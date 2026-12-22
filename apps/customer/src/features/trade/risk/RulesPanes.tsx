import { Pane, PaneEmpty, Stats, type Stat } from '@intafaced/ui/app';
import { add, dec, str, ZERO } from '../../../data/decimal';
import { num } from '../../../data/figures';
import { dates } from '../../../data/dates';
import { marketName } from '../../../data/market-name';
import { usePreferences } from '../../../shared/preferences';
import type { VenueFill } from '../venue-api';
import { Amount, Meter, Unknown, centsText, trendOf } from '../screen/records/figures';
import { RecordsUnowned } from '../screen/records/RecordsUnowned';
import { shareOf } from '../positions/risk-math';
import type { CoolDownView, DailyLossView, TradeLimitView } from './daily-loss-source';
import { rulesRecordsCopy } from './rules-records-copy';

type T = ReturnType<typeof rulesRecordsCopy.useCopy>['t'];

function useWhen(): (iso: string) => string {
  const { timeZone } = usePreferences();
  return (iso: string) => dates.stamp(iso, timeZone);
}

function dailyWords(view: DailyLossView | null, t: T): string {
  if (!view) return t('unread');
  if (!view.active) return t('off');
  const limit = `${centsText(view.active.limit)} ${view.asset ?? ''}`.trim();
  return view.active.mode === 'blocking' ? t('blocking', { limit }) : t('advisory', { limit });
}

function coolWords(view: CoolDownView | null, t: T): string {
  if (!view) return t('unread');
  if (!view.active) return t('off');
  const minutes = num.count(view.active.minutes);
  return view.active.mode === 'blocking' ? t('coolBlocking', { minutes }) : t('coolAdvisory', { minutes });
}

function limitWords(view: TradeLimitView | null, t: T): string {
  if (!view) return t('unread');
  if (!view.active) return t('off');
  const hour = view.active.perHour === null ? t('noCap') : num.count(view.active.perHour);
  const day = view.active.perDay === null ? t('noCap') : num.count(view.active.perDay);
  return view.active.mode === 'blocking' ? t('limitBlocking', { hour, day }) : t('limitAdvisory', { hour, day });
}

export function RulesStrip({
  daily,
  cool,
  limit,
}: {
  daily: DailyLossView | null;
  cool: CoolDownView | null;
  limit: TradeLimitView | null;
}) {
  const { t } = rulesRecordsCopy.useCopy();
  const when = useWhen();
  const asset = daily?.asset ?? '';
  const loss = daily?.today?.loss ?? null;
  const cap = daily?.active?.limit ?? null;
  const resets = daily?.today ? when(daily.today.resetsAt) : null;
  const items: Stat[] = [
    {
      key: 'daily',
      label: t('daily'),
      value: dailyWords(daily, t),
      sub: daily?.pending ? t('pending', { time: when(daily.pending.effectiveAt) }) : undefined,
    },
    {
      key: 'today',
      label: t('today'),
      value: (
        <>
          <Meter value={shareOf(loss, cap)} tone={daily?.today?.reached ? 'loss' : undefined} />
          <Amount value={loss} asset={asset} />
        </>
      ),
      trend: daily?.today?.reached ? 'loss' : undefined,
      sub:
        resets === null
          ? undefined
          : cap
            ? t('todaySub', { limit: `${centsText(cap)} ${asset}`.trim(), resets })
            : t('todayNoLimit', { resets }),
    },
    {
      key: 'cool',
      label: t('coolDown'),
      value: coolWords(cool, t),
      sub: cool?.cooling
        ? t('cooling', { time: when(cool.cooling.endsAt) })
        : cool?.pending
          ? t('pending', { time: when(cool.pending.effectiveAt) })
          : undefined,
    },
    {
      key: 'limit',
      label: t('tradeLimit'),
      value: limitWords(limit, t),
      sub: limit?.counted
        ? t('tradeLimitSub', { hour: num.count(limit.counted.hour.count), day: num.count(limit.counted.day.count) })
        : undefined,
    },
  ];
  return (
    <section className="rec-strip" aria-label={t('strip')}>
      <Stats items={items} label={t('strip')} />
    </section>
  );
}

export function RulesCloses({ fills, since, cap }: { fills: readonly VenueFill[] | null; since: string; cap: string | null }) {
  const { t } = rulesRecordsCopy.useCopy();
  const when = useWhen();
  const closes = (fills ?? [])
    .filter((f) => f.realisedPnl !== null && f.filledAt >= since)
    .sort((a, b) => a.filledAt.localeCompare(b.filledAt));
  const today = (fills ?? []).filter((f) => f.filledAt >= since);
  const fees = today.reduce<bigint | null>((sum, f) => {
    const venue = dec(f.venueFee);
    const builder = dec(f.builderFee);
    return sum === null || venue === null || builder === null ? null : add(add(sum, venue), builder);
  }, ZERO);
  const feeAsset = today.every((f) => f.feeAsset === today[0]?.feeAsset) ? (today[0]?.feeAsset ?? '') : null;
  let running = ZERO;
  const rows = closes.map((f) => {
    running = add(running, dec(f.realisedPnl) ?? ZERO);
    return { fill: f, day: str(running) };
  });
  return (
    <Pane
      title={t('closes')}
      sub={t('closesSub')}
      level={2}
      flush
      foot={
        fills === null || today.length === 0 ? undefined : (
          <p className="rec-lead" data-testid="rules-fees-today">
            {t('feesToday', { count: today.length })}{' '}
            {fees === null || feeAsset === null ? <Unknown /> : <Amount value={str(fees)} asset={feeAsset} />}
          </p>
        )
      }
    >
      {fills === null ? (
        <PaneEmpty>{t('unread')}</PaneEmpty>
      ) : rows.length === 0 ? (
        <PaneEmpty>{t('noCloses')}</PaneEmpty>
      ) : (
        <table className="rec-table">
          <thead>
            <tr>
              <th scope="col">{t('hMarket')}</th>
              <th scope="col">{t('hResult')}</th>
              <th scope="col">{t('hRunning')}</th>
              <th scope="col">{t('hUsed')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ fill, day }) => {
              const parsed = dec(day) ?? ZERO;
              const used = shareOf(parsed < ZERO ? str(-parsed) : '0', cap);
              return (
                <tr key={fill.fillId}>
                  <th scope="row">
                    {marketName(fill.symbol)}{' '}
                    <small>
                      {t('closeLine', {
                        side: fill.side === 'buy' ? t('buy') : t('sell'),
                        amount: num.exact(fill.amount),
                        time: when(fill.filledAt),
                      })}
                    </small>
                  </th>
                  <td data-trend={trendOf(fill.realisedPnl)}>
                    <Amount value={fill.realisedPnl} asset="" signed />
                  </td>
                  <td data-trend={trendOf(day)}>
                    <Amount value={day} asset="" signed />
                  </td>
                  <td>{used === null ? <Unknown /> : num.share(used)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

export function RulesHow() {
  const { t } = rulesRecordsCopy.useCopy();
  return (
    <Pane title={t('how')} level={2}>
      <ul className="rec-notes">
        <li>{t('howExit')}</li>
        <li>{t('howTighten')}</li>
        <li>{t('howLoosen')}</li>
        <li>{t('howDay')}</li>
      </ul>
    </Pane>
  );
}

export function RulesConnect() {
  const { t } = rulesRecordsCopy.useCopy();
  return <RecordsUnowned label={t('strip')} stats={[t('daily'), t('today'), t('coolDown'), t('tradeLimit')]} lead={t('connectLead')} />;
}
