import { useRef, useState } from 'react';
import { Icon, Key, TextField, Coin } from '@intafaced/ui/app';
import { refusalCopy, type MarketRow, num } from '../../../../data';
import type { LimitConvert as LimitRow, createToolApi } from '../../tool-api';
import { shownCode } from '../../../../shared/reference';
import { useKept } from '../../../../shared/kept';
import { useInterval } from '../../../../shared/outside';
import { useResource } from '../../../../shared/resource';
import { keyOf } from '../../../../shared/resource-key';
import { dec } from '../buy/trade-math';
import { typedDecimal } from '../kit-parts';
import { AmountEntry, PickRow, QuickKeys, SheetLine, SheetNotice } from '../sheet-parts';
import { convertCopy } from './copy';

type Tools = ReturnType<typeof createToolApi>;

const LIVE = new Set(['placing', 'waiting', 'triggered', 'cancelling']);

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

  const limits = useResource((signal) => tools.convertLimits(signal), keyOf(tools));
  const refresh = limits.reload;
  const rows: LimitRow[] | null = useKept(limits.resource.status === 'ready' ? limits.resource.data : null);
  const unread = useKept(limits.resource.status === 'loading' ? null : limits.resource)?.status === 'failed';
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
      setMessage(t('Limit held', { amount: num.exact(result.data.amount), asset: result.data.fromAsset }));
      refresh();
    } else if (result.reason === 'uncertain') {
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
                    {available === null ? t('Available loading') : t('Available {value}', { value: `${num.coin(available)} ${from}` })}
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

      <Key variant="lime" disabled={!ready} aria-busy={placing || undefined} onClick={() => void place()}>
        {placing ? t('Placing') : (dec(target) ?? 0n) > 0n ? t('Place limit convert') : t('Enter a target')}
      </Key>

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
