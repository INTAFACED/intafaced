import { useState, type ReactNode } from 'react';
import type { JournalTrade, TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import { Pairs, Pane, PaneEmpty, PaneRow, Stats, type Stat } from '@intafaced/ui/app';
import { fmtAmount, fmtPct } from '../../../data/format';
import { WalletBar } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { Amount, Meter, trendOf } from '../screen/records/figures';
import { JournalView, useJournalRead } from './Journal';
import { lessonsOf, type Group, type Lessons } from './journal-records-math';
import { journalRecordsCopy } from './journal-records-copy';

type T = ReturnType<typeof journalRecordsCopy.useCopy>['t'];

export default function JournalRecords({ off, path }: { off: ReactNode; path: string }) {
  return (
    <VenueRecords room="journal" off={off}>
      {({ owner }) => (owner ? <Owned owner={owner} path={path} /> : <Unowned />)}
    </VenueRecords>
  );
}

function Wallet() {
  return (
    <div className="rec-wallet">
      <WalletBar />
    </div>
  );
}

function Unowned() {
  const { t } = journalRecordsCopy.useCopy();
  return (
    <RecordsFrame room="journal" sub={t('sub')} side={<Wallet />}>
      <Pane title={t('strip')}>
        <PaneEmpty>{t('connectLead')}</PaneEmpty>
        <p className="rec-lead">{t('connectWhat')}</p>
      </Pane>
    </RecordsFrame>
  );
}

function Owned({ owner, path }: { owner: string; path: string }) {
  const { t } = journalRecordsCopy.useCopy();
  const read = useJournalRead(owner);
  const [side, setSide] = useState<HTMLElement | null>(null);
  const journal = read.data;
  const lessons = journal && journal.trades.length ? lessonsOf(journal.trades) : null;
  return (
    <RecordsFrame
      room="journal"
      sub={t('sub')}
      side={
        <div className="rec-side" ref={setSide}>
          <div className="rec-side-idle">{lessons ? <Pattern lessons={lessons} t={t} /> : null}</div>
          <Wallet />
        </div>
      }
    >
      {lessons && journal ? <Strip lessons={lessons} journal={journal} t={t} /> : null}
      <div className="rec-fill rec-journal">
        <JournalView owner={owner} path={path} records={{ read, side }} />
      </div>
      {lessons ? (
        <PaneRow cols="minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr)">
          <Pane title={t('byMarket')} flush>
            <GroupTable groups={lessons.byMarket} label={(g) => g.key} head={t('hMarket')} t={t} />
          </Pane>
          <Pane title={t('bySide')} flush>
            <GroupTable groups={lessons.bySide} label={(g) => (g.key === 'long' ? t('long') : t('short'))} head={t('bySide')} t={t} />
          </Pane>
          <Pane title={t('byHold')} flush>
            <GroupTable
              groups={lessons.byHold}
              label={(g) => t(`hold_${g.key as 'hour' | 'day' | 'week' | 'longer'}`)}
              head={t('byHold')}
              t={t}
            />
          </Pane>
        </PaneRow>
      ) : null}
    </RecordsFrame>
  );
}

function Strip({ lessons, journal, t }: { lessons: Lessons; journal: TradeJournal; t: T }) {
  const asset = journal.trades[0]?.feeAsset ?? '';
  const items: Stat[] = [
    {
      key: 'net',
      label: t('net'),
      value: <Amount value={lessons.net} asset={asset} signed />,
      trend: trendOf(lessons.net),
      sub: t('netSub', { count: String(lessons.count) }),
    },
    {
      key: 'win',
      label: t('winRate'),
      value: lessons.winRate === null ? '—' : fmtPct(lessons.winRate, { signed: false, places: 0 }),
      sub: t('winRateSub', { wins: String(lessons.wins), losses: String(lessons.losses) }),
    },
    {
      key: 'pf',
      label: t('profitFactor'),
      value: lessons.profitFactor === null ? '—' : fmtAmount(lessons.profitFactor, { places: 2, fixed: true }),
      sub: t('profitFactorSub'),
    },
    {
      key: 'per',
      label: t('expectancy'),
      value: <Amount value={lessons.expectancy} asset={asset} signed />,
      trend: trendOf(lessons.expectancy),
      sub: t('expectancySub'),
    },
    {
      key: 'r',
      label: t('averageR'),
      value: lessons.averageR === null ? '—' : `${fmtAmount(lessons.averageR, { places: 2, fixed: true })}R`,
      trend: trendOf(lessons.averageR),
      sub: t('averageRSub'),
    },
    {
      key: 'costs',
      label: t('costs'),
      value: <Amount value={lessons.fees} asset={asset} />,
      sub: t('costsSub', {
        fees: fmtAmount(lessons.fees, { places: 2, fixed: true }),
        funding: lessons.funding === null ? '—' : fmtAmount(lessons.funding, { places: 2, fixed: true }),
      }),
    },
    {
      key: 'kept',
      label: t('kept'),
      value: lessons.count === 0 ? '—' : fmtPct(String(lessons.kept / lessons.count), { signed: false, places: 0 }),
      sub: t('keptSub', { kept: String(lessons.kept), count: String(lessons.count) }),
    },
    {
      key: 'rules',
      label: t('rules'),
      value: <Amount value={journal.totals.rulesNetPnl} asset={asset} signed />,
      trend: trendOf(journal.totals.rulesNetPnl),
      sub: t('rulesSub'),
    },
  ];
  return (
    <section className="rec-strip" aria-label={t('strip')}>
      <Stats items={items} label={t('strip')} />
    </section>
  );
}

function GroupTable<G extends Group>({ groups, label, head, t }: { groups: readonly G[]; label: (g: G) => string; head: string; t: T }) {
  const top = groups.reduce((m, g) => (g.count > m ? g.count : m), 0);
  return (
    <table className="rec-table">
      <thead>
        <tr>
          <th scope="col">{head}</th>
          <th scope="col">{t('hTrades')}</th>
          <th scope="col">{t('hWon')}</th>
          <th scope="col">{t('hNet')}</th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => (
          <tr key={g.key}>
            <th scope="row">{label(g)}</th>
            <td>
              <Meter value={top === 0 ? null : String(g.count / top)} />
              {g.count}
            </td>
            <td>{g.count === 0 ? '—' : fmtPct(String(g.wins / g.count), { signed: false, places: 0 })}</td>
            <td data-trend={trendOf(g.net)}>
              <Amount value={g.net} asset="" signed />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TradeLine({ trade, t }: { trade: JournalTrade | null; t: T }) {
  if (!trade) return <>{t('none')}</>;
  return (
    <a href={`/trade/journal?trade=${encodeURIComponent(trade.tradeId)}`} className="rec-trade-link">
      {t('tradeLine', { side: trade.side === 'long' ? t('long') : t('short'), symbol: trade.symbol })}{' '}
      <span data-trend={trendOf(trade.netPnl)}>
        <Amount value={trade.netPnl} asset="" signed />
      </span>
    </a>
  );
}

function Pattern({ lessons, t }: { lessons: Lessons; t: T }) {
  return (
    <Pane title={t('pattern')}>
      <Pairs
        items={[
          { key: 'gw', label: t('grossWin'), value: <Amount value={lessons.grossWin} signed />, trend: trendOf(lessons.grossWin) },
          { key: 'gl', label: t('grossLoss'), value: <Amount value={lessons.grossLoss} signed />, trend: trendOf(lessons.grossLoss) },
          { key: 'aw', label: t('averageWin'), value: <Amount value={lessons.averageWin} signed />, trend: trendOf(lessons.averageWin) },
          { key: 'al', label: t('averageLoss'), value: <Amount value={lessons.averageLoss} signed />, trend: trendOf(lessons.averageLoss) },
          { key: 'best', label: t('best'), value: <TradeLine trade={lessons.best} t={t} /> },
          { key: 'worst', label: t('worst'), value: <TradeLine trade={lessons.worst} t={t} /> },
        ]}
      />
    </Pane>
  );
}
