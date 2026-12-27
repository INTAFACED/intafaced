/** The one glass under the thumb: it asks for somebody's own trades, holds an order until they press, and says what became of it. */
import { useEffect, useRef, useState, type JSX } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { briefOf, isDone, receiptOf, type Figures } from '../../../base/brief.ts';
import { takeReview } from '../../../base/warm-review.ts';
import type { Draft, Market, OwnWallet, Position, Reviewed } from '../../../plug.ts';
import type { CopyNow } from '../../../plug/copy.ts';
import type { Asset } from '../../../plug/markets.ts';
import { Sign, cash, many, plain, priced, usePlug } from '../../columns/kit.tsx';
import { short } from '../../columns/outcome.ts';
import { Anew, GOING, draftTitle, sendReviewed, useFigures, useReview, useWatchBook, type Going } from '../../columns/sure.tsx';
import { makes } from '../cents.ts';
import { afterLift, useOpens } from '../opens.ts';
import { tick } from '../touch.ts';
import { OrderCard } from './card.tsx';

const base = (market: string): string => market.split(':').pop()!.split('-')[0]!;
export const FIGURES: Figures = { base, cash, makes, price: (v, m) => priced(m ?? null, v), units: (v) => many(v, 8) };
const ADDRESS = /^0x[0-9a-f]{40}$/i,
  /** What may still become an address stays in the line. */ BEGINS = /^0?x?[0-9a-f]*$/i,
  SLOW_MS = 5000;

/** "Show my trades". Its button asks their wallet for the address, or takes one that is pasted. Nothing is signed. Other words go on in the search. */
export function AskLine({
  read,
  arrived,
  drop,
  shut,
  find,
}: {
  read(address: string): Promise<CopyNow | null> | undefined;
  /** Whether their trades are on the page already: the line leaves then too, and that is no "no". */ arrived(): boolean;
  /** Leaves an account that was read after they said no to waiting for it. */ drop(): void;
  shut(): void;
  find(text: string): void;
}): JSX.Element {
  const plug = usePlug(),
    [pastes, paste] = useState(false),
    [typed, type] = useState(''),
    [asks, ask] = useState<string | null>(null),
    [reads, reading] = useState<string | null>(null),
    [said, say] = useState<string | null>(null),
    field = useRef<HTMLInputElement>(null),
    here = useRef<'here' | 'arrived' | 'left'>('here'),
    asks_ = useRef(arrived);
  asks_.current = arrived;
  useEffect(() => {
    here.current = 'here';
    return () => void (here.current = asks_.current() ? 'arrived' : 'left');
  }, []);
  const text = typed.trim(),
    waits = !!asks || !!reads;
  async function look(address: string): Promise<void> {
    field.current?.blur();
    reading(address);
    // The exchange answers a third look within a minute much later. What they have here goes on meanwhile, and they can say no.
    const late = setTimeout(() => here.current === 'here' && say('Hyperliquid is slow to answer. Still reading…'), SLOW_MS),
      next = await read(address)?.catch(() => null);
    clearTimeout(late);
    if (here.current === 'left' && next?.at === 'read') drop();
    if (here.current !== 'here') return;
    reading(null);
    if (next?.at === 'read') return shut();
    say(next?.at === 'failed' ? next.words : 'That account can’t be read right now.');
  }
  async function fromWallet(wallet: OwnWallet): Promise<void> {
    ask(wallet.name);
    const address = await wallet.address().catch(() => null);
    if (here.current !== 'here') return;
    ask(null);
    if (address) return look(address);
    paste(true);
    say('No address came. Paste yours instead.');
  }
  const toField = (): void => {
    // In the press itself, or the phone brings no keyboard.
    flushSync(() => paste(true));
    field.current?.focus();
  };
  const go = (): void => {
    if (waits) return;
    say(null);
    if (ADDRESS.test(text)) return void look(text);
    if (text) return say('A public address starts with 0x and has 42 characters.');
    const wallet = pastes ? undefined : plug.ownWallets?.()[0];
    if (wallet) void fromWallet(wallet);
    else toField();
  };
  return (
    <form
      className="h-glass come"
      aria-label="Your trades"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}
    >
      <div className="h-says">
        <Sign of="find" />
        <span>
          <input
            ref={field}
            value={typed}
            aria-label={pastes ? 'Your public Hyperliquid address' : 'Show my trades, or type what to do'}
            placeholder={pastes ? 'Paste your address' : 'Show my trades'}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            readOnly={waits}
            onChange={(e) => {
              const next = e.target.value;
              say(null);
              if (next.trim() && !BEGINS.test(next.trim())) {
                shut();
                find(next);
              } else type(next);
            }}
          />
          <small role="status" className={said && !reads ? 'warn' : ''}>
            {asks
              ? `Say yes in ${asks}. It only gives your address.`
              : reads && !said
                ? `Reading ${short(reads)} on Hyperliquid`
                : (said ?? (pastes ? 'Only the public address. Nothing to sign.' : 'Public Hyperliquid account · Nothing to sign'))}
          </small>
        </span>
      </div>
      <div className="h-does">
        <button type="button" className="quiet" onClick={shut}>
          Dismiss
        </button>
        <button type="submit" disabled={waits}>
          {reads ? 'Reading…' : 'Open'}
        </button>
      </div>
    </form>
  );
}

