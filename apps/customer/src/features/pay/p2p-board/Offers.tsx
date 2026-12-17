import { useState, type ReactNode } from 'react';
import {
  ChipGroup,
  Door,
  ErrLine,
  Icon,
  Key,
  Note,
  Panel,
  PanelKeys,
  PanelLink,
  Pick,
  PLine,
  Row,
  Rows,
  Sheet,
  TableMark,
  Tag,
  TextField,
} from '@intafaced/ui/app';
import { num } from '../../../data';
import { betaHidden, blockedFeatureFor } from '../../../app/feature-registry';
import { waitsForCopy } from '../../../app/waits-for-copy';
import { useMediaQuery } from '../../../shared/outside';
import { shortReference } from '../../../shared/reference';
import { useResource, type Resource } from '../../../shared/resource';
import { isTestBuild } from '../../../shared/test-build';
import { payCopy } from '../copy';
import { AppState, ExactAmount } from '../p2p-app/parts';
import { offerCopy } from '../p2p-offer-copy';
import { p2pReturn } from '../p2p-return';
import { BOARD_PAGE, BoardPages, FIAT_AMOUNT } from '../P2POffers';
import type { PersonalPayApi } from '../pay-api';
import { isOwnOffer, offerMethodIds } from '../personal/p2p-model';
import { p2pDepth } from '../personal/p2p-depth-copy';
import type { TraderRecords } from '../personal/Trader';
import { id, type BoardQuery, type Offer, type OfferPage } from '../schemas';
import { boardCopy } from './board-copy';
import { useOfferChoice } from './offer-choice';
import { BoardOfferSheet } from './OfferSheet';
import { fiatLimits, initials, methodNames, personName, priceNow, useArrival, useEscrowNames, usePersonRecord } from './parts';

const CREATE_OFFER = '/uc/ad/create';
const BOARD_ASSETS = ['USDC', 'USDT'];
const LAPTOP = '(min-width: 1024px)';
const BLANK = '–';

export type Arrival = { query: BoardQuery; makerId?: string; offerId: string | null };

export function readArrival(): Arrival {
  const { searchParams } = new URL(p2pReturn(location.pathname + location.search + location.hash).href, location.origin);
  const read = (key: string) => searchParams.get(key) || undefined;
  const fiatCurrency = read('fiatCurrency');
  const amount = read('fiatAmount');
  const query: BoardQuery = {
    asset: read('asset'),
    fiatCurrency,
    side: read('side') as BoardQuery['side'],
    methodId: read('methodId'),
    fiatAmount: fiatCurrency && amount && FIAT_AMOUNT.test(amount) ? amount : undefined,
    sort: read('sort') === 'price_desc' ? 'price_desc' : undefined,
  };
  const maker = read('makerId');
  return {
    query: tidy(query),
    makerId: maker && id.safeParse(maker).success ? maker.toLowerCase() : undefined,
    offerId: read('offerId') ?? null,
  };
}

const tidy = (query: BoardQuery): BoardQuery =>
  Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)) as BoardQuery;

function landingQuery(offers: readonly Offer[], { query, makerId }: Arrival): BoardQuery {
  if (makerId) return query;
  const matches = (offer: Offer, want: BoardQuery) =>
    (!want.side || offer.side === want.side) &&
    (!want.asset || offer.asset === want.asset) &&
    (!want.fiatCurrency || offer.fiatCurrency === want.fiatCurrency);
  const choices: BoardQuery[] = [{ side: 'sell', asset: 'USDC' }, { side: 'sell' }, {}];
  for (const choice of choices) {
    const want = { ...choice, ...query };
    const first = offers.find((offer) => matches(offer, want));
    if (first) return { side: first.side, asset: first.asset, fiatCurrency: first.fiatCurrency, ...query };
  }
  return { side: 'sell', ...query };
}

type Props = { pay: PersonalPayApi; userId: string | null; arrival: Arrival };

export function BoardOffers({ first, retry, ...props }: Props & { first: Resource<OfferPage>; retry: () => void }) {
  if (first.status === 'ready') return <OffersPanel {...props} first={first.data} />;
  return (
    <Panel title={payCopy.t('offers')}>
      <AppState resource={first} retry={retry} rows={6}>
        {() => null}
      </AppState>
    </Panel>
  );
}

type Open = 'asset' | 'fiat' | 'method' | 'amount' | 'sort';

