// volt-room: /money/pnl
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Col, Door, Grid, Icon, Key, Skel, Switch, Tag } from '@intafaced/ui/app';
import { AppScope } from '../../../../shared/app-system';
import { moneyCopy } from '../copy';
import { fmtAmount, fmtPct, fmtUsd, navigate, refusalCopy, useTickers } from '../deps';
import { MissingCost, basisRefusalWords } from './MissingCost';
import { ChooseField, TextField } from '@intafaced/ui/app';
import { Amount, Card, EmptyNote, ErrorNote, Pressed, RefusedNote, TableBox } from './parts';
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
import { PnlOverTimeCards } from './PnlOverTime';
import { firstActivity } from '../pnl-time-model';
import { ValueOverTimeCards } from './ValueOverTime';
import { useMoneyPortfolio } from '../portfolio-source';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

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

const VIEW_COPY: Record<PnlViewName, 'View all' | 'View realised' | 'View unrealised' | 'View last' | 'View day'> = {
  all: 'View all',
  realised: 'View realised',
  unrealised: 'View unrealised',
  last: 'View last',
  day: 'View day',
};

const VIEW_RULE: Record<PnlViewName, 'View all rule' | 'View realised rule' | 'View unrealised rule' | 'View last rule' | 'View day rule'> =
  {
    all: 'View all rule',
    realised: 'View realised rule',
    unrealised: 'View unrealised rule',
    last: 'View last rule',
    day: 'View day rule',
  };

const FIGURE_COPY: Record<
  Exclude<PnlFigure, { kind: 'value' }>['reason'],
  'Figure cost unknown' | 'Figure no price' | 'Figure no trades' | 'Figure no open lots'
> = {
  cost_unknown: 'Figure cost unknown',
  no_price: 'Figure no price',
  no_trades: 'Figure no trades',
  no_open_lots: 'Figure no open lots',
};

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

const utcToday = () => new Date().toISOString().slice(0, 10);

function usd(value: string | null, copy: Copy, signed = false): string {
  return value === null ? copy.t('Not known') : fmtUsd(value, { showPlus: signed });
}

/** A figure's sign as the app shows it: lime for a gain, red for a loss, plain for nothing or unknown. */
function trendOf(value: string | null): string {
  if (value === null) return '';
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
        words={(option) => t(METHOD_COPY[option])}
        onChoose={onChange}
        spread
        scroll
      />
    </div>
  );
}

function FigureText({ figure, hidden, copy }: { figure: PnlFigure; hidden: boolean; copy: Copy }) {
  return figure.kind === 'value' ? (
    <Amount value={fmtUsd(figure.usd, { showPlus: true })} hidden={hidden} />
  ) : (
    <span data-reason={figure.reason}>{copy.t(FIGURE_COPY[figure.reason])}</span>
  );
}

type Tip = 'realised' | 'unrealised' | null;

/** The rule behind a figure, opened under the figures by its key. */
function TipKey({ tip, open, label, onToggle }: { tip: Exclude<Tip, null>; open: Tip; label: string; onToggle: (tip: Tip) => void }) {
  return (
    <Key
      variant="quiet"
      data-testid="if-tip"
      aria-label={label}
      aria-expanded={open === tip}
      onClick={() => onToggle(open === tip ? null : tip)}
    >
      <Icon name="alert" small />
    </Key>
  );
}

