/** The cards beside the everyday one: a single-use card pays one purchase and is over, and a shared one is paid with by somebody else. Every amount and every state is the network's. */
import { useCallback, useEffect, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { clockTime, dayHeading } from '../../../../shared/time.ts';
import { moment } from '../../../base/moment.ts';
import type { CardAsk, CardPart, HeldCard, HeldCards, LentCard, MoreCards } from '../../../plug/rooms/card.ts';
import { cash } from '../../columns/figure.ts';
import { useAmount } from '../../columns/which-number.tsx';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { limitNo } from '../pay/pay-from.tsx';
import { Asks } from './asks.tsx';
import { Small } from './metal.tsx';
import { goodMost } from './parts.tsx';
import { Share } from './share.tsx';

export const newSlot = (): string =>
  `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
type Any = HeldCard | LentCard;
/** Whose it is, or who pays with it, from where they stand. Null: nobody else has to do with it. */
const otherOf = (card: Any): string | null => ('of' in card ? card.of : card.sharedWith);
const isOpen = (card: Any): boolean => card.state === 'making' || card.state === 'ready' || card.state === 'ending';
/** The purchase that is on its way right now. One that never got there leaves the card free again. */
const payingOf = (card: Any) => card.purchases.find((one) => !['paid', 'missed', 'returned'].includes(one.state));
const moves = (card: Any): boolean => card.state === 'making' || card.state === 'ending' || (card.state === 'ready' && !!payingOf(card));

function saysOf(card: Any): string {
  const paid = card.purchases.find((one) => one.state === 'paid'),
    paying = payingOf(card),
    other = otherOf(card);
  if (other !== null && card.state === 'ready')
    return paying ? `Paying ${paying.payee}` : `@${other} · ${card.left === null ? '–' : cash(card.left)} of ${cash(card.limit)} left`;
  if (other !== null && (card.state === 'ended' || card.state === 'missed'))
    return `@${other} · ${card.state === 'ended' ? 'Ended' : 'Not created'}`;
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
        if ([...now.cards, ...now.lent].some(moves)) wait = 1500;
        // Whoever shared a card is asked while somebody stands at a till.
        else if (now.cards.some((one) => one.sharedWith !== null && isOpen(one))) wait = 5000;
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
  shares = false,
}: {
  engine: CardPart;
  Pane: ComponentType<{ className: string; label: string; children: ReactNode }>;
  /** They came to share one, so its form is open from the start. */
  shares?: boolean;
}): JSX.Element | null {
  return engine.moreCards ? <Yours engine={engine} cards={engine.moreCards} Pane={Pane} shares={shares} /> : null;
}
function Yours({
  engine,
  cards,
  Pane,
  shares,
}: {
  engine: CardPart;
  cards: MoreCards;
  Pane: ComponentType<{ className: string; label: string; children: ReactNode }>;
  shares: boolean;
}): JSX.Element {
  const { view, bad: lost, busy, run } = useMore(cards),
    now = useKnown(usePlug().pay?.now),
    limitOf = (ask: CardAsk): string | null => (cards.signed(ask) ? null : limitNo(now, ask.amount)),
    // The ask says it already, where that is why a yes of theirs didn't go.
    bad = view?.asks.some((ask) => limitOf(ask) === lost) ? '' : lost,
    [makes, make] = useState<'once' | 'share' | null>(shares ? 'share' : null),
    [at, look] = useState<string | null>(null),
    all: readonly Any[] = view ? [...view.cards, ...view.lent] : [],
    open = all.filter(isOpen),
    single = open.filter((one) => otherOf(one) === null),
    given = open.filter((one) => !('of' in one) && one.sharedWith !== null),
    lent = open.filter((one) => 'of' in one),
    over = all.filter((one) => !isOpen(one));
  const line = (one: Any): JSX.Element => (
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
  const pile = (label: string, ones: readonly Any[], said = false): JSX.Element | null =>
    ones.length ? (
      <>
        {said ? <h3>{label}</h3> : null}
        <div className="cd-pile" role="group" aria-label={label}>
          {ones.map(line)}
        </div>
      </>
    ) : null;
  return (
    <Pane className="cd-more" label="More cards">
      <Asks all={view?.asks ?? []} busy={busy} over={limitOf} answer={(ask, yes) => void run(ask.id, () => cards.answer(ask, yes))} />
      <h2>More cards</h2>
      {makes === 'once' ? (
        <Once
          busy={busy === 'once'}
          off={!!busy}
          make={async (card) => {
            if (await run('once', () => cards.once(card))) make(null);
          }}
          cancel={() => make(null)}
        />
      ) : makes === 'share' ? (
        <Share
          cards={cards}
          busy={busy === 'share'}
          off={!view || !!busy}
          make={async (card) => {
            if (await run('share', () => cards.share(card))) make(null);
          }}
          cancel={() => make(null)}
        />
      ) : (
        <div className="cd-new">
          <button type="button" className="press" disabled={!view || !!busy} onClick={() => make('once')}>
            New single-use card
          </button>
          <button type="button" className="press" disabled={!view || !!busy} onClick={() => make('share')}>
            Share a card
          </button>
        </div>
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
        <p className="rk-note">
          A single-use card pays one purchase. A shared card lets somebody else pay from your wallet, up to your limit.
        </p>
      ) : null}
      {view?.stays ? (
        <div role="note" className="cd-stays">
          <p className="rk-note">Your wallet still allows shared cards to take dollars. None is open, so nothing can be taken.</p>
          <button type="button" className="cd-act" disabled={!!busy} onClick={() => void run('stays', cards.endLeave)}>
            {busy === 'stays' ? 'Removing permission' : 'Remove permission'}
          </button>
        </div>
      ) : null}
      {pile('Single-use cards', single, given.length + lent.length > 0)}
      {pile('Cards you share', given, true)}
      {pile('Cards shared with you', lent, true)}
      {pile('Closed cards', over, true)}
    </Pane>
  );
}

const DID: Partial<Record<HeldCard['purchases'][number]['state'], string>> = { paid: 'Paid', missed: 'Not paid', returned: 'Returned' };
/** The newest of them. Older ones stand in Activity. */
const FEW = 8;
function Inside({ card, busy, end }: { card: Any; busy: string | null; end(): void }): JSX.Element {
  const [sure, ask] = useState(false),
    other = otherOf(card),
    isOurs = !('of' in card);
  return (
    <div className="cd-in">
      <dl>
        <div>
          <dt>
            {other === null ? 'Limit' : 'Per day'}
            {other === null ? null : <small>any 24 hours</small>}
          </dt>
          <dd>{cash(card.limit)}</dd>
        </div>
        {card.left !== null && card.state === 'ready' ? (
          <div>
            <dt>
              Left without asking
              {card.frees ? <small>{`more from ${moment(Date.parse(card.frees), Date.now())}`}</small> : null}
            </dt>
            <dd>{cash(card.left)}</dd>
          </div>
        ) : null}
        {card.purchases.slice(0, FEW).map((one) => (
          <div key={one.id}>
            <dt>
              <span translate="no">{one.payee}</span>
              <small>
                {DID[one.state] ?? 'Paying'} · {dayHeading(one.at)} {clockTime(one.at)}
              </small>
              {one.approved ? <small>{isOurs ? 'Approved by you' : `Approved by @${other}`}</small> : null}
            </dt>
            <dd>{cash(one.amount)}</dd>
          </div>
        ))}
      </dl>
      {isOurs && (card.state === 'making' || card.state === 'ready') ? (
        // Somebody else pays with a shared one, so one press takes it from them. Another can be shared at any time.
        <button
          type="button"
          className={sure ? 'cd-act on' : 'cd-act'}
          disabled={!!busy}
          onClick={() => (sure || other !== null ? end() : ask(true))}
        >
          {busy === card.id ? 'Ending card' : sure ? 'End for good' : other === null ? 'End card' : `Stop @${other}`}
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
    { field, which } = useAmount(limit, set, { group: true }),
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
        <input {...field} aria-label="Maximum" disabled={busy} />
      </label>
      {which}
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
