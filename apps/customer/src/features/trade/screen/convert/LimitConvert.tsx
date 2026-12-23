import { useState } from 'react';
import { Icon, Key, TextField, Coin } from '@intafaced/ui/app';
import { refusalCopy, type MarketRow, num } from '../../../../data';
import { formatAmount } from '../../../../shared/money';
import { useSession } from '../../../session';
import { draftId } from '../../venue-api';
import { useSendReview } from '../../venue/use-send-review';
import { shownCode } from '../../../../shared/reference';
import { useKept } from '../../../../shared/kept';
import { useInterval } from '../../../../shared/outside';
import { useResource } from '../../../../shared/resource';
import { keyOf } from '../../../../shared/resource-key';
import { dec } from '../buy/trade-math';
import { typedDecimal } from '../kit-parts';
import { useOwnFigures } from '../own-figures';
import { AmountEntry, PickRow, QuickKeys, SheetLine, SheetNotice } from '../sheet-parts';
import { convertCopy } from './copy';
import {
  canStillArrive,
  namedIn,
  rateMet,
  useUnanswered,
  type LimitAsk,
  type LimitReview,
  type LimitRow,
  type Tools,
} from './limit-convert-request';
import { LimitConvertReview } from './LimitConvertReview';

const LIVE = new Set(['placing', 'waiting', 'triggered', 'cancelling']);