export type Lines = readonly [title: string, says: string];
interface Ask {
  a: Asset;
  m: Market | null;
  p: Position | null;
  draft: Draft;
  at: number;
  /** Where the glass lies: under the thumb, apart from the page that scrolls. */ foot: HTMLElement | null;
  cancel(): void;
  done(lines: Lines): void;
}
/** The review of an order in the place of the page's own presses, its figures on the page. It is the engine's one review, and one press sends it, once. */
export const OrderHere = (p: Ask): JSX.Element => (
  <Anew>
    <Order {...p} />
  </Anew>
);
function Order({ a, m, p, draft, at, foot, cancel, done }: Ask): JSX.Element {
  const plug = usePlug(),
    open = useOpens(),
    [state, put] = useState<Going>('read'),
    sent = useRef<string | null>(null),
    market = 'market' in draft && draft.market ? draft.market : null,
    // The button sleeps a moment: a second tap on what opened this must never send it.
    { r, old, no, waits, awake, retired, step } = useReview<Draft, Reviewed>(
      draft,
      (d) => takeReview(plug, d) ?? plug.review(d),
      state !== 'read',
    ),
    v = useFigures(draft, { r, no, step, retired });
  useWatchBook(market);
  const said = v ? briefOf(draft, v, m ?? undefined, p, FIGURES) : null,
    problem = v?.problems.find((x) => x.weight === 'stops') ?? v?.problems[0],
    title = said?.title ?? draftTitle(draft, a.symbol, false, base),
    go = (): void => {
      if (!r || !awake || state !== 'read' || sent.current === r.id) return;
      sent.current = r.id;
      put('checking');
      tick(9);
      sendReviewed(
        plug,
        r,
        market,
        undefined,
        title,
        () => put('sending'),
        (out, words, d, times) => {
          put('sent');
          // What two lines can say is said here. Everything else has its whole receipt.
          if (out.result === 'accepted' && isDone(d, r.preview, out)) done(receiptOf(d, r.preview, out, FIGURES, m ?? undefined));
          else {
            cancel();
            afterLift(() => open({ k: 'done', draft: d, out, words, ...times }, at));
          }
        },
      );
    };
  const glass = (
    <section className="h-glass" aria-label="Your order" aria-live="polite">
      <div className="h-says">
        <Sign of={draft.do === 'protect' ? 'check' : 'between'} />
        <span>
          <b>{title}</b>
          <small className={no || problem ? 'warn' : ''}>
            {no ? plain(no) : problem ? plain(problem.words) : r?.changed?.length ? plain(r.changed[0]!) : old || !said ? waits : said.says}
          </small>
        </span>
      </div>
      <div className="h-does">
        <button type="button" className="quiet" disabled={state !== 'read'} onClick={cancel}>
          Cancel
        </button>
        {no && step ? (
          <button type="button" onClick={() => void step.start()}>
            {step.words}
          </button>
        ) : (
          <button type="button" disabled={!r || !awake || state !== 'read'} onClick={go}>
            {state === 'read' ? (said?.press ?? 'Place order') : GOING[state]}
          </button>
        )}
      </div>
    </section>
  );
  return (
    <>
      <OrderCard a={a} m={m} p={p} draft={draft} v={v} />
      {foot ? createPortal(glass, foot) : null}
    </>
  );
}

/** Long enough to read two lines. A second tap on "Place order" lands on nothing: no other button stands there meanwhile. */
const STAYS_MS = 2600,
  BLIND_MS = 600;
export function Receipt({ of: [title, says], shut }: { of: Lines; shut(): void }): JSX.Element {
  const [born] = useState(() => performance.now()),
    last = useRef(shut);
  last.current = shut;
  useEffect(() => {
    const t = setTimeout(() => last.current(), STAYS_MS);
    return () => clearTimeout(t);
  }, []);
  return (
    <section
      className="h-glass h-receipt"
      role="status"
      onClick={() => {
        if (performance.now() - born > BLIND_MS) shut();
      }}
    >
      <div className="h-says">
        <Sign of="check" />
        <span>
          <b>{title}</b>
          <small>{says}</small>
        </span>
      </div>
    </section>
  );
}
