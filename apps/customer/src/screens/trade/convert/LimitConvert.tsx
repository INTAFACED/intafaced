import { useRef, useState } from 'react';
import { AssetIcon, Button } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { fmtAmount, refusalCopy, type MarketRow } from '../../../data';
import type { LimitConvert as LimitRow, createToolApi } from '../../../features/trade/tool-api';
import { shownCode } from '../../../shared/reference';
import { useKept } from '../../../shared/kept';
import { useInterval } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { dec } from '../buy/trade-math';
import { convertCopy } from './copy';

type Tools = ReturnType<typeof createToolApi>;

/** "99512.340" -> "99512.34": the exact decimal, no grouping, so the rate reads as the customer typed it. */
const plain = (value: string) => (value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value);
const LIVE = new Set(['placing', 'waiting', 'triggered', 'cancelling']);

/**
 * Limit convert (J-cex-spot-11 #8): the amount is set aside on the ledger until a firm price, our spread included,
 * reaches the target, then it converts once and anything unused is free again. The service does the holding and the
 * watching; this form only asks for it and lists what is waiting.
 */
export function LimitConvert({
  tools,
  market,
  side,
  from,
  to: _to,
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
  const [amount, setAmount] = useState('');
  const [target, setTarget] = useState('');
  const [placing, setPlacing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);

  // The limits, read on arrival and again after each place or cancel; the last list stays on screen while the next loads,
  // and a failed read keeps it, marked unread.
  const limits = useResource((signal) => tools.convertLimits(signal), keyOf(tools));
  const refresh = limits.reload;
  const rows: LimitRow[] | null = useKept(limits.resource.status === 'ready' ? limits.resource.data : null);
  const unread = useKept(limits.resource.status === 'loading' ? null : limits.resource)?.status === 'failed';
  // Read again only while something is live and the page is in view: a waiting limit can fill at any tick.
  const live = (rows ?? []).some((r) => LIVE.has(r.status));
  useInterval(
    () => {
      if (!document.hidden) refresh();
    },
    live ? 3_000 : null,
  );

  const typed = dec(amount);
  const have = dec(available);
  const short = typed !== null && have !== null && typed > have;
  const ready = typed !== null && typed > 0n && (dec(target) ?? 0n) > 0n && !short && !paused && !placing;

  async function place() {
    if (!ready) return;
    // One request id per attempt: a retry of the same click places the same limit, never a second hold.
    requestId.current ??= `limit:${crypto.randomUUID()}`;
    setPlacing(true);
    setMessage(null);
    const result = await tools.convertLimitPlace({
      symbol: market.symbol,
      side,
      amount,
      targetRate: target,
      clientLimitId: requestId.current,
    });
    setPlacing(false);
    if (result.ok) {
      requestId.current = null;
      setAmount('');
      setMessage(t('Limit held', { amount: plain(result.data.amount), asset: result.data.fromAsset }));
      refresh();
    } else if (result.reason === 'uncertain') {
      // The same request id is kept: pressing again answers the limit it may have placed, never a second hold.
      setMessage(t('Limit uncertain'));
    } else {
      requestId.current = null;
      const copy = refusalCopy(result.code ?? '', { asset: from, available: available ?? '' });
      setMessage(`${copy.title}. ${copy.body}${shownCode(result.code) ? ` (Ref ${result.code})` : ''}`);
    }
  }

  async function cancel(id: string) {
    const result = await tools.convertLimitCancel(id);
    if (!result.ok) setMessage(t('Cancel refused', { reason: refusalCopy(result.code ?? '').title }));
    refresh();
  }

  // Every pair's limits: money set aside on another pair stays visible and cancellable here.
  const mine = rows ?? [];
  const waiting = mine.filter((r) => LIVE.has(r.status));
  const recent = mine.filter((r) => !LIVE.has(r.status)).slice(0, 5);
  const rule = (r: LimitRow) =>
    t(r.side === 'buy' ? 'Limit row buy' : 'Limit row sell', {
      amount: plain(r.amount),
      from: r.fromAsset,
      to: r.toAsset,
      base: r.symbol.split('/')[0] ?? market.base,
      target: plain(r.targetRate),
    });

  return (
    <div className="lt-stack" data-testid="cvt-limit">
      <div className="lt-stack">
        <div className="lt-stack" data-testid="limit-from-field">
          <span className="lt-hint">{t('From')}</span>
          <div className="lt-toolbar">
            <span className="lt-toolbar">
              <AssetIcon asset={from} size="md" />
              <span>{from}</span>
            </span>
            <div className="lt-field">
              <DecimalInput
                aria-label={t('Amount to convert')}
                value={amount}
                onValueChange={setAmount}
                precision={side === 'buy' ? 6 : 8}
                placeholder="0"
              />
            </div>
          </div>
          <div className="lt-toolbar">
            <span className="lt-hint">
              {available === null
                ? t('Available loading')
                : t('Available {value}', { value: `${fmtAmount(available, { places: 8, round: 'down' })} ${from}` })}
            </span>
          </div>
        </div>
        <div className="lt-stack" data-testid="limit-target-field">
          <span className="lt-hint">{t('Target rate')}</span>
          <div className="lt-toolbar">
            <span className="lt-toolbar">
              <AssetIcon asset={market.quote} size="md" />
              <span>{market.quote}</span>
            </span>
            <div className="lt-field">
              <DecimalInput aria-label={t('Target rate')} value={target} onValueChange={setTarget} precision={18} placeholder="0" />
            </div>
          </div>
          <div className="lt-toolbar">
            <span className="lt-hint">{t('Target rate hint', { base: market.base, quote: market.quote })}</span>
            {price ? <span className="lt-hint">{t('Now about', { price: plain(price), quote: market.quote })}</span> : null}
          </div>
        </div>
      </div>

      {short ? (
        <div className="lt-refusal" data-refusal="refused" role="alert">
          <p className="lt-refusal-body">{refusalCopy('ledger.insufficient_funds', { asset: from, available: available ?? '' }).title}.</p>
          <a className="lt-link" href={`/uc/recharge?asset=${encodeURIComponent(from)}`}>
            {t('Deposit {asset}', { asset: from })}
          </a>
        </div>
      ) : null}
      {message ? (
        <p className="lt-callout" role="status" data-testid="limit-message">
          {message}
        </p>
      ) : null}

      <Button tone="primary" size="lg" block disabled={!ready} aria-busy={placing || undefined} onClick={() => void place()}>
        {placing ? t('Placing') : (dec(target) ?? 0n) > 0n ? t('Place limit convert') : t('Enter a target')}
      </Button>

      <section className="lt-stack" aria-label={t('Waiting limit converts')} data-testid="limit-waiting">
        <h3>{t('Waiting limit converts')}</h3>
        {unread ? (
          <p className="lt-refusal" role="alert">
            {t('Limit unread')}
          </p>
        ) : null}
        {rows !== null && waiting.length === 0 ? <p className="lt-hint">{t('Limit none')}</p> : null}
        <ul className="lt-list">
          {waiting.map((r) => (
            <li key={r.id} className="lt-toolbar" data-testid="limit-row">
              <span>{rule(r)}</span>
              {r.status === 'waiting' ? (
                <Button tone="quiet" size="sm" onClick={() => void cancel(r.id)}>
                  {t('Cancel limit')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      {recent.length > 0 ? (
        <section className="lt-stack" aria-label={t('Recent limit converts')}>
          <h3>{t('Recent limit converts')}</h3>
          <ul className="lt-list">
            {recent.map((r) => (
              <li key={r.id}>
                <span>{rule(r)}</span>{' '}
                <span className="lt-hint">
                  {r.status === 'filled' && r.paid && r.received
                    ? t('Limit filled', { paid: plain(r.paid), from: r.fromAsset, received: plain(r.received), to: r.toAsset })
                    : r.status === 'cancelled'
                      ? t('Limit cancelled', { asset: r.fromAsset })
                      : t('Limit ended', { asset: r.fromAsset })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