/** The screen's one result: the figure for the view chosen, realised and unrealised, and the notes that explain them. */
function ResultHero({
  figures,
  view,
  search,
  saleFees,
  hidden,
  copy,
  keyFigures,
  notes,
}: {
  figures: PnlFigures | null;
  view: PnlViewName;
  search: string;
  saleFees: string | null;
  hidden: boolean;
  copy: Copy;
  keyFigures: ReactNode;
  notes: ReactNode;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const choose = (next: PnlViewName) => {
    const params = new URLSearchParams(search);
    if (next === 'all') params.delete('view');
    else params.set('view', next);
    const query = params.toString();
    navigate(`/money/pnl${query === '' ? '' : `?${query}`}`, true);
  };
  const figure = figures === null ? null : view === 'last' ? figures.last.figure : figures[view];
  const trade = figures === null ? null : figures.last.trade;
  return (
    <section data-testid="money-card" className="app-panel app-heropanel app-pnlhero" aria-label={t('Result view')}>
      <div className="app-balance">
        <div data-testid="money-card__head" className="app-balance__label">
          <h2 className="app-label">{t('Result view')}</h2>
          <Tag>{t('Pnl indicator tag')}</Tag>
        </div>
        {figure !== null ? (
          <p data-testid="money-total" className="app-hero app-num" data-figure="view" data-view={view}>
            <FigureText figure={figure} hidden={hidden} copy={copy} />
          </p>
        ) : null}
      </div>
      <Pressed
        label={t('Show the result as')}
        options={PNL_VIEWS}
        value={view}
        words={(option) => t(VIEW_COPY[option])}
        onChoose={choose}
        scroll
      />
      {keyFigures}
      <div className="app-pnlhero__notes">
        {view === 'last' && trade !== null && trade !== undefined ? (
          <p data-testid="money-note" className="app-pline" data-label="last-trade" data-kind={trade.kind}>
            {t(trade.kind === 'sale' ? 'Last sale line' : 'Last buy line', { asset: trade.assetId, time: stamp(trade.at, timeZone) })}
          </p>
        ) : null}
        {view === 'realised' || view === 'all' ? (
          <p data-testid="money-note" className="app-pline" data-figure="sale-fees">
            {saleFees === null ? (
              t('Sale fees unknown')
            ) : (
              <>
                {t('Sale fees in result')} <Amount value={fmtUsd(saleFees)} hidden={hidden} />
              </>
            )}
          </p>
        ) : null}
        <p data-testid="money-note" className="app-pline">
          {t(VIEW_RULE[view])}
        </p>
        {notes}
      </div>
    </section>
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

function AssetRows({ assets, hidden, copy }: { assets: readonly AssetPnl[]; hidden: boolean; copy: Copy }) {
  const { t } = copy;
  return (
    <Card label={t('Open positions')} count={assets.length} action={<Door href="/trade">{t('Open on the desk')}</Door>}>
      <TableBox>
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
                      {t('Other quantity', { qty: fmtAmount(a.otherQty), asset: a.asset })}
                    </span>
                  ) : null}
                  {a.uncountedQty !== '0' ? (
                    <span data-testid="money-note" className="app-t2" data-label="not-counted">
                      {' '}
                      {t('Uncounted quantity', { qty: fmtAmount(a.uncountedQty), asset: a.asset })}
                    </span>
                  ) : null}
                </th>
                <td data-label={t('Bought quantity')} data-align="end">
                  <Amount value={fmtAmount(a.knownQty)} hidden={hidden} />
                </td>
                <td data-label={t('Average price')} data-align="end" data-col="average">
                  {a.reason === 'not_counted' ? t('Not counted') : <Amount value={usd(a.avgPriceUsd, copy)} hidden={hidden} />}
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
                      value={`${usd(a.unrealisedUsd, copy, true)}${a.unrealisedRatio !== null ? ` (${fmtPct(a.unrealisedRatio, { signed: true })})` : ''}`}
                      hidden={hidden}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </Card>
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
        <TableBox>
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
                    <Amount value={fmtAmount(sale.qty)} hidden={hidden} />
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
                            {t('Unknown share', { qty: `${hidden ? '••••' : fmtAmount(part.qty)} ${part.assetId}` })}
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
                      <LotPick book={book} sale={sale} save={save} busy={busy} copy={copy} />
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
      <Amount value={t('Fee in coin', { amount: fmtAmount(fee.amount), asset: fee.assetId })} hidden={hidden} />
      {fee.usd !== null ? (
        <span data-testid="money-note" className="app-t2">
          {' '}
          <Amount value={fmtUsd(fee.usd)} hidden={hidden} />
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

function LotPick({ book, sale, save, busy, copy }: { book: LotBook; sale: LotBookSale; save: Save; busy: boolean; copy: Copy }) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const saved = savedPick(book, sale);
  const lots = pickableLots(book, sale);
  const stale = saved && !lots.some((lot) => lot.id === saved.lotId) ? book.lots.find((lot) => lot.id === saved.lotId) : undefined;
  const options = [
    { value: '', label: t('By method') },
    ...(stale ? [...lots, stale] : lots).map((lot) => ({
      value: lot.id,
      label: t('Lot option', { time: stamp(lot.acquiredAt, timeZone), qty: fmtAmount(lot.qty), source: t(SOURCE_COPY[lot.source]) }),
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
      <TableBox>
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
                  <Amount value={fmtAmount(lot.qty)} hidden={hidden} />
                </td>
                <td data-label={t('Left')} data-align="end" data-col="left">
                  <Amount value={fmtAmount(lot.remaining)} hidden={hidden} />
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
            {t(venue.test ? 'Venue as of TEST' : 'Venue as of', { time: stamp(a.asOf, timeZone) })}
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
  const { hideBalances } = usePreferences();
  const asked = useMemo(() => methodFromQuery(search), [search]);
  const ask = typeof asked === 'string' ? asked : null;
  const pick = (next: LotMethod) => navigate(`/money/pnl?method=${next}`, true);
  const book = useLotBook(ask);
  const missing = useMissingBasis(ask);
  const basis = useBasisOverride();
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
  const venuePrices = useVenuePrices(
    book.status === 'ready' ? book.data.assets.filter((a) => a.venueAccount !== undefined).map((a) => a.assetId) : [],
  );
  const view = useMemo(() => (book.status === 'ready' ? pnlView(book.data, rows, venuePrices) : null), [book, rows, venuePrices]);
  const figures = useMemo(
    () => (book.status === 'ready' ? pnlFigures(book.data, rows, Date.now(), venuePrices) : null),
    [book, rows, venuePrices],
  );

  const [tip, setTip] = useState<Tip>(null);
  const panel = (inside: ReactNode) => <section className="app-panel">{inside}</section>;

  let state: ReactNode = null;
  let hero: ReactNode = null;
  let main: ReactNode = null;
  let side: ReactNode = null;
  let wide: ReactNode = null;
  let pnlShown = false;
  if (book.status === 'loading') {
    state = panel(<Skel rows={3} label={t('Profit and loss')} />);
  } else if (book.status === 'error') {
    state = panel(<ErrorNote title={t('Couldn’t load your profit and loss')} onRetry={book.retry} retryLabel={t('Try again')} />);
  } else if (book.status === 'refused' && ask === null) {
    state = panel(<RefusedNote words={{ title: t('Method not offered'), body: t('Method not offered body') }} />);
  } else if (book.status === 'refused') {
    state = panel(<RefusedNote words={refusalCopy(book.code)} />);
  } else if (
    book.status === 'empty' ||
    !view ||
    (book.data.assets.every((a) => a.openQty === '0' && a.uncountedQty === '0') &&
      book.data.sales.length === 0 &&
      book.data.venue?.status !== 'unavailable')
  ) {
    state = panel(
      <EmptyNote
        title={t('No trades to measure yet')}
        body={t('No trades to measure body')}
        action={{ label: t('Place a trade'), href: '/trade' }}
      />,
    );
  } else {
    pnlShown = true;
    const reasons = book.data.residuals.flatMap((code) => (RESIDUAL_COPY[code] ? [RESIDUAL_COPY[code]!] : []));
    const data = book.data;
    const canChoose = !data.preview && data.choices.status === 'saved';
    const save = canChoose ? saver.save : null;
    const keyFigures = (
      <dl className="app-figs" style={{ '--app-n': 2 } as CSSProperties}>
        <div>
          <dt data-testid="money-label">
            <span>{t('Realised')}</span> <TipKey tip="realised" open={tip} label={t('How realised is worked out')} onToggle={setTip} />
          </dt>
          <dd data-testid="money-total" className={`app-num${trendOf(view.realisedUsd)}`} data-figure="realised">
            {view.realisedUsd === null && data.sales.length === 0 ? (
              t('Figure no sales')
            ) : (
              <Amount value={usd(view.realisedUsd, copy, true)} hidden={hideBalances} />
            )}
          </dd>
        </div>
        <div>
          <dt data-testid="money-label">
            <span>{t('Unrealised')}</span>{' '}
            <TipKey tip="unrealised" open={tip} label={t('How unrealised is worked out')} onToggle={setTip} />
          </dt>
          <dd data-testid="money-total" className={`app-num${trendOf(view.unrealisedUsd)}`} data-figure="unrealised">
            <Amount value={usd(view.unrealisedUsd, copy, true)} hidden={hideBalances} />
          </dd>
        </div>
      </dl>
    );
    const notes = (
      <>
        {tip !== null ? (
          <p className="app-pline" role="note">
            {t(tip === 'realised' ? 'Realised rule' : 'Unrealised rule')}
          </p>
        ) : null}
        {view.unrealisedUsd === null && missingData && missingData.items.length > 0 ? (
          <p className="app-pline" data-testid="unrealised-why">
            {t('Unrealised cost missing')}{' '}
            <a className="app-link" href="#missing-cost">
              {t('Enter what you paid')}
            </a>
          </p>
        ) : null}
        <p data-testid="money-note" className="app-pline" data-figure="fees">
          {t('Trading fees')}{' '}
          {data.feesUsd === null ? t('Trading fees unknown') : <Amount value={fmtUsd(data.feesUsd)} hidden={hideBalances} />}{' '}
          {t('Trading fees rule')}
        </p>
      </>
    );
    hero = (
      <>
        {data.preview ? (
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
        ) : null}
        <ResultHero
          figures={figures}
          view={viewName}
          search={search}
          saleFees={saleFeesUsd(data)}
          hidden={hideBalances}
          copy={copy}
          keyFigures={keyFigures}
          notes={notes}
        />
      </>
    );
    main = <PnlOverTimeCards book={data} search={search} hidden={hideBalances} />;
    side = (
      <>
        <TransfersCard book={data} save={canChoose ? transfers.save : null} busy={transfers.busy} message={transfers.message} copy={copy} />
        {missingData ? (
          <MissingCost book={book.data} missing={missingData} hidden={hideBalances} copy={copy} onSave={setPrice} />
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
    );
    wide = (
      <>
        {reasons.length > 0 ? (
          <section className="app-panel">
            <ul data-testid="money-note" className="app-pnl-list app-pline--top" aria-label={t('Why some figures are not known')}>
              {[...new Set(reasons)].map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          </section>
        ) : null}
        <AssetRows assets={view.assets} hidden={hideBalances} copy={copy} />
        <SaleRows book={data} missing={missingData} hidden={hideBalances} copy={copy} save={save} busy={saver.busy} />
        <LotRows book={data} search={search} hidden={hideBalances} copy={copy} onRemove={removePrice} save={save} busy={saver.busy} />
      </>
    );
  }

  return (
    <AppScope label={t('Profit and loss')}>
      <div data-testid="if-money">
        <Grid>
          <div className="app-c12 app-pagehead">
            <h1 className="app-title">{t('Profit and loss')}</h1>
            <span className="app-label app-t2">{t('Pnl page words')}</span>
          </div>
          <Col span={8} stack="col">
            {state}
            {hero}
            {main}
          </Col>
          <Col span={4} stack="col">
            <Card label={t('Matching method')}>
              <MethodSwitch method={method} onChange={pick} copy={copy} />
              <p data-testid="money-note" className="app-pline">
                {t('Pnl method rule')}
              </p>
              <p data-testid="money-note" className="app-pline" data-indicator="true">
                {t('Pnl indicator label')}
              </p>
              {book.status === 'ready' ? <VenueNotes book={book.data} copy={copy} /> : null}
            </Card>
            <ValueOverTimeCards
              search={search}
              first={book.status === 'ready' ? firstActivity(book.data) : null}
              picker={!pnlShown}
              hidden={hideBalances}
            />
            <p className="app-pline app-pnl-notice" role="status" data-testid="basis-notice">
              {notice ?? ''}
            </p>
            {side}
          </Col>
          {wide !== null ? (
            <Col span={12} stack="col">
              {wide}
            </Col>
          ) : null}
          <p className="app-c12 app-pline">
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
          </p>
        </Grid>
      </div>
    </AppScope>
  );
}
