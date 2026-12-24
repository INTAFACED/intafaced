import { useMemo, useState } from 'react';
import { Key, SheetFootEnd, TextField, What, Coin, useAppProduct } from '@intafaced/ui/app';
import type { ScreenProps } from '../../../../app/screen-types';
import { num, refusalCopy, useFormMarkets, useMarketTicker } from '../../../../data';
import { UNKNOWN } from '../../../../data/format';
import { useSession } from '../../../session';
import { useVenueMode } from '../../use-venue-mode';
import { AppScope } from '../../../../shared/app-system';
import { AssetPicker } from '../buy/AssetPicker';
import { buyCopy } from '../buy/copy';
import { useMarketLimits } from '../buy/quote-flow';
import { fractionDigits } from '../buy/trade-math';
import { typedDecimal } from '../kit-parts';
import {
  AmountEntry,
  DrawnIcon,
  PickRow,
  QuickKeys,
  SheetBody,
  SheetFrame,
  SheetHead,
  SheetState,
  signInHref,
  TradeTabs,
} from '../sheet-parts';
import { DeskPage, TradePageHead } from '../sheet-page';
import { defaultPair, edgeFor, edges, fromAssets, planConvert, toAssets, type Edge } from './convert-model';
import { convertCopy } from './copy';
import { ConvertFaq } from './ConvertFaq';
import { OtcConvert, VisitorOtc } from './OtcConvert';
import { VenueTradeChecking } from '../venue-trade/VenueTrade';
import { venueTradeCopy } from '../venue-trade/copy';
import { useBusiestCoin, VisitorAside, VisitorDesk } from '../venue-trade/VisitorDesk';
import { VisitorPrice } from '../venue-trade/VisitorCoin';
import { VenueConvertRoom } from './VenueConvert';

const ACTIVITY_HREF = '/money/activity?tab=all';
const QUICK_CONVERT_AMOUNTS = ['100', '250', '500'] as const;

function readSearch(search: string) {
  const query = new URLSearchParams(search);
  const clean = (key: string) => {
    const value = query.get(key)?.trim().toUpperCase() ?? '';
    return /^[A-Z0-9]{1,12}$/.test(value) ? value : null;
  };
  return { asset: clean('asset'), from: clean('from'), to: clean('to') };
}

function CardState({ testId = 'cvt-card', busy, children }: { testId?: string; busy?: boolean; children: React.ReactNode }) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  return (
    <SheetFrame testId={testId} label={t('Convert')} busy={busy} marks={{ 'data-focus-sheet': 'v2-solid' }}>
      <SheetHead title={bt('Trade')} />
      <TradeTabs chosen="convert" label={bt('Buy or sell')} words={{ buy: bt('Buy'), sell: bt('Sell'), convert: t('Convert') }} />
      <SheetBody>{children}</SheetBody>
    </SheetFrame>
  );
}

export default function TradeConvertScreen({ search }: ScreenProps) {
  const [turn, setTurn] = useState(0);
  return <ConvertRoom key={turn} search={search} onAgain={() => setTurn((n) => n + 1)} />;
}

function ConvertRoom({ search, onAgain }: { search: string; onAgain: () => void }) {
  const asked = useMemo(() => readSearch(search), [search]);
  const venue = useVenueMode();
  if (venue.mode === 'off') return <FormPage asked={asked} onAgain={venue.unread ? onAgain : null} />;
  return (
    <div data-testid="if-convert">
      <AppScope>{venue.mode === 'on' ? <VenueConvertRoom mode={venue} asked={asked} /> : <VenueTradeChecking mode={venue} />}</AppScope>
    </div>
  );
}

