import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChooseField, Col, Grid, Key, Opens, PageHead, Sheet, Skel, Switch, TextField } from '@intafaced/ui/app';
import { AppScope } from '../../../../shared/app-system';
import { useFocusTrap } from '../../../../shared/focus-trap';
import { moneyCopy } from '../copy';
import { dec, decOrNull, navigate, refusalCopy, useTickers, num } from '../deps';
import { MissingCost, basisRefusalWords } from './MissingCost';
import { Amount, Card, ErrorNote, Pressed, RefusedNote, TableBox, dayText } from './parts';
import { ClosedCard, ClosedRows, EmptyPage, OpenCard } from './PnlDrawn';
import { PnlHero, type HeroState } from './PnlHero';
import { FIGURE_COPY, METHOD_COPY, METHOD_SOURCE_COPY, METHOD_WORD, RESIDUAL_COPY, SOURCE_COPY, VIEW_COPY, VIEW_RULE } from './words';
import {
  LOT_METHODS,
  coinMethod,
  lotAssetFromQuery,
  lotAccountFromQuery,
  lotAccounts,
  lotAssets,
  lotsMissingCost,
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
  type PnlFigure,
  type PnlFigures,
  type PnlView,
  type PnlViewName,
  type LotBook,
  type LotBookLot,
  type LotBookSale,
  type LotMethod,
  type MissingBasis,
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
import { PnlBreakdownCard, PnlTimePart, rangeRefusal, usePnlTime, type PnlTime } from './PnlOverTime';
import { firstActivity, pnlLinePoints, rangeSearch } from '../pnl-time-model';
import { ChangeInValueCard, FullBridgeCard, ValueOverTimeCard, useValueTime, valueHasMoney } from './ValueOverTime';
import { PERP_WINDOW_DAYS, plusKnown, plusPerps, type PerpBook } from '../pnl-perps';
import { useTradingHistory, useVenueIsTest, useVenuePerps } from '../pnl-perps-source';
import { resultLine, shareOfMoney, tradingBridge, venueRangeFor } from '../pnl-result';
import { useMoneyPortfolio } from '../portfolio-source';
import { clockTime, stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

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
  return value === null ? copy.t('Not known') : signed ? num.moneyChange(value) : num.money(value);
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
          <table data-testid="money-table" className="app-table app-pnl-stack">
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
      label: t('Lot option', { time: stamp(lot.acquiredAt, timeZone), qty: num.exact(lot.qty), source: t(SOURCE_COPY[lot.source]) }),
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
  view,
  search,
  hidden,
  copy,
  onRemove,
  save,
  busy,
}: {
  book: LotBook;
  view: PnlView | null;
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
      {(view?.assets ?? [])
        .filter((a) => a.asset === asset && (a.otherQty !== '0' || a.uncountedQty !== '0'))
        .map((a) => (
          <p key={a.venueAccount ?? 'main'} className="app-pline">
            {a.otherQty !== '0' ? t('Other quantity', { qty: hidden ? '••••' : num.coin(a.otherQty), asset }) : null}{' '}
            {a.uncountedQty !== '0' ? (
              <span data-label="not-counted">{t('Uncounted quantity', { qty: hidden ? '••••' : num.coin(a.uncountedQty), asset })}</span>
            ) : null}
          </p>
        ))}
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
        <table data-testid="money-table" className="app-table app-pnl-stack">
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

function SheetPane({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const pane = useRef<HTMLDivElement | null>(null);
  const latest = useRef(onClose);
  latest.current = onClose;
  useFocusTrap(pane, true, () => latest.current(), '[role="dialog"] button');
  return (
    <div ref={pane} tabIndex={-1} className="app-pnl-pane">
      {children}
    </div>
  );
}

const SHEETS = ['detail', 'method', 'closed', 'value', 'lots'] as const;
type SheetName = (typeof SHEETS)[number];

function sheetOf(search: string): SheetName | null {
  const params = new URLSearchParams(search);
  const named = SHEETS.find((name) => name === params.get('sheet'));
  if (named) return named;
  if (params.has('asset')) return 'lots';
  return params.has('view') || params.has('by') ? 'detail' : null;
}

function withParams(search: string, change: Record<string, string | null>): string {
  const params = new URLSearchParams(search);
  for (const [name, value] of Object.entries(change)) {
    if (value === null) params.delete(name);
    else params.set(name, value);
  }
  const query = params.toString();
  return `/money/pnl${query === '' ? '' : `?${query}`}`;
}

const HERO_RANGES = ['1W', '1M', 'all'] as const;
type HeroRange = (typeof HERO_RANGES)[number];
const WEEK_MS = 7 * 86_400_000;

function rangeWords(time: PnlTime, since: string | null, young: boolean, zone: Parameters<typeof dayText>[1], { t }: Copy) {
  const { ask } = time;
  if (ask.kind === 'custom') {
    const days = { from: dayText(`${ask.fromDay}T12:00:00.000Z`, 'UTC'), to: dayText(`${ask.toDay}T12:00:00.000Z`, 'UTC') };
    const between = t('Past between', days);
    return { label: t('Result between', days), when: between, span: between };
  }
  if (ask.kind === 'preset' && ask.range !== 'all' && !young) {
    const { range } = ask;
    return { label: t(`Result ${range}`), when: t(`Past ${range}`), span: t(`Span ${range}`) };
  }
  if (since === null) return { label: t('Result all'), when: t('Past all'), span: t('Span all') };
  const day = dayText(since, zone);
  return { label: t('Result since', { day }), when: t('Past since', { day }), span: t('Span since', { day }) };
}

function ResultDetail({
  figures,
  view,
  search,
  saleFees,
  fees,
  perpsAsOf,
  hidden,
  copy,
}: {
  figures: PnlFigures;
  view: PnlViewName;
  search: string;
  saleFees: string | null | undefined;
  fees: string | null | undefined;
  perpsAsOf: string | null;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const figure = view === 'last' ? figures.last.figure : figures[view];
  const trade = figures.last.trade;
  return (
    <Card label={t('Show the result as')}>
      <div className="app-pnl-row">
        <Pressed
          label={t('Show the result as')}
          options={PNL_VIEWS}
          value={view}
          words={(option) => t(VIEW_COPY[option])}
          onChoose={(next) => navigate(withParams(search, { sheet: 'detail', view: next === 'all' ? null : next }), true)}
        />
      </div>
      <p data-testid="money-total" className="app-pline app-head app-num" data-figure="view" data-view={view}>
        {figure.kind === 'value' ? (
          <Amount value={num.moneyChange(figure.usd)} hidden={hidden} />
        ) : (
          <span data-reason={figure.reason}>{t(FIGURE_COPY[figure.reason])}</span>
        )}
      </p>
      {view === 'last' && trade !== null ? (
        <p data-testid="money-note" className="app-pline" data-label="last-trade" data-kind={trade.kind}>
          {t(trade.kind === 'sale' ? 'Last sale line' : 'Last buy line', { asset: trade.assetId, time: stamp(trade.at, timeZone) })}
        </p>
      ) : null}
      {(view === 'realised' || view === 'all') && saleFees !== undefined ? (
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
      {fees !== undefined ? (
        <p data-testid="money-note" className="app-pline" data-figure="fees">
          {t('Trading fees')} {fees === null ? t('Trading fees unknown') : <Amount value={num.money(fees)} hidden={hidden} />}{' '}
          {t('Trading fees rule')}
        </p>
      ) : null}
      {perpsAsOf !== null ? (
        <p data-testid="money-note" className="app-pline" data-perps="read">
          {t('Perps in result', { time: stamp(perpsAsOf, timeZone) })}
        </p>
      ) : null}
    </Card>
  );
}

export default function Pnl({ search = '' }: { search?: string }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { hideBalances, timeZone } = usePreferences();
  const isTest = useVenueIsTest();
  const asked = useMemo(() => methodFromQuery(search), [search]);
  const ask = typeof asked === 'string' ? asked : null;
  const pick = (next: LotMethod) => navigate(withParams(search, { method: next }), true);
  const book = useLotBook(ask);
  const missing = useMissingBasis(ask);
  const basis = useBasisOverride();
  const perpRead = useVenuePerps();
  const perps: PerpBook | null = perpRead.status === 'ready' ? perpRead.data : null;
  const hasPerps = perps !== null && (perps.open.length > 0 || perps.closed.length > 0);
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
  const bookFigures = useMemo(
    () => (book.status === 'ready' ? pnlFigures(book.data, rows, Date.now(), venuePrices) : null),
    [book, rows, venuePrices],
  );
  const first = book.status === 'ready' ? firstActivity(book.data) : null;
  const time = usePnlTime(first, search);
  const value = useValueTime(search, first);
  const trading = useTradingHistory(venueRangeFor(time.ask, time.range?.from ?? null, time.now));

  const open = (sheet: SheetName) => navigate(withParams(search, { sheet }));
  const close = () => navigate(withParams(search, { sheet: null, asset: null, account: null, view: null, by: null }), true);
  const frame = (inside: ReactNode, sheet: ReactNode = null) => (
    <AppScope label={t('Profit and loss')}>
      <div data-testid="if-money" className="app-pnl-page">
        <Grid>
          <PageHead
            title={t('Profit and loss')}
            words={t('Pnl page words')}
            aside={
              perpRead.status === 'ready' && hasPerps
                ? t(isTest ? 'Prices live TEST' : 'Prices live', { time: clockTime(Date.parse(perpRead.asOf), timeZone) })
                : undefined
            }
          />
          {inside}
        </Grid>
        {sheet}
      </div>
    </AppScope>
  );
  const preview = book.status === 'ready' && book.data.preview;
  const methodCard = (
    <Card
      label={t('Matching method')}
      title={t('Method')}
      count={method === null ? undefined : t(METHOD_COPY[method])}
      action={
        <Opens sheet="method" look="link" onPress={() => open('method')}>
          {t('Learn more')}
        </Opens>
      }
    >
      <MethodSwitch method={method} onChange={pick} copy={copy} />
      <p data-testid="money-note" className="app-pline">
        {preview && method !== null ? t('Method preview line', { method: t(METHOD_WORD[method]) }) : t('Method line')}
      </p>
    </Card>
  );
  const data = book.status === 'ready' ? book.data : null;
  const canChoose = data !== null && !data.preview && data.choices.status === 'saved';
  const save = canChoose ? saver.save : null;
  const sheetName = sheetOf(search);
  const sheetFrame = (title: string, inside: ReactNode) => (
    <SheetPane onClose={close}>
      <Sheet title={title} onClose={close} test={isTest}>
        <div className="app-pnl-sheet">{inside}</div>
      </Sheet>
    </SheetPane>
  );
  const methodSheet = () =>
    sheetFrame(
      t('How it is worked out'),
      <>
        {data?.preview ? (
          <div data-testid="money-note" className="app-panel" role="note" aria-label={t('Preview')}>
            <p className="app-pline app-pline--top">{t('Preview note', { method: t(METHOD_COPY[data.method]) })}</p>
            <div className="app-pnl-row">
              {data.choices.status === 'saved' ? (
                <Key
                  variant="line"
                  disabled={saver.busy}
                  onClick={() =>
                    void saver.save({ choice: 'lotMethod', input: { assetId: null, method: data.method } }).then((saved) => {
                      if (saved) navigate(withParams(search, { method: null }), true);
                    })
                  }
                >
                  {t('Save method for all coins', { method: t(METHOD_COPY[data.method]) })}
                </Key>
              ) : null}{' '}
              <Key variant="quiet" onClick={() => navigate(withParams(search, { method: null }), true)}>
                {t('Back to my choices')}
              </Key>
            </div>
          </div>
        ) : null}
        <Card label={t('Matching method')} title={t('Method')} count={method === null ? undefined : t(METHOD_COPY[method])}>
          <p data-testid="money-note" className="app-pline">
            {t('Pnl method rule')}
          </p>
          <p data-testid="money-note" className="app-pline" data-indicator="true">
            {t('Pnl indicator label')}
          </p>
          {data !== null ? <VenueNotes book={data} copy={copy} /> : null}
          {perpRead.status === 'failed' ? (
            <p data-testid="money-note" className="app-pline" data-perps="unread">
              {t('Perps not read')}
            </p>
          ) : null}
        </Card>
        {data !== null && !data.preview ? (
          <ChoicesCard book={data} save={saver.save} busy={saver.busy} message={saver.message} copy={copy} />
        ) : null}
      </>,
    );
  const valueSheet = () =>
    value.read.status === 'verify'
      ? null
      : sheetFrame(
          t('Bridge'),
          <>
            <ValueOverTimeCard value={value} search={search} hidden={hideBalances} />
            <FullBridgeCard value={value} hidden={hideBalances} />
          </>,
        );
  const early = sheetName === 'method' ? methodSheet() : sheetName === 'value' ? valueSheet() : null;

  const left = (inside: ReactNode) =>
    frame(
      <>
        <Col span={8} stack="col">
          {inside}
        </Col>
        <Col span={4} stack="col">
          {methodCard}
        </Col>
      </>,
      early,
    );
  const panel = (inside: ReactNode) => <section className="app-panel">{inside}</section>;
  const failed = (retry: () => void) =>
    left(
      panel(
        <ErrorNote
          title={t('Couldn’t load your profit and loss')}
          sub={t('Nothing was changed')}
          onRetry={retry}
          retryLabel={t('Try again')}
        />,
      ),
    );
  if (book.status === 'loading') return left(panel(<Skel rows={3} label={t('Profit and loss')} />));
  if (book.status === 'error') return failed(book.retry);
  if (book.status === 'refused')
    return left(
      panel(
        <RefusedNote
          words={ask === null ? { title: t('Method not offered'), body: t('Method not offered body') } : refusalCopy(book.code)}
        />,
      ),
    );

  const bookEmpty =
    data === null ||
    view === null ||
    (data.assets.every((a) => a.openQty === '0' && a.uncountedQty === '0') &&
      data.sales.length === 0 &&
      data.venue?.status !== 'unavailable');

  if (perpRead.status === 'loading') return left(panel(<Skel rows={3} label={t('Profit and loss')} />));
  if (bookEmpty && !hasPerps) {
    if (perpRead.status === 'failed') return failed(perpRead.retry);
    const youngEmpty = first !== null && time.now - Date.parse(first) < WEEK_MS;
    const side = valueHasMoney(value) ? (
      <ChangeInValueCard
        value={value}
        trading={null}
        span={rangeWords(time, first, youngEmpty, timeZone, copy).span}
        onDetails={() => open('value')}
        hidden={hideBalances}
      />
    ) : null;
    return frame(<EmptyPage copy={copy} side={side} />, early);
  }

  const shownView = bookEmpty ? null : view;
  const perpUnreal = perps?.unrealisedUsd ?? null;
  const perpReal = perps?.realisedUsd ?? null;
  const figures: PnlFigures = {
    ...(bookFigures ?? {
      all: { kind: 'none', reason: 'no_trades' },
      realised: { kind: 'none', reason: 'no_trades' },
      unrealised: { kind: 'none', reason: 'no_open_lots' },
      last: { trade: null, figure: { kind: 'none', reason: 'no_trades' } },
      day: { kind: 'none', reason: 'no_open_lots' },
    }),
  };
  figures.all = plusPerps(plusPerps(figures.all, perpUnreal), perpReal);
  figures.realised = plusPerps(figures.realised, perpReal);
  figures.unrealised = plusPerps(figures.unrealised, perpUnreal);
  const shownOf = (figure: PnlFigure) =>
    perpRead.status === 'failed' || figure.kind === 'unknown' ? null : figure.kind === 'none' ? '0' : figure.usd;
  const realised = shownOf(figures.realised);
  const unrealised = shownOf(figures.unrealised);
  const feesRead = perpRead.status === 'failed' ? null : (perps?.feesUsd ?? (perps === null ? '0' : null));
  const feesPaid = data === null ? feesRead : plusKnown(data.feesUsd, feesRead);
  const fees = feesPaid === null ? null : decOrNull(-(dec(feesPaid) ?? 0n));

  const coinsRead = bookEmpty ? null : time.result;
  const result =
    coinsRead !== null && coinsRead.status !== 'ready'
      ? null
      : trading.status === 'loading' || trading.status === 'failed'
        ? null
        : resultLine({
            from: time.ask.kind === 'preset' && time.ask.range === 'all' ? null : (time.range?.from ?? null),
            to: time.range?.to ?? null,
            coins: coinsRead === null ? null : pnlLinePoints(coinsRead.data.points),
            perps: trading.status === 'ready' ? trading.data.pnl : null,
          });
  const words = (inside: ReactNode) => ({ kind: 'words' as const, words: inside });
  const line = (inside: ReactNode) => words(<p className="app-pline">{inside}</p>);
  const heroState: HeroState =
    time.ask.kind === 'invalid'
      ? line(t('Range invalid'))
      : trading.status === 'failed'
        ? words(<ErrorNote title={t('Trading account unread')} onRetry={trading.retry} retryLabel={t('Try again')} />)
        : coinsRead?.status === 'error'
          ? words(<ErrorNote title={t('Pnl over time unreadable')} onRetry={coinsRead.retry} retryLabel={t('Try again')} />)
          : coinsRead?.status === 'refused'
            ? line(rangeRefusal(coinsRead.code, copy))
            : result === null
              ? coinsRead?.status === 'empty'
                ? line(t('Range nothing yet'))
                : { kind: 'loading' }
              : result.usd === null
                ? line(t('Result gap'))
                : { kind: 'ready', usd: result.usd, share: shareOfMoney(result.usd, worthNow()), points: result.points };

  function worthNow(): string | null {
    const bank = portfolio.status === 'ready' ? portfolio.data.totalUsd : trading.status === 'ready' ? '0' : null;
    if (trading.status !== 'ready') return bank;
    const coins = (shownView?.assets ?? []).filter((a) => a.venueAccount !== undefined);
    if (coins.some((a) => a.valueUsd === null || a.otherQty !== '0' || a.uncountedQty !== '0')) return null;
    return [trading.data.value?.at(-1)?.value ?? null, trading.data.dollarsUsd, ...coins.map((a) => a.valueUsd)].reduce(plusKnown, bank);
  }

  const young = !hasPerps && first !== null && time.now - Date.parse(first) < WEEK_MS;
  const spoken = rangeWords(time, first ?? (time.ask.kind === 'preset' ? (result?.points[0]?.at ?? null) : null), young, timeZone, copy);
  const chosen =
    time.ask.kind === 'preset' ? (HERO_RANGES.find((range) => time.ask.kind === 'preset' && range === time.ask.range) ?? null) : null;
  const bridge =
    trading.status === 'ready' && trading.data.value !== null
      ? tradingBridge(trading.data.value, trading.data.pnl, trading.data.deposits, trading.data.withdrawals)
      : null;
  const reasons = data === null ? [] : data.residuals.flatMap((code) => (RESIDUAL_COPY[code] ? [RESIDUAL_COPY[code]!] : []));
  const enterable = new Set(missingData === null ? [] : lotsMissingCost(missingData).map((item) => item.assetId as string));

  const sheet =
    sheetName === 'detail'
      ? sheetFrame(
          t('Result details'),
          <>
            <ResultDetail
              figures={figures}
              view={viewName}
              search={search}
              saleFees={data === null ? undefined : saleFeesUsd(data)}
              fees={data === null ? undefined : data.feesUsd}
              perpsAsOf={hasPerps && perpRead.status === 'ready' ? perpRead.asOf : null}
              hidden={hideBalances}
              copy={copy}
            />
            <PnlTimePart time={time} search={search} hidden={hideBalances} />
            {reasons.length > 0 ? (
              <section className="app-panel">
                <ul data-testid="money-note" className="app-pnl-list app-pline--top" aria-label={t('Why some figures are not known')}>
                  {[...new Set(reasons)].map((key) => (
                    <li key={key}>{t(key)}</li>
                  ))}
                </ul>
              </section>
            ) : null}
            <PnlBreakdownCard time={time} search={search} hidden={hideBalances} />
            {data !== null ? (
              <TransfersCard
                book={data}
                save={canChoose ? transfers.save : null}
                busy={transfers.busy}
                message={transfers.message}
                copy={copy}
              />
            ) : null}
          </>,
        )
      : sheetName === 'closed'
        ? sheetFrame(
            t('All closed'),
            <>
              {perps !== null && perps.closed.length > 0 ? (
                <Card label={t('Closed')} count={perps.closed.length}>
                  <ClosedRows sales={[]} perps={perps.closed} hidden={hideBalances} copy={copy} />
                  <p data-testid="money-note" className="app-pline">
                    {t('Perps window', { days: String(PERP_WINDOW_DAYS) })}
                  </p>
                </Card>
              ) : null}
              {data !== null ? (
                <SaleRows book={data} missing={missingData} hidden={hideBalances} copy={copy} save={save} busy={saver.busy} />
              ) : null}
            </>,
          )
        : sheetName === 'lots' && data !== null
          ? sheetFrame(
              t('Cost and lots'),
              <>
                <p className="app-pline app-pnl-notice" role="status" data-testid="basis-notice">
                  {notice ?? ''}
                </p>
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
                <LotRows
                  book={data}
                  view={view}
                  search={search}
                  hidden={hideBalances}
                  copy={copy}
                  onRemove={removePrice}
                  save={save}
                  busy={saver.busy}
                />
              </>,
            )
          : early;

  return frame(
    <>
      <PnlHero
        label={spoken.label}
        when={spoken.when}
        state={heroState}
        ranges={young ? [] : HERO_RANGES.map((id) => ({ id, label: t(id === 'all' ? 'Range all' : `Range ${id}`) }))}
        range={chosen}
        onRange={(range: HeroRange) => navigate(`/money/pnl?${rangeSearch(search, { range })}`, true)}
        realised={realised}
        unrealised={unrealised}
        fees={fees}
        onDetails={() => open('detail')}
        copy={copy}
      />
      <Col span={4} stack="col">
        {methodCard}
        <ChangeInValueCard value={value} trading={bridge} span={spoken.span} onDetails={() => open('value')} hidden={hideBalances} />
      </Col>
      <OpenCard
        assets={shownView?.assets ?? []}
        perps={perps?.open ?? []}
        enterable={enterable}
        unrealised={unrealised}
        hidden={hideBalances}
        copy={copy}
      />
      <ClosedCard
        sales={data?.sales ?? []}
        perps={perps?.closed ?? []}
        realised={realised}
        hidden={hideBalances}
        onAll={() => open('closed')}
        copy={copy}
      />
    </>,
    sheet,
  );
}
