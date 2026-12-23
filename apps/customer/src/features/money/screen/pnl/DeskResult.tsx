import { useId, type ReactNode } from 'react';
import { Press, Tag, stepFocus } from '@intafaced/ui/app';
import { dec } from '../../../../data/decimal';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { moneyCopy } from '../copy';
import { num } from '../deps';
import { knownPart, type CoinResult, type Part } from '../pnl-desk-model';
import { PNL_VIEWS, type PnlFigures, type PnlViewName } from '../pnl-model';
import { Amount } from './parts';
import { knownWords, pnlDeskCopy } from './pnl-desk-copy';
import { FigureText, LeftOut, VIEW_COPY, VIEW_RULE, showView } from './result-words';

const trendOf = (usd: string | null, hidden: boolean) => {
  const value = hidden ? null : dec(usd);
  return value === null || value === 0n ? undefined : value < 0n ? 'loss' : 'gain';
};

export function DeskResult({
  exact,
  figures,
  view,
  search,
  coins,
  shown,
  fees,
  saleFees,
  hidden,
  notes,
}: {
  /** The exact amounts, which say what a known part covers. `figures` are the same amounts in the cents a person reads. */
  exact: PnlFigures;
  figures: PnlFigures;
  view: PnlViewName;
  search: string;
  coins: readonly CoinResult[];
  shown: { realised: ReactNode; unrealised: ReactNode };
  fees: string | null;
  /** Absent when there is no sale to pay a fee on. */
  saleFees: string | null | undefined;
  hidden: boolean;
  notes: ReactNode;
}) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { t: d } = pnlDeskCopy.useCopy();
  const { timeZone } = usePreferences();
  const id = useId();
  const partsOf: Partial<Record<PnlViewName, readonly Part[]>> = {
    all: coins.map((coin) => coin.total),
    unrealised: coins.map((coin) => coin.unrealised),
  };
  const trade = figures.last.trade;
  const tile = (option: PnlViewName) => {
    const figure = option === 'last' ? figures.last.figure : figures[option];
    const chosen = option === view;
    const known = knownPart(option === 'last' ? exact.last.figure : exact[option], partsOf[option]);
    const part = known && figure.kind === 'unknown' ? { ...known, usd: figure.known ?? known.usd } : null;
    const own = option === 'realised' || option === 'unrealised';
    const whole = own ? (
      <span data-testid="money-total" data-figure={option}>
        {figure.kind === 'none' ? <FigureText figure={figure} hidden={hidden} copy={copy} /> : shown[option]}
      </span>
    ) : (
      <FigureText figure={figure} hidden={hidden} copy={copy} />
    );
    const official = (
      <span
        data-testid={own ? undefined : 'money-total'}
        className={part === null ? 'pnl-tile__value' : undefined}
        data-known={figure.kind === 'value' || undefined}
        data-trend={part === null && figure.kind === 'value' ? trendOf(figure.usd, hidden) : undefined}
        data-figure={chosen ? 'view' : undefined}
        data-view={chosen ? option : undefined}
      >
        {whole}
      </span>
    );
    return (
      <Press
        key={option}
        className="pnl-tile"
        aria-pressed={chosen}
        aria-labelledby={`${id}-${option}`}
        aria-describedby={`${id}-${option}-is`}
        onClick={() => showView(search, option)}
      >
        <span className="pnl-tile__name" data-testid="money-label">
          <span id={`${id}-${option}`}>{t(VIEW_COPY[option])}</span>
          {part !== null ? <small>{knownWords(part, d)}</small> : null}
        </span>
        <span className="pnl-tile__is" id={`${id}-${option}-is`}>
          {part !== null ? (
            <span className="pnl-tile__value" data-known="" data-trend={trendOf(part.usd, hidden)} data-part="known">
              <Amount value={num.moneyChange(part.usd)} hidden={hidden} />
            </span>
          ) : null}
          {part === null ? (
            official
          ) : (
            <span className="pnl-tile__whole">
              {d('Whole result')} {official}
            </span>
          )}
        </span>
      </Press>
    );
  };
  return (
    <section className="ws-pane pnl-result" data-testid="money-card" aria-label={t('Result view')}>
      <header className="ws-head">
        <h2 className="app-head">{t('Result view')}</h2>
        <Tag>{t('Pnl indicator tag')}</Tag>
      </header>
      <div className="pnl-strip">
        <div
          className="pnl-tiles"
          role="group"
          aria-label={t('Show the result as')}
          onKeyDown={(event) => stepFocus(event, 'button', 'row')}
        >
          {PNL_VIEWS.map(tile)}
        </div>
        <dl className="pnl-tile pnl-tile--fees">
          <dt className="pnl-tile__name" data-testid="money-label">
            {t('Fees paid')}
          </dt>
          <dd className="pnl-tile__value" data-testid="money-total" data-figure="fees-paid" data-known={fees !== null || undefined}>
            {fees === null ? t('Trading fees unknown') : <Amount value={num.money(fees)} hidden={hidden} />}
          </dd>
        </dl>
      </div>
      <div className="pnl-why">
        <p data-testid="money-note">{t(VIEW_RULE[view])}</p>
        {view === 'last' && trade !== null ? (
          <p data-testid="money-note" data-label="last-trade" data-kind={trade.kind}>
            {t(trade.kind === 'sale' ? 'Last sale line' : 'Last buy line', { asset: trade.assetId, time: stamp(trade.at, timeZone) })}
          </p>
        ) : null}
        <LeftOut figure={view === 'last' ? figures.last.figure : figures[view]} copy={copy} />
        {saleFees !== undefined && (view === 'realised' || view === 'all') ? (
          <p data-testid="money-note" data-figure="sale-fees">
            {saleFees === null ? (
              t('Sale fees unknown')
            ) : (
              <>
                {t('Sale fees in result')} <Amount value={num.moneyExact(saleFees)} hidden={hidden} />
              </>
            )}
          </p>
        ) : null}
        {notes}
      </div>
    </section>
  );
}