function FormPage({ asked, onAgain }: { asked: ReturnType<typeof readSearch>; onAgain: (() => void) | null }) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  const vt = venueTradeCopy.useCopy().t;
  const form = useFormMarkets();
  const { markets, venue: visiting } = form;
  const { session: signedIn } = useSession();
  const all = useMemo(() => (markets.status === 'ready' ? edges(markets.data) : []), [markets]);
  const desktop = useAppProduct() === 'desktop';
  const lead = useBusiestCoin(form);
  const open = visiting && lead && !asked.asset && !asked.from && !asked.to ? lead : null;
  const pair = useMemo(() => defaultPair(all, open ? { asset: open } : asked), [all, asked, open]);
  const [chosen, setChosen] = useState<{ from: string; to: string } | null>(null);
  const shown = signedIn ? null : chosen && edgeFor(all, chosen.from, chosen.to) ? chosen : pair;

  let card: React.ReactNode;
  if (signedIn && onAgain)
    card = (
      <CardState>
        <SheetState kind="error" title={t('Account unread')} onRetry={onAgain} retryLabel={t('Retry')} />
      </CardState>
    );
  else if (!signedIn && markets.status === 'loading')
    card = (
      <CardState testId="cvt-card--skeleton" busy>
        <SheetState kind="loading" rows={4} label={t('Convert')} />
      </CardState>
    );
  else if (!signedIn && markets.status === 'error')
    card = (
      <CardState>
        <SheetState kind="error" title={t('Couldn’t load assets')} onRetry={markets.retry} retryLabel={t('Retry')} />
      </CardState>
    );
  else if (!signedIn && markets.status === 'refused') {
    const copy = refusalCopy(markets.code);
    card = (
      <CardState>
        <SheetState kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />
      </CardState>
    );
  } else if (!shown)
    card = (
      <CardState>
        <SheetState
          kind="empty"
          title={t('No convert title')}
          body={t('No convert body')}
          action={{ label: t('Go to Markets'), href: '/trade' }}
        />
      </CardState>
    );
  else card = <ConvertCard key={`${shown.from}>${shown.to}`} all={all} from={shown.from} to={shown.to} onPair={setChosen} />;

  const coin = shown ? (edgeFor(all, shown.from, shown.to)?.market.base ?? null) : null;
  const pairText = shown ? t('{from} to {to}', { from: shown.from, to: shown.to }) : '';

  const words = (
    <>
      {pairText ? (
        <>
          <span data-testid="headline-pair">{pairText}</span> ·{' '}
        </>
      ) : (
        <span data-testid="headline-pair" />
      )}
      {visiting ? vt('Visitor words') : t('Convert tagline')}
    </>
  );
  const crumbs = (
    <nav className="app-tradepage__crumbs" aria-label={t('Convert')}>
      <a className="app-link" href="/trade">
        {bt('Trade')}
      </a>
      <span aria-hidden="true">›</span>
      <span aria-current="page">{t('Convert')}</span>
    </nav>
  );
  const history = (
    <a className="app-link" href={ACTIVITY_HREF}>
      {t('Conversion history')}
    </a>
  );
  return desktop ? (
    <div data-testid="if-convert">
      <AppScope>
        <DeskPage
          testId="cvt-hero"
          title={t('Convert')}
          words={words}
          crumbs={crumbs}
          action={history}
          label={t('Convert')}
          formLabel={bt('Trade')}
          headLabel={t('Convert tagline')}
          form={card}
          aside={visiting ? <VisitorAside chosen={coin} /> : undefined}
        >
          {visiting ? (
            <VisitorDesk chosen={coin} onPick={(base) => setChosen(defaultPair(all, { asset: base }))} verb="convert" />
          ) : (
            <>
              {signedIn ? <OtcConvert /> : <VisitorOtc />}
              <ConvertFaq />
            </>
          )}
        </DeskPage>
      </AppScope>
    </div>
  ) : (
    <div data-testid="if-convert">
      <AppScope>
        <TradePageHead testId="cvt-hero" title={t('Convert')} words={words} crumbs={crumbs} action={history} />
        {visiting ? <VisitorPrice base={coin} /> : null}
        <div className="app-tradepage">
          <div className="app-tradepage__side">{card}</div>
          <div className="app-tradepage__side">
            {visiting ? null : (
              <>
                {signedIn ? <OtcConvert /> : <VisitorOtc />}
                <ConvertFaq />
              </>
            )}
          </div>
        </div>
      </AppScope>
    </div>
  );
}

