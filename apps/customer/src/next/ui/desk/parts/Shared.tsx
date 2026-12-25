import { useMemo, useRef, useState, type ReactNode } from 'react';
import { cmp, div, round, sub, toStep } from '../../../base/dec';
import { dollars } from '../../../base/dollars';
import type { Dec, Draft, Live, Market, MarketId, Plug, Position, Refused, Side } from '../../../plug';
import { useMeant } from '../../columns/meant.ts';
import { base, makes, Pair, pct, price, stamp, tone, units, useFeed, usePlug, useQuote, useShell, val } from '../core';
import { Field, Window } from '../look';
import { coverage } from '../protection';
import { stopPrice, valid } from './plan';
import './shared.css';
import { ENTER } from '../../../base/keys.ts';

/**
 * A trade somebody shared, as the app's engine reads it from the exchange's own record (`plug/shared.ts` there; this is the part the desk uses).
 * The practice engine beside this desk has no such record, so there the example further down stands in.
 */
interface OnRecord {
  market: MarketId;
  side: Side;
  onRecord: boolean;
  openedAt: number | null;
  closedAt: number | null;
  size: Dec | null;
  entry: Dec;
  exit: Dec | null;
  result: Dec | null;
  afterFees: boolean;
  since: { added: Dec | null; closed: Dec | null; at: number } | null;
  stop: { price: Dec; part: { covers: Dec; of: Dec } | null; late: boolean } | null;
  target: Dec | null;
  gotOut: boolean;
  taking: { is: 'open'; worst: Dec | null; needsStop: boolean } | { is: 'no'; words: string; own?: true };
}
interface TakeHow {
  risk: Dec;
  stop?: Dec;
}
interface SharedRecord {
  came: Live<string | null>;
  forget(): void;
  link(of: { market: MarketId; side: Side; openedAt: number | null; closedAt: number | null }): Live<string | null>;
  trade(link: string): Live<OnRecord>;
  draft(link: string, how: TakeHow): Draft | Refused;
  take(link: string, how: TakeHow): Promise<Draft | Refused>;
}
export const recordOf = (p: Plug & { shared?: SharedRecord | undefined }) => p.shared;
/** The link this page was opened with, until its trade is closed or taken. */
const NOTHING = { is: 'known', value: null, at: 0 } as const,
  NO_LINK: Live<string | null> = { read: () => NOTHING, watch: () => () => {} };
export const useCame = () => val(useFeed(recordOf(usePlug())?.came ?? NO_LINK)) ?? null;

