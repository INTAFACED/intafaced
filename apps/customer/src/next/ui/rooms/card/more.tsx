/** The cards beside the everyday one: a single-use card pays one purchase and is over. Every amount and every state is the network's. */
import { useCallback, useEffect, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { clockTime, dayHeading } from '../../../../shared/time.ts';
import type { CardPart, HeldCard, HeldCards, MoreCards } from '../../../plug/rooms/card.ts';
import { cash } from '../../columns/kit.tsx';
import { useNumber } from '../../columns/number.ts';
import { Small } from './metal.tsx';
import { goodMost } from './parts.tsx';

const newSlot = (): string => `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
const isOpen = (card: HeldCard): boolean => card.state === 'making' || card.state === 'ready' || card.state === 'ending';
/** The purchase that is on its way right now. One that never got there leaves the card free again. */
const payingOf = (card: HeldCard) => card.purchases.find((one) => !['paid', 'missed', 'returned'].includes(one.state));
const moves = (card: HeldCard): boolean =>
  card.state === 'making' || card.state === 'ending' || (card.state === 'ready' && !!payingOf(card));

function saysOf(card: HeldCard): string {
  const paid = card.purchases.find((one) => one.state === 'paid'),
    paying = payingOf(card);
  switch (card.state) {
    case 'making':
      return 'Creating';
    case 'ready':
      return paying ? `Paying ${paying.payee}` : `One purchase, up to ${cash(card.limit)}`;
    case 'used':
      return paid ? `Used · ${paid.payee}` : 'Used';
    case 'ending':
      return 'Ending';
    case 'ended':
      return 'Ended';
    case 'missed':
      return 'Not created';
  }
}

/** What is on the network now, read again while something is on its way, and after the person did something. */
function useMore(cards: MoreCards) {
  const [view, show] = useState<HeldCards | null>(null),
    [bad, say] = useState(''),
    [busy, set] = useState<string | null>(null),
    [n, again] = useState(0);
  useEffect(() => {
    let gone = false,
      next: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      let wait = 15_000;
      try {
        const now = await cards.read();
        if (gone) return;
        show(now);
        say((was) => (was.startsWith('Can’t read') ? '' : was));
        if (now.cards.some(moves)) wait = 1500;
      } catch {
        if (gone) return;
        wait = 4000;
        say('Can’t read these cards right now. Checking again.');
      }
      next = setTimeout(() => void read(), wait);
    };
    if (!busy) void read();
    return () => {
      gone = true;
      clearTimeout(next);
    };
  }, [cards, busy, n]);
  const run = useCallback(async (what: string, work: () => Promise<HeldCards>): Promise<boolean> => {
    set(what);
    say('');
    try {
      show(await work());
      return true;
    } catch (e) {
      say(e instanceof Error ? e.message : 'Check your cards before trying again.');
      return false;
    } finally {
      set(null);
      again((x) => x + 1);
    }
  }, []);
  return { view, bad, busy, run };
}

export function More({
  engine,
  Pane,
}: {
  engine: CardPart;
  Pane: ComponentType<{ className: string; label: string; children: ReactNode }>;
}): JSX.Element | null {
  return engine.moreCards ? <Yours engine={engine} cards={engine.moreCards} Pane={Pane} /> : null;
}
function Yours({
  engine,
  cards,
  Pane,
}: {
  engine: CardPart;
  cards: MoreCards;
  Pane: ComponentType<{ className: string; label: string; children: ReactNode }>;
}): JSX.Element {
  const { view, bad, busy, run } = useMore(cards),
    [makes, make] = useState(false),
    [at, look] = useState<string | null>(null),
    all = view?.cards ?? [],
    open = all.filter(isOpen),
    over = all.filter((one) => !isOpen(one));
  const line = (one: HeldCard): JSX.Element => (
    <div key={one.id} className={at === one.id ? 'open' : undefined}>
      <button type="button" aria-expanded={at === one.id} onClick={() => look(at === one.id ? null : one.id)}>
        <Small engine={engine} cold={one.state !== 'ready'} />
        <span>
          <b translate="no">{one.name}</b>
          <small>{saysOf(one)}</small>
        </span>
        <i>{one.id.slice(-4).toUpperCase()}</i>
      </button>
      {at === one.id ? <Inside card={one} busy={busy} end={() => void run(one.id, () => cards.end(one.id))} /> : null}
    </div>
  );
  return (
    <Pane className="cd-more" label="More cards">
      <h2>More cards</h2>
      {makes ? (
        <Once
          busy={busy === 'once'}
          off={!!busy}
          make={async (card) => {
            if (await run('once', () => cards.once(card))) make(false);
          }}
          cancel={() => make(false)}
        />
      ) : (
        <button type="button" className="press" disabled={!view || !!busy} onClick={() => make(true)}>
          New single-use card
        </button>
      )}
      {bad ? (
        <p role="alert" className="rk-warn">
          {bad}
        </p>
      ) : null}
      {!view ? (
        bad ? null : (
          <p role="status" className="rk-note">
            Reading your cards
          </p>
        )
      ) : all.length === 0 && !makes ? (
        <p className="rk-note">A single-use card pays one purchase from your wallet, up to the amount you set. Then it’s over.</p>
      ) : null}
      {open.length ? (
        <div className="cd-pile" role="group" aria-label="Single-use cards">
          {open.map(line)}
        </div>
      ) : null}
      {over.length ? (
        <>
          <h3>Closed cards</h3>
          <div className="cd-pile" role="group" aria-label="Closed cards">
            {over.map(line)}
          </div>
        </>
      ) : null}
    </Pane>
  );
}

const DID: Partial<Record<HeldCard['purchases'][number]['state'], string>> = { paid: 'Paid', missed: 'Not paid', returned: 'Returned' };
function Inside({ card, busy, end }: { card: HeldCard; busy: string | null; end(): void }): JSX.Element {
  const [sure, ask] = useState(false);
  return (
    <div className="cd-in">
      <dl>
        <div>
          <dt>Limit</dt>
          <dd>{cash(card.limit)}</dd>
        </div>
        {card.purchases.map((one) => (
          <div key={one.id}>
            <dt>
              {one.payee}
              <small>
                {DID[one.state] ?? 'Paying'} · {dayHeading(one.at)} {clockTime(one.at)}
              </small>
            </dt>
            <dd>{cash(one.amount)}</dd>
          </div>
        ))}
      </dl>
      {card.state === 'making' || card.state === 'ready' ? (
        <button type="button" className={sure ? 'cd-act on' : 'cd-act'} disabled={!!busy} onClick={() => (sure ? end() : ask(true))}>
          {busy === card.id ? 'Ending card' : sure ? 'End for good' : 'End card'}
        </button>
      ) : null}
    </div>
  );
}

function Once({
  busy,
  off,
  make,
  cancel,
}: {
  busy: boolean;
  off: boolean;
  make(card: { slot: string; name: string; limit: string }): Promise<void>;
  cancel(): void;
}): JSX.Element {
  const [slot] = useState(newSlot),
    [name, call] = useState(''),
    [limit, set] = useState(''),
    typed = useNumber(limit, set, { group: true }),
    ok = !!name.trim() && goodMost(limit);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ok && !off) void make({ slot, name: name.trim(), limit });
      }}
    >
      <label className="rk-field">
        <span>Card name</span>
        <input
          aria-label="Card name"
          autoComplete="off"
          maxLength={40}
          placeholder="Concert tickets"
          disabled={busy}
          value={name}
          onChange={(e) => call(e.target.value)}
        />
      </label>
      <label className="rk-field">
        <span>Maximum · $</span>
        <input
          aria-label="Maximum"
          inputMode="decimal"
          autoComplete="off"
          disabled={busy}
          value={typed.value}
          onChange={typed.onChange}
          onBlur={typed.left}
        />
      </label>
      <p className="rk-note">Pays one purchase from your wallet, then it’s over.</p>
      <button type="submit" className="press" disabled={!ok || off}>
        {busy ? 'Creating card' : 'Create single-use card'}
      </button>
      <button type="button" className="m-copy" disabled={busy} onClick={cancel}>
        Cancel
      </button>
    </form>
  );
}