function ConvertCard({
  all,
  from,
  to,
  onPair,
}: {
  all: Edge[];
  from: string;
  to: string;
  onPair: (pair: { from: string; to: string }) => void;
}) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  const edge = edgeFor(all, from, to) as Edge;
  const { market } = edge;
  const [amount, setAmount] = useState('');
  const [picker, setPicker] = useState<'from' | 'to' | null>(null);
  const ticker = useMarketTicker(market);
  const limits = useMarketLimits();
  const limitRow = limits.status === 'ready' ? limits.data[market.symbol] : undefined;
  const price = ticker.status === 'ready' ? ((edge.side === 'buy' ? ticker.data.ask : ticker.data.bid) ?? ticker.data.last) : null;
  const fromPlaces = edge.side === 'buy' ? 6 : (fractionDigits(market.lotSize) ?? 8);

  const plan = useMemo(
    () => planConvert({ edge, amount, price, minAmount: limitRow?.minAmount ?? null, minCost: limitRow?.minCost ?? null }),
    [edge, amount, price, limitRow],
  );
  const inlineError =
    !plan.ok && plan.problem.kind === 'tooSmall'
      ? plan.problem.asset === market.quote
        ? t('Minimum is about {min} {asset}.', { min: plan.problem.min, asset: plan.problem.asset })
        : t('Minimum is {min} {asset}.', { min: plan.problem.min, asset: plan.problem.asset })
      : !plan.ok && plan.problem.kind === 'notOnLot'
        ? t('Use steps of {step} {asset}.', { step: plan.problem.step, asset: market.base })
        : null;

  function pick(side: 'from' | 'to', asset: string) {
    setAmount('');
    if (side === 'from') {
      const reachable = toAssets(all, asset);
      onPair({ from: asset, to: reachable.includes(to) ? to : (reachable[0] ?? to) });
    } else onPair({ from, to: asset });
  }

  function swap() {
    if (edgeFor(all, to, from)) onPair({ from: to, to: from });
  }

  const loginHref = signInHref(`/trade/convert?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  const typed = (raw: string) => {
    const next = typedDecimal(raw, fromPlaces);
    if (next !== null) setAmount(next);
  };
  const guess = plan.ok ? (edge.side === 'buy' ? plan.base : plan.notional) : null;
  const youGet = guess !== null ? bt('About {value}', { value: `${num.coin(guess)} ${to}` }) : '—';

  return (
    <SheetFrame testId="cvt-card" label={t('Convert')} marks={{ 'data-look': 'app', 'data-focus-sheet': 'v2-solid' }}>
      <SheetHead testId="cvt-card__head" title={bt('Trade')} />
      <TradeTabs chosen="convert" label={bt('Buy or sell')} words={{ buy: bt('Buy'), sell: bt('Sell'), convert: t('Convert') }} />
      <SheetBody>
        <div className="app-stack" data-testid="from-field">
          <div className="app-box lt-field">
            <ul className="app-rows app-route">
              <li>
                <PickRow
                  lead={<Coin asset={from} />}
                  sub={t('From')}
                  name={from}
                  label={t('Change From asset')}
                  onPress={() => setPicker('from')}
                />
              </li>
            </ul>
          </div>
        </div>

        <div className="app-swapkey">
          <Key variant="quiet" data-testid="cvt-swap" onClick={swap} aria-label={t('Swap')}>
            <DrawnIcon name="flip" />
          </Key>
        </div>

        <div className="app-stack" data-testid="to-field">
          <div className="app-box lt-field">
            <ul className="app-rows app-route">
              <li>
                <PickRow lead={<Coin asset={to} />} sub={t('To')} name={to} label={t('Change To asset')} onPress={() => setPicker('to')} />
              </li>
              <li>
                <div className="app-tradesheet__out app-num" data-testid="to-amount">
                  <TextField
                    label={t('You get')}
                    name={t('To')}
                    value={guess !== null ? num.coin(guess) : ''}
                    placeholder={UNKNOWN}
                    readOnly
                  />
                </div>
              </li>
            </ul>
          </div>
        </div>

        <div className="app-stack" data-testid="amount-field">
          <div data-entry-role="entry-hero">
            <AmountEntry
              label={t('Amount to convert')}
              unit={from}
              value={amount}
              onChange={typed}
              onBlur={() => {
                if (amount.endsWith('.')) setAmount(amount.slice(0, -1));
              }}
              invalid={Boolean(inlineError)}
              hint={inlineError ?? undefined}
              hintRole="alert"
            />
          </div>
          <QuickKeys
            label={t('Quick amounts')}
            keys={
              edge.side === 'buy'
                ? QUICK_CONVERT_AMOUNTS.map((preset) => ({ id: `cvt-${preset}`, label: preset, onPress: () => typed(preset) }))
                : []
            }
          />
        </div>
      </SheetBody>

      <SheetFootEnd what={<What label={t('You get')} value={youGet} />}>
        <Key variant="lime" href={loginHref}>
          {t('Log in to convert')}
        </Key>
      </SheetFootEnd>

      {picker === null ? null : (
        <AssetPicker
          open
          onOpenChange={(open) => !open && setPicker(null)}
          title={t('Choose asset')}
          searchLabel={t('Search assets')}
          noMatch={(query) => t('No asset matches', { query })}
          items={(picker === 'to' ? toAssets(all, from) : fromAssets(all)).map((asset) => ({ asset, name: null }))}
          selected={picker === 'to' ? to : from}
          onPick={(asset) => pick(picker, asset)}
        />
      )}
    </SheetFrame>
  );
}