function OffersPanel({ pay, userId, arrival, first }: Props & { first: OfferPage }) {
  const { t } = boardCopy.useCopy();
  const words = offerCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const [filter, setFilter] = useState(() => landingQuery(first.offers, arrival));
  const [open, setOpen] = useState<Open | null>(null);
  const laptop = useMediaQuery(LAPTOP);
  const { selected, choose, close, current, placeMarketHeading } = useOfferChoice(userId, arrival.offerId);
  const query = { ...filter, ...(arrival.makerId ? { makerId: arrival.makerId } : {}) };
  const list = useResource(
    (signal) => pay.offerPage({ ...query, limit: BOARD_PAGE }, signal),
    `pay:offer-page:${userId}:${JSON.stringify(query)}`,
  );
  const currencies = useResource((signal) => pay.fiat(signal), 'pay:fiat');
  const registered = useResource((signal) => pay.methods(signal), 'pay:registered-methods');
  const names = methodNames(registered.resource.status === 'ready' ? registered.resource.data : []);
  const set = (change: Partial<BoardQuery>) => {
    setOpen(null);
    setFilter((before) => {
      const next = tidy({ ...before, ...change });
      return next.fiatCurrency ? next : tidy({ ...next, fiatAmount: undefined });
    });
  };
  const sorts = [
    { value: undefined, name: words.t('sortPriceAsc') },
    { value: 'price_desc' as const, name: words.t('sortPriceDesc') },
  ];
  const sortName = sorts.find((one) => one.value === filter.sort)!.name;
  const assets = [...new Set([...BOARD_ASSETS, ...first.offers.map((offer) => offer.asset), ...(filter.asset ? [filter.asset] : [])])];
  const pickOf = (which: Open, label: string, value: string) => <Pick label={label} value={value} onPress={() => setOpen(which)} />;
  const amountForm = <AmountForm fiat={filter.fiatCurrency} value={filter.fiatAmount} onApply={(fiatAmount) => set({ fiatAmount })} />;
  const sortList = <Options options={sorts} chosen={filter.sort} onChoose={(sort) => set({ sort })} />;
  const sheets: Record<Open, { title: string; body: ReactNode }> = {
    asset: {
      title: t('asset'),
      body: (
        <>
          <Options
            options={[{ value: undefined, name: t('any') }, ...assets.map((asset) => ({ value: asset, name: asset }))]}
            chosen={filter.asset}
            onChoose={(asset) => set({ asset })}
          />
          {laptop ? null : (
            <>
              <h3 className="app-head">{t('sort')}</h3>
              {sortList}
            </>
          )}
        </>
      ),
    },
    fiat: {
      title: t('fiat'),
      body: (
        <>
          {laptop ? null : amountForm}
          <AppState resource={currencies.resource} retry={currencies.reload}>
            {(rows) => (
              <Options
                options={[
                  { value: undefined, name: t('any') },
                  ...rows.map(({ code, name }) => ({ value: code, name: `${code} · ${name}` })),
                ]}
                chosen={filter.fiatCurrency}
                onChoose={(fiatCurrency) => set({ fiatCurrency })}
              />
            )}
          </AppState>
        </>
      ),
    },
    method: {
      title: t('method'),
      body: (
        <AppState resource={registered.resource} retry={registered.reload}>
          {() => (
            <Options
              options={[{ value: undefined, name: t('any') }, ...[...names].map(([value, name]) => ({ value, name }))]}
              chosen={filter.methodId}
              onChoose={(methodId) => set({ methodId })}
            />
          )}
        </AppState>
      ),
    },
    amount: { title: t('amount'), body: amountForm },
    sort: { title: t('sort'), body: sortList },
  };
  return (
    <div tabIndex={-1} ref={placeMarketHeading} aria-label={payCopy.t('p2pOffers')} role="group">
      <Panel
        surface="ledger"
        title={payCopy.t('offers')}
        count={filter.asset && filter.fiatCurrency ? t('pair', { asset: filter.asset, fiat: filter.fiatCurrency }) : filter.asset}
        action={
          <PanelLink icon="refresh" onPress={list.reload}>
            {t('refresh')}
          </PanelLink>
        }
      >
        <div className="app-filters">
          <ChipGroup
            label={t('side')}
            options={[
              { id: 'sell', label: depth.t('tabBuy') },
              { id: 'buy', label: depth.t('tabSell') },
            ]}
            chosen={filter.side ?? null}
            onChoose={(side) => set({ side })}
          />
        </div>
        <div className="app-filters" style={{ flexWrap: 'wrap' }} data-testid="pay-filters" role="group" aria-label={words.t('filters')}>
          {pickOf('asset', t('asset'), filter.asset ?? t('any'))}
          {pickOf('fiat', t('fiat'), filter.fiatCurrency ?? t('any'))}
          {pickOf('method', t('method'), filter.methodId ? (names.get(filter.methodId) ?? filter.methodId) : t('any'))}
          {laptop ? (
            <>
              {pickOf('amount', t('amount'), filter.fiatAmount ? num.exact(filter.fiatAmount) : t('any'))}
              <span className="app-grow" />
              {pickOf('sort', t('sort'), sortName)}
            </>
          ) : null}
        </div>
        {arrival.makerId ? (
          <PLine>
            <span lang="zxx">{depth.t('makerNotice', { maker: shortReference(arrival.makerId) })}</span>{' '}
            <a className="app-link" href={location.pathname}>
              {depth.t('makerClear')}
            </a>
          </PLine>
        ) : null}
        <AppState resource={list.resource} retry={list.reload} rows={6}>
          {(page) => (
            <BoardPages
              pay={pay}
              first={page}
              query={query}
              traderIds={(rows) => rows.map((offer) => offer.makerId)}
              key={JSON.stringify(query)}
            >
              {(rows, traders) =>
                rows.length ? (
                  <OfferRows pay={pay} userId={userId} rows={rows} traders={traders} names={names} laptop={laptop} choose={choose} />
                ) : (
                  <Note center tight name={t('noMatch')} sub={t('noMatchBody')} />
                )
              }
            </BoardPages>
          )}
        </AppState>
        {filter.fiatAmount ? <PLine>{words.t('fiatAmountFloats')}</PLine> : null}
        <PLine>
          {list.resource.status === 'ready' ? t(isTestBuild() ? 'openTest' : 'open') : null} <PostingLine />
        </PLine>
      </Panel>
      {open ? (
        <Sheet title={sheets[open].title} test={isTestBuild()} onClose={() => setOpen(null)}>
          {sheets[open].body}
        </Sheet>
      ) : null}
      {selected ? (
        <BoardOfferSheet
          key={selected.serial}
          pay={pay}
          userId={userId}
          offerId={selected.id}
          filter={filter}
          methods={names}
          onMarketChange={list.reload}
          current={current}
          close={close}
        />
      ) : null}
    </div>
  );
}

