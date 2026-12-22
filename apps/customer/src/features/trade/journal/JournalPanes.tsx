import type { JournalTrade, TradeJournal } from '@intafaced/contracts/trade-journal-procedures';
import { Pairs, Pane, PaneRow, Stats, type Stat } from '@intafaced/ui/app';
import { num } from '../../../data/figures';
import { marketName } from '../../../data/market-name';
import { Amount, Meter, Unknown, centsText, trendOf } from '../screen/records/figures';
import { RecordsUnowned } from '../screen/records/RecordsUnowned';
import { recordsCopy } from '../screen/records/records-copy';
import type { Group, Lessons } from './journal-records-math';
import { journalRecordsCopy } from './journal-records-copy';

type T = ReturnType<typeof journalRecordsCopy.useCopy>['t'];

const share = (part: number, whole: number) => (whole === 0 ? null : String(part / whole));

export function JournalStrip({ lessons, journal }: { lessons: Lessons; journal: TradeJournal }) {
  const { t } = journalRecordsCopy.useCopy();
  const asset = journal.trades[0]?.feeAsset ?? '';
  const kept = share(lessons.kept, lessons.count);
  const items: Stat[] = [
    {
      key: 'net',
      label: t('net'),
      value: <Amount value={lessons.net} asset={asset} signed />,
      trend: trendOf(lessons.net),
      sub:
        lessons.known === lessons.count
          ? t('netSub', { count: num.count(lessons.count) })
          : t('netSubKnown', { known: num.count(lessons.known), count: num.count(lessons.count) }),
    },
    {
      key: 'win',
      label: t('winRate'),
      value: lessons.winRate === null ? <Unknown /> : num.share(lessons.winRate),
      sub: t('winRateSub', { wins: num.count(lessons.wins), losses: num.count(lessons.losses) }),
    },
    {
      key: 'pf',
      label: t('profitFactor'),
      value: lessons.profitFactor === null ? <Unknown /> : centsText(lessons.profitFactor),
      sub: t('profitFactorSub'),
    },
    {
      key: 'r',
      label: t('averageR'),
      value: lessons.averageR === null ? <Unknown /> : t('r', { r: centsText(lessons.averageR, true) }),
      trend: trendOf(lessons.averageR),
      sub: t('averageRSub'),
    },
    {
      key: 'costs',
      label: t('costs'),
      value: <Amount value={lessons.fees} asset={asset} />,
      sub: lessons.funding === null ? t('costsNoFunding') : t('costsSub', { funding: centsText(lessons.funding, true) }),
    },
    {
      key: 'kept',
      label: t('kept'),
      value: kept === null ? <Unknown /> : num.share(kept),
      sub: t('keptSub', { kept: num.count(lessons.kept), count: num.count(lessons.count) }),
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
        {groups.map((g) => {
          const won = share(g.wins, g.count);
          return (
            <tr key={g.key}>
              <th scope="row">{label(g)}</th>
              <td>
                <Meter value={share(g.count, top)} />
                {num.count(g.count)}
              </td>
              <td>{g.count === 0 ? <span className="rec-muted">{t('none')}</span> : won === null ? <Unknown /> : num.share(won)}</td>
              <td data-trend={g.count === 0 ? undefined : trendOf(g.net)}>
                {g.count === 0 ? <span className="rec-muted">{t('none')}</span> : <Amount value={g.net} asset="" signed />}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function JournalGroups({ lessons }: { lessons: Lessons }) {
  const { t } = journalRecordsCopy.useCopy();
  return (
    <PaneRow cols="minmax(0, 1.2fr) minmax(0, 0.9fr) minmax(0, 1.05fr)">
      <Pane title={t('byMarket')} flush>
        <GroupTable groups={lessons.byMarket} label={(g) => marketName(g.key)} head={t('hMarket')} t={t} />
      </Pane>
      <Pane title={t('bySide')} flush>
        <GroupTable groups={lessons.bySide} label={(g) => (g.key === 'long' ? t('long') : t('short'))} head={t('hSide')} t={t} />
      </Pane>
      <Pane title={t('byHold')} flush>
        <GroupTable
          groups={lessons.byHold}
          label={(g) => t(`hold_${g.key === 'hour' || g.key === 'day' || g.key === 'week' ? g.key : 'longer'}`)}
          head={t('hHeld')}
          t={t}
        />
      </Pane>
    </PaneRow>
  );
}

function TradeLine({ trade, t }: { trade: JournalTrade | null; t: T }) {
  if (!trade) return <>{t('none')}</>;
  return (
    <a href={`/trade/journal?trade=${encodeURIComponent(trade.tradeId)}`} className="rec-trade-link">
      {t('tradeLine', { side: trade.side === 'long' ? t('long') : t('short'), symbol: marketName(trade.symbol) })}{' '}
      <span data-trend={trendOf(trade.netPnl)}>
        <Amount value={trade.netPnl} asset="" signed />
      </span>
    </a>
  );
}

export function JournalPattern({ lessons }: { lessons: Lessons }) {
  const { t } = journalRecordsCopy.useCopy();
  return (
    <Pane title={t('pattern')} level={2}>
      <Pairs
        items={[
          { key: 'gw', label: t('grossWin'), value: <Amount value={lessons.grossWin} signed />, trend: trendOf(lessons.grossWin) },
          { key: 'gl', label: t('grossLoss'), value: <Amount value={lessons.grossLoss} signed />, trend: trendOf(lessons.grossLoss) },
          { key: 'per', label: t('expectancy'), value: <Amount value={lessons.expectancy} signed />, trend: trendOf(lessons.expectancy) },
          { key: 'aw', label: t('averageWin'), value: <Amount value={lessons.averageWin} signed />, trend: trendOf(lessons.averageWin) },
          { key: 'al', label: t('averageLoss'), value: <Amount value={lessons.averageLoss} signed />, trend: trendOf(lessons.averageLoss) },
          { key: 'best', label: t('best'), value: <TradeLine trade={lessons.best} t={t} /> },
          { key: 'worst', label: t('worst'), value: <TradeLine trade={lessons.worst} t={t} /> },
        ]}
      />
    </Pane>
  );
}

export function JournalHow() {
  const { t } = journalRecordsCopy.useCopy();
  return (
    <Pane title={t('how')} level={2}>
      <ul className="rec-notes">
        <li>{t('howNet')}</li>
        <li>{t('howR')}</li>
        <li>{t('howRules')}</li>
      </ul>
    </Pane>
  );
}

export function JournalConnect() {
  const { t } = journalRecordsCopy.useCopy();
  const c = recordsCopy.useCopy().t;
  return (
    <RecordsUnowned
      label={t('strip')}
      stats={[t('net'), t('winRate'), t('profitFactor'), t('averageR'), t('costs'), t('kept'), t('rules')]}
      columns={[
        c('cMarket'),
        c('cSide'),
        c('cClosed'),
        c('cEntry'),
        c('cExit'),
        c('cSize'),
        c('cRealised'),
        c('cFees'),
        c('cFunding'),
        c('cNet'),
      ]}
      lead={t('connectLead')}
      what={t('connectWhat')}
      panes={[
        { title: t('byMarket'), columns: [t('hMarket'), t('hTrades'), t('hWon'), t('hNet')] },
        { title: t('bySide'), columns: [t('hSide'), t('hTrades'), t('hWon'), t('hNet')] },
        { title: t('byHold'), columns: [t('hHeld'), t('hTrades'), t('hWon'), t('hNet')] },
      ]}
    />
  );
}
