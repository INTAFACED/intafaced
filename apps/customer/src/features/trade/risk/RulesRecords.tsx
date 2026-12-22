import type { ReactNode } from 'react';
import { Pane, PaneEmpty, PaneRow, Stats, type Stat } from '@intafaced/ui/app';
import { add, dec, str, ZERO } from '../../../data/decimal';
import { fmtPct } from '../../../data/format';
import { WalletBar, useVenueAccount } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { Amount, Meter, trendOf } from '../screen/records/figures';
import { shareOf } from '../positions/risk-math';
import { DailyLossRule, useWhen } from './DailyLossParts';
import { LossCooldownRule } from './CooldownParts';
import { TradeLimitRule } from './TradeLimitParts';
import { useCoolDown, useDailyLoss, useTradeLimit, type CoolDownView, type DailyLossView, type TradeLimitView } from './daily-loss-source';
import { rulesRecordsCopy } from './rules-records-copy';

type T = ReturnType<typeof rulesRecordsCopy.useCopy>['t'];

export default function RulesRecords({ off }: { off: ReactNode }) {
  return (
    <VenueRecords room="rules" off={off}>
      {({ owner }) => (owner ? <Owned owner={owner} /> : <Unowned />)}
    </VenueRecords>
  );
}

function Side() {
  const { t } = rulesRecordsCopy.useCopy();
  return (
    <div className="rec-side">
      <Pane title={t('how')}>
        <ul className="rec-notes">
          <li>{t('howExit')}</li>
          <li>{t('howTighten')}</li>
          <li>{t('howLoosen')}</li>
          <li>{t('howDay')}</li>
        </ul>
      </Pane>
      <div className="rec-wallet">
        <WalletBar />
      </div>
    </div>
  );
}

function Unowned() {
  const { t } = rulesRecordsCopy.useCopy();
  return (
    <RecordsFrame room="rules" sub={t('sub')} side={<Side />}>
      <Pane title={t('strip')}>
        <PaneEmpty>{t('connectLead')}</PaneEmpty>
      </Pane>
    </RecordsFrame>
  );
}

const ready = <V,>(l: { status: string; data?: V }): V | null => (l.status === 'ready' && l.data !== undefined ? l.data : null);

function Owned({ owner }: { owner: string }) {
  const { t } = rulesRecordsCopy.useCopy();
  const when = useWhen();
  const daily = ready<DailyLossView>(useDailyLoss(owner));
  const cool = ready<CoolDownView>(useCoolDown(owner));
  const limit = ready<TradeLimitView>(useTradeLimit(owner));
  const account = useVenueAccount(owner);
  const asset = daily?.asset ?? 'USDC';
  const loss = daily?.today?.loss ?? null;
  const cap = daily?.active?.limit ?? null;
  const used = shareOf(loss, cap);
  const resets = daily?.today ? when(daily.today.resetsAt) : '—';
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
          <Meter value={used} tone={daily?.today?.reached ? 'loss' : undefined} />
          <Amount value={loss} asset={asset} />
        </>
      ),
      trend: daily?.today?.reached ? 'loss' : undefined,
      sub: cap ? t('todaySub', { limit: `${cap} ${asset}`, resets }) : t('todayNoLimit', { resets }),
    },
    {
      key: 'cool',
      label: t('cooldown'),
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
        ? t('tradeLimitSub', { hour: String(limit.counted.hour.count), day: String(limit.counted.day.count) })
        : undefined,
    },
  ];
  const since = daily?.today?.since ?? new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
  const fills = (account.fills.data?.value ?? [])
    .filter((f) => f.realisedPnl !== null && f.filledAt >= since)
    .sort((a, b) => a.filledAt.localeCompare(b.filledAt));
  let running = ZERO;
  const rows = fills.map((f) => {
    running = add(running, dec(f.realisedPnl) ?? ZERO);
    return { fill: f, running: str(running) };
  });
  return (
    <RecordsFrame room="rules" sub={t('sub')} side={<Side />}>
      <section className="rec-strip" aria-label={t('strip')}>
        <Stats items={items} label={t('strip')} />
      </section>
      <PaneRow cols="repeat(3, minmax(0, 1fr))">
        <div className="rec-rule">
          <DailyLossRule owner={owner} />
        </div>
        <div className="rec-rule">
          <LossCooldownRule owner={owner} />
        </div>
        <div className="rec-rule">
          <TradeLimitRule owner={owner} />
        </div>
      </PaneRow>
      <Pane title={t('closes')} sub={t('closesSub')} flush fill>
        {account.fills.data === null ? (
          <PaneEmpty>{t('unread')}</PaneEmpty>
        ) : rows.length === 0 ? (
          <PaneEmpty>{t('noCloses')}</PaneEmpty>
        ) : (
          <table className="rec-table">
            <thead>
              <tr>
                <th scope="col">{t('hTime')}</th>
                <th scope="col">{t('hMarket')}</th>
                <th scope="col">{t('hSide')}</th>
                <th scope="col">{t('hSize')}</th>
                <th scope="col">{t('hPrice')}</th>
                <th scope="col">{t('hResult')}</th>
                <th scope="col">{t('hRunning')}</th>
                <th scope="col">{t('hUsed')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ fill, running: day }) => {
                const lost = dec(day) !== null && (dec(day) ?? ZERO) < ZERO ? str(-(dec(day) ?? ZERO)) : '0';
                const share = shareOf(lost, cap);
                return (
                  <tr key={fill.fillId}>
                    <th scope="row">{when(fill.filledAt)}</th>
                    <td>{fill.symbol}</td>
                    <td>{fill.side === 'buy' ? t('buy') : t('sell')}</td>
                    <td>{fill.amount}</td>
                    <td>{fill.price}</td>
                    <td data-trend={trendOf(fill.realisedPnl)}>
                      <Amount value={fill.realisedPnl} asset="" signed />
                    </td>
                    <td data-trend={trendOf(day)}>
                      <Amount value={day} asset="" signed />
                    </td>
                    <td>
                      <Meter value={share} tone="loss" />
                      {share === null ? '—' : fmtPct(share, { signed: false, places: 0 })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Pane>
    </RecordsFrame>
  );
}

function dailyWords(view: DailyLossView | null, t: T): string {
  if (!view) return t('unread');
  if (!view.active) return t('off');
  const limit = `${view.active.limit} ${view.asset ?? ''}`.trim();
  return view.active.mode === 'blocking' ? t('blocking', { limit }) : t('advisory', { limit });
}

function coolWords(view: CoolDownView | null, t: T): string {
  if (!view) return t('unread');
  if (!view.active) return t('off');
  const minutes = String(view.active.minutes);
  return view.active.mode === 'blocking' ? t('coolBlocking', { minutes }) : t('coolAdvisory', { minutes });
}

function limitWords(view: TradeLimitView | null, t: T): string {
  if (!view) return t('unread');
  if (!view.active) return t('off');
  const hour = view.active.perHour === null ? t('noCap') : String(view.active.perHour);
  const day = view.active.perDay === null ? t('noCap') : String(view.active.perDay);
  return view.active.mode === 'blocking' ? t('limitBlocking', { hour, day }) : t('limitAdvisory', { hour, day });
}
