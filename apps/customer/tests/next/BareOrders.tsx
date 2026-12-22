import { useState, useSyncExternalStore } from 'react';
import type { Engine } from '../../src/next/live/engine';
import type { Draft, Live, Outcome, Refused, Reviewed } from '../../src/next/plug';

const useLive = <T,>(live: Live<T>) => useSyncExternalStore(live.watch, live.read);

type Answer = { readonly draft: Draft; readonly reviewed: Reviewed | null; readonly said: string; readonly outcome: Outcome | null };

const outcomeWords = (o: Outcome): string =>
  o.result === 'accepted'
    ? `accepted: filled ${o.filled}${o.price ? ` at ${o.price}` : ''}, ${o.protected ? 'its stop stands' : 'no stop stands'}`
    : o.words;

/** Every action of the engine with nothing drawn around it. It proves the engine; no person is meant to trade here. */
export function BareOrders({ engine }: { engine: Engine }) {
  const { access, orders, wallet } = engine;
  const who = useLive(engine.who);
  const allowed = useLive(access.now);
  const found = useLive(wallet.now);
  const holds = useLive(orders.holds);
  const told = useLive(orders.told);
  useLive(orders.looks);
  const [form, setForm] = useState({
    market: 'ETH-PERP',
    side: 'long',
    kind: 'market',
    in: 'base',
    amount: '',
    price: '',
    stop: '',
    target: '',
  });
  const [moveTo, setMoveTo] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [said, setSaid] = useState('');
  const field = (name: keyof typeof form) => ({
    'aria-label': name,
    value: form[name],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [name]: event.target.value }),
  });
  const { market } = form;
  const draft: Draft = {
    do: 'open',
    market,
    side: form.side === 'long' ? 'long' : 'short',
    size: { in: form.in === 'quote' ? 'quote' : form.in === 'risk' ? 'risk' : 'base', amount: form.amount || '0' },
    kind: form.kind === 'limit' ? 'limit' : 'market',
    ...(form.kind === 'limit' ? { price: form.price } : {}),
    stop: form.stop || 'none',
    target: form.target || 'none',
  };
  const preview = orders.preview(draft);
  const seen = orders.seen(market);

  async function review(asked: Draft) {
    setAnswer({ draft: asked, reviewed: null, said: 'reviewing', outcome: null });
    const made: Reviewed | Refused = await orders.review(asked);
    if ('refused' in made) setAnswer({ draft: asked, reviewed: null, said: `${made.words} [${made.refused}]`, outcome: null });
    else setAnswer({ draft: asked, reviewed: made, said: made.words, outcome: null });
  }
  async function send(reviewed: Reviewed) {
    const outcome = await orders.send(reviewed);
    setAnswer((now) => (now?.reviewed === reviewed ? { ...now, outcome } : now));
  }

  return (
    <div className="bare-orders">
      <p data-testid="who">{who.is === 'known' ? who.value.as : who.is}</p>
      <p data-testid="wallet">{found.is === 'known' ? (found.value.address ?? 'no wallet') : ''}</p>
      {found.is === 'known' && !found.value.address
        ? found.value.found.map((one) => (
            <button key={one.id} type="button" onClick={() => void wallet.connect(one.id)}>
              Connect {one.name}
            </button>
          ))
        : null}
      {allowed.is === 'known'
        ? allowed.value.missing.map((one) => (
            <p key={one.what}>
              {one.words}{' '}
              <button type="button" onClick={() => void access.allow(one.what).then((no) => setSaid(no ? no.words : ''))}>
                Allow {one.what}
              </button>
            </p>
          ))
        : null}
      <p data-testid="allowed">
        {allowed.is === 'known' && allowed.value.wallet
          ? `missing: ${allowed.value.missing.map((m) => m.what).join(' ') || 'nothing'}`
          : ''}
      </p>
      <p role="status">{said}</p>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void review(draft);
        }}
      >
        <input {...field('market')} />
        <select {...field('side')}>
          <option>long</option>
          <option>short</option>
        </select>
        <select {...field('kind')}>
          <option>market</option>
          <option>limit</option>
        </select>
        <input {...field('amount')} placeholder="size" />
        <select {...field('in')}>
          <option>base</option>
          <option>quote</option>
          <option>risk</option>
        </select>
        {form.kind === 'limit' ? <input {...field('price')} placeholder="price" /> : null}
        <input {...field('stop')} placeholder="stop, or empty for none" />
        <input {...field('target')} placeholder="target, or empty for none" />
        <button type="submit">Review</button>
      </form>
      <ul data-testid="problems">
        {preview.problems.map((one) => (
          <li key={one.words}>{one.words}</li>
        ))}
      </ul>
      <dl data-testid="preview">
        {(['size', 'value', 'margin', 'price', 'worst', 'fee', 'ifStop', 'ifTarget'] as const).map((name) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{preview[name] ?? 'not known'}</dd>
          </div>
        ))}
        <div>
          <dt>liquidation</dt>
          <dd>{preview.liquidation.after ?? 'not known'}</dd>
        </div>
      </dl>

      {answer ? (
        <section aria-label="review">
          <p data-testid="review-words">{answer.said}</p>
          {answer.reviewed ? (
            <button type="button" onClick={() => void send(answer.reviewed!)}>
              Send
            </button>
          ) : null}
          <p data-testid="outcome" data-result={answer.outcome?.result ?? ''}>
            {answer.outcome ? outcomeWords(answer.outcome) : ''}
          </p>
        </section>
      ) : null}
      <ul data-testid="holds">{holds.is === 'known' ? holds.value.map((one) => <li key={one.market}>{one.words}</li>) : null}</ul>
      <ul data-testid="told">{told.is === 'known' ? told.value.map((one) => <li key={one.at}>{one.words}</li>) : null}</ul>

      <ul data-testid="positions">
        {seen?.positions.map((p) => (
          <li key={p.symbol}>
            {p.symbol} {p.side} {p.size} at {p.entryPrice}
            <button type="button" onClick={() => void review({ do: 'close', market: p.symbol, share: '0.5', kind: 'market' })}>
              Close half
            </button>
            <button type="button" onClick={() => void review({ do: 'close', market: p.symbol, share: '1', kind: 'market' })}>
              Close all
            </button>
            <input aria-label="move stop to" value={moveTo} onChange={(event) => setMoveTo(event.target.value)} />
            <button type="button" onClick={() => void review({ do: 'protect', market: p.symbol, stop: moveTo, target: 'keep' })}>
              Move stop
            </button>
          </li>
        ))}
      </ul>
      <ul data-testid="orders">
        {seen?.orders.map((o) => (
          <li key={o.venueClientOrderId ?? o.venueOrderId}>
            {o.symbol} {o.side} {o.trigger ? `${o.trigger.role} ${o.trigger.price}` : `at ${o.price}`} {o.remaining} of {o.amount}
            <button type="button" onClick={() => void review({ do: 'cancel', orders: [o.venueClientOrderId ?? ''], market: o.symbol })}>
              Cancel
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