/** The window of a link: the entry, what the link gives away, and the link to copy. */
function LinkWindow({ r, url, warn, none }: { r: Position; url: string | null; warn: ReactNode; none?: string }) {
  const { popup } = useShell(),
    [copied, say] = useState(''),
    input = useRef<HTMLInputElement>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url!);
      say('Copied');
    } catch {
      input.current?.select();
      say('Select and copy the link');
    }
  }
  return (
    <Window kind="review" title={'Share ' + base(r.market) + ' ' + r.side} close={() => popup(null)}>
      <Pair name="Entry">
        {units(r.size)} {base(r.market)} at {price(r.entry)}
      </Pair>
      {warn}
      {url ? (
        <div className="field">
          <input ref={input} aria-label="Trade link" value={url} readOnly onFocus={(e) => e.target.select()} />
        </div>
      ) : (
        <p role="status">{none}</p>
      )}
      <div className="confirmFoot">
        <button className="minor" disabled={!url} onClick={() => popup({ trade: url! })}>
          Look at it
        </button>
        <button className="primary" disabled={!url} onClick={copy}>
          {copied || 'Copy link'}
        </button>
      </div>
    </Window>
  );
}
function OwnLink({ r, rec }: { r: Position; rec: SharedRecord }) {
  const { market, side, openedAt } = r,
    play = usePlug().mode === 'practice',
    link = useFeed(useMemo(() => rec.link({ market, side, openedAt: openedAt ?? null, closedAt: null }), [rec, market, side, openedAt]));
  return (
    <LinkWindow
      r={r}
      url={val(link) ?? null}
      warn={
        // A play-money account isn't public: its link holds a code of our server's, which shows this trade and no other.
        play ? (
          <small>Anyone with this link sees this one trade and nothing else of your account.</small>
        ) : (
          <p className="warn">Anyone with this link can look up your whole public account.</p>
        )
      }
      none={
        link.is === 'loading'
          ? 'Reading your trade from the exchange’s record…'
          : link.is === 'unknown'
            ? link.why
            : 'This trade can’t be shared: its opening isn’t in your record.'
      }
    />
  );
}
/** Somebody's trade from the exchange's record, and the order it would be for you. */
function Theirs({ link, rec }: { link: string; rec: SharedRecord }) {
  const { popup } = useShell(),
    feed = useFeed(useMemo(() => rec.trade(link), [rec, link])),
    t = val(feed),
    m = val(useFeed(usePlug().markets))?.find((x) => x.id === t?.market);
  return (
    <Window
      kind="review"
      title="Shared trade"
      close={() => {
        rec.forget();
        popup(null);
      }}
    >
      {t && m ? (
        <TakeTheirs t={t} m={m} link={link} rec={rec} />
      ) : (
        <p role="status">
          {feed.is === 'unknown' ? feed.why : t ? 'Its market isn’t traded here.' : 'Reading this trade from the exchange’s record…'}
        </p>
      )}
    </Window>
  );
}
function TakeTheirs({ t, m, link, rec }: { t: OnRecord; m: Market; link: string; rec: SharedRecord }) {
  const p = usePlug(),
    now = val(useQuote(m.id))?.mark,
    { review } = useShell(),
    equity = val(useFeed(p.account))?.equity;
  const [typed, set] = useState<string | null>(null),
    [stop, move] = useState(''),
    [said, say] = useState(''),
    [busy, wait] = useState(false);
  // Closing this window forgets the link, so a step that is missing, such as opening the wallet, is taken from here.
  const step = val(useFeed(p.who))?.next,
    go = useMeant(step?.words ?? '', false, () => void step?.start());
  useFeed(p.positions);
  const { side, taking } = t,
    risk = typed ?? (equity ? round(div(equity, '100', 'floor'), 0, 'floor') : ''),
    own = taking.is === 'open' && taking.needsStop;
  const change = now ? div(side === 'long' ? sub(now, t.entry) : sub(t.entry, now), t.entry, 'half-up') : null;
  const how: TakeHow = { risk, ...(own ? { stop } : {}) },
    asked = !valid(risk) ? 'Enter what you can lose' : own && !valid(stop) ? 'Choose a stop' : null;
  const d = taking.is === 'no' || asked ? null : rec.draft(link, how),
    v = d && !('refused' in d) ? p.preview(d) : null;
  const problem =
    taking.is === 'no' ? taking.words : (asked ?? (d && 'refused' in d ? d.words : v?.problems.find((x) => x.weight === 'stops')?.words));
  // The figures here are from a moment ago. Before the review their trade, the price and your own positions are read again.
  async function take() {
    if (step || problem || busy) return;
    wait(true);
    say('');
    const answer = await rec.take(link, how).catch(() => null);
    wait(false);
    if (!answer || 'refused' in answer) {
      say(answer?.words ?? 'Their record couldn’t be read again, so there is nothing to review. Try again.');
      return;
    }
    rec.forget();
    review(answer);
  }
  return (
    <>
      <div className="spread">
        <b>
          {m.base} · <span className={side === 'long' ? 'pos' : 'neg'}>{side === 'long' ? 'Long' : 'Short'}</span>
        </b>
        <small>{t.onRecord ? 'From the exchange’s record' : 'What the link says'}</small>
      </div>
      <div className="facts">
        <Pair name={t.openedAt === null ? 'Entry' : stamp(t.openedAt)}>
          {t.size === null ? null : `${units(t.size)} ${m.base} at `}
          {price(t.entry, m)}
        </Pair>
        {t.closedAt !== null && (
          <Pair name={'Closed ' + stamp(t.closedAt)}>
            {t.exit ? 'at ' + price(t.exit, m) + ' ' : ''}
            <span className={tone(t.result, 'percent')}>{pct(t.result)}</span>
            {t.result !== null && <small>{t.afterFees ? ' after fees' : ' before fees'}</small>}
          </Pair>
        )}
        <Pair name="Stop / target">
          {t.stop ? price(t.stop.price, m) : 'None shown'} / {t.target ? price(t.target, m) : 'None shown'}
        </Pair>
        {t.since && (
          <Pair name={'Since ' + stamp(t.since.at)}>
            {[t.since.added && units(t.since.added) + ' added', t.since.closed && units(t.since.closed) + ' closed']
              .filter(Boolean)
              .join(' · ')}
          </Pair>
        )}
        {t.closedAt === null && (
          <Pair name="Now · trade since entry">
            {price(now, m)} <span className={tone(change, 'percent')}>{pct(change)}</span>
          </Pair>
        )}
      </div>
      {t.stop?.part && (
        <p className="warn">
          Their stop covers only {units(t.stop.part.covers)} of {units(t.stop.part.of)} {m.base}.
        </p>
      )}
      {t.stop?.late && <p className="warn">Their position would be closed by force before it reaches that stop.</p>}
      {taking.is === 'no' ? (
        <>
          <p className="warn">{dollars(taking.words)}</p>
          {step && !taking.own && (
            <div className="orderAction">
              <button key={step.words} type="button" className={'cta ' + side} {...go}>
                {step.words}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="spread">
            <b>Your trade</b>
            <small>
              {taking.worst ? 'At market, ' + (side === 'long' ? 'at most ' : 'at least ') + price(taking.worst, m) : 'At market'}
            </small>
          </div>
          <form
            className="orderForm sharedOrder"
            data-open={!!typed || undefined}
            onSubmit={(e) => {
              e.preventDefault();
              void take();
            }}
          >
            <Field
              label="Risk"
              value={risk}
              step="1"
              change={(x) => {
                set(x);
                say('');
              }}
              unit="USDC"
            />
            {own && (
              <Field
                label="Stop price"
                value={stop}
                change={(x) => {
                  move(x);
                  say('');
                }}
                step={m.priceStep(valid(stop) ? stop : t.entry)}
                unit={m.quote}
              />
            )}
            <div className="facts">
              <Pair name="Order size">{v?.size ? units(v.size) + ' ' + m.base : '—'}</Pair>
              <Pair name="At stop · after fees">
                <span className={tone(v?.ifStop)}>{v ? makes(v.ifStop) : '—'}</span>
              </Pair>
            </div>
            {said || problem ? (
              <p role="status" className="warn">
                {dollars(said || problem || '')}
              </p>
            ) : null}
            <div className="orderAction">
              {step ? (
                <button key={step.words} type="button" className={'cta ' + side} {...go}>
                  {step.words}
                </button>
              ) : (
                <button
                  type="submit"
                  className={'cta ' + side}
                  disabled={!!problem || !v?.size || busy}
                  ref={go.ref}
                  onPointerDown={go.onPointerDown}
                  onKeyDown={go.onKeyDown}
                >
                  {busy ? (
                    'Reading their trade again…'
                  ) : (
                    <>
                      <span>
                        Review · <span className="direction">{side}</span> {m.base}
                      </span>{' '}
                      <kbd>{ENTER}</kbd>
                    </>
                  )}
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </>
  );
}

// Offline example. The practice account stands in for a public exchange
// record. In production the link would identify a record fetched by ID.
// No account identifier, signing data, or instructions to trade in this link.
function record(r: Position) {
  return [r.market, r.side, r.size, r.entry, r.openedAt ?? '', coverage(r).trigger ?? '', coverage(r, 'target').trigger ?? '', r.mark].join(
    ',',
  );
}
function address() {
  try {
    return new URL(window.parent.location.href);
  } catch {
    return new URL(location.href);
  }
}
export function sharedAtStart() {
  const raw = address().searchParams.get('trade');
  return raw ? { trade: raw } : null;
}
function unpack(raw: string) {
  const [id, side, size, entry, at, stop, target, mark] = raw.split(',');
  const amount = (x?: string) => !!x && x.length < 30 && valid(x);
  if (
    !id ||
    id.length > 80 ||
    (side !== 'long' && side !== 'short') ||
    !size ||
    !entry ||
    !mark ||
    !amount(size) ||
    !amount(entry) ||
    !amount(mark) ||
    (!!at && !/^\d{13}$/.test(at)) ||
    (!!stop && !amount(stop)) ||
    (!!target && !amount(target))
  )
    return null;
  return { id, side: side as Side, size, entry, at: at ? Number(at) : null, stop, target, mark };
}
export function Share({ row: r }: { row: Position }) {
  const rec = recordOf(usePlug());
  if (rec) return <OwnLink r={r} rec={rec} />;
  const url = address();
  url.search = '';
  url.searchParams.set('trade', record(r));
  url.hash = 'desk/1';
  return <LinkWindow r={r} url={url.href} warn={<small>The link holds this trade and nothing else about you.</small>} />;
}
export function SharedTrade({ raw }: { raw: string }) {
  const rec = recordOf(usePlug());
  return rec ? <Theirs link={raw} rec={rec} /> : <Example raw={raw} />;
}
function Example({ raw }: { raw: string }) {
  const p = usePlug(),
    { popup } = useShell(),
    trade = unpack(raw),
    markets = useFeed(p.markets);
  const m = val(markets)?.find((x) => x.id === trade?.id && x.kind === 'perp');
  return (
    <Window kind="review" title="Shared trade" close={() => popup(null)}>
      {trade && m && p.mode === 'practice' ? (
        <Take t={trade} m={m} />
      ) : (
        <p>{markets.is === 'loading' ? 'Loading market…' : 'This trade can’t be opened here.'}</p>
      )}
    </Window>
  );
}
function Take({ t, m }: { t: NonNullable<ReturnType<typeof unpack>>; m: Market }) {
  const p = usePlug(),
    q = useQuote(m.id),
    { review } = useShell(),
    ps = useFeed(p.positions),
    a = useFeed(p.account);
  const own = val(ps)?.find((x) => x.market === m.id),
    now = val(q)?.mark;
  const equity = val(a)?.equity,
    [typed, set] = useState<string | null>(null),
    risk = typed ?? (equity ? round(div(equity, '100', 'floor'), 0, 'floor') : ''),
    [stop, move] = useState(t.stop || ''),
    [target, aim] = useState(t.target || '');
  const side = t.side,
    change = now ? div(t.side === 'long' ? sub(now, t.entry) : sub(t.entry, now), t.entry, 'half-up') : null;
  const step = (v: string) => m.priceStep(valid(v) ? v : t.mark);
  const issue =
    q.is !== 'known' || ps.is !== 'known' || a.is !== 'known'
      ? 'Waiting for prices and account'
      : !valid(risk)
        ? 'Enter what you can lose'
        : !valid(stop)
          ? 'Choose a stop'
          : !m.open
            ? 'Market closed'
            : target && !valid(target)
              ? 'Check target price'
              : [stop, target].some((v) => v && cmp(toStep(v, step(v), 'floor'), v) !== 0)
                ? 'Check the price step'
                : null;
  const d: Draft = {
    do: 'open',
    market: m.id,
    kind: 'market',
    side,
    size: { in: 'risk', amount: risk },
    stop,
    target: target || 'none',
    leverage: own?.leverage ?? String(Math.min(3, m.maxLeverage ?? 1)),
  };
  const v = issue ? null : p.preview(d),
    problem = issue ?? v?.problems.find((x) => x.weight === 'stops')?.words;
  const loss = v?.ownIfStop ?? v?.ifStop,
    blocked = !!problem || !v?.size || loss == null;
  // The button is off without a figure for the risk, so it says why.
  const missing =
    !problem && v?.size && loss == null
      ? own
        ? `You already hold ${m.base}, and what this adds at the stop isn’t known. Add it from the ticket.`
        : 'What this loses at the stop isn’t known right now.'
      : null;
  return (
    <>
      <div className="spread">
        <b>
          {m.base} · <span className={side === 'long' ? 'pos' : 'neg'}>{side === 'long' ? 'Long' : 'Short'}</span>
        </b>
        <small>Example</small>
      </div>
      <div className="facts">
        <Pair name={t.at ? stamp(t.at) : 'Entry'}>
          {units(t.size)} {m.base} at {price(t.entry, m)}
        </Pair>
        <Pair name="Stop / target">
          {t.stop ? price(t.stop, m) : 'None'} / {t.target ? price(t.target, m) : 'None'}
        </Pair>
        <Pair name="Mark at share">{price(t.mark, m)}</Pair>
        <Pair name="Now · trade since entry">
          {price(now, m)} <span className={tone(change, 'percent')}>{pct(change)}</span>
        </Pair>
      </div>
      <div className="spread">
        <b>Your trade</b>
        <small>{own ? units(own.size) + ' ' + m.base + ' ' + own.side + ' open' : 'At market'}</small>
      </div>
      <form
        className="orderForm sharedOrder"
        data-open={!!typed || undefined}
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) review(d);
        }}
      >
        <Field label="Risk" value={risk} step="1" change={set} unit="USDC" />
        <Field label="Stop price" value={stop} change={move} step={step(stop)} unit={m.quote}>
          {!stop && now && (
            <button type="button" onClick={() => move(stopPrice(m, now, side))}>
              2%
            </button>
          )}
        </Field>
        <Field label="Target price" value={target} change={aim} step={step(target)} unit={m.quote} />
        <div className="facts">
          <Pair name="Order size">{v?.size ? units(v.size) + ' ' + m.base : '—'}</Pair>
          <Pair name="At stop · after fees">
            <span className={tone(loss)}>{makes(loss)}</span>
          </Pair>
          {v?.ownIfStop != null && <Pair name="Whole position at stop">{makes(v.ifStop)}</Pair>}
        </div>
        {problem || missing ? (
          <p className="warn">{dollars(problem ?? missing ?? '')}</p>
        ) : v?.effect === 'turns' ? (
          <p className="warn">This reverses your position.</p>
        ) : null}
        <div className="orderAction">
          <button type="submit" className={'cta ' + side} disabled={blocked}>
            <span>
              Review · {v?.effect === 'adds' ? 'add to ' : ''}
              <span className="direction">{side}</span> {m.base}
            </span>{' '}
            <kbd>{ENTER}</kbd>
          </button>
        </div>
      </form>
    </>
  );
}