export function usePosting(): { words: string; href?: string } {
  const { t } = p2pDepth.useCopy();
  const reasons = waitsForCopy.useCopy();
  const waits = betaHidden(CREATE_OFFER) ? blockedFeatureFor(CREATE_OFFER)?.waitsFor : undefined;
  return waits ? { words: t('offersNonePostWaits', { reason: reasons.t(waits) }) } : { words: t('offersNonePost'), href: CREATE_OFFER };
}

function PostingLine() {
  const { words, href } = usePosting();
  return href ? (
    <a className="app-link" href={href}>
      {words}
    </a>
  ) : (
    <>{words}</>
  );
}

function Options<Value extends string>({
  options,
  chosen,
  onChoose,
}: {
  options: readonly { value: Value | undefined; name: string }[];
  chosen: Value | undefined;
  onChoose: (value: Value | undefined) => void;
}) {
  const { t } = boardCopy.useCopy();
  return (
    <div className="app-box">
      <Rows>
        {options.map(({ value, name }) => (
          <li key={value ?? ''}>
            <Row
              size="one"
              name={name}
              label={value === chosen ? t('chosen', { name }) : name}
              trailing={value === chosen ? <Icon name="check" small /> : undefined}
              onPress={() => onChoose(value)}
            />
          </li>
        ))}
      </Rows>
    </div>
  );
}

function AmountForm({ fiat, value, onApply }: { fiat?: string; value?: string; onApply: (amount: string | undefined) => void }) {
  const { t } = boardCopy.useCopy();
  const words = offerCopy.useCopy();
  const [typed, setTyped] = useState(value ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      className="app-p2p-amount"
      onSubmit={(event) => {
        event.preventDefault();
        const amount = typed.trim();
        if (amount && !FIAT_AMOUNT.test(amount)) return setProblem(words.t('fiatAmountInvalid'));
        if (amount && !fiat) return setProblem(words.t('fiatAmountNeedsCurrency'));
        onApply(amount || undefined);
      }}
    >
      <TextField
        label={fiat ? `${t('amount')}, ${fiat}` : t('amount')}
        inputMode="decimal"
        autoComplete="off"
        maxLength={40}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
      />
      {problem ? <ErrLine>{problem}</ErrLine> : null}
      <PanelKeys even>
        <Key variant="line" type="submit">
          {t('amountApply')}
        </Key>
      </PanelKeys>
    </form>
  );
}

