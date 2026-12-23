import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Coin,
  Col,
  Door,
  EmptyPreview,
  HeroBalance,
  PnlChart,
  Grid,
  Icon,
  Key,
  Lines,
  OnlyOn,
  PaneRow,
  Row,
  Rows,
  Skel,
  Switch,
  Tag,
  CoinGhost,
  useAppProduct,
} from '@intafaced/ui/app';
import { AppScope } from '../../../../shared/app-system';
import { moneyCopy } from '../copy';
import { dec, navigate, refusalCopy, useTickers, num, marketName, marketCoin, sharedNames, venueNote } from '../deps';
import { MissingCost, basisRefusalWords } from './MissingCost';
import { ChooseField, TextField } from '@intafaced/ui/app';
import { Amount, Card, ErrorNote, Pressed, RefusedNote, TableBox } from './parts';
import {
  LOT_METHODS,
  coinMethod,
  lotAssetFromQuery,
  lotAccountFromQuery,
  lotAccounts,
  lotAssets,
  lotsOf,
  lotAccountOf,
  spaceOf,
  venueAccountOf,
  methodFromQuery,
  pickableLots,
  pnlFigures,
  atSellPrice,
  pnlView,
  saleFeesUsd,
  viewFromQuery,
  PNL_VIEWS,
  addFigures,
  type AssetPnl,
  type PnlFigure,
  type PnlFigures,
  type PnlViewName,
  type LotBook,
  type LotBookLot,
  type LotBookSale,
  type LotMethod,
  type MissingBasis,
  type LotMethodSource,
  type UnknownReason,
  unknownShareOf,
} from '../pnl-model';
import {
  useBasisOverride,
  useLotBook,
  useMissingBasis,
  useSaveLotChoice,
  useVenuePrices,
  type BasisOutcome,
  type LotChoice,
} from '../pnl-source';
import { PnlBreakdownCard, PnlTimePart, usePnlTime, type PerpsBeside } from './PnlOverTime';
import { firstActivity } from '../pnl-time-model';
import { ChangeInValueCard, ValueOverTimeCard, useValueTime } from './ValueOverTime';
import { pnlCents, type PnlAmounts } from '../pnl-cents';
import { PERP_WINDOW_DAYS, perpFigures, withPerps, type PerpBook, type PerpClosed, type PerpOpen, type PerpState } from '../pnl-perps';
import { useVenueFunding, useVenuePerps } from '../pnl-perps-source';
import { NONE, UNKNOWN, coinResults, fundingTotal, knownPart, partOf, partOfFigure, type CoinResult, type Part } from '../pnl-desk-model';
import { ByCoin, PaneNote, PnlDeskFrame, ResultStatement, type StatementParts } from './PnlDesk';
import { pnlDeskCopy } from './pnl-desk-copy';
import { DeskResult } from './DeskResult';
import { FigureText, LeftOut, VIEW_COPY, VIEW_RULE, showView } from './result-words';
import { useMoneyPortfolio } from '../portfolio-source';
import { stamp, utcDay } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { PracticeMark } from '../../../../shared/PracticeMark';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const REASON_COPY: Record<UnknownReason, 'Cost unknown' | 'No price now' | 'Cost not reconciled' | 'Not counted'> = {
  cost_unknown: 'Cost unknown',
  no_price: 'No price now',
  not_reconciled: 'Cost not reconciled',
  not_counted: 'Not counted',
};

const METHOD_COPY: Record<LotMethod, 'Method FIFO' | 'Method LIFO' | 'Method HIFO' | 'Method AVERAGE'> = {
  FIFO: 'Method FIFO',
  LIFO: 'Method LIFO',
  HIFO: 'Method HIFO',
  AVERAGE: 'Method AVERAGE',
};

const METHOD_WORD: Record<LotMethod, 'Method word FIFO' | 'Method word LIFO' | 'Method word HIFO' | 'Method word AVERAGE'> = {
  FIFO: 'Method word FIFO',
  LIFO: 'Method word LIFO',
  HIFO: 'Method word HIFO',
  AVERAGE: 'Method word AVERAGE',
};

const METHOD_SUB: Record<LotMethod, 'Method sub FIFO' | 'Method sub LIFO' | 'Method sub HIFO' | 'Method sub AVERAGE'> = {
  FIFO: 'Method sub FIFO',
  LIFO: 'Method sub LIFO',
  HIFO: 'Method sub HIFO',
  AVERAGE: 'Method sub AVERAGE',
};

const SOURCE_COPY: Record<
  LotBookLot['source'],
  'Source trade' | 'Source deposit' | 'Source reward' | 'Source transfer_in' | 'Source other_in'
> = {
  trade: 'Source trade',
  deposit: 'Source deposit',
  reward: 'Source reward',
  transfer_in: 'Source transfer_in',
  other_in: 'Source other_in',
};

const METHOD_SOURCE_COPY: Record<
  LotMethodSource,
  'Method from preview' | 'Method from day' | 'Method from coin' | 'Method from account' | 'Method from default'
> = {
  preview: 'Method from preview',
  day: 'Method from day',
  asset: 'Method from coin',
  account: 'Method from account',
  default: 'Method from default',
};

const RESIDUAL_COPY: Record<
  string,
  | 'Residual underflow'
  | 'Residual cost unavailable'
  | 'Residual unreconciled'
  | 'Residual incomplete'
  | 'Residual deposit policy'
  | 'Residual price at time'
> = {
  'tax.lot_underflow': 'Residual underflow',
  'tax.cost_basis_unavailable': 'Residual cost unavailable',
  'tax.lot_book_unreconciled': 'Residual unreconciled',
  'tax.lot_book_incomplete': 'Residual incomplete',
  'tax.deposit_basis_policy_unset': 'Residual deposit policy',
  'tax.price_at_time_unavailable': 'Residual price at time',
};

const NO_SPOT: PnlFigures = {
  all: { kind: 'none', reason: 'no_trades' },
  realised: { kind: 'none', reason: 'no_trades' },
  unrealised: { kind: 'none', reason: 'no_open_lots' },
  last: { trade: null, figure: { kind: 'none', reason: 'no_trades' } },
  day: { kind: 'none', reason: 'no_open_lots' },
};
const UNREAD: PnlFigure = { kind: 'unknown', reason: 'spot_unread', missing: [{ part: 'spot' }] };
const SPOT_UNREAD: PnlFigures = { all: UNREAD, realised: UNREAD, unrealised: UNREAD, last: { trade: null, figure: UNREAD }, day: UNREAD };

const wholeUsd = (figure: PnlFigure): string | null => (figure.kind === 'value' ? figure.usd : null);

type Save = (choice: LotChoice) => Promise<boolean>;

const CHOICE_REFUSAL: Record<string, 'Pick refused' | 'Choices not saved here' | 'Method not offered'> = {
  'tax.lot_pick_invalid': 'Pick refused',
  'tax.basis_store_unwired': 'Choices not saved here',
  'tax.lot_method_required': 'Method not offered',
};

function useChoiceSaver(copy: Copy): { save: Save; busy: boolean; message: string } {
  const send = useSaveLotChoice();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const save: Save = async (choice) => {
    setBusy(true);
    setMessage('');
    const result = await send(choice);
    setBusy(false);
    const refusal = result.ok ? undefined : CHOICE_REFUSAL[result.code];
    setMessage(
      result.ok
        ? copy.t('Choice saved')
        : result.unsure
          ? copy.t('Choice unsure')
          : refusal
            ? copy.t(refusal)
            : refusalCopy(result.code).title,
    );
    return result.ok;
  };
  return { save, busy, message };
}

const utcToday = () => utcDay(Date.now());

function usd(value: string | null, copy: Copy, signed = false): string {
  return value === null ? copy.t('Not known') : signed ? num.moneyChange(value) : num.money(value);
}

function trendOf(value: string | null, hidden = false): string {
  if (hidden || value === null) return '';
  if (value.startsWith('-') || value.startsWith('−')) return ' app-down';
  return /[1-9]/.test(value) ? ' app-gain' : '';
}

function MethodSwitch({ method, onChange, copy }: { method: LotMethod | null; onChange: (next: LotMethod) => void; copy: Copy }) {
  const { t } = copy;
  return (
    <div className="app-methods">
      <Pressed
        label={t('Matching method')}
        options={LOT_METHODS}
        value={method}
        words={(option) => t(METHOD_WORD[option])}
        names={(option) => t(METHOD_COPY[option])}
        onChoose={onChange}
        spread
      />
    </div>
  );
}

function HeadSum({ name, figure, hidden }: { name: string; figure: PnlFigure; hidden: boolean }) {
  const { t: d } = pnlDeskCopy.useCopy();
  const part = knownPart(figure);
  const sum = part?.usd ?? wholeUsd(figure);
  return sum === null ? null : (
    <span className="app-label app-t2">
      {name}{' '}
      <span className={`app-num${trendOf(sum, hidden)}`}>
        <Amount value={num.moneyChange(sum)} hidden={hidden} />
      </span>
      {part === null ? null : ` ${d('Known part')}`}
    </span>
  );
}

