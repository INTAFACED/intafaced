import { Pane, PaneEmpty, Stats, type Stat } from '@intafaced/ui/app';
import { add, dec, str, sub, ZERO } from '../../../data/decimal';
import { num } from '../../../data/figures';
import { dates } from '../../../data/dates';
import { marketName } from '../../../data/market-name';
import { usePreferences } from '../../../shared/preferences';
import { dayDate } from '../../../shared/time';
import type { VenueFill } from '../venue-api';
import { VENUE_FILLS_KEPT, venueFillResult } from '../venue/venue-fill-result';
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

export function RulesCloses({
  fills,
  since,
  cap,
  asset,
}: {
  fills: readonly VenueFill[] | null;
  since: string;
  cap: string | null;
  asset: string;
}) {
  const { t } = rulesRecordsCopy.useCopy();
  const when = useWhen();
  const today = (fills ?? []).filter((f) => f.filledAt >= since).sort((a, b) => a.filledAt.localeCompare(b.filledAt));
  let running: bigint | null = ZERO;
  const rows = today.flatMap((fill) => {
    const result = dec(venueFillResult(fill, asset));
    running = running === null || result === null ? null : add(running, result);
    return fill.realisedPnl === null ? [] : [{ fill, day: running === null ? null : str(running) }];
  });
  const { fees } = countedDay(today, asset);
  return (
    <Pane
      title={t('closes')}
      sub={t('closesSub')}
      level={2}
      flush
      foot={
        fills === null || today.length === 0 ? undefined : (
          <p className="rec-lead" data-testid="rules-fees-today">
            {t('feesToday', { count: today.length })} {fees === null ? <Unknown /> : <Amount value={str(fees)} asset={asset} />}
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
              const parsed = dec(day);
              const used = parsed === null ? null : shareOf(parsed < ZERO ? str(-parsed) : '0', cap);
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

const DAY_MS = 24 * 3_600_000;

function totalOf(values: readonly (string | null)[]): bigint | null {
  return values.reduce<bigint | null>((sum, value) => {
    const part = dec(value);
    return sum === null || part === null ? null : add(sum, part);
  }, ZERO);
}

/** External: One day's fills in the limit's asset, counted as the daily loss limit counts them. A fee nobody can price in that asset leaves the fees and the result unknown. */
export function countedDay(fills: readonly VenueFill[], asset: string) {
  const realised = totalOf(fills.map((f) => f.realisedPnl ?? '0'));
  const net = totalOf(fills.map((f) => venueFillResult(f, asset)));
  return { realised, net, fees: realised === null || net === null ? null : sub(realised, net) };
}

/** External: The last seven UTC days of fills, each with the loss the daily limit counts and how much of the limit it used. */
export function RulesWeek({ fills, cap, asset }: { fills: readonly VenueFill[] | null; cap: string | null; asset: string }) {
  const { t } = rulesRecordsCopy.useCopy();
  const today = new Date().setUTCHours(0, 0, 0, 0);
  const limit = dec(cap);
  const cutOff =
    fills !== null && fills.length >= VENUE_FILLS_KEPT
      ? fills.reduce((first, f) => Math.min(first, Date.parse(f.filledAt)), Infinity)
      : -Infinity;
  const days = Array.from({ length: 7 }, (_, i) => today - i * DAY_MS).map((start) => {
    const mine = (fills ?? []).filter((f) => {
      const at = Date.parse(f.filledAt);
      return at >= start && at < start + DAY_MS;
    });
    const closes = mine.filter((f) => f.realisedPnl !== null).length;
    if (start <= cutOff) return { start, fills: null, closes: null, realised: null, fees: null, loss: null };
    const { realised, net, fees } = countedDay(mine, asset);
    const loss = net === null ? null : net < ZERO ? -net : ZERO;
    return { start, fills: mine.length, closes, realised, fees, loss };
  });
  return (
    <Pane title={t('weekTitle')} sub={t('weekSub')} level={2} flush testId="rules-week">
      {fills === null ? (
        <PaneEmpty>{t('unread')}</PaneEmpty>
      ) : (
        <table className="rec-table">
          <thead>
            <tr>
              <th scope="col">{t('hDay')}</th>
              <th scope="col">{t('hFills')}</th>
              <th scope="col">{t('hCloses')}</th>
              <th scope="col">{t('hResult')}</th>
              <th scope="col">{t('hFees')}</th>
              <th scope="col">{t('hCounted')}</th>
              <th scope="col">{t('hUsed')}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              const used = day.loss === null ? null : shareOf(str(day.loss), cap);
              const reached = day.loss !== null && limit !== null && limit > ZERO && day.loss >= limit;
              return (
                <tr key={day.start}>
                  <th scope="row">{dayDate(new Date(day.start).toISOString(), 'UTC')}</th>
                  <td>{day.fills === null ? <Unknown /> : num.count(day.fills)}</td>
                  <td>{day.closes === null ? <Unknown /> : num.count(day.closes)}</td>
                  <td data-trend={day.realised === null ? undefined : trendOf(str(day.realised))}>
                    {day.realised === null ? <Unknown /> : <Amount value={str(day.realised)} asset="" signed />}
                  </td>
                  <td>{day.fees === null ? <Unknown /> : <Amount value={str(day.fees)} asset="" />}</td>
                  <td>{day.loss === null ? <Unknown /> : <Amount value={str(day.loss)} asset={asset} />}</td>
                  <td data-reached={reached || undefined}>
                    {limit === null ? (
                      t('off')
                    ) : used === null ? (
                      <Unknown />
                    ) : (
                      <>
                        <Meter value={used} tone={reached ? 'loss' : undefined} /> {num.share(used)}
                      </>
                    )}
                  </td>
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
  return (
    <RecordsUnowned
      label={t('strip')}
      stats={[t('daily'), t('today'), t('coolDown'), t('tradeLimit')]}
      lead={t('connectLead')}
      panes={[
        { title: t('daily'), columns: [t('cLimit'), t('today'), t('cMode')] },
        { title: t('coolDown'), columns: [t('cMinutes'), t('cCooling'), t('cMode')] },
        { title: t('tradeLimit'), columns: [t('cHour'), t('cDay'), t('cMode')] },
      ]}
    />
  );
}