function OfferRows({
  pay,
  userId,
  rows,
  traders,
  names,
  laptop,
  choose,
}: {
  pay: PersonalPayApi;
  userId: string | null;
  rows: readonly Offer[];
  traders: TraderRecords;
  names: Map<string, string>;
  laptop: boolean;
  choose: (offerId: string, target: HTMLElement | null) => void;
}) {
  const { t } = boardCopy.useCopy();
  const depth = p2pDepth.useCopy();
  const recordOf = usePersonRecord();
  const arrives = useArrival();
  const escrowOf = useEscrowNames(pay, laptop ? rows.map((offer) => offer.asset) : []);
  const fiats = new Set(rows.map((offer) => offer.fiatCurrency));
  const fiat = fiats.size === 1 ? rows[0]!.fiatCurrency : null;
  const drawn = rows.map((offer) => {
    const record = traders[offer.makerId.toLowerCase()];
    const own = isOwnOffer(offer, userId);
    const name = own ? depth.t('yourOffer') : (personName(record) ?? depth.t('traderUnnamed'));
    const price = priceNow(offer);
    const unit = fiat ? undefined : offer.fiatCurrency;
    const limits = fiatLimits(offer);
    const methods = offerMethodIds(offer)
      .map((method) => names.get(method) ?? method)
      .join(', ');
    return {
      offer,
      name,
      record: recordOf(record),
      mark: (
        <span className="app-avatar" aria-hidden="true">
          {initials(name)}
        </span>
      ),
      who: (
        <span data-testid="p2p-offer-trader" lang="zxx">
          {name}
        </span>
      ),
      price: price ? (
        <span data-testid="p2p-offer-price">
          <ExactAmount value={price} unit={unit} show={num.exactPrice} />
        </span>
      ) : (
        <span className="app-label app-t2" data-testid="p2p-offer-needs-feed">
          {t('needsFeed')}
        </span>
      ),
      limits: limits ? (
        <span data-testid="p2p-offer-limits">
          <ExactAmount value={limits.min} show={num.exact} /> – <ExactAmount value={limits.max} unit={unit} show={num.exact} />
        </span>
      ) : (
        BLANK
      ),
      method: <span data-testid="p2p-offer-methods">{methods || payCopy.t('noUsableMethodsDeclared')}</span>,
      arrives: arrives(offer),
    };
  });
  if (!laptop)
    return (
      <Rows label={payCopy.t('p2pOffers')}>
        {drawn.map(({ offer, ...row }) => (
          <li key={offer.id} className="app-p2p-wraps" data-testid="p2p-offer-row" data-offer-id={offer.id}>
            <Row
              size="card"
              lead={row.mark}
              name={row.who}
              sub={row.record}
              value={row.price}
              note={
                <span className="app-t2">
                  {row.method}
                  {row.arrives ? <span data-testid="offer-settlement"> · {row.arrives}</span> : null}
                </span>
              }
              chevron
              onPress={() => choose(offer.id, document.activeElement as HTMLElement | null)}
            />
          </li>
        ))}
      </Rows>
    );
  return (
    <table className="app-table" aria-label={payCopy.t('p2pOffers')}>
      <thead>
        <tr>
          <th scope="col" className="app-table__l">
            {t('maker')}
          </th>
          <th scope="col">{fiat ? t('priceIn', { fiat }) : t('price')}</th>
          <th scope="col">{fiat ? t('limitsIn', { fiat }) : t('limits')}</th>
          <th scope="col" className="app-table__l">
            {t('payment')}
          </th>
          <th scope="col" className="app-table__l">
            {t('escrow')}
          </th>
          <th />
        </tr>
      </thead>
      <tbody>
        {drawn.map(({ offer, ...row }) => {
          const escrow = escrowOf(offer.asset);
          return (
            <tr
              key={offer.id}
              data-testid="p2p-offer-row"
              data-offer-id={offer.id}
              onClick={(event) => choose(offer.id, event.currentTarget.querySelector('button'))}
            >
              <td className="app-table__l">
                <TableMark mark={row.mark}>
                  <span className="app-table__two">
                    {row.who}
                    <span className="app-label app-t2">{row.record}</span>
                  </span>
                </TableMark>
              </td>
              <td className="app-num">{row.price}</td>
              <td className="app-num app-t2">{row.limits}</td>
              <td className="app-table__l">
                <span className="app-table__two">
                  {row.method}
                  {row.arrives ? (
                    <span className="app-label app-t2" data-testid="offer-settlement">
                      {row.arrives}
                    </span>
                  ) : null}
                </span>
              </td>
              <td className="app-table__l">{escrow ? <Tag>{escrow}</Tag> : null}</td>
              <td>
                <Door>{t(offer.side === 'sell' ? 'buy' : 'sell')}</Door>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