export function LimitConvert({
  tools,
  market,
  side,
  from,
  to,
  available,
  price,
  paused,
}: {
  tools: Tools;
  market: MarketRow;
  side: 'buy' | 'sell';
  from: string;
  to: string;
  available: string | null;
  price: string | null;
  paused: boolean;
}) {
  const { t } = convertCopy.useCopy();
  const { userId } = useSession();
  const [amount, setAmount] = useState('');
  const [target, setTarget] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [sent, setSent] = useUnanswered(userId ?? '');
  const [looking, setLooking] = useState(false);

  const limits = useResource((signal) => tools.convertLimits(signal), keyOf(tools));
  const refresh = limits.reload;
  const rows: LimitRow[] | null = useKept(limits.resource.status === 'ready' ? limits.resource.data : null);
  const unread = useKept(limits.resource.status === 'loading' ? null : limits.resource)?.status === 'failed';
  const live = (rows ?? []).some((r) => LIVE.has(r.status));
  const unanswered = sent && !namedIn(rows, sent) ? sent : null;
  useInterval(
    () => {
      if (!document.hidden) refresh();
    },
    live || unanswered ? 3_000 : null,
  );

  const { own } = useOwnFigures();
  const typed = dec(amount);
  const have = dec(available);
  const short = typed !== null && have !== null && typed > have;
  const wanted = dec(target);
  const ready = typed !== null && typed > 0n && wanted !== null && wanted > 0n && !short && !paused && !unanswered;

  const refused = (code: string | undefined) => {
    const copy = refusalCopy(code ?? '', { asset: from, available: own(available ?? '') });
    return `${copy.title}. ${copy.body}${shownCode(code) ? ` (Ref ${code})` : ''}`;
  };
  const review = useSendReview<LimitAsk, LimitReview>({
    scope: `${userId}:${market.symbol}:${side}`,
    noAnswer: t('Limit no price', { symbol: market.symbol }),
    read: async (ask) =>
      price === null
        ? { ok: false, why: t('Limit no price', { symbol: market.symbol }) }
        : { ok: true, value: { ask, priceNow: price, readAt: new Date().toISOString() } },
    check: async (reviewed) =>
      price === null
        ? { why: t('Limit no price', { symbol: market.symbol }) }
        : paused
          ? { why: t('Paused body') }
          : short
            ? { why: refused('ledger.insufficient_funds') }
            : rateMet({ ...reviewed, priceNow: price }) === rateMet(reviewed)
              ? 'same'
              : 'changed',
    send: async ({ ask }) => {
      setMessage(null);
      setSent({ ask, at: Date.now() });
      const result = await tools.convertLimitPlace(ask.request);
      refresh();
      if (result.ok ? result.data.status === 'placing' : result.reason === 'uncertain') return;
      setSent(null);
      if (!result.ok) return setMessage(refused(result.code));
      setAmount('');
      setMessage(
        result.data.status === 'ended'
          ? t('Limit ended', { asset: result.data.fromAsset })
          : t('Limit held', { amount: num.exact(result.data.amount), asset: result.data.fromAsset }),
      );
    },
  });
  const sending = review.stage === 'sending';

  function openReview() {
    if (!ready || typed === null || wanted === null) return;
    setMessage(null);
    void review.open({
      from,
      to,
      request: {
        symbol: market.symbol,
        side,
        amount: formatAmount(typed),
        targetRate: formatAmount(wanted),
        clientLimitId: `limit:${draftId()}`,
      },
    });
  }

  async function lookAgain(held: NonNullable<typeof sent>) {
    if (looking) return;
    setLooking(true);
    const askedAt = Date.now();
    const list = await tools.convertLimits();
    setLooking(false);
    refresh();
    if (!list.ok) return setMessage(t('Couldn’t check'));
    const named = namedIn(list.data, held);
    const known = list.data.some((row) => row.clientLimitId === held.ask.request.clientLimitId);
    if (!named && (known || canStillArrive(held, askedAt))) return setMessage(t('Limit still unknown'));
    setSent(null);
    setMessage(named ? null : t('Limit never arrived'));
  }

  async function cancel(id: string) {
    const result = await tools.convertLimitCancel(id);
    if (!result.ok) setMessage(t('Cancel refused', { reason: refusalCopy(result.code ?? '').title }));
    refresh();
  }

  const mine = rows ?? [];
  const waiting = mine.filter((r) => LIVE.has(r.status));
  const recent = mine.filter((r) => !LIVE.has(r.status)).slice(0, 5);
  const rule = (r: LimitRow) =>
    t(r.side === 'buy' ? 'Limit row buy' : 'Limit row sell', {
      amount: num.exact(r.amount),
      from: r.fromAsset,
      to: r.toAsset,
      base: r.symbol.split('/')[0] ?? market.base,
      target: num.exact(r.targetRate),
    });

  return (
    <div className="app-stack" data-testid="cvt-limit">
      <div className="app-stack" data-testid="limit-from-field">
        <div className="app-box">
          <ul className="app-rows app-route">
            <li>
              <PickRow
                lead={<Coin asset={from} />}
                sub={t('From')}
                name={from}
                end={
                  <span className="app-row__note app-num">
                    {available === null ? t('Available loading') : t('Available {value}', { value: `${own(num.coin(available))} ${from}` })}
                  </span>
                }
              />
            </li>
          </ul>
        </div>
        <div data-entry-role="entry-hero">
          <AmountEntry
            label={t('Amount to convert')}
            unit={from}
            value={amount}
            onChange={(raw) => {
              const next = typedDecimal(raw, side === 'buy' ? 6 : 8);
              if (next !== null) setAmount(next);
            }}
          />
        </div>
        {side === 'buy' ? (
          <QuickKeys
            label={t('Quick amounts')}
            keys={['100', '250', '500'].map((preset) => ({
              id: `preset-${preset}`,
              label: preset,
              onPress: () => setAmount(preset),
            }))}
          />
        ) : null}
      </div>
      <div data-testid="limit-target-field">
        <TextField
          label={t('Target rate')}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={target}
          onChange={(event) => {
            const next = typedDecimal(event.target.value, 18);
            if (next !== null) setTarget(next);
          }}
          hint={
            <>
              {t('Target rate hint', { base: market.base, quote: market.quote })}
              {price ? <> {t('Now about', { price: num.price(price), quote: market.quote })}</> : null}
            </>
          }
        />
      </div>

      {short ? (
        <SheetNotice
          role="alert"
          marks={{ 'data-refusal': 'refused' }}
          keys={
            <Key variant="line" href={`/uc/recharge?asset=${encodeURIComponent(from)}`}>
              {t('Deposit {asset}', { asset: from })}
            </Key>
          }
        >
          {refusalCopy('ledger.insufficient_funds', { asset: from, available: available ?? '' }).title}.
        </SheetNotice>
      ) : null}
      {message ? (
        <SheetNotice role="status" testId="limit-message">
          {message}
        </SheetNotice>
      ) : null}

      {unanswered && !sending ? (
        <SheetNotice
          role="alert"
          testId="limit-unanswered"
          marks={{ 'data-client-limit-id': unanswered.ask.request.clientLimitId }}
          keys={
            <Key variant="line" disabled={looking} aria-busy={looking || undefined} onClick={() => void lookAgain(unanswered)}>
              {t('Check again')}
            </Key>
          }
        >
          {t('Limit uncertain', { amount: num.exact(unanswered.ask.request.amount), asset: unanswered.ask.from })}
        </SheetNotice>
      ) : (
        <Key variant="lime" disabled={!ready || sending} aria-busy={sending || undefined} onClick={openReview}>
          {sending ? t('Placing') : (wanted ?? 0n) > 0n ? t('Review limit convert') : t('Enter a target')}
        </Key>
      )}
      {review.problem && !review.shown ? (
        <SheetNotice role="alert" testId="limit-review-unread">
          {review.problem}
        </SheetNotice>
      ) : null}
      <LimitConvertReview review={review} market={market} />

      <section className="app-stack" aria-label={t('Waiting limit converts')} data-testid="limit-waiting">
        <h3 className="app-label app-t2">{t('Waiting limit converts')}</h3>
        {unread ? <SheetNotice role="alert">{t('Limit unread')}</SheetNotice> : null}
        {rows !== null && waiting.length === 0 ? <SheetLine>{t('Limit none')}</SheetLine> : null}
        {waiting.length > 0 ? (
          <div className="app-box">
            <ul className="app-rows">
              {waiting.map((r) => (
                <li key={r.id} data-testid="limit-row">
                  <div className="app-row app-row--plain">
                    <span className="app-row__lead">
                      <Icon name="clock" />
                    </span>
                    <span className="app-row__main">
                      <span className="app-row__name">{rule(r)}</span>
                    </span>
                    {r.status === 'waiting' ? (
                      <Key variant="quiet" onClick={() => void cancel(r.id)}>
                        {t('Cancel limit')}
                      </Key>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
      {recent.length > 0 ? (
        <section className="app-stack" aria-label={t('Recent limit converts')}>
          <h3 className="app-label app-t2">{t('Recent limit converts')}</h3>
          <div className="app-box">
            <ul className="app-rows">
              {recent.map((r) => (
                <li key={r.id}>
                  <div className="app-row app-row--plain">
                    <span className="app-row__main">
                      <span className="app-row__name">{rule(r)}</span>
                      <span className="app-row__sub">
                        {r.status === 'filled' && r.paid && r.received
                          ? t('Limit filled', {
                              paid: num.exact(r.paid),
                              from: r.fromAsset,
                              received: num.exact(r.received),
                              to: r.toAsset,
                            })
                          : r.status === 'cancelled'
                            ? t('Limit cancelled', { asset: r.fromAsset })
                            : t('Limit ended', { asset: r.fromAsset })}
                      </span>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}
    </div>
  );
}