/** Under a key figure whose whole is not known: the part that is. */
function KnownBelow({ figure, hidden }: { figure: PnlFigure; hidden: boolean }) {
  const { t: d } = pnlDeskCopy.useCopy();
  const part = knownPart(figure);
  return part === null ? null : (
    <dd className="app-label app-t2" data-part="known">
      {d('Known part')} <Amount value={num.moneyChange(part.usd)} hidden={hidden} />
    </dd>
  );
}

type Tip = 'realised' | 'unrealised' | null;

function TipKey({ tip, open, label, onToggle }: { tip: Exclude<Tip, null>; open: Tip; label: string; onToggle: (tip: Tip) => void }) {
  return (
    <Key
      variant="info"
      data-testid="if-tip"
      aria-label={label}
      aria-expanded={open === tip}
      onClick={() => onToggle(open === tip ? null : tip)}
    >
      <Icon name="alert" small />
    </Key>
  );
}

function ResultHero({
  figures,
  view,
  search,
  saleFees,
  hidden,
  copy,
  keyFigures,
  chart,
  notes,
}: {
  figures: PnlFigures | null;
  view: PnlViewName;
  search: string;
  /** Absent when there is no sale to pay a fee on. */
  saleFees: string | null | undefined;
  hidden: boolean;
  copy: Copy;
  keyFigures: ReactNode;
  chart: ReactNode;
  notes: ReactNode;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const figure = figures === null ? null : view === 'last' ? figures.last.figure : figures[view];
  const trade = figures === null ? null : figures.last.trade;
  const { t: d } = pnlDeskCopy.useCopy();
  const part = figure === null ? null : knownPart(figure);
  return (
    <HeroBalance testId="money-card" chartClass="app-pnlhero" label={t('Result view')}>
      <div className="app-balance">
        <div data-testid="money-card__head" className="app-balance__label">
          <h2 className="app-label">{t('Result view')}</h2>
          <Tag>{t('Pnl indicator tag')}</Tag>
        </div>
        {part !== null ? (
          <p className="app-hero app-num" data-part="known">
            <Amount value={num.moneyChange(part.usd)} hidden={hidden} /> <small className="app-label app-t2">{d('Known part')}</small>
          </p>
        ) : null}
        {figure !== null ? (
          <p
            data-testid="money-total"
            className={figure.kind === 'value' ? 'app-hero app-num' : 'app-pnlhero__reason'}
            data-figure="view"
            data-view={view}
          >
            <FigureText figure={figure} hidden={hidden} copy={copy} />
          </p>
        ) : null}
        {figure !== null ? <LeftOut figure={figure} copy={copy} /> : null}
      </div>
      <Pressed
        label={t('Show the result as')}
        options={PNL_VIEWS}
        value={view}
        words={(option) => t(VIEW_COPY[option])}
        onChoose={(next) => showView(search, next)}
        scroll
      />
      {keyFigures}
      {chart}
      <div className="app-pnlhero__notes">
        {view === 'last' && trade !== null && trade !== undefined ? (
          <p data-testid="money-note" className="app-pline" data-label="last-trade" data-kind={trade.kind}>
            {t(trade.kind === 'sale' ? 'Last sale line' : 'Last buy line', { asset: trade.assetId, time: stamp(trade.at, timeZone) })}
          </p>
        ) : null}
        {saleFees !== undefined && (view === 'realised' || view === 'all') ? (
          <p data-testid="money-note" className="app-pline" data-figure="sale-fees">
            {saleFees === null ? (
              t('Sale fees unknown')
            ) : (
              <>
                {t('Sale fees in result')} <Amount value={num.moneyExact(saleFees)} hidden={hidden} />
              </>
            )}
          </p>
        ) : null}
        <p data-testid="money-note" className="app-pline">
          {t(VIEW_RULE[view])}
        </p>
        {notes}
      </div>
    </HeroBalance>
  );
}

function TransfersCard({
  book,
  save,
  busy,
  message,
  copy,
}: {
  book: LotBook;
  save: Save | null;
  busy: boolean;
  message: string;
  copy: Copy;
}) {
  const { t } = copy;
  const on = book.includeTransfers;
  return (
    <Card label={t('Transfers in results')}>
      <div data-testid="money-note" className="app-pnl-row">
        <Switch
          label={t('Include transfers')}
          checked={on}
          disabled={save === null || busy}
          onChange={(include: boolean) => void save?.({ choice: 'includeTransfers', input: { include } })}
        />
        <span className="app-body">{t('Include transfers')}</span>
      </div>
      <p data-testid="money-note" className="app-pline">
        {t(on ? 'Transfers on rule' : 'Transfers off rule')}
      </p>
      {save === null && !book.preview ? (
        <p data-testid="money-note" className="app-pline">
          {t(book.choices.status === 'unavailable' ? 'Choices unreadable' : 'Choices not saved here')}
        </p>
      ) : null}
      <p data-testid="money-note" className="app-pline" role="status">
        {message}
      </p>
    </Card>
  );
}

const deskHref = (symbol: string) => `/trade/perps?symbol=${encodeURIComponent(symbol)}`;
const lotsHref = (asset: string) => `/money/pnl?asset=${encodeURIComponent(asset)}#lots`;
const trendWord = (value: string | null, hidden = false) =>
  hidden || value === null ? undefined : value.startsWith('-') || value.startsWith('−') ? 'loss' : /[1-9]/.test(value) ? 'gain' : 'flat';

function perpSide(p: { side: 'long' | 'short'; times: string }, copy: Copy) {
  return copy.t(p.side === 'long' ? 'Perp long' : 'Perp short', { times: p.times });
}

function OpenRows({
  assets,
  perps,
  hidden,
  copy,
}: {
  assets: readonly AssetPnl[];
  perps: readonly PerpOpen[];
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const mask = (value: string): ReactNode => (hidden ? <Amount value="" hidden /> : value);
  const shared = sharedNames(perps.map((p) => p.symbol));
  return (
    <Rows label={t('Open')}>
      {perps.map((p, i) => (
        <li key={`${p.symbol}:${i}`}>
          <Row
            href={deskHref(p.symbol)}
            lead={<Coin asset={p.symbol} />}
            name={
              <>
                {marketName(p.symbol)} <span className="app-pnl-side">{perpSide(p, copy)}</span>
              </>
            }
            sub={
              <>
                {venueNote(p.symbol, shared)}
                {mask(
                  t('Coin row sub', {
                    qty: `${num.coin(p.size)} ${marketCoin(p.symbol)}`,
                    avg: num.priceUsd(p.entryPrice),
                    cost: p.costUsd === null ? t('Not known') : num.money(p.costUsd),
                  }),
                )}
              </>
            }
            value={mask(num.moneyChange(p.unrealisedUsd))}
            trend={trendWord(p.unrealisedUsd, hidden)}
            note={p.ratio === null ? undefined : mask(num.percent(p.ratio))}
            noteTrend={trendWord(p.unrealisedUsd, hidden)}
          />
        </li>
      ))}
      {assets.map((a) => (
        <li key={`${a.venueAccount ?? 'main'}:${a.asset}`}>
          <Row
            href={lotsHref(a.asset)}
            lead={<Coin asset={a.asset} />}
            name={a.asset}
            sub={mask(
              a.avgPriceUsd === null || a.costUsd === null
                ? t('Coin row sub unknown', { qty: `${num.coin(a.knownQty)} ${a.asset}` })
                : t('Coin row sub', {
                    qty: `${num.coin(a.knownQty)} ${a.asset}`,
                    avg: num.priceUsd(a.avgPriceUsd),
                    cost: num.money(a.costUsd),
                  }),
            )}
            value={
              a.unrealisedUsd === null
                ? a.reason === 'cost_unknown' || a.reason == null
                  ? t('Unknown, not zero')
                  : t(REASON_COPY[a.reason])
                : mask(num.moneyChange(a.unrealisedUsd))
            }
            trend={trendWord(a.unrealisedUsd, hidden)}
            note={
              a.unrealisedUsd === null
                ? a.reason === 'cost_unknown' || a.reason == null
                  ? t('Enter cost')
                  : undefined
                : a.unrealisedRatio === null
                  ? undefined
                  : mask(num.percent(a.unrealisedRatio))
            }
            noteTrend={trendWord(a.unrealisedUsd, hidden)}
          />
        </li>
      ))}
    </Rows>
  );
}

function OpenCard({
  assets,
  perps,
  figure,
  hidden,
  copy,
}: {
  assets: readonly AssetPnl[];
  perps: readonly PerpOpen[];
  figure: PnlFigure;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  return (
    <Card
      label={t('Open positions')}
      title={t('Open')}
      count={assets.length + perps.length}
      action={
        <span className="app-pnl-headend">
          <OnlyOn on="desktop">
            <HeadSum name={t('Unrealised')} figure={figure} hidden={hidden} />
          </OnlyOn>
          <Door href="/trade">{t('Open on the desk')}</Door>
        </span>
      }
    >
      <OnlyOn on="phone">
        <div>
          <OpenRows assets={assets} perps={perps} hidden={hidden} copy={copy} />
        </div>
      </OnlyOn>
      <OnlyOn on="desktop">
        <div>
          <TableBox label={t('Open positions')}>
            <table data-testid="money-table" className="app-table">
              <thead>
                <tr>
                  <th scope="col">{t('Coin')}</th>
                  <th scope="col" data-align="end">
                    {t('Bought quantity')}
                  </th>
                  <th scope="col" data-align="end">
                    {t('Average price')}
                  </th>
                  <th scope="col" data-align="end">
                    {t('Cost')}
                  </th>
                  <th scope="col" data-align="end">
                    {t('Worth now')}
                  </th>
                  <th scope="col" data-align="end">
                    {t('Unrealised')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {perps.map((p, i) => (
                  <tr key={`${p.symbol}:${i}`} data-perp={p.symbol} data-side={p.side}>
                    <th scope="row">
                      <a className="app-pnl-desk" href={deskHref(p.symbol)}>
                        {marketName(p.symbol)}
                      </a>{' '}
                      <span className="app-pnl-side">
                        {venueNote(p.symbol, sharedNames(perps.map((each) => each.symbol)))}
                        {perpSide(p, copy)}
                      </span>
                    </th>
                    <td data-label={t('Bought quantity')} data-align="end">
                      <Amount value={num.coin(p.size)} hidden={hidden} />
                    </td>
                    <td data-label={t('Average price')} data-align="end">
                      <Amount value={num.priceUsd(p.entryPrice)} hidden={hidden} />
                    </td>
                    <td data-label={t('Cost')} data-align="end">
                      <Amount value={usd(p.costUsd, copy)} hidden={hidden} />
                    </td>
                    <td data-label={t('Worth now')} data-align="end">
                      <Amount value={usd(p.worthUsd, copy)} hidden={hidden} />
                    </td>
                    <td data-label={t('Unrealised')} data-align="end" className={`app-num${trendOf(p.unrealisedUsd, hidden)}`}>
                      <Amount
                        value={`${num.moneyChange(p.unrealisedUsd)}${p.ratio !== null ? ` (${num.percent(p.ratio)})` : ''}`}
                        hidden={hidden}
                      />
                    </td>
                  </tr>
                ))}
                {assets.map((a) => (
                  <tr key={`${a.venueAccount ?? 'main'}:${a.asset}`} data-asset={a.asset} data-venue={a.venueAccount}>
                    <th scope="row">
                      {a.asset}
                      {a.venueAccount !== undefined ? (
                        <span data-testid="money-note" className="app-t2" data-label="venue">
                          {' '}
                          {t('In your venue account')}
                        </span>
                      ) : null}
                      {a.otherQty !== '0' ? (
                        <span data-testid="money-note" className="app-t2">
                          {' '}
                          {t('Other quantity', { qty: hidden ? '••••' : num.coin(a.otherQty), asset: a.asset })}
                        </span>
                      ) : null}
                      {a.uncountedQty !== '0' ? (
                        <span data-testid="money-note" className="app-t2" data-label="not-counted">
                          {' '}
                          {t('Uncounted quantity', { qty: hidden ? '••••' : num.coin(a.uncountedQty), asset: a.asset })}
                        </span>
                      ) : null}
                    </th>
                    <td data-label={t('Bought quantity')} data-align="end">
                      <Amount value={num.coin(a.knownQty)} hidden={hidden} />
                    </td>
                    <td data-label={t('Average price')} data-align="end" data-col="average">
                      {a.reason === 'not_counted' ? (
                        t('Not counted')
                      ) : (
                        <Amount value={a.avgPriceUsd === null ? t('Not known') : num.priceUsd(a.avgPriceUsd)} hidden={hidden} />
                      )}
                    </td>
                    <td data-label={t('Cost')} data-align="end" data-col="cost">
                      {a.reason === 'not_counted' ? t('Not counted') : <Amount value={usd(a.costUsd, copy)} hidden={hidden} />}
                    </td>
                    <td data-label={t('Worth now')} data-align="end">
                      <Amount value={usd(a.valueUsd, copy)} hidden={hidden} />
                    </td>
                    <td data-label={t('Unrealised')} data-align="end" data-col="unrealised">
                      {a.unrealisedUsd === null ? (
                        <span>{t(REASON_COPY[a.reason ?? 'cost_unknown'])}</span>
                      ) : (
                        <Amount
                          value={`${usd(a.unrealisedUsd, copy, true)}${a.unrealisedRatio !== null ? ` (${num.percent(a.unrealisedRatio)})` : ''}`}
                          hidden={hidden}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableBox>
        </div>
      </OnlyOn>
    </Card>
  );
}

function ClosedCard({
  sales,
  perps,
  figure,
  hidden,
  copy,
}: {
  sales: readonly LotBookSale[];
  perps: readonly PerpClosed[];
  figure: PnlFigure;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const { t: d } = pnlDeskCopy.useCopy();
  const { timeZone } = usePreferences();
  const maskText = (value: string) => (hidden ? '••••' : value);
  const maskValue = (value: string): ReactNode => (hidden ? <Amount value="" hidden /> : value);
  const count = sales.length + perps.length;
  return (
    <Card
      label={t('Closed')}
      count={count}
      action={count > 0 ? <HeadSum name={d('Closed trades')} figure={figure} hidden={hidden} /> : undefined}
    >
      {count === 0 ? (
        <p data-testid="money-note" className="app-pline">
          {t('Nothing closed yet')}
        </p>
      ) : (
        <Rows label={t('Closed')}>
          {perps.map((c) => (
            <li key={c.id}>
              <Row
                href={deskHref(c.symbol)}
                lead={<Icon name="trade" />}
                name={t(c.side === 'long' ? 'Perp closed long' : 'Perp closed short', { symbol: marketName(c.symbol) })}
                sub={`${venueNote(c.symbol, sharedNames(perps.map((each) => each.symbol)))}${stamp(c.at, timeZone)}`}
                value={maskValue(num.moneyChange(c.realisedUsd))}
                trend={trendWord(c.realisedUsd, hidden)}
                note={t('Realised')}
              />
            </li>
          ))}
          {[...sales]
            .sort((a, b) => b.disposedAt.localeCompare(a.disposedAt))
            .map((sale) => (
              <li key={`${sale.txId}:${sale.assetId}`}>
                <Row
                  href={lotsHref(sale.assetId)}
                  lead={<Icon name="send" />}
                  name={t(sale.kind === 'moved_out' ? 'Moved out row' : 'Sale row', {
                    asset: sale.assetId,
                    qty: maskText(num.coin(sale.qty)),
                  })}
                  sub={stamp(sale.disposedAt, timeZone)}
                  value={sale.realizedUsd === null ? t('Unknown, not zero') : maskValue(num.moneyChange(sale.realizedUsd))}
                  trend={trendWord(sale.realizedUsd, hidden)}
                  note={t('Realised')}
                />
              </li>
            ))}
        </Rows>
      )}
      {perps.length > 0 ? (
        <p data-testid="money-note" className="app-pline">
          {t('Perps window', { days: String(PERP_WINDOW_DAYS) })}
        </p>
      ) : null}
      <p className="app-pline">
        <a className="lt-link" data-testid="trade-history-link" href={TRADE_HISTORY_HREF}>
          {t('Trade history link')}
        </a>
      </p>
    </Card>
  );
}

function GhostRows({ rows }: { rows: number }) {
  return (
    <ul className="app-rows app-pnl-ghostrows">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i}>
          <span className="app-row app-row--plain">
            <span className="app-row__lead">
              <CoinGhost />
            </span>
            <span className="app-row__main">
              <span className="app-pnl-ghostbar" />
              <span className="app-pnl-ghostbar app-pnl-ghostbar--short" />
            </span>
            <span className="app-pnl-ghostbar app-pnl-ghostbar--end" />
          </span>
        </li>
      ))}
    </ul>
  );
}

type EmptyParts = { state: ReactNode; open: ReactNode; closed: ReactNode; measured: ReactNode; method: ReactNode; next: ReactNode };

function EmptyPage({ copy, side, desk }: { copy: Copy; side: ReactNode; desk?: (parts: EmptyParts) => ReactNode }) {
  const { t } = copy;
  const state = desk ? (
    <section className="ws-pane pnl-state" aria-label={t('Profit and loss')}>
      <div className="ws-body" data-testid="money-state" data-kind="empty">
        <p>
          <span className="app-head">{t('No trades to measure yet')}</span>
          <span className="app-label app-t2">{t('No trades to measure body')}</span>
        </p>
        <Key variant="lime" href="/trade">
          <Icon name="trade" small />
          {t('Place a trade')}
        </Key>
      </div>
    </section>
  ) : (
    <section className="app-panel" aria-label={t('Profit and loss')}>
      <div data-testid="money-state" data-kind="empty">
        <EmptyPreview
          preview={
            <div className="app-pnl-ghost">
              <PnlChart points={[]} label="" />
            </div>
          }
          words={
            <>
              <span className="app-head">{t('No trades to measure yet')}</span>
              <br />
              <span className="app-label app-t2">{t('No trades to measure body')}</span>
            </>
          }
          action={
            <Key variant="lime" href="/trade">
              <Icon name="trade" small />
              {t('Place a trade')}
            </Key>
          }
        />
      </div>
    </section>
  );
  const open = (
    <Card label={t('Open')}>
      <EmptyPreview preview={<GhostRows rows={3} />} words={t('Open ghost')} />
    </Card>
  );
  const closed = (
    <Card label={t('Closed')}>
      <EmptyPreview preview={<GhostRows rows={3} />} words={t('Closed ghost')} />
    </Card>
  );
  const measured = (
    <Card label={t('How it is measured')}>
      <Lines
        lines={[
          { label: t('Measured fees'), value: t('Measured fees how') },
          { label: t('Measured unknown'), value: t('Measured unknown how') },
          { label: t('Measured result'), value: <span data-indicator="true">{t('Pnl indicator tag')}</span> },
        ]}
      />
    </Card>
  );
  const method = (
    <Card label={t('Method')} count={t('Method until changed')}>
      <Rows label={t('Matching method')}>
        {LOT_METHODS.map((m) => (
          <li key={m}>
            <Row name={t(METHOD_WORD[m])} sub={t(METHOD_SUB[m])} />
          </li>
        ))}
      </Rows>
    </Card>
  );
  const next = (
    <Card label={t('Next')} count={t('Next count')}>
      <Rows label={t('Next')}>
        <li>
          <Row
            size="card"
            href="/wallet/venue"
            lead={<Icon name="deposit" />}
            name={t('Next deposit')}
            sub={t('Next deposit sub')}
            trailing={
              <span className="app-door">
                {t('Deposit')}
                <Icon name="chev" small />
              </span>
            }
          />
        </li>
        <li>
          <Row
            size="card"
            href="/trade"
            lead={<Icon name="trade" />}
            name={t('Next trade')}
            sub={t('Next trade sub')}
            trailing={
              <span className="app-door">
                {t('Open the desk')}
                <Icon name="chev" small />
              </span>
            }
          />
        </li>
      </Rows>
    </Card>
  );
  if (desk) return desk({ state, open, closed, measured, method, next });
  return (
    <>
      <Col span={8} stack="col">
        {state}
        {open}
        <OnlyOn on="desktop">
          <div>{closed}</div>
        </OnlyOn>
      </Col>
      <Col span={4} stack="col">
        {measured}
        {method}
        {next}
        {side}
      </Col>
    </>
  );
}

function SaleRows({
  book,
  missing,
  hidden,
  copy,
  save,
  busy,
}: {
  book: LotBook;
  missing: MissingBasis | null;
  hidden: boolean;
  copy: Copy;
  save: Save | null;
  busy: boolean;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  return (
    <Card label={t('Sales')} count={book.sales.length}>
      {book.sales.length === 0 ? (
        <p data-testid="money-note" className="app-pline">
          {t('No sales yet')}
        </p>
      ) : (
        <TableBox label={t('Sales')}>
          <table data-testid="money-table" className="app-table">
            <thead>
              <tr>
                <th scope="col">{t('Sold')}</th>
                <th scope="col" data-align="end">
                  {t('Quantity')}
                </th>
                <th scope="col" data-align="end">
                  {t('Received')}
                </th>
                <th scope="col" data-align="end">
                  {t('Cost')}
                </th>
                <th scope="col" data-align="end">
                  {t('Result')}
                </th>
                <th scope="col" data-align="end">
                  {t('Fee column')}
                </th>
                <th scope="col">{t('Matched by')}</th>
              </tr>
            </thead>
            <tbody>
              {book.sales.map((sale) => (
                <tr key={`${sale.txId}:${sale.assetId}`} data-sale={sale.txId}>
                  <th scope="row" data-kind={sale.kind} data-counted={sale.counted}>
                    {sale.assetId}{' '}
                    <span data-testid="money-note" className="app-t2">
                      {stamp(sale.disposedAt, timeZone)}
                    </span>
                    {sale.kind === 'moved_out' ? (
                      <span data-testid="money-note" className="app-t2" data-label="moved-out">
                        {' '}
                        {t('Moved out')}
                      </span>
                    ) : null}
                    {sale.counted !== 'all' ? (
                      <span data-testid="money-note" className="app-t2" data-label="not-counted">
                        {' '}
                        {t(sale.counted === 'none' ? 'Not counted' : 'Partly counted')}
                      </span>
                    ) : null}
                  </th>
                  <td data-label={t('Quantity')} data-align="end">
                    <Amount value={num.coin(sale.qty)} hidden={hidden} />
                  </td>
                  <td data-label={t('Received')} data-align="end">
                    <Amount value={usd(sale.proceedsUsd, copy)} hidden={hidden} />
                  </td>
                  <td data-label={t('Cost')} data-align="end">
                    <Amount value={usd(sale.costUsd, copy)} hidden={hidden} />
                  </td>
                  <td data-label={t('Result')} data-align="end" data-col="result">
                    {sale.realizedUsd === null ? (
                      <span>{sale.unmatchedQty !== '0' ? t('Part has no cost') : t('Cost unknown')}</span>
                    ) : (
                      <Amount value={usd(sale.realizedUsd, copy, true)} hidden={hidden} />
                    )}
                    {sale.basisSource === 'customer-entered' ? (
                      <span data-testid="money-note" className="app-t2" data-label="customer-entered">
                        {' '}
                        {t('Customer-entered')}
                      </span>
                    ) : null}
                    {missing
                      ? unknownShareOf(missing, sale).map((part, index) => (
                          <span
                            key={`${part.lotId ?? 'no-lot'}:${index}`}
                            data-testid="money-note"
                            className="app-t2"
                            data-effect="unknown-share"
                          >
                            {' '}
                            {t('Unknown share', { qty: `${hidden ? '••••' : num.exact(part.qty)} ${part.assetId}` })}
                          </span>
                        ))
                      : null}
                  </td>
                  <td data-label={t('Fee column')} data-align="end" data-col="fee">
                    <SaleFee sale={sale} hidden={hidden} copy={copy} />
                  </td>
                  <td data-label={t('Matched by')} data-col="method">
                    <span data-method={sale.method}>{t(METHOD_COPY[sale.method])}</span>{' '}
                    <span data-testid="money-note" className="app-t2">
                      {t(METHOD_SOURCE_COPY[sale.methodSource])}
                    </span>
                    {save !== null && (sale.method !== 'AVERAGE' || savedPick(book, sale)) ? (
                      <LotPick book={book} sale={sale} save={save} busy={busy} hidden={hidden} copy={copy} />
                    ) : null}
                    {!book.preview && sale.pickedLotId === null && savedPick(book, sale) ? (
                      <span data-testid="money-note" className="app-t2">
                        {' '}
                        {t('Pick not used')}
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
    </Card>
  );
}

function SaleFee({ sale, hidden, copy }: { sale: LotBookSale; hidden: boolean; copy: Copy }) {
  const { t } = copy;
  const fee = sale.fee;
  if (fee === undefined) return <span>{t('Fee none')}</span>;
  if (fee.status === 'unknown') return <span data-fee="unknown">{t('Fee unknown')}</span>;
  return (
    <span data-fee="known">
      <Amount value={t('Fee in coin', { amount: num.exact(fee.amount), asset: fee.assetId })} hidden={hidden} />
      {fee.usd !== null ? (
        <span data-testid="money-note" className="app-t2">
          {' '}
          <Amount value={num.moneyExact(fee.usd)} hidden={hidden} />
        </span>
      ) : null}
    </span>
  );
}

function savedPick(book: LotBook, sale: LotBookSale) {
  return book.choices.status === 'saved'
    ? book.choices.picks.find((p) => p.saleTxId === sale.txId && p.assetId === sale.assetId)
    : undefined;
}

function LotPick({
  book,
  sale,
  save,
  busy,
  hidden,
  copy,
}: {
  book: LotBook;
  sale: LotBookSale;
  save: Save;
  busy: boolean;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const saved = savedPick(book, sale);
  const lots = pickableLots(book, sale);
  const stale = saved && !lots.some((lot) => lot.id === saved.lotId) ? book.lots.find((lot) => lot.id === saved.lotId) : undefined;
  const options = [
    { value: '', label: t('By method') },
    ...(stale ? [...lots, stale] : lots).map((lot) => ({
      value: lot.id,
      label: t('Lot option', {
        time: stamp(lot.acquiredAt, timeZone),
        qty: hidden ? '••••' : num.exact(lot.qty),
        source: t(SOURCE_COPY[lot.source]),
      }),
    })),
    ...(saved && !stale && !lots.some((lot) => lot.id === saved.lotId) ? [{ value: saved.lotId, label: t('Lot gone') }] : []),
  ];
  return (
    <ChooseField
      label={t('Lot for this sale')}
      name={t('Lot for this sale')}
      options={options}
      value={saved?.lotId ?? ''}
      disabled={busy}
      onChange={(value) =>
        void save({
          choice: 'saleLot',
          input: { saleTxId: sale.txId, assetId: sale.assetId, lotId: value === '' ? null : value },
        })
      }
    />
  );
}

function ChoicesCard({ book, save, busy, message, copy }: { book: LotBook; save: Save; busy: boolean; message: string; copy: Copy }) {
  const { t } = copy;
  const [day, setDay] = useState(utcToday);
  const [dayAsset, setDayAsset] = useState('');
  const [dayMethod, setDayMethod] = useState<LotMethod>('FIFO');
  const choices = book.choices;
  return (
    <Card label={t('Your matching choices')}>
      {choices.status !== 'saved' ? (
        <p data-testid="money-note" className="app-pline">
          {t(choices.status === 'unavailable' ? 'Choices unreadable' : 'Choices not saved here')}
        </p>
      ) : (
        <>
          <div className="app-pnl-row">
            <ChooseField
              label={t('Method for all coins')}
              name={t('Method for all coins')}
              options={LOT_METHODS.map((m) => ({ value: m, label: t(METHOD_COPY[m]) }))}
              value={choices.accountMethod ?? book.method}
              disabled={busy}
              onChange={(value) => void save({ choice: 'lotMethod', input: { assetId: null, method: value as LotMethod } })}
            />
          </div>
          <p data-testid="money-note" className="app-pline">
            {t('Choices rule')}
          </p>
          <form
            data-testid="money-note-form"
            className="app-pnl-row"
            aria-label={t('Method for one day')}
            onSubmit={(event) => {
              event.preventDefault();
              void save({ choice: 'dayMethod', input: { day, assetId: dayAsset === '' ? null : dayAsset, method: dayMethod } });
            }}
          >
            <span data-testid="money-note" className="app-label app-t1">
              {t('Method for one day')}
            </span>{' '}
            <TextField label={t('Day in UTC')} type="date" value={day} required onChange={(event) => setDay(event.target.value)} />
            <ChooseField
              label={t('Coin for that day')}
              name={t('Coin for that day')}
              options={[{ value: '', label: t('All coins') }, ...lotAssets(book).map((a) => ({ value: a, label: a }))]}
              value={dayAsset}
              onChange={setDayAsset}
            />
            <ChooseField
              label={t('Method for that day')}
              name={t('Method for that day')}
              options={LOT_METHODS.map((m) => ({ value: m, label: t(METHOD_COPY[m]) }))}
              value={dayMethod}
              onChange={(value) => setDayMethod(value as LotMethod)}
            />
            <Key variant="line" type="submit" disabled={busy}>
              {t('Save day method')}
            </Key>
          </form>
          {choices.days.length > 0 ? (
            <ul data-testid="money-note" className="app-pnl-list" aria-label={t('Saved day methods')}>
              {choices.days.map((d) => (
                <li key={`${d.day}:${d.assetId ?? '*'}`} data-day={d.day}>
                  {t('Day method line', { day: d.day, coin: d.assetId ?? t('All coins'), method: t(METHOD_COPY[d.method]) })}{' '}
                  <Key
                    variant="quiet"
                    disabled={busy}
                    onClick={() => void save({ choice: 'dayMethod', input: { day: d.day, assetId: d.assetId, method: null } })}
                  >
                    {t('Remove')}
                  </Key>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      <p data-testid="money-note" className="app-pline" role="status">
        {message}
      </p>
    </Card>
  );
}

function priceSource(lot: LotBookLot, copy: Copy, timeZone: Parameters<typeof stamp>[1]): string {
  const v = lot.valuedAt;
  if (v === null) return '';
  const frame = v.timeframe === '1m' ? copy.t('Candle minute') : v.timeframe === '1h' ? copy.t('Candle hour') : copy.t('Candle day');
  return copy.t('Price source', { market: v.market, frame, time: v.candleAt === null ? '' : stamp(v.candleAt, timeZone) });
}

function LotRows({
  book,
  search,
  hidden,
  copy,
  onRemove,
  save,
  busy,
}: {
  book: LotBook;
  search: string;
  hidden: boolean;
  copy: Copy;
  onRemove: (lotId: string) => Promise<BasisOutcome>;
  save: Save | null;
  busy: boolean;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const assets = lotAssets(book);
  const asset = lotAssetFromQuery(search, assets);
  if (asset === null) return null;
  const accounts = lotAccounts(book, asset);
  const account = lotAccountFromQuery(search, accounts);
  const lots = lotsOf(book, asset, account);
  const choose = (next: string) => {
    const params = new URLSearchParams(search);
    params.set('asset', next);
    params.delete('account');
    navigate(`/money/pnl?${params.toString()}`, true);
  };
  const chooseAccount = (next: string) => {
    const params = new URLSearchParams(search);
    if (next === 'all') params.delete('account');
    else params.set('account', next);
    navigate(`/money/pnl?${params.toString()}`, true);
  };
  const accountName = (key: string): string => {
    if (key === 'main') return t('Main account');
    if (key.startsWith('venue:')) {
      const found = venueAccountOf(book, key);
      const owner = found?.owner ?? key.split(':')[2] ?? key;
      const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
      const sub = found?.subAccount ?? key.split(':')[3] ?? null;
      if (sub) return t('Venue sub-account {owner} {sub}', { owner: short(owner), sub: short(sub) });
      return t('Venue account {owner}', { owner: short(owner) });
    }
    const spaceId = key;
    const space = spaceOf(book, spaceId);
    if (space === null) return t('Space {name}', { name: spaceId });
    return space.archived ? t('Space archived {name}', { name: space.name }) : t('Space {name}', { name: space.name });
  };
  const carried = book.lots.some((lot) => lot.carriedFrom !== undefined && lot.venueAccount === undefined);
  const carriedVenue = book.lots.some((lot) => lot.carriedFrom !== undefined && lot.venueAccount !== undefined);
  return (
    <Card label={t('Lots')} count={lots.length}>
      <div className="app-pnl-row">
        <ChooseField
          label={t('Lots for')}
          name={t('Coin for lots')}
          options={assets.map((a) => ({ value: a, label: a }))}
          value={asset}
          onChange={choose}
        />
        {accounts.length > 1 ? (
          <ChooseField
            label={t('Lots in')}
            name={t('Account for lots')}
            options={[{ value: 'all', label: t('All accounts') }, ...accounts.map((id) => ({ value: id, label: accountName(id) }))]}
            value={account}
            onChange={chooseAccount}
          />
        ) : null}
        {save !== null ? (
          <ChooseField
            label={t('Method for coin', { asset })}
            name={t('Method for coin', { asset })}
            options={[{ value: '', label: t('Same as all coins') }, ...LOT_METHODS.map((m) => ({ value: m, label: t(METHOD_COPY[m]) }))]}
            value={coinMethod(book, asset) ?? ''}
            disabled={busy}
            onChange={(value) =>
              void save({
                choice: 'lotMethod',
                input: { assetId: asset, method: value === '' ? null : (value as LotMethod) },
              })
            }
          />
        ) : null}
      </div>
      <p data-testid="money-note" className="app-pline">
        {t('Lots rule')}
      </p>
      {carried ? (
        <p data-testid="money-note" className="app-pline">
          {t('Carried rule')}
        </p>
      ) : null}
      {carriedVenue ? (
        <p data-testid="money-note" className="app-pline">
          {t('Carried rule venue')}
        </p>
      ) : null}
      {book.spaces !== undefined && book.spaces.status !== 'read' ? (
        <p data-testid="money-note" className="app-pline" data-refusal={book.spaces.code}>
          {t('Spaces not followed')}
        </p>
      ) : null}
      <TableBox label={t('Lots')}>
        <table data-testid="money-table" className="app-table">
          <thead>
            <tr>
              <th scope="col">{t('Acquired')}</th>
              <th scope="col">{t('Source')}</th>
              <th scope="col">{t('Account')}</th>
              <th scope="col" data-align="end">
                {t('Quantity')}
              </th>
              <th scope="col" data-align="end">
                {t('Left')}
              </th>
              <th scope="col" data-align="end">
                {t('Cost')}
              </th>
              <th scope="col" data-align="end">
                {t('Cost of what is left')}
              </th>
              <th scope="col" data-align="end">
                {t('Value on arrival')}
              </th>
              <th scope="col" data-align="end">
                {t('Days held')}
              </th>
            </tr>
          </thead>
          <tbody>
            {lots.map((lot) => (
              <tr key={lot.id} data-lot={lot.id} data-source={lot.source}>
                <th scope="row">{stamp(lot.acquiredAt, timeZone)}</th>
                <td data-label={t('Source')} data-col="source">
                  {t(SOURCE_COPY[lot.source])}
                  {lot.counted ? null : (
                    <span data-testid="money-note" className="app-t2" data-label="not-counted">
                      {' '}
                      {t('Not counted')}
                    </span>
                  )}
                </td>
                <td data-label={t('Account')} data-col="account" data-space={lot.spaceId ?? 'main'} data-venue={lot.venueAccount}>
                  {accountName(lotAccountOf(lot))}
                  {lot.carriedFrom !== undefined ? (
                    <span data-testid="money-note" className="app-t2" data-label="carried">
                      {' '}
                      {t('Moved between your accounts')} · {stamp(lot.carriedFrom.movedAt, timeZone)}
                    </span>
                  ) : null}
                </td>
                <td data-label={t('Quantity')} data-align="end" data-col="qty">
                  <Amount value={num.exact(lot.qty)} hidden={hidden} />
                </td>
                <td data-label={t('Left')} data-align="end" data-col="left">
                  <Amount value={num.exact(lot.remaining)} hidden={hidden} />
                </td>
                <td data-label={t('Cost')} data-align="end" data-col="cost">
                  {lot.costUsd === null ? <span>{t('Cost unknown')}</span> : <Amount value={usd(lot.costUsd, copy)} hidden={hidden} />}
                  {lot.basisSource === 'customer-entered' ? (
                    <CustomerEntered lotId={lot.basisLotId ?? lot.id} copy={copy} onRemove={onRemove} />
                  ) : null}
                </td>
                <td data-label={t('Cost of what is left')} data-align="end" data-col="cost-left">
                  {lot.remainingCostUsd === null ? (
                    <span>{t('Cost unknown')}</span>
                  ) : (
                    <Amount value={usd(lot.remainingCostUsd, copy)} hidden={hidden} />
                  )}
                </td>
                <td data-label={t('Value on arrival')} data-align="end" data-col="arrival">
                  {lot.valuedAt === null ? (
                    <span>{lot.source === 'trade' ? t('Bought, cost is what was paid') : t('No price at that time')}</span>
                  ) : (
                    <>
                      <Amount value={usd(lot.valuedAt.usd, copy)} hidden={hidden} />
                      <span data-testid="money-note" className="app-t2" data-col="price-source">
                        {' '}
                        {priceSource(lot, copy, timeZone)}
                      </span>
                    </>
                  )}
                </td>
                <td data-label={t('Days held')} data-align="end" data-col="days">
                  {lot.daysHeld === null ? t('Sold') : String(lot.daysHeld)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
      <p data-testid="money-note" className="app-pline">
        {t('Term rule unset')}
      </p>
    </Card>
  );
}

function VenueNotes({ book, copy }: { book: LotBook; copy: Copy }) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const venue = book.venue;
  if (venue?.status === 'unavailable')
    return (
      <p data-testid="money-note" className="app-pline" data-refusal={venue.code}>
        {t('Venue not read')}
      </p>
    );
  if (venue?.status !== 'read') return null;
  const shown = new Set(book.lots.map((lot) => lot.venueAccount).filter((key) => key !== undefined));
  return (
    <>
      {venue.accounts
        .filter((a) => shown.has(a.account))
        .map((a) => (
          <p key={a.account} data-testid="money-note" className="app-pline" data-venue={a.account} data-as-of={a.asOf}>
            {t('Venue as of', { time: stamp(a.asOf, timeZone) })}
          </p>
        ))}
    </>
  );
}

function CustomerEntered({ lotId, copy, onRemove }: { lotId: string; copy: Copy; onRemove: (lotId: string) => Promise<BasisOutcome> }) {
  const { t } = copy;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <span data-testid="money-note" className="app-t2" data-label="customer-entered">
      {' '}
      {t('Customer-entered')} · {t('Our record unknown')}{' '}
      <Key
        variant="quiet"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const result = await onRemove(lotId);
          setBusy(false);
          if (!result.ok) setMessage(basisRefusalWords(result, copy));
        }}
      >
        {t('Remove my price')}
      </Key>
      <span role="status">{message ?? ''}</span>
    </span>
  );
}

export default function Pnl({ search = '' }: { search?: string }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { hideBalances, timeZone } = usePreferences();
  const asked = useMemo(() => methodFromQuery(search), [search]);
  const ask = typeof asked === 'string' ? asked : null;
  const pick = (next: LotMethod) => navigate(`/money/pnl?method=${next}`, true);
  const book = useLotBook(ask);
  const missing = useMissingBasis(ask);
  const basis = useBasisOverride();
  const perpRead = useVenuePerps();
  const perps: PerpBook | null = perpRead.status === 'ready' ? perpRead.data : null;
  const hasPerps = perps !== null && perps.any;
  const missingData = missing.status === 'ready' ? missing.data : null;
  const [notice, setNotice] = useState<string | null>(null);
  const setPrice = async (input: Parameters<typeof basis.set>[0]) => {
    const result = await basis.set(input);
    if (result.ok) setNotice(t('Price saved'));
    return result;
  };
  const removePrice = async (lotId: string) => {
    const result = await basis.remove(lotId);
    if (result.ok) setNotice(t('Price removed'));
    return result;
  };
  const saver = useChoiceSaver(copy);
  const transfers = useChoiceSaver(copy);
  const viewName = useMemo(() => viewFromQuery(search), [search]);
  const method = ask !== 'saved' ? ask : book.status === 'ready' ? book.data.method : null;
  const portfolio = useMoneyPortfolio();
  const tickers = useTickers();
  const rows = useMemo(
    () => atSellPrice(portfolio.status === 'ready' ? portfolio.data.rows : null, tickers.status === 'ready' ? tickers.data : null),
    [portfolio, tickers],
  );
  const { prices: venuePrices, dayMoves } = useVenuePrices(
    book.status === 'ready' ? book.data.assets.filter((a) => a.venueAccount !== undefined).map((a) => a.assetId) : [],
  );
  const view = useMemo(() => (book.status === 'ready' ? pnlView(book.data, rows, venuePrices) : null), [book, rows, venuePrices]);
  const bookFigures = useMemo(
    () => (book.status === 'ready' ? pnlFigures(book.data, rows, Date.now(), venuePrices, dayMoves) : null),
    [book, rows, venuePrices, dayMoves],
  );
  const first = book.status === 'ready' ? firstActivity(book.data) : null;
  const time = usePnlTime(first, search);
  const value = useValueTime(search, first);
  const desk = useAppProduct() === 'desktop';
  const funding = useVenueFunding();
  const { t: d } = pnlDeskCopy.useCopy();

  const [tip, setTip] = useState<Tip>(null);
  const panel = (inside: ReactNode) => <section className="app-panel">{inside}</section>;
  const head = (
    <div className="app-c12 app-pagehead">
      <h1 className="app-title">
        {t('Profit and loss')}
        <PracticeMark />
      </h1>
      <span className="app-label app-t2">{t('Pnl page words')}</span>
    </div>
  );
  const methodCard = (
    <Card label={t('Matching method')} title={t('Method')} count={method === null ? undefined : t(METHOD_COPY[method])}>
      <MethodSwitch method={method} onChange={pick} copy={copy} />
      <details className="app-moneyfold">
        <summary>{t('Pnl basis details')}</summary>
        <div>
          <p data-testid="money-note">{t('Pnl method rule')}</p>
          <p>{t('Pnl buy fees')}</p>
          <p>{t('Pnl missing result')}</p>
        </div>
      </details>
      <p data-testid="money-note" className="app-pline" data-indicator="true">
        {t('Pnl indicator label')}
      </p>
      {book.status === 'ready' ? <VenueNotes book={book.data} copy={copy} /> : null}
      {perpRead.status === 'failed' ? (
        <p data-testid="money-note" className="app-pline" data-perps="unread">
          {t('Perps not read')}
        </p>
      ) : null}
    </Card>
  );
  const notices = (
    <p className="app-pline app-pnl-notice" role="status" data-testid="basis-notice">
      {notice ?? ''}
    </p>
  );
  const backLink = (
    <a
      className="app-link"
      href="/money"
      onClick={(event) => {
        event.preventDefault();
        navigate('/money');
      }}
    >
      {t('Back to Money')}
    </a>
  );
  const back = <p className="app-c12 app-pline">{backLink}</p>;
  const deskFrame = (main: ReactNode, side: ReactNode) => (
    <PnlDeskFrame label={t('Profit and loss')} title={t('Profit and loss')} aside={backLink} side={side}>
      {main}
    </PnlDeskFrame>
  );
  const perpsUnread = perpRead.status === 'failed';
  const perpsState: PerpState = perpsUnread
    ? 'unread'
    : perpRead.status === 'none'
      ? 'absent'
      : perpRead.status === 'loading'
        ? 'reading'
        : 'read';
  const fundingPart: StatementParts['funding'] =
    funding.status === 'loading'
      ? 'reading'
      : funding.status === 'failed'
        ? UNKNOWN
        : funding.status === 'ready'
          ? fundingTotal(funding.payments)
          : NONE;
  const perpFigure = perpFigures(perpsState, perps, fundingPart);
  const centsOf = (spot: PnlFigures, spotFees: PnlFigure, own: Pick<PnlAmounts, 'assets' | 'sales'> = { assets: [], sales: [] }) =>
    pnlCents({
      ...own,
      figures: withPerps(spot, perpFigure),
      spot,
      perps: perpFigure,
      spotFees,
      funding: fundingPart === 'reading' ? NONE : fundingPart,
      book: perps,
    });
  const statement = (
    spot: PnlFigures,
    spotFees: PnlFigure,
    cents: ReturnType<typeof pnlCents>,
    spotCoins: readonly Part[] = [],
    coins: readonly CoinResult[] = [],
  ): StatementParts => {
    const all = addFigures(spot.all, perpFigure.result);
    const row = (
      keys: readonly [spot: string, perps: string, total: string],
      own: PnlFigure,
      perpetuals: PnlFigure,
      ownCoins: readonly Part[] = [],
      allCoins: readonly Part[] = [],
    ) => ({
      spot: cents.part(keys[0], partOfFigure(own, ownCoins)),
      perps: cents.part(keys[1], partOfFigure(perpetuals)),
      total: cents.part(keys[2], partOfFigure(addFigures(own, perpetuals), allCoins)),
    });
    const resultKnown = knownPart(
      all,
      coins.map((coin) => coin.total),
    );
    return {
      unrealised: row(
        ['openSpot', 'openPerps', 'unrealised'],
        spot.unrealised,
        perpFigure.unrealised,
        spotCoins,
        coins.map((coin) => coin.unrealised),
      ),
      realised: row(['closedSpot', 'closedPerps', 'closed'], spot.realised, perpFigure.closed),
      result: <FigureText figure={cents.figure('all', all)} hidden={hideBalances} copy={copy} />,
      resultKnown: resultKnown && { ...resultKnown, usd: cents.usd('all', resultKnown.usd) },
      fees: row(['spotFees', 'perpFeesPaid', 'fees'], spotFees, perpFigure.fees),
      funding: fundingPart === 'reading' ? fundingPart : cents.part('funding', fundingPart),
      spotUnread: spot === SPOT_UNREAD,
      perps: perpsState,
    };
  };
  const tie = (
    <p className="app-pline pnl-tie">
      {d('Same as Home')}{' '}
      <a className="app-link" href="/home">
        {d('Open Home')}
      </a>
    </p>
  );
  const besideValue = (statement: ReactNode) =>
    value.read.status === 'verify' ? (
      statement
    ) : (
      <PaneRow cols={perpsState === 'absent' ? 'minmax(0, 1fr) minmax(0, 1.35fr)' : 'minmax(0, 1.1fr) minmax(0, 1fr)'}>
        {statement}
        <ValueOverTimeCard value={value} search={search} picker hidden={hideBalances} />
      </PaneRow>
    );
  const frame = (inside: ReactNode) => (
    <AppScope label={t('Profit and loss')}>
      <div data-testid="if-money">
        <Grid>
          {head}
          {inside}
          {back}
        </Grid>
      </div>
    </AppScope>
  );

  const ready = book.status === 'ready' ? book.data : null;
  const bookEmpty =
    ready === null ||
    view === null ||
    (ready.assets.every((a) => a.openQty === '0' && a.uncountedQty === '0') &&
      ready.sales.length === 0 &&
      ready.venue?.status !== 'unavailable');

  // With no coin to show, "no trades yet" is said only once the positions are read.
  const loading = book.status === 'loading' || (ready !== null && bookEmpty && perpsState === 'reading');
  let state: ReactNode = null;
  if (loading) {
    state = panel(<Skel rows={3} label={t('Profit and loss')} />);
  } else if (book.status === 'error') {
    state = panel(<ErrorNote title={t('Couldn’t load your profit and loss')} onRetry={book.retry} retryLabel={t('Try again')} />);
  } else if (book.status === 'refused' && ask === null) {
    state = panel(<RefusedNote words={{ title: t('Method not offered'), body: t('Method not offered body') }} />);
  } else if (book.status === 'refused') {
    state = panel(<RefusedNote words={refusalCopy(book.code, book)} />);
  }
  if (state !== null && desk) {
    const perpCoins = coinResults({
      assets: [],
      sales: [],
      perpsOpen: (perps?.open ?? []).map((p) => ({ coin: marketCoin(p.symbol), unrealisedUsd: p.unrealisedUsd })),
      perpsClosed: (perps?.closed ?? []).map((c) => ({ coin: marketCoin(c.symbol), realisedUsd: c.realisedUsd })),
    });
    const cents = centsOf(SPOT_UNREAD, UNREAD);
    return deskFrame(
      <>
        <section className="ws-pane pnl-state" aria-label={t('Profit and loss')}>
          <div className="ws-body">{state}</div>
        </section>
        {loading ? null : (
          <>
            <PaneNote label={d('Statement')}>{d('Book unread words')}</PaneNote>
            {besideValue(<ResultStatement parts={statement(SPOT_UNREAD, UNREAD, cents)} hidden={hideBalances} />)}
            {hasPerps ? (
              <>
                <ByCoin coins={perpCoins.map(cents.coin)} hidden={hideBalances} perps />
                <OpenCard
                  assets={[]}
                  perps={cents.open}
                  figure={cents.figure('openPerps', perpFigure.unrealised)}
                  hidden={hideBalances}
                  copy={copy}
                />
                <ClosedCard
                  sales={[]}
                  perps={cents.closed}
                  figure={cents.figure('closedPerps', perpFigure.closed)}
                  hidden={hideBalances}
                  copy={copy}
                />
              </>
            ) : null}
          </>
        )}
      </>,
      <>
        {methodCard}
        {loading ? null : <ChangeInValueCard value={value} hidden={hideBalances} tie={tie} />}
      </>,
    );
  }
  if (state !== null) {
    return frame(
      <>
        <Col span={8} stack="col">
          {state}
        </Col>
        <Col span={4} stack="col">
          {methodCard}
        </Col>
      </>,
    );
  }

  const nothing = bookEmpty && !hasPerps && !perpsUnread;
  if (nothing && desk) {
    return (
      <EmptyPage
        copy={copy}
        side={null}
        desk={(parts) =>
          deskFrame(
            <>
              {parts.state}
              {besideValue(
                <ResultStatement parts={statement(NO_SPOT, NO_SPOT.all, centsOf(NO_SPOT, NO_SPOT.all))} hidden={hideBalances} />,
              )}
              <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
                {parts.open}
                {parts.closed}
              </PaneRow>
            </>,
            <>
              {parts.next}
              <ChangeInValueCard value={value} hidden={hideBalances} tie={tie} />
              {parts.measured}
              {parts.method}
            </>,
          )
        }
      />
    );
  }
  if (nothing) {
    return frame(
      <EmptyPage
        copy={copy}
        side={
          <>
            <ChangeInValueCard value={value} hidden={hideBalances} />
            <ValueOverTimeCard value={value} search={search} picker hidden={hideBalances} />
          </>
        }
      />,
    );
  }

  const data = bookEmpty ? null : ready;
  const shownView = data !== null ? view : null;
  const spotFigures = bookFigures ?? NO_SPOT;
  const spotFees: PnlFigure =
    data === null
      ? NO_SPOT.all
      : data.feesUsd === null
        ? { kind: 'unknown', reason: 'cost_unknown', missing: [{ part: 'fees' }] }
        : { kind: 'value', usd: data.feesUsd };
  const cents = centsOf(spotFigures, spotFees, { assets: shownView?.assets ?? [], sales: data?.sales ?? [] });
  const { figures } = cents;
  const realisedShown = wholeUsd(figures.realised);
  const unrealisedShown = wholeUsd(figures.unrealised);
  const feesShown = wholeUsd(cents.figure('fees', addFigures(spotFees, perpFigure.fees)));
  const closedShown = cents.figure('closed', addFigures(spotFigures.realised, perpFigure.closed));
  const shownBook = data === null ? null : { ...data, sales: cents.sales };
  const noSpotFees = data !== null && data.feesUsd !== null && dec(data.feesUsd) === 0n;
  const perpsBeside: PerpsBeside = !hasPerps && !perpsUnread ? 'none' : first === null ? 'only' : 'some';
  const reasons = data === null ? [] : data.residuals.flatMap((code) => (RESIDUAL_COPY[code] ? [RESIDUAL_COPY[code]!] : []));
  const canChoose = data !== null && !data.preview && data.choices.status === 'saved';
  const save = canChoose ? saver.save : null;
  const realisedText =
    figures.realised.kind === 'none' ? t('Figure no sales') : <Amount value={usd(realisedShown, copy, true)} hidden={hideBalances} />;
  const unrealisedText =
    figures.unrealised.kind === 'none' ? (
      t('Figure no open lots')
    ) : (
      <Amount value={usd(unrealisedShown, copy, true)} hidden={hideBalances} />
    );
  const keyFigures = (
    <dl className="app-figs" style={{ '--app-n': 3 } as CSSProperties}>
      <div>
        <dt data-testid="money-label">
          <span>{t('Realised')}</span> <TipKey tip="realised" open={tip} label={t('How realised is worked out')} onToggle={setTip} />
        </dt>
        <dd data-testid="money-total" className={`app-num${trendOf(realisedShown, hideBalances)}`} data-figure="realised">
          {realisedText}
        </dd>
        <KnownBelow figure={figures.realised} hidden={hideBalances} />
      </div>
      <div>
        <dt data-testid="money-label">
          <span>{t('Unrealised')}</span> <TipKey tip="unrealised" open={tip} label={t('How unrealised is worked out')} onToggle={setTip} />
        </dt>
        <dd data-testid="money-total" className={`app-num${trendOf(unrealisedShown, hideBalances)}`} data-figure="unrealised">
          {unrealisedText}
        </dd>
        <KnownBelow figure={figures.unrealised} hidden={hideBalances} />
      </div>
      <div>
        <dt data-testid="money-label">
          <span>{t('Fees paid')}</span>
        </dt>
        <dd data-testid="money-total" className="app-num" data-figure="fees-paid">
          {feesShown === null ? t('Trading fees unknown') : <Amount value={num.money(feesShown)} hidden={hideBalances} />}
        </dd>
      </div>
    </dl>
  );
  const deskNotes = (
    <>
      {shownView !== null && shownView.unrealisedUsd === null && missingData && missingData.items.length > 0 ? (
        <p className="app-pline" data-testid="unrealised-why">
          {t('Unrealised cost missing')}{' '}
          <a className="app-link" href="#missing-cost">
            {t('Enter what you paid')}
          </a>
        </p>
      ) : null}
      {data !== null && !(hasPerps && noSpotFees) ? (
        <p data-testid="money-note" className="app-pline" data-figure="fees">
          {t(hasPerps ? 'Coin fees' : 'Trading fees')}{' '}
          {data.feesUsd === null ? (
            t('Trading fees unknown')
          ) : (
            <Amount value={num.money(cents.usd('spotFees', data.feesUsd))} hidden={hideBalances} />
          )}{' '}
          {t('Trading fees rule')}
        </p>
      ) : null}
      {hasPerps && perpRead.status === 'ready' ? (
        <p data-testid="money-note" className="app-pline" data-perps="read">
          {t('Perps in result', { time: stamp(perpRead.asOf, timeZone) })}
        </p>
      ) : null}
    </>
  );

  const notes = (
    <>
      {tip !== null ? (
        <p className="app-pline" role="note">
          {t(tip === 'realised' ? 'Realised rule' : 'Unrealised rule')}
        </p>
      ) : null}
      {deskNotes}
      {hasPerps && perpFigure.fees.kind === 'value' ? (
        <p data-testid="money-note" className="app-pline" data-figure="perp-fees">
          {t('Perps fees in result')} <Amount value={num.money(cents.usd('perpFeesPaid', perpFigure.fees.usd))} hidden={hideBalances} />
        </p>
      ) : null}
      {hasPerps && fundingPart !== 'reading' && fundingPart.kind === 'value' ? (
        <p data-testid="money-note" className="app-pline" data-figure="perp-funding">
          {t('Perps funding in result')} <Amount value={num.moneyChange(cents.usd('funding', fundingPart.usd))} hidden={hideBalances} />
        </p>
      ) : null}
    </>
  );

  const previewNote = data?.preview ? (
    <div data-testid="money-note" className="app-panel" role="note" aria-label={t('Preview')}>
      <p className="app-pline app-pline--top">{t('Preview note', { method: t(METHOD_COPY[data.method]) })}</p>
      <div className="app-pnl-row">
        {data.choices.status === 'saved' ? (
          <Key
            variant="line"
            disabled={saver.busy}
            onClick={() =>
              void saver.save({ choice: 'lotMethod', input: { assetId: null, method: data.method } }).then((saved) => {
                if (saved) navigate('/money/pnl', true);
              })
            }
          >
            {t('Save method for all coins', { method: t(METHOD_COPY[data.method]) })}
          </Key>
        ) : null}{' '}
        <a
          className="app-link"
          href="/money/pnl"
          onClick={(event) => {
            event.preventDefault();
            navigate('/money/pnl', true);
          }}
        >
          {t('Back to my choices')}
        </a>
      </div>
    </div>
  ) : null;
  const hero = (
    <>
      {previewNote}
      <ResultHero
        figures={figures}
        view={viewName}
        search={search}
        saleFees={data === null ? undefined : saleFeesUsd(data)}
        hidden={hideBalances}
        copy={copy}
        keyFigures={keyFigures}
        chart={<PnlTimePart time={time} search={search} hidden={hideBalances} perps={perpsBeside} />}
        notes={notes}
      />
    </>
  );

  if (desk) {
    const coins = coinResults({
      assets: shownView?.assets ?? [],
      sales: data?.sales ?? [],
      perpsOpen: (perps?.open ?? []).map((p) => ({ coin: marketCoin(p.symbol), unrealisedUsd: p.unrealisedUsd })),
      perpsClosed: (perps?.closed ?? []).map((c) => ({ coin: marketCoin(c.symbol), realisedUsd: c.realisedUsd })),
    });
    const spotCoins = (shownView?.assets ?? []).filter((a) => a.reason !== 'not_counted').map((a) => partOf(a.unrealisedUsd, true));
    const timed = time.result.status === 'ready' && time.ask.kind !== 'invalid' && time.range !== null;
    const breakdown = <PnlBreakdownCard key="breakdown" time={time} search={search} hidden={hideBalances} perps={perpsBeside} />;
    const closedCard = (
      <ClosedCard key="closed" sales={cents.sales} perps={cents.closed} figure={closedShown} hidden={hideBalances} copy={copy} />
    );
    return deskFrame(
      <>
        {previewNote}
        <DeskResult
          exact={withPerps(spotFigures, perpFigure)}
          figures={figures}
          view={viewName}
          search={search}
          coins={coins}
          shown={{ realised: realisedText, unrealised: unrealisedText }}
          fees={feesShown}
          saleFees={data === null ? undefined : saleFeesUsd(data)}
          hidden={hideBalances}
          notes={deskNotes}
        />
        <PnlTimePart
          time={time}
          search={search}
          hidden={hideBalances}
          perps={perpsBeside}
          pane={
            viewName === 'realised'
              ? { title: d('Realised over time'), line: 'realised' }
              : viewName === 'unrealised'
                ? { title: d('Unrealised over time'), line: 'unrealised' }
                : { title: d('Over time'), line: 'total' }
          }
        />
        <PaneRow cols={perpsState === 'absent' ? 'minmax(0, 1fr) minmax(0, 1.2fr)' : 'minmax(0, 1.1fr) minmax(0, 1fr)'}>
          <ResultStatement parts={statement(spotFigures, spotFees, cents, spotCoins, coins)} hidden={hideBalances} />
          <ByCoin coins={coins.map(cents.coin)} hidden={hideBalances} perps={hasPerps} />
        </PaneRow>
        <OpenCard assets={cents.assets} perps={cents.open} figure={figures.unrealised} hidden={hideBalances} copy={copy} />
        {reasons.length > 0 ? (
          <section className="app-panel">
            <ul data-testid="money-note" className="app-pnl-list app-pline--top" aria-label={t('Why some figures are not known')}>
              {[...new Set(reasons)].map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </section>
        ) : null}
        {timed ? <PaneRow cols="minmax(0, 1fr) minmax(0, 1.2fr)">{[breakdown, closedCard]}</PaneRow> : closedCard}
        {data !== null && shownBook !== null ? (
          <>
            <SaleRows book={shownBook} missing={missingData} hidden={hideBalances} copy={copy} save={save} busy={saver.busy} />
            <div id="lots">
              <LotRows book={data} search={search} hidden={hideBalances} copy={copy} onRemove={removePrice} save={save} busy={saver.busy} />
            </div>
          </>
        ) : (
          <PaneNote label={d('Statement')}>{d('Spot none')}</PaneNote>
        )}
      </>,
      <>
        <ChangeInValueCard value={value} hidden={hideBalances} tie={tie} />
        {methodCard}
        {notices}
        {data !== null ? (
          <>
            {missingData ? (
              <MissingCost book={data} missing={missingData} hidden={hideBalances} copy={copy} onSave={setPrice} />
            ) : missing.status === 'refused' || missing.status === 'error' ? (
              <Card label={t('Missing cost')}>
                <p data-testid="money-note" className="app-pline">
                  {t('Missing cost unreadable')}
                  {missing.status === 'refused' ? ` ${refusalCopy(missing.code).reference ?? ''}` : ''}
                </p>
              </Card>
            ) : null}
            <TransfersCard
              book={data}
              save={canChoose ? transfers.save : null}
              busy={transfers.busy}
              message={transfers.message}
              copy={copy}
            />
            {data.preview ? null : <ChoicesCard book={data} save={saver.save} busy={saver.busy} message={saver.message} copy={copy} />}
          </>
        ) : null}
        <ValueOverTimeCard value={value} search={search} picker={false} hidden={hideBalances} />
      </>,
    );
  }

  return frame(
    <>
      <Col span={8} stack="col">
        {hero}
      </Col>
      <Col span={4} stack="col">
        {methodCard}
        <ChangeInValueCard value={value} hidden={hideBalances} />
      </Col>
      <Col span={8} stack="col">
        <OpenCard assets={cents.assets} perps={cents.open} figure={figures.unrealised} hidden={hideBalances} copy={copy} />
        {reasons.length > 0 ? (
          <section className="app-panel">
            <ul data-testid="money-note" className="app-pnl-list app-pline--top" aria-label={t('Why some figures are not known')}>
              {[...new Set(reasons)].map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </section>
        ) : null}
        <PnlBreakdownCard time={time} search={search} hidden={hideBalances} perps={perpsBeside} />
        {data !== null && shownBook !== null ? (
          <>
            <SaleRows book={shownBook} missing={missingData} hidden={hideBalances} copy={copy} save={save} busy={saver.busy} />
            <div id="lots">
              <LotRows book={data} search={search} hidden={hideBalances} copy={copy} onRemove={removePrice} save={save} busy={saver.busy} />
            </div>
          </>
        ) : null}
      </Col>
      <Col span={4} stack="col">
        <ClosedCard sales={cents.sales} perps={cents.closed} figure={closedShown} hidden={hideBalances} copy={copy} />
        {notices}
        {data !== null ? (
          <>
            <TransfersCard
              book={data}
              save={canChoose ? transfers.save : null}
              busy={transfers.busy}
              message={transfers.message}
              copy={copy}
            />
            {missingData ? (
              <MissingCost book={data} missing={missingData} hidden={hideBalances} copy={copy} onSave={setPrice} />
            ) : missing.status === 'refused' || missing.status === 'error' ? (
              <Card label={t('Missing cost')}>
                <p data-testid="money-note" className="app-pline">
                  {t('Missing cost unreadable')}
                  {missing.status === 'refused' ? ` ${refusalCopy(missing.code).reference ?? ''}` : ''}
                </p>
              </Card>
            ) : null}
            {data.preview ? null : <ChoicesCard book={data} save={saver.save} busy={saver.busy} message={saver.message} copy={copy} />}
          </>
        ) : null}
        <ValueOverTimeCard value={value} search={search} picker={false} hidden={hideBalances} />
      </Col>
    </>,
  );
}
